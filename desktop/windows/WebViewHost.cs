using System;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

[ComImport, Guid("4E8A3389-C9D8-4BD2-B6B5-124FEE6CC14D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler {
    [PreserveSig] int Invoke(int errorCode, IntPtr createdEnvironment);
}

[ComImport, Guid("6C4819F3-C9B7-4260-8127-C9F5BDE7F68C"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ICoreWebView2CreateCoreWebView2ControllerCompletedHandler {
    [PreserveSig] int Invoke(int errorCode, IntPtr createdController);
}

[ComImport, Guid("57213F19-00E6-49FA-8E07-898EA01ECBD2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ICoreWebView2WebMessageReceivedEventHandler {
    [PreserveSig] int Invoke(IntPtr sender, IntPtr args);
}

[ComImport, Guid("0F99A40C-E962-4207-9E92-E3D542EFF849"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ICoreWebView2WebMessageReceivedEventArgs {
    [return: MarshalAs(UnmanagedType.LPWStr)] string get_Source();
    [return: MarshalAs(UnmanagedType.LPWStr)] string get_WebMessageAsJson();
    [return: MarshalAs(UnmanagedType.LPWStr)] string TryGetWebMessageAsString();
}

[ComImport, Guid("B96D755E-0319-4E92-A296-23436F46A1FC"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ICoreWebView2Environment {
    [PreserveSig] int CreateCoreWebView2Controller(IntPtr parentWindow, [MarshalAs(UnmanagedType.Interface)] ICoreWebView2CreateCoreWebView2ControllerCompletedHandler handler);
    void _CreateWebResourceResponse();
    [return: MarshalAs(UnmanagedType.LPWStr)] string get_BrowserVersionString();
}

[ComImport, Guid("4D00C0D1-9434-4EB6-8078-8697A560334F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ICoreWebView2Controller {
    int get_IsVisible();
    void put_IsVisible(int isVisible);
    void get_Bounds(out WebViewRect bounds);
    void put_Bounds(WebViewRect bounds);
    double get_ZoomFactor();
    void put_ZoomFactor(double zoomFactor);
    void add_ZoomFactorChanged(IntPtr handler, out long token);
    void remove_ZoomFactorChanged(long token);
    void SetBoundsAndZoomFactor(WebViewRect bounds, double zoomFactor);
    void MoveFocus(int reason);
    void add_MoveFocusRequested(IntPtr handler, out long token);
    void remove_MoveFocusRequested(long token);
    void add_GotFocus(IntPtr handler, out long token);
    void remove_GotFocus(long token);
    void add_LostFocus(IntPtr handler, out long token);
    void remove_LostFocus(long token);
    void add_AcceleratorKeyPressed(IntPtr handler, out long token);
    void remove_AcceleratorKeyPressed(long token);
    IntPtr get_ParentWindow();
    void put_ParentWindow(IntPtr parentWindow);
    void NotifyParentWindowPositionChanged();
    void Close();
    [return: MarshalAs(UnmanagedType.Interface)] ICoreWebView2 get_CoreWebView2();
}

[ComImport, Guid("E562E4F0-D7FA-43AC-8D71-C05150499F00"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ICoreWebView2Settings {
    int get_IsScriptEnabled(); void put_IsScriptEnabled(int v);
    int get_IsWebMessageEnabled(); void put_IsWebMessageEnabled(int v);
    int get_AreDefaultScriptDialogsEnabled(); void put_AreDefaultScriptDialogsEnabled(int v);
    int get_IsStatusBarEnabled(); void put_IsStatusBarEnabled(int v);
    int get_AreDevToolsEnabled(); void put_AreDevToolsEnabled(int v);
    int get_AreDefaultContextMenusEnabled(); void put_AreDefaultContextMenusEnabled(int v);
    int get_AreHostObjectsAllowed(); void put_AreHostObjectsAllowed(int v);
    int get_IsZoomControlEnabled(); void put_IsZoomControlEnabled(int v);
    int get_IsBuiltInErrorPageEnabled(); void put_IsBuiltInErrorPageEnabled(int v);
}

[ComImport, Guid("76ECEACB-0462-4D94-AC83-423A6793775E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ICoreWebView2 {
    [return: MarshalAs(UnmanagedType.Interface)] ICoreWebView2Settings get_Settings();
    [return: MarshalAs(UnmanagedType.LPWStr)] string get_Source();
    void Navigate([MarshalAs(UnmanagedType.LPWStr)] string uri);
    void NavigateToString([MarshalAs(UnmanagedType.LPWStr)] string htmlContent);
    void add_NavigationStarting(IntPtr h, out long t); void remove_NavigationStarting(long t);
    void add_ContentLoading(IntPtr h, out long t); void remove_ContentLoading(long t);
    void add_SourceChanged(IntPtr h, out long t); void remove_SourceChanged(long t);
    void add_HistoryChanged(IntPtr h, out long t); void remove_HistoryChanged(long t);
    void add_NavigationCompleted(IntPtr h, out long t); void remove_NavigationCompleted(long t);
    void add_FrameNavigationStarting(IntPtr h, out long t); void remove_FrameNavigationStarting(long t);
    void add_FrameNavigationCompleted(IntPtr h, out long t); void remove_FrameNavigationCompleted(long t);
    void add_ScriptDialogOpening(IntPtr h, out long t); void remove_ScriptDialogOpening(long t);
    void add_PermissionRequested(IntPtr h, out long t); void remove_PermissionRequested(long t);
    void add_ProcessFailed(IntPtr h, out long t); void remove_ProcessFailed(long t);
    void AddScriptToExecuteOnDocumentCreated([MarshalAs(UnmanagedType.LPWStr)] string js, IntPtr h);
    void RemoveScriptToExecuteOnDocumentCreated([MarshalAs(UnmanagedType.LPWStr)] string id);
    void ExecuteScript([MarshalAs(UnmanagedType.LPWStr)] string js, IntPtr h);
    void CapturePreview(int fmt, IntPtr s, IntPtr h);
    void Reload();
    void PostWebMessageAsJson([MarshalAs(UnmanagedType.LPWStr)] string json);
    void PostWebMessageAsString([MarshalAs(UnmanagedType.LPWStr)] string text);
    void add_WebMessageReceived([MarshalAs(UnmanagedType.Interface)] ICoreWebView2WebMessageReceivedEventHandler h, out long t);
    void remove_WebMessageReceived(long t);
}

[StructLayout(LayoutKind.Sequential)]
struct WebViewRect {
    public int Left;
    public int Top;
    public int Right;
    public int Bottom;
}

sealed class NativeWebUiForm : Form {
    const uint LOAD_WITH_ALTERED_SEARCH_PATH = 0x00000008;
    const int WM_NCCALCSIZE = 0x0083;
    const int WM_NCLBUTTONDOWN = 0x00A1;
    const int HTCAPTION = 2;
    const int SM_CXSIZEFRAME = 32;
    const int SM_CYSIZEFRAME = 33;
    const int SM_CXPADDEDBORDER = 92;
    const int DWMWA_WINDOW_CORNER_PREFERENCE = 33;
    const int DWMWA_BORDER_COLOR = 34;
    const int DWMWCP_ROUND = 2;

    [StructLayout(LayoutKind.Sequential)]
    struct NCCALCSIZE_PARAMS {
        public WebViewRect rgrc0;
        public WebViewRect rgrc1;
        public WebViewRect rgrc2;
        public IntPtr lppos;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct MARGINS {
        public int Left;
        public int Right;
        public int Top;
        public int Bottom;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    static extern IntPtr LoadLibraryEx(string path, IntPtr hFile, uint flags);

    [DllImport("kernel32.dll", CharSet = CharSet.Ansi)]
    static extern IntPtr GetProcAddress(IntPtr module, string name);

    [DllImport("user32.dll")]
    static extern bool ReleaseCapture();

    [DllImport("user32.dll")]
    static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll")]
    static extern int GetSystemMetrics(int nIndex);

    [DllImport("dwmapi.dll")]
    static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

    [DllImport("dwmapi.dll")]
    static extern int DwmExtendFrameIntoClientArea(IntPtr hwnd, ref MARGINS margins);

    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    delegate int CreateWebViewEnvironmentFn(
        [MarshalAs(UnmanagedType.I1)] bool checkRunningInstance,
        int runtimeType,
        [MarshalAs(UnmanagedType.LPWStr)] string userDataFolder,
        IntPtr options,
        [MarshalAs(UnmanagedType.Interface)] ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler handler);

    sealed class EnvCompleted : ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler {
        readonly Action<int, IntPtr> callback;
        public EnvCompleted(Action<int, IntPtr> callback) { this.callback = callback; }
        public int Invoke(int hr, IntPtr envPtr) { callback(hr, envPtr); return 0; }
    }

    sealed class CtrlCompleted : ICoreWebView2CreateCoreWebView2ControllerCompletedHandler {
        readonly Action<int, IntPtr> callback;
        public CtrlCompleted(Action<int, IntPtr> callback) { this.callback = callback; }
        public int Invoke(int hr, IntPtr ctrlPtr) { callback(hr, ctrlPtr); return 0; }
    }

    sealed class MessageReceived : ICoreWebView2WebMessageReceivedEventHandler {
        readonly Action<string, string> callback;
        public MessageReceived(Action<string, string> callback) { this.callback = callback; }
        public int Invoke(IntPtr sender, IntPtr argsPtr) {
            if (argsPtr == IntPtr.Zero) return 0;
            var args = (ICoreWebView2WebMessageReceivedEventArgs)Marshal.GetObjectForIUnknown(argsPtr);
            try {
                string source = args.get_Source() ?? "";
                string text;
                try { text = args.TryGetWebMessageAsString(); }
                catch { text = args.get_WebMessageAsJson(); }
                callback(source, text ?? "");
            } finally {
                Marshal.ReleaseComObject(args);
            }
            return 0;
        }
    }

    static IntPtr runtimeModule;
    static CreateWebViewEnvironmentFn createEnvFn;

    readonly string allowedOrigin;
    readonly Action<string> onFallback;
    readonly Action<string> companionAction;
    readonly Func<Task<string>> refreshSession;
    string pendingUrl;
    bool initialized;
    bool fellBack;
    bool reauthing;
    ICoreWebView2Environment env;
    ICoreWebView2Controller controller;
    ICoreWebView2 webView;
    EnvCompleted envHandler;
    CtrlCompleted ctrlHandler;
    MessageReceived msgHandler;

    public static bool IsRuntimeAvailable() {
        return FindRuntimeDll() != null;
    }

    static string FindRuntimeDll() {
        string pv = (string)Registry.GetValue(@"HKEY_LOCAL_MACHINE\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}", "pv", null)
                 ?? (string)Registry.GetValue(@"HKEY_CURRENT_USER\Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}", "pv", null)
                 ?? (string)Registry.GetValue(@"HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}", "pv", null);
        if (string.IsNullOrWhiteSpace(pv)) return null;
        // Use the current process architecture, including native ARM64 .NET Framework.
        bool arm64 = String.Equals(Environment.GetEnvironmentVariable("PROCESSOR_ARCHITECTURE"), "ARM64", StringComparison.OrdinalIgnoreCase);
        string arch = !Environment.Is64BitProcess ? "x86" : arm64 ? "arm64" : "x64";
        var roots = new[] {
            Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),
            Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData)
        };
        foreach (var root in roots) {
            if (string.IsNullOrEmpty(root)) continue;
            string dll = Path.Combine(root, "Microsoft", "EdgeWebView", "Application", pv, "EBWebView", arch, "EmbeddedBrowserWebView.dll");
            if (File.Exists(dll)) return dll;
        }
        return null;
    }

    static CreateWebViewEnvironmentFn EnsureLoader() {
        if (createEnvFn != null) return createEnvFn;
        string dll = FindRuntimeDll();
        if (dll == null) return null;
        runtimeModule = LoadLibraryEx(dll, IntPtr.Zero, LOAD_WITH_ALTERED_SEARCH_PATH);
        if (runtimeModule == IntPtr.Zero) return null;
        IntPtr proc = GetProcAddress(runtimeModule, "CreateWebViewEnvironmentWithOptionsInternal");
        if (proc == IntPtr.Zero) return null;
        createEnvFn = (CreateWebViewEnvironmentFn)Marshal.GetDelegateForFunctionPointer(proc, typeof(CreateWebViewEnvironmentFn));
        return createEnvFn;
    }

    public NativeWebUiForm(string url, Action<string> fallback, Func<Task<string>> refreshSession,
                           Action<string> companionAction = null) {
        pendingUrl = url;
        onFallback = fallback;
        this.refreshSession = refreshSession;
        this.companionAction = companionAction;
        allowedOrigin = new Uri(url, UriKind.Absolute).GetLeftPart(UriPartial.Authority);

        Text = "Kada";
        BackColor = Color.FromArgb(246, 247, 251);
        if (companionAction != null) {
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.Manual;
            ShowInTaskbar = false;
            TopMost = true;
            BackColor = Color.White;
            Deactivate += (s, e) => {
                // Do not tear down a controller from inside a focus or COM callback.
                if (IsHandleCreated && !Disposing) BeginInvoke(new Action(() => {
                    if (!IsDisposed && !ContainsFocus && ActiveForm != this) Close();
                }));
            };
        } else {
            Icon = Mascot.Icon();
            FormBorderStyle = FormBorderStyle.Sizable;
            StartPosition = FormStartPosition.CenterScreen;
            ClientSize = new Size(1080, 760);
            MinimumSize = new Size(760, 560);
        }
        DoubleBuffered = true;

        Shown += (s, e) => StartWebView();
        SizeChanged += (s, e) => {
            SyncBounds();
            NotifyWindowState();
        };
        LocationChanged += (s, e) => {
            if (controller != null) {
                try { controller.NotifyParentWindowPositionChanged(); } catch { }
            }
        };
    }

    // Only called by the isolated --companion-test driver. Exercise the UI's own
    // close button so the regular message-origin and action checks run too.
    internal void ProbeCompanion() {
        if (webView == null || !FromUi(webView.get_Source(), allowedOrigin)) return;
        webView.ExecuteScript(@"(() => {
            if (location.hash !== '#companion') return;
            const root = document.querySelector('[data-companion]');
            if (!root) return;
            if (root.querySelector('[data-range-panel]')) {
                root.dataset.checkedRange = 'yes';
                root.querySelector('[data-back]')?.click();
            } else if (root.querySelector('[data-sync-invite]')) {
                if (root.dataset.checkedRange) root.querySelector('header button:last-child').click();
                else root.querySelector('[data-range-toggle]')?.click();
            }
        })()", IntPtr.Zero);
    }

    protected override bool ProcessCmdKey(ref Message msg, Keys keyData) {
        if (companionAction != null && keyData == Keys.Escape) {
            Close();
            return true;
        }
        return base.ProcessCmdKey(ref msg, keyData);
    }

    public void NavigateTo(string url) {
        pendingUrl = url;
        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        Show();
        Activate();
        if (webView != null) {
            try { webView.Navigate(url); } catch { }
        }
    }

    protected override void OnHandleCreated(EventArgs e) {
        base.OnHandleCreated(e);
        ApplyDwmFrame();
    }

    void ApplyDwmFrame() {
        try {
            int corner = DWMWCP_ROUND;
            DwmSetWindowAttribute(Handle, DWMWA_WINDOW_CORNER_PREFERENCE, ref corner, sizeof(int));
            int borderBgr = 0x00ECE1DC; // subtle cool hairline border (#DCE1EC in BGR)
            DwmSetWindowAttribute(Handle, DWMWA_BORDER_COLOR, ref borderBgr, sizeof(int));
            var margins = new MARGINS { Left = 0, Right = 0, Top = 1, Bottom = 0 };
            DwmExtendFrameIntoClientArea(Handle, ref margins);
        } catch { }
    }

    protected override void WndProc(ref Message m) {
        if (companionAction == null && m.Msg == WM_NCCALCSIZE && m.WParam != IntPtr.Zero) {
            var nccsp = (NCCALCSIZE_PARAMS)Marshal.PtrToStructure(m.LParam, typeof(NCCALCSIZE_PARAMS));
            int pad = GetSystemMetrics(SM_CXPADDEDBORDER);
            int frameX = GetSystemMetrics(SM_CXSIZEFRAME) + pad;
            int frameY = GetSystemMetrics(SM_CYSIZEFRAME) + pad;
            if (WindowState == FormWindowState.Maximized) {
                nccsp.rgrc0.Left += frameX;
                nccsp.rgrc0.Top += frameY;
                nccsp.rgrc0.Right -= frameX;
                nccsp.rgrc0.Bottom -= frameY;
            } else {
                // Keep Windows 11 exterior invisible resize margins on Left/Right/Bottom,
                // while reclaiming the entire top caption strip so UI starts at y = 0.
                nccsp.rgrc0.Left += frameX;
                nccsp.rgrc0.Right -= frameX;
                nccsp.rgrc0.Bottom -= frameY;
            }
            Marshal.StructureToPtr(nccsp, m.LParam, false);
            m.Result = IntPtr.Zero;
            return;
        }
        base.WndProc(ref m);
        if (m.Msg == 0x02E0) { // WM_DPICHANGED
            SyncBounds();
            if (controller != null) {
                try { controller.NotifyParentWindowPositionChanged(); } catch { }
            }
        }
    }

    void StartWebView() {
        if (initialized) return;
        initialized = true;
        try {
            var createEnv = EnsureLoader();
            if (createEnv == null) { TriggerFallback(); return; }
            string userData = Path.Combine(Program.Data, "webview2");
            Directory.CreateDirectory(userData);
            envHandler = new EnvCompleted((hr, envPtr) => {
                if (IsDisposed) return;
                try {
                    if (hr != 0 || envPtr == IntPtr.Zero) {
                        BeginInvoke(new Action(TriggerFallback));
                        return;
                    }
                    env = (ICoreWebView2Environment)Marshal.GetObjectForIUnknown(envPtr);
                    ctrlHandler = new CtrlCompleted((chr, ctrlPtr) => {
                        if (IsDisposed) return;
                        try {
                            if (chr != 0 || ctrlPtr == IntPtr.Zero) {
                                BeginInvoke(new Action(TriggerFallback));
                                return;
                            }
                            controller = (ICoreWebView2Controller)Marshal.GetObjectForIUnknown(ctrlPtr);
                            webView = controller.get_CoreWebView2();
                            var settings = webView.get_Settings();
                            settings.put_IsScriptEnabled(1);
                            settings.put_IsWebMessageEnabled(1);
                            settings.put_AreDefaultScriptDialogsEnabled(1);
                            settings.put_IsStatusBarEnabled(0);
                            settings.put_AreDefaultContextMenusEnabled(0);
                            settings.put_IsZoomControlEnabled(0);
                            settings.put_IsBuiltInErrorPageEnabled(0);
                            settings.put_AreDevToolsEnabled(0);

                            msgHandler = new MessageReceived(HandleWebMessage);
                            long token;
                            webView.add_WebMessageReceived(msgHandler, out token);

                            SyncBounds();
                            controller.put_IsVisible(1);
                            NotifyWindowState();
                            webView.Navigate(pendingUrl);
                        } catch {
                            BeginInvoke(new Action(TriggerFallback));
                        }
                    });
                    int ctrlHr = env.CreateCoreWebView2Controller(Handle, ctrlHandler);
                    if (ctrlHr != 0) BeginInvoke(new Action(TriggerFallback));
                } catch {
                    BeginInvoke(new Action(TriggerFallback));
                }
            });
            int envHr = createEnv(true, 0, userData, IntPtr.Zero, envHandler);
            if (envHr != 0) TriggerFallback();
        } catch {
            TriggerFallback();
        }
    }

    void SyncBounds() {
        if (controller == null || IsDisposed) return;
        try {
            controller.put_Bounds(new WebViewRect {
                Left = 0,
                Top = 0,
                Right = Math.Max(1, ClientSize.Width),
                Bottom = Math.Max(1, ClientSize.Height)
            });
        } catch { }
    }

    void NotifyWindowState() {
        if (webView == null || IsDisposed) return;
        try {
            webView.PostWebMessageAsJson(Json.Write(new {
                type = "window-state",
                maximized = WindowState == FormWindowState.Maximized
            }));
        } catch { }
    }

    static internal bool FromUi(string source, string origin) {
        Uri uri;
        return Uri.TryCreate(source, UriKind.Absolute, out uri) && uri.AbsolutePath == "/" &&
            uri.UserInfo.Length == 0 && uri.GetLeftPart(UriPartial.Authority) == origin;
    }

    // Only fixed destinations and opaque capsule IDs may enter the browser URL.
    static internal bool ManagementRoute(string action) {
        return action == "manage" || action == "connect" || action == "settings" ||
            action == "model" || action == "projects" ||
            (action != null && System.Text.RegularExpressions.Regex.IsMatch(action, @"\A(?:projects|connect)/[0-9a-f]{16}\z"));
    }

    void HandleWebMessage(string source, string raw) {
        if (IsDisposed || Disposing || string.IsNullOrEmpty(raw) || !FromUi(source, allowedOrigin)) return;
        try {
            var payload = Json.Read(raw);
            if (Json.Text(payload, "type") != "window") return;
            var action = Json.Text(payload, "action");
            if (companionAction != null) {
                if (action == "reauth") {
                    var _ = ReauthAsync();
                } else if (action == "close" || ManagementRoute(action) ||
                           action == "hide-pet" || action == "show-pet") {
                    BeginInvoke(new Action(() => { if (!IsDisposed) companionAction(action); }));
                }
            } else if (action == "drag") {
                ReleaseCapture();
                SendMessage(Handle, WM_NCLBUTTONDOWN, (IntPtr)HTCAPTION, IntPtr.Zero);
            } else if (action == "minimize") {
                WindowState = FormWindowState.Minimized;
            } else if (action == "maximize") {
                WindowState = WindowState == FormWindowState.Maximized ? FormWindowState.Normal : FormWindowState.Maximized;
                NotifyWindowState();
            } else if (action == "close") {
                Close();
            } else if (action == "pick-workspace") {
                PickWorkspace();
            } else if (action == "sync-state") {
                NotifyWindowState();
            } else if (action == "reauth") {
                var _ = ReauthAsync();
            }
        } catch { }
    }

    async Task ReauthAsync() {
        if (reauthing || IsDisposed || refreshSession == null) return;
        reauthing = true;
        try {
            var nextUrl = await refreshSession();
            if (!IsDisposed && webView != null && !string.IsNullOrEmpty(nextUrl)) {
                pendingUrl = nextUrl;
                webView.Navigate(nextUrl);
            }
        } catch { } finally {
            reauthing = false;
        }
    }

    void PickWorkspace() {
        using (var dialog = new FolderBrowserDialog {
            Description = "选择 Kada 工作区目录",
            ShowNewFolderButton = true
        }) {
            var defaultDir = Path.Combine(Program.Data, "workspace");
            if (Directory.Exists(defaultDir)) dialog.SelectedPath = defaultDir;
            if (dialog.ShowDialog(this) == DialogResult.OK && !string.IsNullOrWhiteSpace(dialog.SelectedPath) && webView != null) {
                try {
                    webView.PostWebMessageAsJson(Json.Write(new {
                        type = "workspace-picked",
                        path = dialog.SelectedPath
                    }));
                } catch { }
            }
        }
    }

    void TriggerFallback() {
        if (fellBack || IsDisposed) return;
        fellBack = true;
        var url = pendingUrl;
        Close();
        if (onFallback != null) onFallback(url);
    }

    protected override void OnFormClosed(FormClosedEventArgs e) {
        try { if (controller != null) controller.Close(); } catch { }
        controller = null;
        webView = null;
        env = null;
        base.OnFormClosed(e);
    }
}
