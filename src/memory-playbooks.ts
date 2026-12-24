import { join } from "node:path";
import { z } from "zod";
import { redact } from "./redact.js";
import { atomicJson, readJson } from "./util.js";

export type PlaybookTopic = "ui_design" | "tech_stack" | "ai_workflow" | "engineering";

export const PLAYBOOK_TOPICS: Array<{ topic: PlaybookTopic; title: string; short: string }> = [
  { topic: "ui_design", title: "前端与 UI 设计", short: "前端与 UI" },
  { topic: "tech_stack", title: "技术栈与架构", short: "技术栈" },
  { topic: "ai_workflow", title: "AI 协作与工作流", short: "AI 协作" },
  { topic: "engineering", title: "工程与验收", short: "工程验收" },
];

export type PlaybookItem = {
  id: string;
  topic: PlaybookTopic;
  title: string;
  summary: string;
  practices: string[];
  avoid: string[];
  sources: string[];
  updatedAt: number;
};

export type PlaybookStoreData = {
  version: 1;
  updatedAt: number;
  playbooks: PlaybookItem[];
};

const topicEnum = z.enum(["ui_design", "tech_stack", "ai_workflow", "engineering"]);

const playbookItemSchema = z.strictObject({
  id: z.string().min(1).max(64),
  topic: topicEnum,
  title: z.string().min(1).max(60),
  summary: z.string().min(4).max(200),
  practices: z.array(z.string().min(2).max(180)).max(10),
  avoid: z.array(z.string().min(2).max(180)).max(8),
  sources: z.array(z.string().min(1).max(40)).max(8),
  updatedAt: z.number(),
});

const storeSchema = z.strictObject({
  version: z.literal(1),
  updatedAt: z.number(),
  playbooks: z.array(playbookItemSchema).max(12),
});

const TOPIC_PATTERNS: Record<PlaybookTopic, RegExp> = {
  ui_design: /ui|ux|前端|界面|页面|样式|css|排版|布局|配色|字体|组件|按钮|弹窗|导航|侧栏|图标|视觉|审美|交互|设计|桌面端|html|react|vue|tailwind|demo感|产品感|浏览器感|重构页面|改一下页面|风格|卡片|动画|动效|\b(?:design|layout|theme|typography|frontend|component|modal|sidebar|topbar)\b/i,
  tech_stack: /技术栈|架构|选型|框架|python|java|fastapi|spring|electron|webview|next\.?js|vite|docker|数据库|微服务|目录结构|依赖|mcp|hook|端口|部署|后端|服务端|仓库|脚手架|\b(?:stack|architecture|framework|backend|service|deploy|schema|api)\b/i,
  ai_workflow: /agent|codex|claude|antigravity|大模型|模型|prompt|提示词|subagent|委派|工作流|skill|记忆|接力|自动更新|定时|分工|协作|拉取模型|生图|多模型|\b(?:workflow|delegate|subagent|model|orchestrat|memory)\b/i,
  engineering: /测试|验证|实测|真机|盲测|bug|报错|排查|兜底|默认值|重构|复用|性能|算法|预测|数据|脚本|回滚|git|ci|pr|lint|typecheck|空值|异常|日志|\b(?:test|verify|debug|refactor|fallback|default|error|exception|eval|benchmark)\b/i,
};

/** Fast deterministic intent router used by Hooks, MCP and Hybrid Recall to pick relevant Playbooks. */
export function detectPlaybookTopics(query: string): PlaybookTopic[] {
  const clean = query.trim();
  if (!clean) return [];
  const scored: Array<{ topic: PlaybookTopic; hits: number }> = [];
  for (const { topic } of PLAYBOOK_TOPICS) {
    const re = new RegExp(TOPIC_PATTERNS[topic].source, "gi");
    const matches = clean.match(re);
    if (matches?.length) scored.push({ topic, hits: matches.length });
  }
  scored.sort((a, b) => b.hits - a.hits);
  return scored.slice(0, 2).map(s => s.topic);
}

export function playbookTitle(topic: PlaybookTopic): string {
  return PLAYBOOK_TOPICS.find(t => t.topic === topic)?.title ?? topic;
}

export function formatPlaybookMarkdown(item: PlaybookItem, compact = false): string {
  const lines: string[] = [];
  const src = item.sources.length ? `（来源：${item.sources.join(" / ")}）` : "";
  lines.push(`### ${item.title}${compact ? "" : src}`);
  if (item.summary) lines.push(redact(item.summary));
  const practices = compact ? item.practices.slice(0, 3) : item.practices;
  const avoid = compact ? item.avoid.slice(0, 2) : item.avoid;
  if (practices.length) {
    lines.push("平时做法：");
    for (const p of practices) lines.push(`- ${redact(p)}`);
  }
  if (avoid.length) {
    lines.push("明确避免：");
    for (const a of avoid) lines.push(`- ${redact(a)}`);
  }
  return lines.join("\n");
}

function dedupeStrings(items: string[], maxCount: number): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const clean = redact(raw).replace(/\s+/g, " ").trim().slice(0, 160);
    if (clean.length < 2) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= maxCount) break;
  }
  return out;
}

export class PlaybookStore {
  readonly file: string;

  constructor(dataDir: string) {
    this.file = join(dataDir, "local-context", "memory-playbooks.json");
  }

