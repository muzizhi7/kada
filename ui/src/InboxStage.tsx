import { Bell, CalendarClock, Check, ChevronRight, Inbox, Moon, RotateCcw } from "lucide-react";
import { hour, request, statusNames, time, type Task, type TaskView } from "./api";
import { useKada, useResource } from "./useKada";

const labels = { approval: "操作授权", delivery: "任务交付", blocked: "需要关注", reminder: "定时提醒", memory_review: "记忆复核" };

function Schedule({ item }: { item: Task }) {
  const { openTask, showDialog, revision, busy } = useKada();
  const snapshot = useResource(item.id, revision, () => request<TaskView>("tasks/" + item.id + "/view"), 30000);
  const task = snapshot?.value;
  const automation = task?.automation;
  const missed = automation?.history.filter(event =>
    ["skipped_missed", "skipped_overlap"].includes(event.status) && !automation.history.some(other => other.key === "makeup:" + event.key));
  return <article className="schedule">
    <button onClick={() => openTask(item)}><CalendarClock /><span className="truncate">{item.objective}</span>
      <small>{automation?.enabled && task?.status === "scheduled" ? time(automation.nextAt) : statusNames[task?.status || item.status]}</small><ChevronRight />
    </button>
    {snapshot?.error && <p className="error-text">{snapshot.error}</p>}
    {task && ["completed", "scheduled"].includes(task.status) && !automation?.pending && missed?.map(event =>
      <div key={event.key} className="row-footer">
        <span>{time(event.at)}　{event.status === "skipped_overlap" ? "与上次运行重叠" : "错过运行"}</span>
        <button className="accent" disabled={!!busy} onClick={() => showDialog({ kind: "makeup", task, eventKey: event.key })}>补跑一次</button>
      </div>)}
  </article>;
}

export function InboxStage() {
  const { inbox, tasks, openTask, showDialog, busy, run, navigate, changeWorkspace } = useKada();
  const quiet = inbox?.settings.quiet;
  const schedules = tasks.filter(task => task.automation && task.status !== "cancelled");
  return <div className="stage-inner">
    <div className="stage-heading">
      <div><h1>收件箱</h1>
        {(inbox?.unread ?? 0) > 0 && <p>{inbox?.unread} 条未读</p>}
      </div>
      <div className="actions">
        <button className="secondary" disabled={!inbox}
          title={quiet?.enabled ? `安静时段 ${hour(quiet.start)} – ${hour(quiet.end)}` : "安静时段已关闭"}
          onClick={() => showDialog({ kind: "quiet" })}><Moon />安静时段</button>
        <button className="primary" onClick={() => showDialog({ kind: "automation" })}><Bell />新建定时提醒 / 夜间整理</button>
      </div>
    </div>
    {inbox?.partial && <p className="note">{inbox.notices.join(" ") || "这里只显示最近的 100 条消息。"}</p>}
    {schedules.length > 0 && <section className="group">
      <h2>定时任务<span>{schedules.length}</span></h2>
      {schedules.map(item => <Schedule item={item} key={item.id} />)}
    </section>}
    {inbox?.items.length ? <section className="group notifications">
      <h2>消息</h2>
      {inbox.items.map(item => <article className={"inbox-row" + (item.read ? " read" : "")} key={item.id}>
        <div className="row-footer">
          <strong><i className="dot running" />{labels[item.kind]}</strong><time>{time(item.at)}</time>
        </div>
        <p>{item.title}</p>
        <div className="actions">
          <button disabled={!!busy} onClick={() => run("read", async () => {
            await request("inbox", { action: item.read ? "undo" : "read", ids: [item.id] });
          })}>{item.read ? <><RotateCcw />撤销已读</> : <><Check />标为已读</>}</button>
          {item.taskId && <button className="accent" disabled={!!busy} onClick={() => run("jump", async () => {
            openTask(tasks.find(task => task.id === item.taskId) ?? await request<Task>("tasks/" + item.taskId));
          }, false)}>查看任务<ChevronRight /></button>}
          {item.entryId && <button className="accent" onClick={() => {
            if (item.workspace) changeWorkspace(item.workspace);
            navigate("profile");
            requestAnimationFrame(() => document.getElementById("proposal-" + item.entryId)?.scrollIntoView({ block: "center" }));
          }}>查看记忆<ChevronRight /></button>}
        </div>
      </article>)}
    </section> : <div className="empty">
      <Inbox /><h2>{inbox ? "收件箱是空的" : "正在读取消息…"}</h2>
      <p>新的交付、待审批操作和定时提醒都会出现在这里。</p>
    </div>}
  </div>;
}
