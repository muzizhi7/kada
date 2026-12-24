import type { UsageState } from "@earendil-works/pi-durable";
import type { Models, Model, Api } from "@earendil-works/pi-ai";

/** Reuse Pi's provider dispatch boundary and usage ledger for unattended requests. */
export function budgetModels(models: Models, admit: (model: Model<Api>) => Promise<void>): Models {
  return new Proxy(models, { get(target, property) {
    if (property === "streamSimple" || property === "completeSimple") {
      const stream: Models["streamSimple"] = (model, context, options) => target.streamSimple(model, context, {
        ...options, transformHeaders: async headers => {
          const transformed = options?.transformHeaders ? await options.transformHeaders(headers) : headers;
          await admit(model); options?.signal?.throwIfAborted(); return transformed;
        },
      });
      return property === "streamSimple" ? stream : (...args: Parameters<Models["streamSimple"]>) => stream(...args).result();
    }
    if (property === "stream" || property === "complete") {
      const stream = (model: Model<Api>, context: Parameters<Models["stream"]>[1], options?: Parameters<Models["stream"]>[2]) => target.stream<Api>(model, context, {
        ...options, transformHeaders: async headers => {
          const transformed = options?.transformHeaders ? await options.transformHeaders(headers) : headers;
          await admit(model); options?.signal?.throwIfAborted(); return transformed;
        },
      });
      return property === "stream" ? stream : (...args: Parameters<Models["stream"]>) => stream(...args).result();
    }
    if (["streamDeferred", "fetchDeferred", "generateImages", "classify"].includes(String(property)))
      return () => { throw new Error("Unmetered model operation unavailable in unattended automation"); };
    const value = Reflect.get(target, property, target);
    return typeof value === "function" ? value.bind(target) : value;
  } });
}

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
