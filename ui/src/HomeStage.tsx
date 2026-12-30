import { splitSessionProgress } from "../../src/session-progress";
import { useState } from "react";
import {
  ArrowRight, BookOpen, ChevronRight, CircleUserRound, FolderGit2, LoaderCircle,
  Network, Plug, RefreshCw, ShieldCheck, Sparkles,
} from "lucide-react";
import { time } from "./api";
import { isolated, trial } from "./AgentGuide";
import { receivers } from "./agent-guide";
import { Receiver } from "./Receiver";
import { SyncConsent } from "./SyncConsent";
import { HistoryDepth, HistorySetup, HistoryStatus, HistorySummary, Timeline, type Report } from "./HistoryFlow";
import { BrandIcon } from "./BrandIcon";
import { Mascot } from "./Topbar";
import { useKada } from "./useKada";

function Companion() {
  return <div className="home-companion" aria-hidden="true">
    <svg viewBox="0 0 228 134" fill="currentColor">
      <path d="M12 52h4v5h5v4h-5v5h-4v-5H7v-4h5zM178 14h5v7h7v5h-7v7h-5v-7h-7v-5h7z" />
      <path opacity=".5" d="M47 24h7v7h-7zM204 71h6v6h-6zM35 91h6v6h-6z" />
      <ellipse cx="114" cy="114" rx="55" ry="6" opacity=".16" />
    </svg>
    <Mascot size={128} />
  </div>;
}

function StartHere() {
  const { portrait, setPortrait, openTask } = useKada();
  const [later, defer] = useState(false);
  const disabled = portrait.decision === "disabled";
  return <div className="first-visit">
    {disabled || later ? <>
      <Companion />
      <h1>尚未读取项目对话</h1>
      <p>{disabled ? "本机服务已关闭资料扫描。" : "需要记住项目进度时，随时可以点桌宠开启。"}</p>
      {!disabled && <button className="primary" onClick={() => defer(false)}>查看读取范围</button>}
      <button className="secondary" onClick={() => openTask(null)}>和 Kada 对话</button>
    </> : <SyncConsent onAllowed={setPortrait} later={() => defer(true)} />}
  </div>;
}

function MemoryOverview() {
  const { navigate, preferences, tools, toolsError, playbooks } = useKada();
  const connected = toolsError ? [] : tools?.items.filter(t => t.connected) ?? [];
  return <section className="memory-overview" aria-labelledby="memory-title">
    <h2 id="memory-title">更多用法</h2>
    <button onClick={() => navigate("connect")}>
      <Plug /><strong>连接 Agent</strong><span>{toolsError ? "暂时无法读取连接" : connected.length ?
        "已配置 " + connected.slice(0, 3).map(t => t.name).join("、") + (connected.length > 3 ? " 等 " + connected.length + " 个 Agent" : "") :
        "让 Codex、Claude Code 等 Agent 查询项目记忆"}</span>
      <span className="memory-value">
        <span className="connection-logos">{connected?.slice(0, 4).map(item => <BrandIcon key={item.target} brand={item.target} size="sm" />)}</span>
        {toolsError ? "检查连接" : tools && (connected.length ? "管理连接" : "去连接")}
      </span><ChevronRight />
    </button>
    <button onClick={() => navigate("me")}>
      <CircleUserRound /><strong>我的偏好</strong><span>告诉 Agent 你习惯怎样工作</span>
      <span className="memory-value">{preferences && (preferences.length ? preferences.length + " 条" : "添加偏好")}</span><ChevronRight />
    </button>
    <button onClick={() => navigate("playbooks")}>
      <BookOpen /><strong>做事习惯</strong><span>下次做同类工作时沿用的做法</span>
      <span className="memory-value">{playbooks.length ? playbooks.length + " 类" : "查看做法"}</span><ChevronRight />
    </button>
  </section>;
}

