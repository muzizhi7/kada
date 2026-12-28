using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Runtime.InteropServices;
using System.Text;
using System.Security.Cryptography;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

static class Json {
    public static string Write(object value) { return new JavaScriptSerializer().Serialize(value); }
    public static object Read(string value) { return new JavaScriptSerializer { MaxJsonLength = 4000000 }.DeserializeObject(value); }
    public static Dictionary<string, object> Obj(object value) { return value as Dictionary<string, object> ?? new Dictionary<string, object>(); }
    public static object Get(object value, string key) { object result; return Obj(value).TryGetValue(key, out result) ? result : null; }
    public static string Text(object value, string key) { return Convert.ToString(Get(value, key)); }
    public static object[] Rows(object value) { return value as object[] ?? new object[0]; }
}

static class Program {
    public static readonly string Root = AppDomain.CurrentDomain.BaseDirectory;
    public static readonly string Data = DataDirectory();
    public static readonly string ConfigFile = Path.Combine(Data, "windows.config.json");
    public static readonly Color Ink = Color.FromArgb(44, 41, 57), Purple = Color.FromArgb(113, 73, 180), Pale = Color.FromArgb(248, 246, 252);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    static void EnableHighDpi() {
        try { if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return; } catch { }
        try { SetProcessDPIAware(); } catch { }
    }
    static string DataDirectory() {
        var selected = Environment.GetEnvironmentVariable("KADA_WINDOWS_DATA_DIR");
        if (String.IsNullOrWhiteSpace(selected)) return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "KadaWindows", "data");
        if (!Path.IsPathRooted(selected)) throw new Exception("KADA_WINDOWS_DATA_DIR must be absolute");
        return Path.GetFullPath(selected).TrimEnd(Path.DirectorySeparatorChar);
    }
    static string MutexName() { if(String.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("KADA_WINDOWS_DATA_DIR")))return "Local\\KadaWindowsPet-Luke-v1"; using (var sha = SHA256.Create()) return "Local\\KadaWindowsPet-" + BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(Data.ToUpperInvariant()))).Replace("-", "").Substring(0,24); }
    [STAThread] public static void Main(string[] args) {
        bool selfTest = args.Contains("--self-test");
        bool windowTest = args.Contains("--window-test");
        bool testing = selfTest || windowTest;
        // Reject before creating files or contacting the daemon in a real profile.
        if (testing && (args.Length != 1 || String.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("KADA_WINDOWS_DATA_DIR")) ||
                         (Directory.Exists(Data) && Directory.EnumerateFileSystemEntries(Data).Any()))) {
            Environment.ExitCode = 2;
            return;
        }
        bool owner;
        using (var mutex = new Mutex(true, MutexName(), out owner)) {
            if (!owner) { if (testing) Environment.ExitCode = 2; return; }
            Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
            Application.ThreadException += (sender, e) => {
                if (testing) { Environment.ExitCode = 1; Application.ExitThread(); }
                else MessageBox.Show(e.Exception.Message, "Kada");
            };
            EnableHighDpi();
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Directory.CreateDirectory(Data);
            if (!File.Exists(ConfigFile)) File.WriteAllText(ConfigFile, Json.Write(new { dataDir = Data, port = Convert.ToInt32(Environment.GetEnvironmentVariable("KADA_WINDOWS_PORT") ?? "14317"), maxSubagents = 3, maxDurationMs = 3600000, maxEstimatedCostUsd = 0.25, discovery = true, web = false, learning = false, review = false }), new UTF8Encoding(false));
            if (selfTest) {
                try { SelfTest.Run(); }
                catch (Exception) { Environment.ExitCode = 1; } // Details in windows-pet-selftest.log
                return;
            }
            if (windowTest) {
                using (var probe = new PetForm(true)) Application.Run(probe);
                return;
            }
            var pet = new PetForm();
            if (args.Contains("--open-chat")) pet.Shown += (sender, e) => pet.BeginInvoke(new Action(pet.OpenChat));
            Application.Run(pet);
        }
    }
    public static Button Button(string title) {
        return new Button { Text = title, AutoSize = true, MinimumSize = new Size(82, 34), FlatStyle = FlatStyle.Flat, BackColor = Color.White, ForeColor = Ink, Cursor = Cursors.Hand, Margin = new Padding(4), Padding = new Padding(6, 2, 6, 2) };
    }
    public static void OpenFolder(string directory) {
        if (Directory.Exists(directory)) Process.Start(new ProcessStartInfo("explorer.exe", "\"" + directory + "\"") { UseShellExecute = true });
    }
    public static void OpenWebUi(string url) {
        var browsers = new[] {
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "Microsoft", "Edge", "Application", "msedge.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Microsoft", "Edge", "Application", "msedge.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Google", "Chrome", "Application", "chrome.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "Google", "Chrome", "Application", "chrome.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Google", "Chrome", "Application", "chrome.exe"),
        };
        var exe = browsers.FirstOrDefault(File.Exists);
        if (exe != null) {
            var profile = Path.Combine(Data, "ui-shell");
            Directory.CreateDirectory(profile);
            Process.Start(new ProcessStartInfo(exe, "--app=\"" + url + "\" --window-size=980,860 --user-data-dir=\"" + profile + "\"") { UseShellExecute = false });
            return;
        }
        Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
    }
}

