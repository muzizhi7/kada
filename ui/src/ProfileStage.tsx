import { SyncConsent } from "./SyncConsent";
import { projectLabel } from "./project-data";
import { ProjectTree } from "./ProjectTree";
import { useEffect, useMemo, useState } from "react";
import {
  ArrowUpRight, BookOpen, Check, ChevronDown, Copy, Cpu, Eraser, FileText, FlaskConical,
  FolderGit2, FolderPlus, HardDrive, History, Layers, LoaderCircle, Palette, Pencil,
  Plus, RefreshCw, RotateCcw, Undo2, Search, ShieldCheck, SlidersHorizontal, Sparkles, Trash2, Wand2, Workflow, X,
} from "lucide-react";
import { errorText, request, time, type AtomKind, type Fact, type HybridRecallResult, type PlaybookItem, type SyncTargetItem, type UnifiedToolsStatus, type WikiPageMeta } from "./api";
import { BrandIcon } from "./BrandIcon";
import { agentUse } from "./agent-guide";
import { AgentGuide, isolated, trial } from "./AgentGuide";
import { useKada, useResource } from "./useKada";

const targetMeta: Record<SyncTargetItem["target"], { name: string; file: string }> = {
  codex: { name: "Codex", file: "AGENTS.md" },
  claude: { name: "Claude Code", file: "CLAUDE.md" },
  pi: { name: "Pi", file: ".pi/agent/AGENTS.md" },
  qwen: { name: "Qwen Code", file: "QWEN.md" },
  qoder: { name: "Qoder", file: "AGENTS.md" },
  antigravity: { name: "Antigravity", file: "AGENTS.md" },
  cursor: { name: "Cursor", file: "kada-profile.mdc" },
  gemini: { name: "Gemini CLI", file: "GEMINI.md" },
  copilot: { name: "Copilot", file: "copilot-instructions.md" },
  opencode: { name: "OpenCode", file: "AGENTS.md" },
};

const syncBadges: Record<SyncTargetItem["action"], { label: string; tone: string }> = {
  unchanged: { label: "已同步", tone: "synced" },
  update: { label: "待更新", tone: "pending" },
  create: { label: "未写入", tone: "ready" },
  append: { label: "未写入", tone: "ready" },
  empty: { label: "暂无内容", tone: "muted" },
};

const providerNames: Record<string, string> = {
  claude: "Claude Code", codex: "Codex", pi: "Pi", qwen: "Qwen Code", qwenwork: "QwenWork", qoder: "Qoder",
  antigravity: "Antigravity", gemini: "Gemini CLI", cursor: "Cursor", opencode: "OpenCode",
  workbuddy: "WorkBuddy", codebuddy: "CodeBuddy", openclaw: "OpenClaw",
  copilot: "Copilot", user: "个人档案", shared: "通用", custom: "自定义导入",
};

const ATOM_KIND_META: Record<AtomKind, { label: string; short: string; tone: string }> = {
  decision: { label: "关键决策", short: "决策", tone: "kind-decision" },
  pitfall: { label: "踩坑避雷", short: "踩坑", tone: "kind-pitfall" },
  architecture: { label: "架构环境", short: "架构", tone: "kind-arch" },
  runbook: { label: "运行命令", short: "命令", tone: "kind-runbook" },
  preference: { label: "项目偏好", short: "偏好", tone: "kind-pref" },
};

const DIMENSION_ORDER = ["背景", "审美", "协作", "工程", "其他"] as const;
const DIMENSION_META: Record<string, { title: string; tone: string; icon: typeof Cpu }> = {
  背景: { title: "技术背景", tone: "dim-id", icon: Cpu },
  审美: { title: "产品与审美", tone: "dim-mind", icon: Palette },
  协作: { title: "协作节奏", tone: "dim-red", icon: Workflow },
  工程: { title: "工程底线", tone: "dim-eng", icon: ShieldCheck },
  其他: { title: "其他偏好", tone: "dim-default", icon: Layers },
};

function shortDirtyFile(raw: string): string {
  const m = /^([A-Z?]{1,2})\s+(.+?)(\s+\(\+\d+\/-\d+\))?$/.exec(raw.trim());
  if (!m) return raw;
  const [, code, pathPart, statPart = ""] = m;
  const parts = pathPart!.split(/[\\/]/).filter(Boolean);
  if (parts.length <= 2) return `${code} ${pathPart}${statPart}`;
  return `${code} …/${parts.slice(-2).join("/")}${statPart}`;
}

function splitRuleDimension(text: string): { dim: string; body: string } {
  const m = /^【([^】]{2,14})】\s*(.*)$/s.exec(text.trim());
  if (!m) return { dim: "其他", body: text };
  const raw = m[1]!;
  const label = raw.includes("身份") || raw.includes("领域") || raw.includes("背景") || raw.includes("技术") ? "背景"
    : raw.includes("审美") || raw.includes("思维") || raw.includes("产品") ? "审美"
    : raw.includes("协作") || raw.includes("红线") ? "协作"
    : raw.includes("工程") || raw.includes("验证") || raw.includes("编码") ? "工程"
    : "其他";
  return { dim: label, body: m[2] || text };
}

function Toggle({ checked, disabled, onChange, label }: {
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
  label: string;
}) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label}
    disabled={disabled} className={"switch" + (checked ? " on" : "")}
    onClick={() => onChange(!checked)}>
    <span className="switch-thumb" />
  </button>;
}

export function Consent({ onBack }: { onBack?: () => void }) {
  const { run, portrait, setPortrait, setNotice, busy, memoryOn, liveFeed, digest, tools, showDialog, revision, reload, navigate, tab } = useKada();
  const [selection, setSelection] = useState(portrait.selection);
  const [inspect, setInspect] = useState(false);
  const connectionCheck = useResource(!memoryOn && inspect ? "existing-tools" : "", revision, () => request<UnifiedToolsStatus>("environment/tools"));
  const connections = connectionCheck?.value;
  const disabled = portrait.decision === "disabled" || !!busy;
  const setup = !!onBack || tab === "connect";
  useEffect(() => { setSelection(portrait.selection); }, [portrait.selection]);
  function save(action: "allow" | "skip") {
    void run("consent", async () => {
      const saved = await request<typeof portrait>("portrait", { action, selection, model: portrait.model, baseUrl: portrait.baseUrl });
      if (setup && action === "allow" && saved.decision === "allowed" && saved.selection.sessions) {
        try {
          await request("environment/live-feed", { action: "scan" });
        } finally {
          setPortrait(saved);
          navigate("home");
          document.getElementById("stage")?.scrollTo(0, 0);
        }
      } else if (action === "skip") {
        setPortrait(saved);
        setNotice("已停止扫描。原来的资料仍保存在这台电脑上。");
      } else if (setup) {
        setPortrait(saved);
        if (onBack) navigate("me");
        setNotice("已保存。可在设置中允许读取本机会话，查找项目进度。");
      } else {
        setPortrait(saved);
        setNotice("已保存资料权限");
      }
    });
  }
  return <article id="data-access" className={"card consent" + (setup ? " first-consent" : "")}>
    <div className="card-title"><HardDrive /><h2>{setup ? "允许 Kada 读取哪些资料？" : "资料与权限"}</h2></div>
    <p>{setup ? "勾选「本机会话与项目进度」后，Kada 会在本机查找项目，整理后显示结果。可随时在设置中撤销。"
      : "只读取勾选的资料。整理本机进度和连接 Agent 都无需给 Kada 配置模型。"}</p>
    <label className="choice">
      <input type="checkbox" checked={selection.sessions} disabled={disabled}
        onChange={e => setSelection({ ...selection, sessions: e.target.checked, history: e.target.checked && selection.history, historyRange: e.target.checked ? selection.historyRange : undefined, modelSessions: e.target.checked && selection.modelSessions })} />
      <span>本机会话与项目进度
        <small>在后台检查 Codex、Claude Code、Antigravity、Pi、Qoder 和 QwenWork 的{selection.history ? "所选日期内的历史对话" : "近期对话"}、仓库文档与 Git 状态。历史对话变动后自动更新，每 30 秒定期检查。已连接的 Agent 可以获取相关内容，并可能发给各自的模型。</small>
      </span>
    </label>
    {portrait.selection.history && selection.sessions && <label className="choice">
      <input type="checkbox" checked={!!selection.history} disabled={disabled}
        onChange={e => setSelection({ ...selection, history: e.target.checked, historyRange: e.target.checked ? portrait.selection.historyRange : undefined })} />
      <span>按首页选择的时间整理历史<small>可在首页调整日期。取消后切换为近期对话，近期对话可能超出原先选择的范围。</small></span>
    </label>}
    <label className="choice">
      <input type="checkbox" checked={selection.guidance} disabled={disabled}
        onChange={e => setSelection({ ...selection, guidance: e.target.checked })} />
      <span>Agent 规则文件<small>Codex、Claude Code、Antigravity、Cursor 等 Agent 的规则说明</small></span>
    </label>
    <label className="choice">
      <input type="checkbox" checked={selection.memory} disabled={disabled}
        onChange={e => setSelection({ ...selection, memory: e.target.checked })} />
      <span>项目与历史笔记<small>从记忆文件和已导入的笔记提取工作偏好与项目背景</small></span>
    </label>
    <label className="choice">
      <input type="checkbox" checked={selection.modelSessions} disabled={disabled || !selection.sessions || !portrait.model}
        onChange={e => setSelection({ ...selection, modelSessions: e.target.checked })} />
      <span>允许把对话片段发给当前模型
        <small>{portrait.model ? <>手动整理偏好、定时整理或对比测试时，可把对话片段、项目资料或摘要发送给 {portrait.model}{portrait.baseUrl ? " (" + portrait.baseUrl + ")" : ""}，可能产生费用。</> : "需先配置模型。不开启也可以在本机交接。"}
          {digest?.includeSessions === false && "「定时整理」中的「同步近期对话进展」已关闭，整理时将跳过会话。"}
        </small>
      </span>
    </label>
    {liveFeed?.watching && <p role="status">本机会话监听已开启 · {liveFeed.updatedAt ? "上次扫描 " + time(liveFeed.updatedAt) : "正等待首次扫描"}</p>}
    <details>
      <summary>资料保存在哪里，如何停用？</summary>
      <small>扫描结果保存在本机数据目录（通常为 ~/.kada 或 .harness）。调用模型整理时，所选规则、笔记、已保存的偏好、工具与技能清单也可能发送给模型。模型密钥保存在本机 desktop-model.json 中。</small>
      <small>取消勾选后保存可停止读取相应来源。停用后会保留已有记录、快照和已同步的文件，不会删除原始对话。如需移除 Agent 中的托管设置，可先断开连接，或停用后点「检查已有连接」。终端可用 kada disconnect 预览，再用 kada disconnect --yes 断开全部 Agent，kada stop --yes 停止服务。</small>
    </details>
    {portrait.decision === "disabled" && <p className="muted">本地服务已关闭环境扫描，请先在配置中开启 discovery。</p>}
    {memoryOn && !!tools?.connectedCount && <small>已为 {tools.connectedCount} 个 Agent 配置连接。停用扫描会保留这些配置。</small>}
    <div className="actions">
      {memoryOn && !setup && <button type="button" className="danger" disabled={!!busy} onClick={() => save("skip")}>停用并撤销扫描授权</button>}
      {setup && !memoryOn && <button type="button" className="back-chat" disabled={!!busy} onClick={onBack ?? (() => navigate("home"))}>返回首页</button>}
      {!memoryOn && <button type="button" className="secondary" disabled={!!busy} onClick={() => inspect ? reload() : setInspect(true)}>检查已有连接</button>}
      <button type="button" className="primary" disabled={disabled || !(selection.guidance || selection.memory || selection.sessions)} onClick={() => save("allow")}>
        {busy === "consent" ? (setup && selection.sessions ? "正在整理本机项目…" : "保存中…") : setup ? (selection.sessions ? "允许读取并整理" : "保存并查看记忆") : "保存权限"}
      </button>
    </div>
    {connectionCheck?.error && <p role="alert">{connectionCheck.error}</p>}
    {!memoryOn && connections && <div className="settings-list">
      {!connections.items.some(item => item.connected || item.warnings?.length) && <small>未检测到由 Kada 管理的 Agent 连接。</small>}
      {connections.items.filter(item => item.connected || item.warnings?.length).map(item => <div className="settings-row" key={item.target}>
        <span>{item.name}<small>{item.activeChannels.join(" · ")}</small>
          {item.warnings?.map(w => <small role="alert" key={w}>{w}</small>)}
        </span>
        <button type="button" className="secondary" disabled={!!busy}
          onClick={() => showDialog({ kind: "tools", items: [item], connect: false })}>检查并断开</button>
      </div>)}
    </div>}
  </article>;
}

