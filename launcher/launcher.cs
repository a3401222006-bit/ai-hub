// 「GluB」的窗口：拉起后台，用系统自带的 WebView2 显示界面，管托盘、标题栏颜色、通知和几件网页做不到的事。
// 后台（node）是独立的：关窗口、窗口崩了都不影响正在干的活和定时任务；托盘里点「退出」才一起停。
using System;
using System.Text.RegularExpressions;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Win32;

[assembly: AssemblyTitle("GluB")]
[assembly: AssemblyProduct("GluB")]
[assembly: AssemblyVersion("1.0.0.0")]

static class Native {
  [DllImport("dwmapi.dll")] public static extern int DwmSetWindowAttribute(IntPtr h, int attr, ref int v, int size);
  [DllImport("uxtheme.dll")] static extern int SetWindowThemeAttribute(IntPtr h, int kind, ref long flags, int size);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int height, uint flags);
  [DllImport("user32.dll")] public static extern bool AllowSetForegroundWindow(int pid);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetDpiForSystem();
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [DllImport("user32.dll", SetLastError = true)] public static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public KEYBDINPUT ki; public long pad; }
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort vk, scan; public uint flags, time; public IntPtr extra; }
  static INPUT Key(ushort vk, bool up) { var i = new INPUT(); i.type = 1; i.ki.vk = vk; i.ki.flags = up ? 2u : 0u; return i; }
  // 系统自带的语音输入条
  public static void WinH() {
    var k = new[] { Key(0x5B, false), Key(0x48, false), Key(0x48, true), Key(0x5B, true) };
    SendInput((uint)k.Length, k, Marshal.SizeOf(typeof(INPUT)));
  }
  static void Set(IntPtr h, int attr, int v) { try { DwmSetWindowAttribute(h, attr, ref v, 4); } catch { } }
  static int Bgr(Color c) { return c.R | c.G << 8 | c.B << 16; }
  public static bool Dark(Color c) { return c.R * 299 + c.G * 587 + c.B * 114 < 128000; }
  public static void Paint(IntPtr h, Color c) {
    Set(h, 20, Dark(c) ? 1 : 0); Set(h, 35, Bgr(c)); Set(h, 36, Bgr(c)); // 名字左栏里就有，标题栏上不再写一遍
    long noIcon = 2L << 32 | 2; try { SetWindowThemeAttribute(h, 1, ref noIcon, 8); SetWindowPos(h, IntPtr.Zero, 0, 0, 0, 0, 0x37); } catch { } // 标题栏也不画图标，任务栏照常有
  }
  public static void Round(IntPtr h) { Set(h, 33, 2); }
}

class Backend {
  readonly string url, root, key; string log;
  public Backend(string url, string root, string home) { this.url = url; key = Path.Combine(home, "shell.key"); this.root = root; log = Path.Combine(home, "server.log"); }
  public string Log { get { return log; } }
  public string Ask(string path, string method, int timeout) {
    var r = (HttpWebRequest)WebRequest.Create(url + path);
    r.Proxy = null; r.Timeout = timeout; r.ReadWriteTimeout = timeout; r.Method = method; r.Headers["x-ai-hub"] = "1"; r.ContentLength = 0;
    using (var res = r.GetResponse()) using (var s = new StreamReader(res.GetResponseStream(), Encoding.UTF8)) return s.ReadToEnd();
  }
  // 在，而且真是总管的后台：对一次暗号，别的程序占了这个端口也冒充不了
  public bool Up() {
    try {
      string n = Guid.NewGuid().ToString("N"), got = (string)new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(Ask("api/hello?n=" + n, "GET", 2000))["proof"];
      using (var h = new HMACSHA256(Encoding.UTF8.GetBytes(File.ReadAllText(key).Trim())))
        return got == BitConverter.ToString(h.ComputeHash(Encoding.UTF8.GetBytes(n))).Replace("-", "").ToLowerInvariant();
    } catch { return false; }
  }
  static bool Free(string f) { try { using (new FileStream(f, FileMode.OpenOrCreate, FileAccess.Write, FileShare.None)) return true; } catch (IOException) { return false; } catch (UnauthorizedAccessException) { return false; } }
  public bool Taken() { try { using (var c = new System.Net.Sockets.TcpClient()) { var u = new Uri(url); c.Connect(u.Host, u.Port); return true; } } catch { return false; } }
  public Process Start() {
    string main = Path.Combine(root, "server", "main.mjs"), own = Path.Combine(root, "runtime", "node.exe");
    if (!File.Exists(main)) throw new Exception(L.T("未找到 server\\main.mjs。请将程序保留在原文件夹中，桌面仅放置快捷方式。"));
    Directory.CreateDirectory(Path.GetDirectoryName(log));
    // 刚退的那个后台可能还占着日志，cmd 打不开就直接退了：等一等，还不行就写到另一个文件
    string usual = Path.Combine(Path.GetDirectoryName(log), "server.log"); log = usual;
    for (int i = 0; i < 25 && !Free(log); i++) Thread.Sleep(200);
    if (!Free(log)) log = Path.ChangeExtension(usual, "2.log");
    string node = File.Exists(own) ? "\"" + own + "\"" : "node";
    var p = new ProcessStartInfo("cmd.exe", "/d /s /c \"" + node + " --no-warnings \"" + main + "\" > \"" + log + "\" 2>&1\"");
    p.UseShellExecute = false; p.CreateNoWindow = true; p.WorkingDirectory = root;
    p.EnvironmentVariables["AI_HUB_HOME"] = Path.GetFullPath(Path.GetDirectoryName(log)); p.EnvironmentVariables["AI_HUB_PORT"] = new Uri(url).Port.ToString(); // 窗口指着哪份数据，后台就用哪份
    return Process.Start(p);
  }
  // 没开就拉起来，最多等 20 秒
  public void Ensure() {
    var clock = Stopwatch.StartNew();
    if (Up()) return;
    using (var child = Start()) {
      long limit = 20000; bool gone = false;
      while (clock.ElapsedMilliseconds < limit) {
        // 起的这个退了：多半是起不来；也可能是别处同时在起、它让了路，所以再看 3 秒
        if (!gone && child.HasExited) { gone = true; limit = Math.Min(limit, clock.ElapsedMilliseconds + 3000); }
        var probe = Task.Run(() => Up());
        if (!probe.Wait((int)Math.Max(1, Math.Min(2000, limit - clock.ElapsedMilliseconds)))) continue;
        if (probe.Result) return;
        Thread.Sleep(200);
      }
    }
    throw new Exception(Taken() ? L.T("后台服务启动失败：端口 {0} 已被占用，可能是其他程序或未完全退出的旧进程。", new Uri(url).Port) : L.T("后台服务启动失败。"));
  }
  // 正在干的活有几件；问不到算 -1
  public int Busy() { int shells; return Busy(out shells); }
  public int Busy(out int shells) {
    shells = 0;
    try {
      var d = new JavaScriptSerializer { MaxJsonLength = int.MaxValue }.Deserialize<Dictionary<string, object>>(Ask("api/inbox", "GET", 3000));
      var l = d["running"] as System.Collections.ICollection; shells = d.ContainsKey("shellCount") ? Convert.ToInt32(d["shellCount"]) : 0; return (l == null ? 0 : l.Count) + shells;
    } catch { return -1; }
  }
}

// 记在 ~/.ai-hub/shell.json：窗口位置、标题栏颜色、关窗口怎么办
class Prefs {
  public int PanelX, PanelY, PanelW, PanelH; public bool PanelMax;
  public int X, Y, W = 1280, H = 860; public bool Placed, Max, CloseExits, Hinted, Moved, Drops; public double Zoom = 1; public string Bg = "#1f1e1d";
  static readonly JavaScriptSerializer json = new JavaScriptSerializer();
  static string At(string home) { return Path.Combine(home, "shell.json"); }
  public static Prefs Load(string home) { try { return json.Deserialize<Prefs>(File.ReadAllText(At(home))) ?? new Prefs(); } catch { return new Prefs(); } }
  public void Save(string home) {
    try { string f = At(home), t = f + ".tmp"; Directory.CreateDirectory(home); File.WriteAllText(t, json.Serialize(this)); if (File.Exists(f)) File.Replace(t, f, null); else File.Move(t, f); } catch { }
  }
}

