import { projectKey, recordKey } from "../../src/project-key";
import { useEffect, useMemo, useState } from "react";
import {
  ArrowUpRight, BookOpen, Check, ChevronDown, Copy, Cpu, Eraser, FileText, FlaskConical,
  FolderGit2, FolderPlus, HardDrive, History, Layers, LoaderCircle, Palette, Pencil,
  Plug, Plus, RotateCcw, Search, ShieldCheck, SlidersHorizontal, Sparkles, Trash2, Wand2, Workflow, X,
} from "lucide-react";
import { errorText, request, time, type AtomKind, type ContinuityEntry, type DiscoveredRepo, type Fact, type HybridRecallResult, type MemoryAtom, type PlaybookItem, type PlaybookTopic, type SyncTargetItem, type UnifiedToolsStatus, type WikiPageMeta } from "./api";
import { BrandIcon } from "./BrandIcon";
import type { HotCapsule } from "./api";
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

function projectLabel(project?: string): string {
  if (!project) return "全局";
  if (project.startsWith("claude:")) {
    const raw = project.slice("claude:".length);
    const parts = raw.split("--").filter(Boolean);
    return parts.at(-1) || raw;
  }
  return project.split(/[\\/]/).filter(Boolean).at(-1) || project;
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

function HandoffSteps({ current }: { current: number }) {
  return <ol className="handoff-steps" aria-label="跨工具交接步骤">
    {["选择资料", "配置工具", "验证交接"].map((label, index) =>
      <li key={label} aria-current={index === current ? "step" : undefined} className={index < current ? "done" : ""}>
        <span>{index < current ? <Check /> : index + 1}</span>{label}
      </li>)}
  </ol>;
}

function Consent() {
  const { run, portrait, setPortrait, setNotice, busy, memoryOn, liveFeed, digest, tools, showDialog, revision, reload, navigate, tab } = useKada();
  const [selection, setSelection] = useState(portrait.selection);
  const [inspect, setInspect] = useState(false);
  const connectionCheck = useResource(!memoryOn && inspect ? "existing-tools" : "", revision, () => request<UnifiedToolsStatus>("environment/tools"));
  const connections = connectionCheck?.value;
  const disabled = portrait.decision === "disabled";
  useEffect(() => { setSelection(portrait.selection); }, [portrait.selection]);
  function save(action: "allow" | "skip") {
    void run("consent", async () => {
      setPortrait(await request("portrait", { action, selection, model: portrait.model, baseUrl: portrait.baseUrl }));
      if (!memoryOn && action === "allow" && selection.sessions) {
        navigate("connect");
        return;
      }
      setNotice(action === "skip" ? "已停止本地发现和会话扫描，已有数据保留在本机" : memoryOn ? "隐私设置已保存" : "已加载所选来源，可在「连接工具」中设置工具");
    });
  }
  return <article className={"card consent" + (!memoryOn ? " first-consent" : "")}>
    {!memoryOn && <HandoffSteps current={0} />}
    <div className="card-title"><HardDrive /><h2>{memoryOn ? "隐私与数据来源" : "选择 Kada 可以读取的内容"}</h2></div>
    <p>{tab === "connect" ? "要在不同工具间接续项目，请勾选「读取本机会话与项目现场」。本机交接无需配置模型。" :
      "选择想让 Kada 记住的资料。你可以随时在「连接工具」中调整或撤销授权。"}</p>
    <label className="choice">
      <input type="checkbox" checked={selection.guidance} disabled={disabled}
        onChange={e => setSelection({ ...selection, guidance: e.target.checked })} />
      <span>工具规则文件<small>Codex、Claude Code、Antigravity、Cursor 等工具的规则说明</small></span>
    </label>
    <label className="choice">
      <input type="checkbox" checked={selection.memory} disabled={disabled}
        onChange={e => setSelection({ ...selection, memory: e.target.checked })} />
      <span>项目与历史笔记<small>从记忆文件和已导入的笔记提取工作偏好与项目背景</small></span>
    </label>
    <label className="choice">
      <input type="checkbox" checked={selection.sessions} disabled={disabled}
        onChange={e => setSelection({ ...selection, sessions: e.target.checked, modelSessions: e.target.checked && selection.modelSessions })} />
      <span>读取本机会话与项目现场
        <small>每 30 秒检查 Codex、Claude Code、Antigravity、Pi、Qoder 和 QwenWork 的近期对话、仓库文档与 Git 状态。已接入的工具可获得相关上下文，并可能发送给各自的模型。</small>
      </span>
    </label>
    <label className="choice">
      <input type="checkbox" checked={selection.modelSessions} disabled={disabled || !selection.sessions || !portrait.model}
        onChange={e => setSelection({ ...selection, modelSessions: e.target.checked })} />
      <span>允许把对话片段发给当前模型
        <small>{portrait.model ? <>手动更新画像、定时整理或对比测试时，可把对话片段、项目资料或摘要发送给 {portrait.model}{portrait.baseUrl ? " (" + portrait.baseUrl + ")" : ""}，可能产生费用。</> : "需先配置模型。不开启也可在本机接力。"}
          {digest?.includeSessions === false && "「自动更新」中的「同步近期对话进展」已关闭，整理时将跳过会话。"}
        </small>
      </span>
    </label>
    {liveFeed?.watching && <p role="status">本机会话监听已开启 · {liveFeed.updatedAt ? "上次扫描 " + time(liveFeed.updatedAt) : "正等待首次扫描"}</p>}
    <details>
      <summary>资料保存在哪里，如何停用？</summary>
      <small>扫描结果保存在本机数据目录（通常为 ~/.kada 或 .harness）。调用模型整理时，所选规则、笔记、已保存的偏好、工具与技能清单也可能发送给模型。模型密钥保存在本机 desktop-model.json 中。</small>
      <small>取消勾选后保存可停止读取相应来源。停用后会保留已有记录、快照和已同步的文件，不会删除原始对话。如需移除工具中的托管设置，可先断开连接，或停用后点「检查已有连接」。终端可用 kada disconnect 预览，再用 kada disconnect --yes 断开全部工具，kada stop --yes 停止服务。</small>
    </details>
    {disabled && <p className="muted">本地服务已关闭环境扫描，请先在配置中开启 discovery。</p>}
    {memoryOn && !!tools?.connectedCount && <small>当前已连接 {tools.connectedCount} 个工具，停用扫描会保留外部工具配置。</small>}
    <div className="actions">
      {memoryOn && <button type="button" className="secondary" disabled={!!busy} onClick={() => save("skip")}>停用并撤销扫描授权</button>}
      {!memoryOn && <><button type="button" className="back-chat" onClick={() => navigate("chat")}>返回对话</button>
        <button type="button" className="secondary" disabled={!!busy} onClick={() => inspect ? reload() : setInspect(true)}>检查已有连接</button></>}
      <button type="button" className="primary" disabled={!!busy || disabled || !(selection.guidance || selection.memory || selection.sessions)} onClick={() => save("allow")}>
        {busy === "consent" ? "保存中…" : memoryOn ? "保存设置" : "开始扫描"}
      </button>
    </div>
    {connectionCheck?.error && <p role="alert">{connectionCheck.error}</p>}
    {!memoryOn && connections && <div className="settings-list">
      {!connections.items.some(item => item.connected || item.warnings?.length) && <small>未检测到已启用的托管连接。</small>}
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
            title="加入个人档案"
            onClick={() => manageMemory({ action: "promote", id: fact.id, domain: "general" })}>
            <ArrowUpRight />加入画像
          </button>}
          <button onClick={() => setEdit(fact.text)}><Pencil />编辑</button>
          <button className="danger" disabled={!!busy} onClick={() => manageMemory({ action: "forget", id: fact.id })}><Eraser />移除</button>
        </> : <>
          <button onClick={() => setEdit(null)}>取消</button>
          <button className="accent" disabled={!!busy || !edit.trim() || edit.length > 640}
            onClick={() => manageMemory({ action: "edit", id: fact.id, text: edit.trim() }).then(() => setEdit(null))}><Check />保存</button>
        </>}
      </div>
    </div>
  </article>;
}