function MemoryRow({ fact, isCard = false }: { fact: Fact; isCard?: boolean }) {
  const { manageMemory, busy } = useKada();
  const [edit, setEdit] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(isCard);
  const long = !isCard && (fact.text.length > 180 || fact.text.split("\n").length > 3);
  const canPromote = !isCard && (fact.scope === "project" || fact.domain !== "general");
  const srcName = fact.evidence[0]?.path.split(/[\\/]/).at(-1) || "";
  const prov = (fact.provider && providerNames[fact.provider]) || fact.provider || "";

  return <article className={"memory-row" + (isCard ? " organized-card" : "")}>
    {edit === null ? <>
      <p className={long && !expanded ? "clamped" : undefined}>{fact.text}</p>
      {long && <button type="button" className="text-btn expand-btn" onClick={() => setExpanded(v => !v)}>{expanded ? "收起" : "展开"}</button>}
    </> : <textarea aria-label="编辑笔记" rows={isCard ? 4 : 3} maxLength={640} value={edit} autoFocus onChange={e => setEdit(e.target.value)} />}
    <div className="row-footer">
      <div className="source">
        <FileText />
        <span>{isCard ? "已整理笔记" : [prov, srcName].filter(Boolean).join(" · ")}</span>
      </div>
      <div className="actions">
        {edit === null ? <>
          {canPromote && <button className="accent" disabled={!!busy || fact.text.length > 640}
            title="加入我的偏好"
            onClick={() => manageMemory({ action: "promote", id: fact.id, domain: "general" })}>
            <ArrowUpRight />加入我的偏好
          </button>}
          <button onClick={() => setEdit(fact.text)}><Pencil />编辑</button>
          <button className="danger" disabled={!!busy} onClick={() => manageMemory({ action: "forget", id: fact.id })}><Eraser />移除</button>
        </> : <>
          <button onClick={() => setEdit(null)}>取消</button>
          <button className="accent" disabled={!!busy || !edit.trim() || edit.length > 640}
            onClick={() => manageMemory({ action: "edit", id: fact.id, text: edit.trim() }).then(ok => { if (ok) setEdit(null); })}><Check />保存</button>
        </>}
      </div>
    </div>
  </article>;
}

function PersonaView({ globalFacts }: { globalFacts: Fact[] }) {
  const { digest, portrait, busy, manageMemory, rebuildProfile, refineRule, removeCalibration } = useKada();
  const [newRule, setNewRule] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState("");
  const [refiningId, setRefiningId] = useState<string | null>(null);
  const [refineNote, setRefineNote] = useState("");

  const persona = digest?.persona;
  const calibrationNotes = digest?.calibrationNotes ?? [];
  const rebuilding = busy === "digest-rebuild";

  const grouped = useMemo(() => {
    const buckets = new Map<string, Array<{ fact: Fact; body: string }>>();
    for (const fact of globalFacts) {
      const { dim, body } = splitRuleDimension(fact.text);
      const list = buckets.get(dim) ?? [];
      list.push({ fact, body });
      buckets.set(dim, list);
    }
    return DIMENSION_ORDER
      .filter(dim => (buckets.get(dim)?.length ?? 0) > 0)
      .map(dim => {
        const meta = DIMENSION_META[dim] ?? DIMENSION_META.其他!;
        return { dim, title: meta.title, tone: meta.tone, icon: meta.icon, items: buckets.get(dim)! };
      });
  }, [globalFacts]);

  function submitRefine(id: string, feedback: string, remember = true) {
    const clean = feedback.trim();
    if (!clean) return;
    void refineRule(id, clean, remember)?.then(ok => {
      if (!ok) return;
      setRefiningId(null);
      setRefineNote("");
    });
  }

  function addGlobalRule() {
    const text = newRule.trim();
    if (!text) return;
    void manageMemory({ action: "add", text, scope: "global", domain: "general" }).then(ok => { if (ok) setNewRule(""); });
  }

  function saveInlineEdit(fact: Fact) {
    const text = editingText.trim();
    if (!text) return;
    void manageMemory({ action: "edit", id: fact.id, text, domain: fact.domain ?? "general" }).then(ok => { if (ok) setEditingId(null); });
  }

  return <div className="editorial">
    <header className="persona-hero">
      <div className="persona-hero-top">
        <div className="persona-hero-main">
          <h1>我的偏好</h1>
          <p className="persona-bio">告诉 Agent 怎样和你合作。你可以随时修改，也可以复制给新的对话。</p>
          {persona?.headline && <strong>{persona.headline}</strong>}
          {persona?.bio && <p className="persona-bio">{persona.bio}</p>}
          {digest?.lastRunAt && <span className="persona-eyebrow">上次整理于 {time(digest.lastRunAt)}</span>}
        </div>
        <div className="persona-hero-actions">
          <button type="button" className="secondary" disabled={!!busy || digest?.running}
            onClick={() => void rebuildProfile()}>
            {rebuilding ? <LoaderCircle className="spin" /> : <Sparkles />}
            {rebuilding ? "整理中…" : portrait.model ? "用模型整理偏好" : "配置模型后整理"}
          </button>
          {calibrationNotes.length > 0 && <details className="cal-popover">
            <summary className="icon" title={`整理偏好（${calibrationNotes.length}）`} aria-label="整理偏好">
              <SlidersHorizontal />
            </summary>
            <div className="calibration-chips">
              {calibrationNotes.map(note => <span key={note} className="calibration-chip">
                <span>{note}</span>
                <button type="button" aria-label="移除" disabled={!!busy} onClick={() => void removeCalibration(note)}><X /></button>
              </span>)}
            </div>
          </details>}
        </div>
      </div>
    </header>

    <section className="editorial-section">
      <form className="editorial-add" onSubmit={e => { e.preventDefault(); addGlobalRule(); }}>
        <Plus />
        <input value={newRule} onChange={e => setNewRule(e.target.value)} maxLength={640}
          aria-label="添加偏好" placeholder="添加偏好，例如「默认用中文，先说结论」" />
        {newRule.trim() && <button type="submit" className="accent" disabled={!!busy}>保存</button>}
      </form>
      {grouped.length > 0 ? <div className="pref-matrix">
        {grouped.map(section => {
          const Icon = section.icon;
          return <div key={section.dim} className="pref-col">
            <div className="pref-col-head">
              <span className={"pref-icon " + section.tone}><Icon /></span>
              <h3 className="pref-col-title">{section.title}</h3>
            </div>
            <ul className="pref-list">
            {section.items.map(({ fact, body }) => {
              const isRefiningThis = busy === "digest-refine-" + fact.id;
              return <li key={fact.id} className="pref-item">
                {editingId === fact.id ? <form className="inline-rule-edit" onSubmit={e => { e.preventDefault(); saveInlineEdit(fact); }}>
                  <input aria-label="编辑偏好" value={editingText} onChange={e => setEditingText(e.target.value)} maxLength={640} autoFocus />
                  <button type="submit" aria-label="保存偏好" className="accent" disabled={!!busy || !editingText.trim()}><Check /></button>
                  <button type="button" aria-label="取消编辑" onClick={() => setEditingId(null)}><X /></button>
                </form> : <>
                  <div className="pref-item-row">
                    <p>{body}</p>
                    <div className="core-rule-ops">
                      <button type="button" className="icon" title="润色或调整" aria-label="润色或调整" disabled={!!busy}
                        onClick={() => { setRefiningId(refiningId === fact.id ? null : fact.id); setRefineNote(""); }}>
                        {isRefiningThis ? <LoaderCircle className="spin" /> : <Wand2 />}
                      </button>
                      <button type="button" className="icon" title="编辑" aria-label="编辑" disabled={!!busy}
                        onClick={() => { setRefiningId(null); setEditingId(fact.id); setEditingText(fact.text); }}><Pencil /></button>
                      <button type="button" className="icon danger" title="移除" aria-label="移除" disabled={!!busy}
                        onClick={() => manageMemory({ action: "forget", id: fact.id })}><X /></button>
                    </div>
                  </div>
                  {refiningId === fact.id && <form className="inline-refine" onSubmit={e => { e.preventDefault(); submitRefine(fact.id, refineNote, true); }}>
                    <button type="button" className="refine-chip" disabled={!!busy} onClick={() => submitRefine(fact.id, "精简压缩", false)}>再简短点</button>
                    <button type="button" className="refine-chip" disabled={!!busy} onClick={() => submitRefine(fact.id, "去掉具体项目案例，抽象为跨项目通用原则", true)}>更通用些</button>
                    <input aria-label="调整意见" value={refineNote} onChange={e => setRefineNote(e.target.value)} maxLength={160} autoFocus
                      placeholder="写下调整意见，回车改写…" />
                    <button type="submit" aria-label="改写偏好" className="accent" disabled={!!busy || !refineNote.trim()}>
                      {isRefiningThis ? <LoaderCircle className="spin" /> : <Check />}
                    </button>
                  </form>}
                </>}
              </li>;
            })}
            </ul>
          </div>;
        })}
      </div> : <div className="editorial-empty">
        <p>还没有偏好。可以先写一条，或用模型整理已授权的资料。</p>
      </div>}
    </section>

    {digest?.toolkit && (digest.toolkit.skills.length > 0 || digest.toolkit.references.length > 0) && <section className="editorial-section">
      <div className="editorial-section-head">
        <h2>常用 Skills 与参考标杆</h2>
        <span>{digest.toolkit.skills.length} 组技能 · {digest.toolkit.references.length} 项参考</span>
      </div>
      <div className="toolkit-grid">
        {digest.toolkit.skills.length > 0 && <div className="toolkit-card">
          <strong className="toolkit-sub">常用 Skills</strong>
          <ul className="toolkit-list">
            {digest.toolkit.skills.map((g, i) => <li key={i}>
              <div className="toolkit-row-head">
                <span className="toolkit-tag">{g.scenario}</span>
                <div className="toolkit-pills">
                  {g.skills.map(s => <code key={s} className="skill-pill">{s}</code>)}
                </div>
              </div>
              <p>{g.note}</p>
            </li>)}
          </ul>
        </div>}
        {(digest.toolkit.references.length > 0 || digest.toolkit.environment.length > 0) && <div className="toolkit-card">
          <strong className="toolkit-sub">对标参考与环境</strong>
          <ul className="toolkit-list">
            {digest.toolkit.references.map((r, i) => <li key={"ref-" + i}>
              <div className="toolkit-row-head">
                <span className="toolkit-tag ref">{r.kind}</span>
                <strong>{r.target}</strong>
              </div>
              <p>{r.note}</p>
            </li>)}
            {digest.toolkit.environment.length > 0 && <li className="toolkit-env">
              <span className="toolkit-tag">开发环境</span>
              <p>{digest.toolkit.environment.join(" · ")}</p>
            </li>}
          </ul>
        </div>}
      </div>
    </section>}
  </div>;
}

