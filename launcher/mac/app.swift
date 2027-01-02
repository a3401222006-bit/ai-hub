// Mac 上的「GluB」窗口：拉起后台，用系统自带的 WebKit 显示界面，网页要外壳帮忙的事在这里办（对应 Windows 的 launcher.cs）。
import Cocoa
import CryptoKit
import ServiceManagement
@preconcurrency import UserNotifications
import WebKit

let zh = Locale.preferredLanguages.first?.hasPrefix("zh") ?? false
func L(_ cn: String, _ en: String) -> String { zh ? cn : en }
let info = Bundle.main.infoDictionary ?? [:], env = ProcessInfo.processInfo.environment
let root = info["HubRoot"] as? String ?? "", files = FileManager.default
let home = env["AI_HUB_HOME"] ?? NSHomeDirectory() + "/.ai-hub", port = Int(env["AI_HUB_PORT"] ?? "") ?? 4777
let base = URL(string: "http://127.0.0.1:\(port)/")!

// 后台
enum Backend {
  static let web: URLSession = { let c = URLSessionConfiguration.ephemeral; c.connectionProxyDictionary = [:]; c.timeoutIntervalForRequest = 3; return URLSession(configuration: c) }()
  static func ask(_ path: String, _ method: String = "GET") async -> Data? {
    var r = URLRequest(url: URL(string: path, relativeTo: base)!); r.httpMethod = method; r.setValue("1", forHTTPHeaderField: "x-ai-hub")
    guard let (d, a) = try? await web.data(for: r), (a as? HTTPURLResponse)?.statusCode == 200 else { return nil }
    return d
  }
  static func json(_ d: Data?) -> [String: Any] { d.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } ?? [:] }
  // 在，而且真是总管：对一次暗号，别的程序占了端口也冒充不了
  static func up() async -> Bool {
    let n = UUID().uuidString
    guard let got = json(await ask("api/hello?n=" + n))["proof"] as? String, let key = try? String(contentsOfFile: home + "/shell.key", encoding: .utf8) else { return false }
    let sum = HMAC<SHA256>.authenticationCode(for: Data(n.utf8), using: SymmetricKey(data: Data(key.trimmingCharacters(in: .whitespacesAndNewlines).utf8)))
    return got == sum.map { String(format: "%02x", $0) }.joined()
  }
  // 正在干的活有几件；后台没开算 0，开着却问不到是 nil
  static func busy() async -> Int? {
    guard let got = await ask("api/inbox") else {
      return await gone() ? 0 : nil
    }
    let d = json(got)
    return ((d["running"] as? [Any])?.count ?? 0) + (d["shellCount"] as? Int ?? 0)
  }
  static func gone() async -> Bool { do { _ = try await web.data(from: base); return false } catch { return (error as? URLError)?.code == .cannotConnectToHost } }
  static var starting = false
  // 没开就拉起来，最多等 20 秒；返回 nil 表示好了，否则是原因
  @MainActor static func ensure() async -> String? {
    if await up() { return nil }
    while starting { try? await Task.sleep(nanoseconds: 200_000_000) }
    if await up() { return nil }
    starting = true; defer { starting = false }
    let node = [info["HubNode"] as? String ?? "", "/opt/homebrew/bin/node", "/usr/local/bin/node"].first { files.isExecutableFile(atPath: $0) }
    guard let node else { return L("没找到 Node.js。装好 24 或更新的版本再打开。", "Node.js not found. Install version 24 or newer, then reopen.") }
    guard files.fileExists(atPath: root + "/server/main.mjs") else { return L("找不到 \(root)。代码文件夹搬走了的话，到新位置重新运行 launcher/mac/build.sh。", "\(root) is missing. If you moved the folder, run launcher/mac/build.sh there again.") }
    try? files.createDirectory(atPath: home, withIntermediateDirectories: true)
    let log = home + "/server.log"; let old = home + "/server.log.1"
    try? files.removeItem(atPath: old); try? files.moveItem(atPath: log, toPath: old); files.createFile(atPath: log, contents: nil) // 上一份留着，出事了还查得到
    let p = Process(); p.executableURL = URL(fileURLWithPath: node); p.arguments = ["--no-warnings", root + "/server/main.mjs"]; p.currentDirectoryURL = URL(fileURLWithPath: root)
    p.environment = env.merging(["AI_HUB_HOME": home, "AI_HUB_PORT": String(port)]) { $1 }
    p.standardInput = FileHandle.nullDevice; p.standardOutput = FileHandle(forWritingAtPath: log); p.standardError = p.standardOutput
    do { try p.run() } catch { return error.localizedDescription }
    for _ in 0..<80 { if await up() { return nil }; if !p.isRunning { break }; try? await Task.sleep(nanoseconds: 250_000_000) }
    if await up() { return nil }
    let tail = (try? String(contentsOfFile: log, encoding: .utf8))?.split(separator: "\n").suffix(4).joined(separator: "\n") ?? ""
    return L("后台服务启动失败。", "The background service did not start.") + "\n" + tail
  }
}

