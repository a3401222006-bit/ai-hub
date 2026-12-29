export const LANGS = [
  ['zh-CN','简体中文'], ['en','English'], ['zh-TW','繁體中文'], ['ja','日本語'], ['ko','한국어'], // 不翻
  ['es','Español'], ['fr','Français'], ['de','Deutsch'], ['pt-BR','Português (Brasil)'], ['ru','Русский'] // 不翻
].map(([code,name]) => ({code,name}));

export function pick(setting, prefs = []) {
  if (LANGS.some(x => x.code === setting)) return setting;
  for (const tag of prefs) {
    if (/^zh-(tw|hk|mo|hant)/i.test(tag)) return 'zh-TW';
    if (/^zh/i.test(tag)) return 'zh-CN';
    if (/^pt/i.test(tag)) return 'pt-BR';
    const code = tag.toLowerCase().split('-')[0];
    if (LANGS.some(x => x.code === code)) return code;
  }
  return 'en';
}

const plain = key => key.replace(/#[a-z]+$/, '');
export function make(lang, dict) {
  const cache = new Map(), rules = new Intl.PluralRules(lang);
  const patterns = [];
  for (const key of Object.keys(dict)) {
    const literal = plain(key).replace(/\{\d+\}/g, '');
    if (!/\{\d+\}/.test(key) || (literal.match(/\p{Script=Han}/gu) || []).length < 2) continue;
    const ids = [];
    const source = plain(key).replace(/[.*+?^$()|[\]\\]|\{(\d+)\}|[{}]/g, (s, id) => {
      if (id == null) return '\\' + s;
      ids.push(id);
      return '([\\s\\S]+?)';
    });
    patterns.push({key, ids, re:new RegExp('^' + source + '$'), size:literal.length});
  }
  patterns.sort((a,b) => b.size - a.size);
  function t(key, ...args) {
    let value = Object.hasOwn(dict,key) ? dict[key] : null;
    if (value && typeof value === 'object') {
      const n = args.find(x => x != null && x !== '' && Number.isFinite(Number(x)));
      value = value[n === undefined ? 'other' : rules.select(Number(n))] ?? value.other;
    }
    return (typeof value === 'string' ? value : plain(key)).replace(/\{(\d+)\}/g, (_,i) => args[i] ?? '');
  }
  function ts(text) {
    if (lang === 'zh-CN' || typeof text !== 'string' || !/\p{Script=Han}/u.test(text)) return text;
    if (Object.hasOwn(dict,text)) return t(text); // 动态
    if (cache.has(text)) return cache.get(text);
    let result;
    for (const {key,ids,re} of patterns) {
      const match = re.exec(text);
      if (!match) continue;
      const args = [];
      ids.forEach((id,i) => { args[id] = ts(match[i+1]) });
      result = t(key,...args); // 动态
      break;
    }
    if (result === undefined) { // 后台把几句拼在一起的，逐行、逐句翻
      const lines = text.split('\n'), parts = lines.length > 1 ? lines : text.match(/[^。！？]+[。！？]*/gu) || [text];
      result = parts.length > 1 ? parts.map(ts).join(lines.length > 1 ? '\n' : /^(zh|ja)/.test(lang) ? '' : ' ') : text;
    }
    if (cache.size >= 1000) cache.delete(cache.keys().next().value);
    cache.set(text,result);
    return result;
  }
  // 句子里要嵌界面元素（如加粗的数字）时用，返回文字和元素交替的数组
  function tn(key, ...args) {
    return t(key, ...args.map((_,i) => '\x01' + i + '\x01')).split('\x01').map((s,i) => i % 2 ? args[s] : s).filter(x => x !== ''); // 动态
  }
  return {lang,t,ts,tn};
}

const attrs = ['title','placeholder','aria-label','alt','data-tip'];
export let pageLanguage = 'auto';
async function browser() {
  const root = document.documentElement;
  try {
    let setting = new URLSearchParams(location.search).get('lang');
    if (!setting) try { setting = localStorage.language } catch {}
    pageLanguage = setting || 'auto';
    const pseudo = setting === 'pseudo', code = pseudo ? 'en' : pick(setting || 'auto', navigator.languages);
    let dict = {};
    if (code !== 'zh-CN') try {
      const res = await fetch('/lang/' + code + '.json');
      if (res.ok) {
        const data = await res.json();
        if (data && typeof data === 'object' && !Array.isArray(data)) dict = data;
      }
    } catch {}
    if (pseudo) for (const key of Object.keys(dict)) dict[key] = '⟦' + plain(key) + '⟧';
    const api = make(code,dict);
    root.lang = code;
    // 样式表里的字
    const { t } = api;
    for (const [name,text] of [['drop',t('松手，把图片加进来')],['copy',t('复制')],['copied',t('已复制')]]) root.style.setProperty('--t-' + name,JSON.stringify(text));
    const translate = s => s.replace(/^(\s*)([\s\S]*?)(\s*)$/, (_,a,b,c) => a + api.t(b) + c);
    function visit(node) {
      if (node.nodeType === 3) node.data = translate(node.data);
      if (node.nodeType !== 1 || /^(SCRIPT|STYLE)$/.test(node.tagName)) return;
      for (const attr of attrs) if (node.hasAttribute(attr)) node.setAttribute(attr,translate(node.getAttribute(attr)));
      for (const child of node.childNodes) visit(child);
    }
    if (code !== 'zh-CN') visit(root);
    return api;
  } finally { root.style.visibility = '' }
}

const node = typeof process !== 'undefined' && process.versions?.node;
const {lang,t,ts,tn} = node || typeof window === 'undefined' ? make('zh-CN',{}) : await browser();
const wide = /^(zh|ja)/.test(lang);
// 拼名单、短句时用的标点
export const sep = wide ? { list: '、', comma: lang === 'ja' ? '、' : '，', colon: '：', stop: '。', open: '（', close: '）' } :
  { list: ', ', comma: ', ', colon: ': ', stop: '.', open: ' (', close: ')' };
export { lang, t, ts, tn };
