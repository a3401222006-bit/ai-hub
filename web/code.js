const keywords = new Set(('as async await break case catch class const continue def default delete do else elif end enum except export extends false finally fn for from func function if import in interface let match new null None of pass private public raise return self static struct switch this throw true try type var void while with yield int float string bool package use select where insert into update set values create table join on by order group and or not is begin then fi echo param foreach').split(' '))

// 只返回文字片段，渲染时由调用者创建文本节点。
export function tokens(line, path) {
  const ext = path.split('.').pop().toLowerCase()
  const comment = /^(py|sh|ps1|yaml|yml|toml|rb)$/.test(ext) ? '#.*' :
    ext === 'sql' ? '--.*' : ext === 'm' ? '%.*' : ext === 'json' ? '(?!)' : '//.*'
  const pattern = new RegExp('(' + comment + String.raw`|\/\*.*?(?:\*\/|$)|<!--.*?(?:-->|$))|("(?:\\.|[^"\\])*"?|'(?:\\.|[^'\\])*'?|\x60[^\x60]*\x60?)|(\b(?:0x[\da-f]+|\d+(?:\.\d+)?)\b)|([a-z_$][\w$-]*)`, 'ig')
  const parts = []
  let start = 0
  for (const m of line.matchAll(pattern)) {
    if (start < m.index) parts.push(['', line.slice(start, m.index)])
    const kind = m[1] ? 'comment' : m[2] ? 'string' : m[3] ? 'number' :
      keywords.has(m[0].toLowerCase()) || /[<:/]$/.test(line.slice(Math.max(0,m.index-1),m.index)) || line[m.index+m[0].length] === ':' ? 'keyword' : ''
    parts.push([kind, m[0]])
    start = m.index + m[0].length
  }
  if (start < line.length) parts.push(['', line.slice(start)])
  return parts
}

export function csv(text) {
  const rows = []
  let row = [], field = '', quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '"' && quoted && text[i+1] === '"') { field += '"'; i++ }
    else if (c === '"' && (quoted || !field)) quoted = !quoted
    else if (!quoted && c === ',') { row.push(field); field = '' }
    else if (!quoted && /[\r\n]/.test(c)) {
      if (c === '\r' && text[i+1] === '\n') i++
      rows.push([...row, field])
      row = []
      field = ''
    } else field += c
  }
  if (field || row.length || text.endsWith('"')) rows.push([...row, field])
  return rows
}

export function locationOf(value, cwd = '') {
  const match = /^(.*?\.[\w-]+)(?::(\d+)(?::\d+)?|#L(\d+)(?:-L?\d+)?|\((\d+)(?:,\d+)?\))?$/i.exec(value.trim())
  if (!match) return null
  let path = match[1].replaceAll('\\','/').replace(/^\.\//,'')
  const root = cwd.replaceAll('\\','/').replace(/\/$/, '')
  const inside = /^[a-z]:/i.test(root) ? path.toLowerCase().startsWith(root.toLowerCase()+'/') : path.startsWith(root+'/')
  if (cwd && inside) path = path.slice(root.length+1)
  if (/^\/|:|(?:^|\/)\.\.(?:\/|$)/.test(path)) return null
  return { path, line: Number(match[2] || match[3] || match[4]) || 0 }
}

export function references(text, cwd) {
  const pattern = /(?:[A-Za-z]:[\\/]|\.?\/)?(?:[\p{L}\p{N}_.@-]+[\\/])*[\p{L}\p{N}_@-][\p{L}\p{N}_.@-]*\.[a-zA-Z0-9_-]+(?::\d+(?::\d+)?|#L\d+(?:-L?\d+)?|\(\d+(?:,\d+)?\))?/gu
  const found = []
  const urls = text.matchAll(/https?:\/\/[^\s<>"'，。]+/gi)
  let url = urls.next().value
  for (const m of text.matchAll(pattern)) {
    while (url && url.index + url[0].length <= m.index) url = urls.next().value
    if (url && url.index <= m.index) continue
    if (/[:/\\@\w]/.test(text[m.index-1] || '') || /^\d+(\.\d+)+$/.test(m[0])) continue
    const ref = locationOf(m[0], cwd)
    if (ref) found.push({ ...ref, index:m.index, label:m[0] })
  }
  return found
}

export function products(changes) {
  const seen = new Set(), paths = []
  for (const run of changes) {
    if (run.undone) continue
    for (const {path,status,reverted} of run.files) {
      if (reverted) continue
      if (seen.has(path)) continue
      seen.add(path)
      if (status !== 'gone' && /\.(html?|png|jpe?g|gif|bmp|webp|avif|svg|ico|md|markdown|mdx|pdf|csv|mp4|webm|mov|ogv|m4v|mp3|wav|ogg|m4a|flac|aac)$/i.test(path)) paths.push(path)
    }
  }
  return paths
}

// 两行中保留相同的词，限制矩阵大小，长行退回到整行标记。
export function changedWords(a, b) {
  const split = s => s.match(/[a-zA-Z0-9_]+|\s+|./gu) || []
  const x = split(a), y = split(b)
  if (x.length * y.length > 40000 || x.length + y.length > 2000) return [[[true,a]],[[true,b]]]
  const lengths = Array.from({length:x.length+1}, () => new Uint16Array(y.length+1))
  for (let i=x.length-1;i>=0;i--) for (let j=y.length-1;j>=0;j--) {
    lengths[i][j] = x[i] === y[j] ? 1 + lengths[i+1][j+1] : Math.max(lengths[i+1][j], lengths[i][j+1])
  }
  const left = [], right = []
  let i=0, j=0
  while (i<x.length || j<y.length) {
    if (x[i] === y[j]) { left.push([false,x[i++]]); right.push([false,y[j++]]) }
    else if (j === y.length || i<x.length && lengths[i+1][j] >= lengths[i][j+1]) left.push([true,x[i++]])
    else right.push([true,y[j++]])
  }
  return [left,right]
}
