// 换上新版。后台已经把新版下好、核对过，放在 .update\stage；这里只做：停、备份聊天记录、换文件、试开，不行就全部退回。
// 干这件事的是当前这个 exe 的一份副本（放在数据文件夹里），不然自己占着自己换不掉。
// 每走一步先写进 .update\swap.json：中途断电，下次打开时接着退回。
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Net.Sockets;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

static class Updater {
  static readonly JavaScriptSerializer json = new JavaScriptSerializer();
  static string At(string root, string name) { return Path.Combine(root, ".update", name); }
  static Dictionary<string, object> Read(string f) { try { return json.Deserialize<Dictionary<string, object>>(File.ReadAllText(f)); } catch { return null; } }
  static string Get(Dictionary<string, object> d, string k) { object v; return d != null && d.TryGetValue(k, out v) ? Convert.ToString(v) : ""; }
  static void Write(string f, object o) {
    string t = f + ".tmp"; using (var s = new FileStream(t, FileMode.Create)) { var b = System.Text.Encoding.UTF8.GetBytes(json.Serialize(o)); s.Write(b, 0, b.Length); s.Flush(true); }
    if (File.Exists(f)) File.Replace(t, f, null); else File.Move(t, f);
  }
  static string VersionOf(string dir) { return Get(Read(Path.Combine(dir, "package.json")), "version"); }
  public static bool Interrupted(string root) { return File.Exists(At(root, "swap.json")); }
  // 下好了、还没换上的那一版
  public static bool Ready(string root) {
    if (Interrupted(root)) return false;
    string v = Get(Read(At(root, "ready.json")), "version");
    return v != "" && v != VersionOf(root) && VersionOf(At(root, "stage")) == v;
  }
  // 新版的界面真的出来了，记一笔：从这一刻起不再退回
  public static void Shown(string root) { try { if (Interrupted(root)) File.WriteAllText(At(root, "ok"), "1"); } catch { } }

  public static bool Launch(string root, string home, string url, bool tray) {
    try {
      string copy = Path.Combine(home, "updater.exe"); Directory.CreateDirectory(home);
      File.Copy(Application.ExecutablePath, copy, true);
      Process.Start(new ProcessStartInfo(copy, "--swap --root \"" + root.TrimEnd('\\') + "\" --exe \"" + Path.GetFileName(Application.ExecutablePath) + "\" --home \"" + home.TrimEnd('\\') + "\" --url " + url + " --parent " + Process.GetCurrentProcess().Id + (tray ? " --tray" : "")) { UseShellExecute = false, WorkingDirectory = home }).Dispose();
      return true;
    } catch { return false; }
  }

  public static int Run(string root, string exe, string home, string url, int parent, bool tray, string mutex) {
    root = Path.GetFullPath(root); home = Path.GetFullPath(home);
    if (exe != Path.GetFileName(exe) || !Directory.Exists(Path.Combine(root, ".update"))) return 1;
    var job = new Job { root = root, exe = Path.Combine(root, exe), home = home, url = url, tray = tray, mutex = mutex, back = new Backend(url, root, home) };
    try { using (var p = Process.GetProcessById(parent)) p.WaitForExit(60000); } catch { }
    Application.EnableVisualStyles(); Application.SetCompatibleTextRenderingDefault(false);
    if (!job.Hold(60000)) return 1; // 窗口没关掉，什么都没动
    if (!tray) Wait(job); else job.Do();
    job.Free();
    if (job.message != null) Application.Run(new Card(home, job.message, false));
    return job.bad ? 1 : 0;
  }
  // 小窗口：告诉用户在换，别去动它。数据库大的时候备份要一会儿
  static void Wait(Job job) {
    var f = new Card(job.home, L.T("正在更新至新版本，请稍候…"), true);
    job.hide = delegate { try { f.BeginInvoke((Action)f.Hide); } catch { } };
    // 互斥锁归拿到它的那个线程，所以活都在主线程上排队干，画面靠另一个线程
    var t = new Thread((ThreadStart)delegate { Application.Run(f); }); t.SetApartmentState(ApartmentState.STA); t.IsBackground = true; t.Start();
    for (int i = 0; i < 50 && !f.IsHandleCreated; i++) Thread.Sleep(20);
    try { job.Do(); } finally { try { f.Invoke((Action)f.Close); } catch { } }
  }