sealed class Backend : IDisposable {
    readonly HttpClient http;
    readonly int port;
    public Backend() {
        var config = Json.Read(File.ReadAllText(Program.ConfigFile));
        port = Convert.ToInt32(Json.Get(config, "port"));
        http = new HttpClient(new HttpClientHandler { UseProxy = false, AllowAutoRedirect = false }) { Timeout = TimeSpan.FromSeconds(25) };
    }
    public async Task<object> Call(string path, object body = null) {
        var request = new HttpRequestMessage(body == null ? HttpMethod.Get : HttpMethod.Post, "http://127.0.0.1:" + port + path);
        request.Headers.Add("Authorization", "Bearer " + File.ReadAllText(Path.Combine(Program.Data, "token")).Trim());
        if (body != null) request.Content = new StringContent(Json.Write(body), Encoding.UTF8, "application/json");
        using (request) using (var response = await http.SendAsync(request)) {
            var value = Json.Read(await response.Content.ReadAsStringAsync());
            if (!response.IsSuccessStatusCode) throw new Exception(Json.Text(value, "error"));
            return value;
        }
    }
    public async Task<string> Host(bool demo) {
        var info = new ProcessStartInfo(Path.Combine(Program.Root, "runtime", "node.exe")) {
            Arguments = "\"" + Path.Combine(Program.Root, "windows-host.mjs") + "\" \"" + Program.ConfigFile + "\"" + (demo ? " --demo" : ""),
            WorkingDirectory = Program.Root, UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8
        };
        foreach (var name in new[] { "MODEL_PROVIDER", "MODEL_ID", "HARNESS_DATA_DIR", "HARNESS_PORT", "NODE_OPTIONS" }) info.EnvironmentVariables.Remove(name);
        using (var process = Process.Start(info)) {
            var stdout = process.StandardOutput.ReadToEndAsync();
            var stderr = process.StandardError.ReadToEndAsync();
            int limit = demo ? 90000 : 30000;
            bool completed = await Task.Run(() => process.WaitForExit(limit));
            if (!completed) { process.Kill(); throw new Exception("启动超时，请在数据目录查看 daemon.log。"); }
            var result = await stdout;
            await stderr;
            if (process.ExitCode != 0) throw new Exception("后台未能启动，请在数据目录查看 daemon.log。未更改已有任务。");
            return result;
        }
    }
    public void Dispose() { http.Dispose(); }
}

static class Mascot {
    public static GraphicsPath Shape(PointF[] points, float dx, float dy) {
        var path = new GraphicsPath(); path.AddPolygon(points.Select(p => new PointF(p.X + dx, p.Y + dy)).ToArray()); return path;
    }
    static void Rect(Graphics g, float x, float y, float w, float h, Color color) { using (var brush = new SolidBrush(color)) g.FillRectangle(brush, x, y, w, h); }
    static void Module(Graphics g, PointF[] points, Color top, Color bottom) {
        using (var shadow = Shape(points, 3, 4)) using (var brush = new SolidBrush(Color.FromArgb(76, 51, 108))) g.FillPath(brush, shadow);
        using (var path = Shape(points, 0, 0)) using (var brush = new LinearGradientBrush(new Rectangle(10, 25, 145, 100), top, bottom, 90)) g.FillPath(brush, path);
    }
    public static void Draw(Graphics g, float scale, bool blink, bool working, bool delivered) {
        var saved = g.Save(); g.ScaleTransform(scale, scale); g.SmoothingMode = SmoothingMode.AntiAlias;
        using (var shadow = new SolidBrush(Color.FromArgb(42, 64, 53, 82))) g.FillEllipse(shadow, 25, 129, 115, 6);
        Rect(g, 62, 111, 15, 14, Color.FromArgb(43, 45, 57)); Rect(g, 113, 111, 15, 14, Color.FromArgb(43, 45, 57));
        Rect(g, 77, 48, 25, 15, Color.FromArgb(171, 171, 181)); Rect(g, 57, 95, 28, 15, Color.FromArgb(151, 151, 165));
        Rect(g, 49, 61, 62, 38, Color.FromArgb(43, 45, 57));
        Module(g, new[] { new PointF(34,30),new PointF(69,30),new PointF(69,47),new PointF(88,47),new PointF(88,62),new PointF(54,62),new PointF(54,91),new PointF(70,91),new PointF(70,107),new PointF(34,107),new PointF(34,91),new PointF(18,91),new PointF(18,48),new PointF(34,48) }, Color.FromArgb(145, 100, 212), Color.FromArgb(98, 58, 157));
        Module(g, new[] { new PointF(103,59),new PointF(122,59),new PointF(122,76),new PointF(140,76),new PointF(140,113),new PointF(73,113),new PointF(73,97),new PointF(91,97),new PointF(91,59) }, Color.FromArgb(231, 216, 249), Color.FromArgb(193, 169, 218));
        float eye = blink ? 2 : working ? 5 : 9;
        Rect(g, 64, 72 + (9-eye)/2, 9, eye, Color.FromArgb(186, 247, 212)); Rect(g, 83, 72 + (9-eye)/2, 9, eye, Color.FromArgb(186, 247, 212));
        if (delivered) { Rect(g, 132, 80, 23, 22, Color.White); using (var pen = new Pen(Color.FromArgb(64, 158, 121), 2.5f)) g.DrawLines(pen, new[] { new PointF(137,91),new PointF(142,96),new PointF(151,86) }); }
        g.Restore(saved);
    }
    public static Icon Icon() {
        using (var image = new Bitmap(64,64)) using (var g = Graphics.FromImage(image)) { g.TranslateTransform(0,-7); Draw(g,0.43f,false,false,false); return System.Drawing.Icon.FromHandle(image.GetHicon()); }
    }
}

