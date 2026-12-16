import { join } from "node:path";
import { z } from "zod";
import { atomicJson, readJson } from "./util.js";

export const selection = z.strictObject({ guidance: z.boolean(), memory: z.boolean() });
const consent = z.strictObject({ decision: z.enum(["allowed", "skipped"]), selection });
export type Consent = z.infer<typeof consent>;

export async function readConsent(dataDir: string) {
  try { return consent.parse(await readJson(join(dataDir, "memory-consent.json"))); }
  catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw new Error("无法读取本机记忆授权，请检查 memory-consent.json");
  }
}
export function writeConsent(dataDir: string, value: Consent) {
  return atomicJson(join(dataDir, "memory-consent.json"), consent.parse(value));
}