class MenuLook : ToolStripProfessionalRenderer {
  readonly Color bg, fg, on, line;
  static Color Mix(Color a, Color b, double k) { return Color.FromArgb((int)(a.R + (b.R - a.R) * k), (int)(a.G + (b.G - a.G) * k), (int)(a.B + (b.B - a.B) * k)); }
  public MenuLook(Color back) { fg = Native.Dark(back) ? Color.FromArgb(236, 235, 230) : Color.FromArgb(34, 33, 30); bg = Mix(back, fg, .06); on = Mix(back, fg, .16); line = Mix(back, fg, .2); RoundedEdges = false; }
  protected override void OnRenderToolStripBackground(ToolStripRenderEventArgs e) { e.Graphics.Clear(bg); }
  protected override void OnRenderToolStripBorder(ToolStripRenderEventArgs e) { }
  protected override void OnRenderImageMargin(ToolStripRenderEventArgs e) { }
  protected override void OnRenderMenuItemBackground(ToolStripItemRenderEventArgs e) {
    if (!e.Item.Selected || !e.Item.Enabled) return;
    var r = new Rectangle(5, 1, e.Item.Width - 10, e.Item.Height - 2);
    using (var b = new SolidBrush(on)) using (var p = new System.Drawing.Drawing2D.GraphicsPath()) {
      int d = 10; p.AddArc(r.X, r.Y, d, d, 180, 90); p.AddArc(r.Right - d, r.Y, d, d, 270, 90); p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90); p.AddArc(r.X, r.Bottom - d, d, d, 90, 90); p.CloseFigure();
      e.Graphics.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias; e.Graphics.FillPath(b, p);
    }
  }
  protected override void OnRenderItemText(ToolStripItemTextRenderEventArgs e) { e.TextColor = e.Item.Enabled ? fg : Mix(fg, bg, .4); base.OnRenderItemText(e); }
  protected override void OnRenderItemCheck(ToolStripItemImageRenderEventArgs e) { TextRenderer.DrawText(e.Graphics, "✓", e.Item.Font, e.ImageRectangle, fg, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding); }
  protected override void OnRenderSeparator(ToolStripSeparatorRenderEventArgs e) { using (var p = new Pen(line)) e.Graphics.DrawLine(p, 12, e.Item.Height / 2, e.Item.Width - 12, e.Item.Height / 2); }
}

