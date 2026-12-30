import { selectionLabel } from "./history-range";
import { watchLabel } from "./agent-guide";
import { useHistoryRange } from "./SyncConsent";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, ChevronLeft, ChevronRight, History, Search, Sparkles, LoaderCircle, RefreshCw, ShieldCheck } from "lucide-react";
import { request, time, type Portrait } from "./api";
import { BrandIcon, type BrandKey } from "./BrandIcon";
import { useKada, useResource } from "./useKada";

const endpoint = "environment/history";
const names: Record<string, string> = { codex: "Codex", claude: "Claude Code", antigravity: "Antigravity", pi: "Pi", qoder: "Qoder", qwenwork: "QwenWork" };
type Inventory = { total: number; warnings: number; sources: { provider: string; count: number; first: number; last: number }[] };
export type Report = Inventory & {
  phase: "waiting" | "reading" | "saving" | "ready" | "failed";
  first?: number; last?: number;
  messages: number; requests: number; unassigned: number; notes: number; linked: number; deep: number;
  outside: number; ambiguous: number; oversized: number; estimated: number;
  processed: number; imported: number; projects: number; skipped: number;
  added: number; changed: number; removed: number; updatedAt: number;
};
const date = (at: number) => new Date(at).toLocaleDateString("zh-CN");


export function HistorySetup({ back }: { back: () => void }) {
  const { portrait, setPortrait, run, busy, memoryOn } = useKada();
  const [attempt, retry] = useState(0);
  const preview = useResource("preview", attempt, () => request<Inventory>(endpoint, { action: "preview" }));
  const data = preview?.value;
  const { fields, selection, period, invalid } = useHistoryRange(!!busy, portrait.selection.historyRange);
  function start() {
    void run("import", async () => {
      const saved = await request<Portrait>("portrait", { action: "allow",
        selection: { ...(memoryOn ? portrait.selection : { guidance: false, memory: false, modelSessions: false }),
          sessions: true, history: true, historyRange: selection() }, model: portrait.model, baseUrl: portrait.baseUrl });
      setPortrait(saved);
      back();
    });
  }
  return <section className="history-setup">
    <h1>{!data ? preview?.error ? "暂时无法查找对话" : "正在查找对话…" :
      data.total ? "找到 " + data.total + " 份对话记录" : "还没找到对话记录"}</h1>
    {preview?.error && <p role="alert">{preview.error}</p>}
    {!preview && <LoaderCircle className="spin" />}
    {data && <>
      <p>{data.total ? "当前只统计文件。导入时按每条消息的时间筛选，缺少时间时才参考文件修改日期。" :
        "开启自动更新后，Kada 会在有新对话时整理项目进度。"}</p>
      <div className="history-sources">
        {data.sources.map(s => <div key={s.provider}>
          <BrandIcon brand={(s.provider === "qwenwork" ? "qwen" : s.provider) as BrandKey} />
          <strong>{names[s.provider]}</strong><span />
          <b>{s.count} 份</b>
        </div>)}
      </div>
      {!!data.warnings && <p role="alert">有 {data.warnings} 处位置无法读取或为链接，结果可能不全。</p>}
      {fields}
      <p className="history-policy"><ShieldCheck />在本机保存筛选后的对话文本，结合项目文档与 Git 状态整理进度。原文件保持不变。已连接的 Agent 可能把读取的记忆发给自己的模型。</p>
      {portrait.selection.modelSessions && <p className="history-policy">已允许向 {portrait.model} 发送对话片段，调整范围也会影响后续模型整理。</p>}
    </>}
    <div className="history-actions">
      {data && <button disabled={!!busy || !!invalid} className="primary" onClick={start}>{busy ? <><LoaderCircle className="spin" />正在准备…</> :
        <>{period !== "全部" ? "导入所选时间的对话" : data.total ? "允许并导入全部历史" : "允许并开启自动更新"}<ArrowRight /></>}</button>}
      {(preview?.error || data && (!data.total || !!data.warnings)) && <button className="secondary" onClick={() => retry(i => i + 1)}>重新查找</button>}
      <button disabled={!!busy} onClick={back}>返回</button>
    </div>
  </section>;
}

