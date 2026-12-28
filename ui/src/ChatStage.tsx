import { useLayoutEffect, useRef, useState } from "react";
import { ArrowUpRight, Check, CircleCheck, ClipboardCheck, Clock3, Copy, FileText, FolderGit2, LoaderCircle, Play, Plug, ShieldCheck, UsersRound, X } from "lucide-react";
import { duration, fileName, statusNames, time, usd, type Brief, type Demo, type TaskView, type Transcript } from "./api";
import { Mascot } from "./Topbar";
import { useKada } from "./useKada";
import { Composer } from "./Composer";

function Welcome() {
  const { showDialog, navigate, runDemo, busy, liveFeed, activeHandoff, tools } = useKada();
  const latest = liveFeed?.hotCapsules[0];
  const connected = tools?.connectedCount ?? 0;
  return <div className="start-page">
    <div className="start-body">
      <button className="hero-pet" aria-label="和 Kada 说话" title="和 Kada 说话"
        onClick={() => document.getElementById("message")?.focus()}>
        <Mascot size={120} mood={busy ? "working" : "idle"} />
        <svg className="glints" viewBox="0 0 186 90" aria-hidden="true">
          <path fill="currentColor" d="M20 38h3v5h5v3h-5v5h-3v-5h-5v-3h5zm134-29h4v7h7v4h-7v7h-4v-7h-7v-4h7z" />
          <path fill="#d5bdf5" d="M33 17h5v5h-5zm132 15h5v5h-5zM9 58h4v4H9z" />
        </svg>
      </button>
      <h1>{activeHandoff ? "接着上次的工作" : "今天想做点什么？"}</h1>
      <Composer />
      {!activeHandoff && <div className="start-links" aria-label="快捷操作">
        <button type="button" onClick={() => showDialog({ kind: "handoff" })}>
          <FolderGit2 /><strong>接续项目</strong>
          <span>{latest ? latest.lastAgent + " · " + latest.project : "从上次的进度继续"}</span>
          <ArrowUpRight />
        </button>
        <button type="button" onClick={() => navigate("connect")}>
          <Plug /><strong>连接工具</strong>
          <span>{connected ? "已配置 " + connected + " 个工具" : "接入 Codex、Claude Code 等"}</span>
          <ArrowUpRight />
        </button>
        <button type="button" disabled={!!busy} onClick={runDemo}>
          {busy === "demo" ? <LoaderCircle className="spin" /> : <Play />}
          <strong>{busy === "demo" ? "示例运行中…" : "运行示例任务"}</strong><span>本地模拟，无需配置模型</span>
          <ArrowUpRight />
        </button>
      </div>}
    </div>
  </div>;
}

function Artifact({ path }: { path: string }) {
  const { copy } = useKada();
  return <div className="artifact">
    <FileText />
    <div><strong>{fileName(path)}</strong><code>{path}</code></div>
    <button className="icon" aria-label="复制路径" title="复制路径" onClick={() => copy(path)}><Copy /></button>
  </div>;
}

function findings(report: string) {
  const start = report.indexOf("[");
  if (start === -1) return [];
  try {
    const workers = JSON.parse(report.slice(start, report.lastIndexOf("]") + 1)) as { name: string; answer: string }[];
    return workers.filter(w => typeof w.name === "string" && typeof w.answer === "string").map(w => ({
      name: w.name,
      text: w.answer.replace(/^\w+ completed:\s*/i, "").trim(),
    }));
  } catch {
    // The original report remains accessible when a worker returns an unfamiliar format.
    return [];
  }
}

function DemoDelivery({ result }: { result: Demo }) {
  const rows = findings(result.report);
  const passed = result.verdict === "pass";
  const summary = result.summary.startsWith("Verified report:") ? "协作结果已汇总到 report.md，并完成只读复核。" : result.summary;
  return <article className="card delivery" id="demo-delivery">
    <div className="card-title"><ClipboardCheck /><h2>示例任务交付</h2>
      <span className={"tag " + (passed ? "success" : "warning")}>{passed ? <><CircleCheck />复核通过</> : result.verdict}</span>
    </div>
    <p>{summary}</p>
    <div className="subhead"><UsersRound />{result.workerCount} 位协作助手<span>示例模拟</span></div>
    {rows.length ? <ul className="findings">{rows.map(row => <li key={row.name}>
      <span className="mono">{row.name}</span>{row.text}
    </li>)}</ul> : <p className="muted">完整协作结果已保存在示例报告中。</p>}
    <Artifact path={result.reportPath} />
  </article>;
}

