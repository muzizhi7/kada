import { createHash } from "node:crypto";
import { z } from "zod";
import { defineDoc, defineExtension, defineTask } from "@earendil-works/pi-durable";
import { GoalDoc, goalEvent } from "./goal.js";
import { workspaceFileFingerprint } from "./continuity.js";
import type { Workspace } from "./workspace.js";

export const automationSpec = z.strictObject({
  key: z.string().trim().min(1).max(100), kind: z.enum(["reminder", "goal", "dream"]),
  objective: z.string().trim().min(1).max(2000),
  at: z.number().int().nonnegative().max(8640000000000000), intervalMs: z.number().int().min(20).max(366 * 86400000),
  maxOccurrences: z.number().int().min(1).max(10000), maxRunsPerDay: z.number().int().min(1).max(100),
  runTimeoutMs: z.number().int().min(100).max(86400000), missed: z.enum(["latest", "skip"]),
  conditionPath: z.string().trim().min(1).max(1000).optional(),
  model: z.strictObject({ provider: z.string().min(1).max(100), modelId: z.string().min(1).max(200) }).optional(),
});
export type AutomationSpec = z.infer<typeof automationSpec>;
export type AutomationHistory = { key: string; at: number; status: string; detail: string; count?: number };
export type AutomationState = {
  initialized: boolean; enabled: boolean; finished: boolean; spec?: AutomationSpec;
  nextAt: number; occurrences: number; day: string; dailyRuns: number; history: AutomationHistory[];
  fingerprint?: string | null; pending?: { key: string; at: number; resetDone?: boolean };
  suspended?: "budget_limited";
};
export const AutomationDoc = defineDoc<AutomationState>({ scope: "session", kind: "local.automation", version: 1,
  initial: () => ({ initialized: false, enabled: false, finished: false, nextAt: 0, occurrences: 0, day: "", dailyRuns: 0, history: [] }), checkpointWhen: () => true });

export function automationEvent(state: AutomationState, status: string, at: number, detail: string, key: string, count?: number) {
  state.history.push({ key, at, status, detail: detail.slice(0, 2000), ...(count !== undefined ? { count } : {}) });
  if (state.history.length > 200) state.history.splice(0, state.history.length - 200);
}

export type DreamRunner = () => Promise<{ skipped: boolean; proposed: number; reason?: string }>;

