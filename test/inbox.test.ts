import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { InboxStore, type InboxItem } from "../src/inbox.js";

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "kada-inbox-"));
  let now = Date.parse("2026-12-19T09:00:00Z");
  const store = new InboxStore(root, () => now);
  const items: InboxItem[] = [{ id: "a".repeat(24), kind: "reminder", title: "Review selected work", at: now - 1000, taskId: "example" }];
  await store.manage({ action: "settings", timezone: "UTC", quiet: { enabled: true, start: 22, end: 8 }, groups: [8, 13, 19] }, items);
  return { root, store, items, time: (value: string) => { now = Date.parse(value); }, close: () => rm(root, { recursive: true, force: true }) };
}

test("quiet hours keep inbox items visible while suppressing grouped banners", async () => {
  const f = await fixture();
  try {
    f.time("2026-12-19T23:00:00Z");
    const result = await f.store.manage({ action: "claim" }, f.items);
    assert.equal(result.quiet, true);
    assert.equal(result.items.length, 1);
    assert.equal(result.notifications.length, 0);
    f.time("2026-12-20T08:00:00Z");
    assert.equal((await f.store.manage({ action: "claim" }, f.items)).notifications.length, 1);
  } finally { await f.close(); }
});

test("notification claims deduplicate by local time group and survive reopening", async () => {
  const f = await fixture();
  try {
    assert.equal((await f.store.manage({ action: "claim" }, f.items)).notifications.length, 1);
    const reopened = new InboxStore(f.root, () => Date.parse("2026-12-19T10:00:00Z"));
    const second = { ...f.items[0]!, id: "b".repeat(24), title: "Another reminder" };
    assert.equal((await reopened.manage({ action: "claim" }, [...f.items, second])).notifications.length, 0);
    f.time("2026-12-19T13:00:00Z");
    const next = await f.store.manage({ action: "claim" }, [...f.items, second]);
    assert.deepEqual(next.notifications.map(i => i.id), [second.id]);
    assert.equal(next.unread, 2, "claiming a banner must not silently mark items read");
  } finally { await f.close(); }
});

test("read and undo are explicit owner actions and invalid IDs cannot grow the store", async () => {
  const f = await fixture();
  try {
    assert.equal((await f.store.manage({ action: "read", ids: [f.items[0]!.id] }, f.items)).unread, 0);
    assert.equal((await f.store.manage({ action: "undo", ids: [f.items[0]!.id] }, f.items)).unread, 1);
    await assert.rejects(f.store.manage({ action: "read", ids: ["f".repeat(24)] }, f.items), /unknown|available/i);
    await assert.rejects(f.store.manage({ action: "settings", timezone: "invalid/zone" }, f.items), /zone|time/i);
  } finally { await f.close(); }
});

test("corrupt quiet-time settings fail closed and cannot trigger surprise notifications", async () => {
  const f = await fixture();
  try {
    await writeFile(join(f.root, "inbox.json"), JSON.stringify({ schema: 999 }));
    await assert.rejects(f.store.manage({ action: "claim" }, f.items), /inbox|settings/i);
  } finally { await f.close(); }
});

test("topic review hints are local, quiet-aware, weekly and never decide the memory", async () => {
  const f = await fixture();
  const review: InboxItem = { id: "c".repeat(24), kind: "memory_review", title: "API compatibility needs review", at: 1, workspace: "/project-a" };
  try {
    assert.equal(await f.store.topicReview("/project-b", "API compatibility", [review]), undefined);
    assert.equal(await f.store.topicReview("/project-a", "unrelated typography", [review]), undefined);
    f.time("2026-12-19T23:00:00Z");
    assert.equal(await f.store.topicReview("/project-a", "API compatibility", [review]), undefined);
    f.time("2026-12-20T09:00:00Z");
    assert.equal((await f.store.topicReview("/project-a", "API compatibility", [review]))?.id, review.id);
    const reopened = new InboxStore(f.root, () => Date.parse("2026-12-21T09:00:00Z"));
    assert.equal(await reopened.topicReview("/project-a", "API compatibility", [review]), undefined);
    f.time("2026-12-28T09:00:00Z");
    assert.equal((await f.store.topicReview("/project-a", "API compatibility", [review]))?.id, review.id);
    await f.store.manage({ action: "read", ids: [review.id] }, [review]);
    f.time("2027-01-05T09:00:00Z");
    assert.equal(await f.store.topicReview("/project-a", "API compatibility", [review]), undefined);
    assert.equal(review.kind, "memory_review");
  } finally { await f.close(); }
});