class Shell : Form {
  const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run", RunName = "AI Hub";
  readonly string url, home, root; readonly Backend back; readonly Prefs prefs;
  readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = 15000000 };
  readonly NotifyIcon tray = new NotifyIcon(); readonly ContextMenuStrip menu = new ContextMenuStrip();
  readonly System.Windows.Forms.Timer watch = new System.Windows.Forms.Timer();
  readonly Queue<DateTime> crashes = new Queue<DateTime>();
  WebView2 web; CoreWebView2Environment env; CoreWebView2Notification last; Label note; Action afterTip;
  bool quitting, startHidden, picking, checking, ready; int misses, revived; ToolStripMenuItem state, auto, closeExits, dropsItem;

  readonly Shell parent;
  Shell panel;
  string channel;
  bool committed, lost; DateTime asked = DateTime.MaxValue;
  readonly string side; // 侧边会话的小窗，装的是哪个会话；关掉就是关掉，不用放回哪里
  readonly List<Shell> sides = new List<Shell>();
  Shell(Shell owner, string thread = null, bool wide = false) {
    parent = owner; side = thread; url = owner.url; home = owner.home; root = owner.root;
    prefs = owner.prefs; env = owner.env; channel = owner.channel;
    Text = owner.Text; Icon = owner.Icon; BackColor = owner.BackColor;
    AutoScaleMode = AutoScaleMode.Dpi; MinimumSize = owner.MinimumSize;
    Place(wide);
    note = new Label(); Controls.Add(note);
  }
  async void OpenPanel() {
    if (panel != null) { panel.Up(); return; }
    channel = Guid.NewGuid().ToString("N");
    var child = panel = new Shell(this);
    child.FormClosed += delegate { if (panel != child) return; panel = null; if (!child.quitting) Say(new { @event = "panellost" }); };
    Say(new { @event = "pair", channel });
    child.Show();
    try {
      await child.InitWeb();
      if (!child.IsDisposed) child.web.CoreWebView2.Navigate(url + "?panel=1");
    } catch {
      child.Dispose();
      if (panel == child) { panel = null; Say(new { @event = "cancelpanel" }); }
    }
  }
  async void OpenSide(string id, bool wide) {
    if (parent != null) { parent.OpenSide(id, wide); return; }
    if (!Regex.IsMatch(id, @"^[\w.-]{1,100}$")) return;
    var old = sides.Find(x => x.side == id);
    if (old != null) { old.Up(); return; }
    if (sides.Count >= 3) { sides[0].Close(); } // 每个小窗占一条实时连接，开多了主窗口会卡
    var child = new Shell(this, id, wide);
    sides.Add(child);
    child.FormClosed += delegate { sides.Remove(child); };
    child.Show();
    try {
      await child.InitWeb();
      if (!child.IsDisposed) child.web.CoreWebView2.Navigate(url + "?only=" + Uri.EscapeDataString(id));
    } catch { child.Dispose(); sides.Remove(child); }
  }
  void FinishPanel() {
    if (panel == null) return;
    panel.quitting = true; panel.Close();
  }

  public Shell(string url, string home, string root, bool hidden) {
    this.url = url; this.home = home; this.root = root; startHidden = hidden;
    prefs = Prefs.Load(home); back = new Backend(url, root, home);
    Text = L.T("GluB"); AutoScaleMode = AutoScaleMode.Dpi; MinimumSize = new Size(420, 420);
    using (var s = Assembly.GetExecutingAssembly().GetManifestResourceStream("app.ico")) if (s != null) Icon = new Icon(s);
    BackColor = Back(); Place(); BuildTray();
    note = new Label { Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleCenter, Font = new Font("Microsoft YaHei UI", 11f), ForeColor = Native.Dark(BackColor) ? Color.Gainsboro : Color.DimGray };
    Controls.Add(note);
    watch.Interval = 15000; watch.Tick += delegate { Watch(); };
    SystemEvents.PowerModeChanged += Power;
    var force = Handle; // 藏着启动也要先有句柄，别的实例才叫得醒
    Boot();
  }
  Color Back() { try { return ColorTranslator.FromHtml(prefs.Bg); } catch { return Color.FromArgb(31, 30, 29); } }
  // 上次的位置还看得见才用（副屏拔了就回主屏）
  void Place(bool wide = false) {
    StartPosition = FormStartPosition.Manual;
    if (side != null) { // 靠着主窗口右下角，多开的错开一点
      var area = Screen.FromControl(parent).WorkingArea; float z = Native.GetDpiForSystem() / 96f; int step = (int)(28 * z) * parent.sides.Count;
      int sw = Math.Min((int)((wide ? 820 : 480) * z), area.Width), sh = Math.Min((int)((wide ? 800 : 680) * z), area.Height);
      int sx = Math.Max(area.X, Math.Min(parent.Right, area.Right) - sw - (int)(24 * z) - step), sy = Math.Max(area.Y, Math.Min(parent.Bottom, area.Bottom) - sh - (int)(24 * z) - step);
      Bounds = new Rectangle(sx, sy, sw, sh); return;
    }
    var r = parent == null ? new Rectangle(prefs.X, prefs.Y, prefs.W, prefs.H) : new Rectangle(prefs.PanelX, prefs.PanelY, prefs.PanelW, prefs.PanelH); bool seen = false;
    foreach (var s in Screen.AllScreens) { var i = Rectangle.Intersect(s.WorkingArea, new Rectangle(r.X + 40, r.Y, Math.Max(1, r.Width - 80), 40)); if (i.Width > 80 && i.Height > 20) seen = true; }
    if ((parent == null && !prefs.Placed) || !seen) {
      var a = Screen.PrimaryScreen.WorkingArea; float k = Native.GetDpiForSystem() / 96f;
      int w = Math.Min((int)((parent == null ? 1280 : 640) * k), a.Width * 92 / 100), h = Math.Min((int)(860 * k), a.Height * 92 / 100);
      r = new Rectangle(a.X + (a.Width - w) / 2, a.Y + (a.Height - h) / 2, w, h);
    }
    Bounds = r; if (parent == null ? prefs.Max : prefs.PanelMax) WindowState = FormWindowState.Maximized;
  }
  protected override void SetVisibleCore(bool v) { if (startHidden) { startHidden = false; v = false; } base.SetVisibleCore(v); }
  // 拖到缩放不一样的屏上，按系统给的大小走
  protected override void WndProc(ref System.Windows.Forms.Message m) {
    if (m.Msg == 0x02E0 && WindowState == FormWindowState.Normal) { var r = (Native.RECT)Marshal.PtrToStructure(m.LParam, typeof(Native.RECT)); Bounds = Rectangle.FromLTRB(r.L, r.T, r.R, r.B); m.Result = IntPtr.Zero; return; }
    base.WndProc(ref m);
  }
  protected override void OnHandleCreated(EventArgs e) { base.OnHandleCreated(e); Native.Paint(Handle, BackColor); }
  protected override void OnActivated(EventArgs e) { base.OnActivated(e); if (web != null && web.Visible) web.Focus(); } // 从托盘回来能直接打中文

  /* ---- 启动：后台和窗口同时准备 ---- */
  async void Boot() {
    try {
      note.Text = "";
      var server = Task.Run((Action)back.Ensure);
      if (web == null) await MakeWeb();
      if (await Task.WhenAny(server, Task.Delay(1500)) != server) note.Text = L.T("正在准备…");
      await server;
      web.CoreWebView2.Navigate(url);
      misses = 0; watch.Start(); up = true; Drops();
    } catch (Exception e) {
      note.Text = L.T("{0}\n\n日志路径：{1}\n点击重试", e.Message, back.Log);
      note.Cursor = Cursors.Hand; note.Click -= Again; note.Click += Again;
    }
  }
  void Again(object s, EventArgs e) { note.Click -= Again; note.Cursor = Cursors.Default; Boot(); }

  async Task MakeWeb() {
    string data = Path.Combine(home, "webview2");
    BringOver(data);
    env = await CoreWebView2Environment.CreateAsync(null, data, new CoreWebView2EnvironmentOptions("--proxy-bypass-list=127.0.0.1;localhost"));
    await InitWeb();
  }
  async Task InitWeb() {
    var w = new WebView2 { Dock = DockStyle.Fill, Visible = false, DefaultBackgroundColor = BackColor };
    Controls.Add(w); web = w;
    await w.EnsureCoreWebView2Async(env);
    var c = w.CoreWebView2; var s = c.Settings;
    s.AreHostObjectsAllowed = false; s.IsStatusBarEnabled = false; s.AreBrowserAcceleratorKeysEnabled = false; s.IsSwipeNavigationEnabled = false;
    s.IsPasswordAutosaveEnabled = false; s.IsGeneralAutofillEnabled = false; s.AreDevToolsEnabled = File.Exists(Path.Combine(home, "devtools"));
    w.ZoomFactor = prefs.Zoom >= .5 && prefs.Zoom <= 3 ? prefs.Zoom : 1;
    w.ZoomFactorChanged += delegate { prefs.Zoom = w.ZoomFactor; };
    string origin = url.TrimEnd('/');
    await c.Profile.SetPermissionStateAsync(CoreWebView2PermissionKind.Notifications, origin, CoreWebView2PermissionState.Allow);
    await c.Profile.SetPermissionStateAsync(CoreWebView2PermissionKind.ClipboardRead, origin, CoreWebView2PermissionState.Allow);
    await c.AddScriptToExecuteOnDocumentCreatedAsync(@"
      if (window !== top && self.origin === 'null') {
        for (const key of ['RTCPeerConnection','webkitRTCPeerConnection','RTCDataChannel','WebTransport']) {
          try { Object.defineProperty(window,key,{value:undefined,writable:false,configurable:false}) } catch {}
        }
      }");
    c.WebMessageReceived += Message;
    c.NavigationStarting += (o, e) => {
      if (!Ours(e.Uri)) { e.Cancel = true; Outside(e.Uri); return; }
      if (parent != null && committed) { e.Cancel = true; return; }
      ready = false; ClosePages();
      if (parent == null) FinishPanel();
    };
    c.NewWindowRequested += (o, e) => { e.Handled = true; if (e.IsUserInitiated) Outside(e.Uri); };
    c.DOMContentLoaded += delegate { Reveal(); };
    c.ContextMenuRequested += Trim;
    if (parent == null) c.NotificationReceived += (o, e) => { e.Handled = true; last = e.Notification; var n = last; Tip(n.Title, n.Body, delegate { try { n.ReportClicked(); } catch { } }); try { n.ReportShown(); } catch { } };
    if (parent == null) c.ProcessFailed += Failed;
    else {
      c.DocumentTitleChanged += delegate { Text = c.DocumentTitle; };
      c.ProcessFailed += (o, e) => { // 页面没了就没法自己放回去，直接关掉，由主窗口接手
        if (e.ProcessFailedKind != CoreWebView2ProcessFailedKind.BrowserProcessExited && e.ProcessFailedKind != CoreWebView2ProcessFailedKind.RenderProcessExited) return;
        lost = true; BeginInvoke((Action)Close);
      };
    }
  }
  class Page {
    public string Id, Url, Error;
    public WebView2 View;
    public bool Loading;
    public long Seen;
  }
  readonly Dictionary<string, Page> pages = new Dictionary<string, Page>();
  static long seen;
  int hubPort;
  static bool PageUrl(string value, int port) {
    Uri u;
    if (String.IsNullOrEmpty(value) || value.Length > 16384 || !Uri.TryCreate(value, UriKind.Absolute, out u) ||
        (u.Scheme != "http" && u.Scheme != "https") || u.Host == "") return false;
    if (u.Port != port) return true;
    string host = u.IdnHost.TrimEnd('.');
    IPAddress ip;
    if (IPAddress.TryParse(host, out ip)) {
      if (ip.IsIPv4MappedToIPv6) ip = ip.MapToIPv4();
      return !IPAddress.IsLoopback(ip) && !ip.Equals(IPAddress.Any) && !ip.Equals(IPAddress.IPv6Any);
    }
    return !host.Equals("localhost", StringComparison.OrdinalIgnoreCase) && !host.EndsWith(".localhost", StringComparison.OrdinalIgnoreCase);
  }
  static double Number(Dictionary<string, object> m, string key) {
    object v;
    if (!m.TryGetValue(key, out v) || !(v is int || v is double || v is decimal || v is long)) return Double.NaN;
    return Convert.ToDouble(v);
  }
  static Rectangle PageBounds(Dictionary<string, object> m, Rectangle client) {
    double x = Number(m,"x"), y = Number(m,"y"), w = Number(m,"w"), h = Number(m,"h"), scale = Number(m,"dpr");
    if (!(Math.Abs(x) <= 65536 && Math.Abs(y) <= 65536 && w > 0 && w <= 65536 && h > 0 && h <= 65536 && scale >= .1 && scale <= 32)) return Rectangle.Empty;
    // 主网页的 devicePixelRatio 已经包含显示器 DPI 和 ZoomFactor。
    return Rectangle.Intersect(client, Rectangle.FromLTRB((int)Math.Ceiling(x*scale), (int)Math.Ceiling(y*scale),
      (int)Math.Floor((x+w)*scale), (int)Math.Floor((y+h)*scale)));
  }
  void ClosePage(Page p) {
    pages.Remove(p.Id);
    p.View.Dispose();
  }
  void ClosePages() { foreach (var p in new List<Page>(pages.Values)) ClosePage(p); }
  void Report(Page p, bool closed = false, bool failed = false) {
    if (p.View.IsDisposed) return;
    var c = failed ? null : p.View.CoreWebView2;
    Say(new { @event = "page", id = p.Id, url = p.Url, title = c == null ? "" : c.DocumentTitle,
      loading = p.Loading, canBack = c != null && c.CanGoBack, canForward = c != null && c.CanGoForward, error = p.Error, closed, failed });
  }
  void PageCommand(Dictionary<string, object> m) {
    string id = Str(m,"id"), cmd = Str(m,"cmd"), dest = Str(m,"url");
    if (id.Length == 0 || id.Length > 64 || !ready || web == null || web.IsDisposed) return;
    Page p;
    pages.TryGetValue(id, out p);
    if (cmd == "page") {
      var bounds = PageBounds(m, web.ClientRectangle);
      if (bounds.Width <= 0 || bounds.Height <= 0 || !PageUrl(dest, hubPort)) return;
      foreach (var other in pages.Values) if (other != p) other.View.Hide();
      if (p == null) {
        var otherWindow = parent ?? panel;
        if (pages.Count + (otherWindow == null ? 0 : otherWindow.pages.Count) >= 6) {
          Page oldest = null;
          foreach (var item in pages.Values) if (oldest == null || item.Seen < oldest.Seen) oldest = item;
          Shell owner = this;
          if (otherWindow != null) foreach (var item in otherWindow.pages.Values)
            if (oldest == null || item.Seen < oldest.Seen) { oldest = item; owner = otherWindow; }
          owner.Report(oldest, true); owner.ClosePage(oldest);
        }
        p = new Page { Id = id, Url = dest, View = new WebView2 { Visible = false, Bounds = bounds } };
        pages.Add(id, p);
        Controls.Add(p.View);
        StartPage(p);
        if (p.View.IsDisposed) return;
      }
      p.Seen = ++seen;
      p.View.Bounds = bounds;
      if (!p.View.Visible) { p.View.BringToFront(); p.View.Show(); }
      return;
    }
    if (p == null) return;
    if (cmd == "page-hide") { p.View.Hide(); return; }
    if (cmd == "page-close") { ClosePage(p); return; }
    if (cmd == "page-assist") { AssistPage(p, m); return; }
    var c = p.View.CoreWebView2;
    if (m.ContainsKey("url")) {
      if (!PageUrl(dest, hubPort)) return;
      p.Url = dest;
      if (c != null) c.Navigate(dest);
    } else if (c != null) {
      string action = Str(m,"action");
      if (action == "back" && c.CanGoBack) c.GoBack();
      if (action == "forward" && c.CanGoForward) c.GoForward();
      if (action == "reload") c.Reload();
      if (action == "stop") c.Stop();
    }
  }
  // 用户刚刚真点过网页吗？带 download 的链接不算跳转，只能问浏览器；在隔离环境里问，网页改不了答案
  async Task<bool> Clicked(CoreWebView2 c) {
    try { return Regex.IsMatch(await Isolated(c, "navigator.userActivation.isActive"), "\"value\":\\s*true"); } catch { return false; }
  }
  async Task<string> Isolated(CoreWebView2 c, string code) {
    var frame = Regex.Match(await c.CallDevToolsProtocolMethodAsync("Page.getFrameTree", "{}"), "\"id\":\\s*\"(\\w+)\"").Groups[1].Value;
    var world = Regex.Match(await c.CallDevToolsProtocolMethodAsync("Page.createIsolatedWorld", "{\"frameId\":\"" + frame + "\"}"), "\\d+").Value;
    return await c.CallDevToolsProtocolMethodAsync("Runtime.evaluate", "{\"returnByValue\":true,\"expression\":" + json.Serialize(code) + ",\"contextId\":" + world + "}");
  }
  // AI 看网页、点网页。只跑 page.js 这一段固定的，界面只能给参数，不能让外壳执行别的
  static string pageScript;
  async Task<Dictionary<string, object>> Script(CoreWebView2 c, object find) {
    if (pageScript == null) using (var r = new StreamReader(System.Reflection.Assembly.GetExecutingAssembly().GetManifestResourceStream("page.js"))) pageScript = r.ReadToEnd().Trim();
    var code = pageScript + "(" + (find == null ? "null" : json.Serialize(find)) + ")";
    var got = json.Deserialize<Dictionary<string, object>>(await Isolated(c, code));
    return json.Deserialize<Dictionary<string, object>>(Str((Dictionary<string, object>)got["result"], "value"));
  }
  static bool SameSite(string a, string b) { Uri x, y; return Uri.TryCreate(a, UriKind.Absolute, out x) && Uri.TryCreate(b, UriKind.Absolute, out y) && x.GetLeftPart(UriPartial.Authority) == y.GetLeftPart(UriPartial.Authority); }
  async void AssistPage(Page p, Dictionary<string, object> m) {
    string token = Str(m,"token"), url = p.Url, error = null, text = Str(m,"text");
    Dictionary<string, object> page = null;
    try {
      var c = p.View.CoreWebView2;
      url = c.Source;
      if (!SameSite(url, Str(m,"origin"))) error = "changed";
      else if (Str(m,"op") == "read") page = await Script(c, null);
      else if (Str(m,"op") == "scroll") {
        await Mouse(c, "mouseWheel", p.View.Width / 2, p.View.Height / 2, ",\"deltaX\":0,\"deltaY\":" + (text == "up" ? "-" : "") + Math.Max(200, p.View.Height * 3 / 4));
      } else {
        var at = await Script(c, new object[] { m["index"], Str(m,"label"), text, false, Str(m,"kind"), true.Equals(m["submit"]) });
        if (at.ContainsKey("options")) page = at;
        foreach (var k in new[] { "changed", "secret", "covered", "options" }) if (at.ContainsKey(k)) error = k;
        if (error == null && !at.ContainsKey("done")) {
          double x = Convert.ToDouble(at["x"]), y = Convert.ToDouble(at["y"]);
          if (Str(m,"op") == "type" && Str(at,"kind") != "输入框") error = "input";
          else {
            await Mouse(c, "mouseMoved", x, y, "");
            await Mouse(c, "mousePressed", x, y, ",\"button\":\"left\",\"clickCount\":1");
            await Mouse(c, "mouseReleased", x, y, ",\"button\":\"left\",\"clickCount\":1");
            if (Str(m,"op") == "type" && (await Script(c, new object[] { m["index"], Str(m,"label"), "", true, Str(m,"kind"), true.Equals(m["submit"]) })).Count > 0) error = "input";
            else if (Str(m,"op") == "type") {
              await Key(c, "a", 65, 2); // 先全选，新写的替掉旧的
              if (text == "") await Key(c, "Backspace", 8, 0); // 写空字不会删掉选中的
              else await c.CallDevToolsProtocolMethodAsync("Input.insertText", "{\"text\":" + json.Serialize(text) + "}");
              if (m.ContainsKey("enter") && true.Equals(m["enter"])) await Key(c, "Enter", 13, 0);
            }
          }
        }
      }
    } catch { error = "failed"; }
    Say(new { @event = "page-assist", token, url, error, page });
  }
  static Task Mouse(CoreWebView2 c, string type, double x, double y, string more) {
    return c.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent", "{\"type\":\"" + type + "\",\"x\":" + x.ToString(System.Globalization.CultureInfo.InvariantCulture) + ",\"y\":" + y.ToString(System.Globalization.CultureInfo.InvariantCulture) + more + "}");
  }
  static async Task Key(CoreWebView2 c, string key, int code, int mods) {
    var at = "\"key\":\"" + key + "\",\"code\":\"" + (code == 65 ? "KeyA" : key) + "\",\"windowsVirtualKeyCode\":" + code + ",\"modifiers\":" + mods;
    await c.CallDevToolsProtocolMethodAsync("Input.dispatchKeyEvent", "{\"type\":\"" + (code == 13 ? "keyDown\",\"text\":\"\\r" : "rawKeyDown\",\"commands\":[\"" + (code == 8 ? "deleteBackward" : "selectAll") + "\"],\"unmodifiedText\":\"") + "\"," + at + "}");
    await c.CallDevToolsProtocolMethodAsync("Input.dispatchKeyEvent", "{\"type\":\"keyUp\"," + at + "}");
  }
  async void StartPage(Page p) {
    var w = p.View;
    try {
      var options = env.CreateCoreWebView2ControllerOptions();
      options.ProfileName = "pages";
      await w.EnsureCoreWebView2Async(env, options);
      if (w.IsDisposed) return;
      var c = w.CoreWebView2; var s = c.Settings;
      s.IsWebMessageEnabled = false; s.AreHostObjectsAllowed = false; s.AreDevToolsEnabled = false;
      s.IsPasswordAutosaveEnabled = false; s.IsGeneralAutofillEnabled = false;
      var elapsed = Stopwatch.StartNew();
      long click = -3001, opened = -10001;
      c.NavigationStarting += (o,e) => {
        if (!PageUrl(e.Uri, hubPort)) { e.Cancel = true; return; }
        if (e.IsUserInitiated) click = elapsed.ElapsedMilliseconds;
        p.Loading = true; p.Error = null; Report(p);
      };
      c.FrameNavigationStarting += (o,e) => { if (!PageUrl(e.Uri, hubPort)) e.Cancel = true; };
      c.LaunchingExternalUriScheme += (o,e) => { e.Cancel = true; };
      c.PermissionRequested += (o,e) => { e.State = CoreWebView2PermissionState.Deny; };
      c.FrameCreated += (o,e) => {
        e.Frame.PermissionRequested += (sender,request) => { request.State = CoreWebView2PermissionState.Deny; request.Handled = true; };
      };
      c.DownloadStarting += async (o,e) => {
        e.Cancel = true;
        // 下载交给默认浏览器。网页自己生成的文件别处打不开，就在那边打开这一页，让用户再点一次
        string u = PageUrl(e.DownloadOperation.Uri, hubPort) ? e.DownloadOperation.Uri : p.Url;
        if (elapsed.ElapsedMilliseconds - click > 3000 && !await Clicked(c)) return;
        long now = elapsed.ElapsedMilliseconds;
        if (w.IsDisposed || now - opened < 10000 || !PageUrl(u, hubPort)) return;
        opened = now;
        Outside(u);
      };
      c.NewWindowRequested += (o,e) => {
        e.Handled = true;
        if (!e.IsUserInitiated || !PageUrl(e.Uri, hubPort)) return;
        click = elapsed.ElapsedMilliseconds;
        c.Navigate(e.Uri);
      };
      c.SourceChanged += delegate { if (PageUrl(c.Source, hubPort)) p.Url = c.Source; Report(p); };
      c.DocumentTitleChanged += delegate { Report(p); };
      c.HistoryChanged += delegate { Report(p); };
      c.NavigationCompleted += (o,e) => {
        p.Loading = false;
        if (!e.IsSuccess) p.Error = e.WebErrorStatus.ToString();
        Report(p);
      };
      c.Navigate(p.Url);
    } catch (Exception ex) {
      if (w.IsDisposed) return;
      p.Error = ex.Message; Report(p, true, true); ClosePage(p);
    }
  }
  void Reveal() { if (web == null || web.Visible) return; web.Visible = true; note.Visible = false; if (Form.ActiveForm == this) web.Focus(); }
  bool Ours(string u) { return u != null && u.StartsWith(url, StringComparison.OrdinalIgnoreCase); }
  static void Outside(string u) {
    Uri x; if (!Uri.TryCreate(u, UriKind.Absolute, out x) || x.Scheme != "http" && x.Scheme != "https") return;
    try { Process.Start(new ProcessStartInfo(x.AbsoluteUri) { UseShellExecute = true }); } catch { }
  }
  // 以前的窗口借的是 Edge，草稿、钉住的东西记在它的资料夹里；头一次打开时抄过来，旧的不动
  void BringOver(string data) {
    string from = Path.Combine(home, "window", "Default", "Local Storage", "leveldb"), to = Path.Combine(data, "EBWebView", "Default", "Local Storage", "leveldb");
    if (prefs.Moved || Directory.Exists(to) || !Directory.Exists(from)) return;
    while (true) {
      try {
        using (File.Open(Path.Combine(from, "LOCK"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None)) { }
        string half = to + ".part"; if (Directory.Exists(half)) Directory.Delete(half, true);
        Directory.CreateDirectory(half);
        foreach (var f in Directory.GetFiles(from)) if (Path.GetFileName(f) != "LOCK") File.Copy(f, Path.Combine(half, Path.GetFileName(f)));
        Directory.Move(half, to); prefs.Moved = true; prefs.Save(home); return;
      } catch (IOException) {
        if (MessageBox.Show(L.T("旧的「GluB」窗口仍在运行。请先将其关闭再点击「重试」，以迁移草稿和置顶的会话。\n\n点击「取消」暂不打开。"), L.T("GluB"), MessageBoxButtons.RetryCancel, MessageBoxIcon.Information) != DialogResult.Retry) Environment.Exit(0);
      } catch (UnauthorizedAccessException) { return; }
    }
  }
  void Trim(object o, CoreWebView2ContextMenuRequestedEventArgs e) {
    var keep = new HashSet<string> { "undo", "redo", "cut", "copy", "paste", "pasteAndMatchStyle", "selectAll", "copyImage", "saveImageAs", "copyLinkLocation", "emoji", "spellcheck" };
    var t = e.ContextMenuTarget; bool plain = !t.IsEditable && !t.HasSelection && !t.HasLinkUri && t.Kind != CoreWebView2ContextMenuTargetKind.Image;
    for (int i = e.MenuItems.Count - 1; i >= 0; i--) {
      var m = e.MenuItems[i];
      if (plain || m.Kind != CoreWebView2ContextMenuItemKind.Separator && !keep.Contains(m.Name)) e.MenuItems.RemoveAt(i);
    }
    for (int i = e.MenuItems.Count - 1; i >= 0; i--) // 删剩的分隔线
      if (e.MenuItems[i].Kind == CoreWebView2ContextMenuItemKind.Separator && (i == 0 || i == e.MenuItems.Count - 1 || e.MenuItems[i - 1].Kind == CoreWebView2ContextMenuItemKind.Separator)) e.MenuItems.RemoveAt(i);
    if (e.MenuItems.Count == 0) e.Handled = true;
  }
  // 界面进程崩了自己重来；一分钟崩三次就停下说清楚
  void Failed(object o, CoreWebView2ProcessFailedEventArgs e) {
    var k = e.ProcessFailedKind;
    if (k != CoreWebView2ProcessFailedKind.BrowserProcessExited && k != CoreWebView2ProcessFailedKind.RenderProcessExited && k != CoreWebView2ProcessFailedKind.RenderProcessUnresponsive) return;
    ready = false; ClosePages(); // 只在界面真没了时才收；显卡之类的辅助进程会自己重来
    crashes.Enqueue(DateTime.Now); while (crashes.Count > 0 && DateTime.Now - crashes.Peek() > TimeSpan.FromMinutes(1)) crashes.Dequeue();
    bool give = crashes.Count > 3;
    BeginInvoke((Action)delegate {
      if (k == CoreWebView2ProcessFailedKind.BrowserProcessExited || give) {
        if (web != null) { Controls.Remove(web); web.Dispose(); web = null; } note.Visible = true;
        if (!give) { Boot(); return; }
        note.Text = L.T("界面连续崩溃，已暂停加载。运行中的任务不受影响。\n\n点击重试"); note.Cursor = Cursors.Hand; note.Click -= Again; note.Click += Again;
      } else web.CoreWebView2.Reload();
    });
  }

  /* ---- 界面叫窗口做的事：只认这几样，都不接受命令 ---- */
  static string Str(Dictionary<string, object> m, string k) { object v; return m.TryGetValue(k, out v) ? v as string ?? "" : ""; }
  bool capturing;
  async void CaptureShot(Dictionary<string, object> m) {
    var token = Str(m,"token");
    if (capturing) { Say(new { @event = "shot", token }); return; }
    capturing = true;
    string png = null;
    try {
      var id = Str(m,"id");
      var view = web;
      var rect = PageBounds(m, web.ClientRectangle);
      if (id.Length > 0) view = pages[id].View;
      if (!view.Visible || rect.Width <= 0 || rect.Height <= 0) return;
      using (var stream = new MemoryStream()) {
        await view.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, stream);
        if (view == web) {
          stream.Position = 0;
          using (var bitmap = new Bitmap(stream))
          using (var crop = bitmap.Clone(Rectangle.Intersect(rect,new Rectangle(Point.Empty,bitmap.Size)),bitmap.PixelFormat))
          using (var output = new MemoryStream()) {
            crop.Save(output,System.Drawing.Imaging.ImageFormat.Png);
            if (output.Length <= 10485760) png = Convert.ToBase64String(output.ToArray());
          }
        } else if (stream.Length <= 10485760) png = Convert.ToBase64String(stream.ToArray());
      }
    } catch { }
    finally {
      capturing = false;
      Say(new { @event = "shot", token, png });
    }
  }
  void Say(object o) { if (web != null && web.CoreWebView2 != null) try { web.CoreWebView2.PostWebMessageAsJson(json.Serialize(o)); } catch { } }
  void Message(object o, CoreWebView2WebMessageReceivedEventArgs e) {
    if (!Ours(e.Source)) return;
    if (web == null || o != web.CoreWebView2) return;
    Dictionary<string, object> m; try { m = json.Deserialize<Dictionary<string, object>>(e.WebMessageAsJson); } catch { return; }
    if (m == null) return;
    switch (Str(m, "cmd")) {
      case "panel-open": if (parent == null) OpenPanel(); break;
      case "side-open": var thread = Str(m, "id"); object big; var wide = m.TryGetValue("wide", out big) && big is bool && (bool)big; BeginInvoke((Action)delegate { OpenSide(thread, wide); }); break;
      case "panel-focus": if (panel != null) panel.Up(); break;
      case "main-focus": if (parent != null) parent.Up(); break;
      case "panel-active": if (panel != null) panel.committed = true; break;
      case "panel-close": if (parent == null) { FinishPanel(); Up(); } break;
      case "update": BeginInvoke((Action)delegate { Quit(true); }); break;
      case "ready":
        hubPort = new Uri(url).Port;
        ready = true; if (parent == null) Updater.Shown(root);
        Tell();
        if (parent != null && side == null) Say(new { @event = "pair", channel });
        break;
      case "page": case "page-hide": case "page-close": case "page-go": case "page-assist": PageCommand(m); break;
      case "shot": CaptureShot(m); break;
      case "theme": Theme(Str(m, "bg")); break;
      case "folder": var at = Str(m, "path"); BeginInvoke((Action)delegate { Pick(at); }); break;
      case "terminal": Terminal(Str(m, "cwd"), false); break;
      case "terminal-admin": Terminal(Str(m, "cwd"), true); break;
      case "reveal":
        var file1 = Str(m, "path").Replace('/', '\\');
        if (file1.IndexOf('"') < 0 && (File.Exists(file1) || Directory.Exists(file1))) try { Process.Start(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "explorer.exe"), "/select,\"" + Path.GetFullPath(file1) + "\""); } catch { }
        break;
      case "dictate": if (Native.GetForegroundWindow() == Handle) { web.Focus(); Native.WinH(); } break;
      case "find": var f = web.CoreWebView2.Find.StartAsync(env.CreateFindOptions()); break;
      case "drop":
        var paths = new List<string>();
        foreach (var x in e.AdditionalObjects) { var file = x as CoreWebView2File; if (file != null && !string.IsNullOrEmpty(file.Path)) paths.Add(file.Path); }
        if (paths.Count > 0) Say(new { @event = "paths", paths = paths });
        break;
      case "prefs":
        object v; if (m.TryGetValue("autostart", out v) && v is bool) AutoStart((bool)v);
        if (m.TryGetValue("closeExits", out v) && v is bool) { prefs.CloseExits = (bool)v; prefs.Save(home); }
        if (m.TryGetValue("drops", out v) && v is bool) SetDrops((bool)v);
        Tell(); break;
    }
  }
  void Tell() { Say(new { @event = "prefs", pages = true, sides = true, screenshot = true, detachable = true, autostart = AutoStarts(), closeExits = prefs.CloseExits, drops = prefs.Drops }); }
  void Theme(string bg) {
    if (!System.Text.RegularExpressions.Regex.IsMatch(bg, "^#[0-9a-fA-F]{6}$")) return;
    prefs.Bg = bg; BackColor = Back(); if (web != null) web.DefaultBackgroundColor = BackColor; Native.Paint(Handle, BackColor); menu.Renderer = new MenuLook(BackColor); prefs.Save(home);
  }
  void Pick(string at) {
    if (picking) return; picking = true;
    try {
      var p = FolderPicker.Ask(Handle, Directory.Exists(at) ? at : "");
      if (p != null) Say(new { @event = "folder", path = p });
    } finally { picking = false; }
  }
  static void Terminal(string cwd, bool admin) {
    if (!Directory.Exists(cwd)) cwd = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
    string wt = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Microsoft", "WindowsApps", "wt.exe");
    string ps = Path.Combine(Environment.SystemDirectory, "WindowsPowerShell", "v1.0", "powershell.exe");
    if (admin) {
      // runas 忽略工作目录，路径只放在编码后的脚本里。
      string script = "Set-Location -LiteralPath '" + cwd.Replace("'", "''") + "'";
      string args = "-NoExit -EncodedCommand " + Convert.ToBase64String(Encoding.Unicode.GetBytes(script));
      try { Process.Start(new ProcessStartInfo(ps, args) { UseShellExecute = true, Verb = "runas" }); }
      catch (System.ComponentModel.Win32Exception) { } // 用户点了「否」，或系统不许提权
      return;
    }
    foreach (var t in new[] { new[] { wt, "-d ." }, new[] { ps, "-NoLogo" } }) // 都写全路径，免得开到那个文件夹里的同名程序；文件夹走工作目录，不拼进命令行
      try { Process.Start(new ProcessStartInfo(t[0], t[1]) { WorkingDirectory = cwd, UseShellExecute = true }); return; } catch { }
  }

  /* ---- 桌面水滴：单独一个进程，崩了不影响窗口；跟着窗口一起开关 ---- */
  Process drops; EventWaitHandle dropsStop; bool up, dropsLeaving; int dropsTurn; readonly Queue<DateTime> falls = new Queue<DateTime>();
  void SetDrops(bool on) {
    prefs.Drops = on; prefs.Save(home); falls.Clear(); dropsTurn++; Drops();
  }
  // 要关就只发信号，等它真退了（DropsGone）再看要不要重开；不然新旧两个会撞上
  void Drops() {
    bool want = !quitting && prefs.Drops && up;
    if (drops != null) { if (!want && !dropsLeaving) { dropsLeaving = true; dropsStop.Set(); } return; }
    string exe = Path.Combine(root, "launcher", "drops.exe");
    if (!want) return;
    if (!File.Exists(exe)) { NoDrops(); return; }
    string stop = "Local\\AIHubDrops." + Guid.NewGuid().ToString("N");
    dropsStop = new EventWaitHandle(false, EventResetMode.ManualReset, stop); dropsLeaving = false;
    var p = new Process { EnableRaisingEvents = true, StartInfo = new ProcessStartInfo(exe, "--url " + url + " --home \"" + home.TrimEnd('\\') + "\" --parent " + Process.GetCurrentProcess().Id + " --stop " + stop) { UseShellExecute = false, WorkingDirectory = root } };
    p.Exited += delegate { try { BeginInvoke((Action)delegate { DropsGone(p); }); } catch (InvalidOperationException) { } };
    drops = p;
    try { p.Start(); } catch (System.ComponentModel.Win32Exception) { drops = null; p.Dispose(); dropsStop.Dispose(); dropsStop = null; NoDrops(); }
  }
  void NoDrops() { prefs.Drops = false; prefs.Save(home); Tell(); } // 开不起来，开关别骗人
  // 退出码 5 = 在水滴自己的菜单里关的；别的都算意外，两秒后重开，十分钟内最多三次
  async void DropsGone(Process p) {
    if (drops != p) return;
    int code = p.ExitCode; bool asked = dropsLeaving;
    drops = null; p.Dispose(); dropsStop.Dispose(); dropsStop = null;
    if (asked) { Drops(); return; }
    if (code == 5) { SetDrops(false); Tell(); return; }
    while (falls.Count > 0 && DateTime.Now - falls.Peek() > TimeSpan.FromMinutes(10)) falls.Dequeue();
    if (falls.Count >= 3) return;
    falls.Enqueue(DateTime.Now); int turn = ++dropsTurn;
    await Task.Delay(2000); if (turn == dropsTurn && !IsDisposed) Drops();
  }

  /* ---- 托盘 ---- */
  void BuildTray() {
    tray.Icon = Icon == null ? SystemIcons.Application : new Icon(Icon, SystemInformation.SmallIconSize); tray.Text = Text;
    menu.Font = new Font("Microsoft YaHei UI", 9.5f); menu.Renderer = new MenuLook(BackColor); menu.Padding = new Padding(0, 5, 0, 5);
    state = Item("全部空闲", null); state.Enabled = false;
    Item("打开", delegate { Up(); }); Item("新会话", delegate { Up(); Say(new { @event = "new" }); });
    menu.Items.Add(new ToolStripSeparator());
    Renamed();
    auto = Item("开机自启动（最小化到托盘）", delegate { AutoStart(!AutoStarts()); Tell(); });
    closeExits = Item("点击关闭按钮时退出窗口", delegate { prefs.CloseExits = !prefs.CloseExits; prefs.Save(home); Tell(); });
    dropsItem = Item("桌面水滴", delegate { SetDrops(!prefs.Drops); Tell(); });
    Item("重新载入界面", delegate { if (web != null && web.CoreWebView2 != null) web.CoreWebView2.Reload(); });
    menu.Items.Add(new ToolStripSeparator());
    Item("全部退出", delegate { Quit(false); });
    menu.Opening += (o, e) => { L.Load(); foreach (ToolStripItem i in menu.Items) if (i.Tag != null) i.Text = L.T((string)i.Tag); auto.Checked = AutoStarts(); closeExits.Checked = prefs.CloseExits; dropsItem.Checked = prefs.Drops; Native.Round(menu.Handle); Count(); };
    tray.ContextMenuStrip = menu; tray.MouseClick += (o, e) => { if (e.Button == MouseButtons.Left) Up(); };
    tray.BalloonTipClicked += delegate { Up(); if (afterTip != null) afterTip(); afterTip = null; };
    tray.Visible = true;
  }
  ToolStripMenuItem Item(string text, EventHandler click) { var i = new ToolStripMenuItem(L.T(text), null, click); i.Tag = text; i.Padding = new Padding(4, 5, 4, 5); menu.Items.Add(i); return i; }
  async void Count() { int n = await Task.Run((Func<int>)back.Busy); if (!IsDisposed) state.Text = n > 0 ? L.T("{0} 项运行中", n) : n == 0 ? L.T("全部空闲") : L.T("后台服务未运行"); }
  void Tip(string title, string body, Action click) { afterTip = click; tray.ShowBalloonTip(8000, string.IsNullOrEmpty(title) ? L.T("GluB") : title, string.IsNullOrEmpty(body) ? " " : body, ToolTipIcon.None); }
  static string Exe { get { return Application.ExecutablePath; } }
  // 新旧两个名字的 exe 是同一个软件，指着哪个都算开着
  static bool AutoStarts() { string dir = Path.GetDirectoryName(Exe); return Runs(Exe) || Runs(Path.Combine(dir, "GluB.exe")) || Runs(Path.Combine(dir, "AI 总管.exe")); }
  static bool Runs(string exe) { using (var k = Registry.CurrentUser.OpenSubKey(RunKey)) { var v = k == null ? null : k.GetValue(RunName) as string; return v != null && v.IndexOf(exe, StringComparison.OrdinalIgnoreCase) >= 0; } }
  // 改名前设过开机自启的，指向同一个文件夹里的旧名字，跟着改过来
  static void Renamed() { try { if (!Runs(Exe) && Runs(Path.Combine(Path.GetDirectoryName(Exe), "AI 总管.exe"))) AutoStart(true); } catch { } }
  static void AutoStart(bool on) { try { using (var k = Registry.CurrentUser.CreateSubKey(RunKey)) if (on) k.SetValue(RunName, "\"" + Exe + "\" --tray"); else k.DeleteValue(RunName, false); } catch { } }
  public void Up() {
    if (IsDisposed) return;
    if (panel != null && !panel.Visible) panel.Show();
    if (!Visible) Show(); if (WindowState == FormWindowState.Minimized) WindowState = side == null && (parent == null ? prefs.Max : prefs.PanelMax) ? FormWindowState.Maximized : FormWindowState.Normal;
    Activate(); Native.SetForegroundWindow(Handle); Memory(false);
  }
  void Memory(bool low) { try { if (web != null && web.CoreWebView2 != null) web.CoreWebView2.MemoryUsageTargetLevel = low ? CoreWebView2MemoryUsageTargetLevel.Low : CoreWebView2MemoryUsageTargetLevel.Normal; } catch { } }
  void Remember() {
    if (side != null || !Visible || WindowState == FormWindowState.Minimized) return;
    bool max = WindowState == FormWindowState.Maximized; var r = max ? RestoreBounds : Bounds;
    if (parent != null) { prefs.PanelMax = max; prefs.PanelX = r.X; prefs.PanelY = r.Y; prefs.PanelW = r.Width; prefs.PanelH = r.Height; return; }
    prefs.Max = max;
    prefs.X = r.X; prefs.Y = r.Y; prefs.W = r.Width; prefs.H = r.Height; prefs.Placed = true;
  }
  protected override void OnResizeEnd(EventArgs e) { base.OnResizeEnd(e); Remember(); prefs.Save(home); }
  protected override void OnFormClosing(FormClosingEventArgs e) {
    Remember(); prefs.Save(home);
    if (side != null) { ClosePages(); base.OnFormClosing(e); return; }
    if (parent != null) {
      if (!quitting && !lost && e.CloseReason != CloseReason.WindowsShutDown && DateTime.Now < asked) { // 点过叉、等了 3 秒还没收，就是网页卡死了：再点直接关
        if (asked == DateTime.MaxValue) asked = DateTime.Now.AddSeconds(3);
        e.Cancel = true;
        if (committed) Say(new { @event = "dock" });
        else parent.Say(new { @event = "cancelpanel" });
        return;
      }
      ClosePages(); base.OnFormClosing(e); return;
    }
    if (!quitting && e.CloseReason == CloseReason.UserClosing && !prefs.CloseExits) {
      e.Cancel = true; if (panel != null) panel.Hide(); Hide(); Memory(true);
      if (!prefs.Hinted) { prefs.Hinted = true; prefs.Save(home); Tip(L.T("GluB 已最小化到系统托盘"), L.T("任务和定时任务将继续在后台运行。右键点击此图标可修改设置或全部退出。"), null); }
      return;
    }
    FinishPanel(); quitting = true; Drops(); tray.Visible = false; SystemEvents.PowerModeChanged -= Power; base.OnFormClosing(e);
  }
  // 连后台一起停；有活在干先问
  async void Quit(bool swap) {
    if (quitting || swap && !Updater.Ready(root)) return;
    int shells = 0;
    int n = await Task.Run(() => back.Busy(out shells));
    if (n < 0 && !await Task.Run((Func<bool>)back.Taken)) n = 0; // 后台本来就没开
    if (n != 0) { Up(); if (MessageBox.Show(this, (shells > 0 ? L.T("还有 {0} 个终端和 {1} 个其他任务正在运行，退出将停止它们。", shells, n - shells) : n > 0 ? L.T("还有 {0} 个任务正在运行，退出将停止这些任务。", n) : L.T("无法获取后台服务状态，可能仍有任务正在运行，退出将停止这些任务。")) + (swap ? "" : "\n" + L.T("定时任务要等下次打开后才会运行。")), swap ? L.T("立即更新到新版本？") : L.T("全部退出？"), MessageBoxButtons.OKCancel, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) != DialogResult.OK) return; }
    if (quitting) return; watch.Stop(); quitting = true; Drops(); if (panel != null) panel.Hide(); foreach (var x in sides.ToArray()) x.Close(); Hide();
    while (checking) await Task.Delay(100); // 看护正拉到一半的话等它完，免得刚关又起来
    if (swap) { // 停后台也交给换包器，它有个小窗口告诉用户在换
      if (Updater.Launch(root, home, url, false)) { Close(); return; }
      quitting = false; watch.Start(); Drops(); Up(); return;
    }
    bool still = await Task.Run((Func<bool>)delegate {
      bool told = false;
      for (var until = DateTime.Now.AddSeconds(15); DateTime.Now < until; Thread.Sleep(100)) { // 端口真空出来了才算停了，一时没回应的不算
        if (!back.Taken()) return false;
        if (!told && back.Up()) try { back.Ask("api/quit", "POST", 5000); told = true; } catch { }
      }
      return true;
    });
    if (still) {
      Up();
      if (MessageBox.Show(this, L.T("后台服务停止失败，当前任务和定时任务可能仍在运行。\n\n点击「重试」返回窗口，稍后再退出；点击「取消」仅关闭窗口。"), L.T("GluB"), MessageBoxButtons.RetryCancel, MessageBoxIcon.Warning) == DialogResult.Retry) { quitting = false; watch.Start(); Drops(); return; }
    }
    Close();
  }
  // 后台不见了就拉起来，十分钟内最多三次
  async void Watch() {
    if (checking || quitting) return; checking = true;
    try {
      if (await Task.Run((Func<bool>)back.Up)) { misses = 0; if (revived > 0 && ++idle > 40) revived = idle = 0; return; }
      if (quitting || ++misses < 2 || revived >= 3) return;
      misses = 0; revived++; await Task.Run((Action)delegate { try { back.Ensure(); } catch { } });
    } finally { checking = false; }
  }
  int idle;
  void Power(object o, PowerModeChangedEventArgs e) { if (e.Mode == PowerModes.Resume) BeginInvoke((Action)delegate { if (ready) Say(new { @event = "resume" }); }); }
}

