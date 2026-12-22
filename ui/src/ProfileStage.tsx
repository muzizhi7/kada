import { useState } from "react";
import {
  Check, ChevronDown, Copy, Eraser, FileText, HardDrive, LoaderCircle, Moon,
  Pause, Pencil, Play, Plug, RefreshCw, Sparkles, X,
} from "lucide-react";
import { request, type Fact, type SyncTargetItem } from "./api";
import { useKada } from "./useKada";

const targetMeta: Record<SyncTargetItem["target"], { name: string; file: string }> = {
  codex: { name: "Codex", file: "AGENTS.md" },
  claude: { name: "Claude Code", file: "CLAUDE.md" },
  antigravity: { name: "Antigravity", file: "AGENTS.md" },
  gemini: { name: "Gemini", file: "GEMINI.md" },
};

const syncBadges: Record<SyncTargetItem["action"], { label: string; tone: string }> = {
  unchanged: { label: "已同步", tone: "synced" },
  update: { label: "待更新", tone: "pending" },
  create: { label: "待写入", tone: "ready" },
  append: { label: "待写入", tone: "ready" },
  empty: { label: "暂无可写记忆", tone: "muted" },
};

const domainLabels: Record<string, string> = {
  general: "通用", work: "工作", life: "生活", unknown: "其他",
};

function Consent() {
  const { run, portrait, setPortrait, setNotice, busy, memoryOn } = useKada();
  const [selection, setSelection] = useState(portrait.selection);
  const disabled = portrait.decision === "disabled";
  function allow() {
    void run("consent", async () => {
      setPortrait(await request("portrait", { action: "allow", selection }));
      setNotice(memoryOn ? "记忆来源已更新" : "已启用本机记忆并完成扫描");
    });
  }
  return <article className="card consent">
    <div className="card-title"><HardDrive /><h2>{memoryOn ? "本机记忆来源" : "连接你的本机 Agent 记忆"}</h2></div>
    <p>无需问卷，不碰原始聊天记录。Kada 只读取本机已有规则与记忆摘要，提炼成可溯源的画像，并同步给你常用的每个 Agent。</p>
    <label className="choice">
      <input type="checkbox" checked={selection.guidance} disabled={disabled}
        onChange={e => setSelection({ ...selection, guidance: e.target.checked })} />
      <span>指导与规则<small>读取 Codex / Claude Code / Antigravity / Cursor 等规则文件</small></span>
    </label>
    <label className="choice">
      <input type="checkbox" checked={selection.memory} disabled={disabled}
        onChange={e => setSelection({ ...selection, memory: e.target.checked })} />
      <span>已有 Agent 记忆摘要<small>汇总各 Agent 已沉淀的工作习惯与长期偏好</small></span>
    </label>
    {disabled && <p className="muted">本机服务已禁用环境发现。请先在服务配置中启用 discovery。</p>}
    <div className="actions">
      <button className="primary" disabled={!!busy || disabled || !(selection.guidance || selection.memory)} onClick={allow}>
        {busy === "consent" ? "正在扫描…" : memoryOn ? "保存来源设置" : "启用并扫描本机"}
      </button>
    </div>
  </article>;
}

