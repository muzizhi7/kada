import { projectKey, recordKey } from "../../src/project-key";
import { useEffect, useRef } from "react";
import { BookOpen, CircleUserRound, Clock, FolderGit2, Inbox, MessageSquare, PanelLeftClose, Plug, RefreshCw, Settings2, SquarePen, Undo2 } from "lucide-react";
import { request, statusNames } from "./api";
import { Mascot } from "./Topbar";
import { useKada, type Tab } from "./useKada";

const navItems: Array<{ id: Tab; name: string; icon: typeof CircleUserRound }> = [
  { id: "chat", name: "新对话", icon: SquarePen },
  { id: "inbox", name: "收件箱", icon: Inbox },
  { id: "projects", name: "项目", icon: FolderGit2 },
  { id: "me", name: "个人画像", icon: CircleUserRound },
  { id: "playbooks", name: "方法论", icon: BookOpen },
  { id: "updates", name: "自动更新", icon: Clock },
  { id: "connect", name: "连接工具", icon: Plug },
];

function projectLabel(project: string): string {
  if (project.startsWith("claude:")) {
    const raw = project.slice("claude:".length);
    return raw.split("--").filter(Boolean).at(-1) || raw;
  }
  return project.split(/[\\/]/).filter(Boolean).at(-1) || project;
}

export function Sidebar() {
  const {
    tab, navigate, selectedProject, openProject, portrait, memory, memoryOn,
    digest, continuity, playbooks, tools, showDialog, expanded, narrow, toggleRail,
    manageMemory, run, setNotice, busy, tasks, openTask, selection, inbox, demo,
  } = useKada();
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (expanded && narrow) close.current?.focus();
  }, [expanded, narrow]);

  const continuityEntries = continuity?.entries ?? [];
  const discoveredRepos = digest?.discoveredRepos ?? [];
  const projectCount = new Set([
    ...(memory?.facts ?? []).filter(f => f.scope === "project" && f.category !== "environment" && f.project).map(f => projectKey(projectLabel(f.project!), f.project)),
    ...continuityEntries.map(recordKey),
    ...discoveredRepos.map(r => projectKey(r.name, r.path)),
  ]).size;
  const connectedCount = tools?.connectedCount ?? 0;
  const recent = tasks.filter(item => !item.automation);
  const modelLabel = portrait.model?.includes("/") ? portrait.model.split("/").slice(1).join("/") : (portrait.model || "配置模型");

  return <>
    {narrow && expanded && <div className="backdrop" onClick={toggleRail} />}
    <aside className="sidebar" inert={!expanded} aria-label="导航" onKeyDown={event => {
      if (narrow && event.key === "Escape") {
        toggleRail();
        requestAnimationFrame(() => document.getElementById("expand-rail")?.focus());
      }
    }}>
      <header className="rail-header" data-drag-region="">
        <button className="rail-brand" aria-label="和 Kada 对话" title="返回 Kada 对话"
          onClick={() => {
            navigate("chat");
            requestAnimationFrame(() => document.getElementById("message")?.focus());
          }}>
          <Mascot size={31} interactive={false} /><strong>Kada</strong>
        </button>
        <button className="icon" ref={close} title="收起侧栏 (Ctrl+B)" aria-label="收起侧栏" onClick={toggleRail}><PanelLeftClose /></button>
      </header>

      <nav className="rail-nav" role="tablist" aria-label="主导航" aria-orientation="vertical">
        {navItems.map(({ id, name, icon: Icon }, index) => {
          const badge = id === "inbox" && inbox?.unread ? String(inbox.unread)
            : id === "playbooks" && playbooks.length > 0 ? String(playbooks.length)
            : id === "projects" && projectCount > 0 ? String(projectCount)
            : id === "connect" && connectedCount > 0 ? String(connectedCount)
            : "";
          const showAutoDot = id === "updates" && Boolean(digest?.enabled);
          return <button key={id} id={id + "-tab"} role="tab" aria-selected={id === tab}
            data-thread={id === "chat" && !!(selection || demo)}
            aria-controls={id === tab ? "stage" : undefined} tabIndex={id === tab ? 0 : -1}
            onClick={() => id === "chat" ? openTask(null) : navigate(id)}
            onKeyDown={event => {
              const delta = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
              if (!delta) return;
              event.preventDefault();
              const next = navItems[(index + delta + navItems.length) % navItems.length]!;
              document.getElementById(next.id + "-tab")?.focus();
              if (!narrow) navigate(next.id);
            }}>
            <Icon /><span>{name}</span>
            {id === "chat" && <kbd>{navigator.platform.includes("Mac") ? "⇧ ⌘ K" : "Ctrl Shift K"}</kbd>}
            {showAutoDot && <i className="dot completed rail-dot" title="定时更新已开启" />}
            {badge && <span className={"count" + (id === "connect" ? " live" : "")}>{badge}</span>}
          </button>;
        })}
      </nav>

      {recent.length > 0 ? <>
        <h2 className="recent-label">最近对话</h2>
        <div className="recent">
          {recent.slice(0, 12).map(item => <button key={item.id} onClick={() => openTask(item)}
            title={item.objective} aria-current={tab === "chat" && selection?.id === item.id ? "true" : undefined}>
            <MessageSquare /><span className="truncate">{item.objective}</span>
            {item.status !== "answered" && <i className={"dot " + item.status} title={statusNames[item.status]} />}
          </button>)}
        </div>
      </> : memoryOn && continuityEntries.length > 0 ? <>
        <h2 className="recent-label">最近项目</h2>
        <div className="recent">
          {continuityEntries.slice(0, 6).map(entry => {
            const active = tab === "projects" && selectedProject === (entry.projectPath ?? entry.project);
            return <button key={entry.id} title={`${entry.projectPath ?? entry.project} · ${entry.lastAgent}`}
              aria-current={active ? "true" : undefined}
              onClick={() => openProject(entry.projectPath ?? entry.project)}>
              <i className="dot completed" />
              <span className="truncate">{entry.project}</span>
            </button>;
          })}
        </div>
      </> : <div className="recent" />}

      <footer className="rail-footer rail-footer-row">
        <button id="settings" title={portrait.model ? `当前模型：${portrait.model}（点击切换）` : "配置模型"} onClick={() => showDialog({ kind: "model" })}>
          <Settings2 /><span className="truncate">{portrait.model ? modelLabel : "模型设置"}</span>
        </button>
        {memoryOn && <div className="rail-footer-icons">
          <button type="button" className="icon" title="刷新本地来源" aria-label="刷新本地来源" disabled={!!busy}
            onClick={() => run("scan", async () => { await request("environment/refresh", {}); setNotice("本地来源已刷新"); })}>
            <RefreshCw className={busy === "scan" ? "spin" : ""} />
          </button>
          <button type="button" className="icon" title="撤销上次改动" aria-label="撤销上次改动" disabled={!!busy}
            onClick={() => void manageMemory({ action: "undo" })}>
            <Undo2 />
          </button>
        </div>}
      </footer>
    </aside>
  </>;
}