// 系统的选文件夹窗口（.NET 自带的那个是老式树状的）
static class FolderPicker {
  [ComImport, Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")] class Dialog { }
  [ComImport, Guid("42f85136-db7e-439c-85f1-e4075d135fc8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IFileDialog {
    [PreserveSig] int Show(IntPtr owner); void SetFileTypes(); void SetFileTypeIndex(); void GetFileTypeIndex(); void Advise(); void Unadvise();
    void SetOptions(uint o); void GetOptions(out uint o); void SetDefaultFolder(IShellItem i); void SetFolder(IShellItem i); void GetFolder(); void GetCurrentSelection(); void SetFileName(); void GetFileName();
    void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string t); void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string t); void SetFileNameLabel(); void GetResult(out IShellItem i);
  }
  [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellItem { void BindToHandler(); void GetParent(); void GetDisplayName(uint kind, [MarshalAs(UnmanagedType.LPWStr)] out string name); }
  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)] static extern void SHCreateItemFromParsingName(string path, IntPtr bind, ref Guid id, out IShellItem item);
  public static string Ask(IntPtr owner, string at) {
    var d = (IFileDialog)new Dialog();
    try {
      uint o; d.GetOptions(out o); d.SetOptions(o | 0x20 | 0x40); d.SetTitle(L.T("选择工作文件夹")); d.SetOkButtonLabel(L.T("选择此文件夹"));
      if (at != "") try { var id = typeof(IShellItem).GUID; IShellItem i; SHCreateItemFromParsingName(at.Replace('/', '\\'), IntPtr.Zero, ref id, out i); d.SetFolder(i); } catch { }
      if (d.Show(owner) != 0) return null;
      IShellItem r; string p; d.GetResult(out r); r.GetDisplayName(0x80058000, out p); return p;
    } finally { Marshal.FinalReleaseComObject(d); }
  }
}

