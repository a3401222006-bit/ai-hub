import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { pageAllowed } from '../web/panel.js';
const { inApp, ask, quotePaths } = await import('../web/desktop.js');

test('普通浏览器里不认作软件窗口，叫外壳也不出错', () => {
  assert.equal(inApp, false);
  assert.doesNotThrow(() => ask('theme', { bg: '#000000' }));
});
test('拖进来的路径带空格就加引号', () => {
  assert.equal(quotePaths(['C:\\a\\b.txt', 'C:\\我的 文件\\c.md']), 'C:\\a\\b.txt "C:\\我的 文件\\c.md" ');
});
test('网页会叫的，外壳都认；外壳会说的，网页都听', () => {
  const shell = fs.readFileSync(new URL('../launcher/launcher.cs', import.meta.url), 'utf8');
  const web = ['app', 'settings', 'panel', 'arrivals', 'desktop'].map(f => fs.readFileSync(new URL('../web/' + f + '.js', import.meta.url), 'utf8')).join('\n');
  const known = new Set([...shell.matchAll(/case "([a-z-]+)":/g)].map(m => m[1])), asked = [...web.matchAll(/\b(?:ask|desktopAsk)\('([a-z-]+)'|cmd: '([a-z-]+)'/g)].map(m => m[1] || m[2]);
  assert.ok(asked.length > 6);
  for (const cmd of asked) assert.ok(known.has(cmd), cmd);
  const heard = new Set([...web.matchAll(/\bon\('([a-z]+)'/g)].map(m => m[1]));
  for (const [, event] of shell.matchAll(/@event = "([a-z]+)"/g)) assert.ok(heard.has(event), event);
});
test('外壳不接收要执行的命令，只认自己的网址', () => {
  const shell = fs.readFileSync(new URL('../launcher/launcher.cs', import.meta.url), 'utf8');
  assert.match(shell, /if \(!Ours\(e\.Source\)\) return;/);
  assert.match(shell, /AreHostObjectsAllowed = false/);
});

const hub = 'http://127.0.0.1:9888';
const blocked = ['file:///a','edge://settings','data:text/html,a','mailto:x','javascript:x',
  ...['localhost.', 'a.localhost', '127.0.0.1.', '127.2.3.4','127.1','2130706433','0x7f000001','[::1]','[::ffff:127.0.0.1]'].map(h => 'http://'+h+':9888/')];
const allowed = ['http://example.org','https://github.com','http://localhost:3000','https://example.org:9888'];
test('独立网页允许 HTTP 和拒绝嵌入的网站，拦住总管的回环地址', () => {
  for (const url of blocked) assert.equal(pageAllowed(url,hub),false,url);
  for (const url of allowed) assert.equal(pageAllowed(url,hub),true,url);
});

test('外壳声明能力后才启用独立网页，嵌套界面始终禁用', async () => {
  let receive
  const host = { addEventListener(event,fn) { if (event === 'message') receive = fn } }
  try {
    globalThis.window = {chrome:{webview:host}}
    window.self = window.top = window
    const app = await import('../web/desktop.js?pages')
    app.on('prefs',() => {})
    receive({data:{event:'prefs'}})
    assert.equal(app.pages,false)
    assert.equal(app.detachable,false)
    receive({data:{event:'prefs',detachable:true}})
    assert.equal(app.detachable,true)
    receive({data:{event:'prefs',pages:true}})
    assert.equal(app.pages,true)
    assert.equal(app.detachable,false)
    window.top = {}
    const child = await import('../web/desktop.js?child')
    receive({data:{event:'prefs',pages:true}})
    assert.equal(child.pages,false)
    receive({data:{event:'prefs',detachable:true}})
    assert.equal(child.detachable,false)
  } finally { delete globalThis.window }
})

test('外壳校验网页地址、缩放和裁剪，忽略坏坐标', {skip:process.platform !== 'win32'}, () => {
  const shell = fs.readFileSync(new URL('../launcher/launcher.cs', import.meta.url),'utf8');
  const methods = shell.slice(shell.indexOf('  static bool PageUrl('),shell.indexOf('  void ClosePage('));
  const source = `using System;
using System.Net;
using System.Drawing;
using System.Collections.Generic;
public class Check {
${methods}
  public static void Run() {
    foreach (string u in new [] {${blocked.map(JSON.stringify).join(',')}}) if (PageUrl(u,9888)) throw new Exception(u);
    foreach (string u in new [] {${allowed.map(JSON.stringify).join(',')}}) if (!PageUrl(u,9888)) throw new Exception(u);
    var client = new Rectangle(0,0,800,600);
    var m = new Dictionary<string,object> { {"x", -10}, {"y", 20}, {"w", 110}, {"h", 500}, {"dpr", 1.5} };
    if (PageBounds(m,client) != new Rectangle(0,30,150,570)) throw new Exception("bounds");
    foreach (object bad in new object[] { null, "1", true, -1, Double.NaN, 100000 }) {
      m["dpr"] = bad;
      if (PageBounds(m,client) != Rectangle.Empty) throw new Exception("dpr");
    }
  }
}`;
  execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',
    `$ErrorActionPreference='Stop'\nAdd-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'\n${source}\n'@\n[Check]::Run()`]);
});

test('拆窗命令固定，独立窗口复用主窗口的初始化和环境', () => {
  const cs = fs.readFileSync(new URL('../launcher/launcher.cs',import.meta.url),'utf8')
  const js = fs.readFileSync(new URL('../web/panel.js',import.meta.url),'utf8')
  for (const cmd of ['panel-open','panel-focus','panel-active','panel-close','main-focus']) {
    assert.ok(cs.includes('case "'+cmd+'":'))
    assert.ok(js.includes("desktopAsk('"+cmd+"'"))
  }
  assert.match(js,/detach.hidden = panelOnly \|\| !detachable/)
  assert.match(cs,/env = owner.env/)
  assert.match(cs,/child.InitWeb\(\)/)
  assert.match(cs,/Navigate\(url \+ "\?panel=1"\)/)
})

test('shot capability defaults off and uses WebView capture', async () => {
  assert.equal((await import('../web/desktop.js')).screenshot,false)
  const src = fs.readFileSync(new URL('../launcher/launcher.cs',import.meta.url),'utf8')
  assert.match(src,/pages\[id\]\.View[\s\S]*CapturePreviewAsync[\s\S]*bitmap\.Clone/)
  assert.doesNotMatch(src,/CopyFromScreen/)
})
