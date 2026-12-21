import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, Check, ChevronDown, Eye, EyeOff, Globe, LoaderCircle, RefreshCw, Search, Sparkles, X } from "lucide-react";
import {
  duration, errorText, hour, request, time, usd, type AutomationSpec, type Dream, type Portrait,
  type ProviderModelOption, type ProviderOption, type Quiet, type SyncResult, type TaskView,
} from "./api";
import { useKada, useResource, type Dialog } from "./useKada";

const titles = {
  model: "模型设置", sync: "写回规则", dream: "整理本机记忆", automation: "新建定时任务",
  quiet: "安静时段", cancel: "取消任务", copy: "手动复制", refill: "追加预算", makeup: "补跑一次",
};

function Footer({ children, disabled, danger = false }: { children: ReactNode; disabled?: boolean; danger?: boolean }) {
  const { showDialog, busy } = useKada();
  return <footer className="actions">
    <button type="button" className="secondary" disabled={!!busy} onClick={() => showDialog(null)}>返回</button>
    <button className={danger ? "destructive" : "primary"} type="submit" disabled={!!busy || disabled}>
      {busy ? <LoaderCircle className="spin" /> : <Check />}{children}
    </button>
  </footer>;
}

function splitModelRef(value?: string): { provider: string; modelId: string } {
  if (!value) return { provider: "", modelId: "" };
  const slash = value.indexOf("/");
  return slash > 0 ? { provider: value.slice(0, slash), modelId: value.slice(slash + 1) } : { provider: "", modelId: value };
}

