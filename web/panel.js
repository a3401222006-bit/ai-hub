import { t as trr, lang, sep } from './i18n.js';
import { tokens, csv, references, locationOf, changedWords } from './code.js'
import { widgetNode } from './widget.js'
import { inApp, ask as desktopAsk } from './desktop.js'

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
  return icon === 'back' ? title?.nextElementSibling : title
}

export function autoRefresh(kind,busy) {
  return !busy && ['text','markdown','csv','image'].includes(kind)
}

export function recentTabs(keys, key) {
  return [...keys.filter(k => k !== key),key].slice(-6)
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

export function productGroups(items,now = new Date()) {
  const today = new Date(now).setHours(0,0,0,0)
  const yesterday = new Date(today)
  yesterday.setDate(yesterday.getDate()-1)
  const groups = [[],[],[]]
  for (const p of items) {
    const at = new Date(p.at)
    groups[at >= today ? 0 : at >= yesterday ? 1 : 2].push(p)
  }
  return groups
}

export function panelCounts(items,runs) {
  return [items?.length || '',runs && new Set(runs.flatMap(r => r.files.map(f => f.path))).size || '']
}

export function collapseTab(open,active,index,mobile) {
  return open && active === index && !mobile
}

export function sidePanel({ $, el, api, NAME, markdown, undoRun, readLocal, storeLocal, running, folder, quote, jump }) {
  const root = $('panel'), toggle = $('panel-toggle'), shade = $('panel-shade'), main = $('main')
  const sessions = new Map(), labels = [trr('成品'),trr('改动'),trr('文件'),trr('任务')]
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
  const sections = labels.map((label,i) => {
    const tab = button(label, () => {
      if (collapseTab(opened,current?.tab,i,innerWidth <= 600)) hide()
      else show(i)
    },['archive','compare','folder','check'][i])
    tab.title = label
    tab.append(el('small'))
    tab.setAttribute('role','tab')
    tab.id = 'panel-tab-'+i
    tabs.append(tab)
    return tab
  })
  tabs.setAttribute('role','tablist')
  sections.forEach((b,i) => b.setAttribute('aria-controls','pane-'+i))
  tabs.setAttribute('aria-label',trr('面板内容'))
  const heading = el('div','panel-heading')
  const header = row(tabs,heading,zoom,close)
  tabs.hidden = true
  root.append(grip,header)
  let current, opened = false, large = false, width = Number(readLocal('panel-width')) || 45
  let epoch = 0, narrow = false, picking
  const menu = el('div','panel-menu')
  menu.popover = 'auto'
  menu.setAttribute('role','menu')
  document.body.append(menu)
  menu.addEventListener('click',e => {
    if ((heading.contains(menu.back) || menu.back?.closest('.panel-bar')) && e.target.closest('button') && !e.target.closest('.panel-seg') &&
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

  function layout() {
    const mobile = innerWidth <= 600
    const available = document.body.clientWidth - main.offsetLeft
    narrow = available < 900
    const size = large || mobile ? available : narrow ? available * .88 :
      Math.max(340, Math.min(available - 420, available * width / 100))
    document.body.style.setProperty('--panel-width',size+'px')
    document.body.classList.toggle('panel-open', opened)
    document.body.classList.toggle('panel-overlay', narrow || large)
    root.classList.toggle('maximized',large)
    shade.hidden = !opened || !(narrow || large)
    grip.hidden = narrow || large
    root.inert = !opened
    sections.forEach((b,i) => b.setAttribute('aria-selected',opened && current?.tab === i))
    toggle.setAttribute('aria-expanded',opened)
    if (opened && current && heading.childElementCount && current.tab === 0 && !current.listing) renderHeading(current)
  }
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
  shade.onclick = hide
  toggle.onclick = () => opened ? hide() : show()
  function hide() {
    epoch++
    pick(false)
    opened = false
    if (current) rest(current)
    ask.hidden = true
    if (menu.matches(':popover-open')) menu.hidePopover()
    maximize(false)
    if (current && (root.contains(document.activeElement) || document.activeElement === document.body)) {
      toggle.focus()
    }
  }
  function session(id) {
    if ((current?.id ?? null) === id) return
    if (current) {
      current.resume = opened
      hide()
      current.box.remove()
      // 只保留最近使用的会话，未保存的文件始终留着。
      if (![...current.docs.values()].some(d => d.dirty) && sessions.size > 12) sessions.delete(current.id)
    }
    current = null
    toggle.hidden = !id
    toggle.classList.remove('has-news','has-draft')
    if (!id) {
      heading.replaceChildren()
      return
    }
    if (!sessions.has(id)) sessions.set(id, create(id))
    current = sessions.get(id)
    current.wasRunning = running()
    root.append(current.box)
    current.faint.forEach((v,i) => sections[i].classList.toggle('dim',v))
    badge()
    sections.forEach((b,i) => b.tabIndex = current.tab === i ? 0 : -1)
    if (current.resume) show()
    else layout()
  }
  function create(id) {
    const box = el('div','panel-stack')
    const panes = labels.map((label,i) => {
      const pane = el('div','panel-pane')
      pane.setAttribute('role','tabpanel')
      pane.setAttribute('aria-labelledby',sections[i].id)
      pane.id = 'pane-'+i
      box.append(pane)
      return pane
    })
    const s = { id, box, panes, tab:0, docs:new Map(), faint:[true,true,false,true], runs:[], urls:new Set(), pending:new Map(), cache:new Map() }
    setupFiles(s)
    setupChanges(s)
    setupProducts(s)
    return s
  }
  // 四个页签是所有会话共用的，哪个该淡每个会话自己记
  function faint(s,i,empty) {
    s.faint[i] = empty
    if (s === current) sections[i].classList.toggle('dim',empty)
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
    panelCounts(current.items,current.runs).forEach((n,i) => sections[i].lastChild.textContent = n)
    toggle.classList.toggle('has-news',!!current.news)
    toggle.classList.toggle('has-draft',[...current.docs.values()].some(d => d.dirty))
    sections[0].classList.toggle('has-news',!!current.news)
    sections[2].classList.toggle('has-draft',toggle.classList.contains('has-draft'))
  }
  function show(tab = current?.tab) {
    if (!current) return
    opened = true
    current.news = false
    badge()
    layout()
    select(tab)
  }
  function select(index) {
    const s = current
    pick(false)
    ask.hidden = true
    s.tab = index
    if (index !== 0 || !s.chosen || s.listing) renderHeading(s)
    s.panes.forEach((pane,i) => {
      pane.hidden = i !== index
      sections[i].setAttribute('aria-selected', i === index)
      sections[i].tabIndex = i === index ? 0 : -1
    })
    if (index === 0 && s.chosen && !s.listing) activate(s,s.chosen,false)
    if (index === 1 && s.diffKey && !s.diff.hidden && !s.diff.lastChild.childElementCount) {
      const params = new URLSearchParams(s.diffKey.split('?')[1])
      showDiff(s,params.get('run'),params.get('path'))
      return
    }
    if (index === 2) {
      if (!s.tree.childElementCount || s.tree.dataset.failed) list(s,'',s.tree)
      if (s.active) openFile(s,s.active)
    }
    refresh(s)
  }
  function keydown(e) {
    if (opened && e.key === 'Escape' && menu.matches(':popover-open')) return true
    if (e.ctrlKey && e.key === '\\' && current) {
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
    else if (large) maximize(false)
    else if (current.tab === 0 && current.chosen && !current.listing) toList(current)
    else hide()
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
    if (group === tabs && next !== i) show(next)
  })

  // 同一会话同一地址只保留一个请求，旧一代的响应不能再写回界面。
  function request(s, path, target, done, error) {
    if (!opened || current !== s) return
    const version = epoch
    const pending = s.pending.get(path)
    if (pending?.version === version) {
      if (pending.target !== target) return pending.promise.then(() => {
        if (version === epoch && target?.isConnected) return request(s,path,target,done,error)
      })
      return pending.promise
    }
    const loading = hint(trr('正在读…'))
    const timer = setTimeout(() => {
      if (version === epoch && target && !target.childElementCount) target.append(loading)
    },200)
    const promise = api('/api/threads/'+s.id+'/'+path).then(data => {
      if (version === epoch) done(data)
    }).catch(e => {
      if (version !== epoch) return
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
  function refresh(s) {
    for (const name of ['changes','tasks','products']) {
      const box = name === 'changes' ? s.cards : name === 'products' ? s.gallery : s.panes[3]
      request(s,name,box,data => {
        const signature = JSON.stringify(data)
        if (s[name] === signature && !box.dataset.failed) return
        delete box.dataset.failed
        s[name] = signature
        const y = box.scrollTop
        if (name === 'changes') {
          s.runs = data.changes
          badge()
          paintChanges(s)
        } else if (name === 'products') {
          s.items = data.items
          badge()
          paintProducts(s)
        } else {
          faint(s,3,!data.items.length)
          box.replaceChildren(...data.items.map(item => el('div','panel-task '+item.status,
            ({done:trr('✓ 已做完'),doing:trr('● 正在做'),todo:trr('○ 待办')})[item.status]+'　'+item.text)))
          if (!data.items.length) box.append(hint(trr('AI 还没列任务。')))
        }
        box.scrollTop = y
      })
    }
  }
  setInterval(() => {
    if (!opened || document.hidden) return
    if (running()) {
      current.wasRunning = true
      refresh(current)
    }
    if (current.tab === 2 && current.active) checkFile(current,current.docs.get(current.active))
  },2000)
  function finished(runId, changed) {
    if (!current || current.lastRun === runId) return
    const initial = !current.lastRun
    current.lastRun = runId
    if (!current) return
    if (opened) refresh(current)
    else if (changed && (!initial || current.wasRunning)) { current.news = true; badge() }
  }

  function insert(text) {
    if (narrow) hide()
    else if (large) maximize(false)
    ask.hidden = true
    quote(text+'\n')
    const input = $('input')
    input.focus()
    input.setSelectionRange(input.value.length,input.value.length)
  }
  function fileButton(path,run,line) {
    const b = button(path, () => {
      if (!current) return
      if (run) showDiff(current,run,path)
      else go(path,line)
    })
    b.className = 'panel-link'
    b.title = path
    return b
  }
  function link(node) {
    for (const a of node.querySelectorAll?.('a[href]') || []) {
      let url
      try { url = new URL(a.href) } catch { continue }
      if (downloadLink(url,a.hasAttribute('download'))) continue
      if (['localhost','127.0.0.1'].includes(url.hostname)) current?.urls.add(url.href)
      if (/^https?:$/.test(url.protocol) && url.origin !== location.origin) {
        a.onclick = e => {
          if (!current || e.defaultPrevented || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || !embeddable(a.href)) return
          e.preventDefault()
          const ord = a.closest('[data-ord]')?.dataset.ord
          const s = current
          visit(a.href,() => { if (current === s) openProduct(s,{kind:'link',key:'url:'+a.href,url:a.href,title:a.textContent || url.host,ord}) })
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
  }
  function decodePath(text) {
    try { return decodeURIComponent(text) } catch { return text }
  }
  function go(path,line) {
    if (!current) return
    show(2)
    openFile(current,path,line)
  }

  function setupFiles(s) {
    const search = field(trr('搜文件名'),'search'), left = el('div','panel-tree'), right = el('div','panel-column')
    const tree = s.tree = el('div'), results = el('div')
    tree.setAttribute('role','tree')
    tree.setAttribute('aria-label',trr('会话文件'))
    const strip = s.strip = el('div','panel-row panel-strip')
    const preview = s.preview = el('div','panel-column')
    // 打开了文件就把地方全让给它，要找别的再把列表盖上来，选完自己收
    const drawer = s.drawer = shown => {
      s.panes[2].classList.toggle('browse',shown)
      find.setAttribute('aria-expanded',shown)
      if (shown) search.focus({preventScroll:true}) // 列表还在往外滑，跟着滚会把整栏推歪
    }
    const find = button(trr('找文件'),() => drawer(!s.panes[2].classList.contains('browse')),'folder')
    find.setAttribute('aria-expanded',false)
    const cover = el('div','panel-cover')
    cover.onclick = () => drawer(false)
    s.panes[2].addEventListener('keydown',e => {
      if (e.key !== 'Escape' || !s.panes[2].classList.contains('browse') || !s.active) return
      e.preventDefault()
      e.stopPropagation()
      drawer(false)
      find.focus()
    })
    strip.setAttribute('role','tablist')
    strip.setAttribute('aria-label',trr('打开的文件'))
    left.append(search,tree,results)
    const top = el('div','panel-row panel-top')
    top.append(find,strip)
    right.append(top,preview,cover)
    s.panes[2].classList.add('panel-files')
    s.panes[2].append(left,right)
    let timer
    search.oninput = () => {
      clearTimeout(timer)
      const query = search.value.trim()
      results.hidden = !query
      tree.hidden = !!query
      if (query) timer = setTimeout(() => request(s,'find?q='+encode(query),results,data => {
        if (query !== search.value.trim()) return
        results.replaceChildren(...data.results.filter(f => !f.dir).map(f => entry(s,f.path,f.path)))
        if (!data.results.length) results.append(hint(trr('没找到。')))
        if (data.truncated) results.append(hint(trr('只列了一部分。')))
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
    if (inApp) {
      if (menu.matches(':popover-open')) menu.hidePopover()
      desktopAsk('reveal',{path:/^([a-z]:|[\\/]{2})/i.test(path)?path:[folder(),path].filter(Boolean).join('\\')})
      return
    }
    menu.replaceChildren(hint(trr('在资源管理器地址栏粘贴这个路径：')))
    const address = field(trr('文件路径'))
    address.value = [folder(),path].filter(Boolean).join('\\').replaceAll('/','\\')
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
          } catch { text.textContent = trr('这个文件没法整份复制') }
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
      if (!dir) faint(s,2,!data.files.length)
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
      if (data.truncated) group.append(hint(trr('只列了前 2000 项。')))
    })
  }
  function titles(s) {
    for (const [path,d] of s.docs) {
      d.tab.textContent = (d.dirty ? '● ' : '')+path.split('/').at(-1)
      d.tab.setAttribute('aria-selected',s.active === path)
      d.tab.tabIndex = s.active === path ? 0 : -1
      d.box.hidden = s.active !== path
    }
    if (current === s) badge()
  }
  function openFile(s,path,line) {
    let doc = s.docs.get(path)
    if (!doc) {
      const tab = button('', () => openFile(s,path)), box = el('div','panel-column')
      tab.title = path
      tab.setAttribute('role','tab')
      const item = row(tab,button(trr('关闭 {0}', path), () => {
        if (doc.dirty && !confirm(trr('放弃对 {0} 的修改？', path))) return
        s.docs.delete(path)
        item.remove()
        box.remove()
        if (s.active === path) {
          s.active = [...s.docs.keys()].at(-1)
          if (s.active) openFile(s,s.active)
        }
        titles(s)
      },'close'))
      s.strip.append(item)
      s.preview.append(box)
      doc = { path,tab,box }
      s.docs.set(path,doc)
    }
    s.active = path
    s.drawer(false)
    if (line) {
      doc.jump = line
      if (doc.data && !doc.scroll && !doc.dirty && doc.data.text != null) {
        doc.raw = true
        drawFile(s,doc)
      }
    }
    titles(s)
    doc.tab.scrollIntoView({block:'nearest',inline:'nearest'})
    doc.scroll?.()
    checkFile(s,doc)
  }
  function checkFile(s,d) {
    if (!d || d.saving) return
    request(s,'file?path='+encode(d.path),d.box,data => {
      if (s.docs.get(d.path) !== d || d.saving) return
      if (d.data?.hash === data.hash && !d.failed) {
        if (d.asked) { d.asked = null; d.note.textContent = ''; d.box.querySelector('.panel-latest')?.remove() }
        return
      }
      d.failed = false
      if (d.dirty || d.editor === document.activeElement) {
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
      d.failed = true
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
    d.note.replaceChildren(trr('文件变了。'), button(trr('看看新的'), () => {
      const view = el('div','panel-latest')
      view.append(row(button(trr('回去修改'), () => view.remove()),button(trr('采用新版'), () => {
        d.dirty = false
        d.data = latest
        d.asked = null
        drawFile(s,d)
        titles(s)
      })))
      if (latest.text != null) view.append(codeView(latest.text,d.path))
      else view.append(hint(trr('新版不是文字。')))
      d.box.append(view)
      view.querySelector('.panel-code')?.paint()
    }),button(trr('用我的盖掉'), () => save(s,d,latest.hash)))
  }
  async function save(s,d,hash = d.data.hash) {
    if (d.saving || !d.dirty || !opened || s !== current) return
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
      d.note.textContent = trr('已保存')
      titles(s)
    } catch (e) {
      d.note.textContent = e.message
      d.asked = null
      d.saving = false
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
    if (f.truncated) d.note.textContent = trr('只显示开头，不能改。')
    else if (f.mixed && coded) d.note.textContent = trr('这份文件里有两种换行，改了会弄乱，只能看。')
    if (f.text != null) {
      const rendered = ['markdown','html','csv','image'].includes(f.kind) && (f.url || ['markdown','csv'].includes(f.kind))
      const flip = () => {
        d.raw = !d.raw
        drawFile(s,d)
      }
      const shown = !d.raw && rendered && !d.jump
      const swap = button(shown ? trr('看原文') : trr('看预览'),flip)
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
        tools.replaceChildren(saveBtn,button(trr('看代码'), () => {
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
          d.dirty = editor.value !== d.data.text.replace(/\r\n?/g,'\n')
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
    if (!sel?.rangeCount) return
    const node = sel.rangeCount ? sel.getRangeAt(0).startContainer.parentElement : null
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

  function setupChanges(s) {
    const latest = button(trr('这一轮'), () => filter(true)), all = button(trr('整个会话'), () => filter(false))
    const cards = s.cards = el('div','panel-area')
    const diff = s.diff = el('div','panel-column')
    diff.hidden = true
    s.panes[1].append(row(latest,all),cards,diff)
    function filter(one) {
      s.one = one
      latest.setAttribute('aria-pressed',one)
      all.setAttribute('aria-pressed',!one)
      diff.hidden = true
      cards.hidden = false
      paintChanges(s)
    }
    filter(true)
  }
  function paintChanges(s) {
    faint(s,1,!s.runs.length)
    const cards = s.one ? s.runs.slice(0,1) : s.runs
    const nodes = cards.map(r => {
      const key = JSON.stringify(r)
      if (s.cache.has(key)) return s.cache.get(key)
      const card = el('article','panel-card')
      const who = el('b','p-'+r.provider,NAME[r.provider] || r.provider)
      const header = row(who,el('small','',new Date(r.at).toLocaleString(lang === 'zh-CN' ? undefined : lang)))
      if (r.canUndo) header.append(button(trr('撤回这一轮'),async e => {
        await undoRun(r.runId,e.currentTarget)
        refresh(s)
      }))
      if (r.undone) header.append(trr('已撤回'))
      card.append(header,el('p','',r.summary || trr('这轮没有说明。')))
      if (r.source === 'tools') card.append(el('small','',trr('从操作记录还原，可能不全')))
      for (const f of r.files) {
        const b = fileButton(f.path,r.runId)
        const item = row(el('small','',({new:trr('新'),gone:trr('删'),edit:trr('改')})[f.status]),b,
          el('span','panel-plus','+'+f.add),el('span','panel-minus','−'+f.del))
        card.append(item)
      }
      if (!r.files.length) card.append(hint(trr('这轮没改文件。')))
      s.cache.set(key,card)
      return card
    })
    if (!nodes.length) nodes.push(hint(trr('还没看到改动。')))
    s.cards.replaceChildren(...nodes)
    for (const [key,node] of s.cache) if (!s.cards.contains(node)) s.cache.delete(key)
  }
  function showDiff(s,run,path) {
    s.diff.hidden = true
    show(1)
    s.cards.hidden = true
    s.diff.hidden = false
    const key = 'diff?run='+encode(run)+'&path='+encode(path)
    s.diffKey = key
    const back = button(trr('回到清单'), () => {
      s.diff.hidden = true
      s.cards.hidden = false
    },'back')
    const area = el('div','panel-area')
    area.dataset.path = path
    s.diff.replaceChildren(row(back,button(path, () => go(path))),area)
    request(s,key,area,d => {
      if (s.diffKey !== key) return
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
      } else if (d.binary) area.append(hint(trr('这个文件没法按行对比。')))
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
              fold.append(el('summary','',trr('{0} 行没改', context.length)))
              for (const text of context) {
                fold.append(diffLine(' ',old++,[[false,text]]))
                next++
              }
              block.append(fold)
              continue
            }
            while (h.lines[i]?.[0] === '-') removed.push(h.lines[i++][1])
            while (h.lines[i]?.[0] === '+') added.push(h.lines[i++][1])
            if (!removed.length && !added.length) { i++; continue }
            const pairs = Array.from({length:Math.min(removed.length,added.length)},(_,n) => changedWords(removed[n],added[n]))
            removed.forEach((v,n) => block.append(diffLine('-',old++,pairs[n]?.[0] || [[false,v]])))
            added.forEach((v,n) => block.append(diffLine('+',next++,pairs[n]?.[1] || [[false,v]])))
          }
          area.append(block)
        }
        if (!d.hunks.length) area.append(hint(trr('没有可以对比的文字。')))
      }
      if (d.truncated) area.append(hint(trr('只显示了部分改动。')))
    })
  }
  function diffLine(sign,num,parts) {
    const line = el('div','panel-diff '+(sign === '+' ? 'added' : sign === '-' ? 'removed' : ''))
    line.dataset.line = num
    line.dataset.sign = sign
    for (const [change,text] of parts) line.append(change ? el('mark','',text) : text)
    return line
  }

  function setupProducts(s) {
    s.gallery = el('div','product-list')
    s.product = el('div','panel-column product-preview')
    s.product.hidden = true
    s.panes[0].classList.add('products')
    s.panes[0].append(s.gallery,s.product)
    s.opened = new Map()
    s.recent = []
    s.showImage = path => openProduct(s,s.items?.find(p => p.inside && relativePath(p,folder() || '') === path) ||
      {kind:'file',inside:true,path,key:'image:'+path,title:path.split(/[\\/]/).at(-1)})
  }
  function back(s,p) {
    return button(trr('回到这句话'), () => {
      if (narrow || large) hide()
      jump(s.id,p.ord)
    },'target')
  }
  function paintProducts(s) {
    faint(s,0,!s.items.length && !s.opened.size)
    const active = document.activeElement
    const focusKey = s.gallery.contains(active) && active.parentElement.querySelector('[data-key]')?.dataset.key
    const now = new Date()
    const names = [trr('今天'),trr('昨天'),trr('更早')]
    function productRow(p) {
      const key = productKey(p,folder() || '')
      const tab = s.opened.get(key)
      if (tab && p.path && tab.p.key !== p.key) updateProduct(s,tab,p)
      p.title = productTitle(p)
      const b = button(p.title,() => openProduct(s,p))
      b.className = 'product-title'
      b.title = [NAME[p.provider] || p.provider,p.note || p.path || p.title].filter(Boolean).join(' · ')
      const icon = el('span','ico')
      icon.dataset.icon = {file:'file',link:'screen',widget:'play'}[p.kind]
      const meta = el('small','',productTime(p.at,now))
      meta.title = new Date(p.at).toLocaleString(lang)
      b.replaceChildren(icon,el('span','',p.title),meta)
      b.dataset.key = key
      b.setAttribute('aria-pressed',key === s.chosen)
      return row(b,back(s,p))
    }
    const contents = []
    productGroups(s.items,now).forEach((group,i) => {
      if (group.length) contents.push(el('div','product-day',names[i]),...group.map(productRow))
    })
    s.gallery.replaceChildren(...contents)
    if (focusKey) {
      const target = focusTarget([...s.gallery.querySelectorAll('[data-key]')],focusKey,active.dataset.icon)
      target?.focus({preventScroll:true})
    }
    if (!s.items.length) s.gallery.append(hint(trr('还没有网页、图片或文档。')))
  }
  function toList(s) {
    pick(false)
    s.listing = true
    s.product.hidden = true
    renderHeading(s)
    const buttons = [...s.gallery.querySelectorAll('[data-key]')]
    buttons.find(b => b.dataset.key === s.chosen)?.focus({preventScroll:true})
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
  function productMenu(s,anchor) {
    const entries = [...s.opened.values()].map(t => t.bar)
    for (const p of s.items || []) {
      if (!s.opened.has(productKey(p,folder() || ''))) entries.push(button(productTitle(p),() => openProduct(s,p)))
    }
    popup(anchor,entries)
  }
  function renderHeading(s) {
    const t = s.tab === 0 && !s.listing && s.opened.get(s.chosen)
    if (!t) {
      tabs.hidden = false
      heading.replaceChildren()
      if (s.tab === 0 && s.opened.size) {
        const list = button(trr('打开的'),() => productMenu(s,list),'chevron')
        heading.append(list)
      }
      return
    }
    tabs.hidden = true // 看着一样东西时，这一行让给它的名字；左边的返回能回来
    const title = button(t.p.title,() => productMenu(s,title))
    title.className = 'product-picker'
    title.title = t.p.title
    const arrow = el('span','ico')
    arrow.dataset.icon = 'chevron'
    title.replaceChildren(el('span','',t.p.title),arrow)
    heading.replaceChildren(button(trr('返回'),() => toList(s),'back'),title,t.tools)
    t.tools.querySelector('[data-icon=dots]')?.remove()
    const actions = [...t.tools.querySelectorAll('button.ico')]
    for (const b of actions) b.hidden = false
    const limit = root.clientWidth < 380 ? 1 : root.clientWidth < 460 ? 2 : 3
    if (actions.length > limit) {
      const extra = actions.slice(limit-1)
      for (const b of extra) b.hidden = true
      const more = button(trr('更多'),() => {
        popup(more,extra.map(b => button(b.title,() => b.click())))
      },'dots')
      t.tools.append(more)
    }
  }
  function closeProduct(s,key) {
    const tab = s.opened.get(key)
    if (tab.bar.parentNode === menu) tab.bar.remove()
    tab.box.remove()
    s.opened.delete(key)
    s.recent = s.recent.filter(k => k !== key)
    if (s.chosen === key) {
      s.chosen = s.recent.at(-1)
      if (s.chosen && !s.listing) activate(s,s.chosen)
      else {
        pick(false)
        toList(s)
        s.gallery.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed',false)
        faint(s,0,!s.items?.length)
      }
    }
  }
  function updateProduct(s,t,p) {
    const changed = p.path && t.p.key !== p.key
    t.p = p
    t.tab.textContent = t.tab.title = p.title
    t.tab.setAttribute('aria-label',p.title)
    t.tools.querySelector('[data-icon=back]')?.remove()
    if (p.ord != null) t.tools.prepend(back(s,p))
    if (s === current && opened && s.opened.get(s.chosen) === t && s.tab === 0 && !s.listing) renderHeading(s)
    if (!changed) return
    const selection = document.getSelection()
    const busy = t.area.contains(document.activeElement) || t.area.matches(':active') ||
      (!selection.isCollapsed && (t.area.contains(selection.anchorNode) || t.area.contains(selection.focusNode)))
    if (!t.ready || autoRefresh(t.kind,busy)) reloadProduct(s,t)
    else if (!t.box.querySelector('.product-refresh')) {
      const refresh = button(trr('有新版，点这里刷新'),() => reloadProduct(s,t))
      refresh.className = 'product-refresh'
      t.box.prepend(refresh)
    }
  }
  function reloadProduct(s,t) {
    t.box.querySelector('.product-refresh')?.remove()
    t.ready = false
    t.loading = null
    t.kind = null
    if (opened && current === s && s.tab === 0 && !t.box.hidden) loadProduct(s,t)
  }
  // 网站不许嵌入就直接用浏览器开，不留一片白
  async function visit(url,show) {
    const r = await api('/api/embed?url='+encode(url)).catch(() => null)
    if (r?.ok === false) window.open(url,'_blank','noopener,noreferrer')
    else show()
  }
  function openProduct(s,p) {
    if (!p.path && p.url && !embeddable(p.url)) {
      window.open(p.url,'_blank','noopener,noreferrer')
      return
    }
    const key = productKey(p,folder() || '')
    p = {...p,title:productTitle(p)}
    if (s.opened.has(key)) updateProduct(s,s.opened.get(key),p)
    else {
      const tab = button(p.title,() => activate(s,key))
      tab.title = p.title
      const close = button(trr('关闭 {0}',p.title),() => {
        closeProduct(s,key)
        const next = menu.querySelector('button') || heading.querySelector('button') || s.gallery.querySelector('button')
        next?.focus()
      },'close')
      const bar = row(tab,close), box = el('div','panel-column'), area = el('div','panel-column product-area')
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
        if (p.url) tools.append(button(trr('打开线上版'),() => window.open(p.url,'_blank','noopener,noreferrer'),'outside'))
      }
      box.append(area)
      s.product.append(box)
      s.opened.set(key,{p,tab,bar,box,area,tools})
    }
    if (current !== s) return
    s.listing = false
    if (!opened || s.tab !== 0) {
      s.chosen = key
      show(0)
    } else activate(s,key)
  }
  function activate(s,key,focus = true) {
    if (s.chosen !== key) pick(false)
    s.chosen = key
    const recent = recentTabs(s.recent,key)
    for (const old of s.recent) if (!recent.includes(old)) closeProduct(s,old)
    s.recent = recent
    for (const [k,t] of s.opened) {
      t.box.hidden = k !== key
      t.tab.setAttribute('aria-pressed',k === key)
      if (t.box.hidden) for (const media of t.area.querySelectorAll('audio,video')) media.pause()
    }
    for (const b of s.gallery.querySelectorAll('[data-key]')) b.setAttribute('aria-pressed',b.dataset.key === key)
    faint(s,0,false)
    s.listing = false
    s.product.hidden = false
    renderHeading(s)
    if (menu.matches(':popover-open')) menu.hidePopover()
    if (focus && !tabs.contains(document.activeElement) && !s.opened.get(key).area.contains(document.activeElement)) {
      heading.querySelector('.product-picker')?.focus({preventScroll:true})
    }
    loadProduct(s,s.opened.get(key))
  }
  function loadProduct(s,tab) {
    if (tab.ready || tab.loading?.epoch === epoch) return
    const {p,area} = tab
    area.replaceChildren()
    if (p.kind === 'widget') {
      area.append(widgetNode('/api/items/'+encode(p.item)+'/widget?n='+p.n,{title:p.title,key:p.item+':'+p.n}))
    } else if (!p.path) website(area,p)
    else {
      const version = {epoch}
      tab.loading = version
      request(s,productRequest(p,folder() || ''),area,f => {
        if (!area.isConnected || tab.loading !== version) return
        area.replaceChildren()
        tab.kind = f.text != null && !f.url ? 'text' : f.kind
        preview(s,area,f)
        tab.ready = true
      },e => { if (tab.loading === version) area.replaceChildren(hint(e.message)) }).finally(() => {
        if (tab.loading === version) tab.loading = null
      })
      return
    }
    tab.ready = true
  }
  function website(area,p) {
    const address = field(trr('输入网址'),'url'), frame = el('iframe')
    address.required = true
    const external = button(trr('在浏览器里打开'),() => window.open(frame.src,'_blank','noopener,noreferrer'),'outside')
    const form = el('form','panel-row panel-bar')
    address.value = p.url
    form.onsubmit = e => {
      e.preventDefault()
      let url
      try { url = new URL(address.value) }
      catch { address.setCustomValidity(trr('请填本机地址或 HTTPS 网址。')); address.reportValidity(); return }
      if (embeddable(url)) visit(url.href,() => { frame.src = url.href })
      else if (['https:','http:'].includes(url.protocol)) window.open(url.href,'_blank','noopener,noreferrer')
    }
    address.oninput = () => address.setCustomValidity('')
    form.append(address,external)
    frame.title = p.title
    frame.referrerPolicy = 'no-referrer'
    frame.setAttribute('sandbox','allow-scripts allow-forms allow-same-origin')
    frame.src = p.url
    const help = button(trr('有些网站不许放进来，空白就点这里在浏览器里开'),external.onclick)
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
    if (f.truncated) area.append(hint(trr('只显示开头。')))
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
    } else if (!f.url) area.append(hint(trr('这个文件没法预览。')))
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
    } else area.append(hint(trr('这个文件没法预览。')))
  }
  function table(area,text) {
    const [header,...rows] = csv(text)
    if (!header) { area.append(hint(trr('表里还没有内容。'))); return }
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
    const point = button(trr('指一处，告诉 AI 改哪里'), () => pick(picking?.frame === frame ? false : { frame,origin:run || !f.safe ? origin : 'null',point,path:f.path }),'target')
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
        ask.hidden = true
        point.hidden = !own || !run && !f.safe
        box()
        frame.src = current = url.href
        kept.address = text
        address.setCustomValidity('')
      } catch { address.setCustomValidity(trr('请填本机地址或 HTTPS 网址。')); address.reportValidity() }
    }
    address.oninput = () => address.setCustomValidity('')
    form.onsubmit = e => { e.preventDefault(); load() }
    const widths = el('div','panel-seg'), viewport = el('div','panel-viewport')
    widths.setAttribute('role','group')
    widths.setAttribute('aria-label',trr('按多宽来看'))
    let size = kept.size
    // 面板比要看的宽度窄时，整页等比缩小，看到的还是那个宽度下的排版
    const fit = () => {
      const scale = size ? Math.min(1,viewport.clientWidth/size) : 1
      frame.style.width = size ? size+'px' : '100%'
      frame.style.height = 100/scale+'%'
      frame.style.transform = scale < 1 ? 'scale('+scale+')' : ''
      frame.style.marginInline = scale < 1 ? '0' : 'auto'
    }
    for (const [name,value,icon] of [[trr('跟面板一样宽'),0,'fit'],[trr('手机宽度'),390,'phone'],[trr('平板宽度'),768,'tablet'],[trr('电脑宽度'),1280,'screen']]) {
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
      free.textContent = run ? trr('不再联网和读文件夹') : trr('允许联网和读文件夹')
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
    ask.append(el('span','',trr('这个网页想联网，或者想读文件夹里的别的文件，现在显示的可能不全。来路不明的别放开。')),
      button(trr('放开'),() => trust(true)),button(trr('不用'),() => { kept.quiet = ask.hidden = true },'close'))
    ask.hidden = true
    frame.blocked = () => { if (own && !run && !kept.quiet) ask.hidden = false }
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
  function openWidget(p) {
    if (current) openProduct(current,{...p,kind:'widget',key:p.item+':'+p.n})
  }
  return { session, keydown, finished, link, fileButton, openWidget }
}
