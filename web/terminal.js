import { t as trr } from './i18n.js'

const wait = ms => new Promise(resolve => setTimeout(resolve,ms))

export function events(receive) {
  const decoder = new TextDecoder()
  let pending = ''
  return chunk => {
    pending += decoder.decode(chunk,{stream:true})
    const frames = pending.split(/\r?\n\r?\n/)
    pending = frames.pop()
    for (const frame of frames) {
      const type = frame.match(/^event: *(.*)$/m)?.[1]
      const data = frame.match(/^data: *(.*)$/m)?.[1]
      if (type === 'gap' || type === 'exit') receive(type,Number(data))
      else {
        const id = frame.match(/^id: *(\d+)/m)?.[1]
        if (id && data) receive('output',Number(id),Uint8Array.from(atob(data),c => c.charCodeAt(0)))
      }
    }
  }
}

export function inputQueue(send,active = () => true) {
  let pending = '', busy = false
  async function flush() {
    try {
      while (pending && active()) {
        // JSON 中一个控制字符最多占六字节，切口避开代理对。
        let n = Math.min(10900,pending.length)
        if (n < pending.length && /[\uD800-\uDBFF]/.test(pending[n-1])) n--
        const data = pending.slice(0,n)
        while (active() && await send(data) === 429) await wait(80)
        pending = pending.slice(n)
      }
    } finally { busy = false }
  }
  return data => {
    pending += data
    if (!busy) {
      busy = true
      return wait(12).then(flush)
    }
  }
}

let assets
function load() {
  if (assets) return assets
  const css = document.createElement('link')
  css.rel = 'stylesheet'
  css.href = '/xterm/xterm.css'
  assets = Promise.all([import('./xterm/xterm.mjs'),import('./xterm/addon-fit.mjs'),
    new Promise((resolve,reject) => {
      css.onload = resolve
      css.onerror = reject
      document.head.append(css)
    })]).catch(e => { css.remove(); assets = null; throw e })
  return assets
}