function ModelSettings() {
  const { run, portrait, setPortrait, showDialog, setNotice, busy } = useKada();
  const providers = useMemo<ProviderOption[]>(() => {
    if (portrait.providers?.length) return portrait.providers;
    const grouped = new Map<string, ProviderModelOption[]>();
    for (const full of portrait.models) {
      const { provider, modelId } = splitModelRef(full);
      if (!provider) continue;
      const list = grouped.get(provider) ?? [];
      list.push({ id: modelId, name: modelId });
      grouped.set(provider, list);
    }
    return [...grouped.entries()].map(([id, models]) => ({
      id, name: id, baseUrl: "", defaultBaseUrl: "", hasKey: false, models,
    }));
  }, [portrait.providers, portrait.models]);

  const initial = splitModelRef(portrait.model);
  const [providerId, setProviderId] = useState(() =>
    providers.find(p => p.id === initial.provider)?.id ?? providers[0]?.id ?? "openai");
  const currentProvider = providers.find(p => p.id === providerId) ?? providers[0];
  const [modelId, setModelId] = useState(() =>
    initial.provider === providerId && initial.modelId
      ? initial.modelId
      : (currentProvider?.models[0]?.id ?? ""));
  const [query, setQuery] = useState(() =>
    initial.provider === providerId && initial.modelId
      ? initial.modelId
      : (currentProvider?.models[0]?.id ?? ""));
  const [openList, setOpenList] = useState(false);
  const [searching, setSearching] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [apiKey, setApiKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [customUrlOpen, setCustomUrlOpen] = useState(() =>
    providerId === "custom" || Boolean(portrait.baseUrl && portrait.baseUrl !== currentProvider?.defaultBaseUrl));
  const [baseUrl, setBaseUrl] = useState(() =>
    providerId === initial.provider && portrait.baseUrl
      ? portrait.baseUrl
      : (currentProvider?.baseUrl && currentProvider.baseUrl !== currentProvider.defaultBaseUrl ? currentProvider.baseUrl : ""));
  const [liveByProvider, setLiveByProvider] = useState<Record<string, ProviderModelOption[]>>({});
  const [fetching, setFetching] = useState(false);
  const [fetchInfo, setFetchInfo] = useState("");
  const [fetchError, setFetchError] = useState("");
  const comboRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onOutside(event: MouseEvent) {
      if (!comboRef.current?.contains(event.target as Node)) setOpenList(false);
    }
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, []);

  const mergedModels = useMemo<ProviderModelOption[]>(() => {
    const live = liveByProvider[providerId] ?? [];
    const seen = new Set<string>();
    const out: ProviderModelOption[] = [];
    for (const item of live) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      out.push({ ...item, live: true });
    }
    for (const item of currentProvider?.models ?? []) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      out.push(item);
    }
    return out;
  }, [liveByProvider, providerId, currentProvider]);

  const trimmedQuery = query.trim();
  const filtered = useMemo(() => {
    if (!searching || !trimmedQuery) return mergedModels.slice(0, 80);
    const needle = trimmedQuery.toLowerCase();
    return mergedModels
      .filter(m => m.id.toLowerCase().includes(needle) || m.name.toLowerCase().includes(needle))
      .slice(0, 80);
  }, [mergedModels, searching, trimmedQuery]);

  const hasExact = Boolean(trimmedQuery && mergedModels.some(m => m.id === trimmedQuery));
  const options = useMemo(() => {
    const list: Array<ProviderModelOption & { custom?: boolean }> = [];
    if (searching && trimmedQuery && !hasExact) list.push({ id: trimmedQuery, name: `直接使用模型 ID：${trimmedQuery}`, custom: true });
    list.push(...filtered);
    return list;
  }, [searching, trimmedQuery, hasExact, filtered]);

  function selectProvider(nextId: string) {
    setProviderId(nextId);
    const next = providers.find(p => p.id === nextId);
    const nextFirst = liveByProvider[nextId]?.[0]?.id ?? next?.models[0]?.id ?? "";
    const restored = nextId === initial.provider && initial.modelId ? initial.modelId : nextFirst;
    setModelId(restored);
    setQuery(restored);
    const savedOverride = next && next.baseUrl && next.baseUrl !== next.defaultBaseUrl ? next.baseUrl : "";
    setBaseUrl(savedOverride);
    setCustomUrlOpen(nextId === "custom" || Boolean(savedOverride));
    setFetchInfo("");
    setFetchError("");
    setSearching(false);
    setOpenList(false);
  }

  function pickModel(id: string) {
    setModelId(id);
    setQuery(id);
    setSearching(false);
    setOpenList(false);
  }

  async function fetchLiveModels() {
    if (fetching) return;
    setFetching(true);
    setFetchError("");
    setFetchInfo("");
    try {
      const result = await request<{ models: Array<{ id: string; name: string }> }>("portrait", {
        action: "fetch_models",
        provider: providerId,
        apiKey: apiKey.trim() || undefined,
        baseUrl: (customUrlOpen || providerId === "custom") ? baseUrl.trim() || undefined : undefined,
      });
      const fetched = result.models.map(m => ({ ...m, live: true }));
      setLiveByProvider(prev => ({ ...prev, [providerId]: fetched }));
      setFetchInfo(`已从接口拉取 ${fetched.length} 个最新模型`);
      setOpenList(true);
      setActiveIndex(0);
      if (!modelId && fetched[0]) {
        setModelId(fetched[0].id);
        setQuery(fetched[0].id);
      }
    } catch (e) {
      setFetchError(errorText(e));
    } finally {
      setFetching(false);
    }
  }

  const isLocalCustom = /^(?:http:\/\/)(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:\/|$)/i.test(baseUrl.trim());
  const effectiveModelId = (modelId || trimmedQuery).trim();
  const canSubmit = Boolean(
    providerId &&
    effectiveModelId &&
    (providerId !== "custom" || baseUrl.trim()) &&
    (apiKey.trim() || currentProvider?.hasKey || isLocalCustom)
  );

  return <form className="model-settings" onSubmit={event => {
    event.preventDefault();
    if (!canSubmit) return;
    void run("test", async () => {
      setPortrait(await request<Portrait>("portrait", {
        action: "test",
        provider: providerId,
        modelId: effectiveModelId,
        apiKey: apiKey.trim() || undefined,
        baseUrl: (customUrlOpen || providerId === "custom") ? baseUrl.trim() || undefined : undefined,
      }));
      showDialog(null);
      setNotice(`已连接 ${providerId}/${effectiveModelId}`);
    });
  }}>
    <div className="field">
      <span>服务提供商</span>
      <div className="provider-chips" role="radiogroup" aria-label="服务提供商">
        {providers.map(p => <button key={p.id} type="button" role="radio" aria-checked={p.id === providerId}
          className={"provider-chip" + (p.id === providerId ? " active" : "")}
          onClick={() => selectProvider(p.id)}>
          {p.hasKey && <i className="dot completed" aria-hidden="true" />}
          <span>{p.name}</span>
        </button>)}
      </div>
    </div>

    {(providerId === "custom" || customUrlOpen) ? <label className="field">
      <div className="field-head">
        <span>接口地址</span>
        {providerId !== "custom" && <button type="button" className="text-btn" onClick={() => { setCustomUrlOpen(false); setBaseUrl(""); }}>恢复默认</button>}
      </div>
      <input className="mono" value={baseUrl} onChange={e => setBaseUrl(e.target.value)}
        placeholder={currentProvider?.defaultBaseUrl || "https://api.site/v1"}
        autoComplete="off" spellCheck={false} required={providerId === "custom"} />
    </label> : <div className="inline-toggle">
      <button type="button" className="text-btn" onClick={() => setCustomUrlOpen(true)}>
        <Globe />自定义接口地址
      </button>
    </div>}

    <div className="field">
      <div className="field-head">
        <span>API Key</span>
        {currentProvider?.hasKey && <small className="saved-key">已保存</small>}
      </div>
      <div className="input-wrap">
        <input name="apiKey" value={apiKey} onChange={e => setApiKey(e.target.value)}
          placeholder={currentProvider?.hasKey ? "留空沿用已保存密钥，或输入新密钥" : (isLocalCustom ? "本机服务可留空" : "输入 API Key")}
          type={showKey ? "text" : "password"} autoComplete="off" spellCheck={false} maxLength={4096} />
        <button type="button" className="icon input-end" aria-label={showKey ? "隐藏密钥" : "显示密钥"} onClick={() => setShowKey(s => !s)}>
          {showKey ? <EyeOff /> : <Eye />}
        </button>
      </div>
    </div>

    <div className="field" ref={comboRef}>
      <div className="field-head">
        <span>对话模型</span>
        <button type="button" className="text-btn" disabled={fetching || !!busy} onClick={() => void fetchLiveModels()}>
          <RefreshCw className={fetching ? "spin" : ""} />刷新列表
        </button>
      </div>
      <div className="combo">
        <div className="combo-input">
          <Search className="combo-lead" />
          <input id="model-combobox" role="combobox" aria-expanded={openList} aria-controls="model-listbox"
            aria-autocomplete="list" className="mono" value={query}
            placeholder="搜索或直接输入任意模型 ID"
            autoComplete="off" spellCheck={false}
            onFocus={() => { setSearching(false); setOpenList(true); setActiveIndex(0); }}
            onChange={e => { setQuery(e.target.value); setModelId(e.target.value.trim()); setSearching(true); setOpenList(true); setActiveIndex(0); }}
            onKeyDown={e => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setOpenList(true);
                setActiveIndex(i => Math.min(Math.max(options.length - 1, 0), i + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActiveIndex(i => Math.max(0, i - 1));
              } else if (e.key === "Enter" && openList && options[activeIndex]) {
                e.preventDefault();
                pickModel(options[activeIndex]!.id);
              } else if (e.key === "Escape" && openList) {
                e.preventDefault();
                e.stopPropagation();
                setOpenList(false);
              }
            }} />
          <button type="button" className="icon combo-toggle" aria-label="展开模型列表" onClick={() => { setSearching(false); setOpenList(o => !o); }}>
            <ChevronDown className={openList ? "rotated" : ""} />
          </button>
        </div>
        {openList && <div id="model-listbox" role="listbox" className="combo-menu">
          {options.length ? options.map((opt, idx) => <button key={opt.id + (opt.custom ? ":custom" : "")}
            type="button" role="option" aria-selected={opt.id === effectiveModelId}
            className={"combo-option" + (idx === activeIndex ? " highlighted" : "") + (opt.id === effectiveModelId ? " selected" : "")}
            onMouseEnter={() => setActiveIndex(idx)}
            onClick={() => pickModel(opt.id)}>
            <div className="combo-main">
              <span className="combo-name">{opt.custom ? opt.name : (opt.name !== opt.id ? opt.name : opt.id)}</span>
              {!opt.custom && opt.name !== opt.id && <span className="mono combo-id">{opt.id}</span>}
            </div>
            <div className="combo-tags">
              {opt.live && <span className="mini-badge live">实时</span>}
              {opt.reasoning && <span className="mini-badge"><Sparkles />推理</span>}
              {opt.id === effectiveModelId && <Check className="combo-check" />}
            </div>
          </button>) : <div className="combo-empty">请填写密钥并点击「刷新列表」，或直接输入模型 ID。</div>}
        </div>}
      </div>
      {fetchInfo && <small className="fetch-ok">{fetchInfo}</small>}
      {fetchError && <p className="error-text" role="alert">{fetchError}</p>}
    </div>

    <Footer disabled={!canSubmit}>保存</Footer>
  </form>;
}