/** A business rule on Pi's durable tasks. No parallel scheduling loop or model client. */
export function automationExtension(workspace: Workspace, runDream?: DreamRunner) {
  const tick = defineTask<null, { phase: "check"; failures?: number } | { phase: "dream"; key: string; at: number }, null>({
    name: "local.automation_tick", version: 1, initial: () => ({ phase: "check" }),
    phases: {
      check: async (task, runtime, context) => {
        const initial = await runtime.snapshot(AutomationDoc, context);
        if (!initial?.enabled || !initial.spec) {
          await runtime.commit(() => ({ status: "terminal", outcome: { status: "completed", result: null } }), context); return;
        }
        if (initial.suspended) { await runtime.sleepUntil(runtime.now() + 60000, { phase: "check" }, context); return; }
        if (runtime.now() < initial.nextAt) { await runtime.sleepUntil(initial.nextAt, { phase: "check" }, context); return; }
        let observed = initial.fingerprint, failures = 0;
        if (initial.spec.conditionPath) {
          try { observed = await workspaceFileFingerprint(workspace, initial.spec.conditionPath); }
          catch { failures = (task.state.checkpoint.failures ?? 0) + 1; }
          if (failures && failures < 3) { await runtime.sleepUntil(runtime.now() + 1000, { phase: "check", failures }, context); return; }
        }
        await runtime.commit(async tx => {
          const state = await tx.doc(AutomationDoc), goal = await tx.doc(GoalDoc), spec = state.spec!;
          if (!state.enabled) return { status: "terminal", outcome: { status: "completed", result: null } };
          if (failures) {
            state.enabled = false; goal.phase = "blocked"; goal.reason = "Automation condition source is unavailable";
            automationEvent(state, "failed", runtime.now(), goal.reason, `source:${state.nextAt}`);
            return { status: "terminal", outcome: { status: "completed", result: null } };
          }
          const available = spec.maxOccurrences - state.occurrences;
          const missed = Math.min(Math.floor(Math.max(0, runtime.now() - state.nextAt) / spec.intervalMs), spec.missed === "latest" ? Math.max(0, available - 1) : available);
          if (missed) {
            automationEvent(state, "skipped_missed", state.nextAt, "Missed occurrences were coalesced without replaying side effects", `missed:${state.nextAt}`, missed);
            state.nextAt += missed * spec.intervalMs; state.occurrences += missed;
          }
          let dreamRun: { key: string; at: number } | undefined;
          if (state.occurrences < spec.maxOccurrences) {
            const at = state.nextAt, key = "automation:" + createHash("sha256").update(JSON.stringify([spec.key, at])).digest("hex").slice(0, 32);
            const day = new Date(runtime.now()).toISOString().slice(0, 10);
            if (state.day !== day) { state.day = day; state.dailyRuns = 0; }
            if (missed && spec.missed === "skip") automationEvent(state, "skipped_missed", at, "Owner chose to skip missed work", key);
            else if (goal.phase !== "scheduled" || state.pending) automationEvent(state, "skipped_overlap", at, "The prior occurrence is still active or waiting for input", key);
            else if (state.dailyRuns >= spec.maxRunsPerDay) automationEvent(state, "skipped_daily_limit", at, "UTC daily run limit reached", key);
            else if (spec.conditionPath && observed === state.fingerprint) automationEvent(state, "skipped_condition", at, "Selected workspace file is unchanged", key);
            else {
              state.dailyRuns++; state.fingerprint = observed;
              if (spec.kind === "reminder") {
                automationEvent(state, "reminded", at, spec.objective, key);
                goalEvent(goal, "reminder", JSON.stringify({ key, text: spec.objective, at }));
              } else if (spec.kind === "dream") {
                dreamRun = { key, at };
              } else {
                state.pending = { key, at };
                goal.phase = "working"; goal.reason = null; goal.question = null; goal.revision++;
                goal.continuationDeadlineAt = runtime.now() + spec.runTimeoutMs;
                goal.candidate = null; goal.review = null; goal.mechanical = null; goal.verification = null;
                goal.proofs = {}; goal.lastEvaluated = null; goal.reworks = 0; goal.stalls = 0; delete goal.repairProgress;
                goal.outbox = { requestId: key, content: `AUTHORIZED_AUTOMATION_OCCURRENCE ${JSON.stringify({ key, at, objective: spec.objective })}. Work only within this recurring goal's existing permissions and cumulative budget. Inspect actual state before side effects. Read task_status for criteria. If approval or user input is required, stop with a precise blocker. Never wait indefinitely for approval in unattended work.` };
                automationEvent(state, "fired", at, "Admitted the owner-authorized goal occurrence", key);
              }
            }
            state.nextAt += spec.intervalMs; state.occurrences++;
          }
          if (dreamRun) return { status: "running", checkpoint: { phase: "dream" as const, ...dreamRun } };
          if (state.occurrences >= spec.maxOccurrences) {
            state.enabled = false; state.finished = true;
            if (goal.phase === "scheduled") { goal.phase = "completed"; goal.reason = "Authorized automation occurrences finished"; }
            return { status: "terminal", outcome: { status: "completed", result: null } };
          }
          return { status: "sleeping", until: state.nextAt, checkpoint: { phase: "check" as const } };
        }, context);
      },
      dream: async (task, runtime, context) => {
        const { key, at } = task.state.checkpoint;
        let outcome: { skipped: boolean; proposed: number; reason?: string };
        try {
          outcome = runDream ? await runDream() : { skipped: true, proposed: 0, reason: "Dream runner unavailable" };
        } catch (error) {
          outcome = { skipped: true, proposed: 0, reason: error instanceof Error ? error.message : String(error) };
        }
        await runtime.commit(async tx => {
          const state = await tx.doc(AutomationDoc), goal = await tx.doc(GoalDoc), spec = state.spec!;
          const status = outcome.skipped ? "dream_skipped" : "dreamed";
          const detail = outcome.skipped ? (outcome.reason ?? "记忆无变化，已跳过") : `已整理记忆，生成 ${outcome.proposed} 条待确认提案`;
          if (!state.history.some(e => e.key === key)) {
            automationEvent(state, status, at, detail, key);
            goalEvent(goal, status, JSON.stringify({ key, detail, at }));
          }
          if (!state.enabled || state.occurrences >= spec.maxOccurrences) {
            state.enabled = false; state.finished = true;
            if (goal.phase === "scheduled") { goal.phase = "completed"; goal.reason = "Authorized automation occurrences finished"; }
            return { status: "terminal", outcome: { status: "completed", result: null } };
          }
          return { status: "sleeping", until: state.nextAt, checkpoint: { phase: "check" as const } };
        }, context);
      },
    },
    abort: (_task, runtime, context) => runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context),
  });
  return { tick, extension: defineExtension({ name: "local_automation", tasks: [tick] }) };
}
