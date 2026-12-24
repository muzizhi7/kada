import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { atomicJson, SerialQueue } from "./util.js";

export type InboxItem = { id: string; kind: "approval" | "delivery" | "blocked" | "reminder" | "memory_review";
  title: string; at: number; taskId?: string; approvalId?: string; workspace?: string; entryId?: string };
const hour = z.number().int().min(0).max(23);
const quiet = z.strictObject({ enabled: z.boolean(), start: hour, end: hour });
const groups = z.array(hour).min(1).max(6).refine(values => new Set(values).size === values.length, "Duplicate notification time group");
const itemId = z.string().regex(/^[a-f0-9]{24}$/);
const settings = z.strictObject({ timezone: z.string().min(1).max(100), quiet, groups });
const stateSchema = z.strictObject({ schema: z.literal(1), settings, read: z.array(itemId).max(10000),
  notified: z.array(itemId).max(10000), claimedGroups: z.array(z.string().max(140)).max(300),
  lastTopicReview: z.number().int().nonnegative().optional() });
const request = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("view") }), z.strictObject({ action: z.literal("claim") }),
  z.strictObject({ action: z.literal("settings"), timezone: settings.shape.timezone.optional(), quiet: quiet.optional(), groups: groups.optional() }),
  z.strictObject({ action: z.literal("read"), ids: z.array(itemId).min(1).max(100) }),
  z.strictObject({ action: z.literal("undo"), ids: z.array(itemId).min(1).max(100) }),
]);

function localGroup(now: number, value: z.infer<typeof settings>) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: value.timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const fields = Object.fromEntries(parts.map(part => [part.type, part.value]));
  const h = Number(fields.hour), q = value.quiet;
  const isQuiet = q.enabled && (q.start === q.end || (q.start < q.end ? h >= q.start && h < q.end : h >= q.start || h < q.end));
  const ordered = [...value.groups].sort((a, b) => a - b);
  let start = ordered.filter(start => start <= h).at(-1), day = `${fields.year}-${fields.month}-${fields.day}`;
  if (start === undefined) {
    start = ordered.at(-1)!;
    day = new Date(Date.UTC(Number(fields.year), Number(fields.month) - 1, Number(fields.day)) - 86400000).toISOString().slice(0, 10);
  }
  return { quiet: isQuiet, group: `${value.timezone}/${day}/${start}` };
}

/** Owner-only local presentation state. Notification claims never change a goal or grant permission. */
export class InboxStore {
  private queue = new SerialQueue();
  constructor(readonly directory: string, private now = Date.now) {}
  private async readState() {
    const path = join(this.directory, "inbox.json");
    try {
      if ((await stat(path)).size > 1_048_576) throw new Error("Oversized inbox settings");
      return stateSchema.parse(JSON.parse(await readFile(path, "utf8")));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new Error("Invalid inbox settings. Existing quiet-time choices were retained.");
      return stateSchema.parse({ schema: 1, settings: { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", quiet: { enabled: true, start: 22, end: 8 }, groups: [8, 13, 19] }, read: [], notified: [], claimedGroups: [] });
    }
  }
  /** At most one relevant owner review hint per week. No model call or memory mutation. */
  async topicReview(workspace: string, query: string, incoming: InboxItem[]) {
    return this.queue.run(async () => {
      const state = await this.readState(), now = this.now();
      if (localGroup(now, state.settings).quiet || state.lastTopicReview !== undefined && now - state.lastTopicReview < 7 * 86400000) return;
      const terms = query.toLowerCase().match(/[a-z0-9_]{3,}|[\p{Script=Han}]{2}/gu) ?? [];
      const item = incoming.find(i => i.kind === "memory_review" && i.workspace === workspace && i.at <= now &&
        !state.read.includes(i.id) && terms.some(term => i.title.toLowerCase().includes(term)));
      if (!item) return;
      state.lastTopicReview = now;
      await atomicJson(join(this.directory, "inbox.json"), state);
      return item;
    });
  }
  async manage(raw: unknown, incoming: InboxItem[]) {
    const action = request.parse(raw);
    return this.queue.run(async () => {
      const path = join(this.directory, "inbox.json");
      const state = await this.readState();
      if (action.action === "settings") {
        const { action: _action, ...changes } = action;
        state.settings = settings.parse({ ...state.settings, ...changes });
      }
      // Validate the stored zone as well, before any claim can be saved.
      const time = localGroup(this.now(), state.settings);
      const all = [...new Map(incoming.filter(i => Number.isFinite(i.at) && i.at <= this.now()).map(i => [itemId.parse(i.id), i])).values()].sort((a, b) => b.at - a.at);
      const ids = new Set(all.map(i => i.id));
      if (action.action === "read" || action.action === "undo") {
        if (action.ids.some(id => !ids.has(id))) throw new Error("Unknown or unavailable inbox item");
        const read = new Set(state.read);
        for (const id of action.ids) if (action.action === "read") read.add(id); else read.delete(id);
        state.read = [...read].slice(-10000);
      }
      const unread = all.filter(i => !state.read.includes(i.id));
      const notifications: InboxItem[] = [];
      if (action.action === "claim" && !time.quiet && !state.claimedGroups.includes(time.group)) {
        notifications.push(...unread.filter(i => !state.notified.includes(i.id)).slice(0, 100));
        if (notifications.length) {
          state.notified = [...new Set([...state.notified, ...notifications.map(i => i.id)])].slice(-10000);
          state.claimedGroups = [...state.claimedGroups, time.group].slice(-300);
        }
      }
      if (action.action !== "view") await atomicJson(path, state);
      return { settings: state.settings, ...time, unread: unread.length, total: all.length, partial: all.length > 100,
        items: all.slice(0, 100).map(i => ({ ...i, read: state.read.includes(i.id) })), notifications };
    });
  }
}