static class Launcher {
  static string root = AppDomain.CurrentDomain.BaseDirectory;
  static void Fail(string m) { MessageBox.Show(m, L.T("GluB"), MessageBoxButtons.OK, MessageBoxIcon.Error); }
  static string Arg(string[] a, string name, string other) { int i = Array.IndexOf(a, name); return i >= 0 && i + 1 < a.Length ? a[i + 1] : other; }

  static string Key(string home) { using (var h = SHA256.Create()) return "AIHub." + BitConverter.ToString(h.ComputeHash(Encoding.UTF8.GetBytes(home.TrimEnd('\\').ToLowerInvariant())), 0, 6).Replace("-", ""); }

  [STAThread]
  static int Main(string[] args) {
    AppDomain.CurrentDomain.AssemblyResolve += (o, e) => {
      string f = Path.Combine(root, "launcher", "webview2", new AssemblyName(e.Name).Name + ".dll");
      return File.Exists(f) ? Assembly.LoadFrom(f) : null;
    };
    string url = Arg(args, "--url", "http://127.0.0.1:4777/").TrimEnd('/') + "/";
    string home = Arg(args, "--home", Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".ai-hub"));
    if (Array.IndexOf(args, "--swap") >= 0) { int pid; int.TryParse(Arg(args, "--parent", ""), out pid); L.Load(Arg(args, "--root", ""), home); return Updater.Run(Arg(args, "--root", ""), Arg(args, "--exe", ""), home, url, pid, Array.IndexOf(args, "--tray") >= 0, "Local\\" + Key(home)); }
    L.Load(root, home);
    if (Array.IndexOf(args, "--no-window") >= 0) {
      var backend = new Backend(url, root, home); try { backend.Ensure(); return 0; } catch (Exception e) { Fail(L.T("{0}\n\n日志路径：{1}", e.Message, backend.Log)); return 1; }
    }
    string key = Key(home);
    bool first; using (var one = new Mutex(true, "Local\\" + key, out first)) using (var call = new EventWaitHandle(false, EventResetMode.AutoReset, "Local\\" + key + ".show")) {
      if (!first) { Native.AllowSetForegroundWindow(-1); call.Set(); return 0; } // 已经开着，叫它出来
      // 上次换新版换到一半，或者新版已经下好、后台又没在跑：先换，换完它会再把窗口打开
      if (Array.IndexOf(args, "--updated") < 0 && (Updater.Interrupted(root) || Updater.Ready(root) && !new Backend(url, root, home).Taken()) && Updater.Launch(root, home, url, Array.IndexOf(args, "--tray") >= 0)) return 0;
      Application.EnableVisualStyles(); Application.SetCompatibleTextRenderingDefault(false);
      string v = null; try { v = Runtime(); } catch { }
      if (v == null) return Plain(url, home);
      Window(url, home, Array.IndexOf(args, "--tray") >= 0, call);
      GC.KeepAlive(one); return 0;
    }
  }
  [MethodImpl(MethodImplOptions.NoInlining)]
  static string Runtime() { CoreWebView2Environment.SetLoaderDllFolderPath(Path.Combine(root, "launcher", "webview2")); return CoreWebView2Environment.GetAvailableBrowserVersionString(); }
  [MethodImpl(MethodImplOptions.NoInlining)]
  static void Window(string url, string home, bool hidden, EventWaitHandle call) {
    var f = new Shell(url, home, root, hidden);
    var t = new Thread((ThreadStart)delegate { while (call.WaitOne()) try { f.BeginInvoke((Action)f.Up); } catch { return; } }); t.IsBackground = true; t.Start();
    if (!hidden) f.Show();
    f.FormClosed += delegate { Application.ExitThread(); };
    Application.Run();
  }
  // 系统里没有 WebView2（很少见）：退回用浏览器打开
  static int Plain(string url, string home) {
    var backend = new Backend(url, root, home); try { backend.Ensure(); } catch (Exception e) { Fail(L.T("{0}\n\n日志路径：{1}", e.Message, backend.Log)); return 1; }
    Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
    return 0;
  }
}
