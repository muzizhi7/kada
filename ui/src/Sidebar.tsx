import { useEffect, useRef } from "react";
import { BookOpen, Folder, House, Inbox, MessageSquare, PanelLeftClose, Plug, Settings, SquarePen } from "lucide-react";
import { statusNames, time } from "./api";
import { Mascot } from "./Topbar";
import { useKada } from "./useKada";

const navItems = [
  { id: "home", name: "首页", icon: House },
  { id: "me", name: "我的记忆", icon: BookOpen },
  { id: "connect", name: "连接 Agent", icon: Plug },
  { id: "inbox", name: "消息与待办", icon: Inbox },
  { id: "chat", name: "和 Kada 对话", icon: SquarePen },
  { id: "updates", name: "设置", icon: Settings },
] as const;

export function Sidebar() {
  const { tab, navigate, expanded, narrow, toggleRail, tasks, openTask, selection, inbox, liveFeed, openProject } = useKada();
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (expanded && narrow) close.current?.focus();
  }, [expanded, narrow]);

  const current = tab === "projects" || tab === "playbooks" ? "me" : tab;
  const conversations = tasks.filter(item => !item.automation);
  const projects = liveFeed?.hotCapsules ?? [];
  function navButton({ id, name, icon: Icon }: typeof navItems[number]) {
    return <button key={id} id={id + "-tab"} aria-current={id === current ? "page" : undefined}
      onClick={() => navigate(id)} onKeyDown={event => {
        const delta = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
        if (!delta) return;
        event.preventDefault();
        const index = navItems.findIndex(item => item.id === id);
        const next = navItems[(index + delta + navItems.length) % navItems.length]!;
        document.getElementById(next.id + "-tab")?.focus();
        if (!narrow) navigate(next.id);
      }}>
      <Icon /><span>{name}</span>
      {id === "inbox" && !!inbox?.unread && <span className="count" aria-label={inbox.unread + " 条未读"}>{inbox.unread}</span>}
    </button>;
  }

  return <>
    {narrow && expanded && <div className="backdrop" onClick={toggleRail} />}
    <aside className="sidebar" inert={!expanded} aria-label="导航" onKeyDown={event => {
      if (narrow && event.key === "Escape") {
        toggleRail();
        requestAnimationFrame(() => document.getElementById("expand-rail")?.focus());
      }
    }}>
      <header className="rail-header" data-drag-region="">
        <button className="rail-brand" aria-label="返回首页" onClick={() => navigate("home")}>
          <Mascot size={34} interactive={false} /><strong>Kada</strong>
        </button>
        <button className="icon" ref={close} title="收起侧栏 (Ctrl+B)" aria-label="收起侧栏" onClick={toggleRail}><PanelLeftClose /></button>
      </header>
      <nav className="rail-nav" aria-label="主导航">{navItems.slice(0, 4).map(navButton)}</nav>
      <div className="recent">
        {tab === "chat" ? conversations.length > 0 && <>
          <h2 className="recent-label">最近对话</h2>
          {conversations.slice(0, 12).map(item => <button key={item.id} onClick={() => openTask(item)}
            title={item.objective} aria-current={selection?.id === item.id ? "true" : undefined}>
            <MessageSquare /><span className="truncate">{item.objective}</span>
            {item.status !== "answered" && <i className={"dot " + item.status} title={statusNames[item.status]} />}
          </button>)}
        </> : projects.length > 0 && <>
          <h2 className="recent-label">最近项目</h2>
          {projects.slice(0, 6).map(item => <button key={item.id}
            title={`${item.projectPath || item.project} · ${item.lastAgent} · ${time(item.updatedAt)}`}
            aria-label={`查看 ${item.project} 的项目知识树，来自 ${item.lastAgent}，${time(item.updatedAt)}`}
            onClick={() => openProject(item.projectPath ?? item.project)}>
            <Folder /><span className="truncate">{item.project}</span>
          </button>)}
        </>}
      </div>
      <nav className="rail-footer" aria-label="其他功能">{navItems.slice(4).map(navButton)}</nav>
    </aside>
  </>;
}