  // 换的时候和换完要说话时用的小卡片：配色跟软件走，没有标题栏；忙着时四根彩条（图标里那四根）像波浪一样推过去
  class Card : Form {
    static readonly Color[] hues = { Color.FromArgb(224, 139, 107), Color.FromArgb(77, 184, 146), Color.FromArgb(74, 134, 255), Color.FromArgb(217, 138, 230) };
    static readonly int[] tall = { 16, 28, 22, 12 };
    readonly string text; readonly bool busy; readonly Color fg; readonly float k = Native.GetDpiForSystem() / 96f;
    readonly System.Windows.Forms.Timer tick = new System.Windows.Forms.Timer { Interval = 16 }; readonly Stopwatch clock = Stopwatch.StartNew();
    const TextFormatFlags Fit = TextFormatFlags.HorizontalCenter | TextFormatFlags.WordBreak | TextFormatFlags.NoPrefix;
    int S(double n) { return (int)Math.Round(n * k); }
    public Card(string home, string text, bool busy) {
      this.text = text; this.busy = busy;
      Color bg; try { bg = ColorTranslator.FromHtml(Prefs.Load(home).Bg); } catch { bg = Color.FromArgb(31, 30, 29); }
      fg = Native.Dark(bg) ? Color.FromArgb(236, 235, 230) : Color.FromArgb(34, 33, 30);
      Text = L.T("GluB"); BackColor = bg; Font = new Font("Microsoft YaHei UI", 10.5f); AutoScaleMode = AutoScaleMode.None; DoubleBuffered = true;
      FormBorderStyle = FormBorderStyle.None; StartPosition = FormStartPosition.CenterScreen; TopMost = true; Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
      int w = S(busy ? 300 : 380), t = TextRenderer.MeasureText(text, Font, new Size(w - S(56), 0), Fit).Height;
      ClientSize = new Size(w, S(84) + t + S(busy ? 28 : 74));
      if (!busy) {
        var b = new Button { Text = L.T("知道了"), FlatStyle = FlatStyle.Flat, ForeColor = fg, BackColor = Mix(bg, fg, .1), AutoSize = true, Padding = new Padding(S(14), S(3), S(14), S(3)), Cursor = Cursors.Hand };
        b.FlatAppearance.BorderSize = 0; b.FlatAppearance.MouseOverBackColor = Mix(bg, fg, .18); b.Click += delegate { Close(); };
        Controls.Add(b); AcceptButton = CancelButton = b; b.Location = new Point((w - b.PreferredSize.Width) / 2, ClientSize.Height - b.PreferredSize.Height - S(20));
      } else { tick.Tick += delegate { Invalidate(new Rectangle(0, 0, Width, S(72))); }; Load += delegate { tick.Start(); }; } // 计时器认线程，要在跑画面的那个线程上开
    }
    static Color Mix(Color a, Color b, double p) { return Color.FromArgb((int)(a.R + (b.R - a.R) * p), (int)(a.G + (b.G - a.G) * p), (int)(a.B + (b.B - a.B) * p)); }
    protected override void OnHandleCreated(EventArgs e) { base.OnHandleCreated(e); Native.Round(Handle); }
    protected override CreateParams CreateParams { get { var c = base.CreateParams; c.ClassStyle |= 0x20000; return c; } } // 影子
    // 没有标题栏，按住哪里都能拖开
    protected override void WndProc(ref System.Windows.Forms.Message m) { base.WndProc(ref m); if (m.Msg == 0x84 && (int)m.Result == 1) m.Result = (IntPtr)2; }
    protected override void OnPaint(PaintEventArgs e) {
      var g = e.Graphics; g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
      float w = S(6), gap = S(6), x = (ClientSize.Width - 4 * w - 3 * gap) / 2;
      for (int i = 0; i < 4; i++, x += w + gap) {
        // 波浪从左推到右：每根比左边那根晚一点，边伸长边往上浮
        double p = busy ? Math.Pow((1 + Math.Sin(clock.Elapsed.TotalSeconds * 5.2 - i * 1.05)) / 2, 1.4) : 0;
        float h = (float)(busy ? k * (9 + 19 * p) : k * tall[i]), mid = (float)(S(46) + (busy ? k * (5 - 10 * p) : 0));
        using (var path = new System.Drawing.Drawing2D.GraphicsPath()) using (var b = new SolidBrush(hues[i])) {
          path.AddArc(x, mid - h / 2, w, w, 180, 180); path.AddArc(x, mid + h / 2 - w, w, w, 0, 180); path.CloseFigure(); g.FillPath(b, path);
        }
      }
      TextRenderer.DrawText(g, text, Font, new Rectangle(S(28), S(80), ClientSize.Width - S(56), ClientSize.Height - S(80)), fg, Fit);
    }
    protected override void Dispose(bool on) { if (on) tick.Dispose(); base.Dispose(on); }
  }

