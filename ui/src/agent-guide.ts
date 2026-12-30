import type { HookReceipt, HotCapsule, UnifiedToolItem } from "./api";

// A saved rule, an on-demand query and an automatic context request have
// different evidence. None tells us whether an Agent used the answer.
export function agentMode(item: UnifiedToolItem) {
  if (item.channels.hooks?.enabled) return "automatic";
  if (item.channels.mcp?.enabled) return "query";
  if (item.channels.rules?.enabled) return "rules";
  return "off";
}

export function agentUse(item: UnifiedToolItem) {
  const { hooks, mcp, rules } = item.channels;
  const enabled = item.connected;
  return [
    (enabled ? hooks?.enabled : hooks) && "对话时自动提供进度",
    (enabled ? mcp?.enabled : mcp) && "可以让它查询记忆",
    (enabled ? rules?.enabled : rules) && "同步工作约定",
  ].filter(Boolean).join(" · ");
}

export function questionFor(item: UnifiedToolItem) {
  const ask = "这个项目上次做到哪了？下一步做什么？";
  return (agentMode(item) === "query" ? "请用 Kada 查询当前项目目录的进度。" : "") +
    ask + "没有记录就直接告诉我。";
}

export function toolName(agent: string | undefined) {
  return agent === "Gemini" ? "Gemini CLI" : agent;
}

export function onlineRequest(source: HotCapsule, target: UnifiedToolItem, receipts: HookReceipt[], since = 0) {
  if (agentMode(target) !== "automatic") return;
  return receipts.find(r => r.capsuleId === source.id && r.sourceAgent === source.lastAgent &&
    toolName(r.targetAgent) === target.name && r.at >= Math.max(source.updatedAt, since));
}

// The source is already readable through local history. Only a receiving Agent needs a connection.
export function receivers(items: UnifiedToolItem[], source: HotCapsule) {
  return items.filter(t => t.connected && t.name !== toolName(source.lastAgent) &&
    (agentMode(t) === "automatic" || agentMode(t) === "query"));
}

export function resumeHint(target: UnifiedToolItem) {
  if (agentMode(target) === "query") return "在同一项目目录新开对话，说「用 Kada 查一下上次的进度，接着做」。";
  return (target.target === "codex" ? "首次用 /hooks 核对并信任 Kada 命令。" : "") +
    "在同一项目目录新开对话，直接说下一步要做什么。";
}

export function watchLabel(watching: boolean, range?: { until?: number; resumeAt?: number }) {
  if (!watching) return "后台更新未开启";
  return range?.until && !range.resumeAt ? "仅更新所选日期" : "后台自动更新中";
}
