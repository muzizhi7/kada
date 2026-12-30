import { watch, type FSWatcher } from "node:fs";
import { HistoryImport, historyAllowed } from "./history-import.js";
import { projectKey, recordKey } from "./project-key.js";
import { createHash, randomBytes } from "node:crypto";
import { join } from "node:path";
import { z } from "zod";
import { HotCapsuleStore, type HotCapsule } from "./hot-context.js";
import { extractEntities, type MemoryWikiStore } from "./memory-wiki.js";
import { requireLocalSessions } from "./memory-consent.js";
import { redact } from "./redact.js";
import { harvestLocalSessions, type HarvestedSession } from "./session-harvester.js";
import { atomicJson, readJson, SerialQueue } from "./util.js";

export type LiveMemoryEvent = {
  id: string;
  at: number;
  sourceAgent: string;
  project: string;
  projectPath?: string;
  kind: "correction" | "pitfall" | "decision" | "error_fix" | "finding";
  title: string;
  text: string;
  entities: string[];
  autoSaved: boolean;
  status: "active" | "dismissed";
};

export type HookReceipt = {
  id: string;
  at: number;
  mode: "session-start" | "prompt";
  targetAgent: string;
  project?: string;
  query?: string;
  injectedCapsule?: string;
  capsuleId?: string;
  sourceAgent?: string;
  injectedSkills: string[];
  injectedCount: number;
  latencyMs: number;
  preview: string;
};

export type LiveFeedData = {
  version: 1;
  updatedAt: number;
  watchedAgents: string[];
  events: LiveMemoryEvent[];
  receipts: HookReceipt[];
  seenHashes: string[];
};

const eventSchema = z.strictObject({
  id: z.string().min(4).max(32),
  at: z.number(),
  sourceAgent: z.string().min(1).max(40),
  project: z.string().min(1).max(120),
  projectPath: z.string().max(4096).optional(),
  kind: z.enum(["correction", "pitfall", "decision", "error_fix", "finding"]),
  title: z.string().min(2).max(80),
  text: z.string().min(8).max(420),
  entities: z.array(z.string().max(48)).max(10),
  autoSaved: z.boolean(),
  status: z.enum(["active", "dismissed"]),
});

const receiptSchema = z.strictObject({
  id: z.string().min(4).max(32),
  at: z.number(),
  mode: z.enum(["session-start", "prompt"]),
  targetAgent: z.string().min(1).max(40),
  project: z.string().max(120).optional(),
  query: z.string().max(180).optional(),
  injectedCapsule: z.string().max(120).optional(),
  capsuleId: z.string().max(32).optional(),
  sourceAgent: z.string().max(40).optional(),
  injectedSkills: z.array(z.string().max(80)).max(4),
  injectedCount: z.number().int().nonnegative(),
  latencyMs: z.number().nonnegative(),
  preview: z.string().max(260),
});

const feedSchema = z.strictObject({
  version: z.literal(1),
  updatedAt: z.number(),
  watchedAgents: z.array(z.string().max(40)).max(12),
  events: z.array(eventSchema).max(60),
  receipts: z.array(receiptSchema).max(40).default([]),
  seenHashes: z.array(z.string().max(32)).max(5000),
});

const PROVIDER_LABELS: Record<HarvestedSession["provider"], string> = {
  codex: "Codex",
  claude: "Claude Code",
  antigravity: "Antigravity",
  pi: "Pi",
  qoder: "Qoder",
  qwenwork: "QwenWork",
};