/** View 2: Living Domain Playbooks (Frontend/UI, Tech Stack, AI Workflow, Engineering) */
function PlaybookCard({ item }: { item: PlaybookItem }) {
  const { addPlaybookBullet, removePlaybookBullet, busy } = useKada();
  const [draft, setDraft] = useState("");
  const [kind, setKind] = useState<"practices" | "avoid">("practices");

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const text = draft.trim();
    if (!text) return;
    void addPlaybookBullet(item.topic, kind, text)?.then(ok => { if (ok) setDraft(""); });
  }

  return <article className="playbook-sheet">
    <div className="playbook-head">
      <div className="playbook-title-wrap">
        <h3>{item.title}</h3>
        {item.sources.length > 0 && <span className="playbook-src">{item.sources.join(" · ")}</span>}
      </div>
    </div>
    <p className="playbook-summary">{item.summary}</p>

    {item.practices.length > 0 && <div className="playbook-block">
      <span className="playbook-label">平时做法</span>
      <ul className="playbook-list">
        {item.practices.map((line, i) => <li key={i}>
          <i className="pb-dot ok" />
          <span>{line}</span>
          <button type="button" className="icon danger pb-rm" aria-label="移除" disabled={!!busy}
            onClick={() => void removePlaybookBullet(item.topic, "practices", i)}><X /></button>
        </li>)}
      </ul>
    </div>}

    {item.avoid.length > 0 && <div className="playbook-block">
      <span className="playbook-label avoid">明确避免</span>
      <ul className="playbook-list">
        {item.avoid.map((line, i) => <li key={i}>
          <i className="pb-dot no" />
          <span>{line}</span>
          <button type="button" className="icon danger pb-rm" aria-label="移除" disabled={!!busy}
            onClick={() => void removePlaybookBullet(item.topic, "avoid", i)}><X /></button>
        </li>)}
      </ul>
    </div>}

    <form className="playbook-add" onSubmit={submit}>
      <button type="button" className={"pb-kind" + (kind === "avoid" ? " avoid" : "")}
        title="点击切换：平时做法 / 明确避免"
        onClick={() => setKind(k => k === "practices" ? "avoid" : "practices")}>
        {kind === "practices" ? "做法" : "避免"}
      </button>
      <input value={draft} onChange={e => setDraft(e.target.value)} maxLength={160}
        placeholder={kind === "practices" ? "补充一条实战做法，回车保存…" : "补充一条避坑红线，回车保存…"} />
      {draft.trim() && <button type="submit" className="accent" disabled={!!busy}>添加</button>}
    </form>
  </article>;
}

function PlaybooksView() {
  const { playbooks, digest, busy, rebuildProfile, portrait } = useKada();
  const rebuilding = busy === "digest-rebuild";

  return <div className="editorial">
    <div className="editorial-header-row">
      <div>
        <h1>做事习惯</h1>
        <p className="muted">按任务类型整理常用做法和需要避免的操作，供已连接的 Agent 参考。</p>
      </div>
      <div className="actions">
        <button type="button" className="secondary" disabled={!!busy || digest?.running}
          onClick={() => void rebuildProfile()}>
          {rebuilding ? <LoaderCircle className="spin" /> : <Sparkles />}
          {rebuilding ? "整理中…" : portrait.model ? "重新整理" : "配置模型后整理"}
        </button>
      </div>
    </div>

    {playbooks.length > 0 ? <div className="playbook-grid">
      {playbooks.map(item => <PlaybookCard key={item.topic} item={item} />)}
    </div> : <div className="empty">
      <BookOpen /><h2>还没有整理出做事习惯</h2>
      <p>Kada 可以用模型从已授权的资料中提取常用做法，例如「提交前先跑测试」。</p>
    </div>}
  </div>;
}