  class Job {
    public string root, exe, home, url, message, mutex; public bool tray, bad; public Backend back; public Action hide = delegate { };
    Mutex one; Process server;
    string Dir(string n) { return At(root, n); }
    string Db { get { return Path.Combine(home, "hub.db"); } }
    string Kept { get { return Path.Combine(home, "backups", "before-update.db"); } }
    // 窗口看「这把锁有没有人建过」来认自己是不是第一个，所以放手时要连句柄一起关掉，光松开不够
    public bool Hold(int ms) {
      if (one != null) return true;
      var m = new Mutex(false, mutex); bool got; try { got = m.WaitOne(ms); } catch (AbandonedMutexException) { got = true; }
      if (got) one = m; else m.Dispose(); return got;
    }
    public void Free() { if (one != null) { one.ReleaseMutex(); one.Dispose(); one = null; } }

    public void Do() {
      try { File.Delete(Path.Combine(home, "updater.log")); } catch { }
      Log("开始");
      try {
        if (!Quiet()) { message = L.T("后台服务未能停止，本次未更新。"); Open(); return; }
        Log("后台停了");
        if (Interrupted(root)) { Recover(); return; }
        if (!Ready(root)) { Open(); return; }
        Swap();
      } catch (Exception e) { Log("出错：" + e); bad = true; message = L.T("更新出错，请重新打开软件以继续回退到原版本。\n\n{0}", e.Message); }
    }
    bool Quiet() {
      bool told = false;
      for (var until = DateTime.Now.AddSeconds(40); DateTime.Now < until; Thread.Sleep(200)) {
        if (!back.Taken()) { if (Closed()) return true; continue; }
        if (!told && back.Up()) try { back.Ask("api/quit", "POST", 5000); told = true; } catch { }
      }
      return false;
    }
    // 端口先空出来，聊天记录后关好；要等后台真的放手，抄早了是半份，新后台也会撞上旧的
    bool Closed() {
      foreach (var f in new[] { Path.Combine(home, "lock.db"), Db }) if (File.Exists(f)) try { using (File.Open(f, FileMode.Open, FileAccess.ReadWrite, FileShare.None)) { } } catch (IOException) { return false; }
      return true;
    }
    void Swap() {
      string stage = Dir("stage"), old = Dir("old"), from = VersionOf(root), to = VersionOf(stage);
      Clear(old); File.Delete(Dir("ok"));
      // exe 放最后换：前面断了，双击的还是旧的，它认得怎么退回
      var items = Directory.GetFileSystemEntries(stage).Select(Path.GetFileName).OrderBy(n => n.Equals(Path.GetFileName(exe), StringComparison.OrdinalIgnoreCase)).ToArray();
      if (!items.Contains(Path.GetFileName(exe), StringComparer.OrdinalIgnoreCase)) { Failed(to); Clear(stage); message = L.T("安装包内容无效，本次未更新。"); Open(); return; }
      try { Backup(); } catch (Exception e) { message = L.T("聊天记录备份失败，本次未更新。\n\n{0}", e.Message); Open(); return; }
      Directory.CreateDirectory(old);
      var fresh = items.Where(n => !Has(Path.Combine(root, n))).ToArray(); // 新版才有的，退回时要拿走
      Mark(from, to, "swap", items, fresh);
      try {
        foreach (var n in items) {
          string now = Path.Combine(root, n);
          string was = Path.Combine(old, n), next = Path.Combine(stage, n);
          if (Is(n)) { File.Copy(now, was + ".tmp", true); File.Move(was + ".tmp", was); Over(next, now); continue; } // 入口一刻也不能缺：先抄一份，再一步盖上去
          if (Has(now)) Move(now, was);
          Move(next, now);
        }
        Mark(from, to, "verify", items, fresh); Log("文件换好了 " + from + " → " + to);
        if (Starts()) { Done(); return; }
      } catch (Exception e) { Log("没换成：" + e); } // 不管哪一步没成，都退回
      Back(to, items, fresh, server != null);
    }
    void Mark(string from, string to, string phase, string[] items, string[] fresh) { Write(Dir("swap.json"), new { fresh = fresh, from = from, to = to, phase = phase, items = items, at = DateTime.UtcNow.ToString("o") }); }
    bool Starts() {
      server = back.Start();
      var until = DateTime.Now.AddMinutes(5); // 聊天记录多的时候，新版头一次打开要改表结构
      while (!back.Up()) { if (server.HasExited || DateTime.Now > until) { Log("新版后台没起来 " + (server.HasExited ? server.ExitCode.ToString() : "超时") + "：" + Tail()); return false; } Thread.Sleep(300); }
      Log("新版后台起来了");
      Free(); hide();
      using (var p = Process.Start(new ProcessStartInfo(exe, Args()) { UseShellExecute = false, WorkingDirectory = root })) {
        for (until = DateTime.Now.AddSeconds(60); DateTime.Now < until; Thread.Sleep(200)) {
          if (File.Exists(Dir("ok"))) return true;
          if (p.HasExited) { Log("新窗口退了 " + p.ExitCode); return p.ExitCode == 0; } // 没有 WebView2 的电脑：叫浏览器打开后自己就退了
        }
        return true; // 窗口还开着，只是慢
      }
    }
    string Args() { return "--home \"" + home.TrimEnd('\\') + "\" --url " + url + (tray ? " --tray" : "") + " --updated"; }
    void Open() { Free(); hide(); try { Process.Start(new ProcessStartInfo(exe, Args()) { UseShellExecute = false, WorkingDirectory = root }).Dispose(); } catch (Exception e) { bad = true; message = message ?? e.Message; } }
    void Done() {
      Log("换成了");
      File.Delete(Dir("swap.json")); // 先删它：剩下的删不干净也只是占地方
      foreach (var n in new[] { "ready.json", "ok" }) try { File.Delete(Dir(n)); } catch { }
      foreach (var n in new[] { "stage", "old" }) try { Clear(Dir(n)); } catch { }
    }
    string Tail() { try { using (var s = new StreamReader(new FileStream(back.Log, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))) { string t = s.ReadToEnd(); return t.Substring(Math.Max(0, t.Length - 1500)); } } catch { return ""; } }
    static string[] Names(Dictionary<string, object> d, string k) {
      object raw; var list = d != null && d.TryGetValue(k, out raw) ? raw as System.Collections.IEnumerable : null;
      return list == null ? new string[0] : list.Cast<object>().Select(Convert.ToString).Where(n => n != "" && n == Path.GetFileName(n)).ToArray();
    }
    // 上次换到一半停了
    void Recover() {
      var d = Read(Dir("swap.json")); var items = Names(d, "items");
      if (items.Length == 0) items = Directory.Exists(Dir("old")) ? Directory.GetFileSystemEntries(Dir("old")).Select(Path.GetFileName).ToArray() : items;
      string phase = Get(d, "phase"); bool verify = phase == "verify"; DateTime at;
      // 界面出来过，或者换上之后已经用了一阵：那就是换成了，不能拿旧的聊天记录盖回去
      if (verify && (File.Exists(Dir("ok")) || DateTime.TryParse(Get(d, "at"), null, System.Globalization.DateTimeStyles.RoundtripKind, out at) && Last() > at.AddMinutes(10))) { Done(); Open(); return; }
      var fresh = Names(d, "fresh");
      // 改过名：点的是新版才有的那个 exe，它自己也要拿走，退回后打开原来那个
      if (fresh.Any(Is)) exe = Path.Combine(root, items.FirstOrDefault(n => n.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) && !fresh.Contains(n)) ?? Path.GetFileName(exe));
      Back(Get(d, "to"), items, fresh, verify || phase == "back");
    }
    DateTime Last() { return new[] { Db, Db + "-wal" }.Where(File.Exists).Select(File.GetLastWriteTimeUtc).DefaultIfEmpty(DateTime.MinValue).Max(); }
    // 全部退回。旧的搬回来，新的放回 stage；做到一半再断，重来一遍结果一样
    void Back(string to, string[] items, string[] fresh, bool data) {
      if (server != null) {
        if (!Quiet()) Kill(server);
        for (int i = 0; i < 50 && back.Taken(); i++) Thread.Sleep(200);
      }
      if (!Hold(60000)) throw new IOException(L.T("窗口尚未关闭。"));
      string stage = Dir("stage"), old = Dir("old"); Directory.CreateDirectory(stage);
      // 先还原聊天记录再搬文件，并且记下「正在退回」：这时再断电，后台不肯启动（main.mjs），下次打开接着退，不会被当成已经换成
      if (data) { Mark(VersionOf(root), to, "back", items, fresh); Restore(); }
      foreach (var n in items.Reverse()) {
        string now = Path.Combine(root, n), was = Path.Combine(old, n), next = Path.Combine(stage, n);
        if (Is(n)) { if (Has(was)) Over(was, now); continue; }
        if (Has(was)) { if (Has(now)) { if (Has(next)) Clear(next); Move(now, next); } Move(was, now); }
        else if (fresh.Contains(n) && !Has(next) && Has(now)) Move(now, next);
      }
      Failed(to); File.Delete(Dir("swap.json"));
      foreach (var n in new[] { "ready.json", "ok" }) try { File.Delete(Dir(n)); } catch { }
      foreach (var n in new[] { "stage", "old" }) try { Clear(Dir(n)); } catch { }
      message = L.T("新版本启动失败，已回退至原版本，聊天记录未受影响。");
      Open();
    }
    void Failed(string to) { var s = Read(Dir("state.json")) ?? new Dictionary<string, object>(); s["failed"] = to; try { Write(Dir("state.json"), s); File.Delete(Dir("ready.json")); } catch { } }
    static void Kill(Process p) { try { if (!p.HasExited) using (var k = Process.Start(new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "taskkill.exe"), "/T /F /PID " + p.Id) { UseShellExecute = false, CreateNoWindow = true })) k.WaitForExit(10000); } catch { } }

    // 后台已经停了，直接抄文件就是完整的一份；-wal 里可能还有没并进去的，一起抄
    void Backup() {
      Directory.CreateDirectory(Path.GetDirectoryName(Kept));
      foreach (var f in new[] { Kept, Kept + "-wal" }) File.Delete(f); // 只留最近一次的
      if (!File.Exists(Db)) return;
      long need = new FileInfo(Db).Length + (File.Exists(Db + "-wal") ? new FileInfo(Db + "-wal").Length : 0);
      if (new DriveInfo(Path.GetPathRoot(home)).AvailableFreeSpace < need + (100L << 20)) throw new IOException(L.T("磁盘空间不足。"));
      if (File.Exists(Db + "-wal")) File.Copy(Db + "-wal", Kept + "-wal");
      File.Copy(Db, Kept + ".tmp", true); File.Move(Kept + ".tmp", Kept);
    }
    void Restore() {
      if (!File.Exists(Kept)) return;
      File.Copy(Kept, Db + ".back", true);
      foreach (var x in new[] { "-wal", "-shm" }) File.Delete(Db + x); // 新版留下的，配不上旧库
      if (File.Exists(Kept + "-wal")) File.Copy(Kept + "-wal", Db + "-wal");
      if (File.Exists(Db)) File.Replace(Db + ".back", Db, null); else File.Move(Db + ".back", Db);
    }

    bool Is(string n) { return n.Equals(Path.GetFileName(exe), StringComparison.OrdinalIgnoreCase); }
    [System.Runtime.InteropServices.DllImport("kernel32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode, SetLastError = true)] static extern bool MoveFileEx(string from, string to, int flags);
    static void Over(string from, string to) { for (int i = 0; !MoveFileEx(from, to, 1 | 8); i++) { if (i >= 50) throw new IOException(new System.ComponentModel.Win32Exception().Message); Thread.Sleep(200); } }
    // 只记步骤和文件名，在 ~/.ai-hub/updater.log，每次换都重写
    void Log(string what) { try { File.AppendAllText(Path.Combine(home, "updater.log"), DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss.f ") + what + Environment.NewLine); } catch { } }
    static bool Has(string p) { return File.Exists(p) || Directory.Exists(p); }
    // 杀毒软件、资源管理器会临时占着，等一等再试
    static void Move(string from, string to) {
      for (int i = 0; ; i++) try { if (Directory.Exists(from)) Directory.Move(from, to); else File.Move(from, to); return; } catch (Exception e) { if (i >= 50 || !(e is IOException) && !(e is UnauthorizedAccessException)) throw; Thread.Sleep(200); }
    }
    static void Clear(string p) {
      for (int i = 0; ; i++) try { if (Directory.Exists(p)) Directory.Delete(p, true); else if (File.Exists(p)) File.Delete(p); return; } catch (Exception e) { if (i >= 15 || !(e is IOException) && !(e is UnauthorizedAccessException)) throw; Thread.Sleep(200); }
    }
  }
}
