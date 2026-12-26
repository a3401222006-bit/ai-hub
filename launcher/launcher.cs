// 双击打开「AI 总管」：后台没开就拉起来（没有黑窗口），再用 Edge 的应用窗口显示。
using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Threading;
using System.Windows.Forms;

static class Launcher {
  const string Url = "http://127.0.0.1:4777/";
  static bool Up() {
    try {
      var r = (HttpWebRequest)WebRequest.Create(Url + "api/state");
      r.Proxy = null; r.Timeout = 2000;
      using (r.GetResponse()) return true;
    } catch { return false; }
  }
  static string Find(params string[] files) {
    foreach (var f in files) if (File.Exists(f)) return f;
    return null;
  }
  static void Fail(string m) { MessageBox.Show(m, "AI 总管", MessageBoxButtons.OK, MessageBoxIcon.Error); }

  [STAThread]
  static int Main(string[] args) {
    string root = AppDomain.CurrentDomain.BaseDirectory;
    string home = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".ai-hub");
    string log = Path.Combine(home, "server.log");
    if (!Up()) {
      string main = Path.Combine(root, "server", "main.mjs");
      if (!File.Exists(main)) { Fail("找不到 server\\main.mjs。这个程序要留在 ai-hub 文件夹里，桌面上放快捷方式。"); return 1; }
      Directory.CreateDirectory(home);
      var p = new ProcessStartInfo("cmd.exe", "/d /s /c \"node --no-warnings \"" + main + "\" > \"" + log + "\" 2>&1\"");
      p.UseShellExecute = false; p.CreateNoWindow = true; p.WorkingDirectory = root;
      Process.Start(p);
      int i = 0;
      while (!Up()) { if (++i > 60) { Fail("后台没有启动成功。日志在：\n" + log); return 1; } Thread.Sleep(250); }
    }
    if (args.Length > 0 && args[0] == "--no-window") return 0;
    string pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), pf86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);
    string edge = Find(Path.Combine(pf86, @"Microsoft\Edge\Application\msedge.exe"), Path.Combine(pf, @"Microsoft\Edge\Application\msedge.exe"));
    if (edge == null) { Process.Start(new ProcessStartInfo(Url) { UseShellExecute = true }); return 0; }
    // 单独的用户目录：任务栏自成一组，记得住窗口大小，不和平时的 Edge 混；Edge 会自动登录并同步插件进来，所以关掉插件和同步
    Process.Start(new ProcessStartInfo(edge, "--app=" + Url + " --user-data-dir=\"" + Path.Combine(home, "window") + "\" --disable-extensions --disable-sync --no-first-run --no-default-browser-check --window-size=1280,860") { UseShellExecute = false });
    return 0;
  }
}