/** View 1: Editorial Persona Profile */
function PersonaView({ globalFacts, projectCount, agentCount }: {
  globalFacts: Fact[];
  projectCount: number;
  agentCount: number;
}) {
  const { digest, playbooks, wiki, tools, continuity, liveFeed, dismissLiveEvent, copyHotCapsule, navigate, busy, manageMemory, rebuildProfile, refineRule, removeCalibration, openProject } = useKada();
  const [newRule, setNewRule] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState("");
  const [refiningId, setRefiningId] = useState<string | null>(null);
  const [refineNote, setRefineNote] = useState("");

  const persona = digest?.persona;
  const portfolio = digest?.portfolio ?? [];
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
    void refineRule(id, clean, remember)?.then(() => {
      setRefiningId(null);
      setRefineNote("");
    });
  }

  function addGlobalRule() {
    const text = newRule.trim();
    if (!text) return;
    void manageMemory({ action: "add", text, scope: "global", domain: "general" }).then(() => setNewRule(""));
  }

  function saveInlineEdit(fact: Fact) {
    const text = editingText.trim();
    if (!text) return;
    void manageMemory({ action: "edit", id: fact.id, text, domain: fact.domain ?? "general" }).then(() => setEditingId(null));
  }

  return <div className="editorial">
    <header className="persona-hero">
      <div className="persona-hero-top">
        <div className="persona-hero-main">
          <span className="persona-eyebrow">
            个人画像{digest?.lastRunAt ? ` · 更新于 ${time(digest.lastRunAt)}` : ""}
          </span>
          <h1>{persona?.headline || "我的个人画像"}</h1>
          <p className="persona-bio">
            {persona?.bio || "整理你在不同工具里沉淀的工作习惯、偏好与项目背景，新开对话时无需反复介绍自己。"}
          </p>
        </div>
        <div className="persona-hero-actions">
          <button type="button" className="secondary" disabled={!!busy || digest?.running}
            onClick={() => void rebuildProfile()}>
            {rebuilding ? <LoaderCircle className="spin" /> : <Sparkles />}
            {rebuilding ? "整理中…" : "更新画像"}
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

      <div className="persona-stats">
        <button type="button" className="persona-stat clickable" onClick={() => navigate("connect")}>
          <Plug /><b>{tools?.connectedCount ?? 0}</b> / {tools?.detectedCount || agentCount} 个工具已配置
        </button>
        <button type="button" className="persona-stat clickable" onClick={() => navigate("projects")}>
          <FolderGit2 /><b>{(wiki?.atoms ?? []).filter(a => a.state === "active").length || (digest?.discoveredProjects || projectCount)}</b> {(wiki?.atoms?.length ? "条项目知识" : "个项目")}
        </button>
        <button type="button" className="persona-stat clickable" onClick={() => navigate("playbooks")}>
          <BookOpen /><b>{playbooks.length}</b> 份方法论
        </button>
      </div>
      {!!continuity?.entries?.length && <div className="persona-pulse">
        <span className="pulse-label">最近跨工具吸收</span>
        <div className="pulse-items">
          {continuity.entries.slice(0, 3).map(e => (
            <button key={e.id} type="button" className="pulse-chip" onClick={() => openProject(e.projectPath ?? e.project)}>
              <strong>{e.project}</strong>
              <small>{e.lastAgent}</small>
            </button>
          ))}
        </div>
        <button type="button" className="text-btn persona-stat-link" onClick={() => navigate("updates")}>
          更新日志 <ArrowUpRight />
        </button>
      </div>}
    </header>

    <section className="editorial-section">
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
                  <input value={editingText} onChange={e => setEditingText(e.target.value)} maxLength={640} autoFocus />
                  <button type="submit" className="accent" disabled={!!busy || !editingText.trim()}><Check /></button>
                  <button type="button" onClick={() => setEditingId(null)}><X /></button>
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
                    <input value={refineNote} onChange={e => setRefineNote(e.target.value)} maxLength={160} autoFocus
                      placeholder="写下调整意见，回车改写…" />
                    <button type="submit" className="accent" disabled={!!busy || !refineNote.trim()}>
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
        <p>可以直接添加偏好，或在「连接工具」中接入工具。点「更新画像」将使用所选资料和配置的模型。</p>
      </div>}

      <form className="editorial-add" onSubmit={e => { e.preventDefault(); addGlobalRule(); }}>
        <Plus />
        <input value={newRule} onChange={e => setNewRule(e.target.value)} maxLength={640}
          placeholder="补充一条个人偏好或协作习惯，按回车保存…" />
        {newRule.trim() && <button type="submit" className="accent" disabled={!!busy}>保存</button>}
      </form>
    </section>

    {liveFeed?.watching && !liveFeed.hotCapsules.length && <section className="editorial-section">
      <div className="editorial-section-head"><h2>跨工具热现场</h2></div>
      <p className="muted">{liveFeed.updatedAt ? "上次扫描 " + time(liveFeed.updatedAt) + "，尚未发现可续接的项目。" : "会话监听已开启，正在等待首次扫描。"}在同一仓库中使用已连接的工具，切换后试着说「接着做」。</p>
    </section>}
    {liveFeed && liveFeed.hotCapsules.length > 0 && <section className="editorial-section">
      <div className="editorial-section-head">
        <div className="live-head-title">
          <i className="dot completed" />
          <h2>跨工具热现场</h2>
          <span className="live-sub">{liveFeed.watching ? "每 30 秒检查一次" : "监听已暂停"} · {liveFeed.updatedAt ? "上次扫描 " + time(liveFeed.updatedAt) : "正等待首次扫描"}</span>
        </div>
      </div>
      <div className="capsule-grid">
        {liveFeed.hotCapsules.slice(0, 4).map(cap => <article key={cap.id} className="capsule-card">
          <div className="capsule-head">
            <div className="capsule-title">
              <button type="button" className="text-btn capsule-proj" onClick={() => openProject(cap.projectPath ?? cap.project)}>{cap.project}</button>
              {cap.branch && <code className="capsule-branch">{cap.branch}</code>}
              {cap.dirtyCount > 0 && <span className="capsule-dirty">{cap.dirtyCount} 处未提交</span>}
            </div>
            <div className="capsule-ops">
              <span className="capsule-agent">{cap.lastAgent} · {time(cap.updatedAt)}</span>
              <button type="button" className="text-btn" disabled={!!busy}
                onClick={() => void copyHotCapsule(cap.id, cap.project)}>
                <Copy />复制热现场
              </button>
            </div>
          </div>
          {cap.recentRequests.length > 0 && <p className="capsule-task">
            <strong>刚在做：</strong>{cap.recentRequests[cap.recentRequests.length - 1]}
          </p>}
          {cap.lastOutcome && <p className="capsule-outcome">
            <strong>最新进展：</strong>{cap.lastOutcome}
          </p>}
          {cap.dirtyFiles.length > 0 && <div className="capsule-files">
            {cap.dirtyFiles.slice(0, 4).map(f => <code key={f} className="capsule-file" title={f}>{shortDirtyFile(f)}</code>)}
            {cap.dirtyCount > 4 && <span className="capsule-more">+{cap.dirtyCount - 4}</span>}
          </div>}
          {!!cap.editedSymbols?.length && <div className="capsule-symbols">
            <span className="capsule-sym-label">改动符号</span>
            {cap.editedSymbols.slice(0, 4).map(sym => <code key={sym} className="capsule-sym">{sym}</code>)}
          </div>}
          {!!cap.verifiedFindings?.length && <p className="capsule-fix">
            <span className="atom-kind kind-decision">会话结论</span>{cap.verifiedFindings[0]}
          </p>}
          {cap.recentFixes.length > 0 && <p className="capsule-fix">
            <span className="atom-kind kind-pitfall">刚修好</span>{cap.recentFixes[0]}
          </p>}
        </article>)}
      </div>
    </section>}

    {liveFeed?.watching && <section className="editorial-section">
      <div className="editorial-section-head">
        <div className="live-head-title">
          <i className="dot completed" />
          <h2>跨工具实时记忆与排障流</h2>
          <span className="live-sub">
            监听 {liveFeed.watchedAgents.length} 个工具 · {liveFeed.deepIndex.docChunks} 段无损文档 · {liveFeed.deepIndex.skills} 个 Skill 路由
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
              {ev.autoSaved && <span className="sync-pill synced">已存入 Wiki</span>}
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

      {liveFeed.receipts.length > 0 && <div className="receipt-box">
        <div className="receipt-head">
          <strong>最近的在线 Hook 回执</strong>
          <span>仅记录后台生成的上下文和处理耗时。离线读取无回执，实际效果请核对客户端回答。</span>
        </div>
        <ul className="receipt-list">
          {liveFeed.receipts.slice(0, 5).map(rc => <li key={rc.id} className="receipt-row">
            <span className="receipt-agent">{rc.targetAgent}</span>
            <span className="receipt-desc">
              {rc.injectedCapsule ? `热现场 ${rc.injectedCapsule}` : (rc.project || "全局")}
              {rc.injectedSkills.length > 0 ? ` · Skill: ${rc.injectedSkills.join(", ")}` : ""}
              {rc.query ? ` · 「${rc.query.slice(0, 32)}${rc.query.length > 32 ? "…" : ""}」` : ""}
            </span>
            <span className="receipt-meta">{rc.injectedCount} 项 · 后台 {rc.latencyMs.toFixed(1)} ms · {time(rc.at)}</span>
          </li>)}
        </ul>
      </div>}
    </section>}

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

    {portfolio.length > 0 && <section className="editorial-section">
      <div className="editorial-section-head">
        <h2>项目版图</h2>
        <span>{portfolio.length} 个方向 · {digest?.discoveredProjects || projectCount} 个仓库</span>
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
              onClick={() => openProject(p)}>{p}</button>)}
          </div>
        </div>)}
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
    void addPlaybookBullet(item.topic, kind, text)?.then(() => setDraft(""));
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
        <h1>方法论</h1>
        <p className="muted">从历史对话与项目中沉淀的协作与工程规范，接入工具后由 Hooks / MCP 在相关场景自动生效，无需手动复制。</p>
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
      <BookOpen /><h2>还没有整理出专项方法论</h2>
      <p>整理方法论需要模型。Kada 会根据已授权的资料提炼协作习惯和工程规范。本机交接无需配置模型。</p>
    </div>}
  </div>;
}