export function useHistoryReport(key: string, revision: number) {
  const [slow, setSlow] = useState(false);
  const [previous, setPrevious] = useState<Report>();
  const state = useResource(key, revision, () => request<Report>(endpoint), slow ? 5000 : 650);
  const data = state?.value;
  useEffect(() => {
    if (data?.phase === "ready") setPrevious(data);
    setSlow(data?.phase === "ready" || data?.phase === "failed");
  }, [data]);
  return { data, previous, error: state?.error, retry: () => setSlow(false) };
}

export function HistoryStatus({ complete }: { complete: (data: Report) => React.ReactNode }) {
  const { revision, reload, run, busy, navigate } = useKada();
  const last = useRef<number>(0);
  const state = useHistoryReport("history", revision);
  const { data, previous } = state;
  useEffect(() => {
    if (data?.phase === "ready" && data.updatedAt !== last.current) {
      last.current = data.updatedAt;
      reload();
    }
  }, [data]);
  if (data?.phase === "failed" || state?.error) return <section className="history-setup" role="alert">
    <h1>历史整理未完成</h1><p>{state?.error || "请检查资料权限和本机存储空间，再试一次。"}</p>
    <button className="primary" disabled={!!busy} onClick={() => void run("retry", async () => {
      await request(endpoint, { action: "refresh" }); state.retry();
    })}>重试</button><button onClick={() => navigate("updates")}>资料与权限</button>
  </section>;
  if (data?.phase === "ready") return <>{complete(data)}</>;
  if (previous) return <>{complete(previous)}</>;
  return <section className="history-setup" role="status">
    <h1>{data?.phase === "saving" ? "正在保存项目进度…" : "正在整理历史对话…"}</h1>
    <progress aria-label="已处理的对话文件" value={data?.total ? data.processed : undefined} max={data?.total || 1} />
    <p>{data?.total ? "已处理 " + data.processed + " / " + data.total + " 份记录。" : ""}可收起窗口，Kada 会在后台继续整理。</p>
  </section>;
}

type Page = { total: number; rows: { provider: string; at: number; request?: string; session: string; progress: string; nextStep: string }[] };
export function Timeline({ id, stamp }: { id: string; stamp: number }) {
  const [offset, page] = useState(0);
  const data = useResource(id + "/" + offset, stamp, () => request<Page>(endpoint, { action: "timeline", id, offset }));
  const timeline = data?.value;
  if (!timeline) return <p role="status">{data?.error || "正在读取对话…"}</p>;
  return <section className="history-log">
    {timeline.rows.map((r, index) => <article key={index}>
      <small>{names[r.provider]} · {new Date(r.at).toLocaleString("zh-CN")}</small>
      <strong>{r.request}</strong>
      {r.progress && <p>{r.progress}</p>}
      {r.nextStep && <p>下一步 · {r.nextStep}</p>}
      <Conversation session={r.session} stamp={stamp} />
    </article>)}
    <div className="history-actions">
      {offset > 0 && <button onClick={() => page(offset - 20)}><ChevronLeft />上一页</button>}
      <span>共 {timeline.total} 段对话</span>
      {offset + 20 < timeline.total && <button onClick={() => page(offset + 20)}>下一页<ChevronRight /></button>}
    </div>
  </section>;
}

type Match = { session: string; at: number; provider: string; text: string; index: number; role: "user" | "worker" | "assistant"; estimated?: boolean; project: string };
type Matches = { rows: Match[]; total: number };