sealed class PetForm : Form {
    readonly Backend backend = new Backend();
    readonly System.Windows.Forms.Timer animation = new System.Windows.Forms.Timer { Interval = 160 };
    readonly System.Windows.Forms.Timer notifications = new System.Windows.Forms.Timer { Interval = 60000 };
    bool claiming;
    readonly NotifyIcon tray;
    readonly ContextMenuStrip menu;
    NativeWebUiForm webUi;
    ChatForm chat;
    Point dragAt, startAt;
    bool dragged;
    int frame;
    public string Status = "正在连接本机后台";
    public bool Working, Delivered;
    public PetForm(bool windowTest = false) {
        Text = "Kada 桌面宠物"; FormBorderStyle = FormBorderStyle.None; ShowInTaskbar = windowTest; TopMost = !windowTest;
        ClientSize = new Size(240, 224); BackColor = TransparencyKey = Color.Magenta; DoubleBuffered = true;
        StartPosition = FormStartPosition.Manual; var screen = Screen.PrimaryScreen.WorkingArea;
        Location = new Point(screen.Right - Width - 38, screen.Bottom - Height - 18);
        if (windowTest) {
            // Show the real native form and its painted mascot, without starting a browser,
            // the tray menu, or a second daemon. The verifier closes this exact window.
            Text = "Kada WinForms smoke";
            var watchdog = new System.Windows.Forms.Timer { Interval = 60000 };
            watchdog.Tick += (s,e) => { Environment.ExitCode = 3; Close(); };
            Shown += (s,e) => {
                watchdog.Start();
                Refresh();
                if (!Visible || !IsHandleCreated) throw new Exception("Native window did not open");
                File.WriteAllText(Path.Combine(Program.Data, "window.handle"), Handle.ToInt64().ToString());
            };
            FormClosed += (s,e) => {
                watchdog.Dispose(); notifications.Dispose(); animation.Dispose(); backend.Dispose();
            };
            return;
        }
        LoadPosition(); Cursor = Cursors.Hand;
        menu = new ContextMenuStrip();
        menu.Items.Add("打开 Kada 主窗口", null, async (s,e) => await OpenModernUi());
        menu.Items.Add("收件箱", null, (s,e) => { using(var form=new InboxForm(backend,OpenTask))form.ShowDialog(this); });
        menu.Items.Add("传统应急窗口", null, (s,e) => OpenLegacyChat());
        menu.Items.Add("打开数据目录", null, (s,e) => Program.OpenFolder(Program.Data));
        menu.Items.Add("隐藏宠物", null, (s,e) => Hide());
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("退出宠物（后台任务保留）", null, (s,e) => Close());
        menu.Items.Add("停止后台并退出", null, async (s,e) => {
            if (MessageBox.Show("停止后台会中断当前运行。请先保存工作，再确认退出。", "Kada",
                MessageBoxButtons.OKCancel, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) != DialogResult.OK) return;
            try {
                await backend.Call("/v1/shutdown", new { confirmed = true });
                Close();
            } catch (Exception ex) { MessageBox.Show("未能停止后台，请检查数据目录中的 daemon.log。\n" + ex.Message, "Kada"); }
        });
        ContextMenuStrip = menu;
        tray = new NotifyIcon { Text = "Kada · Windows 桌面伙伴", Icon = Mascot.Icon(), Visible = true, ContextMenuStrip = menu };
        tray.DoubleClick += async (s,e) => { Show(); await OpenModernUi(); };
        tray.BalloonTipClicked += (s,e) => { using(var form=new InboxForm(backend,OpenTask))form.ShowDialog(this); };
        notifications.Tick += async(s,e) => await ClaimNotifications();
        animation.Tick += (s,e) => { frame++; Invalidate(); }; animation.Start();
        MouseDown += (s,e) => { if (e.Button == MouseButtons.Left) { dragAt = Cursor.Position; startAt = Location; dragged = false; } };
        MouseMove += (s,e) => { if (e.Button == MouseButtons.Left) { var delta = new Size(Cursor.Position.X-dragAt.X, Cursor.Position.Y-dragAt.Y); if (Math.Abs(delta.Width)+Math.Abs(delta.Height)>5) dragged = true; if (dragged) Location = startAt+delta; } };
        MouseUp += async (s,e) => { if (e.Button == MouseButtons.Left) { if (!dragged) await OpenModernUi(); else SavePosition(); } };
        Shown += async (s,e) => { await StartBackend(); await OpenModernUi(); notifications.Start(); await ClaimNotifications(); };
        FormClosed += (s,e) => { notifications.Dispose(); animation.Dispose(); tray.Visible=false; tray.Dispose(); if(webUi!=null&&!webUi.IsDisposed) webUi.Close(); if(chat!=null) chat.Dispose(); backend.Dispose(); };
    }
    async Task StartBackend() {
        try { await backend.Host(false); var portrait = await backend.Call("/v1/portrait"); Status = String.IsNullOrEmpty(Json.Text(portrait,"model")) ? "点我设置模型" : "点击开始对话"; }
        catch { Status = "后台连接失败 · 点我查看"; }
        Invalidate();
    }
    void LoadPosition() { try { var data = Json.Read(File.ReadAllText(Path.Combine(Program.Data,"pet-position.json"))); var point=new Point(Convert.ToInt32(Json.Get(data,"x")),Convert.ToInt32(Json.Get(data,"y"))); if (Screen.AllScreens.Any(s=>s.WorkingArea.Contains(new Point(point.X+Width/2,point.Y+Height/2)))) Location=point; } catch { } }
    void SavePosition() { File.WriteAllText(Path.Combine(Program.Data,"pet-position.json"), Json.Write(new { x=Left,y=Top })); }
    bool openingUi;
    async Task<string> MintUiUrl() {
        await backend.Host(false);
        var session = await backend.Call("/v1/ui-session", new {});
        var url = Json.Text(session, "url");
        if (String.IsNullOrEmpty(url)) throw new Exception("未能创建本机界面会话");
        return url;
    }
    public async Task OpenModernUi() {
        if (openingUi) return;
        openingUi = true;
        try {
            var url = await MintUiUrl();
            if (NativeWebUiForm.IsRuntimeAvailable()) {
                if (webUi != null && !webUi.IsDisposed) {
                    webUi.NavigateTo(url);
                } else {
                    webUi = new NativeWebUiForm(url, Program.OpenWebUi, MintUiUrl);
                    webUi.FormClosed += (s, e) => { if (ReferenceEquals(webUi, s)) webUi = null; };
                    webUi.Show();
                    webUi.Activate();
                }
                return;
            }
            Program.OpenWebUi(url);
        } catch (Exception e) {
            Status = "启动界面失败 · " + e.Message;
            Invalidate();
            OpenLegacyChat();
        } finally { openingUi = false; }
    }
    public void OpenChat() { var _ = OpenModernUi(); }
    public void OpenLegacyChat() { if(chat==null||chat.IsDisposed) chat=new ChatForm(backend,this); chat.Show(); chat.Activate(); }
    public void OpenTask(string id) { var _ = OpenModernUi(); }
    async Task ClaimNotifications() { if(claiming||IsDisposed)return;claiming=true;try{var inbox=await backend.Call("/v1/inbox",new{action="claim"});var items=Json.Rows(Json.Get(inbox,"notifications"));if(items.Length>0)tray.ShowBalloonTip(8000,"Kada · "+items.Length+" 条更新",String.Join("\n",items.Take(3).Select(x=>Json.Text(x,"title"))),ToolTipIcon.Info);}catch{ }finally{claiming=false;} }
    protected override void OnPaint(PaintEventArgs e) {
        base.OnPaint(e); Mascot.Draw(e.Graphics,1.5f,frame%28==0,Working,Delivered);
        var bounds = new Rectangle(10,199,220,23);
        using(var brush=new SolidBrush(Color.FromArgb(247,244,253))) e.Graphics.FillRectangle(brush,bounds);
        TextRenderer.DrawText(e.Graphics,"Kada  ·  "+Status,new Font("Microsoft YaHei UI",9),bounds,Program.Ink,TextFormatFlags.HorizontalCenter|TextFormatFlags.VerticalCenter|TextFormatFlags.EndEllipsis);
    }
}

