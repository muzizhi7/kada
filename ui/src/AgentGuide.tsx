import { splitSessionProgress } from "../../src/session-progress";
import { useEffect, useState } from "react";
import { Check, Copy, FolderGit2, RefreshCw } from "lucide-react";
import { type HotCapsule, type UnifiedToolItem, time } from "./api";
import { agentMode, onlineRequest, questionFor, receivers, toolName } from "./agent-guide";
import { useKada } from "./useKada";
import { BrandIcon } from "./BrandIcon";

// Only explicitly marked demo builds use the isolated home. Never infer this
// from a port number, project label or the user's data directory.
export const trial = import.meta.env.VITE_KADA_TRIAL === "1";
export const isolated = import.meta.env.VITE_KADA_ISOLATED === "1";

function RequestCheck({ source, target }: { source: HotCapsule; target: UnifiedToolItem }) {
  const { liveFeed, liveFeedError, reload, setSelectedProject } = useKada();
  // A reply can update the live feed before the receipt comes in.
  const [check, setCheck] = useState<{ source: HotCapsule; since: number }>();
  const since = check?.since ?? 0;
  const [elapsed, setElapsed] = useState(false);
  const receipt = onlineRequest(check?.source ?? source, target, liveFeed?.receipts ?? [], since);
  useEffect(() => {
    if (!since || receipt) return;
    const timer = window.setTimeout(() => setElapsed(true), 30_000);
    return () => window.clearTimeout(timer);
  }, [since, !!receipt]);
  return <details className="request-check">
    <summary>怎么知道 {target.name} 请求了进度？</summary>
    <div>
      <span role="status">
        {liveFeedError ? "暂时无法读取请求记录。" : receipt ?
          time(receipt.at) + "，Kada 已应 " + target.name + " 的请求生成「" + source.project + "」的进度。请再核对回答。" :
          !since ? "点「检查新请求」后，在新对话中提问。这里只能看到在线请求。" :
          elapsed ? "30 秒内没看到新请求。请核对项目目录和 Agent 权限。离线读取没有在线记录。" :
          "正在等 " + target.name + " 请求这个项目的进度…"}
      </span>
      {liveFeedError ? <button className="secondary" onClick={reload}>重试</button> :
        (!since || receipt || elapsed) && <button className="secondary" onClick={() => {
          setSelectedProject("capsule:" + source.id);
          setCheck({ source, since: Date.now() }); setElapsed(false);
        }}>{since ? "重新检查" : "检查新请求"}</button>}
    </div>
  </details>;
}

function TryQuestion({ target, source }: { target: UnifiedToolItem; source: HotCapsule }) {
  const { copy } = useKada();
  const [copied, setCopied] = useState(false);
  const automatic = agentMode(target) === "automatic";
  const question = questionFor(target);
  return <>
    <p>首次配置后重启 {target.name}，打开「{source.project}」目录。
      {automatic && target.target === "codex" ? <>输入 <code>/hooks</code>，只允许你核对过的 Kada 命令，再开新对话。</> :
        automatic ? "在新对话里试着提问。" : "在新对话里请它查询 Kada 的记忆。"}</p>
    <div className="trial-question">
      <span>{question}</span>
      {!isolated && <button className="primary" onClick={async () => {
        if (await copy(question, "已复制提问。请粘贴到 " + target.name + " 的新对话中。")) setCopied(true);
      }}>{copied ? <Check /> : <Copy />}{copied ? "已复制提问" : "复制提问"}</button>}
    </div>
    {!isolated && <p className="trial-help">{automatic ? "看看回答是否提到了上次的进度。" :
      "这类查询不会显示在线记录。请对照上次的进度核对回答。"}</p>}
  </>;
}

function ProgressTrial({ target, source }: { target: UnifiedToolItem; source: HotCapsule }) {
  const { showDialog, busy, openProject } = useKada();
  const excerpt = source.lastOutcome || source.recentRequests.at(-1);
  return <div className="trial-content">
    {isolated && <p>仅在隔离环境生效，日常使用的 {target.name} 无法访问这里的进度。</p>}
    <TryQuestion target={target} source={source} />
    <div className="trial-reference">
      <div>
        <strong>{source.lastOutcome ? "上次进度" : source.recentRequests.length ? "上次请求" : "项目记录"}</strong>
        <span> · {source.lastAgent} · {time(source.updatedAt)}</span>
        {excerpt && <p>{excerpt}</p>}
      </div>
      <button className="secondary" disabled={!!busy}
        onClick={() => showDialog({ kind: "handoff", id: source.id, agentName: target.name })}>预览完整进度</button>
    </div>
    <div className="trial-path">
      <button className="accent" onClick={() => openProject("capsule:" + source.id)}><FolderGit2 />查看知识树</button>
      {source.projectPath && <code>{source.projectPath}</code>}
    </div>
    {!isolated && agentMode(target) === "automatic" &&
      <RequestCheck source={source} target={target} />}
  </div>;
}

