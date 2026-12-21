import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Check, ChevronDown, Copy, Files, FolderOpen, FolderSearch, Minus, PanelLeftOpen, Square, Undo2, X } from "lucide-react";
import { fileName } from "./api";
import { native, pickWorkspace, windowAction } from "./native";
import { useKada } from "./useKada";

export function Mascot({ size = 24 }: { size?: number }) {
  return <span className="mascot" style={{ width: size, height: size }} aria-hidden="true">
    <img src="/ui/mascot.jpg" alt="" draggable={false} />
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
  const { workspace, changeWorkspace, expanded, toggleRail, copyProfile, showDialog, memoryOn, manageMemory, navigate, busy, selection } = useKada();
  const [path, edit] = useState<string | null>(null);
  const editor = useRef<HTMLFormElement>(null);
  useEffect(() => {
    function picked(event: Event) {
      changeWorkspace((event as CustomEvent<string>).detail);
      edit(null);
    }
    window.addEventListener("kada-workspace", picked);
    return () => window.removeEventListener("kada-workspace", picked);
  }, [changeWorkspace]);
  useEffect(() => {
    if (path === null) return;
    function outside(event: MouseEvent) {
      if (!editor.current?.contains(event.target as Node)) edit(null);
    }
    document.addEventListener("mousedown", outside);
    return () => document.removeEventListener("mousedown", outside);
  }, [path]);

  return <header className="topbar" data-drag-region="">
    {!expanded && <button className="icon" id="expand-rail" title="展开侧栏 (Ctrl+B)" aria-label="展开侧栏" onClick={toggleRail}><PanelLeftOpen /></button>}
    {path === null ? <>
      <button id="path" title={workspace} onClick={() => edit(workspace)}>
        <FolderOpen /><span className="truncate">{fileName(workspace)}</span><ChevronDown size={13} />
      </button>
      {native && <button className="picker" title="选择文件夹" aria-label="选择文件夹" onClick={pickWorkspace}><FolderSearch /><span>选择文件夹</span></button>}
      <div className="bar-spacer" />
      <div className="bar-actions">
        <button title="复制画像" aria-label="复制画像" disabled={!!busy} onClick={copyProfile}><Copy /><span>复制画像</span></button>
        <button title="写回规则" aria-label="写回规则" onClick={() => memoryOn ? showDialog({ kind: "sync", undo: false }) : navigate("profile")}><Files /><span>写回规则</span></button>
        <button title={memoryOn ? "撤销上一次记忆操作" : "启用本机记忆后可用"} aria-label="撤销上一次记忆操作" disabled={!!busy || !memoryOn} onClick={() => manageMemory({ action: "undo" })}><Undo2 /><span>Undo</span></button>
      </div>
    </> : <form className="path-form" ref={editor} onSubmit={e => { e.preventDefault(); changeWorkspace(path); edit(null); }}>
      <FolderOpen />
      <input id="edit-path" aria-label="工作目录" value={path} onChange={e => edit(e.target.value)} autoFocus onFocus={e => e.target.select()}
        onKeyDown={e => { if (e.key === "Escape") edit(null); }} />
      {native && <button className="icon" type="button" title="选择文件夹" aria-label="选择文件夹" onClick={pickWorkspace}><FolderSearch /></button>}
      <button className="icon accent" disabled={!path.trim()} title={selection ? "切换目录并开启新对话" : "应用目录"} aria-label="应用目录"><Check /></button>
      <button className="icon" type="button" title="取消" aria-label="取消" onClick={() => edit(null)}><X /></button>
    </form>}
    <WindowControls />
  </header>;
}
