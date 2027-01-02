import { t as trr, lang, sep } from './i18n.js';
import { tokens, csv, references, locationOf, changedWords } from './code.js'
import { widgetNode } from './widget.js'
import { mac, panelOnly, screenshot, detachable, inApp, pages, sides as sideWindows, on, ask as desktopAsk } from './desktop.js'

export function pageAllowed(value, hub = globalThis.location?.origin) {
  let u
  try { u = new URL(value) } catch { return false }
  const host = u.hostname.replace(/\.+$/,'')
  const local = /(^|\.)localhost$|^127\.\d+\.\d+\.\d+$|^\[::1\]$|^\[::ffff:7f[\da-f]{2}:/i.test(host)
  return /^https?:$/.test(u.protocol) && u.origin !== hub && !(local && hub && u.port === new URL(hub).port)
}
// 像网址就打开，不像就拿去搜
export function destination(text) {
  const value = text.trim()
  if (!value) return ''
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?([/?#]|$)/i.test(value)
  const site = local || /^https?:\/\/\S+$/i.test(value) || /^[^\s/:@]+\.[a-z\u0080-\uffff][^\s/:@.]+\.?(:\d+)?([/?#]\S*)?$/i.test(value) || /^\d+(\.\d+){3}(:\d+)?([/?#]\S*)?$/.test(value)
  if (site) try { return new URL(/^https?:\/\//i.test(value) ? value : (local ? 'http://' : 'https://')+value).href } catch { }
  return 'https://www.bing.com/search?q='+encodeURIComponent(value)
}
const canVisit = url => pages ? pageAllowed(url) : embeddable(url)

export function embeddable(value, hub = globalThis.location?.origin) {
  let url
  try { url = new URL(value) } catch { return false }
  const host = url.hostname.replace(/\.$/,'')
  const local = host === 'localhost' || /^127\.\d+\.\d+\.\d+$/.test(host) || host === '[::1]'
  if (url.origin === hub || local && url.port === '4777') return false
  if (local && hub && url.port && url.port === new URL(hub).port) return false
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost','127.0.0.1'].includes(host))) return false
  if (host === 'gist.github.com') return true
  if (/(^|\.)youtube\.com$/.test(host)) return !/^\/watch\/?$/i.test(url.pathname)
  return !/(^|\.)(claude\.ai|chatgpt\.com|github\.com|google\.com|x\.com|twitter\.com|linkedin\.com|reddit\.com|stackoverflow\.com|microsoft\.com|openai\.com|anthropic\.com)$/.test(host)
}

export function downloadLink(url, download) {
  return download || /\.(zip|exe|msi|dmg|7z|rar|gz|tar|apk|iso|deb|rpm|docx|xlsx|pptx)$/i.test(url.pathname)
}

export function productKey(p,cwd = '') {
  if (!p.path) return p.key
  const path = relativePath(p,cwd)
  return 'file:'+(/^[a-z]:/i.test(p.path) || /^[a-z]:/i.test(cwd) ? path.toLowerCase() : path)
}

export function productTitle(p) {
  return p.kind === 'widget' && /^[a-z0-9_-]+$/i.test(p.title) ? p.title.replaceAll('_',' ') : p.title
}

export function productTime(at,now = new Date(),locale = lang) {
  const d = new Date(at)
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(locale,{hour:'2-digit',minute:'2-digit'})
  return d.toLocaleDateString(locale,{year:d.getFullYear() === now.getFullYear() ? undefined : 'numeric',month:'numeric',day:'numeric'})
}

export function focusTarget(buttons,key,icon) {
  const title = buttons.find(b => b.dataset.key === key)
  return icon === 'target' ? title?.nextElementSibling : title
}

export function autoRefresh(kind,busy) {
  return !busy && ['text','markdown','csv','image'].includes(kind)
}

// 对话里最后一句话：谁说的、最后一段写了什么
export function lastSaid(box) {
  for (const m of [...box.querySelectorAll('.msg')].reverse()) {
    const body = m.querySelector('.body')
    const text = body && [...body.children,body].map(n => n.textContent.trim()).filter(Boolean).slice(0,-1).at(-1) || body?.textContent.trim()
    if (text) return {mine:m.classList.contains('user'),who:[...m.classList].find(c => c.startsWith('p-'))?.slice(2),text:text.replace(/\s+/g,' ').slice(0,300)}
  }
  return null
}

export function recentTabs(keys, key) {
  return [...keys.filter(k => k !== key),key]
}

function relativePath(p, cwd) {
  const path = p.path.replaceAll('\\','/'), root = cwd.replaceAll('\\','/').replace(/\/$/,'')+'/'
  const inside = /^[a-z]:/i.test(root) ? path.toLowerCase().startsWith(root.toLowerCase()) : path.startsWith(root)
  return cwd && inside ? path.slice(root.length) : path
}

export function productRequest(p, cwd = '') {
  if (!p.inside) return 'product?'+new URLSearchParams({item:p.item,n:p.n})
  return 'file?path='+encodeURIComponent(relativePath(p,cwd))
}

// 首页的搜索框：像网址就打开，别的都当文件名找（app.js 这种虽然也像域名，当文件）
export function homeTarget(text) {
  const value = text.trim(), url = destination(value)
  if (!value || url.startsWith('https://www.bing.com/search?')) return {search:value}
  return !/^https?:|[/:]/i.test(value) && /\.(?:[cm]?[jt]sx?|json|md|py|cs|css|html?|txt|ya?ml|sh|ps1|bat|rs|go|java|cpp|[ch]|pdf|png|jpe?g|gif|svg|csv|docx?|xlsx?|pptx?|zip|exe|log|sql|toml|ini)$/i.test(value)
    ? {search:value} : {url}
}
// 同一个文件改过几轮就合成一行；runs 是新的在前，点开看最近那轮。撤回的不算
export function changedFiles(runs) {
  const files = new Map()
  for (const r of runs) {
    if (r.undone) continue
    for (const f of r.files) {
      const old = files.get(f.path)
      if (old) { old.add += f.add || 0; old.del += f.del || 0 }
      else files.set(f.path,{path:f.path,run:r.runId,add:f.add || 0,del:f.del || 0,...f.reverted && {reverted:true}})
    }
  }
  return [...files.values()]
}

export const keptKey = (run,path) => run+':'+path

export function toggleKept(list,key) {
  return list.includes(key) ? list.filter(k => k !== key) : [...list,key].slice(-300)
}

export function nextFile(files,kept,run,path) {
  const i = files.findIndex(f => f.run === run && f.path === path)
  const order = i < 0 ? files : [...files.slice(i+1),...files.slice(0,i)]
  return order.find(f => !f.reverted && !kept.includes(keptKey(f.run,f.path)))
}

export function samePart(a,b) {
  return a.oldStart === b.oldStart && a.oldCount === b.oldCount && a.newStart === b.newStart && a.newCount === b.newCount
}

export function remarkText(notes) {
  const lines = notes.map(n => n.path+' 第 '+n.line+' 行'+(n.sign === '-' ? '（已删）' : '')+'\n> '+n.code+'\n'+n.text) // 不翻
  return '请按这些意见改：\n\n'+lines.join('\n\n') // 不翻
}

export function closeTab(keys,key,dirty,confirmed) {
  return dirty && !confirmed ? keys : keys.filter(k => k !== key)
}

const uuid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/
const threadId = id => typeof id === 'string' && /^[\w.-]+$/.test(id)
function validTab(t, origin) {
  if (!t || typeof t.key !== 'string') return false
  if (t.kind === 'side') return /^side:(?:new\d+|[\w.-]+)$/.test(t.key) && !!t.side &&
    (t.side.id === undefined || threadId(t.side.id)) && (t.side.title === undefined || typeof t.side.title === 'string')
  if (t.kind === 'file') return typeof t.path === 'string' && t.key === 'doc:'+t.path
  if (t.kind === 'diff') return typeof t.path === 'string' && threadId(t.run) &&
    t.key === 'diff?run='+encodeURIComponent(t.run)+'&path='+encodeURIComponent(t.path)
  if (t.kind === 'product') return typeof t.p?.kind === 'string' &&
    (!t.p.url || pageAllowed(t.p.url,origin) || !!t.p.path)
  if (t.kind !== 'terminal' || !/^terminal:\d+$/.test(t.key)) return false
  const h = t.handle
  return h === null || typeof h?.id === 'string' && uuid.test(h.id) &&
    typeof h.key === 'string' && /^[a-f0-9]{64}$/.test(h.key) && typeof h.resize === 'boolean'
}

export function validTransfer(e, origin, token) {
  const m = e.data
  if (e.origin !== origin || m?.type !== 'offer' || m.token !== token ||
      typeof token !== 'string' || !uuid.test(token) || !Array.isArray(m.sessions)) return false
  const ids = new Set()
  for (const s of m.sessions) {
    if (!threadId(s?.id) || ids.has(s.id) || !Array.isArray(s.recent) || !Array.isArray(s.tabs)) return false
    ids.add(s.id)
    const keys = new Set()
    for (const t of s.tabs) {
      if (!validTab(t,origin) || keys.has(t.key)) return false
      keys.add(t.key)
    }
    if (s.tab !== null && !keys.has(s.tab)) return false
    if (s.urls && (!Array.isArray(s.urls) || !s.urls.every(url => typeof url === 'string'))) return false
  }
  return m.thread === null || ids.has(m.thread)
}

export function acceptedTransfer(event, origin, pending) {
  return !!pending && event.origin === origin && event.data?.type === 'accepted' && event.data.token === pending
}

export function validShot(blob) {
  return blob instanceof Blob && blob.type === 'image/png' && blob.size > 0 && blob.size <= 10 * 1024 * 1024
}

export function sidePanel({ attachShot, $, el, api, NAME, markdown, undoRun, readLocal, storeLocal, running, title, folder:mainFolder, sides = () => [], quote, jump }) {
  const root = $('panel'), toggle = $('panel-toggle'), shade = $('panel-shade'), main = $('main'), foot = $('foot')
  const sessions = new Map()
  let tabId = 0
  const button = (name, click, icon) => {
    const b = el('button', icon ? 'ico' : '', name)
    b.type = 'button'
    b.onclick = click
    b.setAttribute('aria-label',name)
    if (icon) {
      b.dataset.icon = icon
      b.title = name
    }
    return b
  }
  function field(name, type = 'text') {
    const input = el('input')
    input.type = type
    input.placeholder = name
    input.setAttribute('aria-label', name)
    return input
  }
  const row = (...items) => {
    const bar = el('div','panel-row')
    bar.append(...items)
    return bar
  }
  const hint = text => el('p','panel-hint',text)
  const encode = encodeURIComponent
  const grip = el('div','panel-grip'), tabs = el('div','panel-row panel-tabs')
  const zoom = button(trr('放大'), () => maximize(!large), 'enlarge')
  const close = button(trr('关闭面板'), hide, 'close')
  const home = button(trr('概览'),() => show(null),'archive')
  home.setAttribute('role','tab')
  home.id = 'panel-home'
  const strip = el('div','panel-row panel-strip')
  strip.onwheel = e => { strip.scrollLeft += e.deltaY }
  tabs.append(home,strip)
  tabs.setAttribute('role','tablist')

  tabs.setAttribute('aria-label',trr('面板内容'))
  const add = button(trr('添加'),() => {
    const s = current
    popup(add,[button(trr('浏览器'),() => blankPage(s),'globe'),
      button(trr('查找文件'),() => s.drawer(true),'search'),button(trr('终端'),() => openTerminal(s,true),'terminal'),
      button(trr('侧边会话'),() => openSide(s),'chat')])
    for (const b of menu.children) { b.className = ''; b.title = '' }
  },'plus')
  add.setAttribute('aria-haspopup','menu')
  const detach = button(trr('拆为独立窗口'),transfer,'outside')
  const capability = () => { detach.hidden = panelOnly || !detachable }
  capability()
  window.addEventListener('panelcapability',capability)
  if (panelOnly) {
    zoom.hidden = true
    close.title = trr('收回主窗口')
    close.setAttribute('aria-label',close.title)
    close.onclick = transfer
  }
  const header = row(tabs,add,zoom,detach,close)
  root.append(grip,header)
  let current, opened = false, large = false, docked = false, width = Number(readLocal('panel-width')) || 45
  let epoch = 0, narrow = false, picking, blank = 0
  const menu = el('div','panel-menu')
  menu.popover = 'auto'
  menu.setAttribute('role','menu')
  document.body.append(menu)
  menu.addEventListener('click',e => {
    if ((add === menu.back || menu.back?.closest('.panel-bar')) && e.target.closest('button') && !e.target.closest('.panel-seg') &&
        !e.target.closest('[data-icon=close]') && menu.matches(':popover-open')) menu.hidePopover()
  })
  menu.onkeydown = e => {
    if (e.key === 'Escape') {
      e.preventDefault()
      menu.hidePopover()
      menu.back?.focus()
    } else if (['ArrowUp','ArrowDown'].includes(e.key)) {
      e.preventDefault()
      const actions = [...menu.querySelectorAll('button')]
      actions.at((actions.indexOf(e.target)+(e.key === 'ArrowDown' ? 1 : -1)) % actions.length)?.focus()
    }
  }
  let selection
  const ask = button(trr('问 AI'), () => insert(selection))
  ask.className = 'panel-ask'
  ask.hidden = true
  root.append(ask)

  let channel, remote = false, pending, timer, staging = false, active = !panelOnly, latest
  const folder = () => panelOnly ? current?.cwd : mainFolder()
  const send = (type,more = {}) => channel?.postMessage({type,...more})
  function route(action,args = {}) {
    if (!remote || staging) return false
    send('open',{id:current?.id,action,...args})
    desktopAsk('panel-focus')
    return true
  }
  function reset() {
    clearTimeout(timer)
    pending = null
    root.inert = !opened
    toggle.disabled = false
  }
  function terminals(fn) {
    for (const s of sessions.values()) for (const v of s.views.values()) if (v.shell) fn(v.shell)
  }
  function discard() {
    hide()
    for (const s of sessions.values()) {
      for (const v of s.views.values()) {
        v.cleanup?.()
        v.shell?.dispose(true)
      }
      for (const t of s.opened.values()) t.page?.close()
      s.box.remove()
    }
    sessions.clear()
    strip.replaceChildren()
    current = null
  }
  function cancel() {
    if (!pending) return
    send('cancel',{token:pending})
    if (staging) {
      discard()
      if (!panelOnly) session(latest.id)
    } else {
      terminals(t => t.pause(false))
    }
    staging = false
    reset()
    if (!panelOnly && !remote) desktopAsk('panel-close')
  }
  function begin(token) {
    pending = token
    root.inert = toggle.disabled = true
    timer = setTimeout(cancel,15000)
  }
  function transfer() {
    if (!detachable || !active || pending || !panelOnly && !current) return
    for (const s of sessions.values()) {
      if ([...s.docs.values()].some(d => d.dirty)) return alert(trr('请先保存修改。'))
      for (const v of s.views.values()) {
        if (v.kind === 'terminal' && (!v.shell || v.shell.running && !v.shell.handle)) return alert(trr('终端正在连接，请稍后重试。'))
      }
    }
    begin(crypto.randomUUID())
    if (panelOnly) tryOffer()
    else desktopAsk('panel-open')
  }
  function tryOffer() {
    try { offer() } catch { cancel() }
  }
  function offer() {
    const list = []
    for (const s of sessions.values()) {
      const tabs = []
      for (const [key,v] of s.views) {
        const t = s.opened.get(key)
        const item = {kind:v.kind,key,scroll:v.box.querySelector('.panel-area,pre')?.scrollTop}
        if (t) item.p = t.page?.url ? {...t.p,url:t.page.url} : t.p
        if (v.kind === 'file') {
          item.path = key.slice(4)
          item.raw = s.docs.get(item.path)?.raw
        }
        if (v.kind === 'diff') Object.assign(item,v.diff)
        if (v.kind === 'side') item.side = v.side
        if (v.shell) {
          v.shell.pause(true)
          const h = v.shell.handle
          item.handle = h && {id:h.id,key:h.key,resize:h.resize}
        }
        tabs.push(item)
      }
      list.push({id:s.id,tab:s.tab,tabs,recent:s.recent,urls:[...s.urls],cwd:s.cwd,scroll:s.overview.scrollTop})
    }
    send('offer',{token:pending,thread:current?.id ?? null,sessions:list})
  }
  async function receive(m) {
    discard()
    staging = true
    begin(m.token)
    const waits = []
    try {
      for (const data of m.sessions) {
        const s = create(data.id)
        sessions.set(s.id,s)
        s.cwd = data.cwd
        s.urls = new Set(data.urls)
        s.recent = data.recent.filter(k => data.tabs.some(t => t.key === k))
        s.box.hidden = true
        for (const t of data.tabs) {
          if (t.kind === 'file') {
            openFile(s,t.path)
            s.docs.get(t.path).raw = t.raw
          }
          if (t.kind === 'diff') showDiff(s,t.run,t.path)
          if (t.kind === 'product') addProduct(s,t.p,t.key)
          if (t.kind === 'side') openSide(s,t.side,t.key)
          if (t.kind === 'terminal') {
            openTerminal(s,true,t)
            waits.push(s.views.get(t.key).load())
          }
          s.views.get(t.key).scroll = t.scroll
        }
        s.tab = data.tab
        s.scroll = data.scroll
      }
      if ((await Promise.all(waits)).some(ok => !ok)) throw Error()
      for (const s of sessions.values()) for (const v of s.views.values()) {
        if (v.kind === 'terminal' && !v.shell) throw Error()
      }
      if (pending === m.token) {
        clearTimeout(timer)
        // 接收端完成准备后由发起端决定提交或取消，避免两个超时同时释放视图。
        send('accepted',{token:m.token})
      }
    } catch { if (pending === m.token) cancel() }
  }
  function follow(c) {
    if (!c || c.id !== null && !threadId(c.id)) return
    latest = c
    document.title = c.name || trr('会话面板')
    if ((current?.id ?? null) !== c.id) session(c.id)
    if (!current) return
    current.cwd = c.cwd
    current.wasRunning = c.busy
    if (!opened) show()
  }
  on('dock',transfer)
  on('cancelpanel',cancel)
  on('panellost',() => { // 小窗意外没了：标签找不回来，至少让这边能重新用
    if (pending) cancel()
    if (!remote) return
    remote = false
    active = true
    channel?.close()
    reset()
    if (latest) session(latest.id)
  })
  on('pair',e => {
    if (!detachable || !/^[a-f0-9]{32}$/.test(e.channel)) return
    channel?.close()
    channel = new BroadcastChannel('panel-'+e.channel)
    channel.onmessage = event => {
      if (event.origin !== location.origin) return
      const m = event.data
      if (!m || typeof m.type !== 'string') return
      if (m.type === 'ready' && !panelOnly && pending && active) return tryOffer()
      if (m.type === 'offer' && !active && !pending) {
        if (validTransfer(event,location.origin,m.token)) return receive(m)
        if (typeof m.token === 'string') send('cancel',{token:m.token})
        return
      }
      if (m.type === 'cancel' && pending && m.token === pending) return cancel()
      if (active && acceptedTransfer(event,location.origin,pending)) {
        const id = current?.id ?? null
        send('commit',{token:pending,context:latest})
        discard()
        active = false
        reset()
        if (!panelOnly) {
          remote = true
          session(id)
          desktopAsk('panel-active')
        }
        return
      }
      if (m.type === 'commit' && staging && pending && m.token === pending) {
        staging = remote = false
        active = true
        reset()
        terminals(t => t.accept())
        if (panelOnly) follow(m.context)
        else {
          session(latest.id)
          show()
        }
        if (!panelOnly) { desktopAsk('panel-close'); channel.close() }
        return
      }
      if ((!active && !remote) || m.id !== undefined && m.id !== current?.id) return
      if (panelOnly && m.type === 'session') return follow(m.context)
      if (panelOnly && m.type === 'urls' && current && Array.isArray(m.urls)) {
        for (const url of m.urls) if (typeof url === 'string') current.urls.add(url)
        overviewPage(current)
      }
      if (panelOnly && m.type === 'finished') finished(m.run,m.changed)
      if (!panelOnly && remote && m.type === 'undo' && typeof m.run === 'string') undoRun(m.run,el('button'))
      if (panelOnly && m.type === 'open' && current && !pending) {
        if (m.action === 'file' && typeof m.path === 'string') go(m.path,m.line)
        if (m.action === 'side' && m.side) openSide(current,m.side)
        if (m.action === 'diff' && typeof m.path === 'string') showDiff(current,m.run,m.path)
        if (m.action === 'product' && typeof m.p?.kind === 'string') openProduct(current,m.p)
        if (m.action === 'terminal') openTerminal(current)
      }
      if (panelOnly && m.type === 'assist' && current && !pending) assist(m.m)
      if (!panelOnly && remote && m.type === 'shot' && m.id === current?.id && m.generation === latest.generation && validShot(m.blob)) attachShot(m.blob)
      if (!panelOnly && remote && m.type === 'insert' && typeof m.text === 'string') insert(m.text)
      if (!panelOnly && remote && m.type === 'jump' && Number.isSafeInteger(Number(m.ord))) jump(m.id,Number(m.ord))
    }
    if (panelOnly) send('ready')
  })
  const split = () => document.body.classList.contains('split') // 左右各有一个会话时，右侧栏盖在上面
  function layout() {
    const mobile = innerWidth <= 600
    const available = document.body.clientWidth - main.offsetLeft
    narrow = available < 900 || split()
    const size = large || mobile ? available : narrow ? available * (split() ? .5 : .88) :
      Math.max(340, Math.min(available - 420, available * width / 100))
    document.body.style.setProperty('--panel-width',size+'px')
    document.body.classList.toggle('panel-open', opened)
    document.body.classList.toggle('panel-overlay', narrow || large)
    root.classList.toggle('maximized',large)
    // 放大时停在打字框上面，边看边聊；手机上照旧占满
    docked = large && !mobile && !panelOnly
    document.body.classList.toggle('panel-docked',docked)
    document.body.style.setProperty('--foot-height',(docked ? foot.offsetHeight : 0)+'px')
    peek()
    shade.hidden = panelOnly || !opened || !narrow || large // 放大时左边栏还露着，要能点
    grip.hidden = panelOnly || narrow || large
    root.inert = !opened || !!pending
    placePage()

    toggle.setAttribute('aria-expanded',opened)
  }
  // 对话被盖住了，留一行最新的话；点它就缩小回对话
  const said = button('', () => { maximize(false); $('latest').click() })
  said.id = 'panel-said'
  said.removeAttribute('aria-label')
  said.title = trr('缩小')
  said.hidden = true
  foot.prepend(said)
  let peeking
  function peek() {
    clearTimeout(peeking)
    peeking = null
    const line = docked ? lastSaid($('msgs')) : null
    said.hidden = !line
    if (!line) return
    said.replaceChildren(el('b','',line.mine ? trr('你') : NAME[line.who] || ''),el('span','',line.text))
  }
  new MutationObserver(() => { if (docked) peeking ??= setTimeout(peek,250) })
    .observe($('msgs'),{subtree:true,childList:true,characterData:true})
  function maximize(value) {
    large = value
    zoom.textContent = zoom.title = value ? trr('缩小') : trr('放大')
    zoom.setAttribute('aria-label',zoom.title)
    zoom.dataset.icon = value ? 'restore' : 'enlarge'
    layout()
  }
  function resize(value) {
    width = Math.max(25,Math.min(75,value))
    storeLocal('panel-width',String(width))
    layout()
  }
  grip.onpointerdown = e => grip.setPointerCapture(e.pointerId)
  grip.onpointermove = e => {
    if (grip.hasPointerCapture(e.pointerId)) resize(100*(innerWidth-e.clientX)/(innerWidth-main.offsetLeft))
  }
  grip.ondblclick = () => resize(45)
  window.addEventListener('resize',layout)
  const sizes = new ResizeObserver(layout)
  sizes.observe(foot)
  sizes.observe($('side')) // 左栏收放、拖宽以后，面板跟着占满剩下的地方
  shade.onclick = hide
  toggle.onclick = () => route('focus') || (opened ? hide() : show())
  function hide() {
    hidePage()
    epoch++
    pick(false)
    opened = false
    if (current) { current.drawer(false); rest(current) }
    ask.hidden = true
    if (menu.matches(':popover-open')) menu.hidePopover()
    maximize(false)
    if (current && (root.contains(document.activeElement) || document.activeElement === document.body)) {
      toggle.focus()
    }
  }
  let generation = 0, shot
  function session(id) {
    if (current?.id !== id) generation++
    if (pending && (active || panelOnly) && current?.id !== id) cancel()
    if (!panelOnly) {
      latest = {id,generation,cwd:folder(),name:title(),busy:running()}
      if (remote && !staging) send('session',{context:latest})
    }
    if ((current?.id ?? null) === id) return
    const resume = opened
    if (current) {
      current.resume = opened
      hide()
      current.box.hidden = true
      if (!current.views.size && sessions.size > 12) {
        current.box.remove()
        sessions.delete(current.id)
      }
    }
    current = null
    toggle.hidden = !id
    toggle.classList.remove('has-news','has-draft')
    strip.replaceChildren()
    if (!id) {
      if (panelOnly) {
        root.inert = false
        document.body.classList.add('panel-open')
        add.disabled = true
      }
      return
    }
    add.disabled = false
    if (!sessions.has(id)) sessions.set(id, create(id))
    current = sessions.get(id)
    current.wasRunning = running()
    current.box.hidden = false
    strip.append(...[...current.views.values()].map(v => v.bar))
    badge()
    if (!remote && !staging && !panelOnly && resume && current.resume !== false && !split()) show()
    else layout()
  }
  function create(id) {
    const box = el('div','panel-stack panel-files')
    root.append(box)
    const overview = el('div','panel-overview')
    overview.setAttribute('role','tabpanel')
    overview.setAttribute('aria-labelledby',home.id)
    overview.id = 'panel-overview-'+id
    box.append(overview)
    const s = { id, box, overview, views:new Map(), recent:[], docs:new Map(), runs:[], urls:new Set(),
      pending:new Map(), expanded:new Set(), tab:null, one:true }
    setupFiles(s)
    setupChanges(s)
    setupProducts(s)
    const find = el('form','panel-find'), input = field(trr('搜索文件或输入网址')), glass = el('span','ico')
    glass.dataset.icon = 'search'
    find.append(glass,input)
    find.onsubmit = e => {
      e.preventDefault()
      const {url,search} = homeTarget(input.value)
      if (url) openProduct(s,{kind:'link',key:'url:'+url,url,title:url})
      else if (search) s.drawer(true,search)
      else return
      input.value = ''
    }
    const card = (text,run,icon) => {
      const b = button(text,run), mark = el('span','ico')
      mark.dataset.icon = icon
      b.prepend(mark)
      return b
    }
    const cards = el('div','panel-cards')
    cards.append(card(trr('浏览器'),() => blankPage(s),'globe'),card(trr('文件'),() => s.drawer(true),'folder'),
      card(trr('终端'),() => openTerminal(s),'terminal'),card(trr('侧边会话'),() => openSide(s),'chat'))
    s.sidesBox = el('section')
    const column = el('div','panel-home')
    column.append(find,cards,s.tasksBox,s.changesBox,s.gallery,s.sidesBox,s.links)
    overview.append(column)
    overviewPage(s)
    return s
  }

  // 面板收起来，网页和音视频也停下；再打开时重新载入
  function rest(s) {
    for (const tab of s.opened.values()) {
      if (!tab.ready || tab.area.querySelector('iframe,video,audio,.widget')) {
        tab.ready = false
        tab.area.replaceChildren()
      }
    }
    for (const d of s.docs.values()) if (!d.dirty && d.area?.querySelector('iframe,video,audio')) { d.failed = true; d.area.replaceChildren() }
  }
  window.addEventListener('beforeunload', e => {
    if ([...sessions.values()].some(s => [...s.docs.values()].some(d => d.dirty))) e.preventDefault()
  })
  function badge() {
    toggle.classList.toggle('has-news',!!current.news)
    toggle.classList.toggle('has-draft',[...current.docs.values()].some(d => d.dirty))
  }
  on('shot', m => {
    if (!shot || shot.token !== m.token) return
    const request = shot
    shot = null
    request.button.disabled = false
    if (request.generation !== generation || request.s !== current) return request.done?.(null)
    if (typeof m.png === 'string' && m.png.length <= 13981016 && m.png.startsWith('iVBORw0KGgo')) {
      const bytes = Uint8Array.from(atob(m.png), c => c.charCodeAt(0))
      m.blob = new Blob([bytes],{type:'image/png'})
    }
    if (request.done) return request.done(validShot(m.blob) ? m.blob : null)
    if (!validShot(m.blob)) return alert(trr('截图失败或超过 10 MB。'))
    if (panelOnly) send('shot',{id:current.id,generation:request.remoteGeneration,blob:m.blob})
    else attachShot(m.blob)
  })
  function capture(s,target,b,done) {
    if (shot || current !== s || !target?.getClientRects().length) return done?.(null)
    const token = crypto.randomUUID()
    const r = target.getBoundingClientRect()
    let x = Math.max(0,r.left), y = Math.max(0,r.top)
    let right = Math.min(innerWidth,r.right), bottom = Math.min(innerHeight,r.bottom)
    for (let p = target.parentElement; p; p = p.parentElement) {
      const a = p.getBoundingClientRect()
      if (getComputedStyle(p).overflowX !== 'visible') {
        x = Math.max(x,a.left+p.clientLeft)
        right = Math.min(right,a.left+p.clientLeft+p.clientWidth)
      }
      if (getComputedStyle(p).overflowY !== 'visible') {
        y = Math.max(y,a.top+p.clientTop)
        bottom = Math.min(bottom,a.top+p.clientTop+p.clientHeight)
      }
    }
    b.disabled = true
    shot = {token,s,generation,button:b,done,remoteGeneration:latest?.generation}
    const page = [...browsers.values()].find(p => p.frame === target)
    desktopAsk('shot',{token,id:page?.id || '',x,y,w:right-x,h:bottom-y,dpr:devicePixelRatio})
  }
  function register(s,key,kind,title,box,load) {
    const tab = button(title,() => show(key))
    tab.title = title
    tab.id = 'panel-tab-'+(++tabId)
    tab.setAttribute('role','tab')
    box.id = tab.id+'-page'
    tab.setAttribute('aria-controls',box.id)
    box.setAttribute('role','tabpanel')
    box.setAttribute('aria-labelledby',tab.id)
    const bar = row(tab,button(trr('关闭 {0}',title),() => {
      const doc = kind === 'file' && s.docs.get(title)
      const next = closeTab(s.recent,key,doc?.dirty,doc?.dirty && confirm(trr('放弃对 {0} 的修改？',title)))
      if (next === s.recent) return
      s.opened.get(key)?.page?.close()
      const shell = s.views.get(key)?.shell
      if (shell?.running && !confirm(trr('终端还在运行，关闭会结束进程。继续吗？'))) return
      s.recent = next
      shell?.dispose()
      s.views.get(key)?.cleanup?.()
      s.views.delete(key)
      if (doc) s.docs.delete(title)
      if (kind === 'product') s.opened.delete(key)
      bar.remove()
      box.remove()
      if (s.tab === key) show(next.at(-1) ?? null)
      badge()
      const selectedShell = s.views.get(s.tab)?.shell
      if (selectedShell) selectedShell.focus()
      else tabs.querySelector('[aria-selected=true]')?.focus()
    },'close'))
    let cleanup
    if (kind === 'product' || kind === 'file') {
      const b = button(trr('截图问 AI'), () => capture(s,target(),b))
      const target = () => box.querySelector('.panel-page,iframe,.panel-canvas img')
      const update = () => {
        const tools = box.querySelector('.panel-row')
        if (screenshot && target() && tools) {
          if (b.parentNode !== tools) tools.append(b)
        } else if (b.parentNode) b.remove()
      }
      const observer = new MutationObserver(update)
      observer.observe(box,{childList:true,subtree:true})
      window.addEventListener('panelcapability',update,{once:true})
      cleanup = () => {
        observer.disconnect()
        window.removeEventListener('panelcapability',update)
      }
    }
    s.views.set(key,{kind,tab,bar,box,load,cleanup})
    if (current === s) strip.append(bar)
    s.box.append(box)
    return tab
  }
  let quietly = false // AI 在后台加标签时不切过去
  function show(key = current?.tab) {
    if (quietly) return
    if (staging || remote || pending) return
    if (!current) return
    if (key !== current.tab) hidePage()
    const s = current
    opened = true
    s.news = false
    pick(false)
    ask.hidden = true
    s.drawer(false)
    s.tab = key
    if (key !== null) s.recent = recentTabs(s.recent,key)
    home.setAttribute('aria-controls',s.overview.id)
    home.setAttribute('aria-selected',key === null)
    home.tabIndex = key === null ? 0 : -1
    s.overview.hidden = key !== null
    for (const [k,v] of s.views) {
      v.box.hidden = k !== key
      v.tab.tabIndex = k === key ? 0 : -1
      v.tab.setAttribute('aria-selected',k === key)
      if (k !== key && v.kind !== 'terminal') {
        for (const media of v.box.querySelectorAll('audio,video')) media.pause()
      }
    }
    badge()
    layout()
    const view = s.views.get(key)
    const selected = view?.tab || home
    selected.scrollIntoView({block:'nearest',inline:'nearest'})
    view?.load?.()
    const target = view || s
    if (target.scroll) {
      const scroll = () => {
        const node = view ? view.box.querySelector('.panel-area,pre') : s.overview
        if (node && node.scrollHeight > node.clientHeight) {
          node.scrollTop = target.scroll
          target.scroll = 0
          observer.disconnect()
        }
      }
      const observer = new MutationObserver(scroll)
      observer.observe(view?.box || s.overview,{subtree:true,childList:true})
      scroll()
      setTimeout(() => observer.disconnect(),5000)
    }
    if (key === null) overviewPage(s)
    refresh(s)
  }
  // 侧边会话：带着这个会话的内容另问一句，只读，不打断它。没问之前只是个空的打字框
  function openSide(s,side = {},key = side.id ? 'side:'+side.id : 'side:new'+ ++blank) {
    if (!s || window.self !== window.top || route('side',{side})) return
    if (side.id) {
      for (const [existing,v] of s.views) if (v.side?.id === side.id) return show(existing)
    }
    if (s.views.has(key)) return show(key)
    const box = el('div','panel-column panel-side')
    const tab = register(s,key,'side',side.title || trr('侧边会话'),box)
    const view = s.views.get(key)
    const talk = () => {
      tab.textContent = tab.title = view.side.title || trr('侧边会话')
      const frame = el('iframe'), id = view.side.id
      frame.title = tab.title
      frame.src = '/?only='+encode(id)
      const bar = row(el('span','panel-hint',trr('只读，不打断主会话')))
      const out = button(trr('弹出小窗'),() => {
        if (inApp && !sideWindows) return alert(trr('全部退出 AI 总管并重新打开后，即可弹出小窗。'))
        if (inApp) desktopAsk('side-open',{id})
        else if (!window.open('/?only='+encode(id),'side-'+id,'popup,width=480,height=720')) return
        view.bar.lastChild.click()
      },'outside')
      out.classList.add('side-out')
      bar.append(out)
      box.replaceChildren(bar,frame)
    }
    view.side = side
    if (side.id) talk()
    else {
      const form = el('form','side-ask'), input = el('textarea'), send = button(trr('发送'),() => {},'send'), wrong = el('p','bad')
      input.rows = 3
      input.placeholder = trr('快速提问…')
      input.setAttribute('aria-label',input.placeholder)
      send.type = 'submit'
      wrong.setAttribute('role','alert')
      input.onkeydown = e => {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229 && !matchMedia('(pointer:coarse)').matches) { e.preventDefault(); form.requestSubmit() }
      }
      form.onsubmit = async e => {
        e.preventDefault()
        const text = input.value.trim()
        if (!text || send.disabled) return
        send.disabled = input.readOnly = true
        wrong.textContent = ''
        try {
          const r = await api('/api/threads/'+s.id+'/branch',{side:true,text},'POST')
          view.side = {id:r.threadId,title:[...text.replace(/\s+/g,' ')].slice(0,40).join('')}
          if (s.views.get(key) === view) talk()
        } catch (err) { send.disabled = input.readOnly = false; wrong.textContent = err.message }
      }
      form.append(el('p','panel-hint',trr('可参考当前会话内容，仅作回答，不会修改文件，也不打断主会话。')),input,send,wrong)
      box.append(form)
      view.load = () => { if (!view.side.id) requestAnimationFrame(() => input.focus()) }
    }
    show(key)
  }
  function openTerminal(s,fresh = false,transfer) {
    if (!transfer && route('terminal')) return
    if (!s || window.self !== window.top) return
    const existing = s.recent.findLast(k => s.views.get(k)?.kind === 'terminal')
    if (!fresh && existing) return show(existing)
    let n = 1
    while (s.views.has('terminal:'+n)) n++
    const key = transfer?.key || 'terminal:'+n, box = el('div','panel-column panel-terminal')
    let loading
    register(s,key,'terminal',trr('终端')+(n === 1 ? '' : ' '+n),box,async () => {
      const view = s.views.get(key)
      if (view.shell) return view.shell.focus()
      if (loading) return
      loading = true
      try {
        const {mount} = await import('./terminal.js')
        if (s.views.get(key) === view && box.isConnected) {
          view.shell = await mount(box,s.id,transfer && (transfer.handle || {}))
          if (transfer) {
            const handle = transfer.handle
            transfer = null
            return view.shell && (!handle || await view.shell.ready && !!view.shell.handle)
          }
          if (!view.shell) loading = false
        }
      } catch {
        loading = false
        box.replaceChildren(button(trr('重试'),view.load))
      }
    })
    show(key)
  }
  function keydown(e) {
    if (pending || panelOnly && !current) return false
    if (remote && e.ctrlKey && e.code === 'KeyB') {
      e.preventDefault()
      if (!e.repeat) route('focus')
      return true
    }
    if (e.target.closest?.('.panel-terminal')) {
      if (e.ctrlKey && e.code === 'Backquote') { e.preventDefault(); if (!e.repeat && !panelOnly) hide() }
      return true
    }
    if (opened && e.key === 'Escape' && menu.matches(':popover-open')) return true
    if (e.ctrlKey && e.key === '\\' && current && !panelOnly) {
      e.preventDefault()
      if (!e.repeat) toggle.click()
      return true
    }
    if (!opened) return false
    if (e.altKey && ['ArrowLeft','ArrowRight'].includes(e.key)) {
      e.preventDefault()
      resize(width + (e.key === 'ArrowLeft' ? 3 : -3))
      return true
    }
    if (e.key !== 'Escape') return false
    if (e.target.closest?.('[role=menu],[popover]')) return false
    if (document.querySelector(':popover-open,.q-pop:not([hidden])') || !$('mentions').hidden) return false
    const target = e.target
    if (target.matches('textarea,input,select,[contenteditable=true]')) {
      if (!root.contains(target)) return false
      target.blur()
    } else if (picking) pick(false)
    else if (!ask.hidden) ask.hidden = true
    else if (current.box.classList.contains('browse')) current.drawer(false)
    else if (large) maximize(false)
    else if (current.tab !== null) { show(null); home.focus() }
    else if (!panelOnly) hide()
    e.preventDefault()
    return true
  }
  document.addEventListener('keydown', e => {
    if (e.altKey || (!root.contains(e.target) && !tabs.contains(e.target))) return
    const group = e.target.closest('[role=tablist],[role=tree]')
    if (!group || !['ArrowDown','ArrowUp','ArrowLeft','ArrowRight','Home','End'].includes(e.key)) return
    e.preventDefault()
    const items = [...group.querySelectorAll('[role=tab],[role=treeitem]')].filter(n => n.getClientRects().length)
    const i = items.indexOf(e.target)
    const expanded = e.target.getAttribute('aria-expanded')
    if (expanded != null && (e.key === 'ArrowRight' && expanded === 'false' || e.key === 'ArrowLeft' && expanded === 'true')) {
      e.target.click()
      return
    }
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length-1 : (i+(/Left|Up/.test(e.key) ? -1 : 1)+items.length)%items.length
    items[next]?.focus()
    if (group === tabs && next !== i) items[next]?.click()
  })

  // 同一会话同一地址只保留一个请求，旧一代的响应不能再写回界面。
  function request(s, path, target, done, error, fresh = false) {
    if (!opened || current !== s) return
    const version = epoch
    const pending = s.pending.get(path)
    if (!fresh && pending?.version === version) {
      if (pending.target !== target) return pending.promise.then(() => {
        if (version === epoch && target?.isConnected) return request(s,path,target,done,error)
      })
      return pending.promise
    }
    const loading = hint(trr('正在加载…'))
    const timer = setTimeout(() => {
      if (version === epoch && target && !target.childElementCount) target.append(loading)
    },200)
    const promise = api('/api/threads/'+s.id+'/'+path).then(data => {
      if (version === epoch && s.pending.get(path)?.promise === promise) done(data)
    }).catch(e => {
      if (version !== epoch || s.pending.get(path)?.promise !== promise) return
      if (error) error(e)
      else if (target) {
        target.dataset.failed = '1'
        target.replaceChildren(hint(e.message))
      }
    }).finally(() => {
      clearTimeout(timer)
      loading.remove()
      if (s.pending.get(path)?.promise === promise) s.pending.delete(path)
    })
    s.pending.set(path,{version,promise,target})
    return promise
  }
  function refresh(s,fresh = false) {
    for (const name of ['changes','tasks','products']) {
      const box = name === 'changes' ? s.cards : name === 'products' ? s.gallery : s.tasksBox
      request(s,name,box,data => {
        const signature = JSON.stringify(data)
        if (s[name] === signature && !box.dataset.failed) return
        delete box.dataset.failed
        s[name] = signature
        const y = box.scrollTop
        if (name === 'changes') {
          s.runs = data.changes
          badge()
        } else if (name === 'products') {
          s.items = data.items
          badge()
          for (const p of s.items) {
            const tab = s.opened.get(productKey(p,folder() || ''))
            if (tab && p.path && tab.p.key !== p.key) updateProduct(s,tab,{...p,title:productTitle(p)})
          }
        } else {
          s.tasksList = data.items
        }
        if (!s.painting) s.painting = requestAnimationFrame(() => {
          s.painting = null
          if (opened && current === s) overviewPage(s)
        })
        box.scrollTop = y
      },undefined,fresh && name === 'changes')
    }
  }
  setInterval(() => {
    if (!opened || document.hidden) return
    if (panelOnly ? current.wasRunning : running()) {
      current.wasRunning = true
      refresh(current)
      checkActiveFile()
    } else if (Date.now() - (current.lastCheck || 0) >= 15000) checkActiveFile()
  },2000)
  window.addEventListener('focus',() => { if (opened && current) checkActiveFile() })
  function checkActiveFile() {
    current.lastCheck = Date.now()
    if (current.views.get(current.tab)?.kind === 'file') checkFile(current,current.docs.get(current.active))
  }
  function finished(runId, changed) {
    if (remote) return send('finished',{id:current?.id,run:runId,changed})
    if (!current || current.lastRun === runId) return
    const initial = !current.lastRun
    current.lastRun = runId
    const wasRunning = current.wasRunning
    current.wasRunning = false
    if (opened) {
      refresh(current)
      checkActiveFile()
    }
    if (changed && (!initial || wasRunning)) { current.news = true; badge() }
  }

  function insert(text) {
    if (panelOnly) {
      send('insert',{id:current.id,text})
      desktopAsk('main-focus')
      return
    }
    if (!docked) {
      if (narrow) hide()
      else if (large) maximize(false)
    }
    ask.hidden = true
    quote(text+'\n')
    const input = $('input')
    input.focus()
    input.setSelectionRange(input.value.length,input.value.length)
  }
  function fileButton(path,run,line) {
    const b = button(path, () => {
      if (!current) return
      if (route(run ? 'diff' : 'file',{run,path,line})) return
      if (run) showDiff(current,run,path)
      else go(path,line)
    })
    b.className = 'panel-link'
    b.title = path
    return b
  }
  function link(node) {
    const count = current?.urls.size
    for (const a of node.querySelectorAll?.('a[href]') || []) {
      let url
      try { url = new URL(a.href) } catch { continue }
      if (downloadLink(url,a.hasAttribute('download'))) continue
      if (['localhost','127.0.0.1'].includes(url.hostname)) current?.urls.add(url.href)
      if (/^https?:$/.test(url.protocol) && url.origin !== location.origin) {
        a.onclick = e => {
          if (!current || e.defaultPrevented || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || !canVisit(a.href)) return
          e.preventDefault()
          const ord = a.closest('[data-ord]')?.dataset.ord
          const s = current
          openProduct(s,{kind:'link',key:'url:'+a.href,url:a.href,title:a.textContent || url.host,ord})
        }
        continue
      }
      const ref = locationOf(decodePath(url.pathname),folder())
      if (!ref || !/\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i.test(ref.path)) continue
      if (url.origin !== location.origin && !['localhost','127.0.0.1'].includes(url.hostname)) continue
      const b = button(ref.path, () => current?.showImage(ref.path))
      b.className = 'panel-link'
      b.textContent = a.textContent
      a.replaceWith(b)
    }
    const walker = document.createTreeWalker(node,NodeFilter.SHOW_TEXT)
    const nodes = []
    while (walker.nextNode()) nodes.push(walker.currentNode)
    for (const t of nodes) {
      const parent = t.parentElement
      if (parent?.closest('button,a,textarea')) continue
      const raw = t.data
      const address = raw.match(/https?:\/\/(?:localhost|127\.0\.0\.1):\d+(?:\/[^\s<>"'，。]*)?/gi)
      for (const url of address || []) current?.urls.add(url)
      const title = parent?.closest('code[title]')?.title
      const exact = title && locationOf(decodePath(title),folder())
      if (title && !exact && /^[a-z]:[\\/]/i.test(decodePath(title))) { // 不在这个会话的文件夹里，右边开不了，至少能找到它
        const b = button(raw, e => b.oncontextmenu(e))
        b.className = 'panel-link'
        b.title = trr('{0}（不在这个会话的文件夹里）', decodePath(title))
        fileMenu(b,decodePath(title).replace(/(:\d+){1,2}$|#L\d+.*$/i,''))
        t.replaceWith(b)
        continue
      }
      const refs = exact ? [{...exact,index:0,label:raw}] : references(raw,folder())
      if (!refs.length) continue
      const fragment = document.createDocumentFragment()
      let pos = 0
      for (const ref of refs) {
        const b = fileButton(ref.path,null,ref.line)
        if (!ref.line && /\.(png|jpe?g|gif|webp|bmp|avif|svg|ico)$/i.test(ref.path)) {
          b.onclick = () => current?.showImage(ref.path)
        }
        b.textContent = ref.label
        if (/\.html?$/i.test(ref.path)) {
          b.classList.add('panel-page')
          b.dataset.icon = 'play'
        }
        fileMenu(b,ref.path,true)
        fragment.append(raw.slice(pos,ref.index),b)
        pos = ref.index+ref.label.length
      }
      fragment.append(raw.slice(pos))
      t.replaceWith(fragment)
    }
    if (remote && current && current.urls.size !== count) send('urls',{id:current.id,urls:[...current.urls]})
    if (current && current.urls.size !== count && opened && current.tab === null) overviewPage(current)
  }
  function decodePath(text) {
    try { return decodeURIComponent(text) } catch { return text }
  }
  function go(path,line) {
    if (!current) return
    if (!route('file',{path,line})) openFile(current,path,line)
  }

  function setupFiles(s) {
    const search = field(trr('搜索文件名'),'search'), left = el('div','panel-tree')
    const tree = s.tree = el('div'), results = el('div')
    tree.setAttribute('role','tree')
    tree.setAttribute('aria-label',trr('会话文件'))

    const drawer = s.drawer = (shown,text) => {
      if (shown) hidePage()
      s.box.classList.toggle('browse',shown)
      placePage()
      if (shown) {
        if (!tree.childElementCount || tree.dataset.failed) list(s,'',tree)
        search.focus({preventScroll:true})
        if (text) { search.value = text; search.oninput() }
      }
    }
    const cover = el('div','panel-cover')
    cover.onclick = () => drawer(false)

    left.append(search,tree,results)
    s.box.append(left,cover)
    let timer
    search.oninput = () => {
      clearTimeout(timer)
      const query = search.value.trim()
      results.hidden = !query
      tree.hidden = !!query
      if (query) timer = setTimeout(() => request(s,'find?q='+encode(query),results,data => {
        if (query !== search.value.trim()) return
        results.replaceChildren(...data.results.filter(f => !f.dir).map(f => entry(s,f.path,f.path)))
        if (!data.results.length) results.append(hint(trr('未找到结果。')))
        if (data.truncated) results.append(hint(trr('仅显示部分结果。')))
      }),220)
    }
  }
  function entry(s,path,label) {
    const b = button(label, () => openFile(s,path))
    b.title = path
    b.className = 'panel-entry'
    return fileMenu(b,path)
  }
  // 对话里的文件链接和文件树共用；open 表示右边能打开
  function revealFile(path) {
    const whole = (mac?/^\//:/^([a-z]:|[\\/]{2})/i).test(path)?path:[folder(),path].filter(Boolean).join(mac?'/':'\\')
    if (inApp) {
      if (menu.matches(':popover-open')) menu.hidePopover()
      desktopAsk('reveal',{path:whole})
      return
    }
    menu.replaceChildren(hint(trr('在资源管理器地址栏粘贴这个路径：')))
    const address = field(trr('文件路径'))
    address.value = whole.replaceAll('/','\\')
    menu.append(address)
    if (!menu.matches(':popover-open')) menu.showPopover()
    address.select()
  }
  function fileMenu(b,path,open) {
    b.oncontextmenu = e => {
      e.preventDefault()
      const actions = []
      if (open) {
        const text = button(trr('复制文件内容'), async () => {
          try {
            const {text:value,truncated} = await api('/api/threads/'+current.id+'/file?path='+encode(path))
            if (value == null || truncated) throw new Error()
            await navigator.clipboard.writeText(value)
            menu.hidePopover()
          } catch { text.textContent = trr('无法整份复制此文件') }
        })
        actions.push(button(trr('打开'), () => { menu.hidePopover(); b.click() }),text)
      }
      const copy = button(trr('复制路径'), async () => {
        try { await navigator.clipboard.writeText(path); menu.hidePopover() }
        catch { copy.textContent = trr('请手动复制：{0}', path) }
      })
      const reveal = button(trr('在资源管理器里显示'), () => revealFile(path))
      actions.splice(open ? 1 : 0,0,copy)
      if (inApp || /Windows/.test(navigator.userAgent)) actions.push(reveal) // 别的系统用「复制路径」就够
      for (const action of actions) action.setAttribute('role','menuitem')
      menu.replaceChildren(...actions)
      menu.back = b
      menu.showPopover()
      menu.style.left = Math.max(0,Math.min(innerWidth-menu.offsetWidth,e.clientX || b.getBoundingClientRect().left))+'px'
      menu.style.top = Math.max(0,Math.min(innerHeight-menu.offsetHeight,e.clientY || b.getBoundingClientRect().bottom))+'px'
      actions[0].focus()
    }
    return b
  }
  function list(s,dir,group) {
    request(s,'files?dir='+encode(dir),group,data => {
      delete group.dataset.failed

      group.replaceChildren()
      for (const f of data.files) {
        const path = dir ? dir+'/'+f.name : f.name
        const b = entry(s,path,f.name)
        b.setAttribute('role','treeitem')
        b.classList.toggle('dim',!!f.quiet)
        if (f.changed.length) {
          b.classList.add('p-'+f.changed[0])
          b.title += ' · '+f.changed.map(p => NAME[p]).join(sep.list)
        }
        group.append(b)
        if (!f.dir) continue
        const sub = el('div','panel-branch')
        sub.hidden = true
        sub.setAttribute('role','group')
        b.setAttribute('aria-expanded','false')
        b.dataset.icon = 'chevron'
        b.oncontextmenu = null
        b.onclick = () => {
          sub.hidden = !sub.hidden
          b.setAttribute('aria-expanded',!sub.hidden)
          if (!sub.hidden && (!sub.childElementCount || sub.dataset.failed)) list(s,path,sub)
        }
        group.append(sub)
      }
      if (!data.files.length) group.append(hint(trr('文件夹是空的。')))
      if (data.truncated) group.append(hint(trr('仅显示前 2000 项。')))
    })
  }
  function titles(s) {
    for (const [path,d] of s.docs) d.tab.textContent = (d.dirty ? '● ' : '')+path.split('/').at(-1)
    if (current === s) badge()
  }
  function openFile(s,path,line) {
    let doc = s.docs.get(path)
    if (!doc) {
      const box = el('div','panel-column')
      const tab = register(s,'doc:'+path,'file',path,box,() => {
        s.active = path
        doc.scroll?.()
        checkFile(s,doc)
      })
      doc = { path,tab,box }
      s.docs.set(path,doc)
    }
    show('doc:'+path)
    if (line) {
      doc.jump = line
      if (doc.data && !doc.scroll && !doc.dirty && doc.data.text != null) {
        doc.raw = true
        drawFile(s,doc)
      }
    }
    titles(s)
    doc.scroll?.()
  }
  function checkFile(s,d) {
    if (!d || d.saving) return
    const hash = d.data?.hash
    request(s,'file?path='+encode(d.path),d.box,data => {
      if (s.docs.get(d.path) !== d || d.saving || d.data?.hash !== hash) return
      if (d.data?.hash === data.hash && !d.failed) {
        if (d.asked) { d.asked = null; d.note.textContent = ''; d.box.querySelector('.panel-latest')?.remove() }
        return
      }
      d.failed = false
      if (d.dirty || d.editor) {
        d.latest = data
        conflict(s,d)
      } else {
        const top = d.area?.querySelector('.panel-code')?.scrollTop || d.area?.scrollTop || 0
        d.data = data
        drawFile(s,d)
        if (top && !d.jump) {
          const view = d.area.querySelector('.panel-code') || d.area
          view.scrollTop = top
          view.paint?.()
        }
      }
    }, e => {
      if (s.docs.get(d.path) !== d || d.saving || d.data?.hash !== hash) return
      d.failed = true
      d.asked = null
      if (d.note) d.note.textContent = e.message
      else d.box.replaceChildren(hint(e.message))
    })
  }
  function conflict(s,d) {
    // 看的是哪一版，「采用」和「盖掉」就只对那一版；又变了要重新看
    const latest = d.latest
    if (d.asked === latest.hash) return
    d.asked = latest.hash
    d.box.querySelector('.panel-latest')?.remove()
    d.note.replaceChildren(trr('文件已变更。'), button(trr('查看新版'), () => {
      const view = el('div','panel-latest')
      view.append(row(button(trr('返回编辑'), () => view.remove()),button(trr('采用新版'), () => {
        if (d.saving) return
        d.dirty = false
        d.data = latest
        d.asked = null
        drawFile(s,d)
        titles(s)
      })))
      if (latest.text != null) view.append(codeView(latest.text,d.path))
      else view.append(hint(trr('新版不是文本文件。')))
      d.box.append(view)
      view.querySelector('.panel-code')?.paint()
    }),button(trr('覆盖磁盘版本'), () => save(s,d,latest.hash)))
  }
  async function save(s,d,hash = d.data.hash) {
    if (d.saving || !d.dirty && hash === d.data.hash || !d.editor || !opened || s !== current) return
    if (s.docs.get(d.path) !== d) return
    const text = d.editor.value
    d.saving = true
    d.save.disabled = true
    try {
      const result = await api('/api/threads/'+s.id+'/file',{path:d.path,hash,text},'POST')
      // 中途关了面板、切了会话也要记下来，不然回来会把自己存的当成别人改的
      Object.assign(d.data,result,{text})
      d.asked = null
      d.box.querySelector('.panel-latest')?.remove()
      d.dirty = d.editor.value !== text
      d.save.hidden = !d.dirty
      d.note.textContent = d.dirty ? '' : trr('已保存')
      titles(s)
    } catch (e) {
      d.note.textContent = e.message
      d.asked = null
      d.saving = false
      d.editor.oninput()
      if (e.status === 409) checkFile(s,d)
    } finally {
      d.saving = false
      d.save.disabled = false
    }
  }
  function drawFile(s,d) {
    const f = d.data, tools = el('div','panel-row'), area = d.area = el('div','panel-area')
    d.note = el('div','panel-note')
    d.note.setAttribute('role','status')
    d.box.replaceChildren(tools,d.note,area)
    d.editor = null
    d.scroll = null
    const coded = f.text != null && (d.raw || d.jump || !(f.kind === 'html' && f.url))
    if (f.truncated) d.note.textContent = trr('仅显示开头部分，不可编辑。')
    else if (f.mixed && coded) d.note.textContent = trr('此文件包含多种换行格式，编辑可能错乱，仅限查看。')
    if (f.text != null) {
      const rendered = ['markdown','html','csv','image'].includes(f.kind) && (f.url || ['markdown','csv'].includes(f.kind))
      if (rendered && d.jump) d.raw = true
      const flip = () => {
        d.raw = !d.raw
        drawFile(s,d)
      }
      const shown = !d.raw && rendered
      const swap = button(shown ? trr('查看原文') : trr('预览'),flip)
      if (shown && f.kind === 'html') { browser(s,area,f,[swap]); return } // 网页上面只留一行，其余进「更多」
      if (rendered) tools.append(swap)
      if (shown) { preview(s,area,f); return }
      const showCode = () => {
        const code = codeView(f.text,d.path)
        d.scroll = () => {
          if (d.jump) {
            code.scrollTop = Math.max(0,(d.jump-6)*23)
            code.mark = d.jump
            d.jump = 0
            code.querySelector('.here')?.classList.remove('here')
            code.querySelector('[data-line="'+code.mark+'"]')?.classList.add('here')
          }
          code.paint()
        }
        area.replaceChildren(code)
        d.scroll()
      }
      showCode()
      if (!f.readOnly && !f.truncated && !f.mixed) tools.append(button(trr('编辑'), e => {
        swap.hidden = true
        const editor = d.editor = el('textarea','panel-editor')
        editor.value = f.text
        editor.wrap = 'off'
        editor.spellcheck = false
        editor.dataset.path = d.path
        editor.setAttribute('aria-label',d.path)
        const top = area.firstChild.scrollTop
        area.replaceChildren(editor)
        editor.scrollTop = top
        editor.focus()
        d.scroll = () => {
          if (d.jump) { editor.scrollTop = (d.jump-1)*23; d.jump = 0 }
        }
        const saveBtn = d.save = button(trr('保存'), () => save(s,d))
        saveBtn.hidden = true
        tools.replaceChildren(saveBtn,button(trr('查看代码'), () => {
          if (d.dirty) {
            const code = codeView(editor.value,d.path)
            area.append(code)
            editor.hidden = true
            const back = button(trr('继续编辑'), () => {
              code.remove()
              editor.hidden = false
              back.replaceWith(editBack)
              editor.focus()
            })
            const editBack = tools.lastChild
            editBack.replaceWith(back)
          } else drawFile(s,d)
        }))
        editor.oninput = () => {
          d.dirty = d.saving || editor.value !== d.data.text.replace(/\r\n?/g,'\n')
          saveBtn.hidden = !d.dirty
          titles(s)
        }
        editor.onkeydown = event => {
          if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
            event.preventDefault()
            save(s,d)
          }
        }
      }))
    } else preview(s,area,f)
  }

  // 固定行高，视窗两边各留几行。滚动时保留重叠的节点和选区。
  function codeView(text,path) {
    const view = el('div','panel-code'), sheet = el('div','panel-sheet')
    const lines = text.split(/\r\n?|\n/)
    sheet.style.height = lines.length*23+'px'
    view.tabIndex = 0
    view.dataset.path = path
    view.append(sheet)
    const visible = new Map()
    view.paint = () => {
      const first = Math.max(0,Math.floor(view.scrollTop/23)-12)
      const last = Math.min(lines.length,first+Math.ceil(view.clientHeight/23)+26)
      for (const [i,node] of visible) if (i<first || i>=last) { node.remove(); visible.delete(i) }
      for (let i=first;i<last;i++) {
        if (visible.has(i)) continue
        const line = el('div','panel-line')
        line.dataset.line = i+1
        if (view.mark === i+1) line.classList.add('here')
        line.style.top = i*23+'px'
        for (const [kind,value] of tokens(lines[i],path)) {
          if (kind) line.append(el('span','tok-'+kind,value))
          else line.append(value)
        }
        sheet.insertBefore(line,visible.get(i+1) || null)
        visible.set(i,line)
      }
    }
    view.onscroll = view.paint
    view.paint()
    return view
  }
  new ResizeObserver(() => root.querySelectorAll('.panel-code').forEach(v => v.paint())).observe(root)
  root.onmouseup = event => {
    if (event.target === ask) return
    if (document.activeElement === ask) return
    const editor = document.activeElement
    if (editor.matches('.panel-editor') && editor.selectionEnd > editor.selectionStart) {
      const line = editor.value.slice(0,editor.selectionStart).split('\n').length
      selection = editor.dataset.path+':'+line+'\n'+editor.value.slice(editor.selectionStart,editor.selectionEnd).split('\n').map(t => '> '+t).join('\n')
      ask.hidden = false
      ask.style.left = Math.min(innerWidth-85,editor.getBoundingClientRect().right-84)+'px'
      ask.style.top = Math.max(0,editor.getBoundingClientRect().top-36)+'px'
      return
    }
    ask.hidden = true
    const sel = getSelection()
    if (!sel?.rangeCount) return
    const from = sel.getRangeAt(0).startContainer, node = from.nodeType === 1 ? from : from.parentElement // 三击选整行时起点是那一行本身
    const source = node?.closest('[data-path]')
    ask.hidden = true
    if (!source || !root.contains(source) || sel.isCollapsed) return
    const line = node.closest('[data-line]')?.dataset.line || 1
    selection = source.dataset.path+':'+line+'\n'+sel.toString().split('\n').map(l => '> '+l).join('\n')
    const rect = sel.getRangeAt(0).getBoundingClientRect()
    ask.hidden = false
    ask.style.left = Math.max(root.offsetLeft, Math.min(innerWidth-85,rect.right))+'px'
    ask.style.top = Math.max(0,rect.top-36)+'px'
  }

  function localList(key) {
    try {
      const list = JSON.parse(readLocal(key))
      if (Array.isArray(list)) return list
    } catch {}
    return []
  }
  function setupChanges(s) {
    s.kept = localList('kept:'+s.id).filter(k => typeof k === 'string').slice(-300)
    s.notes = localList('remarks:'+s.id).filter(n => n && typeof n.text === 'string' && n.text.length <= 2000).slice(-50)
    s.notesBar = el('div','panel-notes')
    const latest = button(trr('这一轮'), () => filter(true)), all = button(trr('整个会话'), () => filter(false))
    const cards = s.cards = el('div'), rounds = row(latest,all)
    const turn = button(trr('按轮次查看'),() => { s.rounds = !s.rounds; paintChanges(s) })
    s.changesBox = el('section')
    s.changed = el('small')
    s.changesBox.append(s.notesBar,head(trr('已修改的文件'),s.changed,turn),rounds,cards)
    s.showRounds = () => { rounds.hidden = !s.rounds; turn.setAttribute('aria-pressed',!!s.rounds) }
    function filter(one) {
      s.one = one
      latest.setAttribute('aria-pressed',one)
      all.setAttribute('aria-pressed',!one)

      paintChanges(s)
    }
    filter(true)
  }
  function head(text,...rest) {
    const h = el('div','panel-head')
    h.append(el('b','',text),...rest)
    return h
  }
  function noteBar(s,bar) {
    if (!bar) return
    bar.replaceChildren()
    if (!s.notes.length) return
    bar.append(el('span','',trr('{0} 条意见',s.notes.length)),button(trr('填入输入框'),() => {
      insert(remarkText(s.notes))
      saveNotes(s,[])
    }),button(trr('全部清空'),() => saveNotes(s,[])))
  }
  function saveNotes(s,notes) {
    s.notes = notes.slice(-50)
    storeLocal('remarks:'+s.id,JSON.stringify(s.notes))
    paintChanges(s)
    for (const v of s.views.values()) {
      if (!v.diff) continue
      noteBar(s,v.box.querySelector('.panel-notes'))
      for (const n of v.box.querySelectorAll('.panel-remark')) {
        if (!n.querySelector('textarea')) n.paint()
      }
    }
  }
  function reviewFiles(s) {
    if (!s.rounds) return changedFiles(s.runs)
    const runs = s.one ? s.runs.slice(0,1) : s.runs
    return runs.flatMap(r => r.files.map(f => ({...f,run:r.runId,reverted:r.undone || f.reverted})))
  }
  function paintChanges(s) {
    const merged = changedFiles(s.runs)
    const files = s.rounds ? reviewFiles(s) : merged
    const kept = f => s.kept.includes(keptKey(f.run,f.path))
    const seen = files.filter(f => f.reverted || kept(f)).length
    function mark(item,f) {
      if (f.reverted) item.append(el('span','',trr('已撤回')))
      else if (kept(f)) item.prepend(el('span','','✓'))
      if (f.reverted || kept(f)) item.classList.add('panel-seen')
      return item
    }
    noteBar(s,s.notesBar)
    s.showRounds()
    s.changed.textContent = seen ? trr('已查看 {0}/{1}',seen,files.length) : files.length || ''
    s.changesBox.hidden = !s.notes.length && !s.runs.some(r => r.files.length)
    if (!s.rounds) {
      const shown = s.expanded.has('files') ? merged : merged.slice(0,4)
      s.cards.replaceChildren(...shown.map(f => mark(row(fileButton(f.path,f.run),
        el('span','panel-plus','+'+f.add),el('span','panel-minus','−'+f.del)),f)))
      return more(s,'files',s.cards,merged.length)
    }
    const runs = s.one ? s.runs.slice(0,1) : s.runs
    const cards = runs.filter(r => r.files.length)
    let left = s.expanded.has('changes') ? Infinity : 4
    const nodes = cards.map(r => {
      if (!left) return null
      const files = r.files.slice(0,left)
      left -= files.length
      const card = el('article','panel-card')
      const who = el('b','p-'+r.provider,NAME[r.provider] || r.provider)
      const header = row(who,el('small','',new Date(r.at).toLocaleString(lang === 'zh-CN' ? undefined : lang)))
      if (r.canUndo) header.append(button(trr('撤回这一轮'),async e => {
        if (panelOnly) return send('undo',{id:s.id,run:r.runId})
        await undoRun(r.runId,e.currentTarget)
        for (const v of s.views.values()) {
          if (v.diff?.run === r.runId) v.box.replaceChildren()
        }
        refresh(s,true)
      }))
      if (r.undone) header.append(trr('已撤回'))
      card.append(header,el('p','',r.summary || trr('这轮没有说明。')))
      if (r.source === 'tools') card.append(el('small','',trr('从操作记录还原，可能不全')))
      for (const f of files) {
        const b = fileButton(f.path,r.runId)
        const item = row(el('small','',({new:trr('新'),gone:trr('删除'),edit:trr('编辑')})[f.status]),b,
          el('span','panel-plus','+'+f.add),el('span','panel-minus','−'+f.del))
        card.append(mark(item,{...f,run:r.runId}))
      }

      return card
    }).filter(Boolean)
    s.cards.replaceChildren(...nodes)
    more(s,'changes',s.cards,runs.flatMap(r => r.files).length)
  }
  function showDiff(s,run,path) {

    const key = 'diff?run='+encode(run)+'&path='+encode(path)
    let box = s.views.get(key)?.box
    if (!box) {
      box = el('div','panel-column')
      register(s,key,'diff',trr('改动')+' · '+path,box,() => {
        if (!box.querySelector('.panel-area')?.childElementCount || box.querySelector('[data-failed]')) readDiff(s,key,path,box)
        else s.views.get(key).sync?.()
      })
    }
    s.views.get(key).diff = {run,path}
    show(key)
  }
  function readDiff(s,key,path,box,fresh = false) {
    const view = s.views.get(key), {run} = view.diff
    const area = el('div','panel-area')
    area.dataset.path = path
    const notes = el('div','panel-notes'), error = el('div','bad')
    const keep = button(trr('保留'),() => {
      const id = keptKey(run,path)
      s.kept = toggleKept(s.kept,id)
      storeLocal('kept:'+s.id,JSON.stringify(s.kept))
      paintChanges(s)
      view.sync()
      if (!s.kept.includes(id)) return
      const f = nextFile(reviewFiles(s),s.kept,run,path)
      if (f) showDiff(s,f.run,f.path)
      else show(null)
      view.bar.lastElementChild.click() // 看完就关掉这个标签，不然一路收下去会堆一排
    })
    const bar = row(button(trr('返回列表'),() => show(null),'back'),button(path,() => go(path)),keep)
    bar.classList.add('panel-review')
    view.sync = () => {
      keep.setAttribute('aria-pressed',s.kept.includes(keptKey(run,path)))
      noteBar(s,notes)
      for (const n of area.querySelectorAll('.panel-remark')) {
        if (!n.querySelector('textarea')) n.paint()
      }
    }
    view.sync()
    box.replaceChildren(bar,notes,error,area)
    const version = epoch
    const active = () => current === s && epoch === version && s.views.get(key) === view && area.parentNode === box
    async function revert(part,back) {
      const controls = box.querySelectorAll('.panel-revert')
      for (const b of controls) b.disabled = true
      error.textContent = ''
      const post = body => api('/api/runs/'+encode(run)+'/revert',body,'POST')
      try {
        try {
          await post({path,...part && {part},...back && {back:true}})
        } catch (e) {
          if (part || back || e.status !== 409 || e.error !== 'changed_since') throw e
          if (!active() || !opened || s.tab !== key) throw e
          if (!confirm(e.message+'\n\n'+path)) return
          await post({path,force:true})
        }
        for (const v of s.views.values()) {
          if (v.diff?.path === path) v.box.replaceChildren()
        }
        if (current !== s || !opened) return
        refresh(s,true)
        if (s.views.get(key) === view) readDiff(s,key,path,box,true)
      } catch (e) {
        if (area.parentNode === box) error.textContent = e.message
      } finally {
        for (const b of controls) b.disabled = false
      }
    }
    function action(label,part,back) {
      const b = button(label,() => revert(part,back))
      b.className = 'panel-revert'
      return b
    }
    const line = (sign,num,parts) => diffLine(s,run,path,sign,num,parts)
    request(s,key,area,d => {
      if (!active()) return
      if (d.canRevert) bar.append(action(d.reverted ? trr('恢复#restore') : trr('撤回此文件'),null,d.reverted))
      if (d.reverted) area.classList.add('panel-seen')
      if (d.before || d.after) {
        const pair = el('div','panel-pair'), range = field(trr('左右对比'),'range')
        for (const [label,url] of [[trr('改前'),d.before],[trr('改后'),d.after]]) {
          const part = el('div','',label)
          if (url) part.append(image(url,label))
          else part.append(hint(trr('没有图片')))
          pair.append(part)
        }
        range.oninput = () => pair.style.gridTemplateColumns = range.value+'fr '+(100-range.value)+'fr'
        area.append(pair,range)
      } else if (d.binary) area.append(hint(trr('此文件不支持按行对比。')))
      else {
        for (const h of d.hunks) {
          const block = el('div','panel-hunk')
          block.append(el('small','',trr('第 {0} 行 → 第 {1} 行', h.oldStart, h.newStart)))
          let old = h.oldStart, next = h.newStart
          for (let i=0;i<h.lines.length;) {
            const removed = [], added = [], context = []
            while (h.lines[i]?.[0] === ' ') context.push(h.lines[i++][1])
            if (context.length) {
              const fold = el('details')
              fold.append(el('summary','',trr('{0} 行未改动', context.length)))
              for (const text of context) {
                const item = line(' ',old++,[[false,text]])
                if (s.notes.length && item.querySelector('.panel-remark:not(:empty)')) fold.open = true
                fold.append(item)
                next++
              }
              block.append(fold)
              continue
            }
            while (h.lines[i]?.[0] === '-') removed.push(h.lines[i++][1])
            while (h.lines[i]?.[0] === '+') added.push(h.lines[i++][1])
            if (!removed.length && !added.length) { i++; continue }
            const pairs = Array.from({length:Math.min(removed.length,added.length)},(_,n) => changedWords(removed[n],added[n]))
            const group = el('div','panel-part')
            const part = {oldStart:old,oldCount:removed.length,newStart:next,newCount:added.length}
            if (d.canRevert && d.status === 'edit' && !d.reverted && !d.truncated) {
              const back = d.parts.some(p => samePart(p,part))
              group.classList.toggle('panel-back',back)
              group.append(action(back ? trr('恢复#restore') : trr('撤回此段'),part,back))
            }
            removed.forEach((v,n) => group.append(line('-',old++,pairs[n]?.[0] || [[false,v]])))
            added.forEach((v,n) => group.append(line('+',next++,pairs[n]?.[1] || [[false,v]])))
            block.append(group)
          }
          area.append(block)
        }
        if (!d.hunks.length) area.append(hint(trr('没有可以对比的文字。')))
      }
      if (d.truncated) area.append(hint(trr('仅显示部分改动。')))
    },undefined,fresh)
  }
  function diffLine(s,run,path,sign,num,parts) {
    const line = el('div','panel-diff '+(sign === '+' ? 'added' : sign === '-' ? 'removed' : ''))
    line.dataset.line = num
    line.dataset.sign = sign
    const note = el('div','panel-remark')
    const number = button(num+' '+sign,edit)
    number.setAttribute('aria-label',trr('在此行添加意见'))
    line.append(number)
    for (const [change,text] of parts) line.append(change ? el('mark','',text) : text)
    const match = n => n.run === run && n.path === path && n.sign === sign && n.line === num
    const rest = () => s.notes.filter(n => !match(n))
    note.paint = () => {
      const n = s.notes.find(match)
      note.replaceChildren()
      if (n) note.append(el('span','',n.text),button(trr('删除'),() => saveNotes(s,rest())))
    }
    function edit() {
      const input = el('textarea')
      input.maxLength = 2000
      input.rows = 2
      input.setAttribute('aria-label',trr('在此行添加意见'))
      input.value = s.notes.find(match)?.text || ''
      const cancel = () => { note.paint(); number.focus() }
      const save = () => {
        const text = input.value.trim()
        if (!text) return cancel()
        const code = parts.map(p => p[1]).join('').slice(0,300)
        note.replaceChildren()
        saveNotes(s,[...rest(),{run,path,sign,line:num,code,text}])
        number.focus()
      }
      input.onkeydown = e => {
        e.stopPropagation()
        if (e.isComposing) return
        if (e.key === 'Escape') { e.preventDefault(); cancel() }
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save() }
      }
      note.replaceChildren(input,button(trr('保存'),save),button(trr('取消'),cancel))
      input.focus()
    }
    if (s.notes.length) note.paint()
    const wrap = el('div')
    wrap.append(line,note)
    return wrap
  }

  function setupProducts(s) {
    s.gallery = el('section')
    s.tasksBox = el('section')
    s.links = el('section')
    s.opened = new Map()

    s.showImage = path => openProduct(s,s.items?.find(p => p.inside && relativePath(p,folder() || '') === path) ||
      {kind:'file',inside:true,path,key:'image:'+path,title:path.split(/[\\/]/).at(-1)})
  }
  function back(s,p) {
    return button(trr('跳转到该消息'), () => {
      if (!panelOnly && (narrow || large)) hide()
      if (panelOnly) {
        send('jump',{id:s.id,ord:p.ord})
        desktopAsk('main-focus')
      } else jump(s.id,p.ord)
    },'target')
  }
  function paintProducts(s) {
    const shown = s.items.slice(0,s.expanded.has('products') ? undefined : 4), now = new Date()
    const sig = JSON.stringify([s.items.length,shown,shown.map(p => productTime(p.at,now))])
    if (s.gallerySig === sig) return // 没变就不重画，缩略图也不用再取
    s.gallerySig = sig
    const active = document.activeElement
    const focusKey = s.gallery.contains(active) && active.parentElement.querySelector('[data-key]')?.dataset.key

    function productRow(p) {
      const key = productKey(p,folder() || '')
      p = {...p,title:productTitle(p)}
      const b = button(p.title,() => openProduct(s,p))
      b.className = 'product-title'
      b.title = [NAME[p.provider] || p.provider,p.note || p.path || p.title].filter(Boolean).join(' · ')
      const icon = el('span','ico')
      icon.dataset.icon = {file:'file',link:'screen',widget:'play'}[p.kind]
      const meta = el('small','',productTime(p.at,now))
      meta.title = new Date(p.at).toLocaleString(lang)
      b.replaceChildren(icon,el('span','',p.title),meta)
      b.dataset.key = key
      if (p.path && /\.(png|jpe?g|gif|webp|avif|bmp)$/i.test(p.path)) {
        request(s,productRequest(p,folder() || ''),icon,f => {
          if (icon.isConnected && f.kind === 'image' && f.url) icon.replaceWith(image(f.url,p.title))
        },() => {})
      }
      return row(b,back(s,p))
    }
    s.gallery.replaceChildren(head(trr('生成结果')))
    const grid = el('div','panel-grid')
    grid.append(...shown.map(productRow))
    s.gallery.append(grid)
    more(s,'products',s.gallery,s.items.length)
    if (focusKey) {
      const target = focusTarget([...s.gallery.querySelectorAll('[data-key]')],focusKey,active.dataset.icon)
      target?.focus({preventScroll:true})
    }
  }
  function more(s,key,box,count) {
    if (count <= 4 || s.expanded.has(key)) return
    box.append(button(trr('另外 {0} 个',count-4),() => {
      s.expanded.add(key)
      overviewPage(s)
    }))
  }
  function overviewPage(s) {
    s.gallery.hidden = !s.items?.length
    if (s.items?.length && !s.overview.hidden) paintProducts(s)
    paintChanges(s)
    paintTasks(s)
    const asked = sides(s.id)
    s.sidesBox.hidden = !asked.length
    s.sidesBox.replaceChildren(head(trr('侧边会话')),...asked.slice(0,s.expanded.has('sides') ? undefined : 4)
      .map(t => button(t.title,() => openSide(s,{id:t.id,title:t.title}))))
    more(s,'sides',s.sidesBox,asked.length)
    const urls = [...s.urls]
    s.links.hidden = !urls.length
    s.links.replaceChildren(head(trr('本机网址')),...urls.slice(0,s.expanded.has('urls') ? undefined : 4)
      .map(url => button(url,() => openProduct(s,{kind:'link',key:'url:'+url,url,title:url}))))
    more(s,'urls',s.links,urls.length)
  }
  function paintTasks(s) {
    const tasks = s.tasksList || [], done = tasks.filter(t => t.status === 'done').length
    const left = tasks.filter(t => t.status === 'todo').length, doing = tasks.find(t => t.status === 'doing')
    s.tasksBox.hidden = !tasks.length
    const bar = el('div','panel-progress'), list = el('details')
    bar.append(...tasks.map(t => el('i',t.status)))
    list.open = s.expanded.has('tasks')
    list.ontoggle = () => s.expanded[list.open ? 'add' : 'delete']('tasks')
    list.append(el('summary','',left ? trr('剩余 {0} 项',left) : trr('全部任务')),
      ...tasks.map(t => el('div','panel-task '+t.status,
        ({done:trr('✓ 已完成'),doing:trr('● 进行中'),todo:trr('○ 待办')})[t.status]+'　'+t.text)))
    s.tasksBox.replaceChildren(head(trr('当前会话进度'),el('small','',done+' / '+tasks.length)),bar,
      ...doing ? [el('p','',trr('正在进行：{0}',doing.text))] : [],list)
  }
  function popup(anchor,nodes) {
    menu.back = anchor
    menu.replaceChildren(...nodes)
    for (const b of menu.querySelectorAll('button')) b.setAttribute('role','menuitem')
    menu.showPopover()
    const rect = anchor.getBoundingClientRect()
    menu.style.left = Math.max(0,Math.min(innerWidth-menu.offsetWidth,rect.left))+'px'
    menu.style.top = Math.max(0,Math.min(innerHeight-menu.offsetHeight,rect.bottom))+'px'
    menu.querySelector('button')?.focus()
  }

  function updateProduct(s,t,p) {
    const changed = p.path && t.p.key !== p.key
    t.p = p
    if (!t.page) {
      t.tab.textContent = t.tab.title = p.title
      t.tab.setAttribute('aria-label',p.title)
    }
    t.tools.querySelector('[data-icon=target]')?.remove()
    if (p.ord != null) t.tools.prepend(back(s,p))

    if (!changed) return
    const selection = document.getSelection()
    const busy = t.area.scrollTop || t.area.firstElementChild?.scrollTop || t.area.contains(document.activeElement) || t.area.matches(':active') ||
      (!selection.isCollapsed && (t.area.contains(selection.anchorNode) || t.area.contains(selection.focusNode)))
    if (t.box.hidden && !t.ready || autoRefresh(t.kind,busy)) reloadProduct(s,t) // 正选着字或读到一半就只提示
    else if (!t.box.querySelector('.product-refresh')) {
      const refresh = button(trr('有新版本，点击刷新'),() => reloadProduct(s,t))
      refresh.className = 'product-refresh'
      t.box.prepend(refresh)
    }
  }
  function reloadProduct(s,t) {
    t.box.querySelector('.product-refresh')?.remove()
    t.ready = false
    t.loading = null
    t.kind = null
    if (opened && current === s && !t.box.hidden) loadProduct(s,t)
  }
  // 网站不许嵌入就直接用浏览器开，不留一片白
  async function visit(url,show) {
    if (pages) {
      if (pageAllowed(url)) show()
      return
    }
    if (!embeddable(url)) {
      if (/^https?:/i.test(url)) window.open(url,'_blank','noopener,noreferrer')
      return
    }
    const version = epoch
    const r = await api('/api/embed?url='+encode(url)).catch(() => null)
    if (version !== epoch) return
    // 手机上等太久就不算「刚点过」，浏览器会悄悄拦下：那就先打开，上面有「在浏览器里开」
    if (r?.ok === false && navigator.userActivation?.isActive !== false) window.open(url,'_blank','noopener,noreferrer')
    else show()
  }
  const blankPage = s => openProduct(s,{kind:'link',key:'new:'+ ++blank,url:'',title:trr('新标签页')})
  function openProduct(s,p) {
    if (route('product',{p})) return
    if (!p.path && p.url) return visit(p.url,() => { if (current === s) addProduct(s,p) })
    addProduct(s,p)
  }
  function addProduct(s,p,key = productKey(p,folder() || '')) {
    p = {...p,title:productTitle(p)}
    if (s.opened.has(key)) updateProduct(s,s.opened.get(key),p)
    else {
      const box = el('div','panel-column'), area = el('div','panel-column product-area')
      const tab = register(s,key,'product',p.title,box,() => loadProduct(s,s.opened.get(key)))
      const tools = row()
      if (p.ord != null) tools.append(back(s,p))
      if (p.path) {
        const copy = button(trr('复制路径'),async () => {
          try { await navigator.clipboard.writeText(p.path); copy.title = trr('已复制') }
          catch { window.prompt(trr('复制路径'),p.path) }
        },'copy')
        tools.append(copy)
        if (p.inside) {
          const path = relativePath(p,folder() || '')
          const reveal = fileMenu(button(trr('在资源管理器里显示'),() => revealFile(path),'folder'),path)
          tools.append(reveal)
          if (p.item != null) tools.append(button(trr('在文件中打开'),() => go(path),'edit'))
        }
        if (p.url) tools.append(button(trr('打开在线页面'),() => window.open(p.url,'_blank','noopener,noreferrer'),'outside'))
      }
      box.append(tools)
      box.append(area)
      s.opened.set(key,{p,tab,box,area,tools})
    }
    if (current === s) show(key)
  }
  function loadProduct(s,tab) {
    if (tab.ready || tab.loading?.epoch === epoch) return
    const {p,area} = tab
    area.replaceChildren()
    if (p.kind === 'widget') {
      area.append(widgetNode('/api/items/'+encode(p.item)+'/widget?n='+p.n,{title:p.title,key:p.item+':'+p.n}))
    } else if (!p.path) website(area,p,tab)
    else {
      const version = {epoch}
      tab.loading = version
      request(s,productRequest(p,folder() || ''),area,f => {
        if (!area.isConnected || tab.loading !== version) return
        area.replaceChildren()
        // 网页要用 claude.ai 上存的数据时，本地这份读不到，直接开线上的
        const online = pages && p.url && /\bclaude\.(use|db|complete)\b/.test(f.text || '')
        tab.kind = online ? 'html' : f.text != null && !f.url ? 'text' : f.kind
        if (online) website(area,p,tab)
        else preview(s,area,f)
        tab.ready = true
      },e => { if (tab.loading === version) area.replaceChildren(hint(e.message)) }).finally(() => {
        if (tab.loading === version) tab.loading = null
      })
      return
    }
    tab.ready = true
  }
  const browsers = new Map()
  let visiblePage, pendingFrame
  function hidePage() {
    if (visiblePage) desktopAsk('page-hide',{id:visiblePage.id})
    visiblePage = null
  }
  function placePage() {
    if (!opened || !pages || pendingFrame || !visiblePage && !current?.opened.get(current.tab)?.page) return
    pendingFrame = requestAnimationFrame(() => {
      pendingFrame = null
      const page = current?.opened.get(current.tab)?.page
      if (!opened || !page || page.failed || current.box.classList.contains('browse') ||
          document.querySelector('body.side-over,dialog[open],:popover-open,.q-pop:not([hidden]),#mentions:not([hidden])') || root.getAnimations().length ||
          current.tree.parentElement.getAnimations().length || !page.frame.checkVisibility({visibilityProperty:true})) return hidePage()
      const {x,y,width:w,height:h} = page.frame.getBoundingClientRect()
      if (!w || !h) return hidePage()
      if (visiblePage !== page) hidePage()
      visiblePage = page
      desktopAsk('page',{id:page.id,url:page.url,x,y,w,h,dpr:devicePixelRatio})
    })
  }
  if (inApp) {
    // 原生窗口总在 HTML 上层，等遮挡物和过渡都消失再显示。
    document.addEventListener('beforetoggle',e => {
      if (e.newState === 'open') hidePage()
      placePage()
    },true)
    for (const event of ['toggle','scroll','transitionrun','transitionend','transitioncancel'])
      document.addEventListener(event,placePage,true)
    window.addEventListener('resize',placePage)
    new MutationObserver(placePage).observe(document.body,{subtree:true,attributes:true,attributeFilter:['open','hidden']})
    on('page',e => browsers.get(e.id)?.update(e))
  }
  function nativePage(tab,frame,form,address,external) {
    const id = tab.tab.id
    const command = action => desktopAsk('page-go',{id,action})
    const back = button(trr('后退'),() => command('back'),'back')
    const forward = button(trr('前进'),() => command('forward'),'back')
    forward.style.transform = 'scaleX(-1)'
    back.disabled = forward.disabled = true
    const refresh = button(trr('刷新'),() => {
      if (tab.page.failed) tab.page.go(tab.page.url)
      else command(refresh.dataset.icon === 'stop' ? 'stop' : 'reload')
    },'refresh')
    const observer = new ResizeObserver(placePage)
    tab.page = {
      id,frame,url:address.value,
      close() {
        observer.disconnect()
        browsers.delete(id)
        if (visiblePage === this) hidePage()
        desktopAsk('page-close',{id})
      },
      go(url) {
        this.url = address.value = url
        this.failed = false
        desktopAsk('page-go',{id,url})
        placePage()
      },
      update(e) {
        if (pageAllowed(e.url) && this.url !== e.url) this.url = address.value = e.url
        tab.tab.title = tab.tab.textContent = e.title || new URL(this.url).host
        tab.tab.setAttribute('aria-label',tab.tab.title)
        back.disabled = !e.canBack
        forward.disabled = !e.canForward
        this.loading = e.loading
        this.canBack = e.canBack
        refresh.dataset.icon = e.loading ? 'stop' : 'refresh'
        refresh.title = e.loading ? trr('停止') : trr('刷新')
        refresh.setAttribute('aria-label',refresh.title)
        address.title = e.error || ''
        if (e.failed) {
          this.failed = true
          window.open(this.url,'_blank','noopener,noreferrer')
        }
      }
    }
    browsers.set(id,tab.page)
    observer.observe(frame)
    form.append(back,forward,refresh,address,external)
    tab.area.append(form,frame)
    placePage()
  }
  function newPage(area,p,tab) {
    const form = el('form','panel-new'), input = field(trr('搜索或输入网址'))
    form.onsubmit = e => {
      e.preventDefault()
      const url = destination(input.value)
      if (url) visit(url,() => {
        p.url = url
        if (!pages) tab.tab.textContent = tab.tab.title = new URL(url).host
        area.replaceChildren()
        website(area,p,tab)
      })
    }
    form.append(input)
    area.append(form)
    requestAnimationFrame(() => input.focus())
  }
  function website(area,p,tab) {
    if (!p.url) return newPage(area,p,tab)
    const address = field(trr('搜索或输入网址')), frame = pages ? el('div','panel-page') : el('iframe')
    address.required = true
    const external = button(trr('在浏览器里打开'),() => window.open(tab.page?.url || frame.src,'_blank','noopener,noreferrer'),'outside')
    const form = el('form','panel-row panel-bar')
    address.value = p.url
    form.onsubmit = e => {
      e.preventDefault()
      const url = destination(address.value)
      if (url) visit(url,() => {
        if (tab.page) tab.page.go(url)
        else frame.src = url
      })
    }
    if (pages) return nativePage(tab,frame,form,address,external)
    form.append(address,external)
    frame.title = p.title
    frame.referrerPolicy = 'no-referrer'
    // 搜索结果多半要开新窗口：不放行的话点了没反应。开出去的是浏览器里的普通网页，动不了总管
    frame.setAttribute('sandbox','allow-scripts allow-forms allow-same-origin allow-popups allow-popups-to-escape-sandbox')
    frame.src = p.url
    const help = button(trr('部分网站禁止嵌入，如页面空白，请点此在浏览器中打开'),external.onclick)
    help.className = 'product-help'
    area.append(form,help,frame)
  }
  function image(url,name) {
    const img = el('img')
    img.alt = name
    img.src = url
    return img
  }
  function preview(s,area,f) {
    if (f.truncated) area.append(hint(trr('仅显示开头部分。')))
    if (f.kind === 'markdown') {
      const article = el('article','body panel-markdown')
      article.append(markdown(f.text))
      area.append(article)
    } else if (f.kind === 'csv') table(area,f.text)
    else if (f.kind === 'html' && f.url) browser(s,area,f)
    else if (!f.url && f.text != null) {
      const code = codeView(f.text,f.path)
      area.append(code)
      code.paint()
    } else if (!f.url) area.append(hint(trr('无法预览此文件。')))
    else if (f.kind === 'image') {
      const canvas = el('div','panel-canvas'), img = image(f.url,f.path)
      let scale = 1, drag
      const zoomTo = value => {
        scale = Math.max(.1,Math.min(8,value))
        img.style.width = img.naturalWidth*scale+'px'
        img.style.maxWidth = 'none'
      }
      img.draggable = false
      canvas.onpointerdown = e => {
        drag = [e.clientX+canvas.scrollLeft,e.clientY+canvas.scrollTop]
        canvas.setPointerCapture(e.pointerId)
      }
      canvas.onpointermove = e => {
        if (canvas.hasPointerCapture(e.pointerId)) canvas.scrollTo(drag[0]-e.clientX,drag[1]-e.clientY)
      }
      canvas.append(img)
      area.append(row(button(trr('缩小'), () => zoomTo(scale/1.25),'minus'),button(trr('原尺寸'), () => zoomTo(1)),
        button(trr('放大'), () => zoomTo(scale*1.25),'plus'), button(trr('适合窗口'), () => { img.removeAttribute('style'); scale = img.width/img.naturalWidth })),canvas)
    } else if (['audio','video'].includes(f.kind)) {
      const player = el(f.kind)
      player.src = f.url
      player.controls = true
      area.append(player)
    } else if (f.kind === 'pdf') {
      const frame = el('iframe')
      frame.title = f.path
      frame.src = f.url
      area.append(frame)
    } else area.append(hint(trr('无法预览此文件。')))
  }
  function table(area,text) {
    const [header,...rows] = csv(text)
    if (!header) { area.append(hint(trr('表格暂无内容。'))); return }
    const filter = field(trr('筛选表格'),'search'), table = el('table'), head = table.createTHead().insertRow()
    const body = table.createTBody(), scroll = el('div','panel-area')
    scroll.append(table)
    area.append(filter,scroll)
    let column, order = 1
    const compare = new Intl.Collator(lang,{numeric:true})
    header.forEach((value,i) => {
      const th = el('th')
      th.append(button(value || trr('第 {0} 列', i+1), () => {
        order = column === i ? -order : 1
        column = i
        rows.sort((a,b) => order*compare.compare(a[i] || '',b[i] || ''))
        for (const cell of head.cells) cell.removeAttribute('aria-sort')
        th.setAttribute('aria-sort',order > 0 ? 'ascending' : 'descending')
        draw()
      }))
      head.append(th)
    })
    function draw() {
      const q = filter.value.toLowerCase()
      const matches = rows.filter(r => !q || r.some(v => v.toLowerCase().includes(q)))
      body.replaceChildren()
      let i = 0
      function batch() {
        const end = Math.min(matches.length,i+100)
        while (i<end) {
          const tr = body.insertRow()
          for (const value of matches[i++]) tr.insertCell().textContent = value
        }
      }
      scroll.onscroll = () => { if (scroll.scrollTop+scroll.clientHeight >= scroll.scrollHeight-100) batch() }
      batch()
    }
    filter.oninput = draw
    draw()
  }
  // 网页点开就跑，但先隔离着：读不到文件夹里别的文件，也连不出去。它要更多时才问一句，按文件夹记住
  const allowed = () => { try { return JSON.parse(localStorage.getItem('hub-run-pages')) || [] } catch { return [] } }
  function browser(s,area,f,extra = []) {
    let run = allowed().includes(f.root), own = true
    const frame = el('iframe'), address = field(trr('输入网址')), form = el('form','panel-row panel-bar')
    const choices = el('datalist'), origin = new URL(f.url).origin
    const home = () => run ? f.url : f.safe || f.url
    let current = home()
    choices.id = 'panel-urls-'+crypto.randomUUID()
    for (const url of s.urls) choices.append(new Option(url,url))
    address.setAttribute('list',choices.id)
    const kept = area.view ??= { address:f.path, size:0 }
    address.value = kept.address // 真地址带一长串随机字，只在里面用
    // 不许弹窗、不许把整个总管带走。隔离着的不给 allow-same-origin；远端总管太旧、没有隔离地址时，脚本先不跑
    const box = () => frame.setAttribute('sandbox',run || !own ? 'allow-same-origin allow-scripts allow-forms allow-modals' :
      f.safe ? 'allow-scripts allow-forms allow-modals' : 'allow-same-origin')
    frame.title = f.path
    frame.referrerPolicy = 'no-referrer'
    const external = button(trr('在浏览器里打开'), () => window.open(current,'_blank','noopener,noreferrer'),'outside')
    const point = button(trr('点选要让 AI 修改的位置'), () => pick(picking?.frame === frame ? false : { frame,origin:run || !f.safe ? origin : 'null',point,path:f.path }),'target')
    const load = () => {
      try {
        const text = address.value.trim()
        const url = new URL(text === f.path ? home() : text.includes('://') ? text : (/^(localhost|127\.0\.0\.1)(:|\/|$)/.test(text) ? 'http://' : 'https://')+text)
        if (url.origin !== origin && !embeddable(url)) {
          if (!['https:','http:'].includes(url.protocol)) throw new Error()
          window.open(url.href,'_blank','noopener,noreferrer')
          return
        }
        pick(false)
        own = url.origin === origin
        clearTimeout(unlock)
        ask.hidden = true
        point.hidden = !own || !run && !f.safe
        box()
        frame.src = current = url.href
        kept.address = text
        address.setCustomValidity('')
      } catch { address.setCustomValidity(trr('请输入本机地址或 HTTPS 网址。')); address.reportValidity() }
    }
    address.oninput = () => address.setCustomValidity('')
    form.onsubmit = e => { e.preventDefault(); load() }
    const widths = el('div','panel-seg'), viewport = el('div','panel-viewport')
    widths.setAttribute('role','group')
    widths.setAttribute('aria-label',trr('预览宽度'))
    let size = kept.size
    // 面板比要看的宽度窄时，整页等比缩小，看到的还是那个宽度下的排版
    const fit = () => {
      const scale = size ? Math.min(1,viewport.clientWidth/size) : 1
      frame.style.width = size ? size+'px' : '100%'
      frame.style.height = 100/scale+'%'
      frame.style.transform = scale < 1 ? 'scale('+scale+')' : ''
      frame.style.marginInline = scale < 1 ? '0' : 'auto'
    }
    for (const [name,value,icon] of [[trr('适应面板宽度'),0,'fit'],[trr('手机宽度'),390,'phone'],[trr('平板宽度'),768,'tablet'],[trr('电脑宽度'),1280,'screen']]) {
      const b = button(name, () => {
        size = kept.size = value
        fit()
        for (const x of widths.children) x.setAttribute('aria-pressed',x === b)
      },icon)
      b.setAttribute('aria-pressed',value === size)
      widths.append(b)
    }
    const free = button('',() => trust(!run))
    const more = button(trr('更多'),() => {
      free.textContent = run ? trr('禁止联网和读取文件夹') : trr('允许联网和读取文件夹')
      free.setAttribute('aria-label',free.textContent)
      popup(more,own ? [...extra,widths,external,free] : [...extra,widths,external])
    },'dots')
    external.className = ''
    delete external.dataset.icon
    form.append(button(trr('刷新'),load,'refresh'),address,choices,point,more)
    viewport.append(frame)
    area.append(form)
    const trust = value => {
      run = value
      const others = allowed().filter(x => x !== f.root)
      try { localStorage.setItem('hub-run-pages',JSON.stringify(value ? [...others,f.root].slice(-100) : others)) } catch {}
      load()
    }
    const ask = el('div','panel-row panel-run')
    let unlock
    const allow = button(trr('允许'),() => trust(true))
    allow.title = trr('允许联网和读取文件夹') + ' ' + f.root
    allow.setAttribute('aria-label',allow.title)
    ask.append(el('span','',trr('此网页请求联网或读取该文件夹中的其他文件，当前显示可能不完整。请勿对来源不明的网页授权。')),
      allow,button(trr('跳过'),() => { kept.quiet = ask.hidden = true },'close'))
    ask.hidden = true
    frame.blocked = () => {
      if (!own || run || kept.quiet || !ask.hidden) return
      allow.disabled = true
      ask.hidden = false
      unlock = setTimeout(() => { allow.disabled = false },1000)
    }
    area.append(ask)
    area.append(viewport)
    new ResizeObserver(fit).observe(viewport)
    load()
  }
  // 隔离着的网页没有自己的来源，只能写 *；内容只有「开始选」「别选了」，给谁看到都没事
  const target = p => p.origin === 'null' ? '*' : p.origin
  function pick(value) {
    if (picking) {
      picking.frame.contentWindow?.postMessage({hub:'pick-off'},target(picking))
      picking.point.setAttribute('aria-pressed','false')
    }
    picking = value
    if (value) {
      value.frame.contentWindow.postMessage({hub:'pick-on'},target(value))
      value.point.setAttribute('aria-pressed','true')
    }
  }
  window.addEventListener('message', e => {
    if (e.data?.hub === 'blocked') return [...root.querySelectorAll('iframe')].find(x => x.contentWindow === e.source)?.blocked?.()
    if (!opened || !picking || !picking.frame.getClientRects().length ||
        e.source !== picking.frame.contentWindow || e.origin !== picking.origin) return
    const d = e.data
    if (d?.hub === 'pick-cancel') return pick(false)
    if (d?.hub !== 'pick' || ![d.tag,d.text,d.selector].every(v => typeof v === 'string')) return
    // 网页自己也能发这种消息，只收短的一行，文件名用我们自己记的
    const [tag,text,selector] = [[d.tag,30],[d.text,120],[d.selector,200]].map(([v,n]) => v.replace(/\s+/g,' ').trim().slice(0,n))
    const path = picking.path
    pick(false)
    insert(trr('{0} 中的 <{1}> {2}\n选择器：{3}', path, tag, text, selector))
  })
  layout()
  // AI 用右侧栏：每个窗口都会收到，只有开着这个会话的才动手
  let touched = 0
  for (const type of ['pointerdown','keydown','wheel']) root.addEventListener(type,() => { touched = Date.now() },{capture:true,passive:true})
  const readers = new Map()
  on('page-assist',m => { readers.get(m.token)?.(m); readers.delete(m.token) })
  const sleep = ms => new Promise(ok => setTimeout(ok,ms))
  const dropped = new Set() // 用户已经停掉的
  async function assist(m) {
    if (m.action === 'drop') { dropped.add(m.id); if (remote && !panelOnly) send('assist',{id:current?.id,m}); return }
    const s = current
    if (remote && !panelOnly && s?.id === m.threadId) return send('assist',{id:s.id,m}) // 拆出去的那个窗口来回话
    let r
    try { r = s?.id === m.threadId && !pending && !staging ? await assisted(s,m) : {away:true} }
    catch { r = {error:'failed'} }
    dropped.delete(m.id)
    if (!r.away && !pages) r = {...r,plain:true} // 手机和普通浏览器读不了网页，让电脑上的总管先答
    await api('/api/panel/'+m.id,r,'POST').catch(() => {})
  }
  async function assisted(s,m) {
    const view = s.views.get(s.tab), page = s.opened.get(s.tab)
    if (m.action === 'list') return {open:opened,tabs:[...s.views].map(([key,v]) => {
      const t = s.opened.get(key)
      return {id:key,kind:v.kind,title:v.tab.title,current:opened && key === s.tab,
        path:v.kind === 'file' ? key.slice(4) : t?.p.path,url:t && !t.p.path ? t.page?.url || t.p.url : undefined}
    })}
    if (m.action === 'open') {
      const before = s.tab, had = new Set(s.views.keys())
      const behind = opened && before !== null && Date.now()-touched < 15000 // 用户正翻着别的，别替他切走
      const add = run => {
        quietly = behind
        try { run() } finally { quietly = false }
        if (behind) for (const [key,v] of s.views) if (!had.has(key)) { v.box.hidden = true; v.tab.tabIndex = -1 }
      }
      if (m.url) {
        if (!canVisit(m.url)) return {error:'address'}
        await visit(m.url,() => { if (current === s) add(() => addProduct(s,{kind:'link',key:'url:'+m.url,url:m.url,title:new URL(m.url).host})) })
        if (current !== s || ![...s.opened.values()].some(t => t.p.url === m.url)) return {error:'address'}
      } else add(() => openFile(s,m.path,m.line))
      return {behind:behind && s.tab === before && !(had.has(before) && before === (m.url ? 'url:'+m.url : 'doc:'+m.path))}
    }
    const wrong = () => dropped.has(m.id) ? {error:'stopped'} : current !== s ? {away:true} :
      !opened || s.tab !== m.tab || m.origin && new URL(page?.page?.url || page?.p.url).origin !== m.origin ? {error:'changed'} :
      document.hidden ? {error:'hidden'} : null
    if (wrong()) return wrong()
    // 后台最多等 20 秒，这里几段加起来要更短
    const until = async (ok,ms) => { for (const end = Date.now()+ms; !ok() && Date.now() < end;) await sleep(150) }
    if (page?.page) await until(() => visiblePage === page.page && page.page.loading === false,6000)
    if (wrong()) return wrong() // 等的时候可能换了网站
    if (m.action === 'text' || m.action === 'act') {
      if (!page?.page) return {error:'app'}
      const landed = async () => {
        await sleep(600) // 可能开始跳转，等它落定再说现在是哪页
        await until(() => !page.page.loading,4000)
        return {title:view.tab.title,url:page.page.url,loading:!!page.page.loading}
      }
      if (m.op === 'back' || m.op === 'reload') {
        if (m.op === 'back' && !page.page.canBack) return {error:'first'}
        desktopAsk('page-go',{id:page.page.id,action:m.op})
        return landed()
      }
      const token = crypto.randomUUID()
      const got = await new Promise(ok => {
        readers.set(token,ok)
        setTimeout(() => { readers.delete(token); ok(null) },6000)
        desktopAsk('page-assist',{id:page.page.id,token,origin:m.origin,op:m.op || 'read',index:m.index,label:m.label,kind:m.kind,submit:!!m.submit,text:m.text,enter:m.enter})
      })
      if (!got) return {error:m.action === 'act' ? 'unknown' : 'text'}
      if (got.error) return {error:got.error,options:got.page?.options}
      if (m.action === 'text') return got.page ? {...got.page} : {error:'text'}
      return landed()
    }
    if (m.action === 'shot') {
      if (!screenshot) return {error:'app'}
      const target = view.box.querySelector('.panel-page,iframe,.panel-canvas img') || view.box
      const was = page?.page?.url
      const blob = await new Promise(ok => capture(s,target,el('button'),ok))
      if (!blob) return {error:'shot'}
      if (wrong() || page?.page?.url !== was) return {error:'changed'}
      const picture = await createImageBitmap(blob), scale = Math.min(1,1280/Math.max(picture.width,picture.height))
      const canvas = el('canvas')
      canvas.width = picture.width*scale
      canvas.height = picture.height*scale
      canvas.getContext('2d').drawImage(picture,0,0,canvas.width,canvas.height)
      return {image:canvas.toDataURL('image/jpeg',.8)}
    }
    return {error:'failed'}
  }
  function openWidget(p) {
    if (current) openProduct(current,{...p,kind:'widget',key:p.item+':'+p.n})
  }
  return { session, hide:() => { if (opened) hide() }, terminal:() => openTerminal(current), keydown, finished, link, fileButton, openWidget, assist }
}
