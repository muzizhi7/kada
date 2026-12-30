export type HistoryRange = { from: number; until?: number; resumeAt?: number };

export const periods = ["全部", "近 7 天", "近 30 天", "近 90 天", "自定义"] as const;
export type Period = typeof periods[number];

export function dayOf(at: number) {
  const d = new Date(at);
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
}

function midnight(day: string, shift = 0) {
  const d = new Date(day + "T00:00:00");
  if (dayOf(+d) !== day) throw new Error("请选择有效的日期");
  d.setDate(d.getDate() + shift);
  return +d;
}

// Resolve once at consent. A moving cutoff would silently delete yesterday's memories.
export function resolvePeriod(period: Period, start: string, end: string, follow: boolean, now: number, saved?: HistoryRange): HistoryRange | undefined {
  if (period === "全部") return;
  const today = dayOf(now);
  if (period !== "自定义") return { from: midnight(today, 1 - Number(period.split(" ")[1])) };
  const from = midnight(start), until = midnight(end, 1);
  if (from < 0 || from >= until || end > today) throw new Error("请选择截至今天的有效日期范围");
  if (!follow) return { from, until };
  if (until >= now) return { from };
  return { from, until, resumeAt: saved?.from === from && saved.until === until && saved.resumeAt || now };
}

export function selectionLabel(range?: HistoryRange) {
  if (!range) return "全部历史";
  return dayOf(range.from) + (range.until ? " 至 " + dayOf(range.until - 1) +
    (range.resumeAt ? "，另含 " + new Date(range.resumeAt).toLocaleString("zh-CN") + " 起的新对话" : "") : " 起");
}
