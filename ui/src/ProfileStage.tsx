import { useState } from "react";
import { Check, ChevronDown, Eraser, FileText, HardDrive, Moon, Pencil, RefreshCw, X } from "lucide-react";
import { request, type Fact } from "./api";
import { useKada } from "./useKada";

function Consent() {
  const { run, portrait, setPortrait, busy, memoryOn } = useKada();
  const [selection, setSelection] = useState(portrait.selection);
  const disabled = portrait.decision === "disabled";
  function allow() {
    void run("consent", async () => {
      setPortrait(await request("portrait", { action: "allow", selection }));
    });
  }
  return <article className="card consent">
    <div className="card-title"><HardDrive /><h2>{memoryOn ? "本机记忆来源" : "从本机开始了解你"}</h2></div>
    <p>无需填写问卷。Kada 可以从已有文件中整理你的偏好和项目规则。整理在本机完成，相关记忆可用于后续模型对话。</p>
    <label className="choice">
      <input type="checkbox" checked={selection.guidance} disabled={disabled}
        onChange={e => setSelection({ ...selection, guidance: e.target.checked })} />
      <span>指导与规则<small>读取本机 Agent 的项目指南与协作约定</small></span>
    </label>
    <label className="choice">
      <input type="checkbox" checked={selection.memory} disabled={disabled}
        onChange={e => setSelection({ ...selection, memory: e.target.checked })} />
      <span>已有 Agent 记忆<small>整理已保存的工作习惯和长期偏好</small></span>
    </label>
    {disabled && <p className="muted">本机服务已禁用环境发现。请先在服务配置中启用 discovery。</p>}
    <div className="actions">
      <button className="primary" disabled={!!busy || disabled || !(selection.guidance || selection.memory)} onClick={allow}>
        {busy === "consent" ? "正在整理…" : memoryOn ? "更新来源" : "启用本机记忆"}
      </button>
    </div>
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
  const { memoryOn, memory, environment, manageMemory, showDialog, run, busy } = useKada();
  const visibleFacts = (memory?.facts ?? []).filter(fact => fact.category !== "environment");
  const groups: Record<string, Fact[]> = {};
  for (const fact of visibleFacts) {
    const name = fact.scope === "project" ? "project" : fact.category;
    (groups[name] ??= []).push(fact);
  }
  const pending = memory?.pending ?? [];
  return <div className="stage-inner profile-content">
    <div className="stage-heading">
      <div><h1>我的画像</h1>
        <p>{memoryOn ? (visibleFacts.length + " 条记忆，来自本机和当前项目") : "由你选择记忆来源，随时查看、修正或忘记。"}</p>
      </div>
      {memoryOn && <div className="actions">
        <button className="icon" title="重新扫描本机" aria-label="重新扫描本机" disabled={!!busy}
          onClick={() => run("scan", async () => { await request("environment/refresh", {}); })}>
          <RefreshCw className={busy === "scan" ? "spin" : ""} />
        </button>
        <button className="secondary" onClick={() => showDialog({ kind: "dream" })}><Moon />立即整理</button>
      </div>}
    </div>
    {!memoryOn ? <Consent /> : <>
      <details className="sources">
        <summary>记忆来源　{environment?.agents ?? 0} 个 Agent，{environment?.skills ?? 0} 个技能 <ChevronDown /></summary>
        <Consent />
      </details>
      {[...new Set([...(environment?.notices ?? []), ...(memory?.notices ?? [])])]
        .filter(note => !/^(?:Skipped oversized\/non-standard Skill manifest:|Discovery scan limit reached\b|\d+ native Pi Skill diagnostics\b)/i.test(note))
        .map(note => <p className="note" key={note}>{note}</p>)}
      {memory?.understanding && <p className="understanding">{memory.understanding.text}</p>}
      {pending.length > 0 && <section className="group"><h2>待确认　{pending.length}</h2>
        {pending.map(item => <article className="memory-row" key={item.id} id={"proposal-" + item.id}>
          <small>{item.agent} · {item.forget ? "建议忘记" : item.handoff ? "项目交接" : "新增记忆"}</small>
          <p>{item.text}</p>
          <div className="actions">
            <button disabled={!!busy} onClick={() => manageMemory({ action: "reject", id: item.id })}><X />忽略</button>
            <button className="accent" disabled={!!busy} onClick={() => manageMemory({ action: "approve", id: item.id })}><Check />{item.forget ? "确认忘记" : "确认"}</button>
          </div>
        </article>)}
      </section>}
      {Object.entries(groups).map(([name, facts]) => <section key={name} className="group">
        <h2>{categories[name] || name}<span>{facts.length}</span></h2>
        {facts.map(fact => <MemoryRow key={fact.id} fact={fact} />)}
      </section>)}
      {!visibleFacts.length && !pending.length && <div className="empty">
        <HardDrive /><h2>{memory ? "还没有个人记忆" : "正在读取记忆…"}</h2>
        {memory && <p>对话中随时可以让我记住你的习惯，或在已有 Agent 规则更新后重新扫描。</p>}
      </div>}
    </>}
  </div>;
}