/** View 3: Master-Detail Projects & Structured Memory Wiki */
function ProjectsView({ projectGroups, continuityEntries, discoveredRepos }: {
  projectGroups: Array<[string, Fact[]]>;
  continuityEntries: ContinuityEntry[];
  discoveredRepos: DiscoveredRepo[];
}) {
  const { selectedProject, setSelectedProject, removeContinuity, wiki, addWikiAtom, removeWikiAtom, dossiers, liveFeed, copyProjectDossier, copy, busy, setError } = useKada();
  const [search, setSearch] = useState("");
  const [entityFilter, setEntityFilter] = useState("");
  const [kindFilter, setKindFilter] = useState<AtomKind | "all">("all");
  const [wikiDoc, setWikiDoc] = useState<{ slug: string; page: WikiPageMeta; markdown: string } | null>(null);
  const [loadingWiki, setLoadingWiki] = useState(false);
  const [newKind, setNewKind] = useState<AtomKind>("decision");
  const [newTitle, setNewTitle] = useState("");
  const [newContent, setNewContent] = useState("");
  const needle = search.trim().toLowerCase();

  const activeWikiAtoms = useMemo(
    () => (wiki?.atoms ?? []).filter(a => a.state === "active"),
    [wiki?.atoms],
  );
  const entityHubs = useMemo(
    () => (wiki?.entities ?? []).filter(e => e.projects.length >= 2 || e.mentions >= 2).slice(0, 14),
    [wiki?.entities],
  );

  type UnifiedProject = {
    id: string;
    path?: string;
    label: string;
    repo?: DiscoveredRepo;
    continuity?: ContinuityEntry;
    wikiPage?: WikiPageMeta;
    atoms: MemoryAtom[];
    cards: Fact[];
    raws: Fact[];
  };

  const unified = useMemo<UnifiedProject[]>(() => {
    const map = new Map<string, UnifiedProject>();
    const ensure = (label: string, path?: string) => {
      const key = projectKey(label, path);
      let item = map.get(key);
      if (!item) {
        item = { id: key, path, label, atoms: [], cards: [], raws: [] };
        map.set(key, item);
      }
      return item;
    };
    for (const entry of continuityEntries) {
      ensure(entry.project, entry.projectPath).continuity = entry;
    }
    for (const atom of activeWikiAtoms) {
      if (atom.project === "global") continue;
      ensure(atom.project, atom.projectPath).atoms.push(atom);
    }
    for (const page of wiki?.pages ?? []) {
      ensure(page.project, page.projectPath).wikiPage = page;
    }
    for (const [projKey, facts] of projectGroups) {
      const item = ensure(projectLabel(projKey), projKey);
      for (const f of facts) {
        if (f.origin === "organized") item.cards.push(f);
        else item.raws.push(f);
      }
    }
    for (const repo of discoveredRepos) {
      ensure(repo.name, repo.path).repo = repo;
    }
    for (const repo of dossiers?.repos ?? []) ensure(repo.project, repo.path);
    for (const cap of liveFeed?.hotCapsules ?? []) ensure(cap.project, cap.projectPath);
    const list = [...map.values()].sort((a, b) =>
      Number(Boolean(b.continuity)) - Number(Boolean(a.continuity)) ||
      (b.atoms.length > 0 ? 1 : 0) - (a.atoms.length > 0 ? 1 : 0) ||
      b.atoms.length - a.atoms.length ||
      (b.continuity?.updatedAt ?? 0) - (a.continuity?.updatedAt ?? 0) ||
      b.cards.length - a.cards.length ||
      (b.repo?.sessions ?? 0) - (a.repo?.sessions ?? 0),
    );
    return list.filter(p => {
      if (entityFilter) {
        const ek = entityFilter.toLowerCase();
        const hitEntity = p.atoms.some(a => a.entities.some(e => e.toLowerCase() === ek))
          || (p.wikiPage?.entities.some(e => e.toLowerCase() === ek) ?? false)
          || (p.repo?.stack.some(s => s.toLowerCase() === ek) ?? false);
        if (!hitEntity) return false;
      }
      if (!needle) return true;
      return p.label.toLowerCase().includes(needle) || p.path?.toLowerCase().includes(needle) ||
        (p.repo?.description?.toLowerCase().includes(needle) ?? false) ||
        (p.repo?.stack.some(s => s.toLowerCase().includes(needle)) ?? false) ||
        (p.continuity?.summary.toLowerCase().includes(needle) ?? false) ||
        p.atoms.some(a => a.title.toLowerCase().includes(needle) || a.content.toLowerCase().includes(needle) || a.entities.some(e => e.toLowerCase().includes(needle))) ||
        p.cards.some(f => f.text.toLowerCase().includes(needle)) ||
        p.raws.some(f => f.text.toLowerCase().includes(needle));
    });
  }, [projectGroups, continuityEntries, discoveredRepos, activeWikiAtoms, wiki?.pages, dossiers?.repos, liveFeed?.hotCapsules, entityFilter, needle]);

  const named = unified.filter(p => p.label.toLowerCase() === selectedProject.toLowerCase());
  const active = unified.find(p => p.path === selectedProject) ?? named.find(p => !p.path)
    ?? (named.length > 1 ? undefined : named[0] ?? unified[0]);
  const activeAnatomy = useMemo(
    () => (active ? (dossiers?.repos ?? []).find(r => projectKey(r.project, r.path) === active.id) : undefined),
    [dossiers?.repos, active],
  );
  const activeCapsule = useMemo(
    () => (active ? (liveFeed?.hotCapsules ?? []).find(c => recordKey(c) === active.id) : undefined),
    [liveFeed?.hotCapsules, active],
  );
  const activeDocChunks = active ? (dossiers?.docChunksByProject?.[active.id] ?? []) : [];
  useEffect(() => {
    if (active && (active.path ?? active.label) !== selectedProject) {
      setSelectedProject(active.path ?? active.label);
    }
  }, [active, selectedProject, setSelectedProject]);
  useEffect(() => {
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
    void addWikiAtom({ project: active.label, projectPath: active.path, kind: newKind, title: t, content: c })?.then(() => {
      setNewTitle("");
      setNewContent("");
    });
  }

  return <div className="editorial">
    <div className="projects-header">
      <div>
        <h1>项目 Wiki</h1>
        <p className="muted">按项目沉淀架构、关键决策、踩坑与运行命令，通过实体图谱跨项目关联检索。</p>
      </div>
      <div className="kb-search">
        <Search />
        <input value={search} onChange={e => setSearch(e.target.value)} placeholder="搜索项目、实体或知识点…" />
      </div>
    </div>

    {entityHubs.length > 0 && <div className="entity-hub" aria-label="跨项目实体关联">
      <span className="entity-hub-label">关联实体</span>
      {entityHubs.map(ent => <button key={ent.key} type="button"
        className={"entity-chip" + (entityFilter.toLowerCase() === ent.key ? " active" : "")}
        onClick={() => setEntityFilter(cur => cur.toLowerCase() === ent.key ? "" : ent.name)}>
        <span>{ent.name}</span>
        {ent.projects.length > 1 && <small>{ent.projects.length}</small>}
      </button>)}
      {entityFilter && <button type="button" className="text-btn entity-clear" onClick={() => setEntityFilter("")}>
        <X />清除筛选
      </button>}
    </div>}

    <div className="project-pills" role="tablist" aria-label="选择项目">
      {unified.map(p => <button key={p.id} type="button" role="tab" aria-selected={active?.id === p.id}
        className={"project-pill" + (active?.id === p.id ? " active" : "")}
        title={p.path ?? p.label} onClick={() => setSelectedProject(p.path ?? p.label)}>
        {p.continuity && <i className="dot completed" />}
        <span>{unified.some(other => other.id !== p.id && other.label === p.label)
          ? p.path?.replaceAll("\\", "/").split("/").slice(-2).join("/") ?? p.label + "（未绑定）" : p.label}</span>
        {(p.atoms.length > 0 || p.cards.length > 0) && <small>{p.atoms.length || p.cards.length}</small>}
      </button>)}
    </div>

    {active ? <div className="project-sheet">
      {active.continuity && <section className="progress-banner">
        <div className="progress-banner-head">
          <div className="continuity-title">
            <strong>近期进展</strong>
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
      </section>}

      <section className="editorial-section">
        <div className="editorial-section-head">
          <div className="project-title-row">
            <h2>{active.label}</h2>
            <span>
              {active.repo?.sessions ? `近 90 天 ${active.repo.sessions} 次会话` : ""}
              {active.atoms.length > 0 ? `${active.repo?.sessions ? " · " : ""}${active.atoms.length} 条 Wiki 知识` : ""}
              {activeDocChunks.length > 0 ? ` · ${activeDocChunks.length} 段无损文档` : ""}
            </span>
          </div>
          <div className="actions">
            <button type="button" className="secondary" disabled={!!busy}
              onClick={() => void copyProjectDossier(active.label, active.path)}>
              <Copy />复制深度档案
            </button>
            {active.wikiPage && <button type="button" className="text-btn" disabled={loadingWiki}
              onClick={() => void toggleWikiMarkdown(active.label, active.wikiPage?.slug)}>
              <FileText />{wikiDoc ? "收起 Markdown" : "Wiki 原文"}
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
          {(activeAnatomy?.description || active.repo?.description) && <p className="muted">{activeAnatomy?.description || active.repo?.description}</p>}
          <code className="repo-path">{activeAnatomy?.path || active.repo?.path}</code>
        </div>}

        {activeCapsule && <div className="dossier-hot-strip">
          <div className="dossier-hot-head">
            <span className="sync-pill synced">实时热现场 · {activeCapsule.lastAgent}</span>
            {activeCapsule.branch && <code className="capsule-branch">{activeCapsule.branch}</code>}
            {activeCapsule.dirtyCount > 0 && <span className="capsule-dirty">{activeCapsule.dirtyCount} 处未提交</span>}
            <small>{time(activeCapsule.updatedAt)}</small>
          </div>
          {activeCapsule.dirtyFiles.length > 0 && <div className="capsule-files">
            {activeCapsule.dirtyFiles.slice(0, 5).map(f => <code key={f} className="capsule-file" title={f}>{shortDirtyFile(f)}</code>)}
          </div>}
          {!!activeCapsule.editedSymbols?.length && <div className="capsule-symbols">
            <span className="capsule-sym-label">正在改动符号</span>
            {activeCapsule.editedSymbols.slice(0, 5).map(sym => <code key={sym} className="capsule-sym">{sym}</code>)}
          </div>}
          {!!activeCapsule.verifiedFindings?.length && <p className="capsule-fix">
            <span className="atom-kind kind-decision">会话结论</span>{activeCapsule.verifiedFindings[0]}
          </p>}
          {activeCapsule.recentFixes.length > 0 && <p className="capsule-fix">
            <span className="atom-kind kind-pitfall">刚修好</span>{activeCapsule.recentFixes[0]}
          </p>}
        </div>}

        {activeAnatomy && (activeAnatomy.commands.length > 0 || activeAnatomy.hotspots.length > 0 || activeAnatomy.modules.length > 0) && (
          <div className="dossier-grid">
            <div className="dossier-panel">
              <strong className="dossier-panel-title">架构地图与近期热点</strong>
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
            <strong className="dossier-panel-title">跨工具接力时间线</strong>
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
            <button type="button" className="text-btn" onClick={() => void copy(wikiDoc.page.file, "已复制 Wiki 文件路径")}>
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
          !active.continuity && !active.repo && <p className="muted">暂未整理该项目知识，可在「个人画像」点「更新画像」自动提取。</p>
        )}

        <form className="atom-add" onSubmit={submitAtom}>
          <select aria-label="知识类型" value={newKind} onChange={e => setNewKind(e.target.value as AtomKind)}>
            <option value="decision">决策</option>
            <option value="pitfall">踩坑</option>
            <option value="architecture">架构</option>
            <option value="runbook">命令</option>
          </select>
          <input className="atom-add-title" value={newTitle} onChange={e => setNewTitle(e.target.value)} maxLength={40}
            placeholder="简短标题（如 Nacos 启动参数）" />
          <input className="atom-add-content" value={newContent} onChange={e => setNewContent(e.target.value)} maxLength={240}
            placeholder="具体结论、命令或避坑点，回车保存…" />
          {newTitle.trim() && newContent.trim() && <button type="submit" className="accent" disabled={!!busy}>保存</button>}
        </form>

        {activeDocChunks.length > 0 && <details className="raw-fragments">
          <summary>查看 {activeDocChunks.length} 段已索引无损文档切片（BM25 直检）<ChevronDown /></summary>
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
    </div> : <div className="empty">
      <FolderGit2 /><h2>{named.length > 1 ? "存在同名项目" : "没有匹配的项目"}</h2>
      <p>{named.length > 1 ? "请按路径选择要打开的仓库。" : "清除实体筛选或换个关键词，也可在「个人画像」页点一次更新画像。"}</p>
    </div>}
  </div>;
}

/** View 3: Calm Settings-Style Auto-Update & Activity */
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

  return <div className="editorial">
    <div className="editorial-header-row">
      <div>
        <h1>自动更新</h1>
        <p className="muted">按设定周期静默检查本地变动，无新增内容时不调用模型。</p>
      </div>
      <div className="actions">
        {canRollback && <button className="secondary" disabled={!!busy || running} onClick={() => void rollbackDigest()}>
          <RotateCcw />撤销上次
        </button>}
        <button className="primary" disabled={!!busy || running} onClick={() => void runDigestNow()}>
          {running ? <LoaderCircle className="spin" /> : <Sparkles />}
          {running ? "更新中…" : "立即更新"}
        </button>
      </div>
    </div>

    <div className="settings-list">
      <div className="settings-row">
        <div>
          <strong>定时检查更新</strong>
          <small>周期性整理已授权的来源。已启用模型整理时，所选资料可能发送给配置的模型。</small>
        </div>
        <div className="settings-ctrl">
          {enabled && <select aria-label="更新频率" className="freq-select" value={intervalHours} disabled={!!busy}
            onChange={e => void configureDigest({ intervalHours: Number(e.target.value) })}>
            <option value={1}>每 1 小时</option>
            <option value={6}>每 6 小时</option>
            <option value={12}>每 12 小时</option>
            <option value={24}>每天一次</option>
          </select>}
          <Toggle checked={enabled} disabled={!!busy} label="定时检查更新"
            onChange={next => void configureDigest({ enabled: next })} />
        </div>
      </div>

      <div className="settings-row">
        <div>
          <strong>同步近期对话进展</strong>
          <small>{portrait.selection.sessions
            ? "关掉后，手动更新画像和定时整理均跳过会话。如需停止本地交接，请到「连接工具」撤销会话授权。"
            : "请先在「连接工具」中允许读取本机会话。"}{portrait.selection.sessions && !portrait.selection.modelSessions && "当前未授权向模型发送会话。"}</small>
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
          <strong>同步刷新已连接工具</strong>
          <small>档案更新后，自动刷新已启用同步的本地规则文件</small>
        </div>
        <Toggle checked={autoSync} disabled={!!busy} label="同步刷新已连接工具"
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
        {digest?.lastSummary || "尚未运行自动更新。你可以点右上角「立即更新」手动执行一次。"}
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
          <small>{time(h.at)} · {h.mode === "ai" ? "AI" : "本地"}</small>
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
          <h2>本地检索与 Hook 预览</h2>
          <p className="muted">输入提问预览相关上下文。耗时仅包括本地检索，不含客户端启动 Hook 的时间。</p>
        </div>
        <button type="button" className="secondary lab-ab-btn" disabled={!!busy} onClick={() => showDialog({ kind: "abtest" })}>
          <FlaskConical />对照盲测
        </button>
      </div>
      <article className="card hub-recall">
        <form className="quick-add" onSubmit={e => { e.preventDefault(); void runRecall(query); }}>
          <input value={query} onChange={e => setQuery(e.target.value)} placeholder="试试：微电网特征工程盲测、ai-operations 审批、接着刚才做…" />
          <button type="submit" className="primary" disabled={recalling || !query.trim()}>
            {recalling ? <LoaderCircle className="spin" /> : <Search />}实时检索
          </button>
        </form>
        <div className="recall-samples">
          {["微电网特征工程盲测", "ai-operations 审批", "接着刚才做", "前端 UI 设计规范"].map(sample => (
            <button key={sample} type="button" className="refine-chip" disabled={recalling}
              onClick={() => void runRecall(sample)}>{sample}</button>
          ))}
        </div>
        {recallRes && <div className="recall-results">
          <div className="recall-meta-bar">
            {typeof recallRes.latencyMs === "number" && <span className="sync-pill synced">{recallRes.latencyMs.toFixed(1)} ms · BM25 + 实体图谱</span>}
            {recallRes.hookMeta?.injectedCapsule && <span className="capsule-branch">命中热现场：{recallRes.hookMeta.injectedCapsule}</span>}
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
                ? `${atomMeta?.short ?? "Wiki"}${hit.project ? ` · ${hit.project}` : ""}`
                : hit.kind === "doc_chunk" ? `无损文档 · ${hit.project}`
                : hit.kind === "playbook" ? `方法论 · ${hit.project}`
                : hit.kind === "continuity" ? "近期进展"
                : hit.kind === "project_card" ? hit.project
                : hit.kind === "global" ? "个人画像"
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

/** A configuration file proves installation only. Ask the user to verify the answer. */
function HandoffGuide() {
  const { liveFeed, tools, busy, scanLiveFeed, openProject, navigate } = useKada();
  const [check, setCheck] = useState<{ source: HotCapsule; since: number }>();
  const [delayed, setDelayed] = useState(false);
  useEffect(() => {
    setDelayed(false);
    if (!check) return;
    const timer = window.setTimeout(() => setDelayed(true), 30_000);
    return () => window.clearTimeout(timer);
  }, [check]);
  if (!tools || !liveFeed) return <p role="status">正在检查工具和最近的项目…</p>;
  const hooks = tools.items.filter(item => item.channels.hooks?.enabled);
  // Keep the original source visible if the receiving tool writes its own session.
  const current = check?.source ?? liveFeed.hotCapsules[0];
  const target = hooks.find(item => item.name !== current?.lastAgent);
  const latest = current && liveFeed.receipts.find(r => r.capsuleId === current.id &&
    r.sourceAgent === current.lastAgent && r.sourceAgent !== r.targetAgent &&
    hooks.some(item => item.name === r.targetAgent) && r.at >= (check?.since ?? current.updatedAt));
  const waiting = !!check && !latest;

  return <section className="card handoff-guide" aria-label="跨工具交接">
    <HandoffSteps current={!target ? 1 : 2} />
    {!target ? <>
      <h2>选择接收进展的工具</h2>
      <p>建议先配置 Codex 和 Claude Code。检查下方的文件和权限后再确认。若工具未被检测到，可展开「其他支持的工具」。</p>
      {!!tools.connectedCount && <p>要自动接力，请为另一个工具开启 Hook。仅使用 MCP 时，需要客户端主动查询进展。</p>}
    </> : <>
      <div className="handoff-heading">
        <h2>{current ? "在另一个工具里试一次" : "留下第一条项目进展"}</h2>
        <button type="button" className="secondary" disabled={!!busy} onClick={() => { setCheck(undefined); void scanLiveFeed(); }}>
          {busy === "live-scan" ? <LoaderCircle className="spin" /> : <RotateCcw />}立即扫描
        </button>
      </div>
      {!current && <p>重启已配置的工具。在一个 Git 仓库改动文件，并在对话里说明下一步。Kada 每 30 秒扫描一次。</p>}
      {current && <>
        <div className="handoff-project">
          <button className="text-btn" type="button" onClick={() => openProject(current.projectPath ?? current.project)}>
            <FolderGit2 />{current.project}<ArrowUpRight />
          </button>
          <span>{current.lastAgent}{current.branch && " · " + current.branch} · {time(current.updatedAt)}</span>
          <code>{current.projectPath}</code>
          {current.dirtyFiles[0] && <code>{current.dirtyFiles[0]}</code>}
          <p>{current.lastOutcome || current.recentRequests.at(-1)}</p>
        </div>
        {!latest && <p>重启 {target.name}，{target.target === "codex" && "输入 /hooks，逐项核对并信任 Kada 的三条命令，"}在上面的仓库新开对话，输入「接着做，先告诉我刚改了什么、下一步是什么」。</p>}
        <div className="handoff-result">
          <div role="status">
            {latest ? <><strong>{time(latest.at)} · {latest.sourceAgent} → {latest.targetAgent}</strong>
              <small>后台已生成交接内容。请在客户端核对回答中的文件和下一步。</small></>
              : waiting && delayed ? <><strong>30 秒内未看到新的跨工具回执</strong>
                <small>请核对仓库路径、Hook 信任和客户端超时提示。离线交接不会生成回执。</small></>
              : waiting ? "正在等待另一个工具的在线 Hook 请求…" : "点击「开始检查」，再到另一个工具提问。"}
          </div>
          {latest && <button type="button" className="secondary" onClick={() => {
            navigate("me");
            requestAnimationFrame(() => document.querySelector(".receipt-box")?.scrollIntoView({ block: "center" }));
          }}>查看回执</button>}
          {(!waiting || delayed) && <button type="button" className={latest ? "secondary" : "primary"}
            onClick={() => setCheck({ source: current, since: Date.now() })}>{latest || waiting ? "重新检查" : "开始检查"}</button>}
        </div>
      </>}
    </>}
  </section>;
}

/** View 4: Unified Single-Switch Tool Directory (1 Tool = 1 Master Switch) */
function ConnectView() {
  const {
    tools, toggleTool, connectAllDetectedTools, portrait,
    syncGlobal, setSyncGlobal, syncProject, setSyncProject, effectiveSyncWorkspace,
    syncOverview, syncAllTargets, showDialog, memory, mcpMounts, toggleMcpMount,
    hookMounts, toggleHookMount, addMemoryImport, removeMemoryImport, busy,
  } = useKada();
  const [importPath, setImportPath] = useState("");
  const [importProvider, setImportProvider] = useState("workbuddy");

  const toolItems = tools?.items ?? [];
  const detectedTools = toolItems.filter(t => t.detected || t.connected);
  const otherTools = toolItems.filter(t => !t.detected && !t.connected);
  const unconnectedDetected = detectedTools.filter(t => !t.connected).length;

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
    void addMemoryImport({ path: trimmed, provider: label, domain: "work" }).then(() => setImportPath(""));
  }

  return <div className="editorial">
    <div className="editorial-header-row">
      <div>
        <h1>连接工具</h1>
        <p className="muted">{portrait.selection.sessions ? "本机交接无需配置 Kada 模型。工具配置可随时撤销。" : "要接力近期对话，请在下方「隐私与数据来源」中勾选读取本机会话并保存。"}</p>
      </div>
      {unconnectedDetected > 0 && <div className="actions">
        <button type="button" className="primary" disabled={!!busy} onClick={() => void connectAllDetectedTools()}>
          {busy === "tool-all" ? <LoaderCircle className="spin" /> : <Check />}
          检查并接入（{unconnectedDetected}）
        </button>
      </div>}
    </div>

    {portrait.selection.sessions && <HandoffGuide />}
    <section className="editorial-section">
      <div className="editorial-section-head">
        <h2>本机已安装工具</h2>
        <span>{tools?.connectedCount ?? 0} / {detectedTools.length} 已配置</span>
      </div>
      <div className="settings-list">
        {detectedTools.map(item => <div key={item.target} className="settings-row">
          <div className="integration-row-main">
            <BrandIcon brand={item.target} size="md" />
            <div className="integration-info">
              <div className="integration-name">
                <strong>{item.name}</strong>
                {item.connected && <span className="sync-pill synced">已配置</span>}
              </div>
              <span className="tool-channel-line">
                {item.connected
                  ? `已配置：${item.activeChannels.join(" · ")}`
                  : `可配置：${item.supportedChannels.join(" · ")}`}
              </span>
              {item.target === "codex" && item.channels.hooks?.enabled && <small>在 Codex 输入 /hooks，检查并信任 Kada 的三项命令后再开新对话。</small>}
              {item.warnings?.map(w => <p role="alert" key={w}>{w}</p>)}
            </div>
          </div>
          <Toggle checked={item.connected} disabled={!!busy} label={item.name}
            onChange={next => void toggleTool(item.target, next)} />
        </div>)}
      </div>
    </section>

    {otherTools.length > 0 && <details className="sources">
      <summary>其他支持的工具（{otherTools.length} 个未检测到）<ChevronDown /></summary>
      <div className="sources-body">
        <div className="settings-list">
          {otherTools.map(item => <div key={item.target} className="settings-row">
            <div className="integration-row-main">
              <BrandIcon brand={item.target} size="md" />
              <div className="integration-info">
                <div className="integration-name">
                  <strong>{item.name}</strong>
                  <span className="sync-pill muted">未检测到</span>
                </div>
                <span className="tool-channel-line">支持：{item.supportedChannels.join(" · ")}</span>
              </div>
            </div>
            <Toggle checked={item.connected} disabled={!!busy} label={item.name}
              onChange={next => void toggleTool(item.target, next)} />
          </div>)}
        </div>
      </div>
    </details>}

    <Consent />

    <details className="sources">
      <summary>高级设置：分通道开关、按项目同步与自定义来源（{sources.length} 个文件）<ChevronDown /></summary>
      <div className="sources-body">
        <article className="card">
          <div className="card-title">
            <h2>按通道细调（Hooks / MCP）</h2>
            <div className="hub-card-actions">
              <button type="button" className="text-btn" disabled={!!busy} onClick={() => showDialog({ kind: "mcp" })}>
                手动 MCP JSON
              </button>
            </div>
          </div>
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
                    {item.mounted && <span className="sync-pill synced">已连接</span>}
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

export function ProfileStage() {
  const { tab, memoryOn, memory, environment, digest, continuity } = useKada();

  const visibleFacts = useMemo(
    () => (memory?.facts ?? []).filter(fact => fact.category !== "environment" && !fact.overview),
    [memory?.facts],
  );
  const globalFacts = useMemo(
    () => visibleFacts.filter(f => f.scope === "global" && (f.domain === "general" || f.domain === "life")),
    [visibleFacts],
  );
  const projectGroups = useMemo(() => {
    const map = new Map<string, Fact[]>();
    for (const f of visibleFacts) {
      if (f.scope !== "project") continue;
      const key = f.project || "未分组项目";
      const list = map.get(key) ?? [];
      list.push(f);
      map.set(key, list);
    }
    return [...map.entries()];
  }, [visibleFacts]);

  const continuityEntries = continuity?.entries ?? [];
  const discoveredRepos = digest?.discoveredRepos ?? [];
  const projectCount = new Set([
    ...projectGroups.map(([k]) => projectKey(projectLabel(k), k)),
    ...continuityEntries.map(recordKey),
    ...discoveredRepos.map(r => projectKey(r.name, r.path)),
  ]).size;
  const agentCount = environment?.agentList?.length ?? environment?.agents ?? 0;

  return <div className="stage-inner profile-content">
    {!memoryOn ? <Consent /> : <>
      {tab === "me" && <PersonaView globalFacts={globalFacts} projectCount={projectCount} agentCount={agentCount} />}
      {tab === "playbooks" && <PlaybooksView />}
      {tab === "projects" && <ProjectsView projectGroups={projectGroups} continuityEntries={continuityEntries} discoveredRepos={discoveredRepos} />}
      {tab === "updates" && <AutoUpdateView />}
      {tab === "connect" && <ConnectView />}
    </>}
  </div>;
}