function PortraitHero({ factCount }: { factCount: number }) {
  const { portrait, memory, busy, startUnderstand, portraitAction, copyProfile } = useKada();
  const [showSections, setShowSections] = useState(false);
  const understanding = memory?.understanding;
  const state = portrait.state ?? "idle";
  const running = state === "running";
  const paused = state === "paused";
  const failed = state === "failed";
  const pct = portrait.total ? Math.min(100, Math.round(((portrait.completed ?? 0) / portrait.total) * 100)) : 0;

  return <article className="card hub-portrait">
    <div className="card-title">
      <Sparkles />
      <h2>AI 综合画像</h2>
      {understanding?.count ? <span className="tag success">溯源 {understanding.count} 条原文</span> : null}
      <div className="hub-card-actions">
        {understanding && !running && <button className="text-btn" disabled={!!busy} onClick={copyProfile}><Copy />复制</button>}
        {!running && !paused && <button className="text-btn" disabled={!!busy || !factCount} onClick={startUnderstand}>
          <Sparkles />{understanding ? "重新提炼" : (portrait.model ? "立即提炼" : "配置模型")}
        </button>}
      </div>
    </div>

    {(running || paused || failed) && <div className="portrait-progress">
      <div className="progress-head">
        <span>
          {running && <LoaderCircle className="spin" />}
          {running ? (portrait.summarizing ? "正在归约综合画像…" : `正在提炼画像（${portrait.completed ?? 0} / ${portrait.total || "?"} 批）`)
            : paused ? "画像提炼已暂停，已保留本机缓存进度"
            : (portrait.error || "提炼中断，可从断点继续")}
        </span>
        {!!portrait.reused && <small>已复用 {portrait.reused} 条缓存</small>}
      </div>
      {running && <div className="progress-track"><i style={{ width: `${Math.max(8, pct)}%` }} /></div>}
      <div className="actions">
        {running && <button className="secondary" disabled={!!busy} onClick={() => portraitAction("pause")}><Pause />暂停</button>}
        {(paused || failed) && <button className="primary" disabled={!!busy} onClick={() => portraitAction("resume")}><Play />继续提炼</button>}
        <button className="secondary" disabled={!!busy} onClick={() => portraitAction("discard")}><X />取消</button>
      </div>
    </div>}

    {understanding ? <>
      <p className="portrait-text">{understanding.text}</p>
      {!!understanding.sections?.length && <div className="portrait-sections">
        <button type="button" className="text-btn" onClick={() => setShowSections(v => !v)}>
          <ChevronDown className={showSections ? "rotated" : ""} />
          {showSections ? "收起分维度理解" : `查看分项目与领域理解（${understanding.sections.length} 节）`}
        </button>
        {showSections && <div className="section-list">
          {understanding.sections.map((sec, idx) => <div key={idx} className="section-item">
            <strong>{sec.project || domainLabels[sec.domain || "unknown"] || sec.domain}</strong>
            <p>{sec.text}</p>
          </div>)}
        </div>}
      </div>}
    </> : !running && !paused && <p className="muted">
      {factCount > 0
        ? `当前已扫描到 ${factCount} 条原始规则与记忆。点击「${portrait.model ? "立即提炼" : "配置模型"}」，用 AI 将碎片整合成一段连贯、可溯源的个人画像（支持增量缓存，只重算变化部分）。`
        : "还没有扫描到本机记忆碎片。确保已安装 Codex / Claude Code / Antigravity 或在对话中记录偏好后，点击右上角重新扫描。"}
    </p>}
  </article>;
}

function SyncMatrix() {
  const { syncGlobal, setSyncGlobal, syncOverview, syncAllTargets, showDialog, memory, busy } = useKada();
  const items = syncOverview?.items ?? (["codex", "claude", "antigravity", "gemini"] as const).map(target => ({
    target, file: "", action: "empty" as const, bytes: 0,
  }));
  const pendingTargets = items.filter(i => i.action === "create" || i.action === "append" || i.action === "update").map(i => i.target);
  const syncedCount = items.filter(i => i.action === "unchanged").length;
  const connections = memory?.connections ?? [];

  return <article className="card hub-sync">
    <div className="card-title">
      <h2>跨 Agent 同步</h2>
      <div className="seg" role="group" aria-label="同步范围">
        <button type="button" className={syncGlobal ? "active" : ""} onClick={() => setSyncGlobal(true)}>全局</button>
        <button type="button" className={!syncGlobal ? "active" : ""} onClick={() => setSyncGlobal(false)}>当前项目</button>
      </div>
      <div className="hub-card-actions">
        <button className="secondary" disabled={!!busy} onClick={() => showDialog({ kind: "mcp" })}><Plug />MCP 接入</button>
        <button className="primary" disabled={!!busy || !pendingTargets.length} onClick={() => syncAllTargets(pendingTargets)}>
          {busy === "sync-all" ? <LoaderCircle className="spin" /> : <Check />}
          {pendingTargets.length ? `一键同步 ${pendingTargets.length} 个` : (syncedCount ? "已全部同步" : "一键同步")}
        </button>
      </div>
    </div>
    <div className="sync-grid">
      {items.map(item => {
        const meta = targetMeta[item.target];
        const badge = syncBadges[item.action] ?? syncBadges.empty;
        return <button key={item.target} type="button" className={"sync-tile " + badge.tone}
          onClick={() => showDialog({ kind: "sync", undo: false, target: item.target, global: syncGlobal })}>
          <div className="sync-tile-top">
            <strong>{meta.name}</strong>
            <span className={"sync-pill " + badge.tone}>{badge.label}</span>
          </div>
          <span className="mono sync-file">{meta.file}</span>
        </button>;
      })}
    </div>
    {connections.length > 0 && <div className="mcp-strip">
      <span>已授权本机 MCP：{connections.map(c => c.agent).join(" · ")}</span>
      <button type="button" className="text-btn" onClick={() => showDialog({ kind: "mcp" })}>管理连接</button>
    </div>}
  </article>;
}

