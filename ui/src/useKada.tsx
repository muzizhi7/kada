import { projectIndex } from "./project-data";
import { readRoute, routeHash, type Tab } from "./navigation";
import { createContext, useContext, useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  errorText, loadMemory, request, workspaceQuery,
  type AtomKind, type ContinuityData, type Demo, type DigestStatus, type DossiersStatus, type Environment, type HookMountStatus, type Inbox, type LiveFeedStatus, type McpMountStatus, type MemoryAction, type MemoryWikiStatus, type Meta, type PlaybookStoreData, type PlaybookTopic, type Portrait, type SyncOverview, type Task, type TaskView, type Transcript, type UnifiedToolsStatus,
} from "./api";

export type { Tab };
export type Dialog =
  | { kind: "workspace" | "history" }
  | { kind: "handoff"; id?: string; agentName?: string }
  | { kind: "tools"; items: UnifiedToolsStatus["items"]; connect: boolean; channel?: "hooks" | "mcp" }
  | { kind: "model" | "dream" | "automation" | "quiet" | "mcp" | "onboarding" | "abtest" }
  | { kind: "sync"; undo: boolean; target?: string; global?: boolean; projectWorkspace?: string }
  | { kind: "copy"; text: string }
  | { kind: "cancel" | "refill"; task: TaskView }
  | { kind: "makeup"; task: TaskView; eventKey: string };

const mobile = matchMedia("(max-width: 760px)");
function observeViewport(change: () => void) {
  mobile.addEventListener("change", change);
  return () => mobile.removeEventListener("change", change);
}

