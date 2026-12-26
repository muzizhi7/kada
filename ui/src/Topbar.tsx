import { Component, lazy, Suspense, useCallback, useEffect, useRef, useState, useSyncExternalStore, type PointerEvent, type ReactNode } from "react";
import { Copy, History, Minus, PanelLeftOpen, Plus, Square, X } from "lucide-react";
import type { CompanionMood, CompanionPointerState } from "./Kada3DAvatar";
import { native, windowAction } from "./native";
import { useKada, type Tab } from "./useKada";
import { supportsWebGL } from "./webgl-support";

const Kada3DAvatar = lazy(() => import("./Kada3DAvatar"));

const viewTitles: Record<Tab, string> = {
  chat: "新对话",
  inbox: "收件箱",
  me: "个人画像",
  playbooks: "方法论",
  projects: "项目",
  updates: "自动更新",
  connect: "连接工具",
};

class Mascot3DBoundary extends Component<{ onError: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { this.props.onError(); }
  render() { return this.state.failed ? null : this.props.children; }
}

export function Mascot({ size = 28, mood = "idle", interactive = true }: { size?: number; mood?: CompanionMood; interactive?: boolean }) {
  const [threeReady, setThreeReady] = useState(false);
  const [threeFailed, setThreeFailed] = useState(false);
  const [pokeHappy, setPokeHappy] = useState(false);
  const [pokeCount, setPokeCount] = useState(0);
  const pointerRef = useRef<CompanionPointerState>({ x: 0, y: 0, hovering: false });
  const moodTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => () => clearTimeout(moodTimer.current), []);

  const [gpuReady, setGpuReady] = useState(false);
  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let cancel = () => {};
    function schedule() {
      cancel();
      if (reduced.matches || !interactive) return setGpuReady(false);
      const probe = () => setGpuReady(supportsWebGL());
      if (typeof window.requestIdleCallback === "function") {
        const id = window.requestIdleCallback(probe);
        cancel = () => window.cancelIdleCallback(id);
      } else {
        const id = window.setTimeout(probe, 500);
        cancel = () => window.clearTimeout(id);
      }
    }
    schedule();
    reduced.addEventListener("change", schedule);
    return () => { cancel(); reduced.removeEventListener("change", schedule); };
  }, [interactive]);
  const allow3D = gpuReady && !threeFailed;
  const effectiveMood: CompanionMood = pokeHappy ? "happy" : mood;

  const onReady = useCallback(() => setThreeReady(true), []);
  const onError = useCallback(() => {
    setThreeFailed(true);
    setThreeReady(false);
  }, []);

  const onPointerMove = useCallback((event: PointerEvent<HTMLSpanElement>) => {
    if (!interactive) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    const y = ((event.clientY - rect.top) / rect.height) * 2 - 1;
    pointerRef.current = {
      x: Math.max(-1, Math.min(1, x)),
      y: Math.max(-1, Math.min(1, y)),
      hovering: true,
    };
  }, [interactive]);

  const onPointerLeave = useCallback(() => {
    pointerRef.current = { x: 0, y: 0, hovering: false };
  }, []);

  const onClick = useCallback(() => {
    if (!interactive) return;
    clearTimeout(moodTimer.current);
    setPokeHappy(true);
    setPokeCount(c => c + 1);
    moodTimer.current = setTimeout(() => setPokeHappy(false), 1600);
  }, [interactive]);

  return <span
    className={"mascot" + (interactive ? " interactive" : "")}
    data-3d-ready={allow3D && threeReady ? "true" : "false"}
    data-no-drag={interactive ? "" : undefined}
    style={{ width: size, height: size }}
    aria-hidden="true"
    onPointerMove={onPointerMove}
    onPointerLeave={onPointerLeave}
    onClick={onClick}
  >
    <img className="mascot-fallback" src={size >= 64 ? new URL("../../site/assets/kada-cube-3d.png", import.meta.url).href : "/ui/kada-icon.svg"} alt="" draggable={false} />
    {allow3D && <Mascot3DBoundary onError={onError}>
      <Suspense fallback={null}>
        <Kada3DAvatar mood={effectiveMood} pokeCount={pokeCount} pointerRef={pointerRef} onReady={onReady} onError={onError} />
      </Suspense>
    </Mascot3DBoundary>}
  </span>;
}

function observeWindow(change: () => void) {
  window.addEventListener("kada-window-state", change);
  return () => window.removeEventListener("kada-window-state", change);
}

export function WindowControls() {
  const maximized = useSyncExternalStore(observeWindow, () => document.documentElement.classList.contains("maximized"));
  if (!native) return null;
  return <div className="window-controls" data-no-drag="">
    <button aria-label="最小化" title="最小化" onClick={() => windowAction("minimize")}><Minus /></button>
    <button aria-label={maximized ? "还原" : "最大化"} title={maximized ? "还原" : "最大化"} onClick={() => windowAction("maximize")}>
      {maximized ? <Copy /> : <Square />}
    </button>
    <button className="close-window" aria-label="关闭" title="关闭" onClick={() => windowAction("close")}><X /></button>
  </div>;
}

export function Topbar() {
  const { expanded, toggleRail, tab, selectedProject, memoryOn, tools, navigate, copyProfile, busy, selection, demo, openTask, showDialog } = useKada();

  const projectTarget = tab === "projects" && selectedProject ? selectedProject : undefined;
  const crumb = tab === "chat" ? selection?.objective.split("\n", 1)[0] || (demo ? "示例任务" : "新对话")
    : projectTarget ? `项目 / ${projectTarget}` : viewTitles[tab];
  const connected = tools?.connectedCount ?? 0;

  return <header className="topbar" data-drag-region="">
    {!expanded && <button className="icon" id="expand-rail" title="展开侧栏 (Ctrl+B)" aria-label="展开侧栏" onClick={toggleRail}><PanelLeftOpen /></button>}
    <span className="topbar-crumb truncate">{crumb}</span>
    <div className="bar-spacer" />
    {tab === "chat" ? <div className="topbar-actions" data-no-drag="">
      {(selection || demo) && <button className="icon" aria-label="新建对话" title="新建对话" onClick={() => openTask(null)}><Plus /></button>}
      <button className="history-link" onClick={() => showDialog({ kind: "history" })} title="对话记录" aria-label="对话记录"><History /><span>对话记录</span></button>
    </div> : memoryOn && <div className="topbar-actions" data-no-drag="">
      <button type="button" className={"topbar-status" + (connected > 0 ? " on" : "")}
        title="查看或管理已配置的本地 AI 工具"
        onClick={() => navigate("connect")}>
        <i className={"dot " + (connected > 0 ? "completed" : "idle")} />
        <span>{connected > 0 ? `已配置 ${connected} 个工具` : "接入本地工具"}</span>
      </button>
      <button type="button" className="topbar-copy-subtle" disabled={!!busy}
        title="给未接入的网页版对话（如 ChatGPT）粘贴一份精简个人介绍"
        onClick={() => copyProfile()}>
        <Copy /><span>复制介绍</span>
      </button>
    </div>}
    <WindowControls />
  </header>;
}
