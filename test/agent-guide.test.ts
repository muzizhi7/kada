import assert from "node:assert/strict";
import { test } from "node:test";
import { agentMode, agentUse, onlineRequest, questionFor, receivers, resumeHint, watchLabel } from "../ui/src/agent-guide.js";
import type { HookReceipt, HotCapsule, UnifiedToolItem } from "../ui/src/api.js";

function tool(...active: (keyof UnifiedToolItem["channels"])[]): UnifiedToolItem {
  return {
    target: "codex", name: "Codex", detected: true, connected: active.length > 0,
    supportedChannels: ["hooks", "mcp", "rules"], activeChannels: active,
    channels: {
      hooks: { enabled: active.includes("hooks"), file: "hooks.json" },
      mcp: { enabled: active.includes("mcp"), file: "config.toml" },
      rules: { enabled: active.includes("rules"), file: "AGENTS.md", action: "sync" },
    },
  };
}

const source = { id: "ada", lastAgent: "Codex", updatedAt: 100 } as HotCapsule;
const receipt = { capsuleId: source.id, sourceAgent: "Codex", targetAgent: "Codex", at: 110 } as HookReceipt;

test("guide selects the available way to continue and explicitly requests Kada for on-demand queries", () => {
  assert.equal(agentMode(tool()), "off");
  assert.equal(agentMode(tool("rules")), "rules");
  assert.equal(agentMode(tool("mcp", "rules")), "query");
  assert.equal(agentMode(tool("hooks", "mcp")), "automatic");
  assert.match(questionFor(tool("mcp")), /Kada/i);
  assert.notEqual(questionFor(tool("mcp")), questionFor(tool("hooks", "mcp")));
});

test("disconnected agents show supported features, configured agents show only enabled ones", () => {
  const disconnected = tool();
  assert.equal(agentUse(disconnected), agentUse(tool("hooks", "mcp", "rules")));
  assert.equal(agentUse({ ...disconnected, channels: { mcp: disconnected.channels.mcp } }), agentUse(tool("mcp")));
  assert.match(agentUse(tool("hooks")), /自动/);
  assert.doesNotMatch(agentUse(tool("mcp", "rules")), /自动/);
  assert.notEqual(agentUse(tool("rules")), agentUse(tool("mcp")));
});

test("same-agent requests count for automatic context only, after both the snapshot and the check start", () => {
  const codex = tool("hooks", "mcp");
  assert.equal(onlineRequest(source, codex, [receipt], receipt.at), receipt);
  assert.equal(onlineRequest(source, codex, [receipt], receipt.at + 1), undefined);
  assert.equal(onlineRequest(source, codex, [{ ...receipt, at: source.updatedAt - 1 }]), undefined);
  for (const other of [tool("mcp"), tool("rules"), tool()]) {
    assert.equal(onlineRequest(source, other, [receipt]), undefined);
  }
});

test("receipt matching accepts Gemini's display alias but requires the right project, source and recipient", () => {
  const gemini = { ...tool("hooks"), name: "Gemini CLI", target: "gemini" as const };
  const match = { ...receipt, targetAgent: "Gemini" };
  const others = [receipt, { ...match, capsuleId: "atlas" }, { ...match, sourceAgent: "Claude Code" }];
  assert.equal(onlineRequest(source, gemini, others), undefined);
  assert.equal(onlineRequest(source, gemini, [...others, match]), match);
});

test("only another configured progress reader can take over, with mode-specific instructions", () => {
  const anti = { ...tool("mcp"), target: "antigravity" as const, name: "Antigravity" };
  const items = [tool("hooks"), { ...tool("rules"), name: "Rules" }, anti, { ...anti, connected: false }];
  assert.deepEqual(receivers(items, source), [anti]);
  assert.deepEqual(receivers([{ ...tool("hooks"), name: "Gemini CLI" }], { ...source, lastAgent: "Gemini" }), []);
  assert.match(resumeHint(anti), /同一项目目录.*用 Kada 查/);
  assert.match(resumeHint(tool("hooks")), /hooks/);
  assert.equal(watchLabel(true, { until: 200 }), "仅更新所选日期");
  assert.equal(watchLabel(true, { until: 200, resumeAt: 300 }), "后台自动更新中");
  assert.equal(watchLabel(false), "后台更新未开启");
});