function Results({ history, choose }: { history?: Report; choose: () => void }) {
  const [expanded, expand] = useState("");
  const [search, filter] = useState("");
  const { projects, portrait, liveFeed, projectsError, reload, showDialog, openProject, navigate, busy, scanLiveFeed, digest,
    tools, toolsError, setSelectedProject, setTrialAgent } = useKada();
  const [all, setAll] = useState(false);
  const sessions = portrait.selection.sessions;
  const recent = liveFeed?.hotCapsules[0];
  const filtered = projects.filter(p => (p.label + " " + (p.path ?? "")).toLowerCase().includes(search.toLowerCase().trim()));
  const outcome = splitSessionProgress(recent?.lastOutcome ?? "");
  function continueProject(id: string, preferred?: string) {
    const source = liveFeed?.hotCapsules.find(c => c.id === id);
    const other = !toolsError && source ? receivers(tools?.items ?? [], source)[0] : undefined;
    setTrialAgent(preferred ?? other?.target ?? "");
    setSelectedProject("capsule:" + id);
    navigate("connect");
  }
  const notes = projects.reduce((count, p) => count + p.atoms.length, 0);
  const model = portrait.model;
  const canUseSessions = portrait.selection.modelSessions && digest?.includeSessions !== false;
  return <>
    <section className="home-progress results">
      <Companion />
      <div className="result-copy">
        <h1>{recent ? "继续处理 " + recent.project : projects.length ? "发现 " + projects.length + " 个项目" : projectsError ? "暂时无法读取项目" : history ? history.unassigned ? "已收录对话，暂未关联项目" : "所选时间内没有可用对话" : "还没找到本机项目"}</h1>
        {projectsError && <p role="alert">部分资料读取失败，结果可能不全。<button className="accent" onClick={reload}>重试</button></p>}
        {recent ? <>
          <small>{recent.lastAgent} · {time(recent.updatedAt)}</small>
          {recent.recentRequests.length > 0 && <p className="recent-excerpt"><strong>上次请求</strong>　{recent.recentRequests.at(-1)}</p>}
          {outcome.progress && <p className="recent-excerpt"><strong>Agent 回复</strong>　{outcome.progress}</p>}
          {recent.priorProgress && <p className="recent-excerpt"><strong>此前进展</strong>　{recent.priorProgress}</p>}
          {!recent.lastOutcome && history && <p>这条请求还没有对应的最终回复，建议先核对完成情况。</p>}
          {outcome.nextStep && <p className="recent-excerpt"><strong>下一步</strong>　{outcome.nextStep}</p>}
          <Receiver source={recent} tools={tools} error={toolsError} connect={item => continueProject(recent.id, item?.target)} />
        </> : !!projects.length && <p>{notes ? "已有 " + notes + " 条项目记忆。" : "还没有保存项目记忆。"}打开知识树，查看架构、运行方式和最近进展。</p>}
        {!sessions ? <>
          <p>本机会话读取已关闭。允许读取后，可以从近期对话查找项目进度。</p>
          <button className="secondary" onClick={() => navigate("updates")}><ShieldCheck />管理资料权限</button>
        </> : <>
          {!projects.length && !projectsError && history && <p>{history.unassigned ? "可以在下方查找原对话。缺少项目路径的记录只留在本机，不参与跨 Agent 交接。" : "可在下方调整时间范围。"}</p>}
          {!projects.length && !projectsError && !history && <p>在 Codex 或 Claude Code 中打开 Git 项目，完成一次对话，Kada 会在后台更新。</p>}
          {!history && <div className="result-refresh"><span>{liveFeed?.updatedAt ? time(liveFeed.updatedAt) + " · " : ""}近期对话与本机资料</span>
            <button className="accent" disabled={!!busy} onClick={scanLiveFeed}>
              <RefreshCw className={busy === "live-scan" ? "spin" : ""} />{busy === "live-scan" ? "扫描中…" : "重新扫描"}</button>
          </div>}
        </>}
      </div>
    </section>
    {history && <HistorySummary data={history} choose={choose} />}
    {!history && <button className="accent" onClick={choose}>选择时间并导入历史对话<ArrowRight /></button>}
    {!!projects.length && <>
      <section className="result-list" aria-label="本机项目">
        <div className="home-heading">
          <h2>项目知识树{recent && !history && <small>{projects.length} 个项目 · {notes} 条项目记忆</small>}</h2>
          {projects.length > 3 && <button onClick={() => setAll(!all)} aria-expanded={all}>{all ? "只看前三个" : "查看全部 " + projects.length + " 个项目"}<ChevronRight /></button>}
        </div>
        {all && <input className="history-search" placeholder="搜索项目名称或路径" aria-label="搜索项目" value={search} onChange={e => filter(e.target.value)} />}
        {all && !filtered.length && <p>没有匹配的项目</p>}
        {(all ? filtered : projects.slice(0, 3)).map(p => {
          const snapshot = p.capsule;
          const duplicate = projects.some(q => p.id !== q.id && p.label === q.label);
          const sub = duplicate ? p.path || "未绑定项目路径" : snapshot?.lastOutcome || snapshot?.recentRequests.at(-1) || p.anatomy?.description || p.repo?.description || p.continuity?.summary || p.path || p.atoms[0]?.title;
          return <div key={p.id}><div className="result-row">
            <button className="result-project" title={p.path || p.label} onClick={() => openProject(p.id)}>
              <FolderGit2 /><span><strong>{p.label}</strong><small>{sub}</small></span>
              <span className="result-action"><Network />查看知识树<ChevronRight /></span>
            </button>
            {snapshot && history && <button className="result-preview" aria-expanded={expanded === p.id}
              onClick={() => expand(expanded === p.id ? "" : p.id)}>{expanded === p.id ? "收起对话" : (snapshot.sessionCount ?? "") + " 段对话"}</button>}
            {snapshot && <button className="result-preview" aria-label={"用 Agent 继续处理 " + p.label}
              onClick={() => continueProject(snapshot.id)}>用 Agent 继续</button>}
          </div>
          {expanded === p.id && snapshot && history && <Timeline id={snapshot.id} stamp={history.updatedAt} />}
          </div>;
        })}
      </section>
      {recent && !history && <MemoryOverview />}
      {history ? history.projects > 0 && <HistoryDepth data={history} key={JSON.stringify([model, portrait.baseUrl, canUseSessions, history.updatedAt])} /> : <div className="result-model">
        <Sparkles /><div><strong>{model ? "已配置模型，可进一步整理偏好" : "想从资料中提炼个人偏好？"}</strong>
          <p>{!model ? "配置模型后可在「我的偏好」中手动整理。发送对话片段需要另行授权。" :
            canUseSessions ? "在「我的偏好」中选择「用模型整理偏好」，会用到已授权的对话片段。" :
              "在「我的偏好」中可手动整理资料。要使用对话片段，请先在设置中开启相应权限和同步。"}</p>
        </div>
        <button className="secondary" onClick={() => model ? navigate("me") : showDialog({ kind: "model" })}>{model ? "我的偏好" : "配置模型"}</button>
      </div>}
    </>}
    {(!recent || !projects.length) && <MemoryOverview />}
  </>;
}

export function HomeStage() {
  const { memoryOn, projectsLoading, portrait } = useKada();
  const [choosing, setChoosing] = useState(false);
  const choose = () => setChoosing(true);
  const results = (history?: Report) => projectsLoading ? <p role="status"><LoaderCircle className="spin" /> 正在读取本机项目…</p> :
    <Results history={history} choose={choose} />;
  return <div className="stage-inner home-inner">
    {isolated && memoryOn && <p className="history-lab">隔离体验 · 使用本机历史副本，原目录的后续变化不会同步到这里</p>}
    {trial && <p className="history-lab">隔离体验 · 仅使用示例历史和体验环境中产生的对话</p>}
    {choosing ? <HistorySetup back={() => setChoosing(false)} /> :
      !memoryOn ? <StartHere /> : portrait.selection.history ? <HistoryStatus key={JSON.stringify(portrait.selection.historyRange)} complete={results} /> : results()}
  </div>;
}