// 拖进来的文件：网页拿不到完整路径，这里先记下
final class Web: WKWebView {
  var dropped: [String] = []
  override func performDragOperation(_ s: NSDraggingInfo) -> Bool {
    dropped = (s.draggingPasteboard.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL] ?? []).map(\.path)
    return super.performDragOperation(s)
  }
}

// 让网页以为在 Windows 的外壳里：同一套命令，两边共用一份界面
let bridge = """
(()=>{const hands=[],send=m=>webkit.messageHandlers.hub.postMessage(m),notes=new Map();let n=Date.now()
Object.defineProperty(window,'chrome',{value:{webview:{postMessage:send,postMessageWithAdditionalObjects:send,addEventListener:(k,f)=>{if(k==='message')hands.push(f)}}}})
Object.defineProperty(window,'hubSay',{value:d=>{if(d.event==='note'){notes.get(d.id)?.onclick?.();return}for(const f of hands)f({data:d})}})
window.Notification=class{static permission='granted';static async requestPermission(){return'granted'}
constructor(title,o={}){const id=String(++n);notes.set(id,this);send({cmd:'note',id,tag:String(o.tag??id),title:String(title),body:String(o.body??'')})}close(){}}})()
"""

@MainActor final class App: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler, WKDownloadDelegate, UNUserNotificationCenterDelegate {
  var window: NSWindow!, web: Web!, loaded = false, leaving = false, search: NSPanel?
  let words = NSSearchField(frame: NSRect(x: 12, y: 12, width: 276, height: 28))