const syncVerbs = { create: "新建文件", append: "添加规则", update: "更新规则", unchanged: "已是最新", removed: "移除规则", absent: "未找到 Kada 规则" };

function RuleSync({ initialUndo }: { initialUndo: boolean }) {
  const { workspace, run, showDialog, setNotice } = useKada();
  const [target, setTarget] = useState("codex");
  const [global, setGlobal] = useState(false);
  const [includeHandoffs, include] = useState(false);
  const [undo, setUndo] = useState(initialUndo);
  const args = { target, workspace: global ? undefined : workspace, includeHandoffs: includeHandoffs && !undo && !global, undo };
  const snapshot = useResource(JSON.stringify(args), 0, () => request<SyncResult>("environment/sync", { ...args, confirmed: false }));
  const preview = snapshot?.value;
  return <form onSubmit={event => {
    event.preventDefault();
    if (!preview) return;
    void run("sync", async () => {
      const result = await request<SyncResult>("environment/sync", { ...args, confirmed: true });
      showDialog(null);
      setNotice(result.applied ? (undo ? "已移除 Kada 写回的规则" : "已写回规则") : syncVerbs[result.action]);
    });
  }}>
    <div className="fields">
      <label className="field">目标
        <select value={target} onChange={e => setTarget(e.target.value)}>
          <option value="codex">Codex</option><option value="claude">Claude Code</option>
          <option value="gemini">Gemini</option><option value="antigravity">Antigravity</option>
        </select>
      </label>
      <label className="field">范围
        <select value={global ? "global" : "project"} onChange={e => setGlobal(e.target.value === "global")}>
          <option value="project">当前项目</option><option value="global">全局</option>
        </select>
      </label>
    </div>
    <label className="choice"><input type="checkbox" checked={undo} onChange={e => setUndo(e.target.checked)} />撤销写回，移除 Kada 管理的规则段</label>
    {!global && !undo && <label className="choice"><input type="checkbox" checked={includeHandoffs} onChange={e => include(e.target.checked)} />包含项目交接</label>}
    {snapshot?.error ? <p className="error-text">{snapshot.error}</p> : preview ? <div className="preview">
      <h3>预览 · {syncVerbs[preview.action]}</h3><code>{preview.file}</code>
      {preview.notice && <p>{undo ? preview.notice.split("。")[0] + "。" : "只写入下方的 Kada 规则段，保留你原有的内容。"}</p>}
      {preview.block && <pre>{preview.block}</pre>}
    </div> : <p role="status">正在预览…</p>}
    <Footer danger={undo} disabled={!preview || ["absent", "unchanged"].includes(preview.action)}>{undo ? "确认撤销" : "确认写回"}</Footer>
  </form>;
}