// Retain the last snapshot on refresh, but never show data from a different workspace or task.
export function useResource<T>(key: string, revision: number | string, load: () => Promise<T>, interval?: number) {
  const [snapshot, setSnapshot] = useState<{ key: string; value?: T; error?: string }>();
  const read = useEffectEvent(load);
  useEffect(() => {
    if (!key) return;
    let stopped = false, running = false, timer: number | undefined;
    async function refresh() {
      if (running || stopped) return;
      window.clearTimeout(timer);
      running = true;
      try {
        const value = await read();
        if (!stopped) setSnapshot({ key, value });
      } catch (error) {
        if (!stopped) setSnapshot(last => ({ key, value: last?.key === key ? last.value : undefined, error: errorText(error) }));
      } finally {
        running = false;
        if (interval && !stopped) timer = window.setTimeout(onVisible, interval);
      }
    }
    function onVisible() { if (!document.hidden) void refresh(); }
    void refresh();
    if (interval) document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [key, revision, interval]);
  return snapshot?.key === key ? snapshot : undefined;
}

export function useController(meta: Meta, initialPortrait: Portrait) {
  const narrow = useSyncExternalStore(observeViewport, () => mobile.matches);
  const [collapsed, setCollapsed] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [tab, setTab] = useState(() => readRoute(location.hash).tab);
  const [selectedProject, setSelectedProject] = useState(() => readRoute(location.hash).selectedProject);
  const [workspace, setWorkspace] = useState(meta.defaultWorkspace);
  const [portrait, setPortrait] = useState(initialPortrait);
  // The popover can grant access while this window is already open.
  useEffect(() => {
    let current = true;
    function checkAccess() {
      void request<Portrait>("portrait").then(next => {
        if (current && (next.decision !== portrait.decision || JSON.stringify(next.selection) !== JSON.stringify(portrait.selection))) {
          setPortrait(next);
        }
      }).catch(() => {});
    }
    window.addEventListener("focus", checkAccess);
    return () => { current = false; window.removeEventListener("focus", checkAccess); };
  }, [portrait]);
  const [trialAgent, setTrialAgent] = useState("");
  const [syncGlobal, setSyncGlobal] = useState(true);
  const [syncProject, setSyncProject] = useState("");
  const [selection, setSelection] = useState<Task | null>(null);
  const [demo, setDemo] = useState<Demo | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(() => location.hash === "#model" ? { kind: "model" } : null);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState("");
  const locked = useRef(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [handoff, setHandoff] = useState<{ id: string; project: string; path: string; previous: string }>();
  const activeHandoff = !selection && handoff?.path === workspace ? handoff : undefined;
  const draftKey = selection?.id ?? (activeHandoff ? "handoff:" + activeHandoff.id : "new:" + workspace);
  const draft = drafts[draftKey] ?? "";
  const setDraft = (text: string) => setDrafts(last => ({ ...last, [draftKey]: text }));
  const expanded = narrow ? drawer : !collapsed;
  const memoryOn = portrait.decision === "allowed";
  const sessionsOn = memoryOn && portrait.selection.sessions;
  const historyKey = JSON.stringify([sessionsOn, portrait.selection.history, portrait.selection.historyRange]);
  useEffect(() => {
    if (!sessionsOn && handoff) discardHandoff();
  }, [sessionsOn, handoff]);

  const tasks = useResource("tasks", revision, () => request<Task[]>("tasks"), 15000);
  const inbox = useResource("inbox", revision, () => request<Inbox>("inbox"), 15000);
  const environment = useResource("environment", revision, () => request<Environment>("environment"));
  const memory = useResource(memoryOn ? workspace : "", revision, () => loadMemory(workspace), 30000);
  const preferences = memory?.value?.facts.filter(f => f.scope === "global" && (f.domain === "general" || f.domain === "life")
    && f.category !== "environment" && !f.overview);
  const digest = useResource(memoryOn ? "digest" : "", revision, () => request<DigestStatus>("environment/digest"), 30000);
  const continuity = useResource(memoryOn ? "continuity" : "", revision, () => request<ContinuityData>("environment/continuity"), 30000);
  const playbooks = useResource(memoryOn ? "playbooks" : "", revision, () => request<PlaybookStoreData>("environment/playbooks"), 30000);
  const wiki = useResource(memoryOn ? "wiki" + historyKey : "", revision, () => request<MemoryWikiStatus>("environment/wiki"), 30000);
  const mcpMounts = useResource(memoryOn ? "mcp-mounts" : "", revision, () => request<{ items: McpMountStatus[] }>("environment/mcp-status"), 30000);
  const hookMounts = useResource(memoryOn ? "hook-mounts" : "", revision, () => request<{ items: HookMountStatus[] }>("environment/hooks-status"), 30000);
  const tools = useResource(memoryOn ? "tools" : "", revision, () => request<UnifiedToolsStatus>("environment/tools"), 30000);
  const liveFeed = useResource(sessionsOn ? "live-feed" + historyKey : "", revision, () => request<LiveFeedStatus>("environment/live-feed"), tab === "connect" || dialog?.kind === "handoff" ? 3000 : 15000);
  const dossiers = useResource(memoryOn ? "dossiers" : "", revision, () => request<DossiersStatus>("environment/dossiers"), 30000);
  const projects = useMemo(() => projectIndex({
    capsules: liveFeed?.value?.hotCapsules, repos: dossiers?.value?.repos, atoms: wiki?.value?.atoms,
    pages: wiki?.value?.pages, entries: continuity?.value?.entries, discovered: digest?.value?.discoveredRepos,
    facts: memory?.value?.facts,
  }), [liveFeed?.value, dossiers?.value, wiki?.value, continuity?.value, digest?.value, memory?.value]);
  const projectsLoading = memoryOn && (!dossiers || !wiki || !continuity || !digest || (!!workspace && !memory) || (sessionsOn && !liveFeed));
  const projectsError = dossiers?.error || wiki?.error || continuity?.error || digest?.error || liveFeed?.error || memory?.error;
  const capsuleId = selectedProject.startsWith("capsule:") ? selectedProject.slice(8) :
    projects.find(p => p.id === selectedProject || p.path === selectedProject)?.capsule?.id;
  const hash = routeHash(tab, capsuleId, dialog?.kind === "model");
  useEffect(() => {
    if (location.hash !== hash) history.replaceState(history.state, "", hash);
  }, [hash]);
  const effectiveSyncWorkspace = syncProject || workspace;
  const syncStatus = useResource(
    memoryOn ? `${effectiveSyncWorkspace}|${syncGlobal ? "global" : "project"}` : "",
    revision,
    () => request<SyncOverview>("environment/sync-status" + workspaceQuery(effectiveSyncWorkspace) + (syncGlobal ? "&global=1" : "")),
    30000,
  );
  useEffect(() => {
    if (portrait.state !== "running") return;
    let active = true;
    const poll = window.setInterval(() => {
      if (document.hidden) return;
      void request<Portrait>("portrait").then(async next => {
        if (!active) return;
        setPortrait(next);
        if (next.state === "ready") {
          const acked = await request<Portrait>("portrait", { action: "ack" }).catch(() => next);
          if (!active) return;
          setPortrait(acked);
          setRevision(i => i + 1);
          setNotice("我的偏好已整理完成");
        } else if (next.state === "failed" && next.error) {
          setError(next.error);
        }
      }).catch(() => {});
    }, 1500);
    return () => { active = false; window.clearInterval(poll); };
  }, [portrait.state]);
  const id = selection?.id ?? "";
  const view = useResource(id, revision, () => request<TaskView>("tasks/" + id + "/view"),
    ["running", "pending", "verifying"].includes(tasks?.value?.find(t => t.id === id)?.status ?? selection?.status ?? "") ? 1800 : 6000);
  const task = view?.value;
  const transcript = useResource(task && !task.automation ? id : "",
    [revision, task?.status, task?.reply?.timestamp].join("/"), () => request<Transcript>("tasks/" + id));

  useEffect(() => { setDrawer(false); }, [narrow]);
  const onShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (dialog || event.altKey || !(event.ctrlKey || event.metaKey)) return;
    const key = event.key.toLowerCase();
    if (key === "b") {
      event.preventDefault();
      if (narrow) setDrawer(d => !d);
      else setCollapsed(c => !c);
    } else if (key === "k" && event.shiftKey) {
      event.preventDefault();
      openTask(null);
    } else if (key === "k" && !event.shiftKey) {
      event.preventDefault();
      navigate("projects");
    }
  });
  useEffect(() => {
    window.addEventListener("keydown", onShortcut);
    return () => window.removeEventListener("keydown", onShortcut);
  }, []);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 3200);
    return () => window.clearTimeout(timer);
  }, [notice]);

  function navigate(next: Tab) {
    setTab(next);
    setDrawer(false);
    setError("");
    setNotice("");
  }
  function openProject(name: string) {
    setSelectedProject(name);
    navigate("projects");
  }
  function openTask(item: Task | null) {
    setSelection(item);
    setDemo(null);
    if (item) setWorkspace(item.workspace);
    else if (handoff) setWorkspace(handoff.path);
    navigate("chat");
    requestAnimationFrame(() => document.getElementById("message")?.focus());
  }
  function discardHandoff() {
    if (!handoff) return;
    if (activeHandoff) setWorkspace(handoff.previous);
    setDrafts(last => {
      const next = { ...last };
      delete next["handoff:" + handoff.id];
      return next;
    });
    setHandoff(undefined);
  }
  function prepareHandoff(id: string) {
    if (!sessionsOn || busy) return;
    if (handoff) {
      showDialog(null);
      openTask(null);
      setNotice("请先发送或移除已有的交接草稿。");
      return;
    }
    void run("prepare-handoff", async () => {
      // Recheck the grant and fetch the current project before preparing any text.
      const { hotCapsules } = await request<LiveFeedStatus>("environment/live-feed");
      const source = hotCapsules.find(c => c.id === id);
      if (!source?.projectPath) {
        setPortrait(await request<Portrait>("portrait"));
        setError("未找到有效的项目路径，请重新扫描并核对授权。");
        return;
      }
      const path = source.projectPath;
      const text = [
        "接续 " + source.project,
        "来自 " + source.lastAgent + " 的项目记录：",
        source.branch && "分支：" + source.branch,
        source.dirtyFiles.length && "未提交：" + source.dirtyFiles.join("、"),
        source.lastOutcome ? "上次进展：" + source.lastOutcome : source.recentRequests.length ? "上次请求：" + source.recentRequests.at(-1) : "",
        "请原文摘录已有进展和下一步，保留文件路径和测试名称。",
      ].filter(Boolean).join("\n");
      setHandoff({ id, project: source.project, path, previous: workspace });
      setDrafts(last => ({ ...last, ["handoff:" + id]: text }));
      setWorkspace(path);
      showDialog(null);
      openTask(null);
    }, false);
  }
  function changeWorkspace(path: string) {
    if (!path.trim() || path.trim() === workspace) return;
    setWorkspace(path.trim());
    setSelection(null);
    setDemo(null);
    if (selection) setNotice("工作目录已切换，将在新对话中使用。");
  }

  function showDialog(next: Dialog | null) {
    setDialog(next);
    setError("");
    if (next) setNotice("");
    setDrawer(false);
  }
  const reload = () => setRevision(i => i + 1);
  async function run(name: string, operation: () => Promise<void>, refresh = true) {
    if (locked.current) return false;
    locked.current = true;
    setBusy(name);
    setError("");
    setNotice("");
    try {
      await operation();
      if (refresh) reload();
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    } finally {
      setBusy("");
      locked.current = false;
    }
  }
  async function copy(text: string, message = "已复制路径") {
    try {
      await navigator.clipboard.writeText(text);
      setNotice(message);
      return true;
    } catch {
      showDialog({ kind: "copy", text });
      return false;
    }
  }
  function copyProfile(project?: string, topic?: PlaybookTopic) {
    if (!memoryOn) return navigate("me");
    const params = new URLSearchParams();
    if (typeof project === "string" && project.trim()) params.set("project", project.trim());
    if (topic) params.set("topic", topic);
    const qs = params.toString() ? "?" + params.toString() : "";
    const topicNames: Record<PlaybookTopic, string> = {
      ui_design: "前端与 UI 习惯",
      tech_stack: "技术栈与架构习惯",
      ai_workflow: "AI 协作习惯",
      engineering: "工程与验收习惯",
    };
    void run("copy", async () => {
      const pack = await request<{ text: string; itemCount: number; bytes: number }>("environment/quick-copy" + qs);
      const kb = (pack.bytes / 1024).toFixed(1);
      const label = topic ? `「${topicNames[topic]}」`
        : typeof project === "string" && project.trim() ? `「${project.trim()}」上下文`
        : "个人介绍";
      await copy(pack.text, `已复制${label}（${kb} KB），可直接粘贴到任意对话`);
    }, false);
  }
  function addPlaybookBullet(topic: PlaybookTopic, kind: "practices" | "avoid", text: string) {
    return run("pb-add", async () => {
      await request("environment/playbooks", { action: "add", topic, kind, text });
      setNotice(kind === "practices" ? "已补充到常用做法" : "已补充到明确避免");
    });
  }
  function removePlaybookBullet(topic: PlaybookTopic, kind: "practices" | "avoid", index: number) {
    return run("pb-rm", async () => {
      await request("environment/playbooks", { action: "remove", topic, kind, index });
      setNotice("已移除该条内容");
    });
  }
  function addWikiAtom(input: { project: string; projectPath?: string; kind: AtomKind; title: string; content: string }) {
    return run("wiki-add", async () => {
      await request("environment/wiki", { action: "add_atom", ...input });
      setNotice("已保存到项目资料");
    });
  }
  function removeWikiAtom(id: string) {
    return run("wiki-rm", async () => {
      await request("environment/wiki", { action: "remove_atom", id });
      setNotice("已移除该条项目知识");
    });
  }
  function manageMemory(action: MemoryAction) {
    return run("memory", async () => {
      await request("environment/memory", action);
      const messages: Record<MemoryAction["action"], string> = {
        add: "已添加到我的偏好",
        promote: "已设为通用偏好",
        approve: "已采纳记忆建议",
        reject: "已忽略建议",
        forget: "已忘记，可撤销",
        edit: "记忆已更新",
        undo: "已撤销上一次记忆操作",
        revoke: "已吊销 MCP 连接",
      };
      setNotice(messages[action.action]);
    });
  }
  function configureDigest(patch: Partial<Pick<DigestStatus, "enabled" | "intervalHours" | "useAi" | "includeSessions" | "autoApply" | "autoSync">>) {
    return run("digest-cfg", async () => {
      await request<DigestStatus>("environment/digest", { action: "configure", ...patch });
      setNotice(patch.enabled === true ? "已开启定时整理" : patch.enabled === false ? "已关闭定时整理" : "设置已保存");
    });
  }
  function copyContinuity(id: string) {
    return run("continuity-copy", async () => {
      const res = await request<{ markdown: string }>("environment/continuity", { action: "pack", id });
      await copy(res.markdown, "已复制近期进展");
    }, false);
  }
  function removeContinuity(id: string) {
    return run("continuity-rm", async () => {
      await request("environment/continuity", { action: "remove", id });
      setNotice("已移除该进展记录");
    });
  }
  function reviewTool(target: McpMountStatus["target"], connect: boolean, channel?: "hooks" | "mcp") {
    const item = tools?.value?.items.find(t => t.target === target);
    if (!item) return setError("Agent 连接设置尚未加载，请刷新后重试。");
    showDialog({ kind: "tools", items: [item], connect, channel });
  }
  function toggleMcpMount(target: McpMountStatus["target"], mounted: boolean) {
    reviewTool(target, !mounted, "mcp");
  }
  function toggleHookMount(target: HookMountStatus["target"], installed: boolean) {
    reviewTool(target, !installed, "hooks");
  }
  function connectAllDetectedTools() {
    const items = tools?.value?.items.filter(t => t.detected && !t.connected);
    if (items?.length) showDialog({ kind: "tools", items, connect: true });
  }
  function scanLiveFeed() {
    return run("live-scan", async () => {
      await request("environment/live-feed", { action: "scan" });
      setNotice("已重新扫描本机项目");
    });
  }
  function dismissLiveEvent(id: string) {
    return run("live-dismiss", async () => {
      await request("environment/live-feed", { action: "dismiss", id });
      setNotice("已忽略该条实时捕获");
    });
  }
  function copyProjectDossier(project: string, projectPath?: string) {
    return run("copy-dossier-" + project, async () => {
      const res = await request<{ markdown: string; bytes: number }>("environment/dossier-copy", { project, projectPath });
      const kb = (res.bytes / 1024).toFixed(1);
      try {
        await navigator.clipboard.writeText(res.markdown);
        setNotice(`已复制「${project}」深度工程档案（${kb} KB），含运行命令、热点文件与排障结论`);
      } catch {
        showDialog({ kind: "copy", text: res.markdown });
      }
    }, false);
  }
  function runDigestNow() {
    return run("digest-run", async () => {
      const res = await request<DigestStatus>("environment/digest", { action: "run", force: true, workspace });
      setNotice(res.lastSummary || "记忆已更新");
    });
  }
  function rebuildProfile() {
    if (!portrait.model) return showDialog({ kind: "model" });
    return run("digest-rebuild", async () => {
      const res = await request<DigestStatus>("environment/digest", { action: "rebuild_profile" });
      setNotice(res.lastSummary || "我的偏好已更新");
    });
  }
  function refineRule(id: string, feedback: string, remember = true) {
    if (!portrait.model) return showDialog({ kind: "model" });
    return run("digest-refine-" + id, async () => {
      await request<{ text: string; status: DigestStatus }>("environment/digest", {
        action: "refine_rule", id, feedback, remember,
      });
      setNotice(remember && !/^(?:精简压缩|精简一下|压缩一下)$/.test(feedback.trim())
        ? "已按你的反馈改写，并记住这项偏好"
        : "已精简表达");
    });
  }
  function removeCalibration(note: string) {
    return run("digest-cal-rm", async () => {
      await request<DigestStatus>("environment/digest", { action: "remove_calibration", note });
      setNotice("已移除该纠偏偏好");
    });
  }
  function rollbackDigest() {
    return run("digest-rollback", async () => {
      const res = await request<{ undone: number; autoSynced: string[] }>("environment/digest", { action: "rollback" });
      const syncHint = res.autoSynced.length ? `，并刷新 ${res.autoSynced.length} 个 Agent` : "";
      setNotice(`已撤销上次整理的 ${res.undone} 项变更${syncHint}`);
    });
  }
  function approveAllDigest(ids?: string[]) {
    return run("digest-approve", async () => {
      const res = await request<{ approved: number; autoSynced: string[] }>("environment/digest", { action: "approve_all", ids });
      const syncHint = res.autoSynced.length ? `，并自动刷新 ${res.autoSynced.length} 个 Agent` : "";
      setNotice(`已采纳 ${res.approved} 条建议${syncHint}`);
    });
  }
  function rejectAllDigest(ids?: string[]) {
    return run("digest-reject", async () => {
      const res = await request<{ rejected: number }>("environment/digest", { action: "reject_all", ids });
      setNotice(`已忽略 ${res.rejected} 条建议`);
    });
  }
  function startUnderstand() {
    if (!portrait.model) return showDialog({ kind: "model" });
    void run("understand", async () => {
      setPortrait(await request<Portrait>("portrait", { action: "understand", model: portrait.model }));
      setNotice("正在整理我的偏好");
    }, false);
  }
  function portraitAction(action: "pause" | "resume" | "discard" | "ack") {
    void run("portrait-" + action, async () => {
      setPortrait(await request<Portrait>("portrait", { action }));
    });
  }
  function syncAllTargets(targets: string[]) {
    if (!targets.length) return;
    void run("sync-all", async () => {
      let applied = 0;
      for (const target of targets) {
        const res = await request<{ applied: boolean }>("environment/sync", {
          target,
          workspace: syncGlobal ? undefined : effectiveSyncWorkspace,
          includeHandoffs: !syncGlobal,
          undo: false,
          confirmed: true,
        });
        if (res.applied) applied++;
      }
      setNotice(applied > 0 ? `已同步 ${applied} 个 Agent 的托管规则` : "所有 Agent 均已是最新");
    });
  }
  function addMemoryImport(input: { path: string; provider: string; domain?: string; project?: string }) {
    return run("import-add", async () => {
      await request("environment/imports", input);
      setNotice("已添加自定义记忆来源并完成扫描");
    });
  }
  function removeMemoryImport(path: string) {
    return run("import-rm", async () => {
      await request("environment/imports", { remove: path });
      setNotice("已移除该自定义来源");
    });
  }
  function taskAction(action: string, body = {}) {
    return run(action, async () => {
      await request("tasks/" + id + "/" + action, body);
    });
  }
  function runDemo() {
    void run("demo", async () => {
      const result = await request<Demo>("demo", {});
      setDemo(result);
      setSelection(null);
      navigate("chat");
    }, false);
  }
  const retry = useRef<{ id: string; message: string; requestId: string } | null>(null);
  function send() {
    const message = draft.trim();
    if (!message) return;
    if (!selection && !portrait.model) return showDialog({ kind: "model" });
    void run("send", async () => {
      if (selection) {
        if (retry.current?.id !== id || retry.current.message !== message) {
          retry.current = { id, message, requestId: crypto.randomUUID() };
        }
        await request("tasks/" + id + "/messages", { message, requestId: retry.current.requestId });
        retry.current = null;
      } else {
        if (activeHandoff) {
          const access = await request<Portrait>("portrait");
          if (access.decision !== "allowed" || !access.selection.sessions) {
            setPortrait(access);
            setError("本机会话授权已关闭，交接内容未发送。");
            return;
          }
        }
        const created = await request<Task>("tasks", { objective: message, workspace, mode: activeHandoff ? "handoff" : "chat" });
        setHandoff(undefined);
        openTask({ ...created, status: "pending" });
      }
      setDrafts(last => last[draftKey] === draft ? { ...last, [draftKey]: "" } : last);
    });
  }

  return {
    meta, narrow, expanded, toggleRail: () => narrow ? setDrawer(!drawer) : setCollapsed(!collapsed),
    tab, navigate, selectedProject, setSelectedProject, openProject, workspace, changeWorkspace, portrait, setPortrait, memoryOn,
    selection, openTask, tasks: tasks?.value?.map(item => item.id === task?.id ? { ...item, status: task.status } : item) ?? [], task, transcript: transcript?.value,
    activeHandoff, prepareHandoff, discardHandoff,
    demo, runDemo, dialog, showDialog, revision, reload, run, busy, notice, setNotice,
    error, setError, draft, setDraft, send, taskAction, copy, copyProfile, manageMemory,
    syncGlobal, setSyncGlobal, syncProject, setSyncProject, effectiveSyncWorkspace,
    syncOverview: syncStatus?.value, syncAllTargets, startUnderstand, portraitAction,
    digest: digest?.value, configureDigest, runDigestNow, rebuildProfile, refineRule, removeCalibration, rollbackDigest, approveAllDigest, rejectAllDigest,
    continuity: continuity?.value, copyContinuity, removeContinuity,
    playbooks: playbooks?.value?.playbooks ?? [], addPlaybookBullet, removePlaybookBullet,
    wiki: wiki?.value, addWikiAtom, removeWikiAtom,
    mcpMounts: mcpMounts?.value?.items ?? [], toggleMcpMount,
    hookMounts: hookMounts?.value?.items ?? [], toggleHookMount,
    tools: tools?.value, toolsError: tools?.error, trialAgent, setTrialAgent, toggleTool: reviewTool, connectAllDetectedTools,
    liveFeed: liveFeed?.value, liveFeedError: liveFeed?.error, scanLiveFeed, dismissLiveEvent,
    projects, projectsLoading, projectsError, dossiers: dossiers?.value, copyProjectDossier,
    addMemoryImport, removeMemoryImport,
    memory: memory?.value, preferences, environment: environment?.value, inbox: inbox?.value,
    loadError: tools?.error || (tab === "home" && !liveFeed?.value ? undefined : liveFeed?.error) || tasks?.error || inbox?.error || environment?.error || memory?.error || view?.error || transcript?.error,
  };
}

export const Kada = createContext<ReturnType<typeof useController> | null>(null);
export function useKada() { return useContext(Kada)!; }