  async read(): Promise<PlaybookStoreData> {
    try {
      return storeSchema.parse(await readJson(this.file));
    } catch {
      return { version: 1, updatedAt: 0, playbooks: [] };
    }
  }

  async replaceAll(
    items: Array<Omit<PlaybookItem, "id" | "updatedAt"> & { updatedAt?: number }>,
    now = Date.now(),
  ): Promise<PlaybookStoreData> {
    const order = new Map(PLAYBOOK_TOPICS.map((t, i) => [t.topic, i]));
    const byTopic = new Map<PlaybookTopic, PlaybookItem>();
    for (const raw of items) {
      const practices = dedupeStrings(raw.practices, 8);
      const avoid = dedupeStrings(raw.avoid, 6);
      const summary = redact(raw.summary).replace(/\s+/g, " ").trim().slice(0, 180);
      if (!summary && !practices.length) continue;
      byTopic.set(raw.topic, {
        id: raw.topic,
        topic: raw.topic,
        title: (raw.title || playbookTitle(raw.topic)).trim().slice(0, 60),
        summary: summary || `${playbookTitle(raw.topic)}实践要点`,
        practices,
        avoid,
        sources: dedupeStrings(raw.sources, 6),
        updatedAt: raw.updatedAt ?? now,
      });
    }
    const playbooks = [...byTopic.values()].sort((a, b) => (order.get(a.topic) ?? 99) - (order.get(b.topic) ?? 99));
    const next: PlaybookStoreData = { version: 1, updatedAt: now, playbooks };
    await atomicJson(this.file, next);
    return next;
  }

  /** Incrementally merge newly learned practices/avoids into an existing topic playbook without wiping prior items. */
  async evolve(
    updates: Array<{
      topic: PlaybookTopic;
      addPractice?: string;
      addAvoid?: string;
      source?: string;
    }>,
    now = Date.now(),
  ): Promise<{ changed: number; data: PlaybookStoreData }> {
    const current = await this.read();
    const map = new Map<PlaybookTopic, PlaybookItem>(current.playbooks.map(p => [p.topic, { ...p, practices: [...p.practices], avoid: [...p.avoid], sources: [...p.sources] }]));
    let changed = 0;

    for (const upd of updates) {
      const existing: PlaybookItem = map.get(upd.topic) ?? {
        id: upd.topic,
        topic: upd.topic,
        title: playbookTitle(upd.topic),
        summary: `${playbookTitle(upd.topic)}实践与偏好`,
        practices: [],
        avoid: [],
        sources: [],
        updatedAt: now,
      };
      let dirty = false;
      if (upd.addPractice) {
        const clean = redact(upd.addPractice).replace(/\s+/g, " ").trim().slice(0, 160);
        if (clean.length >= 6 && !existing.practices.some(p => p.toLowerCase() === clean.toLowerCase() || p.includes(clean.slice(0, 18)))) {
          existing.practices = [clean, ...existing.practices].slice(0, 8);
          dirty = true;
        }
      }
      if (upd.addAvoid) {
        const clean = redact(upd.addAvoid).replace(/\s+/g, " ").trim().slice(0, 160);
        if (clean.length >= 6 && !existing.avoid.some(a => a.toLowerCase() === clean.toLowerCase() || a.includes(clean.slice(0, 18)))) {
          existing.avoid = [clean, ...existing.avoid].slice(0, 6);
          dirty = true;
        }
      }
      if (dirty) {
        if (upd.source && !existing.sources.includes(upd.source)) {
          existing.sources = [upd.source, ...existing.sources].slice(0, 6);
        }
        existing.updatedAt = now;
        map.set(upd.topic, existing);
        changed++;
      }
    }

    if (changed === 0) return { changed: 0, data: current };
    const order = new Map(PLAYBOOK_TOPICS.map((t, i) => [t.topic, i]));
    const next: PlaybookStoreData = {
      version: 1,
      updatedAt: now,
      playbooks: [...map.values()].sort((a, b) => (order.get(a.topic) ?? 99) - (order.get(b.topic) ?? 99)),
    };
    await atomicJson(this.file, next);
    return { changed, data: next };
  }

  async addBullet(topic: PlaybookTopic, kind: "practices" | "avoid", text: string, now = Date.now()): Promise<PlaybookStoreData> {
    const clean = redact(text).replace(/\s+/g, " ").trim().slice(0, 160);
    if (clean.length < 2) throw new Error("请输入至少 2 个字的内容");
    const res = await this.evolve([{
      topic,
      ...(kind === "practices" ? { addPractice: clean } : { addAvoid: clean }),
      source: "手动补充",
    }], now);
    return res.data;
  }

  async removeBullet(topic: PlaybookTopic, kind: "practices" | "avoid", index: number, now = Date.now()): Promise<PlaybookStoreData> {
    const current = await this.read();
    const playbooks = current.playbooks.map(p => {
      if (p.topic !== topic) return p;
      const list = kind === "practices" ? p.practices.filter((_, i) => i !== index) : p.avoid.filter((_, i) => i !== index);
      return { ...p, [kind]: list, updatedAt: now };
    });
    const next: PlaybookStoreData = { version: 1, updatedAt: now, playbooks };
    await atomicJson(this.file, next);
    return next;
  }
}