function DreamPreview() {
  const { workspace, run, showDialog, setNotice } = useKada();
  const args = { workspace, force: true };
  const snapshot = useResource(workspace, 0, () => request<Dream>("environment/dream", { ...args, confirmed: false }));
  const preview = snapshot?.value;
  return <form onSubmit={event => {
    event.preventDefault();
    if (!preview) return;
    void run("dream", async () => {
      const result = await request<Dream>("environment/dream", { ...args, confirmed: true });
      showDialog(null);
      setNotice(result.reason || "已完成本机整理，生成 " + result.proposed + " 条待确认提议");
    });
  }}>
    <p>仅在本机检查重复、过时或相互冲突的记忆。确认后会保存报告，记忆变更需要另行审批。</p>
    {snapshot?.error ? <p className="error-text">{snapshot.error}</p> : preview ? <div className="preview">
      <h3>已检查 {preview.scannedActive} 条记忆，预计生成 {preview.proposed} 条提议</h3>
      {preview.findings.length ? <ul>{preview.findings.map((item, i) => <li key={i}>{item.summary}</li>)}</ul> :
        <p>{preview.reason || "没有需要处理的问题。"}</p>}
      <code>{preview.reportPath}</code>
    </div> : <p role="status">正在检查记忆…</p>}
    <Footer disabled={!preview || preview.skipped}>确认整理</Footer>
  </form>;
}

