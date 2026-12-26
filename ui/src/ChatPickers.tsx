import { useEffect, useState } from "react";
import { ArrowRight, ChevronRight, Copy, Folder, FolderGit2, MessageSquare, RefreshCw } from "lucide-react";
import { request, statusNames, time, type Portrait } from "./api";
import { native, pickWorkspace } from "./native";
import { useKada } from "./useKada";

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

export function HandoffPicker() {
  const { liveFeed, memoryOn, portrait, setPortrait, busy, run, scanLiveFeed, copyHotCapsule, showDialog, navigate, prepareHandoff } = useKada();
  const [agreed, setAgreed] = useState(false);
  const enabled = memoryOn && portrait.selection.sessions;
  const sources = liveFeed?.hotCapsules ?? [];
  const setup = () => { showDialog(null); navigate("connect"); };
  if (portrait.decision === "disabled") return <p>本地服务已关闭环境扫描。请在配置中开启 discovery 后重试。</p>;
  if (!enabled) return <div className="consent handoff-access">
    <p>从 Codex、Claude Code 等工具接着做。你可以先查看项目进展，再决定是否把草稿发给模型。</p>
    <label className="choice">
      <input type="checkbox" checked={agreed} disabled={!!busy} onChange={event => setAgreed(event.target.checked)} />
      <span>读取本机会话与项目现场
        <small>每 30 秒检查近期对话、仓库文档和 Git 状态。已接入的工具可能把相关内容发给各自的模型。可随时在「连接工具」撤销授权。</small>
      </span>
    </label>
    <div className="picker-actions">
      <button disabled={!!busy} onClick={setup}>选择资料</button>
      <button className="primary" disabled={!agreed || !!busy} onClick={() => run("handoff-access", async () => {
        // Preserve grants from other windows, never opt the user into additional sources.
        const current = await request<Portrait>("portrait");
        if (current.decision === "allowed" && current.selection.sessions) return setPortrait(current);
        const previous = current.decision === "allowed" ? current.selection : { guidance: false, memory: false };
        setPortrait(await request<Portrait>("portrait", {
          action: "allow", selection: { ...previous, sessions: true, modelSessions: false },
        }));
      })}>{busy ? "正在开启…" : "开启并扫描"}<ArrowRight /></button>
    </div>
  </div>;
  return <>
    <p role="status">{!liveFeed ? "正在查找本机项目…" : sources.length ? "选择要继续的项目。内容会先放入可编辑的草稿。" : "还没找到项目。请先在支持的工具中保存一次对话，再扫描本机会话。"}</p>
    <div className="picker-list">
      {sources.map(c => <section className="source-entry" key={c.id}>
        <strong><FolderGit2 />{c.project}</strong>
        <small>{c.lastAgent} · {c.branch && c.branch + " · "}{time(c.updatedAt)}</small>
        <code>{c.projectPath}</code>
        <p>{c.lastOutcome || c.recentRequests.at(-1)}</p>
        <div className="actions">
          <button disabled={!!busy} onClick={() => copyHotCapsule(c.id, c.project)}><Copy />复制交接</button>
          {c.projectPath && <button className="secondary" disabled={!!busy} onClick={() => prepareHandoff(c.id)}>放入新对话<ArrowRight /></button>}
        </div>
      </section>)}
    </div>
    <div className="picker-actions"><button onClick={setup}>管理连接</button>
      <button className="secondary" disabled={!!busy} onClick={scanLiveFeed}><RefreshCw className={busy ? "spin" : ""} />立即扫描</button>
    </div>
  </>;
}
