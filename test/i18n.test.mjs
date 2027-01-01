import test from 'node:test'
import assert from 'node:assert/strict'
import { LANGS, pick, make, t } from '../web/i18n.js'
import { Settings } from '../server/settings.mjs'
import { writeFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

test('语言匹配与设置', () => {
  const dir = mkdtempSync(join(tmpdir(),'settings-'))
  const s = new Settings(dir)
  assert.equal(s.values.language, 'auto')
  for (const {code} of LANGS) {
    assert.equal(pick(code, []), code)
    assert.equal(pick('auto', ['xx', code]), code)
    assert.equal(s.patch({language:code}).settings.language,code)
  }
  assert.equal(s.patch({language:'xx'}),null)
  rmSync(dir,{recursive:true,force:true})
  for (const tag of ['zh-Hant-HK','zh-MO','zh-HK']) assert.equal(pick('auto',[tag]), 'zh-TW')
  assert.equal(pick('auto',['zh-SG']), 'zh-CN')
  assert.equal(pick('auto',['pt-PT']), 'pt-BR')
  assert.equal(pick('auto',['xx']), 'en')
  assert.equal(pick('auto',['de-AT','en']), 'de')
  assert.equal(pick('auto',[]), 'en')
})
test('参数与复数', () => {
  assert.equal(t('关#state'), '关')
  assert.equal(t('{1}{0}{2}', null, '{0}'), '{0}')
  const dict = { '项': {one:'one',few:'few',other:'other'}, '关#state':'closed' }
  const en = make('en',dict)
  assert.equal(en.t('关#state'),'closed')
  assert.equal(en.t('项','x','1'),'one')
  assert.equal(en.t('项',2),'other')
  assert.equal(en.t('未译 {0}#state','abc'),'未译 abc')
  assert.equal(en.t('项',null,1),'one')
  assert.equal(make('ru',dict).t('项',2),'few')
  assert.equal(make('ru',dict).t('项',5),'other')
})
test('后台整句、嵌套与逐行', () => {
  const {ts} = make('en',{'错误':'error','出错：{0}':'Oops {0}','出错：无':'none','我{0}':'bad'})
  assert.equal(ts('出错：无'),'none')
  assert.equal(ts('错误\n出错：错误'),'error\nOops error')
  assert.equal(ts('我在这里'),'我在这里')
  assert.equal(make('en',{'断了。':'Down.','再试{0}次。':'Retry {0}.'}).ts('断了。再试3次。'),'Down. Retry 3.')
  assert.equal(ts('用户说出错：错误'),'用户说出错：错误')
  assert.equal(ts(null),null)
  assert.equal(make('zh-CN',{'错误':'error'}).ts('错误'),'错误')
})
test('抽取与幂等', () => {
  const dir = mkdtempSync(join(tmpdir(),'scan-')), file = join(dir,'demo.js')
  try {
    writeFileSync(file, "function f(t){ return [ '你好', a + b + '条', `值${x}`, x === '测试' ? '是' : '否' ] }")
    const run = () => {
      execFileSync(process.execPath,['--expose-internals','test/i18n-scan.cjs','wrap',file])
      return readFileSync(file,'utf8')
    }
    const out = run()
    for (const part of ["t as tr","tr('你好')","tr('{0}条', a + b)","tr('值{0}', x)","x === '测试'","tr('是')","tr('否')"]) assert.ok(out.includes(part),out)
    assert.equal(run(),out)
    writeFileSync(file, "import { t, lang } from './i18n.js';\r\nconst a = '你好' + (ok ? '是' : '否');\r\nfunction f(t){ return '关闭' }\r\nt('原文');\r\n")
    const merged = run()
    assert.ok(merged.includes("import { t as tr, lang }"))
    assert.ok(merged.includes("tr('你好{0}', ok ? tr('是') : tr('否'))"))
    assert.ok(merged.includes("tr('原文')"))
    assert.equal(run(),merged)
  } finally { rmSync(dir,{recursive:true,force:true}) }
})

// 词表：改了界面上的字，十种语言都要跟着补
const scanned = JSON.parse(execFileSync(process.execPath, ['--expose-internals', 'test/i18n-scan.cjs', 'list'], { cwd: fileURLToPath(new URL('..', import.meta.url)), encoding: 'utf8', maxBuffer: 1e8 }));
const wanted = new Set(['web', 'html', 'server', 'shell'].flatMap(g => scanned[g].map(x => x.key)));
const holes = s => (s.replace(/#[a-z]+$/, '').match(/\{\d+\}/g) || []).sort().join();

test('网页里没有漏抽的中文', () => {
  assert.deepEqual(scanned.bare, []);
  // 拿来比较、当键的中文只许是后台给的原始值
  const raw = new Set(['已定下的事', '已撤回', '角色', '无', '群规', '从《', '[图片]', '月', '同题对比：', '未命名', '、', '【】:：·/@',
    '浏览器', '网页', '搜网页', '读网页', '运行命令', '改文件', '写文件', '读文件', '看图片', '看文件', '看代码', '目录', '看目录', '搜索', '找文件',
    '搜索网页', '读取网页', '编辑文件', '写入文件', '读取文件', '查看图片', '查看代码', '查看目录', '查找文件',
    '待机', '干活', '说话', '倾听', '等你定', '做完', '撞', '低额度', '用完', '睡着']);
  assert.deepEqual(scanned.suspects.map(x => x.text).filter(x => !raw.has(x)), []);
});

for (const { code } of LANGS.filter(x => x.code !== 'zh-CN')) test('词表 ' + code, () => {
  const dict = JSON.parse(readFileSync(new URL('../web/lang/' + code + '.json', import.meta.url), 'utf8'));
  assert.deepEqual([...wanted].filter(k => !Object.hasOwn(dict, k)), [], '缺译文');
  assert.deepEqual(Object.keys(dict).filter(k => !wanted.has(k)), [], '多余的');
  const plural = new Intl.PluralRules(code).resolvedOptions().pluralCategories;
  for (const [key, value] of Object.entries(dict)) {
    const forms = typeof value === 'string' ? { other: value } : value;
    assert.ok(forms.other?.trim(), key);
    assert.equal(holes(forms.other), holes(key), key);
    for (const [form, text] of Object.entries(forms)) {
      assert.ok(plural.includes(form) && text.trim(), key + ' ' + form);
      if (!/^(zh|ja)/.test(code)) assert.doesNotMatch(text.replace('AI 总管', ''), /[\p{Script=Han}，。、：；！？（）「」]/u, key);
    }
  }
  for (const name of ['拍板', '执行', '军师', '复核#role', '新角色', '审稿人', '考官', '核对资料的人', '讲解老师', '挑刺的人'])
    assert.ok([...dict[name]].length <= 12, name + ' → ' + dict[name]); // 角色名最多 12 个字
});