function QuietHours() {
  const { inbox, run, showDialog, setNotice } = useKada();
  const settings = inbox!.settings;
  const [quiet, setQuiet] = useState<Quiet>(settings.quiet);
  return <form onSubmit={event => {
    event.preventDefault();
    void run("quiet", async () => {
      await request("inbox", { action: "settings", quiet });
      showDialog(null);
      setNotice("已更新安静时段");
    });
  }}>
    <label className="choice"><input type="checkbox" checked={quiet.enabled} onChange={e => setQuiet({ ...quiet, enabled: e.target.checked })} />在指定时段暂停通知</label>
    <div className="fields">
      {(["start", "end"] as const).map(key => <label className="field" key={key}>{key === "start" ? "开始" : "结束"}
        <select disabled={!quiet.enabled} value={quiet[key]} onChange={e => setQuiet({ ...quiet, [key]: Number(e.target.value) })}>
          {Array.from({ length: 24 }, (_, i) => <option key={i} value={i}>{hour(i)}</option>)}
        </select>
      </label>)}
    </div>
    <p>{settings.timezone}　消息仍会送达收件箱。{quiet.enabled && quiet.start === quiet.end && "开始和结束相同时全天静音。"}</p>
    <Footer>保存设置</Footer>
  </form>;
}

function firstRun(night: boolean) {
  const date = new Date(Date.now() + 10 * 60000);
  if (night) {
    date.setHours(23, 0, 0, 0);
    if (date.getTime() <= Date.now()) date.setDate(date.getDate() + 1);
  }
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
const kinds = { reminder: "定时提醒", dream: "夜间整理", goal: "定时执行任务" };

function CreateAutomation() {
  const { meta, portrait, workspace, memoryOn, run, showDialog, setNotice } = useKada();
  const [kind, setKind] = useState<AutomationSpec["kind"]>("reminder");
  const [objective, setObjective] = useState("");
  const [at, setAt] = useState(() => firstRun(false));
  const [days, setDays] = useState(0);
  const [count, setCount] = useState(7);
  const [preview, setPreview] = useState<AutomationSpec>();
  const [validation, setValidation] = useState("");
  const needsModel = kind === "goal" && !portrait.model;
  const needsMemory = kind === "dream" && !memoryOn;
  function selectKind(value: AutomationSpec["kind"]) {
    setKind(value);
    setAt(firstRun(value === "dream"));
    setDays(value === "dream" ? 1 : 0);
    setValidation("");
  }
  return <form onSubmit={event => {
    event.preventDefault();
    const start = new Date(at).getTime();
    if (!Number.isFinite(start) || start <= Date.now() || start > Date.now() + 366 * 86400000) {
      setValidation("请将首次运行时间设在未来一年内。");
      setPreview(undefined);
      return;
    }
    setValidation("");
    if (!preview) {
      const [provider, ...parts] = (portrait.model || "").split("/");
      setPreview({
        key: crypto.randomUUID(), kind, objective: kind === "dream" ? "夜间整理本机记忆" : objective.trim(),
        at: start, intervalMs: (days || 1) * 86400000, maxOccurrences: days ? count : 1,
        maxRunsPerDay: 1, runTimeoutMs: Math.min(86400000, Math.max(100, meta.maxDurationMs)), missed: "latest",
        model: kind === "goal" ? { provider: provider!, modelId: parts.join("/") } : undefined,
      });
      return;
    }
    void run("automation", async () => {
      await request("automations", { confirmed: true, workspace, spec: preview });
      showDialog(null);
      setNotice("已创建" + kinds[kind]);
    });
  }}>
    {preview ? <>
      <div className="preview">
        <h3>{kinds[kind]} · {time(preview.at)}</h3>
        <p>{preview.objective}</p>
        <code>{workspace}</code>
        <p>{days ? "每 " + days + " 天，共 " + count + " 次" : "仅一次"}，每个 UTC 日最多运行一次。错过时只执行最近一次。</p>
        {kind === "goal" ? <p>将授权 {portrait.model} 在上述目录中按目标执行任务。每次时限 {duration(preview.runTimeoutMs)}，累计预算上限 {usd(meta.maxEstimatedCostUsd)}。</p> :
          <p>在本机运行，不调用模型。{kind === "dream" && "整理提议需你确认后生效。"}</p>}
      </div>
      <button type="button" onClick={() => setPreview(undefined)}><ArrowLeft />返回修改</button>
      <Footer>确认创建</Footer>
    </> : <>
      <label className="field">类型
        <select value={kind} onChange={e => selectKind(e.target.value as AutomationSpec["kind"])}>
          {Object.entries(kinds).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select>
      </label>
      {kind !== "dream" && <label className="field">{kind === "goal" ? "任务目标" : "提醒内容"}
        <textarea value={objective} onChange={e => setObjective(e.target.value)} required rows={2} maxLength={2000} />
      </label>}
      <label className="field">首次运行时间（本地）
        <input type="datetime-local" value={at} onChange={e => setAt(e.target.value)} required />
      </label>
      <div className="fields">
        <label className="field">重复
          <select value={days} onChange={e => setDays(Number(e.target.value))}>
            <option value={0}>仅一次</option><option value={1}>每天</option><option value={7}>每周</option>
          </select>
        </label>
        {!!days && <label className="field">次数<input type="number" min={1} max={10000} value={count || ""} required onChange={e => setCount(Number(e.target.value))} /></label>}
      </div>
      {needsModel && <p className="note">请先在模型设置中配置模型。</p>}
      {needsMemory && <p className="note">请先在「我的画像」中启用本机记忆。</p>}
      {validation && <p className="error-text">{validation}</p>}
      <Footer disabled={needsModel || needsMemory || (kind !== "dream" && !objective.trim())}>预览</Footer>
    </>}
  </form>;
}

function ConfirmTask({ kind, task, eventKey }: { kind: "cancel" | "refill" | "makeup"; task: TaskView; eventKey?: string }) {
  const { run, showDialog, setNotice } = useKada();
  const grant = task.resumeBudget;
  return <form onSubmit={event => {
    event.preventDefault();
    void run(kind, async () => {
      if (kind === "makeup") await request("automations/makeup", { id: task.id, eventKey, confirmed: true });
      else if (kind === "refill") await request("tasks/" + task.id + "/resume", { refill: true });
      else await request("tasks/" + task.id + "/cancel", {});
      showDialog(null);
      setNotice({ cancel: "已取消任务", refill: "已追加预算并继续任务", makeup: "已提交补跑请求" }[kind]);
    });
  }}>
    <div className="preview"><h3>{task.objective}</h3><code>{task.workspace}</code></div>
    {kind === "cancel" ? <p>取消后无法恢复。已有文件和历史记录会保留。</p> :
      kind === "makeup" ? <p>只补跑所选的这一次。执行范围、权限和累计费用上限保持不变。</p> :
      <p>将追加 {duration(grant.maxDurationMs)} 的执行时间
        {grant.maxEstimatedCostUsd != null && "、" + usd(grant.maxEstimatedCostUsd) + " 的费用额度"}
        {grant.maxTotalTokens != null && "、" + grant.maxTotalTokens.toLocaleString() + " tokens"}，并立即继续。</p>}
    <Footer danger={kind === "cancel"}>{kind === "cancel" ? "确认取消任务" : kind === "makeup" ? "确认补跑" : "追加并继续"}</Footer>
  </form>;
}

function Contents({ dialog }: { dialog: Dialog }) {
  switch (dialog.kind) {
    case "model": return <ModelSettings />;
    case "sync": return <RuleSync initialUndo={dialog.undo} />;
    case "dream": return <DreamPreview />;
    case "quiet": return <QuietHours />;
    case "automation": return <CreateAutomation />;
    case "copy": return <>
      <p>无法访问剪贴板，请选中下方内容并按 Ctrl + C。</p>
      <textarea aria-label="复制内容" rows={8} readOnly value={dialog.text} onFocus={e => e.target.select()} />
    </>;
    case "cancel": case "refill": case "makeup": return <ConfirmTask {...dialog} />;
  }
}

export function Dialogs({ dialog }: { dialog: Dialog }) {
  const ref = useRef<HTMLDialogElement>(null);
  const { showDialog, busy, error } = useKada();
  useEffect(() => {
    const node = ref.current!;
    node.showModal();
    node.querySelector<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>("input:not(:disabled), select, textarea")?.focus();
    return () => node.close();
  }, []);
  return <dialog ref={ref} aria-labelledby="dialog-title" onCancel={e => { e.preventDefault(); if (!busy) showDialog(null); }}
    onClick={e => { if (!busy && e.target === ref.current) showDialog(null); }}>
    <div className="dialog-body">
      <header><h2 id="dialog-title">{titles[dialog.kind]}</h2>
        <button className="icon" disabled={!!busy} aria-label="关闭弹窗" onClick={() => showDialog(null)}><X /></button>
      </header>
      <Contents dialog={dialog} />
      {error && <p className="error-text" role="alert">{error}</p>}
    </div>
  </dialog>;
}
