import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Check, ChevronRight, Copy, Folder, FolderGit2, MessageSquare, RefreshCw } from "lucide-react";
import { readHandoff, statusNames, time, type HotCapsule } from "./api";
import { native, pickWorkspace } from "./native";
import { useKada, useResource } from "./useKada";

export function WorkspacePicker() {
  const { workspace, changeWorkspace, meta, showDialog, liveFeed } = useKada();
  const [path, setPath] = useState(workspace);
  const absolute = /^(?:\/|[a-z]:[\\/]|\\\\)/i.test(path.trim());
  useEffect(() => {
    function picked(e: Event) { setPath((e as CustomEvent<string>).detail); }
    window.addEventListener("kada-workspace", picked);
    return () => window.removeEventListener("kada-workspace", picked);
  }, []);
  const folders = new Set([meta.defaultWorkspace, ...(liveFeed?.hotCapsules.flatMap(c => c.projectPath || []) ?? [])]);
  return <form onSubmit={event => {
    event.preventDefault();
    if (!absolute) return;
    changeWorkspace(path);
    showDialog(null);
  }}>
    <label className="field">本机文件夹
      <input value={path} autoComplete="off" placeholder="输入文件夹的绝对路径" onChange={e => setPath(e.target.value)} />
    </label>
    <p>{absolute ? "新对话将在此目录中进行。切换工作区时，各自的草稿会分开保留。" : "请输入本机文件夹的绝对路径。"}</p>
    <div className="picker-list">
      {[...folders].map(folder => <button key={folder} type="button" aria-pressed={path === folder} onClick={() => setPath(folder)}>
        <Folder /><span>{folder === meta.defaultWorkspace && <strong>默认工作区</strong>}<code>{folder}</code></span>
      </button>)}
    </div>
    <footer className="actions">
      {native && <button type="button" className="secondary" onClick={pickWorkspace}>浏览文件夹</button>}
      <button className="primary" disabled={!absolute}>使用此工作区</button>
    </footer>
  </form>;
}

export function HistoryPicker() {
  const { tasks, openTask, showDialog } = useKada();
  const [query, setQuery] = useState("");
  const matches = tasks.filter(t => !t.automation &&
    (t.objective + " " + t.workspace).toLowerCase().includes(query.trim().toLowerCase()));
  return <>
    <input type="search" value={query} aria-label="搜索对话" placeholder="搜索对话或工作区" onChange={e => setQuery(e.target.value)} />
    <div className="picker-list">
      {matches.length === 0 && <p>{query ? "没有匹配的对话。" : "还没有对话。发出第一条消息后，可以从这里继续。"}</p>}
      {matches.map(t => <button key={t.id} onClick={() => { showDialog(null); openTask(t); }}>
        <MessageSquare /><span><strong className="truncate">{t.objective}</strong>
          <small>{statusNames[t.status] || t.status} · {t.workspace}</small></span><ChevronRight />
      </button>)}
    </div>
  </>;
}

function HandoffPreview({ source, setup, agentName }: { source: HotCapsule; setup: () => void; agentName?: string }) {
  const { busy, run, prepareHandoff, tab, tools } = useKada();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<"ready" | "changed" | "copied" | "manual">("ready");
  const field = useRef<HTMLTextAreaElement>(null);
  const preview = useResource(source.id + ":" + attempt, 0, () => readHandoff(source));
  const pack = preview?.value;
  const copying = busy === "copy-capsule";
  const recipient = agentName || "你常用的 Agent";
  const shortcut = navigator.platform.startsWith("Mac") ? "⌘" : "Ctrl+";
  function copy() {
    if (!pack) return;
    void run("copy-capsule", async () => {
      setResult("ready");
      // Recheck consent and never copy a background update the user hasn't seen.
      const current = await readHandoff(source);
      if (current.markdown !== pack.markdown) {
        setResult("changed");
        setAttempt(last => last + 1);
        return;
      }
      if (!field.current) return;
      try {
        await navigator.clipboard.writeText(pack.markdown);
        setResult("copied");
      } catch {
        field.current?.focus();
        field.current?.select();
        setResult("manual");
      }
    }, false);
  }
  if (preview?.error) return <div className="transfer-failure">
    <p className="error-text" role="alert">{preview.error}</p>
    <button className="secondary" onClick={() => setAttempt(last => last + 1)}><RefreshCw />重新读取</button>
    <button onClick={setup}>检查 Agent 连接与权限</button>
  </div>;
  if (!pack) return <p role="status">正在读取「{source.project}」的项目进度…</p>;
  const { capsule } = pack;
  return <>
    <div className="transfer-title">
      <h3>{capsule.project}</h3>
      <p>来自 {capsule.lastAgent} · {time(capsule.updatedAt)}{capsule.branch && " · " + capsule.branch}</p>
    </div>
    <textarea className="transfer-text" aria-label="要复制的项目进度原文" value={pack.markdown} readOnly ref={field} />
    <p className={"transfer-status " + result} role="status">
      {result === "copied" ? `进度已复制，尚未发送。在 ${recipient} 中打开「${capsule.project}」，新建对话，按 ${shortcut}V 粘贴。可以接着问「下一步做什么？」` :
        result === "manual" ? `无法写入剪贴板。请按 ${shortcut}C 复制选中的进度，再到 ${recipient} 的新对话中粘贴。` :
        result === "changed" ? "项目进度有变，尚未复制。请核对更新后的内容再复制。" :
        <>核对后，复制到 {recipient} 的新对话里。Kada 不会自动发送。</>}
    </p>
    <div className="actions transfer-actions">
      {capsule.projectPath && <button className="secondary" disabled={!!busy} onClick={() => prepareHandoff(source.id)}>
        <MessageSquare />{busy === "prepare-handoff" ? "正在准备草稿…" : "在 Kada 中起草"}
      </button>}
      <button className="primary" disabled={!!busy} onClick={copy}>
        {result === "copied" ? <Check /> : <Copy />}
        {copying ? "正在复制…" : result === "copied" ? "再次复制项目进度" : "复制项目进度"}
      </button>
    </div>
    {tab !== "connect" && <button className="accent transfer-connection" disabled={!!busy} onClick={setup}>
      {tools?.connectedCount ? "看看已配置的 Agent 怎么用" : "让 Agent 在新对话中查询记忆"}<ChevronRight />
    </button>}
  </>;
}