function MemoryRow({ fact }: { fact: Fact }) {
  const { manageMemory, busy } = useKada();
  const [edit, setEdit] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const long = fact.text.length > 180 || fact.text.split("\n").length > 3;
  return <article className="memory-row">
    {edit === null ? <>
      <p className={long && !expanded ? "clamped" : undefined}>{fact.text}</p>
      {long && <button type="button" className="text-btn expand-btn" onClick={() => setExpanded(v => !v)}>{expanded ? "收起" : "展开全文"}</button>}
    </> : <textarea aria-label="编辑记忆" rows={3} maxLength={640} value={edit} autoFocus onChange={e => setEdit(e.target.value)} />}
    <div className="row-footer">
      <div className="source"><FileText /><span>{[fact.provider, ...fact.evidence.map(e => e.path)].filter(Boolean).join(" · ")}</span></div>
      <div className="actions">
        {edit === null ? <>
          {fact.certainty === "inferred" && <button className="accent" disabled={!!busy || fact.text.length > 640}
            onClick={() => manageMemory({ action: "edit", id: fact.id, text: fact.text })}><Check />确认</button>}
          <button onClick={() => setEdit(fact.text)}><Pencil />编辑</button>
          <button className="danger" disabled={!!busy} onClick={() => manageMemory({ action: "forget", id: fact.id })}><Eraser />忘记</button>
        </> : <>
          <button onClick={() => setEdit(null)}>取消</button>
          <button className="accent" disabled={!!busy || !edit.trim() || edit.length > 640}
            onClick={() => manageMemory({ action: "edit", id: fact.id, text: edit.trim() })}><Check />保存并确认</button>
        </>}
      </div>
    </div>
  </article>;
}

const categories: Record<string, string> = {
  project: "当前项目", preferences: "沟通偏好", work: "工作习惯", projects: "长期项目",
  life: "生活偏好", environment: "本机环境", notes: "其他记忆",
};