/** View 3: Master-Detail Projects & Structured Memory Wiki */
function ProjectsView() {
  const { digest, openProject, showDialog, selectedProject, setSelectedProject, removeContinuity, wiki, addWikiAtom, removeWikiAtom,
    dossiers, projects, projectsLoading, projectsError, reload, copyProjectDossier, copy, busy, setError } = useKada();
  const [tree, setTree] = useState(true);
  const [adding, setAdding] = useState(false);
  const portfolio = digest?.portfolio ?? [];
  const [search, setSearch] = useState("");
  const [entityFilter, setEntityFilter] = useState("");
  const [kindFilter, setKindFilter] = useState<AtomKind | "all">("all");
  const [wikiResult, setWikiDoc] = useState<{ slug: string; page: WikiPageMeta; markdown: string } | null>(null);
  const [loadingWiki, setLoadingWiki] = useState(false);
  const [newKind, setNewKind] = useState<AtomKind>("decision");
  const [newTitle, setNewTitle] = useState("");
  const [newContent, setNewContent] = useState("");
  const needle = search.trim().toLowerCase();

  const entityHubs = useMemo(
    () => (wiki?.entities ?? []).filter(e => e.projects.length >= 2 || e.mentions >= 2).slice(0, 14),
    [wiki?.entities],
  );

  const unified = useMemo(() => {
    return projects.filter(p => {
      if (entityFilter) {
        const ek = entityFilter.toLowerCase();
        const hitEntity = p.atoms.some(a => a.entities.some(e => e.toLowerCase() === ek))
          || (p.wikiPage?.entities.some(e => e.toLowerCase() === ek) ?? false)
          || (p.repo?.stack.some(s => s.toLowerCase() === ek) ?? false)
          || p.anatomy?.stack.some(s => s.toLowerCase() === ek);
        if (!hitEntity) return false;
      }
      if (!needle) return true;
      return p.label.toLowerCase().includes(needle) || p.path?.toLowerCase().includes(needle) ||
        p.anatomy?.description?.toLowerCase().includes(needle) ||
        p.anatomy?.stack.some(s => s.toLowerCase().includes(needle)) ||
        p.anatomy?.modules.some(m => m.name.toLowerCase().includes(needle)) ||
        (p.repo?.description?.toLowerCase().includes(needle) ?? false) ||
        (p.repo?.stack.some(s => s.toLowerCase().includes(needle)) ?? false) ||
        (p.continuity?.summary.toLowerCase().includes(needle) ?? false) ||
        p.atoms.some(a => a.title.toLowerCase().includes(needle) || a.content.toLowerCase().includes(needle) || a.entities.some(e => e.toLowerCase().includes(needle))) ||
        p.cards.some(f => f.text.toLowerCase().includes(needle)) ||
        p.raws.some(f => f.text.toLowerCase().includes(needle));
    });
  }, [projects, entityFilter, needle]);

  const targeted = selectedProject.startsWith("capsule:");
  const named = unified.filter(p => p.label.toLowerCase() === selectedProject.toLowerCase());
  const exact = unified.find(p => p.id === selectedProject || p.path === selectedProject);
  const active = targeted ? unified.find(p => p.capsule?.id === selectedProject.slice(8))
    : exact ?? named.find(p => !p.path) ?? (named.length > 1 ? undefined : named[0] ?? unified[0]);
  const wikiDoc = wikiResult?.slug === active?.wikiPage?.slug ? wikiResult : null;
  const activeAnatomy = active?.anatomy;
  const activeCapsule = active?.capsule;
  const summary = activeAnatomy?.description || active?.repo?.description;
  const activeDocChunks = active ? (dossiers?.docChunksByProject?.[active.id] ?? []) : [];
  useEffect(() => {
    if (active && !projectsLoading && active.id !== selectedProject) setSelectedProject(active.id);
  }, [active, projectsLoading, selectedProject, setSelectedProject]);
  useEffect(() => {
    setNewKind("decision");
    setNewContent("");
    setNewTitle("");
    setAdding(false);
    setWikiDoc(null);
    setKindFilter("all");
  }, [active?.id]);

  const filteredAtoms = useMemo(() => {
    if (!active) return [];
    const kindOrder: Record<AtomKind, number> = { architecture: 0, decision: 1, pitfall: 2, runbook: 3, preference: 4 };
    return active.atoms
      .filter(a => kindFilter === "all" || a.kind === kindFilter)
      .filter(a => !entityFilter || a.entities.some(e => e.toLowerCase() === entityFilter.toLowerCase()))
      .sort((a, b) => kindOrder[a.kind] - kindOrder[b.kind] || b.reinforcements - a.reinforcements || b.updatedAt - a.updatedAt);
  }, [active, kindFilter, entityFilter]);

  async function toggleWikiMarkdown(project: string, slug?: string) {
    if (wikiDoc) { setWikiDoc(null); return; }
    setLoadingWiki(true);
    setError("");
    try {
      const res = await request<{ page: WikiPageMeta; markdown: string }>("environment/wiki", { action: "page", slug: slug || project });
      setWikiDoc({ slug: res.page.slug, page: res.page, markdown: res.markdown });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoadingWiki(false);
    }
  }

  function submitAtom(e: React.FormEvent) {
    e.preventDefault();
    if (!active) return;
    const t = newTitle.trim();
    const c = newContent.trim();
    if (!t || !c) return;
    void addWikiAtom({ project: active.label, projectPath: active.path, kind: newKind, title: t, content: c })?.then(ok => {
      if (!ok) return;
      setAdding(false);
      setNewTitle("");
      setNewContent("");
    });
  }

  const atomForm = <form className="atom-add" onSubmit={submitAtom}>
          <select aria-label="知识类型" value={newKind} onChange={e => setNewKind(e.target.value as AtomKind)}>
            <option value="decision">决策</option>
            <option value="pitfall">踩坑</option>
            <option value="architecture">架构</option>
            <option value="runbook">命令</option>
          </select>
          <input className="atom-add-title" autoFocus={tree} value={newTitle} onChange={e => setNewTitle(e.target.value)} maxLength={40}
            aria-label="记忆标题" placeholder={newKind === "architecture" ? "例如，如何分层" : "简短标题"} />
          <input className="atom-add-content" value={newContent} onChange={e => setNewContent(e.target.value)} maxLength={240}
            aria-label="记忆内容" placeholder="具体说明、命令或解决办法" />
          <div className="atom-actions">
            {tree && <button type="button" onClick={() => setAdding(false)}>取消</button>}
            <button type="submit" className="primary" disabled={!!busy || !newTitle.trim() || !newContent.trim()}>保存</button>
          </div>
        </form>;

  return <div className="editorial">
    <div className="projects-header">
      <div>
        <h1>项目资料</h1>
        <p className="muted">选择项目，再点开分支查看架构、运行方式和经验。</p>
      </div>
      <div className="kb-search">
        <Search />
        <input value={search} onChange={e => setSearch(e.target.value)} type="search" aria-label="搜索项目资料" placeholder="搜索项目或关键词" />
      </div>
    </div>

    <div className="project-picker">
      {unified.length > 0 && <label>
        <span>{unified.length} 个项目</span>
        <select aria-label="选择项目" value={active?.id ?? ""} onChange={event => {
          const next = unified.find(item => item.id === event.target.value);
          if (next) setSelectedProject(next.id);
        }}>
          {!active && <option disabled value="">请选择项目</option>}
          {unified.map(item => <option key={item.id} value={item.id}>
            {item.label}{unified.some(other => other.id !== item.id && other.label === item.label)
              ? " · " + (item.path ?? "未绑定路径") : ""}
          </option>)}
        </select>
      </label>}
      {active && <div className="project-mode" role="group" aria-label="查看方式">
        <button aria-pressed={tree} onClick={() => setTree(true)}>知识树</button>
        <button aria-pressed={!tree} onClick={() => setTree(false)}>资料明细</button>
      </div>}
      {entityFilter && <button type="button" className="accent" onClick={() => setEntityFilter("")}>
        {entityFilter}<X aria-label="清除筛选" />
      </button>}
      {!!entityHubs.length && <details>
        <summary>按关键词筛选</summary>
        <div className="entity-hub">
          {entityHubs.map(ent => <button key={ent.key} type="button"
            className={"entity-chip" + (entityFilter.toLowerCase() === ent.key ? " active" : "")}
            onClick={() => setEntityFilter(cur => cur.toLowerCase() === ent.key ? "" : ent.name)}>
            <span>{ent.name}</span>
            {ent.projects.length > 1 && <small>{ent.projects.length}</small>}
          </button>)}
        </div>
      </details>}
    </div>

    {projectsError && <p role="alert">部分项目资料读取失败，结果可能不全。<button onClick={reload}>重试</button></p>}
    {projectsLoading ? <p role="status">正在读取项目资料…</p> : active && tree ? <>
      {adding && <div className="tree-add">{atomForm}</div>}
      <ProjectTree key={active.id} project={active} chunks={activeDocChunks} onAdd={kind => {
        setNewKind(kind);
        setAdding(true);
      }} />
    </> : active ? <div className="project-sheet">
      {activeCapsule && <div className="dossier-hot-strip">
        <div className="dossier-hot-head">
          <span className="sync-pill synced">最近进度 · {activeCapsule.lastAgent}</span>
          {activeCapsule.branch && <code className="capsule-branch">{activeCapsule.branch}</code>}
          {activeCapsule.dirtyCount > 0 && <span className="capsule-dirty">{activeCapsule.dirtyCount} 处未提交</span>}
          <small>{time(activeCapsule.updatedAt)}</small>
        </div>
        {activeCapsule.recentRequests.length > 0 && <p><strong>上次请求</strong>　{activeCapsule.recentRequests.at(-1)}</p>}
        {activeCapsule.lastOutcome && <p><strong>最新进展</strong>　{activeCapsule.lastOutcome}</p>}
        <div><button type="button" className="primary" onClick={() => showDialog({ kind: "handoff", id: activeCapsule.id })}>
          预览项目进度<ArrowUpRight />
        </button></div>
        {activeCapsule.dirtyFiles.length > 0 && <div className="capsule-files">
          {activeCapsule.dirtyFiles.slice(0, 5).map(f => <code key={f} className="capsule-file" title={f}>{shortDirtyFile(f)}</code>)}
        </div>}
        {!!activeCapsule.editedSymbols?.length && <div className="capsule-symbols">
          <span className="capsule-sym-label">改动过的代码</span>
          {activeCapsule.editedSymbols.slice(0, 5).map(sym => <code key={sym} className="capsule-sym">{sym}</code>)}
        </div>}
        {!!activeCapsule.verifiedFindings?.length && <p className="capsule-fix">
          <span className="atom-kind kind-decision">会话结论</span>{activeCapsule.verifiedFindings[0]}
        </p>}
        {activeCapsule.recentFixes.length > 0 && <p className="capsule-fix">
          <span className="atom-kind kind-pitfall">刚修好</span>{activeCapsule.recentFixes[0]}
        </p>}
      </div>}

      {active.continuity && <details key={active.id} className="saved-progress" open={!activeCapsule}>
        <summary>已保存的项目进展和下一步</summary>
        <section className="progress-banner">
          <div className="progress-banner-head">
            <div className="continuity-title">
              <span className="mini-badge promote">{active.continuity.lastAgent}</span>
              <small className="muted-time">{time(active.continuity.updatedAt)}</small>
            </div>
            <button type="button" className="icon danger" title="移除进展" aria-label="移除进展" disabled={!!busy}
              onClick={() => void removeContinuity(active.continuity!.id)}><X /></button>
          </div>
          <p className="continuity-summary">{active.continuity.summary}</p>
          {active.continuity.decisions.length > 0 && <div className="continuity-meta">
            <span>已确定：</span>{active.continuity.decisions.join("；")}
          </div>}
          {active.continuity.nextSteps.length > 0 && <div className="continuity-meta next">
            <span>下一步：</span>{active.continuity.nextSteps.join("；")}
          </div>}
        </section>
      </details>}

      <section className="editorial-section">
        <div className="editorial-section-head">
          <div className="project-title-row">
            <h2>{active.label}</h2>
            <span>
              {active.repo?.sessions ? `近 90 天 ${active.repo.sessions} 次会话` : ""}
              {active.atoms.length > 0 ? `${active.repo?.sessions ? " · " : ""}${active.atoms.length} 条项目记录` : ""}
              {activeDocChunks.length > 0 ? ` · ${activeDocChunks.length} 段项目文档` : ""}
            </span>
          </div>
          <div className="actions">
            <button type="button" className="secondary" disabled={!!busy}
              onClick={() => void copyProjectDossier(active.label, active.path)}>
              <Copy />复制项目资料
            </button>
            {active.wikiPage && <button type="button" className="text-btn" disabled={loadingWiki}
              onClick={() => void toggleWikiMarkdown(active.label, active.wikiPage?.slug)}>
              <FileText />{wikiDoc ? "收起原文" : "查看 Markdown 原文"}
            </button>}
          </div>
        </div>

        {(active.repo || activeAnatomy) && <div className="repo-meta-strip">
          {(activeAnatomy?.runtime.length || active.repo?.stack.length) ? <div className="portfolio-chips">
            {(activeAnatomy?.runtime.length ? activeAnatomy.runtime : active.repo?.stack ?? []).map(s => (
              <button key={s} type="button" className="portfolio-chip clickable"
                onClick={() => setEntityFilter(cur => cur.toLowerCase() === s.toLowerCase() ? "" : s)}>{s}</button>
            ))}
            {activeAnatomy?.ports.map(port => <code key={port} className="capsule-branch">{port}</code>)}
          </div> : null}
          {summary && summary !== activeCapsule?.lastOutcome && summary !== active.continuity?.summary && <p className="muted">{summary}</p>}
          <code className="repo-path">{activeAnatomy?.path || active.repo?.path}</code>
        </div>}

        {activeAnatomy && (activeAnatomy.commands.length > 0 || activeAnatomy.hotspots.length > 0 || activeAnatomy.modules.length > 0) && (
          <div className="dossier-grid">
            <div className="dossier-panel">
              <strong className="dossier-panel-title">项目结构与常改文件</strong>
              {activeAnatomy.modules.length > 0 && <div className="dossier-block">
                <span className="dossier-sub">核心模块</span>
                <div className="dossier-pills">
                  {activeAnatomy.modules.slice(0, 7).map(m => (
                    <span key={m.name} className="dossier-mod">
                      <code>{m.name}</code>
                      <small>{m.role ? `${m.role} · ` : ""}{m.files}</small>
                    </span>
                  ))}
                </div>
              </div>}
              {activeAnatomy.hotspots.length > 0 && <div className="dossier-block">
                <span className="dossier-sub">近 45 次提交高频文件（点击复制路径）</span>
                <ul className="dossier-list">
                  {activeAnatomy.hotspots.slice(0, 6).map(h => <li key={h.file}>
                    <button type="button" className="dossier-file-btn" onClick={() => void copy(h.file, `已复制 ${h.file}`)}>
                      <code>{h.file}</code>
                      <small>{h.touches} 次改动</small>
                    </button>
                  </li>)}
                </ul>
              </div>}
              {activeAnatomy.envKeys.length > 0 && <div className="dossier-block">
                <span className="dossier-sub">环境变量键名</span>
                <div className="dossier-pills">
                  {activeAnatomy.envKeys.slice(0, 8).map(k => <code key={k} className="capsule-file">{k}</code>)}
                </div>
              </div>}
            </div>

            <div className="dossier-panel">
              <strong className="dossier-panel-title">可执行命令与本地文档</strong>
              {activeAnatomy.commands.length > 0 ? <ul className="dossier-cmd-list">
                {activeAnatomy.commands.slice(0, 7).map((c, idx) => {
                  const pureCmd = c.cmd.split("  # ")[0]!;
                  return <li key={idx} className="dossier-cmd-row">
                    <div className="dossier-cmd-main">
                      <span className="dossier-cmd-tag">{c.label}</span>
                      <code title={c.cmd}>{pureCmd}</code>
                    </div>
                    <button type="button" className="icon" title="复制命令" aria-label="复制命令"
                      onClick={() => void copy(pureCmd, `已复制命令：${pureCmd}`)}><Copy /></button>
                  </li>;
                })}
              </ul> : <p className="muted">暂未检测到项目脚本命令。</p>}
              {activeAnatomy.docFiles.length > 0 && <div className="dossier-block">
                <span className="dossier-sub">本机工程文档</span>
                <div className="dossier-pills">
                  {activeAnatomy.docFiles.map(d => <code key={d} className="capsule-file">{d}</code>)}
                </div>
              </div>}
            </div>
          </div>
        )}

        {activeAnatomy && activeAnatomy.experimentNotes.length > 0 && <div className="dossier-panel dossier-wide">
          <strong className="dossier-panel-title">本地实验与决策台账（decisions.tsv / RESEARCH_BOARD）</strong>
          <ul className="dossier-notes">
            {activeAnatomy.experimentNotes.map((n, i) => <li key={i}>{n}</li>)}
          </ul>
        </div>}

        {activeAnatomy && activeAnatomy.recentSessions.length > 0 && <div className="dossier-panel dossier-wide">
          <div className="dossier-panel-head">
            <strong className="dossier-panel-title">最近的对话</strong>
            <div className="dossier-agent-counts">
              {Object.entries(activeAnatomy.agentCounts).map(([ag, cnt]) => (
                <span key={ag} className="dossier-agent-pill">{ag} ×{cnt}</span>
              ))}
            </div>
          </div>
          <ul className="dossier-timeline">
            {activeAnatomy.recentSessions.slice(0, 4).map((s, i) => <li key={i}>
              <div className="dossier-tl-meta">
                <strong>{s.agent}</strong>
                <small>{time(s.updatedAt)}</small>
              </div>
              {s.task && <p className="dossier-tl-task"><b>需求：</b>{s.task}</p>}
              {s.outcome && <p className="dossier-tl-out">{s.outcome}</p>}
            </li>)}
          </ul>
        </div>}

        {wikiDoc && wikiDoc.slug === active.wikiPage?.slug && <div className="wiki-preview">
          <div className="wiki-preview-head">
            <code className="truncate" title={wikiDoc.page.file}>{wikiDoc.page.file}</code>
            <button type="button" className="text-btn" onClick={() => void copy(wikiDoc.page.file, "已复制原文路径")}>
              <Copy />复制路径
            </button>
          </div>
          <pre className="wiki-md">{wikiDoc.markdown}</pre>
        </div>}

        {active.atoms.length > 0 && <div className="atom-filters" role="tablist" aria-label="知识类型筛选">
          <button type="button" className={"atom-filter" + (kindFilter === "all" ? " active" : "")}
            onClick={() => setKindFilter("all")}>全部 ({active.atoms.length})</button>
          {(["architecture", "decision", "pitfall", "runbook"] as const).map(k => {
            const count = active.atoms.filter(a => a.kind === k).length;
            if (!count) return null;
            return <button key={k} type="button" className={"atom-filter" + (kindFilter === k ? " active" : "")}
              onClick={() => setKindFilter(k)}>{ATOM_KIND_META[k].label} ({count})</button>;
          })}
        </div>}

        {filteredAtoms.length > 0 ? <div className="atom-list">
          {filteredAtoms.map(atom => {
            const meta = ATOM_KIND_META[atom.kind] ?? ATOM_KIND_META.decision;
            return <article key={atom.id} className="atom-card">
              <div className="atom-head">
                <span className={"atom-kind " + meta.tone}>{meta.short}</span>
                <strong>{atom.title}</strong>
                {atom.reinforcements > 1 && <span className="atom-reinf" title="跨多轮对话重复印证">×{atom.reinforcements}</span>}
                <button type="button" className="icon danger atom-rm" title="移除" aria-label="移除" disabled={!!busy}
                  onClick={() => void removeWikiAtom(atom.id)}><X /></button>
              </div>
              <p className="atom-body">{atom.content}</p>
              {atom.supersedes && <p className="atom-evolved">已替代旧结论：{atom.supersedes}</p>}
              <div className="atom-foot">
                <div className="atom-entities">
                  {atom.entities.filter(e => e.toLowerCase() !== active.label.toLowerCase()).slice(0, 5).map(e => (
                    <button key={e} type="button" className="atom-entity"
                      onClick={() => setEntityFilter(cur => cur.toLowerCase() === e.toLowerCase() ? "" : e)}>{e}</button>
                  ))}
                </div>
                {atom.sources.length > 0 && <span className="atom-src">{atom.sources.join(" · ")}</span>}
              </div>
            </article>;
          })}
        </div> : active.cards.length > 0 ? active.cards.map(fact => <MemoryRow key={fact.id} fact={fact} isCard />) : (
          !active.continuity && !active.repo && !activeAnatomy && !activeCapsule && <p className="muted">暂无项目记录。可在下方手动添加，或在「我的偏好」中用模型整理资料。</p>
        )}

        {atomForm}

        {activeDocChunks.length > 0 && <details className="raw-fragments">
          <summary>查看 {activeDocChunks.length} 段文档原文<ChevronDown /></summary>
          <div className="raw-fragments-body">
            {activeDocChunks.map((ch, idx) => <article key={idx} className="memory-row">
              <div className="row-footer">
                <div className="source"><FileText /><span>{ch.fileName} · {ch.heading}</span></div>
              </div>
              <p className="doc-chunk-body">{ch.content}</p>
            </article>)}
          </div>
        </details>}

        {active.raws.length > 0 && ((active.atoms.length > 0 || active.cards.length > 0) && !needle ? <details className="raw-fragments">
          <summary>查看 {active.raws.length} 条原始扫描片段 <ChevronDown /></summary>
          <div className="raw-fragments-body">
            {active.raws.map(fact => <MemoryRow key={fact.id} fact={fact} />)}
          </div>
        </details> : <div className="raw-fragments-body">
          {active.raws.map(fact => <MemoryRow key={fact.id} fact={fact} />)}
        </div>)}
      </section>
    </div> : targeted && !needle && !entityFilter ? <div className="empty">
      <FolderGit2 /><h2>这条进度已不在近期列表中</h2><p>请从项目列表中重新选择。</p>
      <button onClick={() => setSelectedProject("")}>查看全部项目</button>
    </div> : <div className="empty">
      <FolderGit2 /><h2>{named.length > 1 ? "存在同名项目" : needle || entityFilter ? "没有匹配的项目" : "还没有项目资料"}</h2>
      <p>{named.length > 1 ? "请按路径选择要打开的仓库。" : needle || entityFilter ? "试试其他关键词，或清除筛选。" : "在设置中允许读取本机会话，然后在项目里保存一次对话。"}</p>
      {(needle || entityFilter) && <button className="secondary" onClick={() => { setSearch(""); setEntityFilter(""); }}>清除筛选</button>}
    </div>}

    {!tree && portfolio.length > 0 && <section className="editorial-section">
      <div className="editorial-section-head">
        <h2>按领域查看项目</h2>
        <span>{portfolio.length} 个领域</span>
      </div>
      <div className="portfolio-grid">
        {portfolio.map((group, idx) => <div key={idx} className="portfolio-group">
          <div className="portfolio-group-head">
            <strong>{group.domain}</strong>
            <small>{group.projects.length}</small>
          </div>
          <p>{group.summary}</p>
          <div className="portfolio-chips">
            {group.projects.map(p => <button key={p} type="button" className="portfolio-chip clickable"
              onClick={() => {
                setSearch("");
                setEntityFilter("");
                openProject(p);
                document.getElementById("stage")?.scrollTo(0, 0);
              }}>{p}</button>)}
          </div>
        </div>)}
      </div>
    </section>}
  </div>;
}