sealed class ChatForm : Form {
    readonly Backend api;
    readonly PetForm pet;
    readonly RichTextBox transcript = new RichTextBox { Dock=DockStyle.Fill,ReadOnly=true,BorderStyle=BorderStyle.FixedSingle,BackColor=Color.White,Font=new Font("Microsoft YaHei UI",10),DetectUrls=false };
    readonly TextBox input = new TextBox { Multiline=true,Dock=DockStyle.Fill,ScrollBars=ScrollBars.Vertical,Font=new Font("Microsoft YaHei UI",10),MaxLength=12000,AcceptsReturn=true };
    readonly TextBox workspace = new TextBox { Dock=DockStyle.Fill };
    readonly Label status = new Label { AutoSize=true,ForeColor=Color.FromArgb(100,92,116),Text="正在连接本机后台…",Margin=new Padding(0,0,0,10) };
    readonly Button send=Program.Button("发送"), confirm=Program.Button("确认任务与预算"), reject=Program.Button("拒绝并说明"), pause=Program.Button("暂停"), resume=Program.Button("恢复"), cancel=Program.Button("取消任务");
    readonly ComboBox tasks = new ComboBox { DropDownStyle=ComboBoxStyle.DropDownList,Width=330,DisplayMember="Title" };
    readonly System.Windows.Forms.Timer poll = new System.Windows.Forms.Timer { Interval=1800 };
    readonly HashSet<string> shown = new HashSet<string>();
    object view;
    string taskId;
    bool refreshing, sending, loadingList, modelReady, demoRunning;
    sealed class TaskItem { public string Id; public string Title {get;set;} }
    public ChatForm(Backend backend,PetForm owner) {
        api=backend; pet=owner; Text="Kada · Windows 适配版"; Icon=Mascot.Icon(); ClientSize=new Size(660,730); MinimumSize=new Size(610,650); StartPosition=FormStartPosition.CenterScreen;
        BackColor=Program.Pale; ForeColor=Program.Ink; Font=new Font("Microsoft YaHei UI",9); AutoScaleMode=AutoScaleMode.Dpi;
        var root=new TableLayoutPanel {Dock=DockStyle.Fill,ColumnCount=1,RowCount=10,Padding=new Padding(22)};
        foreach (var height in new float[]{39,30,45,42,0,26,34,88,44,27}) root.RowStyles.Add(height==0?new RowStyle(SizeType.Percent,100):new RowStyle(SizeType.Absolute,height));
        Controls.Add(root);
        root.Controls.Add(new Label {Text="Kada  /  桌面伙伴",Font=new Font("Microsoft YaHei UI",19,FontStyle.Bold),AutoSize=true},0,0); root.Controls.Add(status,0,1);
        var tools=new FlowLayoutPanel {Dock=DockStyle.Fill,WrapContents=false,Margin=Padding.Empty}; root.Controls.Add(tools,0,2);
        var settings=Program.Button("模型设置"); settings.Click+=async(s,e)=>{using(var form=new SettingsForm(api))form.ShowDialog(this);await RefreshModel();}; tools.Controls.Add(settings);
        var demo=Program.Button("试试离线演示"); demo.Click+=async(s,e)=>await RunDemo(); tools.Controls.Add(demo);
        var data=Program.Button("数据目录"); data.Click+=(s,e)=>Program.OpenFolder(Program.Data);tools.Controls.Add(data);
        var capabilities=Program.Button("更多能力");var capabilityMenu=new ContextMenuStrip();
        capabilityMenu.Items.Add("收件箱与安静时段",null,(s,e)=>{using(var form=new InboxForm(api,pet.OpenTask))form.ShowDialog(this);});
        capabilityMenu.Items.Add("复制我的画像（Copy Pack）",null,async(s,e)=>{try{var query=Directory.Exists(workspace.Text)?"?workspace="+Uri.EscapeDataString(workspace.Text)+"&handoff=1":"";var pack=await api.Call("/v1/environment/profile"+query);var markdown=Json.Text(pack,"markdown");if(Convert.ToInt32(Json.Get(pack,"itemCount"))==0){Append("提示","当前暂无可导出的已确认偏好或项目约定。");return;}Clipboard.SetText(markdown);Append("画像已复制","已将画像 Copy Pack（"+Json.Text(pack,"itemCount")+" 条）复制到剪贴板，可直接粘贴给其他 AI 助手使用。");}catch(Exception ex){Append("提示",ex.Message);}});
        capabilityMenu.Items.Add("一键撤销上次记忆修改",null,async(s,e)=>{try{await api.Call("/v1/environment/memory",new{action="undo"});Append("已撤销","已恢复最近一次记忆编辑、遗忘或审批。");}catch(Exception ex){Append("提示",ex.Message);}});
        capabilityMenu.Items.Add("创建定时提醒/任务",null,(s,e)=>{using(var form=new AutomationForm(api,workspace.Text,pet.OpenTask))form.ShowDialog(this);});
        capabilityMenu.Items.Add("补跑漏过的一轮",null,async(s,e)=>{if(String.IsNullOrEmpty(taskId)){Append("提示","先选择自动化任务。");return;}try{var raw=await api.Call("/v1/tasks/"+taskId);var history=Json.Rows(Json.Get(Json.Get(raw,"automation"),"history")).Where(x=>new[]{"skipped_missed","skipped_overlap"}.Contains(Json.Text(x,"status"))).ToArray();using(var prompt=new TextPrompt("补跑一次","沿用原范围、累计预算和每日限制。相同事件只补跑一次。\n"+Json.Write(history),"选定漏跑事件 key","")){if(prompt.ShowDialog(this)!=DialogResult.OK)return;var chosen=history.FirstOrDefault(x=>Json.Text(x,"key")==prompt.Value);if(chosen==null)throw new Exception("请选择显示的漏跑事件 key。");await api.Call("/v1/automations/makeup",new{id=taskId,eventKey=prompt.Value,confirmed=true});await RefreshView();}}catch(Exception ex){Append("提示",ex.Message);}});
        capabilityMenu.Items.Add("本机记忆授权",null,(s,e)=>{using(var form=new MemoryConsentForm(api))form.ShowDialog(this);});
        capabilities.Click+=(s,e)=>capabilityMenu.Show(capabilities,new Point(0,capabilities.Height));tools.Controls.Add(capabilities);
        var taskbar=new FlowLayoutPanel {Dock=DockStyle.Fill,WrapContents=false,Margin=Padding.Empty};taskbar.Controls.Add(tasks);
        var fresh=Program.Button("新对话"); fresh.Click+=(s,e)=>{taskId=null;view=null;shown.Clear();transcript.Clear();tasks.SelectedIndex=-1;Append("Kada","新对话已准备好。选择项目目录后，告诉我想做什么。");UpdateActions();};taskbar.Controls.Add(fresh); root.Controls.Add(taskbar,0,3);
        tasks.SelectedIndexChanged+=async(s,e)=>{if(loadingList)return;var item=tasks.SelectedItem as TaskItem;if(item!=null){taskId=item.Id;shown.Clear();transcript.Clear();view=null;await RefreshView();}};
        root.Controls.Add(transcript,0,4);root.Controls.Add(new Label{Text="项目目录 · 任务仅在确认后执行",AutoSize=true,Margin=new Padding(0,7,0,0)},0,5);
        var paths=new TableLayoutPanel {Dock=DockStyle.Fill,ColumnCount=2,Margin=Padding.Empty};paths.ColumnStyles.Add(new ColumnStyle(SizeType.Percent,100));paths.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute,80));paths.Controls.Add(workspace,0,0);
        workspace.Text=Path.Combine(Program.Data,"workspace");Directory.CreateDirectory(workspace.Text);var browse=Program.Button("选择");browse.MinimumSize=new Size(65,25);browse.Click+=(s,e)=>{using(var folder=new FolderBrowserDialog{SelectedPath=workspace.Text})if(folder.ShowDialog(this)==DialogResult.OK)workspace.Text=folder.SelectedPath;};paths.Controls.Add(browse,1,0);root.Controls.Add(paths,0,6);
        root.Controls.Add(input,0,7); input.KeyDown+=async(s,e)=>{if(e.Control&&e.KeyCode==Keys.Enter){e.SuppressKeyPress=true;await Send();}};
        var actions=new FlowLayoutPanel {Dock=DockStyle.Fill,WrapContents=false,Margin=Padding.Empty}; foreach(var button in new[]{send,confirm,reject,pause,resume,cancel}){button.MinimumSize=new Size(60,34);button.Padding=new Padding(3,2,3,2);actions.Controls.Add(button);}root.Controls.Add(actions,0,8);
        send.BackColor=Program.Purple;send.ForeColor=Color.White;send.Click+=async(s,e)=>await Send();confirm.Click+=async(s,e)=>{if(Json.Text(view,"status")=="awaiting_approval")await DecideApproval(true);else await ControlTask("confirm");};reject.Click+=async(s,e)=>await DecideApproval(false);pause.Click+=async(s,e)=>await ControlTask("pause");resume.Click+=async(s,e)=>await ControlTask("resume");cancel.Click+=async(s,e)=>await ControlTask("cancel");
        root.Controls.Add(new Label{Text="Ctrl + Enter 发送  ·  记忆需主动授权  ·  关闭窗口不停止后台任务",AutoSize=true,ForeColor=Color.FromArgb(112,104,127),Margin=new Padding(0,6,0,0)},0,9);
        Append("Kada","我已在 Windows 桌面待命。\n\n先点“试试离线演示”，无需密钥，也不会产生模型费用。\n连接模型后即可直接聊天，实际任务会先展示说明和预算供你确认。\n\n这是本机 Windows 适配版，原项目桌面界面仅支持 macOS。");
        UpdateActions();poll.Tick+=async(s,e)=>await RefreshView();Shown+=async(s,e)=>{await RefreshModel();await LoadTasks();poll.Start();};FormClosed+=(s,e)=>poll.Dispose();
    }
    void Append(string role,string text){transcript.SelectionStart=transcript.TextLength;transcript.SelectionColor=role=="你"?Program.Purple:Program.Ink;transcript.SelectionFont=new Font(transcript.Font,FontStyle.Bold);transcript.AppendText(role+"\n");transcript.SelectionFont=new Font(transcript.Font,FontStyle.Regular);transcript.AppendText(text+"\n\n");transcript.ScrollToCaret();}
    async Task RefreshModel(){try{await api.Host(false);var p=await api.Call("/v1/portrait");var model=Json.Text(p,"model");modelReady=!String.IsNullOrEmpty(model);status.Text=modelReady?"已连接  "+model:"本机后台已就绪 · 尚未配置模型";pet.Status=modelReady?"点击开始对话":"点我设置模型";}catch(Exception e){status.Text=e.Message;modelReady=false;}UpdateActions();}
    async Task LoadTasks(){try{var items=Json.Rows(await api.Call("/v1/tasks"));loadingList=true;tasks.Items.Clear();foreach(var row in items){var title=Json.Text(row,"objective");if(title.Length>32)title=title.Substring(0,32)+"…";var item=new TaskItem{Id=Json.Text(row,"id"),Title=title};tasks.Items.Add(item);if(item.Id==taskId)tasks.SelectedItem=item;}}catch(Exception e){status.Text=e.Message;}finally{loadingList=false;}}
    async Task Send(){if(sending)return;var text=input.Text.Trim();if(text.Length==0)return;if(!modelReady){Append("提示","请先在模型设置中连接你自己的模型，或者运行离线演示。");return;}if(!Directory.Exists(workspace.Text)){Append("提示","项目目录不存在，请重新选择。");return;}sending=true;UpdateActions();try{if(String.IsNullOrEmpty(taskId)){var created=await api.Call("/v1/tasks",new{objective=text,workspace=Path.GetFullPath(workspace.Text),mode="chat"});taskId=Json.Text(created,"id");shown.Clear();await LoadTasks();}else await api.Call("/v1/tasks/"+taskId+"/messages",new{message=text,requestId=Guid.NewGuid().ToString()});Append("你",text);input.Clear();await RefreshView();}catch(Exception e){Append("提示",e.Message);}finally{sending=false;UpdateActions();}}
    async Task RefreshView(){if(refreshing||String.IsNullOrEmpty(taskId)||IsDisposed)return;refreshing=true;try{view=await api.Call("/v1/tasks/"+taskId+"/view");var state=Json.Text(view,"status");pet.Working=new[]{"running","pending","verifying"}.Contains(state);pet.Delivered=state=="completed";pet.Status=StateText(state);status.Text=StateText(state)+"  ·  估算费用 $"+Convert.ToDouble(Json.Get(Json.Get(view,"budget"),"estimatedCostUsd")).ToString("0.0000");workspace.Enabled=false;workspace.Text=Json.Text(view,"workspace");
        var approval=Json.Get(view,"approval");if(state=="awaiting_approval"&&approval!=null&&shown.Add("approval:"+Json.Text(approval,"id")))Append("等待操作审批",Json.Text(approval,"proposal")+"\n\n"+Json.Text(approval,"reason")+"\n\n仅批准当前显示的提案。拒绝理由会返回原任务。");
        var wait=Json.Get(view,"wait");if(state=="waiting_trigger"&&wait!=null&&shown.Add("wait:"+Json.Text(wait,"id")))Append("已保存等待状态",Json.Write(wait));
        var reply=Json.Get(view,"reply");if(reply!=null&&shown.Add("reply:"+Json.Text(reply,"timestamp")))Append("Kada",Json.Text(reply,"text"));
        var brief=Json.Get(view,"brief");if(brief!=null&&shown.Add("brief:"+Json.Text(brief,"revision")))Append("任务说明 · 请核对",Brief(brief));
        var delivery=Json.Get(view,"delivery");if(delivery!=null&&shown.Add("delivery"))Append("交付",Json.Text(delivery,"summary")+"\n\n"+Json.Text(delivery,"verification"));
        var question=Json.Text(view,"question");if(question.Length>0&&shown.Add("q:"+question))Append("需要补充",question);
        if(new[]{"failed","blocked","budget_limited"}.Contains(state)&&shown.Add("reason:"+Json.Text(view,"reason")))Append("任务状态",Json.Text(view,"reason"));UpdateActions();
    }catch(Exception e){status.Text="连接暂时中断 · "+e.Message;}finally{refreshing=false;}}
    static string StateText(string state){switch(state){case"running":case"pending":return"正在处理";case"verifying":return"正在核验";case"awaiting_confirmation":return"等待你确认任务";case"awaiting_approval":return"等待操作审批";case"waiting_trigger":return"等待时间或文件变化";case"scheduled":return"已安排后续运行";case"answered":return"已回复";case"completed":return"已完成";case"paused":return"已暂停";case"cancelled":return"已取消";case"budget_limited":return"预算已到上限";case"clarifying":return"需要补充信息";default:return state;}}
    static string Brief(object brief){var text=new StringBuilder();text.AppendLine(Json.Text(brief,"outcome"));foreach(var key in new[]{"deliverables","inputs","scope","assumptions","questions"}){var rows=Json.Rows(Json.Get(brief,key));if(rows.Length>0){string label=key=="deliverables"?"交付内容":key=="inputs"?"输入资料":key=="scope"?"允许范围":key=="assumptions"?"假设":"待确认问题";text.AppendLine("\n"+label);foreach(var row in rows)text.AppendLine("• "+row);}}text.AppendLine("\n验收条件");foreach(var row in Json.Rows(Json.Get(brief,"criteria")))text.AppendLine("• "+Json.Text(row,"text")+"\n  "+Json.Write(Json.Get(row,"verification")));var budget=Json.Get(brief,"budget");text.AppendLine("\n预算上限 $"+Json.Text(budget,"maxEstimatedCostUsd")+" · 时长 "+(Convert.ToDouble(Json.Get(budget,"maxDurationMs"))/60000).ToString("0.#")+" 分钟");text.AppendLine("\n终端使用当前用户权限，没有系统沙箱。确认后会执行上述任务，模型可能收费。");return text.ToString();}
    void UpdateActions(){var state=Json.Text(view,"status");send.Enabled=!sending&&state!="awaiting_approval";confirm.Text=state=="awaiting_approval"?"批准当前操作":"确认任务与预算";confirm.Enabled=new[]{"awaiting_confirmation","awaiting_approval"}.Contains(state)&&!sending;reject.Visible=state=="awaiting_approval";reject.Enabled=!sending;pause.Enabled=new[]{"running","pending","verifying","scheduled","waiting_trigger","awaiting_approval"}.Contains(state)&&!sending;resume.Enabled=state=="paused"&&!sending;cancel.Enabled=!String.IsNullOrEmpty(taskId)&&!new[]{"cancelled","completed"}.Contains(state)&&!sending;workspace.Enabled=String.IsNullOrEmpty(taskId);}
    public async void AttachTask(string id){taskId=id;view=null;shown.Clear();transcript.Clear();await LoadTasks();await RefreshView();}
    async Task DecideApproval(bool approved){if(sending||Json.Text(view,"status")!="awaiting_approval")return;var displayed=Json.Get(view,"approval");var displayedId=Json.Text(displayed,"id");using(var reason=new TextPrompt(approved?"批准当前操作":"拒绝并说明",Json.Text(displayed,"proposal")+"\n\n"+Json.Text(displayed,"reason"),approved?"可选说明":"拒绝理由（会反馈给模型）","")){if(reason.ShowDialog(this)!=DialogResult.OK)return;if(!approved&&String.IsNullOrWhiteSpace(reason.Value)){Append("提示","拒绝时请说明原因。");return;}sending=true;UpdateActions();try{await api.Call("/v1/tasks/"+taskId+"/approval",new{approvalId=displayedId,approved,reason=reason.Value});await RefreshView();}catch(Exception e){Append("提示",e.Message);}finally{sending=false;UpdateActions();}}}
    async Task ControlTask(string action){if(view==null||sending)return;sending=true;UpdateActions();try{object body=new{};if(action=="confirm")body=new{revision=Json.Get(Json.Get(view,"brief"),"revision"),digest=Json.Text(view,"briefDigest")};await api.Call("/v1/tasks/"+taskId+"/"+action,body);await RefreshView();}catch(Exception e){Append("提示",e.Message);}finally{sending=false;UpdateActions();}}
    public async Task RunDemo(){if(demoRunning){Append("演示","离线演示正在运行，请稍候。");return;}demoRunning=true;pet.Working=true;pet.Status="离线演示中";Append("演示","正在运行真实 Pi 会话和文件操作，不调用线上模型。");try{var result=await api.Host(true);var last=result.Trim().Split('\n').Last();var report=Json.Text(Json.Read(last),"report");if(!File.Exists(report))throw new Exception("演示未生成报告。");Append("演示完成",File.ReadAllText(report)+"\n报告已保存在\n"+report);pet.Delivered=true;pet.Status="离线演示已完成";}catch(Exception e){Append("演示未完成",e.Message);pet.Status="演示未完成";}finally{demoRunning=false;pet.Working=false;}}
}

