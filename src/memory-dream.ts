import { mkdir, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { LocalInventory } from "./discovery.js";
import { explicit, memoryKey, type Proposal } from "./memory-policy.js";
import { fingerprint, redact, type UserFact, type UserMemory, type UserMemoryStore } from "./user-memory.js";

export type DreamFinding = {
  kind: "redundant" | "aging_inferred" | "conflict";
  factId: string;
  summary: string;
  proposal?: Proposal;
};

export type DreamResult = {
  skipped: boolean;
  reason?: string;
  at: number;
  reportPath: string;
  scannedActive: number;
  unknownCount: number;
  staleCount: number;
  findings: DreamFinding[];
  proposed: number;
  applied: boolean;
};

function normalize(text: string): string {
  return text
    .normalize("NFKC")
    .trim()
    .replace(/\s+/g, " ")
    .replace(/^[。，、；：！？.,;:!?\s]+|[。，、；：！？.,;:!?\s]+$/g, "")
    .toLowerCase();
}

function polarity(text: string): { brevity?: "short" | "long"; lang?: "zh" | "en" } {
  if (text.length > 100 || !/回复|回答|沟通|reply|respond|answer/i.test(text)) return {};
  if (/如果|但是|除了|不要|除非|\b(if|unless|except|when|but|avoid)\b/i.test(text)) return {};
  const short = /简短|简洁|精简|\b(brief|concise|short)\b/i.test(text);
  const long = /详细|详尽|\b(detailed|verbose)\b/i.test(text);
  const zh = /中文|汉语|\bChinese\b/i.test(text);
  const en = /英文|英语|\bEnglish\b/i.test(text);
  return {
    ...(short !== long ? { brevity: short ? "short" as const : "long" as const } : {}),
    ...(zh !== en ? { lang: zh ? "zh" as const : "en" as const } : {}),
  };
}

function proposalDomain(domain: UserFact["domain"]): "general" | "work" | "life" | "unknown" {
  return domain ?? "unknown";
}

/**
 * Lightweight, zero-model incremental memory distillation ("dream pass").
 * Never silently deletes or overwrites user memories: any cleanup or aging review
 * is emitted as a reviewable proposal (with forget: true) and a concise dream-report.md.
 */
export async function runDreamPass(
  store: UserMemoryStore,
  inventory: LocalInventory,
  options: { workspace?: string; now?: number; staleDays?: number; force?: boolean; apply?: boolean; maxProposals?: number } = {},
): Promise<DreamResult> {
  const now = options.now ?? Date.now();
  const staleMs = Math.max(1, options.staleDays ?? 30) * 86_400_000;
  const maxProposals = Math.max(1, Math.min(10, options.maxProposals ?? 5));
  const reportPath = join(store.directory, "dream-report.md");

  const value: UserMemory = await store.refresh(inventory, options.workspace);
  const active = value.facts.filter(f => f.state === "active" && !f.overview && f.category !== "environment");
  const currentFingerprint = fingerprint(active);
  const staleCount = value.facts.filter(f => f.state === "stale").length;
  const unknownCount = active.filter(f => !f.domain || f.domain === "unknown").length;

  if (!options.force && value.dream?.inputFingerprint === currentFingerprint) {
    return {
      skipped: true,
      reason: "记忆自上次整理以来没有变化，已跳过（0 模型调用）。",
      at: now,
      reportPath,
      scannedActive: active.length,
      unknownCount,
      staleCount,
      findings: [],
      proposed: 0,
      applied: false,
    };
  }

  const dismissed = new Set(value.dream?.dismissedTargets ?? []);
  const pendingTargets = new Set((value.pending ?? []).map(p => p.target).filter((x): x is string => Boolean(x)));
  const seenTargets = new Set<string>();
  const findings: DreamFinding[] = [];

  const scopeKey = (f: UserFact) => `${f.scope}|${f.project ?? ""}|${f.domain ?? "unknown"}`;

  // 1. Redundant imported fragments subsumed by an explicit or longer organized fact in the same scope.
  const groups = new Map<string, UserFact[]>();
  for (const fact of active) {
    const key = scopeKey(fact);
    const list = groups.get(key) ?? [];
    list.push(fact);
    groups.set(key, list);
  }
  for (const list of groups.values()) {
    const sorted = [...list].sort((a, b) =>
      Number(explicit(b)) - Number(explicit(a)) ||
      Number(b.origin === "organized") - Number(a.origin === "organized") ||
      b.text.length - a.text.length,
    );
    const keepers: { fact: UserFact; norm: string; key: string }[] = [];
    for (const fact of sorted) {
      const norm = normalize(fact.text);
      const key = memoryKey(fact);
      const subsumedBy = keepers.find(k =>
        k.key !== key && norm.length >= 6 && k.norm.includes(norm) && k.norm.length > norm.length + 4,
      );
      if (subsumedBy && !explicit(fact) && !dismissed.has(fact.id) && !pendingTargets.has(fact.id) && !seenTargets.has(fact.id)) {
        const domain = proposalDomain(fact.domain);
        seenTargets.add(fact.id);
        findings.push({
          kind: "redundant",
          factId: fact.id,
          summary: `重复片段可合并清理：「${redact(fact.text).slice(0, 80)}」已包含于「${redact(subsumedBy.fact.text).slice(0, 80)}」`,
          proposal: {
            agent: "kada-dream",
            domain,
            ...(fact.project ? { project: fact.project } : {}),
            target: fact.id,
            forget: true,
            text: `建议清理重复线索（已包含于更完整记录）：${redact(fact.text).slice(0, 480)}`,
          },
        });
      } else {
        keepers.push({ fact, norm, key });
      }
    }
  }

  // 2. Contradictory reply preferences in the same scope.
  for (const list of groups.values()) {
    const tagged = list.map(f => ({ f, p: polarity(f.text) })).filter(x => x.p.brevity || x.p.lang);
    for (const axis of ["brevity", "lang"] as const) {
      const values = new Map<string, UserFact[]>();
      for (const item of tagged) {
        const v = item.p[axis];
        if (!v) continue;
        const arr = values.get(v) ?? [];
        arr.push(item.f);
        values.set(v, arr);
      }
      if (values.size > 1) {
        const allFacts = [...values.values()].flat().sort((a, b) => Number(explicit(a)) - Number(explicit(b)) || a.updatedAt - b.updatedAt);
        const weaker = allFacts.find(f => !explicit(f) && !dismissed.has(f.id) && !pendingTargets.has(f.id) && !seenTargets.has(f.id));
        if (weaker) {
          const domain = proposalDomain(weaker.domain);
          seenTargets.add(weaker.id);
          findings.push({
            kind: "conflict",
            factId: weaker.id,
            summary: `存在对立偏好，建议确认是否弃用较旧线索：「${redact(weaker.text).slice(0, 80)}」`,
            proposal: {
              agent: "kada-dream",
              domain,
              ...(weaker.project ? { project: weaker.project } : {}),
              target: weaker.id,
              forget: true,
              text: `存在冲突偏好，这条是否已过时：${redact(weaker.text).slice(0, 480)}`,
            },
          });
        }
      }
    }
  }

  // 3. Aging unverified (inferred) memories: gentle "still true?" check without auto-deleting.
  for (const fact of active) {
    if (fact.certainty !== "inferred" || explicit(fact)) continue;
    if (now - fact.updatedAt < staleMs) continue;
    if (dismissed.has(fact.id) || pendingTargets.has(fact.id) || seenTargets.has(fact.id)) continue;
    const domain = proposalDomain(fact.domain);
    seenTargets.add(fact.id);
    const days = Math.floor((now - fact.updatedAt) / 86_400_000);
    findings.push({
      kind: "aging_inferred",
      factId: fact.id,
      summary: `已 ${days} 天未核实的待确认记忆，还成立吗：「${redact(fact.text).slice(0, 80)}」`,
      proposal: {
        agent: "kada-dream",
        domain,
        ...(fact.project ? { project: fact.project } : {}),
        target: fact.id,
        forget: true,
        text: `这条 ${days} 天前的线索还成立吗（批准=忘掉，拒绝=保留）：${redact(fact.text).slice(0, 460)}`,
      },
    });
  }

  const proposals = findings.map(f => f.proposal).filter((p): p is Proposal => Boolean(p)).slice(0, maxProposals);
  const applied = options.apply === true;
  if (applied) {
    if (proposals.length) await store.proposeMany(inventory.home, proposals);
    await store.updateDream(inventory.home, {
      at: now,
      inputFingerprint: currentFingerprint,
      ...(value.dream?.dismissedTargets?.length ? { dismissedTargets: value.dream.dismissedTargets } : {}),
      lastProposals: proposals.length,
    });
    const report = [
      "# Kada 记忆整理报告 (dream-report)",
      "",
      `- 时间：${new Date(now).toISOString()}`,
      `- 扫描活跃记忆：${active.length} 条（待分类 ${unknownCount} 条，来源失效 ${staleCount} 条）`,
      `- 生成待确认提案：${proposals.length} 条（删除与清理仅作提案，未静默删除任何记忆）`,
      "",
      ...(findings.length
        ? ["## 发现与建议", "", ...findings.slice(0, 20).map(f => `- [${f.kind}] ${f.summary}`), ""]
        : ["## 结论", "", "- 当前记忆保持干净，没有发现需要清理的重复、冲突或过期条目。", ""]),
      "可通过 `kada memory pending` 查看并 `approve` / `reject`，任何误操作均可用 `kada memory undo` 一键撤销。",
      "",
    ].join("\n");
    await mkdir(store.directory, { recursive: true, mode: 0o700 });
    const temp = `${reportPath}.${randomUUID()}.tmp`;
    try { await writeFile(temp, report, { mode: 0o600 }); await rename(temp, reportPath); }
    catch (error) { await unlink(temp).catch(() => {}); throw error; }
  }

  return {
    skipped: false,
    at: now,
    reportPath,
    scannedActive: active.length,
    unknownCount,
    staleCount,
    findings,
    proposed: proposals.length,
    applied,
  };
}