function SettingsView() {
  const { memoryOn, portrait, showDialog, run, busy, manageMemory, setNotice } = useKada();
  return <div className="editorial user-settings">
    <h1>设置</h1>
    <div className="settings-list">
      <div className="settings-row">
        <div>
          <strong>Kada 使用的模型</strong>
          <small>{portrait.model || "尚未配置。与 Kada 对话或提炼个人偏好时需要模型。"}</small>
        </div>
        <button type="button" className="secondary" onClick={() => showDialog({ kind: "model" })}>模型设置</button>
      </div>
      {memoryOn && <div className="settings-row memory-operations">
        <div>
          <strong>本机记忆</strong>
          <small>重新读取资料，或撤销最近一次记忆修改。</small>
        </div>
        <div className="actions">
          <button type="button" className="secondary" disabled={!!busy} onClick={() => run("scan", async () => {
            await request("environment/refresh", {});
            setNotice("已刷新本机资料");
          })}><RefreshCw className={busy === "scan" ? "spin" : ""} />刷新资料</button>
          <button type="button" className="secondary" disabled={!!busy} onClick={() => void manageMemory({ action: "undo" })}>
            <Undo2 />撤销修改
          </button>
        </div>
      </div>}
    </div>
    <Consent />
    {memoryOn && <AutoUpdateView />}
  </div>;
}


