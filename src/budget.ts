import type { UsageState } from "@earendil-works/pi-durable";

/** A task policy over Pi's usage ledger, not a separate accounting system. */
export function taskUsage(usage: UsageState) {
  const buckets = [...Object.entries(usage.models).map(([name, value]) => [`model:${name}`, value] as const),
    ...Object.entries(usage.tools).map(([name, value]) => [`tool:${name}`, value] as const)];
  const values = buckets.map(([, value]) => value);
  const unknownCostBuckets = buckets.filter(([, value]) => typeof value.cost?.total !== "number" || !Number.isFinite(value.cost.total) || value.cost.total < 0).map(([name]) => name);
  return {
    totalTokens: values.reduce((n, v) => n + (v.totalTokens ?? 0), 0),
    cachedTokens: values.reduce((n, v) => n + (v.cacheRead ?? 0), 0),
    cacheWriteTokens: values.reduce((n, v) => n + (v.cacheWrite ?? 0), 0),
    inputTokens: values.reduce((n, v) => n + (v.input ?? 0), 0),
    outputTokens: values.reduce((n, v) => n + (v.output ?? 0), 0),
    estimatedCostUsd: values.reduce((n, v) => n + (typeof v.cost?.total === "number" && Number.isFinite(v.cost.total) && v.cost.total >= 0 ? v.cost.total : 0), 0),
    unknownCostBuckets,
  };
}
