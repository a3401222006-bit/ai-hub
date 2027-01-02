import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const root = new URL('../', import.meta.url), read = f => fs.readFileSync(new URL(f, root), 'utf8');

test('说明里提到的图和文件都在', () => {
  const md = read('README.md');
  for (const [, f] of md.matchAll(/!\[[^\]]*\]\(([^)]+)\)/g)) assert.ok(fs.existsSync(new URL(f, root)), f);
  for (const f of ['server/main.mjs', 'launcher/build.ps1', 'launcher/pack.ps1', 'SPEC.md', 'UI-PLAN.md', 'LICENSE']) assert.ok(fs.existsSync(new URL(f, root)), f);
});
test('各语言说明用自己语言的图，图都在', () => {
  const dir = new URL('docs/i18n/', root), files = fs.readdirSync(dir).filter(f => f.endsWith('.md'));
  assert.equal(files.length, 9);
  for (const f of files) {
    const lang = f.slice(7, -3), pics = [...read('docs/i18n/' + f).matchAll(/!\[[^\]]*\]\(([^)]+)\)/g)].map(m => m[1]);
    assert.deepEqual(pics, [lang === 'en' ? 'demo.en.gif' : 'compare.' + lang + '.jpg', '../drops.png', 'board.' + lang + '.jpg'], f);
    for (const p of pics) assert.ok(fs.existsSync(new URL(p, dir)), p);
  }
});
test('说明里的安装命令和报到页给的一样', () => {
  for (const md of [read('docs/GUIDE.md'), read('docs/GUIDE.en.md')]) for (const [, cmd] of read('server/health.mjs').matchAll(/'((?:npm|winget) install [^']+)'/g)) if (!cmd.includes('Git.Git')) assert.ok(md.includes(cmd), cmd);
});
test('主页两种语言都拼得出来，用到的文件都在', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-hub-site-'));
  try {
    execFileSync(process.execPath, ['site/build.mjs', out], { cwd: root });
    for (const [dir, lang] of [['', 'zh-CN'], ['en', 'en']]) {
      const html = fs.readFileSync(path.join(out, dir, 'index.html'), 'utf8');
      assert.ok(html.includes(`<html lang="${lang}">`) && !html.includes('{{') && !html.includes('undefined'));
      for (const [, f] of html.matchAll(/(?:src|href)="([^"#:]+)"/g)) assert.ok(fs.existsSync(path.join(out, dir, f.split('?')[0])), dir + ' ' + f);
    }
  } finally { fs.rmSync(out, { recursive: true, force: true }) }
});
test('仓库里没有谁的个人目录', () => {
  const files = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' }).split('\n').filter(f => /\.(m?js|md|css|html|cs|ps1|cmd|json|sql)$/.test(f));
  for (const f of files) {
    const hit = /C:[\\/]+Users[\\/]+(?!me\b|you\b|test\b|x\b|a\b|你)[\w.-]+/i.exec(read(f));
    assert.equal(hit, null, f + ' ' + hit?.[0]);
  }
});