function AutoUpdateView() {
  const { portrait, digest, memory, busy, configureDigest, runDigestNow, rollbackDigest, approveAllDigest, rejectAllDigest, manageMemory, showDialog, setError } = useKada();
  const [showChanges, setShowChanges] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [query, setQuery] = useState("");
  const [recalling, setRecalling] = useState(false);
  const [recallRes, setRecallRes] = useState<HybridRecallResult | null>(null);

  const pending = memory?.pending ?? [];
  const digestPending = pending.filter(p => !p.handoff);
  const factById = useMemo(() => new Map((memory?.facts ?? []).map(f => [f.id, f])), [memory?.facts]);
  const running = busy === "digest-run" || Boolean(digest?.running);
  const enabled = Boolean(digest?.enabled);
  const includeSessions = digest?.includeSessions !== false;
  const autoApply = digest?.autoApply !== false;
  const intervalHours = digest?.intervalHours ?? 6;
  const autoSync = Boolean(digest?.autoSync);
  const changes = digest?.lastChanges ?? [];
  const canRollback = (digest?.lastUndoSteps ?? 0) > 0;

  async function runRecall(q: string) {
    const trimmed = q.trim();
    if (!trimmed) return;
    setQuery(trimmed);
    setRecalling(true);
    setError("");
    try {
      setRecallRes(await request<HybridRecallResult>("environment/recall", { query: trimmed, limit: 6 }));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setRecalling(false);
    }
  }

  return <div className="editorial" id="digest-settings">
    <div className="editorial-header-row">
      <div>
        <h2>定时整理</h2>
        <p className="muted">定期整理已授权的资料。没有新增内容时，不调用模型。</p>
      </div>
      <div className="actions">
        {canRollback && <button className="secondary" disabled={!!busy || running} onClick={() => void rollbackDigest()}>
          <RotateCcw />撤销上次整理
        </button>}
        <button className="primary" disabled={!!busy || running} onClick={() => void runDigestNow()}>
          {running ? <LoaderCircle className="spin" /> : <Sparkles />}
          {running ? "整理中…" : "立即整理"}
        </button>
      </div>
    </div>

    <div className="settings-list">
      <div className="settings-row">
        <div>
          <strong>定时整理记忆</strong>
          <small>周期性整理已授权的来源。已启用模型整理时，所选资料可能发送给配置的模型。</small>
        </div>
        <div className="settings-ctrl">
          {enabled && <select aria-label="更新频率" className="freq-select" value={intervalHours} disabled={!!busy}
            onChange={e => void configureDigest({ intervalHours: Number(e.target.value) })}>
            {Array.from({ length: 168 }, (_, i) => <option key={i} value={i + 1}>每 {i + 1} 小时</option>)}
          </select>}
          <Toggle checked={enabled} disabled={!!busy} label="定时整理记忆"
            onChange={next => void configureDigest({ enabled: next })} />
        </div>
      </div>

      <div className="settings-row">
        <div>
          <strong>同步近期对话进展</strong>
          <small>{portrait.selection.sessions
            ? "关闭后，手动和定时整理都会跳过会话。要停止读取本机会话，请在「资料与权限」撤销授权。"
            : "请先在「资料与权限」中允许读取本机会话。"}{portrait.selection.sessions && !portrait.selection.modelSessions && "当前未授权向模型发送会话。"}</small>
        </div>
        <Toggle checked={portrait.selection.sessions && includeSessions} disabled={!!busy || !portrait.selection.sessions} label="同步近期对话进展"
          onChange={next => void configureDigest({ includeSessions: next })} />
      </div>

      <div className="settings-row">
        <div>
          <strong>自动写入档案</strong>
          <small>直接应用高价值更新而无需逐条审批，随时可一键撤销</small>
        </div>
        <Toggle checked={autoApply} disabled={!!busy} label="自动写入档案"
          onChange={next => void configureDigest({ autoApply: next })} />
      </div>

      <div className="settings-row">
        <div>
          <strong>同步已连接的 Agent 规则</strong>
          <small>档案更新后，自动刷新已启用同步的本地规则文件</small>
        </div>
        <Toggle checked={autoSync} disabled={!!busy} label="同步已连接的 Agent 规则"
          onChange={next => void configureDigest({ autoSync: next })} />
      </div>
    </div>

    <section className="editorial-section">
      <div className="editorial-section-head">
        <h2>最近状态</h2>
        <div className="digest-times">
          {digest?.lastRunAt && <small>上次：{time(digest.lastRunAt)}</small>}
          {enabled && digest?.nextRunAt && <small>下次：{time(digest.nextRunAt)}</small>}
          {changes.length > 0 && <button type="button" className="text-btn" onClick={() => setShowChanges(v => !v)}>
            {showChanges ? "收起变动" : `变动明细（${changes.length}）`}
          </button>}
          {!!digest?.history?.length && <button type="button" className="text-btn" onClick={() => setShowHistory(v => !v)}>
            <History />{showHistory ? "收起" : `${digest.history.length} 次记录`}
          </button>}
        </div>
      </div>
      <p className="status-summary-line">
        {digest?.lastSummary || "还没有整理过。点击「立即整理」试一次。"}
      </p>

      {showChanges && changes.length > 0 && <ul className="digest-changes">
        {changes.map((c, idx) => <li key={idx} className="digest-change-row">
          <span className={"mini-badge" + (c.kind === "forget" ? " warn" : c.kind === "evolve" || c.kind === "consolidate" ? " evolve" : " promote")}>
            {c.label}
          </span>
          <div className="digest-change-text">
            {c.before && <p className="proposal-old">{c.before}</p>}
            <p>{c.after}</p>
            {c.reason && <small>{c.reason}</small>}
          </div>
        </li>)}
      </ul>}

      {showHistory && !!digest?.history?.length && <ul className="digest-history">
        {digest.history.slice(0, 6).map((h, i) => <li key={i}>
          <small>{time(h.at)} · {h.mode === "ai" ? "模型" : "本地"}</small>
          <span>{h.summary}</span>
        </li>)}
      </ul>}

      {digestPending.length > 0 && <div className="digest-queue">
        <div className="digest-queue-head">
          <strong>待确认更新<span>{digestPending.length}</span></strong>
          <div className="actions">
            <button type="button" className="text-btn" disabled={!!busy} onClick={() => void rejectAllDigest(digestPending.map(p => p.id))}><X />全部忽略</button>
            <button type="button" className="text-btn" disabled={!!busy} onClick={() => void approveAllDigest(digestPending.map(p => p.id))}><Check />全部采纳</button>
          </div>
        </div>
        {digestPending.map(item => {
          const isEvolve = Boolean(!item.forget && item.target);
          const oldFact = isEvolve && item.target ? factById.get(item.target) : undefined;
          return <div className="proposal-item" key={item.id} id={"proposal-" + item.id}>
            <div className="proposal-body">
              <div className="proposal-badges">
                <span className={"mini-badge" + (item.forget ? " warn" : isEvolve ? " evolve" : " promote")}>
                  {item.forget ? "清理" : isEvolve ? "更新" : item.project ? projectLabel(item.project) : "新增"}
                </span>
                {item.reason && <small>{item.reason}</small>}
              </div>
              {oldFact && <p className="proposal-old">原内容：{oldFact.text}</p>}
              <p>{item.text}</p>
            </div>
            <div className="actions">
              <button disabled={!!busy} onClick={() => manageMemory({ action: "reject", id: item.id })}><X />忽略</button>
              <button className="accent" disabled={!!busy} onClick={() => manageMemory({ action: "approve", id: item.id })}><Check />采纳</button>
            </div>
          </div>;
        })}
      </div>}
    </section>

    <section className="editorial-section">
      <div className="editorial-section-head lab-head">
        <div>
          <h2>查看 Agent 能获取的资料</h2>
          <p className="muted">输入问题即可预览本地匹配到的资料。耗时只统计本机检索。</p>
        </div>
        <button type="button" className="secondary lab-ab-btn" disabled={!!busy} onClick={() => showDialog({ kind: "abtest" })}>
          <FlaskConical />对比模型回答
        </button>
      </div>
      <article className="card hub-recall">
        <form className="quick-add" onSubmit={e => { e.preventDefault(); void runRecall(query); }}>
          <input value={query} onChange={e => setQuery(e.target.value)} placeholder="输入想问 Agent 的问题" />
          <button type="submit" className="primary" disabled={recalling || !query.trim()}>
            {recalling ? <LoaderCircle className="spin" /> : <Search />}实时检索
          </button>
        </form>
        <div className="recall-samples">
          {["上次改了什么", "我习惯怎样沟通", "项目怎么启动"].map(sample => (
            <button key={sample} type="button" className="refine-chip" disabled={recalling}
              onClick={() => void runRecall(sample)}>{sample}</button>
          ))}
        </div>
        {recallRes && <div className="recall-results">
          <div className="recall-meta-bar">
            {typeof recallRes.latencyMs === "number" && <span className="sync-pill synced">{recallRes.latencyMs.toFixed(1)} ms · BM25 + 实体图谱</span>}
            {recallRes.hookMeta?.injectedCapsule && <span className="capsule-branch">项目进度：{recallRes.hookMeta.injectedCapsule}</span>}
          </div>
          {!!recallRes.recommendedSkills?.length && <div className="recall-entities">
            <span>命中本地 Skill：</span>
            {recallRes.recommendedSkills.map(s => <code key={s.name} className="skill-pill" title={s.path}>{s.name}</code>)}
          </div>}
          {!!recallRes.matchedEntities?.length && <div className="recall-entities">
            <span>关联实体：</span>
            {recallRes.matchedEntities.map(e => <span key={e} className="atom-entity">{e}</span>)}
          </div>}
          {recallRes.hookPreview && <div className="hook-preview-box">
            <div className="hook-preview-head">
              <strong>Hook 上下文预览</strong>
              <small>{recallRes.hookMeta?.injectedCount ?? 0} 项 · 自动去重</small>
            </div>
            <pre className="hook-preview-pre">{recallRes.hookPreview}</pre>
          </div>}
          {recallRes.hits.length > 0 ? <ul className="recall-list">
            {recallRes.hits.map(hit => {
              const atomMeta = hit.atomKind ? ATOM_KIND_META[hit.atomKind] : undefined;
              const badgeText = hit.kind === "wiki_atom"
                ? `${atomMeta?.short ?? "项目记忆"}${hit.project ? ` · ${hit.project}` : ""}`
                : hit.kind === "doc_chunk" ? `无损文档 · ${hit.project}`
                : hit.kind === "playbook" ? `做事习惯 · ${hit.project}`
                : hit.kind === "continuity" ? "近期进展"
                : hit.kind === "project_card" ? hit.project
                : hit.kind === "global" ? "我的偏好"
                : (hit.project || "项目记录");
              return <li key={hit.id} className="recall-hit">
                <div className="recall-hit-head">
                  <span className={"mini-badge" + (hit.kind === "wiki_atom" ? ` ${atomMeta?.tone ?? "promote"}` : hit.kind === "playbook" || hit.kind === "continuity" ? " promote" : hit.kind === "project_card" ? " evolve" : "")}>
                    {badgeText}
                  </span>
                  <small className="mono">BM25 {hit.score}</small>
                </div>
                <p>{hit.text}</p>
              </li>;
            })}
          </ul> : <p className="muted">未命中相关条目。</p>}
        </div>}
      </article>
    </section>
  </div>;
}

