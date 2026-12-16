import { test } from "node:test";
import assert from "node:assert/strict";
import type { UsageState } from "@earendil-works/pi-durable";
import { taskUsage } from "../src/budget.js";

test("incomplete or invalid cost buckets are visible and never silently counted as free", () => {
  const usage = {
    models: { known: { input: 20, cost: { total: 0.02 } }, missing: { output: 3 } },
    tools: { invalid: { cost: { total: -1 } }, known: { cost: { total: 0.01 } } },
  } as unknown as UsageState;
  const result = taskUsage(usage);
  assert.equal(result.estimatedCostUsd, 0.03);
  assert.deepEqual(result.unknownCostBuckets, ["model:missing", "tool:invalid"]);
});
