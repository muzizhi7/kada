import { join } from "node:path";
import { z } from "zod";
import { atomicJson, readJson } from "./util.js";

// Store local calendar boundaries as UTC instants so readers in other time zones
// agree. End is exclusive. A separate opt-in can include new activity after a fixed window.
const instant = z.number().int().min(0).max(8640000000000000);
const historyRange = z.strictObject({
  from: instant, until: instant.optional(), resumeAt: instant.optional(),
}).refine(r => (r.until === undefined || r.until > r.from)
  && (r.resumeAt === undefined || (r.until !== undefined && r.resumeAt >= r.until)));
export type HistoryRange = z.infer<typeof historyRange>;

// Old grants cover files only. Never infer session permissions from those grants.
export const selection = z.strictObject({
  guidance: z.boolean(),
  memory: z.boolean(),
  history: z.boolean().optional(),
  historyRange: historyRange.optional(),
  sessions: z.boolean().default(false),
  modelSessions: z.boolean().default(false),
}).refine(value => ((!value.modelSessions && !value.history) || value.sessions) && (!value.historyRange || value.history));
const consent = z.strictObject({ decision: z.enum(["allowed", "skipped"]), selection, modelDestination: z.string().optional() });
export type Consent = z.infer<typeof consent>;

export async function readConsent(dataDir: string) {
  try { return consent.parse(await readJson(join(dataDir, "memory-consent.json"))); }
  catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw new Error("无法读取本机记忆授权，请检查 memory-consent.json");
  }
}
export function writeConsent(dataDir: string, value: z.input<typeof consent>) {
  return atomicJson(join(dataDir, "memory-consent.json"), consent.parse(value));
}

export async function sessionAccess(dataDir: string) {
  const grant = await readConsent(dataDir);
  const local = grant?.decision === "allowed" && grant.selection.sessions;
  return { local, model: local && grant.selection.modelSessions };
}

export async function requireLocalSessions(dataDir: string) {
  if (!(await sessionAccess(dataDir)).local) throw new Error("请先在「连接」中允许读取本机会话");
}