function ConnectionActivity() {
  const { liveFeed, dismissLiveEvent, openProject, busy } = useKada();
  if (!liveFeed) return null;
  return <>
    {!!liveFeed.receipts.length && <details id="connection-receipts" className="sources">
      <summary>查看 Agent 请求进度的记录<ChevronDown /></summary>
      <div className="receipt-box">
        <div className="receipt-head">
          <strong>最近的在线交接请求</strong>
          <span>仅记录后台生成的上下文和处理耗时。离线读取无回执，实际效果请核对 Agent 的回答。</span>
        </div>
        <ul className="receipt-list">
          {liveFeed.receipts.map(rc => <li key={rc.id} className="receipt-row">
            <span className="receipt-agent">{rc.targetAgent}</span>
            <span className="receipt-desc">
              {rc.injectedCapsule ? `进度 ${rc.injectedCapsule}` : (rc.project || "全局")}
              {rc.injectedSkills.length > 0 ? ` · Skill: ${rc.injectedSkills.join(", ")}` : ""}
              {rc.query ? ` · 「${rc.query.slice(0, 32)}${rc.query.length > 32 ? "…" : ""}」` : ""}
            </span>
            <span className="receipt-meta">{rc.injectedCount} 项 · 后台 {rc.latencyMs.toFixed(1)} ms · {time(rc.at)}</span>
          </li>)}
        </ul>
      </div>
    </details>}
    {liveFeed.watching && <details className="sources">
      <summary>近期对话中发现的项目记录<ChevronDown /></summary>
      <div className="sources-body">
        <div className="editorial-section-head">
          <div className="live-head-title">
            <i className="dot completed" />
            <h2>近期活动</h2>
            <span className="live-sub">
              监听 {liveFeed.watchedAgents.length} 个 Agent · {liveFeed.deepIndex.docChunks} 段项目文档 · {liveFeed.deepIndex.skills} 个技能
            </span>
          </div>
        </div>
        {liveFeed.events.length > 0 ? <ul className="live-feed-list">
          {liveFeed.events.slice(0, 8).map(ev => <li key={ev.id} className="live-feed-item">
            <div className="live-feed-main">
              <div className="live-feed-meta">
                <span className={"atom-kind " + (ev.kind === "error_fix" || ev.kind === "pitfall" ? "kind-pitfall" : ev.kind === "decision" || ev.kind === "finding" ? "kind-decision" : "kind-pref")}>
                  {ev.kind === "error_fix" ? "报错修法" : ev.kind === "finding" ? "会话结论" : ev.kind === "pitfall" ? "避坑" : ev.kind === "decision" ? "决策" : "纠错"}
                </span>
                <strong>{ev.sourceAgent}</strong>
                <button type="button" className="text-btn" onClick={() => openProject(ev.projectPath ?? ev.project)}>{ev.project}</button>
                {ev.autoSaved && <span className="sync-pill synced">已存入项目资料</span>}
                <small>{time(ev.at)}</small>
              </div>
              <p>{ev.text}</p>
            </div>
            <button type="button" className="icon danger live-rm" title="忽略" aria-label="忽略" disabled={!!busy}
              onClick={() => void dismissLiveEvent(ev.id)}><X /></button>
          </li>)}
        </ul> : <p className="muted live-empty">
          正在本机检查已授权的近期会话，暂时没有新的记录。
        </p>}
      </div>
    </details>}
  </>;
}

