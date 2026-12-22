import { createContext, useContext, useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from "react";
import {
  errorText, loadMemory, request, workspaceQuery,
  type Demo, type Environment, type Inbox, type MemoryAction, type Meta, type Portrait, type SyncOverview, type Task, type TaskView, type Transcript,
} from "./api";

export type Tab = "chat" | "profile" | "inbox";
export type Dialog =
  | { kind: "model" | "dream" | "automation" | "quiet" | "mcp" }
  | { kind: "sync"; undo: boolean; target?: string; global?: boolean }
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
  const [tab, setTab] = useState<Tab>("profile");
  const [workspace, setWorkspace] = useState(meta.defaultWorkspace);
  const [portrait, setPortrait] = useState(initialPortrait);
  const [syncGlobal, setSyncGlobal] = useState(true);
  const [selection, setSelection] = useState<Task | null>(null);
  const [demo, setDemo] = useState<Demo | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState("");
  const locked = useRef(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const draftKey = selection?.id ?? "new";
  const draft = drafts[draftKey] ?? "";
  const setDraft = (text: string) => setDrafts(last => ({ ...last, [draftKey]: text }));
  const expanded = narrow ? drawer : !collapsed;
  const memoryOn = portrait.decision === "allowed";

  const tasks = useResource("tasks", revision, () => request<Task[]>("tasks"), 15000);
  const inbox = useResource("inbox", revision, () => request<Inbox>("inbox"), 15000);
  const environment = useResource("environment", revision, () => request<Environment>("environment"));
  const memory = useResource(memoryOn ? workspace : "", revision, () => loadMemory(workspace), 30000);
  const syncStatus = useResource(
    memoryOn ? `${workspace}|${syncGlobal ? "global" : "project"}` : "",
    revision,
    () => request<SyncOverview>("environment/sync-status" + workspaceQuery(workspace) + (syncGlobal ? "&global=1" : "")),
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
          setNotice("AI 画像提炼已完成");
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
    } else if (key === "n" && !event.shiftKey) {
      event.preventDefault();
      openTask(null);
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
  function openTask(item: Task | null) {
    setSelection(item);
    setDemo(null);
    if (item) setWorkspace(item.workspace);
    navigate("chat");
    if (!item) requestAnimationFrame(() => document.getElementById("message")?.focus());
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
    if (locked.current) return;
    locked.current = true;
    setBusy(name);
    setError("");
    setNotice("");
    try {
      await operation();
      if (refresh) reload();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy("");
      locked.current = false;
    }
  }
  async function copy(text: string, message = "已复制路径") {
    try {
      await navigator.clipboard.writeText(text);
      setNotice(message);
    } catch {
      showDialog({ kind: "copy", text });
    }
  }
  function copyProfile() {
    if (!memoryOn) return navigate("profile");
    void run("copy", async () => {
      const pack = await request<{ markdown: string; truncated: boolean }>("environment/profile" + workspaceQuery(workspace) + "&handoff=1");
      await copy(pack.markdown, pack.truncated ? "已复制画像，超长内容已截断" : "已复制画像与项目交接");
    }, false);
  }
  function manageMemory(action: MemoryAction) {
    return run("memory", async () => {
      await request("environment/memory", action);
      const messages: Record<MemoryAction["action"], string> = {
        approve: "已确认记忆提议",
        reject: "已忽略提议",
        forget: "已忘记，可撤销",
        edit: "记忆已更新",
        undo: "已撤销上一次记忆操作",
        revoke: "已吊销 MCP 连接",
      };
      setNotice(messages[action.action]);
    });
  }
  function startUnderstand() {
    if (!portrait.model) return showDialog({ kind: "model" });
    void run("understand", async () => {
      setPortrait(await request<Portrait>("portrait", { action: "understand", model: portrait.model }));
      setNotice("已开始 AI 画像提炼");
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
          workspace: syncGlobal ? undefined : workspace,
          includeHandoffs: !syncGlobal,
          undo: false,
          confirmed: true,
        });
        if (res.applied) applied++;
      }
      setNotice(applied > 0 ? `已同步 ${applied} 个 Agent 的托管规则` : "所有 Agent 均已是最新");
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
        const created = await request<Task>("tasks", { objective: message, workspace, mode: "chat" });
        openTask({ ...created, status: "pending" });
      }
      setDrafts(last => last[draftKey] === draft ? { ...last, [draftKey]: "" } : last);
    });
  }

  return {
    meta, narrow, expanded, toggleRail: () => narrow ? setDrawer(!drawer) : setCollapsed(!collapsed),
    tab, navigate, workspace, changeWorkspace, portrait, setPortrait, memoryOn,
    selection, openTask, tasks: tasks?.value ?? [], task, transcript: transcript?.value,
    demo, runDemo, dialog, showDialog, revision, reload, run, busy, notice, setNotice,
    error, setError, draft, setDraft, send, taskAction, copy, copyProfile, manageMemory,
    syncGlobal, setSyncGlobal, syncOverview: syncStatus?.value, syncAllTargets, startUnderstand, portraitAction,
    memory: memory?.value, environment: environment?.value, inbox: inbox?.value,
    loadError: tasks?.error || inbox?.error || environment?.error || memory?.error || view?.error || transcript?.error,
  };
}

export const Kada = createContext<ReturnType<typeof useController> | null>(null);
export function useKada() { return useContext(Kada)!; }