export function ProfileStage() {
  const { memoryOn, memory, environment, manageMemory, showDialog, run, setNotice, busy, startUnderstand, portrait } = useKada();
  const [filter, setFilter] = useState<"all" | "confirmed" | "inferred">("all");
  const visibleFacts = (memory?.facts ?? []).filter(fact => fact.category !== "environment");
  const filteredFacts = visibleFacts.filter(f =>
    filter === "all" ? true : filter === "confirmed" ? f.certainty === "stated" : f.certainty === "inferred");
  const groups: Record<string, Fact[]> = {};
  for (const fact of filteredFacts) {
    const name = fact.scope === "project" ? "project" : fact.category;
    (groups[name] ??= []).push(fact);
  }
  const pending = memory?.pending ?? [];
  const detectedNames = environment?.agentList?.map(a => a.name).filter(Boolean) ?? [];
  const subtitle = memoryOn
    ? (detectedNames.length ? `已发现 ${detectedNames.slice(0, 4).join(" · ")}${detectedNames.length > 4 ? ` 等 ${detectedNames.length} 个工具` : ""}` : `已发现 ${environment?.agents ?? 0} 个本机工具`) + ` · ${visibleFacts.length} 条记忆`
    : "把散落在本机各 Agent 里的规则与偏好整理成统一画像，一键同步给新工具。";

  return <div className="stage-inner profile-content">
    <div className="stage-heading">
      <div><h1>记忆中枢</h1>
        <p>{subtitle}</p>
      </div>
      {memoryOn && <div className="actions">
        <button className="icon" title="重新扫描本机" aria-label="重新扫描本机" disabled={!!busy}
          onClick={() => run("scan", async () => { await request("environment/refresh", {}); setNotice("本机来源已刷新"); })}>
          <RefreshCw className={busy === "scan" ? "spin" : ""} />
        </button>
        <button className="secondary" disabled={!!busy} onClick={() => showDialog({ kind: "dream" })}><Moon />冲突体检</button>
        <button className="primary" disabled={!!busy || portrait.state === "running" || !visibleFacts.length} onClick={startUnderstand}>
          <Sparkles />AI 提炼画像
        </button>
      </div>}
    </div>
    {!memoryOn ? <Consent /> : <>
      <PortraitHero factCount={visibleFacts.length} />
      <SyncMatrix />

      {pending.length > 0 && <section className="group"><h2>待确认提议<span>{pending.length}</span></h2>
        {pending.map(item => <article className="memory-row" key={item.id} id={"proposal-" + item.id}>
          <small>{item.agent} · {item.forget ? "建议忘记" : item.handoff ? "项目交接" : "新增记忆"}</small>
          <p>{item.text}</p>
          <div className="actions">
            <button disabled={!!busy} onClick={() => manageMemory({ action: "reject", id: item.id })}><X />忽略</button>
            <button className="accent" disabled={!!busy} onClick={() => manageMemory({ action: "approve", id: item.id })}><Check />{item.forget ? "确认忘记" : "确认"}</button>
          </div>
        </article>)}
      </section>}

      <details className="sources">
        <summary>来源设置　{environment?.agents ?? 0} 个 Agent，{environment?.skills ?? 0} 个技能 <ChevronDown /></summary>
        <Consent />
      </details>

      {[...new Set([...(environment?.notices ?? []), ...(memory?.notices ?? [])])]
        .filter(note => !/^(?:Skipped oversized\/non-standard Skill manifest:|Discovery scan limit reached\b|\d+ native Pi Skill diagnostics\b)/i.test(note))
        .map(note => <p className="note" key={note}>{note}</p>)}

      {visibleFacts.length > 0 ? <div className="facts-wrap">
        <div className="facts-bar">
          <h2>来源记忆明细<span>{filteredFacts.length}</span></h2>
          <div className="seg" role="group" aria-label="筛选记忆状态">
            <button type="button" className={filter === "all" ? "active" : ""} onClick={() => setFilter("all")}>全部</button>
            <button type="button" className={filter === "confirmed" ? "active" : ""} onClick={() => setFilter("confirmed")}>已确认</button>
            <button type="button" className={filter === "inferred" ? "active" : ""} onClick={() => setFilter("inferred")}>待核实</button>
          </div>
        </div>
        {Object.entries(groups).map(([name, facts]) => <section key={name} className="group">
          <h2>{categories[name] || name}<span>{facts.length}</span></h2>
          {facts.map(fact => <MemoryRow key={fact.id} fact={fact} />)}
        </section>)}
      </div> : !pending.length && <div className="empty">
        <HardDrive /><h2>{memory ? "还没有扫描到个人记忆" : "正在读取记忆…"}</h2>
        {memory && <p>可在「来源设置」确认勾选范围，或在已有 Agent 规则更新后点击右上角重新扫描。</p>}
      </div>}
    </>}
  </div>;
}
