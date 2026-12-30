import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowRight, Check, ChevronDown, ChevronLeft, ChevronRight, Copy, Ellipsis, Eye, EyeOff, FolderGit2,
  GitBranch, LayoutDashboard, LoaderCircle, Plug, RefreshCw, ShieldCheck, X,
} from "lucide-react";
import { errorText, readHandoff, request, time, type UnifiedToolsStatus, type HotCapsule, type LiveFeedStatus, type MemoryAtom, type MemoryWikiStatus, type Portrait } from "./api";
import { Notes } from "./CompanionMemory";
import { canReadProjects, copyProgress, projectNotes, type Handoff } from "./companion-data";
import { SyncConsent } from "./SyncConsent";
import { Receiver } from "./Receiver";
import { useResource } from "./useKada";
import { useHistoryReport } from "./HistoryFlow";
import { isolated } from "./AgentGuide";
import { watchLabel } from "./agent-guide";
import { splitSessionProgress } from "../../src/session-progress";
import { Mascot } from "./Topbar";
import { native, petHidden, windowAction } from "./native";

const close = () => windowAction("close");
const mac = navigator.platform.startsWith("Mac");
type Page = "notes" | "loading" | "results" | "projects" | "progress" | "original" | "done" | "failed";

function Panel({ title, back, children }: { title: string; back?: () => void; children: ReactNode }) {
  const [menu, setMenu] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (menu) { setMenu(false); more.current?.focus(); }
      else close();
    }
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [menu]);
  return <div className="companion" data-companion="">
    <header>
      {back ? <button className="icon" aria-label="返回" onClick={back}><ChevronLeft /></button> :
        <img width="22" height="22" src="/ui/kada-companion.png" alt="" />}
      <strong>{title}</strong>
      <button className="icon" aria-label="更多" aria-expanded={menu} ref={more}
        onClick={() => setMenu(!menu)}><Ellipsis /></button>
      <button className="icon" aria-label="收起窗口" onClick={close}><X /></button>
    </header>
    {menu && <>
      <div className="pet-dismiss" onClick={() => setMenu(false)} />
      <nav aria-label="更多操作">
        <button onClick={() => windowAction("manage")}><LayoutDashboard />打开 Kada</button>
        <button onClick={() => windowAction("settings")}><ShieldCheck />资料与权限</button>
        <button onClick={() => windowAction("connect")}><Plug />连接 Agent</button>
        {native && <button onClick={() => windowAction(petHidden ? "show-pet" : "hide-pet")}>
          {petHidden ? <><Eye />显示桌宠</> : <><EyeOff />隐藏桌宠，只留{mac ? "菜单栏" : "系统托盘"}</>}
        </button>}
      </nav>
    </>}
    {children}
  </div>;
}

function Loading({ children }: { children: ReactNode }) {
  return <section className="pet-center" role="status"><LoaderCircle className="spin" />{children}</section>;
}

export function CompanionGate({ connecting, error, retry }: { connecting: boolean; error: string; retry: () => void }) {
  return <Panel title="Kada">{connecting ? <Loading>正在连接本机服务…</Loading> : <>
    <section><h1>暂时无法连接 Kada</h1><p>{error || "请重新打开桌宠。"}</p></section>
    <footer><button className="primary" onClick={retry}><RefreshCw />重新连接</button></footer>
  </>}</Panel>;
}

function Summary({ capsule: c, choose, inspect, notes, openNotes }: {
  capsule: HotCapsule;
  choose?: () => void;
  inspect: () => void;
  notes: MemoryAtom[] | undefined;
  openNotes: () => void;
}) {
  const request = c.recentRequests.at(-1);
  const outcome = c.lastOutcome || c.recentCommits[0];
  const note = notes?.[0];
  const finding = c.recentFixes[0] || c.verifiedFindings?.[0];
  const summary = note?.content || finding;
  return <section className="pet-summary">
    <div className="pet-row">
      {choose ? <button className="pet-project" onClick={choose} title="切换项目">
        <span>{c.project}</span><ChevronDown /></button> : <h1>{c.project}</h1>}
      <small>{c.lastAgent}{c.updatedAt ? " · " + time(c.updatedAt) : ""}</small>
    </div>
    <div className="pet-location">
      {c.branch && <><GitBranch /><code title={c.branch}>{c.branch}</code></>}
      {c.projectPath && <code title={c.projectPath}>{c.projectPath}</code>}
    </div>
    {note && notes ? <button className="pet-memory" onClick={openNotes}>
      <span>从对话中保存的 {notes.length} 条记忆<ChevronRight /></span>
      <span className="pet-clamp">{note.content}</span>
    </button> : finding && <div className="pet-memory">
      <span>{c.recentFixes[0] ? "上次的解决办法" : "从对话中记下的经验"}</span>
      <p className="pet-clamp">{finding}</p>
    </div>}
    {outcome && (!summary || (!summary.includes(outcome) && !outcome.includes(summary))) ?
      <><small>{c.lastOutcome ? "上次的进度" : "最近提交"}</small><p className="pet-clamp">{outcome}</p></> :
      request ? <><small>当时的要求</small><p className="pet-clamp">{request}</p></> :
      !summary && <p>{c.dirtyCount ? "有 " + c.dirtyCount + " 处未提交的改动。" : "还没有记录到工作结果。"}</p>}
    {notes === undefined && <small>暂时无法读取本机记忆，仍可复制进度。</small>}
    <button className="pet-link" onClick={inspect}>查看复制原文<ChevronRight /></button>
  </section>;
}

