import { useState } from "react";
import { ArrowRight, Plug } from "lucide-react";
import { type HotCapsule, type UnifiedToolsStatus, type UnifiedToolItem } from "./api";
import { agentMode, receivers, resumeHint } from "./agent-guide";
import { isolated } from "./AgentGuide";
import { BrandIcon } from "./BrandIcon";

export function Receiver({ source, tools, error, connect }: {
  source: HotCapsule; tools?: UnifiedToolsStatus; error?: string; connect: (item?: UnifiedToolItem) => void;
}) {
  const [preferred, select] = useState("");
  const choices = receivers(tools?.items ?? [], source);
  const target = choices.find(t => t.target === preferred) ?? choices[0];
  if (error) return <button className="secondary" onClick={() => connect()}>检查 Agent 连接</button>;
  if (!tools) return <small>正在检查 Agent 连接…</small>;
  if (!target) return <div className="sync-next">
    <p>换个 Agent 继续？连接一次，就能在同一项目的新对话里接着做。</p>
    <button className="primary" onClick={() => connect()}><Plug />选择接手的 Agent<ArrowRight /></button>
  </div>;
  return <div className="sync-next">
    <div className="receiver-line">
      <BrandIcon brand={target.target} size="sm" />
      {choices.length > 1 ? <select aria-label="接手的 Agent" value={target.target} onChange={e => select(e.target.value)}>
        {choices.map(item => <option key={item.target} value={item.target}>{item.name}</option>)}
      </select> : <strong>{target.name}</strong>}
      <small>{agentMode(target) === "query" ? "按需查询" : "自动获取"}</small>
      <button className="accent" onClick={() => connect(target)}>连接设置</button>
    </div>
    <p>首次配置后重启 {target.name}。{resumeHint(target)}</p>
    {isolated && <small>日常 Agent 无法访问隔离环境。</small>}
  </div>;
}
