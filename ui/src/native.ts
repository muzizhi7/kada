type WindowAction = "sync-state" | "drag" | "minimize" | "maximize" | "close" | "pick-workspace" | "reauth"
  | "manage" | "settings" | "connect" | "model" | "projects" | `projects/${string}` | `connect/${string}` | "hide-pet" | "show-pet";
type WebView = {
  postMessage(message: string): void;
  addEventListener(type: "message", handler: (event: MessageEvent) => void): void;
};

const webview = (window as Window & { chrome?: { webview?: WebView } }).chrome?.webview;
const host = window as Window & {
  webkit?: { messageHandlers?: { kada?: Pick<WebView, "postMessage"> } };
  kadaPetHidden?: boolean;
};
const bridge = webview ?? host.webkit?.messageHandlers?.kada;
export const native = typeof bridge?.postMessage === "function";
export const fromTray = location.hash === "#companion-menu" || location.hash === "#companion-menu-hidden";
export const companion = location.hash === "#companion" || fromTray;
export const petHidden = host.kadaPetHidden === true || location.hash === "#companion-menu-hidden";

export function windowAction(action: WindowAction) {
  const project = /^(projects|connect)\/[0-9a-f]{16}$/.test(action);
  if (action.includes("/") && !project) return;
  if (native) bridge!.postMessage(JSON.stringify({ type: "window", action }));
  else if (companion && action === "close") {
    window.close();
    window.dispatchEvent(new Event("kada-collapse"));
  } else if (companion && (project || ["manage", "connect", "settings", "model", "projects"].includes(action))) {
    location.hash = action === "manage" ? "" : action;
    location.reload();
  }
}

export const pickWorkspace = () => windowAction("pick-workspace");

function inDragRegion(event: MouseEvent) {
  const target = event.target;
  return event.button === 0 && target instanceof Element && target.closest("[data-drag-region]") &&
    !target.closest("button, input, select, textarea, a, label, [data-no-drag]");
}

if (webview && !companion) {
  const root = document.documentElement;
  root.classList.add("native-shell");
  webview.addEventListener("message", ({ data }) => {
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