export function Companion({ initial }: { initial: Portrait }) {
  const [portrait, setPortrait] = useState(initial);
  if (canReadProjects(portrait)) return <ProjectPanel portrait={portrait} />;
  if (portrait.decision === "disabled" || portrait.decision === "allowed") return <Panel title="Kada">
    <section className="pet-center"><ShieldCheck /><h1>项目对话读取已关闭</h1>
      <p>{portrait.decision === "disabled" ? "本机服务已关闭资料扫描。" : "可在资料与权限中选择允许 Kada 读取的内容。"}</p>
    </section>
    <footer><button className="primary" onClick={() => windowAction("settings")}>查看资料与权限</button></footer>
  </Panel>;
  return <Panel title="Kada"><SyncConsent compact onAllowed={setPortrait} later={close} /></Panel>;
}

function ProjectPanel({ portrait }: { portrait: Portrait }) {
  const [page, setPage] = useState<Page>("results");
  const [revision, refresh] = useState(0);
  const history = useHistoryReport(portrait.selection.history ? "history" : "", revision);
  const report = history.data?.phase === "ready" ? history.data : history.previous;
  const ready = !portrait.selection.history || !!report;
  const feed = useResource(ready ? "live" : "", report?.updatedAt ?? revision, () => request<LiveFeedStatus>("environment/live-feed"), 5000);
  const projects = feed?.value?.hotCapsules ?? [];
  const [selected, select] = useState("");
  const latest = projects.find(c => c.id === selected) ?? projects[0];
  const tools = useResource(latest ? "tools" : "", revision, () => request<UnifiedToolsStatus>("environment/tools"), 15000);
  const [pack, setPack] = useState<Handoff>();
  const [copying, setCopying] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  const wiki = useResource(pack ? "wiki" : "", revision, () => request<MemoryWikiStatus>("environment/wiki"));
  const notes = wiki?.value && projectNotes(wiki.value.atoms, pack?.capsule.projectPath);
  const progress = splitSessionProgress(latest?.lastOutcome ?? "");
  function failed(e: unknown) {
    setError(errorText(e));
    setPack(undefined);
    setPage("failed");
  }
  async function choose(source: HotCapsule) {
    setPage("loading");
    try {
      setPack(await readHandoff(source));
      setNotice("");
      setPage("progress");
    } catch (e) { failed(e); }
  }
  async function retry() {
    setError("");
    try {
      if (portrait.selection.history) await request("environment/history", { action: "refresh" });
      history.retry();
      refresh(i => i + 1);
      setPage("results");
    } catch (e) { failed(e); }
  }
  async function copy(data: Handoff) {
    setCopying(true);
    try {
      const result = await copyProgress(data);
      if (result.state === "copied") { setPage("done"); return; }
      setPack(result.latest);
      setPage("original");
      if (result.state === "changed") {
        setNotice("进度已更新，请核对下方原文后再复制。");
      } else {
        setNotice("请按 " + (mac ? "⌘C" : "Ctrl+C") + " 手动复制选中的原文。");
        requestAnimationFrame(() => { field.current?.focus(); field.current?.select(); });
      }
    } catch (e) { failed(e); } finally { setCopying(false); }
  }
  const back = copying ? undefined :
    page === "original" || page === "notes" ? () => setPage("progress") :
    page === "projects" || page === "progress" ? () => setPage("results") : undefined;
  const title = page === "original" ? "复制原文" : page === "progress" ? "项目记忆" :
    page === "notes" ? "本机记忆" : page === "projects" ? "最近项目" : "Kada";
  const status = history.data;
  if (page === "failed" || history.error || status?.phase === "failed" || feed?.error) return <Panel title="Kada">
    <section role="alert"><h1>暂时无法更新项目</h1><p>{error || history.error || feed?.error || "请检查资料权限和本机存储空间。"}</p></section>
    <footer><button className="primary" onClick={retry}><RefreshCw />重试</button>
      <button onClick={() => windowAction("settings")}>查看资料与权限</button></footer>
  </Panel>;
  if (!ready) return <Panel title="Kada">
    <section className="pet-center sync-busy" role="status">
      <Mascot size={88} />
      <h1>{status?.phase === "saving" ? "正在保存项目进度" : status?.phase === "reading" ? "正在整理历史对话" : "正在查找本机对话"}</h1>
      <progress aria-label="整理进度" value={status?.total ? status.processed : undefined} max={status?.total || 1} />
      <p>{status?.total ? "已处理 " + status.processed + " / " + status.total + " 份记录。" : ""}收起窗口后会继续整理。</p>
    </section>
    <footer><button className="primary" onClick={close}>收起窗口</button></footer>
  </Panel>;
  if (!feed?.value || page === "loading") return <Panel title="Kada"><Loading>正在读取项目进度…</Loading></Panel>;
  return <Panel title={title} back={back}>
    {page === "results" && <>
      <section className="pet-live">
        <small className="sync-state" role="status" data-watching={feed.value.watching}>
          {watchLabel(feed.value.watching, portrait.selection.historyRange)}
          {report && " · " + report.projects + " 个项目 · " + report.imported + " 段对话"}
        </small>
        {!!report?.warnings && <small role="alert">部分来源无法读取，可在 Kada 查看明细。</small>}
        {latest ? <>
          <div className="pet-row">
            {projects.length > 1 ? <button className="pet-project" onClick={() => setPage("projects")} title="切换项目"><span>{latest.project}</span><ChevronDown /></button> :
              <h1>{latest.project}</h1>}
            <small>{latest.lastAgent} · {time(latest.updatedAt)}</small>
          </div>
          <button className="pet-snippet" onClick={() => void choose(latest)}>
            <span className="pet-clamp">{progress.progress || latest.recentRequests.at(-1) || "查看项目进度"}</span><ChevronRight />
          </button>
          {progress.nextStep && <p className="pet-clamp"><strong>下一步</strong>　{progress.nextStep}</p>}
          <Receiver source={latest} tools={tools?.value} error={tools?.error} connect={() => windowAction(`connect/${latest.id}`)} />
        </> : <div className="pet-intro">
          <h1>{report?.unassigned ? "有对话还没关联项目" : "暂未找到项目对话"}</h1>
          <p>{report?.unassigned ? "缺少项目路径的记录只能在本机查阅。" :
            isolated ? "在 Kada 查看导入明细，或调整副本的时间范围。" :
            portrait.selection.historyRange?.until && !portrait.selection.historyRange.resumeAt ? "在 Kada 调整时间范围，或选择同时收录新消息。" :
            "在 Codex 或 Claude Code 的项目目录完成一次对话。开启后台更新后，进度会自动出现在这里。"}</p>
        </div>}
      </section>
      <footer>
        {isolated && <small>隔离体验 · 仅检查历史副本</small>}
        <button className="secondary" onClick={() => windowAction("manage")}><LayoutDashboard />打开 Kada</button>
      </footer>
    </>}
    {page === "projects" && <>
      <section>{projects.map(c => <button className="pet-choice" key={c.id} onClick={() => { select(c.id); setPage("results"); }}>
        <FolderGit2 /><span><strong>{c.project}</strong><small>{c.lastAgent} · {time(c.updatedAt)}</small>
          {c.projectPath && <code>{c.projectPath}</code>}</span><ChevronRight />
      </button>)}</section>
      <footer><button onClick={() => windowAction("manage")}>查看所有项目<ChevronRight /></button></footer>
    </>}
    {page === "notes" && pack && notes && <>
      <Notes project={pack.capsule.project} notes={notes} />
      <footer><button onClick={() => setPage("progress")}>返回项目进度</button></footer>
    </>}
    {(page === "progress" || page === "original") && pack && <>
      {page === "progress" ? <Summary capsule={pack.capsule} notes={notes} openNotes={() => setPage("notes")} choose={copying || projects.length < 2 ? undefined : () => setPage("projects")}
        inspect={() => { setNotice(""); setPage("original"); }} /> :
        <section className="pet-original">{notice && <p role="status">{notice}</p>}
          <textarea ref={field} aria-label="复制原文" readOnly value={pack.markdown} /></section>}
      <footer>
        <button className="primary" onClick={() => windowAction(`projects/${pack.capsule.id}`)}>查看项目知识树<ArrowRight /></button>
        <button disabled={copying} onClick={() => void copy(pack)}>
          {copying ? <LoaderCircle className="spin" /> : <Copy />}复制项目进度
        </button>
        <small>原文可能含项目路径、文件名和操作指令。</small>
      </footer>
    </>}
    {page === "done" && pack && <>
      <section className="pet-center" role="status"><Check /><h1>已复制「{pack.capsule.project}」的进度</h1>
        <p>在 Codex 或 Claude Code 里新建对话，按 {mac ? "⌘V" : "Ctrl+V"} 粘贴，补充下一步要做的事，再发送。</p>
      </section>
      <footer>
        <button className="primary" onClick={close}>收起</button>
      </footer>
    </>}
  </Panel>;
}