function ConnectView() {
  const {
    tools, toolsError, reload, toggleTool, connectAllDetectedTools, portrait, navigate,
    syncGlobal, setSyncGlobal, syncProject, setSyncProject, effectiveSyncWorkspace,
    syncOverview, syncAllTargets, showDialog, memory, mcpMounts, toggleMcpMount,
    hookMounts, toggleHookMount, addMemoryImport, removeMemoryImport, busy,
  } = useKada();
  const [importPath, setImportPath] = useState("");
  const [importProvider, setImportProvider] = useState("workbuddy");

  const toolItems = tools?.items ?? [];
  const detectedTools = toolItems.filter(t => t.detected || t.connected);
  const pendingTrial = ["codex", "antigravity"].filter(name => !detectedTools.some(t => t.connected && t.target === name));
  if (trial) detectedTools.sort((a, b) => Number(!["codex", "antigravity"].includes(a.target)) - Number(!["codex", "antigravity"].includes(b.target)));
  const otherTools = toolItems.filter(t => !t.detected && !t.connected);
  const unconnectedDetected = detectedTools.filter(t => !t.connected).length;

  function agentRow(item: UnifiedToolsStatus["items"][number]) {
    return <div key={item.target} className="settings-row">
      <div className="integration-row-main">
        <BrandIcon brand={item.target} size="md" />
        <div className="integration-info">
          <div className="integration-name">
            <strong>{item.name}</strong>
            {item.connected && <span className="sync-pill synced">已配置</span>}
            {!item.detected && <span className="sync-pill muted">未检测到</span>}
          </div>
          <span className="tool-channel-line">{!item.connected && "支持 · "}{agentUse(item)}</span>
          {item.warnings?.map(w => <p role="alert" key={w}>{w}</p>)}
        </div>
      </div>
      <Toggle checked={item.connected} disabled={!!busy} label={item.name}
        onChange={next => void toggleTool(item.target, next)} />
    </div>;
  }

  const realProjects = (memory?.projects ?? []).filter(p => Boolean(p.path));
  const items = syncOverview?.items ?? (["codex", "claude", "pi", "qwen", "qoder", "gemini", "antigravity", "cursor", "copilot", "opencode"] as const).map(target => ({
    target, file: "", action: "empty" as const, bytes: 0,
  }));
  const pendingTargets = items.filter(i => i.action === "create" || i.action === "append" || i.action === "update").map(i => i.target);
  const syncedCount = items.filter(i => i.action === "unchanged").length;
  const sources = memory?.sourceCatalog ?? [];

  function submitImport(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = importPath.trim();
    const label = importProvider.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "") || "custom";
    if (!trimmed) return;
    void addMemoryImport({ path: trimmed, provider: label, domain: "work" }).then(ok => { if (ok) setImportPath(""); });
  }

  return <div className="editorial ai-connections">
    <div className="editorial-header-row">
      <div>
        <h1>{toolsError ? "暂时无法查看连接" : !tools ? "正在检查本机 Agent…" :
          trial ? pendingTrial.length ? "连接 Codex 和 Antigravity" : "回到体验终端，打开 Codex" : tools.connectedCount ? "已配置 " + tools.connectedCount + " 个 Agent" : "你想用哪个 Agent 接着做？"}</h1>
        {toolsError ? <button className="secondary" onClick={reload}>重试</button> :
          trial ? <p className="muted">{pendingTrial.length ? "依次打开 " + pendingTrial.map(t => t === "codex" ? "Codex" : "Antigravity").join(" 和 ") + " 的开关，核对并确认配置。只影响隔离环境。" :
          "在体验终端按回车，先用 Codex 修改 Trail。退出 Codex 后按提示进入 Antigravity，让它查询上次进度。"}</p> :
          tools && <p className="muted">只需连接接手的 Agent。它可以在同一项目的新对话中读取进度，无需搬运对话或配置模型。
            {isolated && "这里使用独立配置，开关不影响日常使用的 Agent。"}</p>}
      </div>
      <div className="actions">
        <button type="button" className="accent" onClick={() => navigate("updates")}>资料与权限</button>
      </div>
    </div>
    {!toolsError && <AgentGuide />}
    {tools && !toolsError && <section className="editorial-section">
      <div className="editorial-section-head">
        <h2>{tools.connectedCount ? "管理连接" : "本机 Agent"}</h2>
        {!trial && unconnectedDetected > 1 && <button type="button" className="accent" disabled={!!busy} onClick={() => void connectAllDetectedTools()}>
          {tools.connectedCount ? "连接其余" : "连接全部"} {unconnectedDetected} 个
        </button>}
      </div>
      {!detectedTools.length && <p className="muted">暂未检测到本机 Agent。可在「其他支持的 Agent」中手动选择。</p>}
      <div className="settings-list">{detectedTools.map(agentRow)}</div>
    </section>}

    {!trial && portrait.selection.sessions && !tools?.connectedCount && <details className="sources">
      <summary>暂时不想连接 Agent？<ChevronDown /></summary>
      <button type="button" className="accent" onClick={() => showDialog({ kind: "handoff" })}><Copy />手动复制一次进度</button>
    </details>}
    {!toolsError && otherTools.length > 0 && <details className="sources">
      <summary>其他支持的 Agent（{otherTools.length} 个未检测到）<ChevronDown /></summary>
      <div className="sources-body">
        <div className="settings-list">{otherTools.map(agentRow)}</div>
      </div>
    </details>}

    <ConnectionActivity />

    <details className="sources">
      <summary>高级设置 · 查询方式、工作约定和资料来源<ChevronDown /></summary>
      <div className="sources-body">
        <article className="card">
          <div className="card-title">
            <h2>分别管理自动注入与按需查询</h2>
            <div className="hub-card-actions">
              <button type="button" className="text-btn" disabled={!!busy} onClick={() => showDialog({ kind: "mcp" })}>
                生成项目 MCP 配置
              </button>
            </div>
          </div>
          <p className="muted">自动注入会在对话时提供相关进度。按需查询由 Agent 发起，可在同一项目的新对话中问「请用 Kada 查询这个项目的工作约定」。</p>
          <div className="settings-list">
            {hookMounts.map(item => <div key={"h-" + item.target} className="settings-row">
              <div className="integration-row-main">
                <BrandIcon brand={item.target} size="sm" />
                <div className="integration-info">
                  <div className="integration-name">
                    <strong>{item.name} · 自动注入 (Hooks)</strong>
                    {item.installed && <span className="sync-pill synced">已开启</span>}
                  </div>
                  <code className="truncate" title={item.file}>{item.file}</code>
                </div>
              </div>
              <Toggle checked={item.installed} disabled={!!busy} label={item.name + " Hooks"}
                onChange={() => void toggleHookMount(item.target, item.installed)} />
            </div>)}
            {mcpMounts.map(item => <div key={"m-" + item.target} className="settings-row">
              <div className="integration-row-main">
                <BrandIcon brand={item.target} size="sm" />
                <div className="integration-info">
                  <div className="integration-name">
                    <strong>{item.name} · MCP 服务</strong>
                    {item.mounted && <span className="sync-pill synced">已配置</span>}
                  </div>
                  <code className="truncate" title={item.file}>{item.file}</code>
                </div>
              </div>
              <Toggle checked={item.mounted} disabled={!!busy} label={item.name + " MCP"}
                onChange={() => void toggleMcpMount(item.target, item.mounted)} />
            </div>)}
          </div>
        </article>

        <article className="card">
          <div className="card-title">
            <h2>规则文件预览与按项目同步</h2>
            <div className="hub-card-actions">
              <div className="seg" role="group" aria-label="同步范围">
                <button type="button" className={syncGlobal ? "active" : ""} onClick={() => setSyncGlobal(true)}>全局</button>
                <button type="button" className={!syncGlobal ? "active" : ""} onClick={() => {
                  setSyncGlobal(false);
                  if (!syncProject && realProjects[0]?.path) setSyncProject(realProjects[0].path);
                }}>按项目</button>
              </div>
              <button className="secondary" disabled={!!busy || !pendingTargets.length} onClick={() => syncAllTargets(pendingTargets)}>
                {busy === "sync-all" ? <LoaderCircle className="spin" /> : <Check />}
                {pendingTargets.length ? `同步 ${pendingTargets.length} 项` : (syncedCount ? "已同步" : "同步")}
              </button>
            </div>
          </div>
          <p className="muted">将偏好和约定写入 Agent 的规则文件。点选 Agent 可先预览内容和路径，再决定是否同步。</p>
          {!syncGlobal && <div className="sync-project-bar">
            <span>目标项目</span>
            <select value={syncProject} onChange={e => setSyncProject(e.target.value)}>
              {realProjects.map(p => <option key={p.key} value={p.path!}>{p.label}（{p.path}）</option>)}
              <option value="">当前目录（{effectiveSyncWorkspace}）</option>
            </select>
          </div>}
          <div className="sync-grid">
            {items.map(item => {
              const meta = targetMeta[item.target];
              const badge = syncBadges[item.action] ?? syncBadges.empty;
              return <button key={item.target} type="button" className={"sync-tile " + badge.tone}
                onClick={() => showDialog({
                  kind: "sync", undo: false, target: item.target, global: syncGlobal,
                  projectWorkspace: syncGlobal ? undefined : effectiveSyncWorkspace,
                })}>
                <div className="sync-tile-top">
                  <span className="sync-tile-brand">
                    <BrandIcon brand={item.target} size="sm" />
                    <strong>{meta.name}</strong>
                  </span>
                  <span className={"sync-pill " + badge.tone}>{badge.label}</span>
                </div>
                <span className="mono sync-file">{meta.file}</span>
              </button>;
            })}
          </div>
        </article>

        <article className="card sources-import">
          <div className="card-title"><FolderPlus /><h2>自定义导入</h2><span className="tag">{sources.length} 个文件</span></div>
          <p className="muted">可导入 WorkBuddy、Obsidian、Cursor 或任意 Markdown/文本文件或目录。</p>
          <form className="import-form" onSubmit={submitImport}>
            <input className="mono import-path" value={importPath} onChange={e => setImportPath(e.target.value)}
              placeholder="输入文件或目录路径，例如 E:\notes\memory.md" />
            <input className="mono import-provider" value={importProvider} onChange={e => setImportProvider(e.target.value)}
              placeholder="来源标识" aria-label="来源标识" maxLength={32} />
            <button type="submit" className="secondary" disabled={!!busy || !importPath.trim()}><Plus />导入</button>
          </form>
          {sources.length > 0 && <ul className="source-file-list">
            {sources.map(src => <li key={src.id} className="source-file-item">
              <div className="source-file-main">
                <span className="mini-badge">{providerNames[src.provider] || src.provider}</span>
                <code className="truncate" title={src.path}>{src.path}</code>
              </div>
              <div className="source-file-meta">
                <small>{src.factsCount} 条</small>
                {src.registered && <button type="button" className="icon danger" title="移除" aria-label="移除"
                  disabled={!!busy} onClick={() => void removeMemoryImport(src.path)}><Trash2 /></button>}
              </div>
            </li>)}
          </ul>}
        </article>
      </div>
    </details>
  </div>;
}

const memorySections = [
  { id: "me", name: "我的偏好" },
  { id: "projects", name: "项目知识树" },
  { id: "playbooks", name: "做事习惯" },
] as const;

export function ProfileStage() {
  const { tab, memoryOn, preferences, navigate, portrait, setPortrait } = useKada();
  return <div className="stage-inner profile-content">
    {tab === "updates" ? <SettingsView /> :
      tab === "connect" ? (memoryOn ? <ConnectView /> :
        portrait.decision === "disabled" ? <p>本机服务已关闭资料扫描。</p> :
          <div className="first-visit"><SyncConsent onAllowed={next => { setPortrait(next); navigate("home"); }} later={() => navigate("home")} /></div>) :
      !memoryOn ? <div className="empty memory-intro">
        <BookOpen />
        <h1>我的记忆</h1>
        <p>选择允许读取的资料后，就能在这里查看和修改个人偏好、项目资料与做事习惯。</p>
        <button className="primary" onClick={() => navigate("home")}>去首页整理资料</button>
      </div> : <>
        <nav className="memory-sections" aria-label="记忆分类">
          {memorySections.map(section => <button type="button" key={section.id}
            aria-current={tab === section.id ? "page" : undefined}
            onClick={() => navigate(section.id)}>{section.name}</button>)}
        </nav>
        {tab === "me" && <PersonaView globalFacts={preferences ?? []} />}
        {tab === "playbooks" && <PlaybooksView />}
        {tab === "projects" && <ProjectsView />}
      </>}
  </div>;
}
