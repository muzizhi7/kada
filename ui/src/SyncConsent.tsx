import { useState } from "react";
import { CalendarDays, ChevronRight, LoaderCircle } from "lucide-react";
import { dayOf, periods, resolvePeriod, selectionLabel, type Period, type HistoryRange } from "./history-range";
import { errorText, type Portrait } from "./api";
import { allowProjects } from "./companion-data";
import { Mascot } from "./Topbar";
import { isolated } from "./AgentGuide";

export function useHistoryRange(busy: boolean, savedRange?: HistoryRange, compact = false) {
  const today = dayOf(Date.now());
  const [period, change] = useState<Period>(savedRange ? "自定义" : "全部");
  const [from, setFrom] = useState(savedRange ? dayOf(savedRange.from) : "");
  const [to, setTo] = useState(savedRange?.until ? dayOf(savedRange.until - 1) : today);
  const [follow, setFollow] = useState(!savedRange?.until || !!savedRange.resumeAt);
  const selection = () => resolvePeriod(period, from, to, follow, Date.now(), savedRange);
  let invalid = "";
  try { selection(); } catch (e) { invalid = (e as Error).message; }
  const fields = (
    <fieldset className="history-period" disabled={busy}>
      <legend>要记住哪段时间的对话？</legend>
      <div>{periods.map(option => <button key={option} type="button" aria-pressed={period === option}
        onClick={() => change(option)}>{option}</button>)}</div>
      {period === "自定义" && <>
        <div className="history-dates">
          <label>开始日期<input type="date" min="1970-01-01" max={today} value={from} onChange={e => setFrom(e.target.value)} /></label>
          <label>结束日期（含当天）<input type="date" min={from || "1970-01-01"} max={today} value={to} onChange={e => setTo(e.target.value)} /></label>
        </div>
        {from && to && invalid && <p role="alert">{invalid}</p>}
        <label className="history-follow"><input type="checkbox" checked={follow} onChange={e => setFollow(e.target.checked)} />
          同时收录从现在开始的新消息</label>
      </>}
      {!compact && !invalid && <p>{selectionLabel(selection())} · {period === "自定义" && !follow ? "仅更新所选日期内的记录" : "以后只更新有变化的记录，已导入的日期不会随时间滚动"}</p>}
    </fieldset>
  );
  const fixed = period === "自定义" && !follow;
  function reset() {
    change("全部");
    setFrom("");
    setTo(today);
    setFollow(true);
  }
  return { fields, selection, invalid, period, fixed, reset, label: invalid ? period : period === "自定义" ? from + " 至 " + to : period === "全部" ? "全部历史" : period };
}

// Both windows use the same opt-in. No inventory or content requests until the user agrees.
export function SyncConsent({ compact = false, onAllowed, later }: {
  compact?: boolean; onAllowed: (saved: Portrait) => void; later: () => void;
}) {
  const [editing, edit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState("");
  const range = useHistoryRange(busy, undefined, compact);
  async function allow() {
    setBusy(true);
    fail("");
    try { onAllowed(await allowProjects(range.selection())); }
    catch (e) { fail(errorText(e)); }
    finally { setBusy(false); }
  }
  return <>
    {editing ? <section className="sync-range" data-range-panel="">
      {range.fields}
      {compact && <p>{range.fixed ? "只更新所选日期内的记录。" : "首次整理所选时间，之后自动收录新对话。"}</p>}
    </section> : <section className="sync-invite" data-sync-invite="">
      <Mascot size={compact ? 74 : 128} />
      <h1>允许 Kada 记住项目进度吗？</h1>
      <p>读取 Codex、Claude Code 等工具的对话及关联项目文档和 Git 状态，{range.fixed ? "整理所选时段的进度。" : "在后台持续更新进度。"}</p>
      <small>{isolated ? "隔离体验 · 仅在本机整理副本" : "对话仅在本机保存，连接 Agent 需另行确认。"}</small>
      <button data-range-toggle="" className="sync-range-button" disabled={busy} onClick={() => edit(true)}>
        <CalendarDays />时间范围<span>{range.label}</span><ChevronRight />
      </button>
    </section>}
    <footer className="sync-actions">
      {error && <small role="alert">{error}</small>}
      {editing ? <>
        <button className="primary" data-back="" disabled={!!range.invalid} onClick={() => edit(false)}>确定时间范围</button>
        {range.period !== "全部" && <button onClick={() => { range.reset(); edit(false); }}>恢复全部历史</button>}
      </> : <>
        <button className="primary" disabled={busy} onClick={allow}>
          {busy ? <><LoaderCircle className="spin" />正在开始整理…</> : range.fixed ? "允许并整理所选对话" : "允许并自动更新"}
        </button>
        <button disabled={busy} onClick={later}>暂不允许</button>
      </>}
    </footer>
  </>;
}