sealed class SettingsForm : Form {
    readonly Backend api;
    readonly ComboBox models=new ComboBox{DropDownStyle=ComboBoxStyle.DropDownList,Dock=DockStyle.Fill};
    readonly TextBox key=new TextBox{UseSystemPasswordChar=true,Dock=DockStyle.Fill,MaxLength=4096};
    readonly Label note=new Label{Dock=DockStyle.Fill,AutoSize=false};
    readonly Button connect=Program.Button("测试连接并保存");
    public SettingsForm(Backend backend){api=backend;Text="Kada · 模型设置";ClientSize=new Size(550,340);FormBorderStyle=FormBorderStyle.FixedDialog;MaximizeBox=false;MinimizeBox=false;StartPosition=FormStartPosition.CenterParent;Font=new Font("Microsoft YaHei UI",9);BackColor=Program.Pale;var root=new TableLayoutPanel{Dock=DockStyle.Fill,Padding=new Padding(24),ColumnCount=1,RowCount=7};foreach(var h in new[]{28,36,28,36,90,42,32})root.RowStyles.Add(new RowStyle(SizeType.Absolute,h));Controls.Add(root);root.Controls.Add(new Label{Text="选择模型",AutoSize=true},0,0);root.Controls.Add(models,0,1);root.Controls.Add(new Label{Text="你的 API Key",AutoSize=true},0,2);root.Controls.Add(key,0,3);root.Controls.Add(new Label{Dock=DockStyle.Fill,Text="测试仅向所选供应商发送 Reply OK，可能产生少量费用。\n密钥由原项目保存在本机数据目录的 desktop-model.json 明文文件中。请勿同步或分享该目录。不会自动读取或上传助手记忆。"},0,4);root.Controls.Add(connect,0,5);root.Controls.Add(note,0,6);Shown+=async(s,e)=>{try{var p=await api.Call("/v1/portrait");foreach(var model in Json.Rows(Json.Get(p,"models")))models.Items.Add(Convert.ToString(model));if(models.Items.Count>0)models.SelectedIndex=0;var current=Json.Text(p,"model");if(models.Items.Contains(current))models.SelectedItem=current;}catch(Exception ex){note.Text=ex.Message;}};connect.Click+=async(s,e)=>{if(models.SelectedItem==null||String.IsNullOrWhiteSpace(key.Text)){note.Text="请选择模型并填写密钥。";return;}connect.Enabled=false;note.Text="正在测试连接…";try{await api.Call("/v1/portrait",new{action="test",model=Convert.ToString(models.SelectedItem),apiKey=key.Text.Trim()});key.Clear();DialogResult=DialogResult.OK;Close();}catch(Exception ex){key.Clear();note.Text=ex.Message;}finally{connect.Enabled=true;}};}
}

