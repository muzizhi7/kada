type WindowAction = "sync-state" | "drag" | "minimize" | "maximize" | "close" | "pick-workspace" | "reauth";
type WebView = {
  postMessage(message: string): void;
  addEventListener(type: "message", handler: (event: MessageEvent) => void): void;
};

const webview = (window as Window & { chrome?: { webview?: WebView } }).chrome?.webview;
export const native = typeof webview?.postMessage === "function";

export function windowAction(action: WindowAction) {
  if (native) webview!.postMessage(JSON.stringify({ type: "window", action }));
}

export const pickWorkspace = () => windowAction("pick-workspace");

function inDragRegion(event: MouseEvent) {
  const target = event.target;
  return event.button === 0 && target instanceof Element && target.closest("[data-drag-region]") &&
    !target.closest("button, input, select, textarea, a, label, [data-no-drag]");
}

if (native) {
  const root = document.documentElement;
  root.classList.add("native-shell");
  webview!.addEventListener("message", ({ data }) => {
    let payload = data;
    if (typeof payload === "string") {
      try { payload = JSON.parse(payload); } catch { return; }
    }
    if (payload?.type === "window-state") {
      root.classList.toggle("maximized", payload.maximized === true);
      window.dispatchEvent(new Event("kada-window-state"));
    } else if (payload?.type === "workspace-picked" && typeof payload.path === "string" && payload.path.trim()) {
      window.dispatchEvent(new CustomEvent("kada-workspace", { detail: payload.path }));
    }
  });
  document.addEventListener("mousedown", event => {
    if (!inDragRegion(event)) return;
    if (event.detail >= 2) windowAction("maximize");
    else windowAction("drag");
  });
  windowAction("sync-state");
}
