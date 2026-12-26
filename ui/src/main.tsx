import "./native";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { LoaderCircle, RefreshCw, X } from "lucide-react";
import { ApiError, errorText, request, type Meta, type Portrait } from "./api";
import { native, windowAction } from "./native";
import { Kada, useController } from "./useKada";
import { Mascot, Topbar, WindowControls } from "./Topbar";
import { Sidebar } from "./Sidebar";
import { ProfileStage } from "./ProfileStage";
import { ChatStage } from "./ChatStage";
import { Composer } from "./Composer";
import { InboxStage } from "./InboxStage";
import { Dialogs } from "./Dialogs";
import "./styles.css";
import "./content.css";
import "./workbench.css";

type Session = { meta: Meta; portrait: Portrait };

function Desktop({ meta, portrait }: Session) {
  const app = useController(meta, portrait);
  const { narrow, expanded, tab, notice, error, loadError, dialog } = app;
  const problem = error || loadError;
  return <Kada.Provider value={app}>
    <div className={"shell" + (expanded ? "" : " rail-collapsed")}>
      <Sidebar />
      <main inert={narrow && expanded}>
        <Topbar />
        <section className={"stage " + tab} id="stage" role="tabpanel" aria-labelledby={tab + "-tab"} key={tab}>
          {tab === "chat" ? <ChatStage /> : tab === "inbox" ? <InboxStage /> : <ProfileStage />}
        </section>
        {tab === "chat" && (app.selection || app.demo) && <Composer />}
        {!dialog && (problem || notice) && <div className={"toast" + (problem ? " error" : "")} role={problem ? "alert" : "status"}>
          <span>{problem || notice}</span>
          {loadError && !error ? <button onClick={app.reload}>重试</button> :
            <button aria-label="关闭提示" onClick={() => { app.setError(""); app.setNotice(""); }}><X /></button>}
        </div>}
      </main>
      {dialog && <Dialogs key={dialog.kind} dialog={dialog} />}
    </div>
  </Kada.Provider>;
}

function App() {
  const [session, setSession] = useState<Session>();
  const [connecting, setConnecting] = useState(true);
  const [error, setError] = useState("");
  async function connect() {
    setConnecting(true);
    setError("");
    try {
      const meta = await request<Meta>("ui-meta");
      const portrait = await request<Portrait>("portrait");
      setSession({ meta, portrait });
    } catch (e) {
      if (native && e instanceof ApiError && e.status === 401) {
        windowAction("reauth");
        return;
      }
      setError(e instanceof ApiError && e.status === 401
        ? "请通过桌面伙伴窗口重新打开，或在终端运行 kada ui。"
        : errorText(e));
    } finally { setConnecting(false); }
  }
  useEffect(() => {
    function expired() {
      setSession(undefined);
      if (native) windowAction("reauth");
      else void connect();
    }
    window.addEventListener("kada-unauthorized", expired);
    void connect();
    return () => window.removeEventListener("kada-unauthorized", expired);
  }, []);
  if (session) return <Desktop {...session} />;
  return <div id="gate">
    <header className="topbar" data-drag-region=""><Mascot interactive={false} /><strong>Kada</strong><div className="bar-spacer" /><WindowControls /></header>
    <div className="gate-content">
      <Mascot size={80} interactive={false} />
      {connecting ? <p role="status"><LoaderCircle className="spin" />正在连接 Kada 本机服务…</p> :
        <div className="gate-notice">
          <h1>正在等待本机服务</h1>
          <p>{error || "请确认 Kada 本机服务正在运行。"}</p>
          <div className="actions">
            <button className="primary" type="button" onClick={() => void connect()}><RefreshCw />重新连接</button>
          </div>
        </div>}
    </div>
  </div>;
}

createRoot(document.getElementById("root")!).render(<App />);