static class SelfTest {
    static void PrepareRender(Control control) { var handle=control.Handle; control.PerformLayout(); foreach(Control child in control.Controls)PrepareRender(child); }
    static void Render(Form form,string name) { PrepareRender(form);using(var bmp=new Bitmap(form.Width,form.Height)){form.DrawToBitmap(bmp,new Rectangle(Point.Empty,bmp.Size));bmp.Save(Path.Combine(Program.Data,name));} }
    static T Field<T>(Form form,string name) where T:Control { return (T)form.Controls.Find(name,true).Single(); }
    static object Request(InboxSettingsForm form) { return Json.Read(Json.Write(form.BuildRequest())); }
    static void Reject(Action action) { bool rejected=false;try { action(); } catch { rejected=true; }if(!rejected)throw new Exception("Expected invalid dialog input to be rejected"); }
    static void TestDialogs(List<string> result) {
        var settings=Json.Read("{\"timezone\":\"Asia/Shanghai\",\"quiet\":{\"enabled\":true,\"start\":22,\"end\":8},\"groups\":[8,13,19]}");
        using(var form=new InboxSettingsForm(settings)) {
            var request=Request(form);if(Json.Write(Json.Get(request,"quiet"))!=Json.Write(Json.Get(settings,"quiet"))||Json.Text(request,"timezone")!="Asia/Shanghai"||Json.Rows(Json.Get(request,"groups")).Length!=3)throw new Exception("Inbox settings changed without an edit");
            var groups=Field<CheckedListBox>(form,"groups");for(int i=0;i<24;i++)groups.SetItemChecked(i,false);Reject(()=>form.BuildRequest());for(int i=0;i<7;i++)groups.SetItemChecked(i,true);Reject(()=>form.BuildRequest());
            for(int i=0;i<24;i++)groups.SetItemChecked(i,new[]{8,13,19}.Contains(i));Render(form,"inbox-settings-preview.png");
            form.Submit=payload=>{var failure=new TaskCompletionSource<object>();failure.SetException(new Exception("Invalid time zone"));return failure.Task;};
            if(form.Save().GetAwaiter().GetResult()||form.DialogResult!=DialogResult.None||Field<ComboBox>(form,"timezone").Text!="Asia/Shanghai")throw new Exception("Failed save discarded form input");
            form.Submit=payload=>Task.FromResult(payload);if(!form.Save().GetAwaiter().GetResult()||form.Result==null)throw new Exception("Form could not retry a failed save");
        }
        result.Add("PASS structured inbox settings retain values and reject empty or excessive groups");
    }
    public static void Run() {
        var result=new List<string>();
        using(var backend=new Backend()) {
            try {
                TestDialogs(result);
                SynchronizationContext.SetSynchronizationContext(null);
                backend.Host(false).GetAwaiter().GetResult();
                var portrait=backend.Call("/v1/portrait").GetAwaiter().GetResult();
                if(Json.Rows(Json.Get(portrait,"models")).Length==0)throw new Exception("No model choices");
                result.Add("PASS backend starts and returns supported models");
                var environment=backend.Call("/v1/environment").GetAwaiter().GetResult();
                if(!Object.Equals(Json.Get(environment,"enabled"),false))throw new Exception("Unexpected memory scan enabled");
                var selection = Json.Get(portrait, "selection");
                var live = backend.Call("/v1/environment/live-feed").GetAwaiter().GetResult();
                if (!Object.Equals(Json.Get(selection,"sessions"),false) || !Object.Equals(Json.Get(selection,"modelSessions"),false)
                    || !Object.Equals(Json.Get(live,"watching"),false)) throw new Exception("New profiles must not read or send session data");
                result.Add("PASS discovery, session watch and session sharing stay disabled");
                var ui = backend.Call("/v1/ui-session", new {}).GetAwaiter().GetResult();
                var config = Json.Read(File.ReadAllText(Program.ConfigFile));
                var expected = "http://127.0.0.1:" + Json.Text(config,"port") + "/?s=";
                if (!Json.Text(ui,"url").StartsWith(expected, StringComparison.Ordinal)) throw new Exception("Unexpected UI port");
                using (var browser = new HttpClient(new HttpClientHandler { UseProxy = false })) {
                    var html = browser.GetStringAsync(Json.Text(ui,"url")).GetAwaiter().GetResult();
                    if (!html.Contains("id=\"root\"")) throw new Exception("UI is missing");
                }
                result.Add("PASS one-time login and packaged UI on the configured port");
                backend.Call("/v1/tasks").GetAwaiter().GetResult();result.Add("PASS authenticated task list");
                var inbox=backend.Call("/v1/inbox").GetAwaiter().GetResult();
                if(Json.Get(inbox,"settings")==null)throw new Exception("Missing inbox settings");
                backend.Call("/v1/inbox",new{action="settings",quiet=new{enabled=true,start=0,end=0},groups=new[]{8,13,19}}).GetAwaiter().GetResult();
                var at=(long)(DateTime.UtcNow-new DateTime(1970,1,1,0,0,0,DateTimeKind.Utc)).TotalMilliseconds+2000;
                var task=backend.Call("/v1/automations",new{confirmed=true,workspace=Program.Data,spec=new{key="isolated-reminder",kind="reminder",objective="Self-test zero-model reminder",at,intervalMs=60000,maxOccurrences=1,maxRunsPerDay=1,runTimeoutMs=10000,missed="latest"}}).GetAwaiter().GetResult();
                var id=Json.Text(task,"id");object view=null;
                for(var i=0;i<120;i++){view=backend.Call("/v1/tasks/"+id+"/view").GetAwaiter().GetResult();if(Json.Text(view,"status")=="completed")break;Thread.Sleep(100);}
                if(Json.Text(view,"status")!="completed")throw new Exception("Reminder did not complete");
                if(Convert.ToDouble(Json.Get(Json.Get(view,"budget"),"estimatedCostUsd"))!=0)throw new Exception("Reminder used model budget");
                result.Add("PASS deterministic automation without model configuration or cost");
                inbox=backend.Call("/v1/inbox").GetAwaiter().GetResult();
                var row=Json.Rows(Json.Get(inbox,"items")).First(x=>Json.Text(x,"taskId")==id);
                var itemId=Json.Text(row,"id");backend.Call("/v1/inbox",new{action="read",ids=new[]{itemId}}).GetAwaiter().GetResult();
                inbox=backend.Call("/v1/inbox",new{action="undo",ids=new[]{itemId}}).GetAwaiter().GetResult();
                if(Object.Equals(Json.Get(Json.Rows(Json.Get(inbox,"items")).First(x=>Json.Text(x,"id")==itemId),"read"),true))throw new Exception("Inbox undo failed");
                inbox=backend.Call("/v1/inbox",new{action="claim"}).GetAwaiter().GetResult();
                if(Json.Rows(Json.Get(inbox,"notifications")).Length!=0)throw new Exception("Quiet hours emitted notifications");
                result.Add("PASS inbox read, undo and all-day quiet notification protection");
                using(var bmp=new Bitmap(240,224))using(var graphics=Graphics.FromImage(bmp)){graphics.Clear(Program.Pale);Mascot.Draw(graphics,1.5f,false,false,false);bmp.Save(Path.Combine(Program.Data,"mascot-preview.png"));}
                using(var form=new InboxForm(backend,_=>{}))Render(form,"inbox-preview.png");
                using(var form=new AutomationForm(backend,Program.Data,_=>{}))Render(form,"automation-preview.png");
                using(var form=new TextPrompt("批准当前操作","当前显示的提案内容","说明",""))Render(form,"approval-preview.png");
                result.Add("PASS mascot, inbox, automation and approval rendering");
            } catch(Exception ex) {
                result.Add("FAIL "+ex.ToString());throw;
            } finally {
                SynchronizationContext.SetSynchronizationContext(null);
                try {backend.Call("/v1/shutdown",new{confirmed=true}).GetAwaiter().GetResult();}catch{ }
                File.WriteAllLines(Path.Combine(Program.Data,"windows-pet-selftest.log"),result);
            }
        }
    }
}