  func applicationDidFinishLaunching(_ n: Notification) {
    menus()
    let was = (Self.place as NSString).deletingLastPathComponent + "/AI 总管.app" // 改名时留的指路牌（build.sh），到这儿就用不上了
    if (try? FileManager.default.destinationOfSymbolicLink(atPath: was)) == "GluB.app" { try? FileManager.default.removeItem(atPath: was) }
    let c = WKWebViewConfiguration()
    c.userContentController.addUserScript(WKUserScript(source: bridge, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    c.userContentController.add(self, name: "hub")
    c.preferences.isElementFullscreenEnabled = true
    c.preferences.setValue(true, forKey: "developerExtrasEnabled")
    web = Web(frame: .zero, configuration: c); web.navigationDelegate = self; web.uiDelegate = self; web.allowsMagnification = true
    window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1280, height: 820), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
    window.title = "GluB"; window.titleVisibility = .hidden; window.titlebarAppearsTransparent = true; window.isReleasedWhenClosed = false
    window.minSize = NSSize(width: 420, height: 400); window.delegate = self; window.contentView = web
    paint(UserDefaults.standard.string(forKey: "bg") ?? "#1f1e1d")
    window.center(); window.setFrameAutosaveName("main"); window.makeKeyAndOrderFront(nil); NSApp.activate(ignoringOtherApps: true)
    UNUserNotificationCenter.current().delegate = self
    connect()
  }
  func connect() {
    Task {
      if let why = await Backend.ensure() {
        let a = NSAlert(); a.messageText = L("没打开", "Could not open"); a.informativeText = why
        a.addButton(withTitle: L("再试一次", "Try again")); a.addButton(withTitle: L("退出", "Quit"))
        if a.runModal() == .alertFirstButtonReturn { connect() } else { leaving = true; NSApp.terminate(nil) }
      } else if !loaded { web.load(URLRequest(url: base)) }
    }
  }
  // 后台意外没了，切回来时补上
  func applicationDidBecomeActive(_ n: Notification) { if loaded { connect() } }
  func applicationShouldHandleReopen(_ a: NSApplication, hasVisibleWindows v: Bool) -> Bool { window.makeKeyAndOrderFront(nil); return true }
  func windowWillClose(_ n: Notification) { // 小窗关了就整个丢掉，不然网页和实时连接还在后面挂着
    guard let w = n.object as? NSWindow, w != window else { return }
    w.contentView = nil; sides.removeAll { $0.window == w }
  }
  func windowShouldClose(_ w: NSWindow) -> Bool {
    if w != window { return true }
    NSApp.hide(nil); w.orderOut(nil); return false // 和别的 Mac 软件一样：关窗口不退出
  }
  func applicationShouldTerminate(_ a: NSApplication) -> NSApplication.TerminateReply {
    if leaving { return .terminateNow }
    Task {
      let n = await Backend.busy()
      if n != 0 {
        let q = NSAlert(); q.messageText = n.map { L("还有 \($0) 件活在干", "\($0) still running") } ?? L("后台没回话，可能正忙着", "The background service is not answering. It may be busy")
        q.informativeText = L("可以只关窗口，让它们在后台干完。", "You can close the window and let them finish in the background.")
        for t in [L("只关窗口", "Close window only"), L("取消", "Cancel"), L("停掉并退出", "Stop and quit")] { q.addButton(withTitle: t) }
        let r = q.runModal()
        if r == .alertSecondButtonReturn { return NSApp.reply(toApplicationShouldTerminate: false) }
        if r == .alertFirstButtonReturn { return NSApp.reply(toApplicationShouldTerminate: true) }
      }
      _ = await Backend.ask("api/quit", "POST")
      for _ in 0..<60 { if await Backend.gone() { break }; try? await Task.sleep(nanoseconds: 250_000_000) } // 端口空出来才算停好，不然马上重开会撞上它
      NSApp.reply(toApplicationShouldTerminate: true)
    }
    return .terminateLater
  }

  // 网页叫外壳办的事
  func say(_ o: [String: Any], to v: WKWebView? = nil) {
    if let d = try? JSONSerialization.data(withJSONObject: o), let s = String(data: d, encoding: .utf8) { (v ?? web).evaluateJavaScript("hubSay(\(s))") }
  }
  func ours(_ u: URL?) -> Bool { u?.scheme == "http" && u?.host == "127.0.0.1" && u?.port == port }
  func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
    guard m.frameInfo.isMainFrame, ours(m.frameInfo.request.url), let b = m.body as? [String: Any] else { return }
    func s(_ k: String) -> String { b[k] as? String ?? "" }
    switch s("cmd") {
    case "ready": if m.webView == web { loaded = true }; tell(m.webView)
    case "theme": paint(s("bg"))
    case "side-open": openSide(s("id"), b["wide"] as? Bool == true)
    case "folder":
      let p = NSOpenPanel(); p.canChooseDirectories = true; p.canChooseFiles = false; p.canCreateDirectories = true
      if !s("path").isEmpty { p.directoryURL = URL(fileURLWithPath: s("path")) }
      p.beginSheetModal(for: m.webView?.window ?? window) { if $0 == .OK, let u = p.url { self.say(["event": "folder", "path": u.path], to: m.webView) } }
    case "terminal":
      var dir: ObjCBool = false; let at = files.fileExists(atPath: s("cwd"), isDirectory: &dir) && dir.boolValue ? s("cwd") : NSHomeDirectory()
      if let t = NSWorkspace.shared.urlForApplication(withBundleIdentifier: "com.apple.Terminal") { NSWorkspace.shared.open([URL(fileURLWithPath: at)], withApplicationAt: t, configuration: NSWorkspace.OpenConfiguration()) }
    case "reveal": if files.fileExists(atPath: s("path")) { NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: s("path"))]) }
    case "dictate": NSApp.sendAction(Selector(("startDictation:")), to: nil, from: nil)
    case "find": find()
    case "drop": if let w = m.webView as? Web, !w.dropped.isEmpty { say(["event": "paths", "paths": w.dropped], to: w); w.dropped = [] }
    case "note": note(s("id"), s("tag"), s("title"), s("body"))
    case "prefs":
      if let on = b["autostart"] as? Bool { do { if on { try SMAppService.mainApp.register() } else { try SMAppService.mainApp.unregister() } } catch { NSAlert(error: error).runModal() } }
      tell()
    default: break
    }
  }
  func tell(_ v: WKWebView? = nil) { say(["event": "prefs", "sides": true, "autostart": SMAppService.mainApp.status == .enabled], to: v) }
  // 侧边会话的小窗：同一个会话再点就放到前面，最多三个
  var sides: [(id: String, window: NSWindow)] = []
  func openSide(_ id: String, _ wide: Bool) {
    guard id.range(of: "^[\\w.-]{1,100}$", options: .regularExpression) != nil else { return }
    sides.removeAll { !$0.window.isVisible && !$0.window.isMiniaturized }
    if let old = sides.first(where: { $0.id == id }) { old.window.makeKeyAndOrderFront(nil); return }
    if sides.count >= 3 { sides.removeFirst().window.close() }
    let v = Web(frame: .zero, configuration: web.configuration); v.navigationDelegate = self; v.uiDelegate = self; v.underPageBackgroundColor = window.backgroundColor
    let f = window.frame, step = CGFloat(28 * (sides.count + 1))
    let w = NSWindow(contentRect: NSRect(x: f.maxX - (wide ? 840 : 440) - step, y: f.minY + step, width: wide ? 820 : 420, height: wide ? 760 : 560), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
    w.title = wide ? L("会话", "Chat") : L("侧边会话", "Side chat"); w.titlebarAppearsTransparent = true; w.isReleasedWhenClosed = false; w.minSize = NSSize(width: 320, height: 300)
    w.backgroundColor = window.backgroundColor; w.appearance = window.appearance; w.contentView = v
    sides.append((id, w)); w.delegate = self; v.load(URLRequest(url: URL(string: "?only=" + id, relativeTo: base)!)); w.makeKeyAndOrderFront(nil)
  }
  func paint(_ bg: String) {
    guard bg.range(of: "^#[0-9a-fA-F]{6}$", options: .regularExpression) != nil, let v = Int(bg.dropFirst(), radix: 16) else { return }
    let r = CGFloat(v >> 16) / 255, g = CGFloat(v >> 8 & 255) / 255, b = CGFloat(v & 255) / 255
    window.backgroundColor = NSColor(srgbRed: r, green: g, blue: b, alpha: 1); web.underPageBackgroundColor = window.backgroundColor
    window.appearance = NSAppearance(named: r * 0.3 + g * 0.59 + b * 0.11 < 0.5 ? .darkAqua : .aqua)
    for (_, w) in sides { w.backgroundColor = window.backgroundColor; w.appearance = window.appearance; (w.contentView as? WKWebView)?.underPageBackgroundColor = window.backgroundColor }
    UserDefaults.standard.set(bg, forKey: "bg")
  }
  func note(_ id: String, _ tag: String, _ title: String, _ body: String) {
    let c = UNMutableNotificationContent(); c.title = title; c.body = body; c.sound = .default; c.userInfo = ["id": id]
    UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { ok, _ in
      if ok { UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: tag, content: c, trigger: nil)) }
    }
  }
  nonisolated func userNotificationCenter(_ c: UNUserNotificationCenter, willPresent n: UNNotification) async -> UNNotificationPresentationOptions { [.banner, .sound] }
  nonisolated func userNotificationCenter(_ c: UNUserNotificationCenter, didReceive r: UNNotificationResponse) async {
    let id = r.notification.request.content.userInfo["id"] as? String ?? ""
    await MainActor.run { NSApp.activate(ignoringOtherApps: true); window.makeKeyAndOrderFront(nil); say(["event": "note", "id": id]) }
  }

  // 页内查找
  @objc func find() {
    if search == nil {
      let p = NSPanel(contentRect: NSRect(x: 0, y: 0, width: 300, height: 52), styleMask: [.titled, .closable, .utilityWindow], backing: .buffered, defer: false)
      p.title = L("在页面里找", "Find in page"); p.contentView?.addSubview(words); p.isReleasedWhenClosed = false
      words.target = self; words.action = #selector(next); words.sendsWholeSearchString = true; search = p
    }
    let f = window.frame; search!.setFrameTopLeftPoint(NSPoint(x: f.maxX - 330, y: f.maxY - 50)); search!.makeKeyAndOrderFront(nil); search!.makeFirstResponder(words)
  }
  @objc func next() {
    if words.stringValue.isEmpty { return }
    let c = WKFindConfiguration(); c.caseSensitive = false; c.wraps = true
    web.find(words.stringValue, configuration: c) { if !$0.matchFound { NSSound.beep() } }
  }

  // 打开网址、下载、弹窗
  func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, preferences p: WKWebpagePreferences) async -> (WKNavigationActionPolicy, WKWebpagePreferences) {
    if a.shouldPerformDownload { return (.download, p) }
    if a.targetFrame?.isMainFrame != true || ours(a.request.url) { return (.allow, p) }
    outside(a.request.url); return (.cancel, p)
  }
  func webView(_ w: WKWebView, decidePolicyFor r: WKNavigationResponse) async -> WKNavigationResponsePolicy { r.canShowMIMEType ? .allow : .download }
  func outside(_ u: URL?) { if let u, ["http", "https", "mailto"].contains(u.scheme ?? "") { NSWorkspace.shared.open(u) } }
  func webView(_ w: WKWebView, createWebViewWith c: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures f: WKWindowFeatures) -> WKWebView? { outside(a.request.url); return nil }
  var crashes: [Date] = []
  func webViewWebContentProcessDidTerminate(_ w: WKWebView) { // 一分钟崩三次就不再自己重来，免得没完没了
    crashes = crashes.filter { $0.timeIntervalSinceNow > -60 } + [Date()]
    if crashes.count <= 3 { w.reload() }
  }
  func webView(_ w: WKWebView, navigationAction a: WKNavigationAction, didBecome d: WKDownload) { d.delegate = self }
  func webView(_ w: WKWebView, navigationResponse r: WKNavigationResponse, didBecome d: WKDownload) { d.delegate = self }
  func download(_ d: WKDownload, decideDestinationUsing r: URLResponse, suggestedFilename name: String) async -> URL? {
    let dir = files.urls(for: .downloadsDirectory, in: .userDomainMask)[0], n = (name as NSString).lastPathComponent as NSString
    var u = dir.appendingPathComponent(n as String), i = 2
    while files.fileExists(atPath: u.path) { u = dir.appendingPathComponent("\(n.deletingPathExtension) \(i)" + (n.pathExtension.isEmpty ? "" : "." + n.pathExtension)); i += 1 }
    saved[ObjectIdentifier(d)] = u; return u
  }
  var saved: [ObjectIdentifier: URL] = [:]
  func download(_ d: WKDownload, didFailWithError e: Error, resumeData: Data?) { saved.removeValue(forKey: ObjectIdentifier(d)) }
  func downloadDidFinish(_ d: WKDownload) { if let u = saved.removeValue(forKey: ObjectIdentifier(d)) { NSWorkspace.shared.activateFileViewerSelecting([u]) } }
  func webView(_ w: WKWebView, runJavaScriptAlertPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo) async { let a = NSAlert(); a.messageText = m; _ = await a.beginSheetModal(for: window) }
  func webView(_ w: WKWebView, runJavaScriptConfirmPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo) async -> Bool {
    let a = NSAlert(); a.messageText = m; a.addButton(withTitle: L("好", "OK")); a.addButton(withTitle: L("取消", "Cancel"))
    return await a.beginSheetModal(for: window) == .alertFirstButtonReturn
  }
  func webView(_ w: WKWebView, runOpenPanelWith o: WKOpenPanelParameters, initiatedByFrame f: WKFrameInfo) async -> [URL]? {
    let p = NSOpenPanel(); p.allowsMultipleSelection = o.allowsMultipleSelection; p.canChooseDirectories = o.allowsDirectories
    return await p.beginSheetModal(for: window) == .OK ? p.urls : nil
  }

  // 菜单：没有「编辑」这一栏，复制粘贴的快捷键在 Mac 上不管用
  @objc func fresh() { window.makeKeyAndOrderFront(nil); say(["event": "new"]) }
  @objc func reload() { web.reload() }
  @objc func bigger() { web.pageZoom = min(3, web.pageZoom + 0.1) }
  @objc func smaller() { web.pageZoom = max(0.5, web.pageZoom - 0.1) }
  @objc func normal() { web.pageZoom = 1 }
  var updating = false
  @objc func update() {
    if updating { return }
    updating = true
    Task {
      if await Backend.busy() != 0 { let a = NSAlert(); a.messageText = L("还有活在干，等它们干完再更新。", "Something is still running. Update when it finishes."); a.runModal(); updating = false; return }
      let p = Process(), log = home + "/update.log"; files.createFile(atPath: log, contents: nil)
      p.executableURL = URL(fileURLWithPath: "/bin/bash"); p.arguments = [root + "/launcher/mac/update.sh", info["HubCommit"] as? String ?? ""]
      p.standardOutput = FileHandle(forWritingAtPath: log); p.standardError = p.standardOutput
      let node = ((info["HubNode"] as? String ?? "") as NSString).deletingLastPathComponent // 用 nvm 之类装的 Node 不在系统目录里
      p.environment = env.merging(["AI_HUB_APPS": (Self.place as NSString).deletingLastPathComponent, "PATH": (env["PATH"] ?? "/usr/bin:/bin:/usr/sbin:/sbin") + (node.isEmpty ? "" : ":" + node)]) { $1 } // 装在哪儿就更新哪儿
      p.terminationHandler = { p in Task { @MainActor in
        self.updating = false
        if p.terminationStatus == 0 { return self.again() }
        let a = NSAlert(); a.messageText = p.terminationStatus == 3 ? L("已是最新版本。", "Already up to date.") : L("没更新成，原来的照常能用。", "The update failed. The current version still works.")
        if p.terminationStatus != 3 { a.informativeText = (try? String(contentsOfFile: log, encoding: .utf8)).map { String($0.suffix(400)) } ?? "" }
        a.runModal()
      } }
      do { try p.run() } catch { updating = false; NSAlert(error: error).runModal() }
    }
  }
  static let place = (Bundle.main.bundlePath as NSString).resolvingSymlinksInPath // 从指路牌点进来的，也认真正的位置
  // 停掉后台、退出，等自己没了再打开新的
  func again() {
    let p = Process(); p.executableURL = URL(fileURLWithPath: "/bin/sh")
    p.arguments = ["-c", "while kill -0 $1 2>/dev/null; do sleep .2; done; open \"$2\"", "_", String(ProcessInfo.processInfo.processIdentifier), Self.place]
    try? p.run(); NSApp.perform(#selector(NSApplication.terminate(_:)), with: nil, afterDelay: 0) // 直接调会卡在当前任务里，退出前的询问轮不到跑
  }
  func menus() {
    let bar = NSMenu(), none = Selector(("none"))
    func add(_ title: String, _ items: [(String, Selector, String, NSEvent.ModifierFlags)]) {
      let m = NSMenu(title: title)
      for (t, s, k, f) in items { if t == "-" { m.addItem(.separator()) } else { let i = m.addItem(withTitle: t, action: s, keyEquivalent: k); i.keyEquivalentModifierMask = f } }
      let top = NSMenuItem(); top.submenu = m; bar.addItem(top)
      if title == L("窗口", "Window") { NSApp.windowsMenu = m }
    }
    let c = NSEvent.ModifierFlags.command, name = "GluB"
    add(name, [(L("关于", "About ") + name, #selector(NSApplication.orderFrontStandardAboutPanel(_:)), "", []), (L("更新到最新", "Update…"), #selector(update), "", []), ("-", none, "", []),
      (L("隐藏", "Hide"), #selector(NSApplication.hide(_:)), "h", c), (L("退出", "Quit ") + name, #selector(NSApplication.terminate(_:)), "q", c)])
    add(L("会话", "Chat"), [(L("新建会话", "New chat"), #selector(fresh), "n", c), (L("关闭窗口", "Close window"), #selector(NSWindow.performClose(_:)), "w", c)])
    add(L("编辑", "Edit"), [(L("撤销", "Undo"), Selector(("undo:")), "z", c), (L("重做", "Redo"), Selector(("redo:")), "z", [.command, .shift]), ("-", none, "", []),
      (L("剪切", "Cut"), #selector(NSText.cut(_:)), "x", c), (L("复制", "Copy"), #selector(NSText.copy(_:)), "c", c), (L("粘贴", "Paste"), #selector(NSText.paste(_:)), "v", c), (L("全选", "Select all"), #selector(NSText.selectAll(_:)), "a", c),
      ("-", none, "", []), (L("在页面里找", "Find in page"), #selector(find), "f", c)])
    add(L("显示", "View"), [(L("刷新", "Reload"), #selector(reload), "r", c), (L("放大", "Zoom in"), #selector(bigger), "=", c), (L("缩小", "Zoom out"), #selector(smaller), "-", c), (L("原始大小", "Actual size"), #selector(normal), "0", c),
      (L("全屏", "Full screen"), #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control])])
    add(L("窗口", "Window"), [(L("最小化", "Minimize"), #selector(NSWindow.performMiniaturize(_:)), "m", c), (L("缩放", "Zoom"), #selector(NSWindow.performZoom(_:)), "", [])])
    NSApp.mainMenu = bar
  }
}
let app = NSApplication.shared, delegate = MainActor.assumeIsolated { App() }
app.delegate = delegate; app.setActivationPolicy(.regular); app.run()