function Lines({ name, items }: { name: string; items: string[] }) {
  if (!items.length) return null;
  return <div className="brief-section"><h3>{name}</h3><ul>{items.map((item, i) => <li key={i}>{item}</li>)}</ul></div>;
}

function Contract({ task, brief }: { task: TaskView; brief: Brief }) {
  const { taskAction, busy } = useKada();
  const { budget } = brief;
  return <article className="card contract">
    <div className="card-title"><FileText /><h2>任务约定</h2><span className="tag">第 {brief.revision} 版</span></div>
    <p>{brief.outcome}</p>
    <Lines name="交付物" items={brief.deliverables} />
    <Lines name="输入材料" items={brief.inputs} />
    <Lines name="执行范围" items={brief.scope} />
    <Lines name="前提假设" items={brief.assumptions} />
    <div className="brief-section">
      <h3>验收标准</h3>
      <ol>{brief.criteria.map((item, i) => <li key={i}>{item.text} <small>{item.method === "inspect" ? "自检" : "检查"}</small>
        {item.verification && <details><summary>查看验证命令与文件</summary>
          <pre>{item.verification.command}</pre>
          <Lines name="固定输入" items={item.verification.inputs} />
          <Lines name="预期输出" items={item.verification.outputs} />
        </details>}
      </li>)}</ol>
    </div>
    <Lines name="请补充" items={brief.questions} />
    <div className="budget-line">预算上限 <b>{usd(budget.maxEstimatedCostUsd)}</b> / {duration(budget.maxDurationMs)}
      {budget.maxTotalTokens && <> / {budget.maxTotalTokens.toLocaleString()} tokens</>}
    </div>
    {task.briefDigest && <details className="digest"><summary>版本摘要</summary><code>{task.briefDigest}</code></details>}
    {task.status === "awaiting_confirmation" && !task.confirmed && <div className="actions">
      <span className="muted">要修改约定，可以直接回复。</span>
      <button className="primary" disabled={!!busy || !task.briefDigest || !!brief.questions.length}
        onClick={() => taskAction("confirm", { revision: brief.revision, digest: task.briefDigest })}>
        <Check />确认并开始
      </button>
    </div>}
  </article>;
}

function Approval({ approval }: { approval: NonNullable<TaskView["approval"]> }) {
  const { taskAction, busy } = useKada();
  const [reason, setReason] = useState("");
  const decide = (approved: boolean) => taskAction("approval", { approvalId: approval.id, approved, reason: approved ? "" : reason.trim() });
  return <article className="card">
    <div className="card-title"><ShieldCheck /><h2>需要你的授权</h2></div>
    <p>{approval.proposal}</p><p className="muted">{approval.reason}</p>
    <textarea rows={2} maxLength={2000} placeholder="拒绝时请填写原因" aria-label="拒绝原因" value={reason} onChange={e => setReason(e.target.value)} />
    <div className="actions">
      <button className="secondary danger" disabled={!reason.trim() || !!busy} onClick={() => decide(false)}><X />拒绝</button>
      <button className="primary" disabled={!!busy} onClick={() => decide(true)}><Check />批准本次操作</button>
    </div>
  </article>;
}