export function AgentGuide() {
  const { tools, liveFeed, liveFeedError, selectedProject, setSelectedProject, projects, portrait,
    trialAgent, setTrialAgent, toggleTool, busy, scanLiveFeed, reload, navigate, showDialog } = useKada();
  const choices = tools?.items.filter(t => t.connected) ?? [];
  const sources = liveFeed?.hotCapsules ?? [];
  const wanted = projects.find(p => p.id === selectedProject || p.path === selectedProject)?.capsule?.id;
  const current = sources.find(s => s.id === wanted || "capsule:" + s.id === selectedProject) ?? sources[0];
  const available = trial ? choices : (tools?.items ?? []).filter(t => t.connected || t.channels.mcp || t.channels.hooks);
  const target = available.find(t => t.target === trialAgent) ??
    (current ? receivers(choices, current)[0] : choices[0]);
  if (!target || (trial && !["codex", "antigravity"].every(name => choices.some(t => t.target === name)))) {
    if (!portrait.selection.sessions) return <p>读取项目对话已关闭，可在「资料与权限」中开启。</p>;
    if (liveFeedError) return <button className="secondary" onClick={reload}>重新读取进度</button>;
    if (!current || !tools) return null;
    const { progress, nextStep } = splitSessionProgress(current.lastOutcome ?? "");
    return <section className="agent-trial connect-preview" aria-label="要继续的项目">
      <div><strong>{current.project}</strong> · {current.lastAgent} · {time(current.updatedAt)}</div>
      <p>{progress || current.recentRequests.at(-1)}</p>
      {nextStep && <p><strong>下一步</strong>　{nextStep}</p>}
      {trial ? <small>切换到 Antigravity 后，在同一项目的新对话里说「用 Kada 查一下上次的进度，接着做下一步」。</small> :
        <div className="trial-selectors">
          <span>从 {current.lastAgent} 切换到</span>
          <label><select aria-label="选择接手的 Agent" value="" onChange={event => setTrialAgent(event.target.value)}>
            <option disabled value="">选择接手的 Agent</option>
            {available.filter(t => t.name !== toolName(current.lastAgent)).map(t =>
              <option key={t.target} value={t.target}>{t.name}{t.connected ? " · 已配置" : !t.detected ? " · 未检测到" : ""}</option>)}
          </select></label>
        </div>}
    </section>;
  }
  const mode = agentMode(target);
  const progress = mode === "automatic" || mode === "query";
  return <section className="agent-trial" aria-label="配置后的使用方法">
    <div className="trial-selectors">
      <label><BrandIcon brand={target.target} size="sm" />
        <select aria-label="使用哪个 Agent" value={target.target} onChange={event => setTrialAgent(event.target.value)}>
          {available.map(t => <option key={t.target} value={t.target}>{t.name}{t.connected ? "" : " · 未连接"}</option>)}
        </select>
      </label>
      {(progress || !target.connected) && current && portrait.selection.sessions && !liveFeedError && <>
        <span>继续处理</span>
        <label><FolderGit2 />
          <select aria-label="要继续的项目" value={current.id}
            onChange={event => setSelectedProject("capsule:" + event.target.value)}>
            {sources.map(s => <option key={s.id} value={s.id}>
              {s.project}{sources.some(other => other !== s && other.project === s.project) && " · " + (s.projectPath || s.id)}
            </option>)}
          </select>
        </label>
      </>}
    </div>
    {!target.connected ? <div className="trial-content">
      <p>{!target.detected && "当前环境未检测到 " + target.name + "，可先写入配置。"}
        {target.channels.hooks ? "启用自动获取后，新对话可以直接接着做。" :
          "首次配置后重启 " + target.name + "，在同一项目的新对话里说「用 Kada 查一下上次的进度，接着做」。"}</p>
      <button className="primary" disabled={!!busy} onClick={() => toggleTool(target.target, true)}>连接 {target.name}</button>
    </div> : !progress ? <div className="trial-content">
      <p>{mode === "rules" ? "只同步了工作约定。在新对话中问它「这个项目有哪些工作约定？」。要查询项目进度，请在高级设置中开启按需查询。" : "请检查连接方式和权限。"}</p>
      {current && <button className="secondary" onClick={() => showDialog({ kind: "handoff" })}>手动复制进度</button>}
    </div> : !portrait.selection.sessions ? <div className="trial-content">
      <p>本机会话读取已关闭。允许读取后，才能从近期对话查找进度。</p>
      <button className="secondary" onClick={() => navigate("updates")}>管理资料权限</button>
    </div> : liveFeedError ? <div className="trial-content">
      <p>暂时无法读取项目进度。</p><button className="secondary" onClick={reload}>重试</button>
    </div> : !liveFeed ? <p role="status">正在查找最近的项目…</p> :
      !current ? <div className="trial-content">
        <p>还没找到项目进度。Kada 会定期检查授权范围内的对话。</p>
        <button className="secondary" disabled={!!busy} onClick={scanLiveFeed}>
          <RefreshCw className={busy === "live-scan" ? "spin" : ""} />立即检查
        </button>
      </div> : <ProgressTrial target={target} source={current}
        key={[target.target, mode, current.id].join("/")} />}
  </section>;
}