// High-precision zero-LLM detector for reusable engineering rules, red lines, and concrete technical decisions.
// Intentionally filters out one-off subjective page feedback ("图不对", "不够炫", "差点味道").
const CORRECTION_RE = /(?:不要|不要有|别再|千万别|禁止|严禁|以后(?:都|直接|统一|别|不要)|记住|必须|优先用|一律|不要写死|别写死|没必要|没啥必要|换回|改回|不能杀|不能改|拒绝|少用|别用|尽量不要|全部去掉|删除处理|别向我|\b(?:never|do not|don't|always use|prefer|must not|avoid)\b)/i;
const TECHNICAL_ANCHOR_RE = /(?:图标|字体|排版|弹窗|开关|按钮|刷新|配色|布局|界面|组件|样式|前端|端口|内存|编码|报错|测试|验证|兜底|复用|范围|提交|push|git|commit|hook|mcp|wiki|bm25|embedding|skill|react|vue|next|vite|electron|python|java|nacos|docker|maven|k8s|sql|api|模型|拉取|缓存|重启|服务|进程|路径|配置|日志|脚本|代理|环境变量|数据|准确率|准确度|预测|微网|虚拟电厂|汇报|实验|codex|claude)/i;
const NOISE_TURN_RE = /^(?:可以|好的|是的|继续|重启|提交|git push|起一下服务|修一下|你测过了吗|什么情况|这图标也不对|感觉还是不够|你说的这几个|以下是我的|你是第一次与我协作|根据这篇论文|读这篇论文|帮我看一下天体物理|图不对)/i;
const ONE_OFF_CHATTER_RE = /(?:不够炫|差点味道|不太好看|看着别扭|怪怪的|有点乱|起一下页面|换一下吧|优化优化|图标换成这个|别向我汇报了你可以一直做)/i;

function hashTurn(project: string, text: string): string {
  const norm = text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "").slice(0, 120);
  return createHash("sha256").update(`${project}|${norm}`).digest("hex").slice(0, 16);
}

function classifyTurn(text: string): { kind: LiveMemoryEvent["kind"]; title: string } {
  const isPitfall = /报错|崩|杀掉|乱码|冲突|失败|发虚|覆盖|污染|坑|千万别|禁止|严禁|不能杀/.test(text);
  const isDecision = /统一|优先用|以后|默认用|一律|架构|方案|采用|决定/.test(text);
  const kind: LiveMemoryEvent["kind"] = isPitfall ? "pitfall" : isDecision ? "decision" : "correction";
  const firstClause = text.split(/[。！？!?\n；;]/)[0]?.trim() || text;
  const title = firstClause.length > 26 ? firstClause.slice(0, 25) + "…" : firstClause;
  return { kind, title };
}

/**
 * Cross-Agent Live Memory Bus.
 * Watches Codex, Claude Code, Antigravity, Pi, Qoder, and QwenWork sessions in the background:
 * 1. Maintains live project Hot Capsules (git dirty state + latest session handoff) for zero-friction tool switching.
 * 2. Captures reusable engineering red lines and concrete Error -> Fix trajectories with 0 LLM cost.
 * 3. Persists real Delivery Receipts whenever Hooks/MCP inject memory into an Agent.
 */
export class LiveMemoryBus {
  readonly file: string;
  readonly history: HistoryImport;
  readonly capsules: HotCapsuleStore;
  private timer?: ReturnType<typeof setInterval>;
  private visit?: (dir: string, depth: number) => void;
  private closeWatches?: () => void;
  private scanRevision = 0;
  private readonly changes = new SerialQueue();
  get revision() { return this.scanRevision; }
  get watching() { return this.timer !== undefined; }
  private inFlight?: Promise<{ captured: number; capsules: HotCapsule[]; data: LiveFeedData }>;

  constructor(
    readonly dataDir: string,
    private readonly wiki: MemoryWikiStore,
  ) {
    this.file = join(dataDir, "local-context", "live-feed.json");
    this.history = new HistoryImport(dataDir);
    this.capsules = new HotCapsuleStore(dataDir);
  }

  async read(): Promise<LiveFeedData> {
    try {
      const raw = await readJson<unknown>(this.file);
      const parsed = feedSchema.safeParse(raw);
      if (parsed.success) return parsed.data;
    } catch { /* fresh */ }
    return {
      version: 1,
      updatedAt: 0,
      watchedAgents: ["Codex", "Claude Code", "Antigravity", "Pi", "Qoder", "QwenWork"],
      events: [],
      receipts: [],
      seenHashes: [],
    };
  }

  private async save(data: LiveFeedData): Promise<void> {
    await atomicJson(this.file, data);
  }

  async recordReceipt(receipt: Omit<HookReceipt, "id" | "at"> & { at?: number }): Promise<HookReceipt> {
    await requireLocalSessions(this.dataDir);
    const now = receipt.at ?? Date.now();
    const entry = receiptSchema.parse({
      id: randomBytes(12).toString("hex"),
      at: now,
      mode: receipt.mode,
      targetAgent: receipt.targetAgent.slice(0, 40) || "Agent",
      ...(receipt.project ? { project: receipt.project.slice(0, 120) } : {}),
      ...(receipt.query ? { query: redact(receipt.query).replace(/\s+/g, " ").trim().slice(0, 180) } : {}),
      ...(receipt.injectedCapsule ? { injectedCapsule: receipt.injectedCapsule.slice(0, 120) } : {}),
      ...(receipt.capsuleId && receipt.sourceAgent ? { capsuleId: receipt.capsuleId, sourceAgent: receipt.sourceAgent } : {}),
      injectedSkills: receipt.injectedSkills.slice(0, 4),
      injectedCount: Math.max(0, receipt.injectedCount),
      latencyMs: Math.max(0, Math.round(receipt.latencyMs * 10) / 10),
      preview: redact(receipt.preview).replace(/\s+/g, " ").trim().slice(0, 260),
    });
    await this.changes.run(async () => {
      await requireLocalSessions(this.dataDir);
      const current = await this.read();
      await this.save({ ...current, receipts: [entry, ...current.receipts].slice(0, 30) });
    });
    return entry;
  }

  runDepth(token: string, complete: (prompt: string) => Promise<string>) {
    return this.changes.run(async () => {
      try { return await this.history.runDepth(token, complete); }
      finally { this.scanRevision++; }
    });
  }

  async scanOnce(
    home: string,
    options: { now?: number; autoSaveToWiki?: boolean; lookbackMs?: number } = {},
  ): Promise<{ captured: number; capsules: HotCapsule[]; data: LiveFeedData }> {
    await requireLocalSessions(this.dataDir);
    if (this.inFlight) return this.inFlight;
    const task = this.changes.run(() => this.runScanOnce(home, options));
    this.inFlight = task;
    try {
      const result = await task;
      if (this.history.status.phase === "saving") this.history.status.phase = "ready";
      return result;
    } catch (error) {
      if (["reading", "saving"].includes(this.history.status.phase)) this.history.status.phase = "failed";
      throw error;
    } finally {
      if (this.inFlight === task) this.inFlight = undefined;
    }
  }

  private async runScanOnce(
    home: string,
    options: { now?: number; autoSaveToWiki?: boolean; lookbackMs?: number } = {},
  ): Promise<{ captured: number; capsules: HotCapsule[]; data: LiveFeedData }> {
    const now = options.now ?? Date.now();
    const lookbackMs = options.lookbackMs ?? 30 * 86_400_000;
    const autoSave = options.autoSaveToWiki !== false;
    await requireLocalSessions(this.dataDir);
    const current = await this.read();
    const seen = new Set<string>([...current.seenHashes, ...current.events.map(e => e.id)]);
    const full = await historyAllowed(this.dataDir);
    const harvested = full ? { sessions: await this.history.update(home, this.visit), providers: {} }
      : await harvestLocalSessions(home, { maxSessions: 32, now });

    await requireLocalSessions(this.dataDir);
    // 1. Refresh real-time Cross-Agent Hot Capsules (git dirty files + active session handoff)
    const capsuleData = await this.capsules.refreshFromSessions(harvested.sessions, { now, maxCapsules: full ? Infinity : 6, full, scope: full ? this.history.range : undefined });

    const newEvents: LiveMemoryEvent[] = [];
    const perProjectCount = new Map<string, number>();
    const pushEvent = (ev: LiveMemoryEvent): boolean => {
      const pk = recordKey(ev);
      const cnt = perProjectCount.get(pk) ?? 0;
      if (cnt >= 5 || newEvents.length >= 24) return false;
      perProjectCount.set(pk, cnt + 1);
      newEvents.push(ev);
      seen.add(ev.id);
      return true;
    };

    // History derives its own range-scoped, reversible notes in one pass.
    // Never copy them to the permanent legacy feed or apply its 30-day limit.
    for (const session of full ? [] : harvested.sessions) {
      if (now - session.updatedAt > lookbackMs) continue;
      if (/^[a-f0-9]{8,}$/i.test(session.projectLabel) || /^[a-z0-9]{12,}$/i.test(session.projectLabel)) continue;
      const scope = projectKey(session.projectLabel, session.project);
      const sourceAgent = PROVIDER_LABELS[session.provider] ?? session.provider;

      // 2a. Harvest concrete Error -> Fix trajectories (mark seen only when accepted)
      for (const ef of session.errorFixes ?? []) {
        const text = redact(`报错：${ef.symptom} → 修法：${ef.fix}`).replace(/\s+/g, " ").trim().slice(0, 400);
        if (text.length < 24 || text.includes("[凭据内容已省略]")) continue;
        const h = hashTurn(scope, `ef|${ef.symptom}`);
        if (seen.has(h)) continue;
        const shortSymptom = ef.symptom.length > 30 ? ef.symptom.slice(0, 29) + "…" : ef.symptom;
        pushEvent({
          id: h,
          at: session.updatedAt || now,
          sourceAgent,
          project: session.projectLabel,
          ...(session.project ? { projectPath: session.project } : {}),
          kind: "error_fix",
          title: `排障：${shortSymptom}`,
          text,
          entities: extractEntities(text, session.projectLabel),
          autoSaved: autoSave,
          status: "active",
        });
      }

      // 2b. Harvest verified experimental / debugging findings & ruled-out approaches
      for (const finding of session.findings ?? []) {
        const text = redact(finding).replace(/\s+/g, " ").trim().slice(0, 360);
        if (text.length < 20 || text.includes("[凭据内容已省略]") || ONE_OFF_CHATTER_RE.test(text)) continue;
        const h = hashTurn(scope, `find|${text}`);
        if (seen.has(h)) continue;
        const firstClause = text.split(/[。！？!?\n；;]/)[0]?.trim() || text;
        const title = `结论：${firstClause.length > 26 ? firstClause.slice(0, 25) + "…" : firstClause}`;
        pushEvent({
          id: h,
          at: session.updatedAt || now,
          sourceAgent,
          project: session.projectLabel,
          ...(session.project ? { projectPath: session.project } : {}),
          kind: "finding",
          title,
          text,
          entities: extractEntities(text, session.projectLabel),
          autoSaved: autoSave,
          status: "active",
        });
      }

      // 2c. Harvest reusable user engineering corrections & red lines (strict noise filter)
      for (const rawTurn of session.userTurns) {
        const text = redact(rawTurn).replace(/\s+/g, " ").trim();
        if (text.length < 12 || text.length > 260 || text.includes("[凭据内容已省略]")) continue;
        if (NOISE_TURN_RE.test(text) || ONE_OFF_CHATTER_RE.test(text)) continue;
        if (!CORRECTION_RE.test(text) || !TECHNICAL_ANCHOR_RE.test(text)) continue;

        const h = hashTurn(scope, text);
        if (seen.has(h)) continue;

        const { kind, title } = classifyTurn(text);
        const entities = extractEntities(text, session.projectLabel);
        pushEvent({
          id: h,
          at: session.updatedAt || now,
          sourceAgent,
          project: session.projectLabel,
          ...(session.project ? { projectPath: session.project } : {}),
          kind,
          title,
          text,
          entities,
          autoSaved: autoSave,
          status: "active",
        });
      }
      if (newEvents.length >= 24) break;
    }

    await requireLocalSessions(this.dataDir);
    if (newEvents.length && autoSave) {
      await this.wiki.upsertAtoms(
        newEvents.map(ev => ({
          kind: ev.kind === "decision" || ev.kind === "finding" ? "decision" : "pitfall",
          project: ev.project,
          ...(ev.projectPath ? { projectPath: ev.projectPath } : {}),
          title: ev.title,
          content: ev.text,
          entities: ev.entities,
          sources: [
            ev.sourceAgent,
            ev.kind === "error_fix" ? "报错修法" : ev.kind === "finding" ? "会话结论" : "实时捕获",
          ],
          confidence: "high",
        })),
        { now },
      );
    }

    const activeProviders = Object.keys(harvested.providers)
      .map(p => PROVIDER_LABELS[p as HarvestedSession["provider"]] ?? p);
    const watchedAgents = [...new Set(["Codex", "Claude Code", "Antigravity", "Pi", "Qoder", "QwenWork", ...activeProviders])];

    // Auto-prune previously saved casual chatter events on scan & always preserve active event hashes
    const cleanedExisting = current.events.filter(e => !ONE_OFF_CHATTER_RE.test(e.text));
    const mergedEvents = [...newEvents, ...cleanedExisting].slice(0, 48);
    const pinnedIds = new Set(mergedEvents.map(e => e.id));
    const retainedHashes = [
      ...pinnedIds,
      ...[...seen].filter(id => !pinnedIds.has(id)).slice(-3900),
    ].slice(0, 4000);

    const next: LiveFeedData = {
      version: 1,
      updatedAt: now,
      watchedAgents,
      events: mergedEvents,
      receipts: current.receipts.slice(0, 30),
      seenHashes: retainedHashes,
    };
    await this.save(next);
    this.scanRevision++;
    return { captured: newEvents.length, capsules: capsuleData.capsules, data: next };
  }

  async dismiss(id: string): Promise<LiveFeedData> {
    return this.changes.run(async () => {
      const current = await this.read();
      const target = current.events.find(e => e.id === id);
      if (target) target.status = "dismissed";
      await this.save(current);
      return current;
    });
  }

  start(getHome: () => Promise<string | undefined>, intervalMs = 30_000): void {
    this.stop();
    const watchers = new Map<string, FSWatcher>();
    const recursive = process.platform === "darwin" || process.platform === "win32";
    let stopped = false;
    let pending: NodeJS.Timeout | undefined;
    const tick = async () => {
      const home = await getHome().catch(() => undefined);
      if (!home || stopped) return;
      await this.scanOnce(home).catch(() => {});
    };
    // A burst of transcript writes should trigger a single incremental pass. If a
    // long import already took its snapshot, process the change after it finishes.
    const changed = () => {
      if (stopped) return;
      clearTimeout(pending);
      pending = setTimeout(async () => {
        pending = undefined;
        await this.inFlight?.catch(() => {});
        if (!pending && !stopped) await tick();
      }, 850);
      pending.unref();
    };
    // Only observe validated session directories encountered during an authorized
    // history scan. Never open event paths. The periodic pass covers missing roots,
    // unavailable notifications and systems with small file descriptor limits.
    this.visit = (dir, depth) => {
      if (stopped || (recursive && depth > 0) || watchers.has(dir) || watchers.size >= 256) return;
      try {
        const watcher = watch(dir, { recursive, persistent: false }, (event, file) => {
          if (event === "rename" || !file || file.endsWith(".jsonl")) changed();
        });
        watchers.set(dir, watcher);
        watcher.on("error", () => watcher.close());
        watcher.once("close", () => watchers.delete(dir));
      } catch { /* Polling remains active. */ }
    };
    this.closeWatches = () => {
      stopped = true;
      clearTimeout(pending);
      for (const watcher of watchers.values()) watcher.close();
    };
    this.timer = setInterval(() => { void tick(); }, intervalMs);
    this.timer.unref?.();
    // Consent starts the first pass even if the companion is dismissed immediately.
    if (this.inFlight) void this.inFlight.then(tick, tick);
    else void tick();
  }

  stop(): void {
    this.closeWatches?.();
    this.closeWatches = undefined;
    this.visit = undefined;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }
}
