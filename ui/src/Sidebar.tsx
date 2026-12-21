import { useEffect, useRef } from "react";
import { CircleUserRound, Inbox, MessagesSquare, PanelLeftClose, Plus, Settings } from "lucide-react";
import { statusNames, usd } from "./api";
import { Mascot } from "./Topbar";
import { useKada } from "./useKada";

const tabs = [
  { id: "chat", name: "对话与交付", icon: MessagesSquare },
  { id: "profile", name: "我的画像", icon: CircleUserRound },
  { id: "inbox", name: "收件箱", icon: Inbox },
] as const;

export function Sidebar() {
  const { tab, navigate, selection, openTask, tasks, task, meta, portrait, memory, inbox, showDialog, expanded, narrow, toggleRail } = useKada();
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (expanded && narrow) close.current?.focus();
  }, [expanded, narrow]);
  const budget = task?.budget;
  const limit = budget ? budget.costLimit : meta.maxEstimatedCostUsd;
  return <>
    {narrow && expanded && <div className="backdrop" onClick={toggleRail} />}
    <aside className="sidebar" inert={!expanded} aria-label="侧栏" onKeyDown={event => {
      if (narrow && event.key === "Escape") {
        toggleRail();
        requestAnimationFrame(() => document.getElementById("expand-rail")?.focus());
      }
    }}>
      <header className="rail-header" data-drag-region="">
        <Mascot /><strong>Kada</strong>
        <button className="icon" ref={close} title="收起侧栏 (Ctrl+B)" aria-label="收起侧栏" onClick={toggleRail}><PanelLeftClose /></button>
      </header>
      <button id="new-chat" title="新对话 (Ctrl+N)" onClick={() => openTask(null)}><Plus />新对话</button>
      <nav role="tablist" aria-label="工作区" aria-orientation="vertical">
        {tabs.map(({ id, name, icon: Icon }, index) => {
          const count = id === "profile"
            ? (memory?.facts ?? []).filter(fact => fact.category !== "environment").length
            : inbox?.unread ?? 0;
          return <button key={id} id={id + "-tab"} role="tab" aria-selected={id === tab}
            aria-controls={id === tab ? "stage" : undefined} tabIndex={id === tab ? 0 : -1} onClick={() => navigate(id)}
            onKeyDown={event => {
              const delta = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
              if (!delta) return;
              event.preventDefault();
              const next = tabs[(index + delta + tabs.length) % tabs.length]!;
              document.getElementById(next.id + "-tab")?.focus();
              if (!narrow) navigate(next.id);
            }}>
            <Icon />{name}
            {id !== "chat" && <span className={"count" + (id === "inbox" && count ? " unread" : "")}>{count}</span>}
          </button>;
        })}
      </nav>
      <h2 className="recent-label">最近任务</h2>
      <div className="recent">
        {!tasks.length && <p>暂无历史任务</p>}
        {tasks.map(item => {
          const current = item.id === selection?.id;
          const status = current && task ? task.status : item.status;
          return <button key={item.id} title={item.objective} onClick={() => openTask(item)} aria-current={current && tab === "chat" ? "true" : undefined}>
            <i className={"dot " + status} aria-label={statusNames[status] ?? status} /><span className="truncate">{item.objective}</span>
          </button>;
        })}
      </div>
      <footer className="rail-footer">
        <button id="settings" title={portrait.model || "配置模型"} onClick={() => showDialog({ kind: "model" })}>
          <i className={"dot" + (portrait.model ? " completed" : "")} /><span className="truncate">{portrait.model || "尚未配置模型"}</span><Settings />
        </button>
        {task && budget && <div className="meta">
          <span>当前任务预算</span>
          <span className="mono" title="当前任务估算费用 / 预算上限">{budget.unknownCostBuckets.length ? "未知" : "$" + budget.estimatedCostUsd.toFixed(4)} / {limit == null ? "—" : usd(limit)}</span>
        </div>}
      </footer>
    </aside>
  </>;
}