function Status({ task }: { task: TaskView }) {
  const { status, automation, wait, question, reason } = task;
  if (status === "answered" || task.delivery || status === "awaiting_approval" && task.approval ||
    task.brief && ["awaiting_confirmation", "clarifying"].includes(status)) return null;
  return <article className="status-card" role="status">
    <div className="status-title">
      {["running", "pending", "verifying"].includes(status) ? <LoaderCircle className="spin" /> : <Clock3 />}
      {statusNames[status] || status}
    </div>
    {status === "waiting_trigger" && wait ? <p>{wait.reason} · {time(wait.until)} {wait.path}</p> :
      (question || reason) && !automation && <p>{question || reason}</p>}
    {automation && <>
      {automation.enabled && <p>下次运行 {time(automation.nextAt)}</p>}
      {automation.history.slice(-3).map(event => <p key={event.key}>{time(event.at)}　{event.detail}</p>)}
    </>}
  </article>;
}

function Messages({ task, history }: { task: TaskView; history?: Transcript }) {
  const turns: { user: boolean; text: string }[] = [];
  const statements = new Set([task.objective, ...(history?.goal?.userMessages ?? [])]);
  for (const message of history?.messages ?? []) {
    const user = message.role === "user";
    if (!user && message.role !== "assistant") continue;
    if (!user && message.stopReason && !["stop", "length"].includes(message.stopReason)) continue;
    const content = message.content;
    if (Array.isArray(content) && content.some(block => block.type === "toolCall")) continue;
    const text = typeof content === "string" ? content : content.filter(b => b.type === "text").map(b => b.text).join("\n");
    if (!text.trim() || user && history?.goal && !statements.has(text)) continue;
    turns.push({ user, text });
  }
  if (!turns.some(turn => turn.user)) turns.unshift({ user: true, text: task.objective });
  if (task.reply && turns.findLast(turn => !turn.user)?.text !== task.reply.text) turns.push({ user: false, text: task.reply.text });
  return turns.map(({ user, text }, index) => <div className={"message " + (user ? "user" : "assistant")} key={index}>
    {!user && <Mascot size={28} interactive={false} />}<div>{text}</div>
  </div>);
}

export function ChatStage() {
  const { selection, task, demo, transcript } = useKada();
  const stream = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  useLayoutEffect(() => {
    const messages = stream.current;
    const stage = messages?.parentElement;
    if (!messages || !stage) return;
    pinned.current = true;
    stage.scrollTop = 0;
    const track = () => { pinned.current = stage.scrollHeight - stage.clientHeight - stage.scrollTop < 80; };
    stage.addEventListener("scroll", track);
    // Keep the latest reply in view when the composer grows or the window narrows.
    const observer = new ResizeObserver(() => {
      if (selection && pinned.current) stage.scrollTop = stage.scrollHeight;
    });
    observer.observe(messages);
    observer.observe(stage);
    return () => {
      observer.disconnect();
      stage.removeEventListener("scroll", track);
    };
  }, [selection?.id, demo?.taskId]);
  useLayoutEffect(() => {
    const stage = stream.current?.parentElement;
    if (stage && pinned.current && task) stage.scrollTop = stage.scrollHeight;
  }, [task?.id, task?.status, transcript?.messages.length, task?.reply?.timestamp]);

  if (!selection && !demo) return <Welcome />;
  return <div className="stage-inner stream" ref={stream}>
    {demo && <DemoDelivery result={demo} />}
    {selection && !task && <div className="message user"><div>{selection.objective}</div></div>}
    {task && <>
      <Messages task={task} history={transcript} />
      {task.handoffSummary && task.reply && <small className="summary-source">摘要仅根据上方记录生成。模型未调用工具，请对照原文核对进展。</small>}
      {task.brief && !task.confirmed && <Contract task={task} brief={task.brief} />}
      {task.status === "awaiting_approval" && task.approval && !task.approval.decision && <Approval key={task.approval.id} approval={task.approval} />}
      {task.delivery && <article className="card delivery">
        <div className="card-title"><ClipboardCheck /><h2>任务交付</h2><span className="tag success">已完成</span></div>
        <p>{task.delivery.summary}</p>
        {task.delivery.artifacts.map(path => <Artifact key={path} path={path} />)}
        <h3>验证结果</h3><p>{task.delivery.verification}</p>
        <Lines name="前提假设" items={task.delivery.assumptions} />
      </article>}
      <Status task={task} />
    </>}
  </div>;
}
