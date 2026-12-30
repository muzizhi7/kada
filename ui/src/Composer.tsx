import { useLayoutEffect, useRef } from "react";
import { ArrowUp, Box, Check, ChevronDown, Folder, LoaderCircle, Pause, Play, Plus, Square, X } from "lucide-react";
import { fileName } from "./api";
import { useKada } from "./useKada";

function Review() {
  const { memory, manageMemory, busy } = useKada();
  const pending = memory?.pending ?? [];
  const first = pending[0];
  if (!first) return null;
  return <div id="review">
    <div>
      <strong>{first.forget ? "建议忘记" : first.handoff ? "项目交接" : "记忆提议"} · {first.agent} {pending.length > 1 && "（共 " + pending.length + " 条）"}</strong>
      <p>{first.text}</p>
    </div>
    <button disabled={!!busy} onClick={() => manageMemory({ action: "reject", id: first.id })}><X />忽略</button>
    <button className="accent" disabled={!!busy} onClick={() => manageMemory({ action: "approve", id: first.id })}><Check />确认</button>
  </div>;
}

function Controls() {
  const { task, busy, taskAction, showDialog } = useKada();
  if (!task || ["completed", "answered", "cancelled"].includes(task.status)) return null;
  const resume = ["paused", "failed", "needs_attention", "blocked", "waiting_user"].includes(task.status);
  return <div id="controls">
    {resume && <button disabled={!!busy} onClick={() => taskAction("resume")}><Play />继续</button>}
    {(resume || task.status === "budget_limited") ?
      <button disabled={!!busy} onClick={() => showDialog({ kind: "refill", task })}><Plus />追加预算并继续</button> :
      <button disabled={!!busy} onClick={() => taskAction("pause")}><Pause />暂停</button>}
    <button className="danger" disabled={!!busy} onClick={() => showDialog({ kind: "cancel", task })}><Square />取消任务</button>
  </div>;
}

export function Composer() {
  const { draft, setDraft, send, busy, task, selection, demo, workspace, meta, showDialog, portrait, activeHandoff, discardHandoff } = useKada();
  const input = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    // The welcome composer unmounts on first send. Its replacement is disabled
    // until the task loads, so openTask's initial focus can arrive too early.
    if (task && document.activeElement === document.body) input.current?.focus({ preventScroll: true });
  }, [task?.id]);
  useLayoutEffect(() => {
    const field = input.current!;
    field.style.height = "auto";
    field.style.height = field.scrollHeight + "px";
  }, [draft]);
  const hints: Record<string, string> = {
    paused: "继续任务后即可发送消息", cancelled: "任务已取消，请开启新对话",
    budget_limited: "请先检查任务预算", awaiting_approval: "请先处理上方的授权请求",
  };
  const summarizing = task?.handoffSummary && ["running", "pending"].includes(task.status);
  const hint = selection && !task ? "正在载入任务…" : summarizing ? "正在整理交接摘要…" :
    task?.automation ? "定时任务请在「消息与待办」中管理" : hints[task?.status ?? ""];
  const modelLabel = portrait.model?.split("/").slice(1).join("/") || portrait.model || "选择模型";
  const key = navigator.platform.includes("Mac") ? "⌘" : "Ctrl";
  const canSend = !hint && !busy && !!draft.trim();
  return <div className="composer">
    <div className="composer-inner">
      <Review />
      <Controls />
      {activeHandoff && <div className="draft-source">
        <div><strong>{activeHandoff.project}</strong><code>{activeHandoff.path}</code></div>
        <button disabled={!!busy} title="移除交接草稿，回到之前的工作区" onClick={discardHandoff}><X />移除</button>
      </div>}
      <div className="input-bar">
        <textarea ref={input} id="message" rows={1} aria-label="消息" aria-describedby="send-hint" value={draft} maxLength={32000}
          disabled={!!hint} readOnly={busy === "send"} placeholder={hint || (demo ? "开始新的对话…" : selection ? "补充说明或继续对话…" : "给 Kada 发消息，或描述你想完成的任务…")}
          onChange={event => setDraft(event.target.value)}
          onKeyDown={event => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (event.metaKey || event.ctrlKey) {
              event.preventDefault();
              const field = event.currentTarget;
              const { selectionStart, selectionEnd } = field;
              if (field.readOnly || field.value.length - (selectionEnd - selectionStart) >= field.maxLength) return;
              field.setRangeText("\n", selectionStart, selectionEnd, "end");
              setDraft(field.value);
              return;
            }
            if (event.shiftKey || event.altKey) return;
            event.preventDefault();
            if (canSend && !event.repeat) send();
          }} />
        <div className="input-tools">
          <button className="compose-option" disabled={!!busy || !!selection || !!activeHandoff} title={workspace}
            onClick={() => showDialog({ kind: "workspace" })}>
            <Folder /><span>{workspace === meta.defaultWorkspace ? "默认工作区" : fileName(workspace)}</span>{!selection && !activeHandoff && <ChevronDown />}
          </button>
          {!selection && <button className="compose-option" disabled={!!busy} title={portrait.model || "选择模型"}
            onClick={() => showDialog({ kind: "model" })}>
            <Box /><span>{modelLabel}</span><ChevronDown />
          </button>}
          <span id="send-hint" className="send-hint">{!hint && `Enter 发送 · ${key} + Enter 换行`}</span>
          <button id="send" title="发送 (Enter)" aria-label="发送" aria-keyshortcuts="Enter" onClick={send} disabled={!canSend}>
            {busy === "send" ? <LoaderCircle className="spin" /> : <ArrowUp />}
          </button>
        </div>
      </div>
      {activeHandoff && <p className="draft-note">草稿可以修改。点击发送后，Kada 会用所选模型整理进度，可能产生费用。不会转发给其他 Agent。</p>}
    </div>
  </div>;
}
