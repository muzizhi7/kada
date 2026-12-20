import { Type } from "@earendil-works/pi-ai";
import { defineExtension, defineTask, defineTool } from "@earendil-works/pi-durable";
import { GoalDoc, goalEvent } from "./goal.js";
import { Workspace } from "./workspace.js";

export type GoalWait = {
  id: string; reason: string; until: number; remainingMs: number;
  path?: string; fingerprint?: string | null;
  status: "waiting" | "fired" | "timed_out" | "unavailable" | "interrupted";
};
export type GoalApproval = {
  id: string; proposal: string; reason: string; at: number; remainingMs: number;
  decision?: "approved" | "rejected"; decisionReason?: string; decidedAt?: number;
};

/** Bounded inspection through the existing workspace boundary, without invoking a model. */
export async function workspaceFileFingerprint(workspace: Workspace, path: string): Promise<string | null> {
  try {
    const file = await workspace.inspect(path, undefined, {
      deadlineAt: Date.now() + 2000, remainingFiles: 1, remainingNodes: 64, remainingBytes: 8 * 1024 * 1024,
    });
    return file.sha256;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/** Only Pi owns the timer, checkpoint, restart and cancellation lifecycle. */
export function continuityExtension(workspace: Workspace, deadline: () => Promise<number>, pollMs = 30000, unattended = false) {
  pollMs = Math.max(10, Math.min(30000, pollMs));
  const Wait = defineTask<{ id: string }, { phase: "check"; failures?: number }, null>({
    name: "local.goal_wait", version: 1, initial: () => ({ phase: "check" }),
    phases: { check: async (task, runtime, context) => {
      const current = await runtime.snapshot(GoalDoc, context);
      const wait = current?.wait;
      let failures = 0;
      let result: "time_reached" | "file_changed" | "timed_out" | "source_unavailable" | undefined;
      if (current?.phase === "waiting_trigger" && wait?.id === task.input.id && wait.status === "waiting") {
        if (wait.path) {
          try { if (await workspaceFileFingerprint(workspace, wait.path) !== wait.fingerprint) result = "file_changed"; }
          catch {
            failures = (task.state.checkpoint.failures ?? 0) + 1;
            if (failures >= 3) result = "source_unavailable";
          }
          if (!result && runtime.now() >= wait.until) result = "timed_out";
        } else if (runtime.now() >= wait.until) result = "time_reached";
      }
      await runtime.commit(async tx => {
        const goal = await tx.doc(GoalDoc), saved = goal.wait;
        if (goal.phase !== "waiting_trigger" || saved?.id !== task.input.id || saved.status !== "waiting")
          return { status: "terminal", outcome: { status: "completed", result: null } };
        if (!result) return { status: "sleeping", until: saved.path ? Math.min(saved.until, runtime.now() + pollMs) : saved.until, checkpoint: { phase: "check", failures } };
        const failed = result === "timed_out" || result === "source_unavailable";
        saved.status = result === "timed_out" ? "timed_out" : result === "source_unavailable" ? "unavailable" : "fired";
        goal.phase = failed ? "blocked" : "working";
        goal.reason = failed ? `Wait ended with ${result}. Inspect the condition before continuing.` : null;
        goal.question = null;
        goal.continuationDeadlineAt = runtime.now() + saved.remainingMs;
        if (!failed) goal.outbox = { requestId: `wait:${saved.id}`, content: `AUTHORIZED_WAIT_FINISHED ${result}. Continue the same objective within the remaining budget. Inspect actual state before side effects. Condition reason: ${saved.reason}` };
        goalEvent(goal, failed ? `wait_${result}` : "wait_fired", `${result}: ${saved.reason}`);
        return { status: "terminal", outcome: { status: "completed", result: null } };
      }, context);
    } },
    abort: (_task, runtime, context) => runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context),
  });
  return defineExtension({ name: "local_continuity", tasks: [Wait], tools: [
    defineTool({
      name: "task_wait", description: "Suspend this authorized goal until a UTC epoch-millisecond time, or until a selected workspace file changes before that time. No model runs during the wait. Use only when the user's goal authorizes waiting and later continuation. Costs and token limits remain cumulative. A file timeout stops as blocked. Computer must be running, or the wait is handled on restart.",
      parameters: Type.Object({ until: Type.Number(), reason: Type.String({ minLength: 1, maxLength: 2000 }), path: Type.Optional(Type.String({ minLength: 1, maxLength: 1000 })) }),
      replay: "safe", executionMode: "sequential",
      execute: async (args, api, context) => {
        const now = Date.now(), remainingMs = Math.max(0, await deadline() - now);
        if (!Number.isSafeInteger(args.until) || args.until <= now || args.until > now + 366 * 86400000) throw new Error("Wait time must be in the future, within one year");
        if (remainingMs <= 0) throw new Error("Task execution time exhausted");
        const observed = args.path ? await workspaceFileFingerprint(workspace, args.path) : undefined;
        await api.commit(async tx => {
          const goal = await tx.doc(GoalDoc), id = String(api.taskId);
          if (goal.appliedTools[id]) return;
          if (goal.phase !== "working" || !goal.initialized) throw new Error("Only a working goal can wait");
          goal.wait = { id, until: args.until, reason: args.reason, remainingMs, status: "waiting", ...(args.path ? { path: args.path, fingerprint: observed } : {}) };
          goal.phase = "waiting_trigger"; goal.reason = args.reason;
          goal.appliedTools[id] = true;
          await tx.createTask(Wait, { id }, { ownership: { kind: "conversation" }, conversationId: api.conversationId });
          goalEvent(goal, "wait_started", args.reason);
        }, context);
        return { output: [{ type: "text", text: "Goal suspended. The Pi durable wait will handle continuation." }], control: { terminate: true } };
      },
    }),
    defineTool({
      name: "task_approval", description: "Stop at a specific action that requires the user's decision. Save one concise proposal and its reason. No action is executed by this tool. Rejection and its reason will be returned so you can adapt within the original objective. Approval does not expand any other permission.",
      parameters: Type.Object({ proposal: Type.String({ minLength: 1, maxLength: 2000 }), reason: Type.String({ minLength: 1, maxLength: 2000 }) }),
      replay: "safe", executionMode: "sequential",
      execute: async (args, api, context) => {
        const remainingMs = Math.max(0, await deadline() - Date.now());
        if (!remainingMs) throw new Error("Task execution time exhausted");
        await api.commit(async tx => {
          const goal = await tx.doc(GoalDoc), id = String(api.taskId);
          if (goal.appliedTools[id]) return;
          if (goal.phase !== "working" || !goal.initialized) throw new Error("Only a working goal can request approval");
          goal.approval = { id, ...args, at: Date.now(), remainingMs };
          if (unattended) {
            goal.approval.decision = "rejected";
            goal.approval.decisionReason = "Unattended work cannot wait for approval. The proposed action remains unauthorized.";
            goal.approval.decidedAt = Date.now(); goal.appliedTools[id] = true;
            goalEvent(goal, "approval_rejected", JSON.stringify({ proposal: args.proposal, reason: goal.approval.decisionReason }));
            return;
          }
          goal.phase = "awaiting_approval"; goal.reason = args.reason; goal.question = args.proposal;
          goal.appliedTools[id] = true;
          goalEvent(goal, "approval_requested", args.proposal);
        }, context);
        return unattended ? { output: [{ type: "text", text: "Approval rejected. Unattended work cannot wait for user input. Do not execute this proposal. Adapt within the existing goal or report the blocker." }] }
          : { output: [{ type: "text", text: "The user decision is pending. No action has been approved or executed." }], control: { terminate: true } };
      },
    }),
  ] });
}