export async function mount(box,thread,attach) {
  const [{Terminal},{FitAddon}] = await load()
  if (!box.isConnected || window.top !== window) return
  const style = getComputedStyle(box)
  const color = name => style.getPropertyValue('--'+name).trim()
  const theme = () => ({background:color('bg'),foreground:color('tx'),cursor:color('tx'),selectionBackground:color('accent')+'66'})
  const term = new Terminal({fontFamily:color('f-mono'),fontSize:Math.round(13*(parseFloat(getComputedStyle(document.documentElement).fontSize)||15)/15),theme:theme()})
  const fit = new FitAddon()
  term.loadAddon(fit)
  box.replaceChildren()
  term.open(box)
  const focus = () => {
    if (!box.clientWidth) return
    fit.fit()
    term.focus()
  }
  focus()
  const colors = new MutationObserver(() => { term.options.theme = theme() })
  colors.observe(document.documentElement,{attributes:true,attributeFilter:['data-style']})
  let paused = false, session, opening = false, disposed = false, timer
  const dimensions = () => ({cols:term.cols,rows:term.rows})
  const observer = new ResizeObserver(() => {
    if (box.clientWidth && box.clientHeight) fit.fit()
  })
  observer.observe(box)
  const base = '/api/shells'
  const headers = {'x-ai-hub':'1'}
  const post = (url,body,extra = {}) => fetch(url,{method:'POST',headers,body:JSON.stringify(body),...extra})
  const early = []
  const local = trr('仅限在这台电脑上使用')
  const ended = () => term.writeln('\r\n'+trr('已结束，按回车重新打开'))
  let connected
  const ready = new Promise(resolve => { connected = resolve })
  async function start() {
    if (opening || session || disposed) return
    opening = true
    try {
      if (attach && !attach.id) return ended()
      const res = attach ? null : await post(base,{thread,...dimensions()})
      const result = attach || await res.json().catch(() => ({}))
      if (res && !res.ok) {
        const message = res.status === 403 ? local : res.status === 409 ? trr('最多同时运行 6 个终端。') : result.message || trr('终端启动失败。')
        throw Error(message)
      }
      const url = base+'/'+result.id+'/'
      const auth = {...headers,'x-shell-key':result.key}
      const abort = new AbortController()
      const close = () => {
        abort.abort()
        if (!attach) post(url+'close',{}, {headers:auth,keepalive:true}).catch(() => {})
      }
      if (disposed || !box.isConnected) return close()
      const active = () => !abort.signal.aborted
      async function send(action,body) {
        try {
          const r = await post(url+action,body,{headers:auth,signal:abort.signal})
          if (!r.ok && ![409,429].includes(r.status)) throw Error()
          return r.status
        } catch {
          if (active()) term.writeln('\r\n'+trr('终端输入失败。'))
        }
      }
      session = {result,abort,active,close, input:inputQueue(data => send('input',{data}),active)}
      for (const data of early.splice(0)) session.input(data)
      if (result.resize) {
        session.resize = async () => {
          while (active() && await send('resize',dimensions()) === 429) await wait(100)
        }
        if (!attach) session.resize()
      }
      let pos = 0
      while (active()) {
        // 后台只留一个输出读者，交接期间原窗口不能抢回连接。
        if (paused) { await wait(100); continue }
        try {
          const res = await fetch(url+'output?after='+pos,{headers:auth,signal:abort.signal})
          if (res.status === 403) break // 后台重启过，旧终端已经没了
          if (!res.ok) throw Error()
          connected(true)
          const parse = events((type,value,bytes) => {
            if (type === 'exit') return abort.abort()
            if (type === 'gap') term.writeln('\r\n'+trr('部分输出已略过。'))
            else term.write(bytes)
            pos = value
          })
          const reader = res.body.getReader()
          while (active()) {
            const {value,done} = await reader.read()
            if (done) break
            parse(value)
          }
        } catch {}
        if (active()) await wait(800)
      }
      if (!disposed) ended()
    } catch (e) {
      if (!disposed) term.writeln('\r\n'+e.message+' '+trr('按回车重试'))
    } finally {
      connected(false)
      early.length = 0
      session = null
      opening = false
    }
  }
  term.onResize(() => {
    clearTimeout(timer)
    timer = setTimeout(() => { if (!attach && !paused) session?.resize?.() },150)
  })
  term.onData(data => {
    if (attach?.id || paused) return
    if (session) session.input(data)
    else if (opening) early.push(data)
    else if (data === '\r') { attach = null; start() }
  })
  term.attachCustomKeyEventHandler(e => {
    if (!e.ctrlKey || e.altKey || e.shiftKey) return true
    if (e.code === 'Backquote' || e.code === 'KeyV') return false
    if (e.code !== 'KeyC' || !term.hasSelection()) return true
    if (e.type === 'keydown') navigator.clipboard.writeText(term.getSelection()).catch(() => {})
    e.preventDefault()
    return false
  })
  box.addEventListener('paste',e => {
    e.preventDefault()
    e.stopPropagation()
    const text = e.clipboardData.getData('text/plain').replace(/[\r\n]+$/,''), lines = text.split(/\r\n|\r|\n/).length
    if (lines > 1 && !term.modes.bracketedPasteMode && !confirm(trr('即将粘贴 {0} 行内容，将逐行直接执行。是否继续？',lines))) return
    term.paste(text)
  },true)
  function dispose(release = false) {
    if (disposed) return
    disposed = true
    clearTimeout(timer)
    if (release === true || attach) session?.abort.abort()
    else session?.close()
    colors.disconnect()
    observer.disconnect()
    term.dispose()
    window.removeEventListener('pagehide',dispose)
  }
  window.addEventListener('pagehide',dispose)
  start()
  return {focus,dispose,ready,
    get handle() { return session?.active() ? session.result : null },
    pause(value) { paused = value },
    accept() {
      if (attach) session?.resize?.()
      attach = null
    },
    get running() { return opening }}
}