export function HandoffPicker() {
  const { dialog, liveFeed, memoryOn, portrait, busy, scanLiveFeed, showDialog, navigate, setSelectedProject, loadError, tab } = useKada();
  const { id, agentName } = dialog?.kind === "handoff" ? dialog : {};
  const sources = liveFeed?.hotCapsules ?? [];
  const selected = sources.find(c => c.id === id);
  const lastId = useRef(id);
  const back = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (id !== lastId.current) {
      if (id) back.current?.focus();
      else list.current?.querySelectorAll("button").forEach(item => {
        if (item.value === lastId.current) item.focus();
      });
      lastId.current = id;
    }
  }, [id]);
  const setup = () => {
    if (selected) setSelectedProject("capsule:" + selected.id);
    showDialog(null);
    navigate(memoryOn && !portrait.selection.sessions ? "updates" : "connect");
  };
  if (portrait.decision === "disabled") return <p>本地服务已关闭环境扫描。请在配置中开启 discovery 后重试。</p>;
  if (!memoryOn || !portrait.selection.sessions) return <div className="transfer-failure">
    <p>先允许 Kada 读取「本机会话与项目进度」，就能选择项目并复制进度。手动复制无需连接 Agent 或配置模型。</p>
    <button className="primary" disabled={!!busy} onClick={setup}>选择资料</button>
  </div>;
  if (id) return <div className="transfer-preview">
    <button ref={back} className="transfer-back" disabled={!!busy} onClick={() => showDialog({ kind: "handoff", agentName })}>
      <ArrowLeft />选择其他项目
    </button>
    {selected ? <HandoffPreview key={id} source={selected} setup={setup} agentName={agentName} /> :
      <p role="status">{!liveFeed ? loadError || "正在读取项目进度…" : "这条进度已不在最近记录中，请返回列表重新选择。"}</p>}
  </div>;
  return <>
    <p role="status">{!liveFeed ? loadError || "正在查找本机项目…" : sources.length ? "选择项目，预览可复制到 Agent 新对话里的进度。" : "尚未发现项目进度。先在 Codex 或 Claude Code 里保存一段项目对话，再扫描本机会话。"}</p>
    <div ref={list} className="picker-list transfer-list">
      {sources.map(c => <button key={c.id} value={c.id} disabled={!!busy} onClick={() => {
        if (agentName) setSelectedProject("capsule:" + c.id);
        showDialog({ kind: "handoff", id: c.id, agentName });
      }}>
        <FolderGit2 />
        <span>
          <strong>{c.project}</strong>
          <small>{c.lastAgent} · {time(c.updatedAt)}{c.branch && " · " + c.branch}</small>
          {sources.some(other => other.id !== c.id && other.project === c.project) && <code>{c.projectPath}</code>}
          <span className="transfer-summary">{c.lastOutcome || c.recentRequests.at(-1)}</span>
        </span>
        <ChevronRight />
      </button>)}
    </div>
    <div className="actions transfer-actions">
      {tab !== "connect" && <button onClick={setup} disabled={!!busy}>连接 Agent</button>}
      <button className="secondary" disabled={!!busy} onClick={scanLiveFeed}>
        <RefreshCw className={busy === "live-scan" ? "spin" : ""} />立即扫描
      </button>
    </div>
  </>;
}