function Pages({ count, offset, change }: { count: number; offset: number; change: (n: number) => void }) {
  return <div className="history-actions">
    {offset > 0 && <button onClick={() => change(offset - 20)}><ChevronLeft />上一页</button>}
    <span>{count ? (offset + 1) + " – " + Math.min(offset + 20, count) + " / " + count + " 条消息" : "没有匹配的消息"}</span>
    {offset + 20 < count && <button onClick={() => change(offset + 20)}>下一页<ChevronRight /></button>}
  </div>;
}

const roles = { user: "你", assistant: "Agent", worker: "子任务" };

function Citation({ row }: { row: Match }) {
  return <small>{row.project} · {names[row.provider]} · {roles[row.role]} · {new Date(row.at).toLocaleString("zh-CN")}{row.estimated && "（文件时间）"}</small>;
}

export function Conversation({ session, stamp, index }: { session: string; stamp: number; index?: number }) {
  const [show, toggle] = useState(false);
  const [offset, setPage] = useState(Math.floor((index ?? 0) / 20) * 20);
  const { value, error } = useResource(show ? session + "/" + offset : "", stamp,
    () => request<Matches>(endpoint, { action: "search", query: "", session, offset })) ?? {};
  return <>
    <button className="accent" aria-expanded={show} onClick={() => toggle(!show)}>{show ? "收起原对话" : "查看原对话"}</button>
    {show && <section className="history-thread">
      {error || !value ? <p role="status">{error || "正在读取…"}</p> : <>
        <Pages count={value.total} offset={offset} change={setPage} />
        {value.rows.map(m => <article key={m.index} className={index === m.index ? "history-hit" : undefined}>
          <Citation row={m} /><p>{m.text}</p>
        </article>)}
      </>}
    </section>}
  </>;
}

function SearchHistory({ data }: { data: Report }) {
  const [query, change] = useState("");
  const [provider, source] = useState("");
  const [unassigned, only] = useState(false);
  const [offset, page] = useState(0);
  const [open, toggle] = useState(false);
  const filter = { query: query.trim(), provider, project: unassigned ? "unassigned" : undefined, offset };
  const result = useResource(open ? JSON.stringify(filter) : "", data.updatedAt,
    () => request<Matches>(endpoint, { action: "search", ...filter }));
  function search() { toggle(true); page(0); }
  return <section className="history-lookup" aria-label="查找对话">
    <form onSubmit={e => { e.preventDefault(); search(); }}>
      <Search aria-hidden="true" />
      <input aria-label="搜索对话" type="search" maxLength={300} placeholder="搜索历史对话中的需求、报错或决定" value={query}
        onChange={e => { change(e.target.value); page(0); }} />
      <select aria-label="对话来源" value={provider} onChange={e => { source(e.target.value); search(); }}>
        <option value="">全部来源</option>
        {data.sources.map(s => <option key={s.provider} value={s.provider}>{names[s.provider]}</option>)}
      </select>
      <button className="accent" type="submit">{query ? "搜索" : "浏览"}</button>
    </form>
    <div className="history-filters">
      {!!data.unassigned && <button aria-pressed={unassigned} onClick={() => { only(!unassigned); search(); }}>
        {unassigned ? "查看全部对话" : "未归属项目 " + data.unassigned + " 段"}</button>}
      {open && <button onClick={() => { toggle(false); only(false); source(""); change(""); }}>关闭搜索</button>}
    </div>
    {open && <section className="history-log">
      {unassigned && <p>这些对话缺少可靠的项目路径。仅供本机查找，不会交给 Agent 或模型。</p>}
      {result?.error || !result?.value ? <p role="status">{result?.error || "正在查找…"}</p> : <>
        <Pages count={result.value.total} offset={offset} change={page} />
        {result.value.rows.map(row => <article key={row.session + "-" + row.index}>
          <Citation row={row} /><p>{row.text}</p>
          <Conversation session={row.session} stamp={data.updatedAt} index={row.index} />
        </article>)}
      </>}
    </section>}
  </section>;
}

