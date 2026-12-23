import { Component, useCallback, useEffect, useRef, useState, useSyncExternalStore, type PointerEvent, type ReactNode } from "react";
import { Copy, Minus, PanelLeftOpen, Square, X } from "lucide-react";
import Kada3DAvatar, { type CompanionMood, type CompanionPointerState } from "./Kada3DAvatar";
import { native, windowAction } from "./native";
import { useKada, type Tab } from "./useKada";
import { supportsWebGL } from "./webgl-support";

const viewTitles: Record<Tab, string> = {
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

  const reducedMotion = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  const allow3D = !reducedMotion && !threeFailed && supportsWebGL();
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
    data-3d-ready={threeReady ? "true" : "false"}
    data-no-drag={interactive ? "" : undefined}
    style={{ width: size, height: size }}
    aria-hidden="true"
    onPointerMove={onPointerMove}
    onPointerLeave={onPointerLeave}
    onClick={onClick}
  >
    <img className="mascot-fallback" src="/ui/kada-icon.svg" alt="" draggable={false} />
    {allow3D && <Mascot3DBoundary onError={onError}>
      <Kada3DAvatar mood={effectiveMood} pokeCount={pokeCount} pointerRef={pointerRef} onReady={onReady} onError={onError} />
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
  const { expanded, toggleRail, tab, selectedProject, memoryOn, tools, navigate, copyProfile, busy } = useKada();

  const projectTarget = tab === "projects" && selectedProject ? selectedProject : undefined;
  const crumb = projectTarget ? `项目 / ${projectTarget}` : viewTitles[tab];
  const connected = tools?.connectedCount ?? 0;

  return <header className="topbar" data-drag-region="">
    {!expanded && <button className="icon" id="expand-rail" title="展开侧栏 (Ctrl+B)" aria-label="展开侧栏" onClick={toggleRail}><PanelLeftOpen /></button>}
    <span className="topbar-crumb truncate">{crumb}</span>
    <div className="bar-spacer" />
    {memoryOn && <div className="topbar-actions" data-no-drag="">
      <button type="button" className={"topbar-status" + (connected > 0 ? " on" : "")}
        title="查看或管理已自动接入的本地 AI 工具"
        onClick={() => navigate("connect")}>
        <i className={"dot " + (connected > 0 ? "completed" : "idle")} />
        <span>{connected > 0 ? `已接入 ${connected} 个工具` : "接入本地工具"}</span>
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
