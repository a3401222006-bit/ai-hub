// 窗口和水滴共用
using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Web.Script.Serialization;

// 界面语言：和网页用同一份设置、同一份词表，没有译文就显示中文
static class L {
  static Dictionary<string, object> dict = new Dictionary<string, object>();
  static string root, home; static DateTime seen;
  public static void Load(string r, string h) { root = r; home = h; Load(); }
  public static void Load() {
    try {
      var now = new Dictionary<string, object>(); var at = Stamp();
      string code = "auto", file = Path.Combine(home, "settings.json"); object v;
      if (File.Exists(file) && Read(file).TryGetValue("language", out v)) code = v as string ?? code;
      if (code == "auto") code = Pick(System.Globalization.CultureInfo.CurrentUICulture.Name);
      if (code != "zh-CN") now = Read(Path.Combine(root, "web", "lang", Path.GetFileName(code) + ".json"));
      dict = now; seen = at;
    } catch { } // 正被占着读不了：先用着原来的，下次再读
  }
  // 设置文件变过才重读；水滴每次弹卡片、菜单时问一下
  static DateTime Stamp() { return File.GetLastWriteTimeUtc(Path.Combine(home, "settings.json")); }
  public static void Fresh() { if (home != null && Stamp() != seen) Load(); }
  static Dictionary<string, object> Read(string f) { return new JavaScriptSerializer { MaxJsonLength = int.MaxValue }.Deserialize<Dictionary<string, object>>(File.ReadAllText(f, Encoding.UTF8)); }
  // 和 web/i18n.js 的 pick 一致
  static string Pick(string c) {
    if (System.Text.RegularExpressions.Regex.IsMatch(c, "^zh-(tw|hk|mo|hant)", System.Text.RegularExpressions.RegexOptions.IgnoreCase)) return "zh-TW";
    string two = c.Split('-')[0].ToLowerInvariant();
    return two == "zh" ? "zh-CN" : two == "pt" ? "pt-BR" : Array.IndexOf(new[] { "ja", "ko", "es", "fr", "de", "ru" }, two) >= 0 ? two : "en";
  }
  public static string T(string key, params object[] args) {
    object v; string s = null;
    if (dict.TryGetValue(key, out v)) {
      var forms = v as Dictionary<string, object>; object one;
      if (forms != null) s = (args.Length > 0 && args[0] is int && (int)args[0] == 1 && forms.TryGetValue("one", out one) ? one : forms["other"]) as string;
      else s = v as string;
    }
    s = s ?? System.Text.RegularExpressions.Regex.Replace(key, "#[a-z]+$", "");
    return System.Text.RegularExpressions.Regex.Replace(s, "\\{(\\d)\\}", m => { int i = m.Groups[1].Value[0] - '0'; return i < args.Length ? Convert.ToString(args[i]) : ""; });
  }
}