export function HistorySummary({ data, choose }: { data: Report; choose: () => void }) {
  const { scanLiveFeed, busy, liveFeed, portrait } = useKada();
  return <>
    <div className="history-report">
      <div><History /><strong>{data.imported} 段对话 · {data.projects} 个项目 · {data.notes + data.deep} 条项目记忆</strong>
        <span>{watchLabel(!!liveFeed?.watching, portrait.selection.historyRange)}{liveFeed?.updatedAt ? " · " + time(liveFeed.updatedAt) + " 检查" : ""}</span>
        <button className="accent" disabled={!!busy} onClick={scanLiveFeed}><RefreshCw className={busy === "live-scan" ? "spin" : ""} />检查更新</button>
      </div>
      <div><span>{selectionLabel(portrait.selection.historyRange)} · {data.messages} 条可查消息</span>
        <button className="accent" disabled={!!busy} onClick={choose}>调整时间范围</button></div>
      <details><summary>查看导入明细{data.warnings ? " · 部分来源无法读取" : ""}</summary>
        <p>{data.sources.map(s => names[s.provider] + " " + s.count + " 份").join("、") || "未找到记录"}。
          {!!data.first && !!data.last && "消息时间 " + date(data.first) + " 至 " + date(data.last) + "。"}
          共 {data.requests} 条用户消息，合并了 {data.linked} 个子任务结果。{data.estimated > 0 && data.estimated + " 条消息采用文件时间。"}</p>
        <p>本机提取 {data.notes} 条，模型整理 {data.deep} 条。未单独收录 {data.skipped} 份文件，其中 {data.outside} 份不在所选时间内，
          {data.ambiguous} 份涉及多个项目，其余为重复记录、子任务或无有效对话的文件。{data.oversized > 0 && "另有 " + data.oversized + " 行超长记录跳过。"}</p>
      </details>
    </div>
    {!!data.imported && <SearchHistory data={data} />}
  </>;
}

type Plan = { token: string; total: number; excerpts: number };
export function HistoryDepth({ data }: { data: Report }) {
  const { portrait, busy, run, navigate, showDialog, digest } = useKada();
  const [plan, preview] = useState<Plan>();
  const [done, finish] = useState("");
  const allowed = portrait.selection.modelSessions && digest?.includeSessions !== false;
  const model = portrait.model;
  function start() {
    if (!model) return showDialog({ kind: "model" });
    if (!allowed) return navigate("updates");
    void run("depth", async () => {
      finish("");
      if (!plan?.total) {
        preview(await request<Plan>(endpoint, { action: "depth-preview" }));
      } else {
        preview(undefined);
        const result = await request<{ completed: number; notes: number }>(endpoint, { action: "depth", token: plan.token, confirmed: true });
        finish("已完成 " + result.completed + " 批，共 " + result.notes + " 条模型整理的记忆。可在项目知识树中核对来源。");
      }
    });
  }
  return <section className="result-model">
    <Sparkles /><div><strong>深度整理 · 可选</strong>
      <p role="status">{busy === "depth" ? "正在处理，请保留此窗口…" : done || (plan ? plan.total ?
        "将向 " + model + " 发送 " + plan.excerpts + " 段对话摘录，分 " + plan.total + " 批，可能产生费用。仅包含已归属项目的用户和 Agent 消息。" :
        "暂时没有需要深度整理的新对话。" :
        "已在本机提取 " + data.notes + " 条项目记忆。配置模型并授权后，可以按项目进一步梳理决策、偏好与解决办法。")}</p>
    </div>
    {plan?.total ? <button disabled={!!busy} onClick={() => preview(undefined)}>取消</button> : null}
    <button disabled={!!busy} className={plan?.total ? "primary" : "secondary"} onClick={start}>
      {!model ? "配置模型" : !allowed ? "管理授权" : plan?.total ? "确认发送并整理" : "预览整理范围"}</button>
  </section>;
}
