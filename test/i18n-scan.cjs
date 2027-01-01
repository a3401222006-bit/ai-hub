// node --expose-internals test/i18n-scan.cjs list | wrap 文件…
const acorn = require('internal/deps/acorn/acorn/dist/acorn')
const walk = require('internal/deps/acorn/acorn-walk/dist/walk')
const fs = require('node:fs')
const SKIP = /(^|\/)(faces\.js|katex)(\/|$)/
const han = /\p{Script=Han}/u
const literal = n => n?.type === 'Literal' && typeof n.value === 'string'
const plus = n => n.type === 'BinaryExpression' && n.operator === '+'
const string = n => literal(n) || n.type === 'TemplateLiteral'
const quote = s => "'" + JSON.stringify(s).slice(1,-1).replace(/'/g,"\\'") + "'"
// 只在简中才走到的日期写法
const ZH_ONLY = /^(\{\d\}[年月日万]| [亿万]$|周\{0\}|日一二三四五六)|^\{0\}\{1\}月/
// 后台里不给界面看的：发给 AI 的、写进导出文件和日志的、画稿检查（只回给画图的 AI）
const NOT_UI = /^server\/(art|card|db|export|main|lang|panelai|suggest)\.mjs$/
const NOT_UI_TEXT = new RegExp(['^请从 1 到 5000','^第一句话让你','^请按接入指南','^只读复核','^这是改过之后','^(用户原话|执行者回答|改动清单|改动 diff|提问方回答|问题)\\n','^请以\\{0\\}的身份',
  '^用户看过了，要你','^(\\n)?这次只是问答','^\\n(这里不能|本次为|这是最后)','^之前互相请教','^你负责','^你是军师','^set -e','^<!doctype','^(CREATE|ALTER|INSERT|UPDATE|SELECT)\\b','^\\s+(CREATE|ALTER)','已遮住','已截断）$','^用 `','^群规$','^读会话出错$','^后台线程出错$','^单独开的那份没能改回原名'].join('|'))
// 藏在 SQL 里、存进库后界面会显示的
const IN_SQL = ['AI 总管中途退出，本轮未完成','AI 总管中途退出，协助未完成','AI 总管中途退出，复核未完成','软件未运行，已错过','上一次尚未完成','从《{0}》分出']
const report = {web:[],html:[],server:[],shell:[],bare:[],suspects:[]}
function add(group, text, at) {
  const field = ['bare','suspects'].includes(group) ? 'text' : 'key'
  let row = report[group].find(r => r[field] === text)
  if (!row) report[group].push(row = {[field]:text,at:[]})
  if (!row.at.includes(at)) row.at.push(at)
}

// 加号按左结合展开，首次遇到字符串之前保留加法。
function fold(node) {
  const parts = []
  function visit(n) {
    if (literal(n)) parts.push(n.value)
    else if (n.type === 'TemplateLiteral') {
      n.quasis.forEach((q,i) => {
        parts.push(q.value.cooked)
        const expr = n.expressions[i]
        if (expr) string(expr) ? visit(expr) : parts.push(expr)
      })
    } else if (plus(n) && (string(n.left) || string(n.right) || startsString(n.left))) {
      visit(n.left)
      if (string(n.right)) visit(n.right)
      else parts.push(n.right)
    } else parts.push(n)
  }
  function startsString(n) {
    return plus(n) && (string(n.right) || string(n.left) || startsString(n.left))
  }
  visit(node)
  const args = [], key = parts.map(p => typeof p === 'string' ? p : '{' + (args.push(p)-1) + '}').join('')
  return {key,args,parts}
}

function scan(file, wrap) {
  file = file.replaceAll('\\','/')
  if (SKIP.test(file)) return
  const src = fs.readFileSync(file,'utf8'), server = file.endsWith('.mjs')
  const comments = []
  const ast = acorn.parse(src,{ecmaVersion:'latest',sourceType:'module',locations:true,allowHashBang:true,onComment:comments})
  const at = n => file + ':' + n.loc.start.line
  const flags = new Map(comments.filter(c => c.type === 'Line').map(c => [c.loc.start.line,c.value.trim()]))
  const marked = (n,word) => flags.get(n.loc.start.line)?.startsWith(word)
  const imp = ast.body.find(n => n.type === 'ImportDeclaration' && /(^|\/)i18n\.js$/.test(n.source.value))
  const spec = imp?.specifiers.find(x => x.imported?.name === 't')
  const edits = [], shadows = []
  const names = new Set()
  function bind(p,scope) {
    if (!p) return
    if (p.type === 'Identifier') {
      names.add(p.name)
      if (p.name === 't') shadows.push(scope)
    } else if (p.type === 'ObjectPattern') p.properties.forEach(x => bind(x.value || x.argument,scope))
    else if (p.type === 'ArrayPattern') p.elements.forEach(x => bind(x,scope))
    else bind(p.left || p.argument,scope)
  }
  walk.fullAncestor(ast,(n,_,anc) => {
    const parent = anc.at(-2)
    if (/Function/.test(n.type)) {
      n.params.forEach(x => bind(x,n))
      bind(n.id,n.type === 'FunctionDeclaration' ? parent : n)
    }
    if (n.type === 'CatchClause') bind(n.param,n)
    if (n.type === 'ClassDeclaration') bind(n.id,parent)
    if (n.type === 'ClassExpression') bind(n.id,n)
    if (n.type === 'VariableDeclarator') bind(n.id,anc.slice(0,-1).reverse().find(x =>
      /Function|Program/.test(x.type) || parent.kind !== 'var' && /BlockStatement|For.*Statement|SwitchStatement/.test(x.type)))
    if (n.type === 'ImportDeclaration') for (const x of n.specifiers) if (x !== spec) bind(x.local,ast)
  })
  function edit(n,value) { edits.push({start:n.start,end:n.end,value}) }
  function render(node, ancestors = []) {
    const local = []
    function visit(n, parents) {
      const p = parents.at(-1)
      if (!server) {
        if (/^Import|^Export.*Specifier/.test(n.type) || p?.source === n || n.type === 'ImportExpression') return
        if (n.type === 'CallExpression') {
          const name = n.callee.name
          if (name && ['t','tr','ts','tn',spec?.local.name].includes(name)) {
            if (name !== 'ts') {
              if (wrap && spec && alias !== name && name === spec.local.name && !shadows.some(s => s.start <= n.start && s.end >= n.end)) local.push({node:n.callee,value:alias})
              if (literal(n.arguments[0])) add('web',n.arguments[0].value,at(n))
              else if (n.arguments[0]?.type === 'TemplateLiteral' && !n.arguments[0].expressions.length) add('web',fold(n.arguments[0]).key,at(n))
              else if (!marked(n,'动态')) add('bare',src.slice(n.start,n.end),at(n))
            }
            for (const x of n.arguments.slice(name === 'ts' ? 0 : 1)) visit(x,[...parents,n]) // 参数里还会嵌着别的句子
            return
          }
          if (n.callee.object?.name === 'console') return
        }
        if (marked(n,'不翻') && n.loc.start.line === n.loc.end.line) return
        if (n.type === 'Property' && !n.computed && n.key.type === 'Identifier' && han.test(n.key.name)) add('suspects',n.key.name,at(n.key))
        if (['Property','MethodDefinition','PropertyDefinition'].includes(p?.type) && p.key === n || p?.type === 'SwitchCase' && p.test === n ||
            p?.type === 'BinaryExpression' && ['===','!==','==','!='].includes(p.operator) ||
            p?.type === 'CallExpression' && p.arguments.includes(n) &&
            /^(includes|startsWith|endsWith|indexOf|split|replace|replaceAll|match|test)$/.test(p.callee.property?.name)) {
          walk.full(n,x => {
            if (literal(x) && han.test(x.value)) add('suspects',x.value,at(x))
            if (x.type === 'TemplateLiteral' && han.test(fold(x).key)) add('suspects',fold(x).key,at(x))
          })
          return
        }
      }
      if (string(n) || plus(n)) {
        const {key,args,parts} = fold(n)
        if (han.test(key)) {
          if (parts.some(x => typeof x === 'string' && (x.includes('【') || !server && ['[图片]','[已遮住]'].includes(x)))) {
            if (wrap) console.error(at(n),key)
            else if (!server) add('suspects',key,at(n))
            for (const arg of args) visit(arg,[...parents,n])
            return
          }
          if (wrap && parts.some(x => typeof x === 'string' && /\{\d+\}/.test(x))) throw Error(at(n) + ' 占位符冲突 ' + key)
          add(server ? 'server' : 'bare',key,at(n))
          const values = args.map(x => render(x,[...parents,n]))
          if (wrap) {
            const shadow = shadows.some(s => s.start <= n.start && s.end >= n.end)
            if (shadow) conflict.add(at(n))
            local.push({node:n,value:alias + '(' + [quote(key),...values].join(', ') + ')'})
          }
          return
        }
      }
      if (n.type === 'TaggedTemplateExpression') {
        for (const x of n.quasi.expressions) visit(x,[...parents,n])
        return
      }
      for (const [k,v] of Object.entries(n)) {
        if (k === 'loc' || k === 'key' && n.shorthand) continue
        if (Array.isArray(v)) { for (const x of v) if (x?.type) visit(x,[...parents,n]) }
        else if (v?.type) visit(v,[...parents,n])
      }
    }
    visit(node,ancestors)
    let out = src.slice(node.start,node.end)
    for (const {node:x,value} of local.sort((a,b) => b.node.start-a.node.start)) {
      out = out.slice(0,x.start-node.start) + value + out.slice(x.end-node.start)
    }
    return node.type === 'SequenceExpression' ? '(' + out + ')' : out
  }
  let alias = spec?.local.name || 't'
  if (shadows.length && alias === 't') {
    alias = 'tr'
    while (names.has(alias)) alias += 'r'
  }
  const conflict = new Set()
  const output = render(ast)
  for (const line of conflict) console.error(line,'t 被遮蔽')
  if (!wrap || output === src) return
  const nl = src.includes('\r\n') ? '\r\n' : '\n'
  const name = alias === 't' ? 't' : 't as ' + alias
  let result = output
  if (spec && alias !== spec.local.name) {
    edit(spec,name)

  } else if (!spec && imp && src.slice(imp.start,imp.source.start).includes('{')) {
    const pos = src.indexOf('{',imp.start)+1
    edits.push({start:pos,end:pos,value:' ' + name + (imp.specifiers.length ? ',' : '')})
  } else if (!spec) {
    const pos = src.startsWith('#!') ? src.indexOf('\n')+1 : Number(src.startsWith('\uFEFF'))
    edits.push({start:pos,end:pos,value:"import { " + name + " } from './i18n.js';" + nl})
  }
  for (const {start,end,value} of edits.sort((a,b) => b.start-a.start)) result = result.slice(0,start) + value + result.slice(end)
  acorn.parse(result,{ecmaVersion:'latest',sourceType:'module'})
  fs.writeFileSync(file,result)
}

const [cmd,...files] = process.argv.slice(2)
if (cmd === 'wrap') for (const file of files) scan(file,true)
else if (cmd === 'list') {
  for (const file of fs.globSync(['web/**/*.js','server/*.mjs','server/runners/*.mjs']).sort()) scan(file,false)
  const html = fs.readFileSync('web/index.html','utf8').replace(/<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,s => s.replace(/[^\n]/g,' '))
  for (const m of html.matchAll(/<[^>]+>|[^<]+/g)) {
    const at = 'web/index.html:' + html.slice(0,m.index).split('\n').length
    if (m[0][0] === '<') {
      for (const a of m[0].matchAll(/\s(?:title|placeholder|aria-label|alt|data-tip)=["']([^"']+)["']/g)) if (han.test(a[1])) add('html',a[1].trim(),at)
    } else if (han.test(m[0])) add('html',m[0].trim(),'web/index.html:' + html.slice(0,m.index + m[0].search(/\S/)).split('\n').length)
  }
  for (const key of IN_SQL) add('server',key,'server')
  for (const f of ['launcher','update','overlay','card']) fs.readFileSync('launcher/' + f + '.cs','utf8').split('\n').forEach((l,i) => {
    // L.T("…")、Item("…")、Item(menu,"…")，和水滴菜单里先选好再翻的 label
    for (const m of l.matchAll(/\b(?:L\.T|Item)\((?:menu,)?"((?:[^"\\]|\\.)*)"/g)) if (han.test(m[1])) add('shell',JSON.parse('"' + m[1] + '"'),'launcher/' + f + '.cs:' + (i+1))
    if (/string label=mode/.test(l)) for (const m of l.matchAll(/"([^"]*)"/g)) if (han.test(m[1])) add('shell',m[1],'launcher/' + f + '.cs:' + (i+1))
  })
  // 小鱼的名字
  for (const m of fs.readFileSync('launcher/fish.cs','utf8').matchAll(/"(\p{Script=Han}+)"/gu)) add('shell',m[1],'launcher/fish.cs')
  report.server = report.server.filter(r => !r.at.every(a => NOT_UI.test(a.split(':')[0])) && !NOT_UI_TEXT.test(r.key))
  report.web = report.web.filter(r => !ZH_ONLY.test(r.key))
  console.log(JSON.stringify(report))
} else throw Error('wrap <文件…> | list')
