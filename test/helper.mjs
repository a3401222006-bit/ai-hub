import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { start } from '../server/main.mjs'

export function makeEnv(prefix = 'ai-hub-test-') {
  const root = fs.mkdtempSync(path.join(process.platform === 'darwin' ? fs.realpathSync(os.tmpdir()) : os.tmpdir(), prefix)) // Mac 的临时文件夹是个链接
  const home = path.join(root, 'home')
  const sourceHome = path.join(root, 'source')
  fs.mkdirSync(home, { recursive: true })
  fs.mkdirSync(sourceHome, { recursive: true })
  return {
    root,
    home,
    sourceHome,
    cleanup() {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
    },
  }
}

export function writeFile(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, content)
  return filePath
}

export function writeLines(filePath, records) {
  const body = records.map(r => (typeof r === 'string' ? r : JSON.stringify(r))).join('\n') + '\n'
  return writeFile(filePath, body)
}

export function claudePath(sourceHome, projectDir, ...rest) {
  return path.join(sourceHome, '.claude', 'projects', projectDir, ...rest)
}

export function codexPath(sourceHome, ...rest) {
  return path.join(sourceHome, '.codex', 'sessions', ...rest)
}

export function antigravityPath(sourceHome, convId) {
  return path.join(sourceHome, '.gemini', 'antigravity', 'brain', convId, '.system_generated', 'logs', 'transcript_full.jsonl')
}

export async function waitUntil(fn, { timeoutMs = 10_000, intervalMs = 25, label = 'condition' } = {}) {
  const deadline = Date.now() + timeoutMs
  let lastError = null
  while (Date.now() < deadline) {
    try {
      const value = await fn()
      if (value) return value
    } catch (err) {
      lastError = err
    }
    const remaining = deadline - Date.now()
    if (remaining <= 0) break
    await new Promise(resolve => setTimeout(resolve, Math.min(intervalMs, remaining)))
  }
  const suffix = lastError ? ` (last error: ${lastError.message})` : ''
  throw new Error(`Timed out waiting for ${label} after ${timeoutMs}ms${suffix}`)
}

export function rawRequest(port, { method = 'GET', path: reqPath = '/', headers = {}, body, timeoutMs = 10_000 } = {}) {
  return new Promise((resolve, reject) => {
    const isJsonObj = body != null && typeof body !== 'string' && !Buffer.isBuffer(body)
    const payload = body == null ? null : isJsonObj ? JSON.stringify(body) : body
    const finalHeaders = { ...headers }
    const hasHeader = name => Object.keys(finalHeaders).some(k => k.toLowerCase() === name)
    if (!hasHeader('host')) finalHeaders.Host = `127.0.0.1:${port}`
    if (isJsonObj && !hasHeader('content-type')) finalHeaders['Content-Type'] = 'application/json'
    if (payload != null && !hasHeader('content-length')) finalHeaders['Content-Length'] = Buffer.byteLength(payload)

    const req = http.request({ host: '127.0.0.1', port, method, path: reqPath, headers: finalHeaders }, res => {
      const chunks = []
      res.on('data', chunk => chunks.push(chunk))
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8')
        resolve({
          status: res.statusCode,
          headers: res.headers,
          text,
          json() {
            return JSON.parse(text)
          },
        })
      })
    })
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`HTTP timeout: ${method} ${reqPath}`)))
    req.on('error', reject)
    if (payload != null) req.write(payload)
    req.end()
  })
}

export function openSse(port, { headers = {}, timeoutMs = 10_000 } = {}) {
  return new Promise((resolve, reject) => {
    const events = []
    const waiters = []
    let buffer = ''
    let ended = false
    let resRef = null

    const notify = () => {
      for (let i = waiters.length - 1; i >= 0; i--) {
        const w = waiters[i]
        const idx = events.findIndex(w.pred)
        if (idx >= 0) {
          waiters.splice(i, 1)
          clearTimeout(w.timer)
          w.resolve(events.splice(idx, 1)[0])
        }
      }
    }

    const finalHeaders = { Accept: 'text/event-stream', ...headers }
    if (!Object.keys(finalHeaders).some(k => k.toLowerCase() === 'host')) {
      finalHeaders.Host = `127.0.0.1:${port}`
    }

    const req = http.request({ host: '127.0.0.1', port, method: 'GET', path: '/api/events', headers: finalHeaders }, res => {
      resRef = res
      res.on('error', () => {})
      if (res.statusCode !== 200) {
        res.resume()
        return reject(new Error(`Unexpected SSE status: ${res.statusCode}`))
      }
      res.setEncoding('utf8')
      res.on('data', chunk => {
        buffer += chunk.replaceAll('\r\n', '\n')
        while (true) {
          const sep = buffer.indexOf('\n\n')
          if (sep < 0) break
          const raw = buffer.slice(0, sep)
          buffer = buffer.slice(sep + 2)
          const ev = { id: null, event: 'message', data: '' }
          let hasField = false
          for (const line of raw.split('\n')) {
            if (!line || line.startsWith(':')) continue
            hasField = true
            if (line.startsWith('id:')) ev.id = line.replace(/^id: ?/, '')
            else if (line.startsWith('event:')) ev.event = line.replace(/^event: ?/, '')
            else if (line.startsWith('data:')) ev.data += (ev.data ? '\n' : '') + line.replace(/^data: ?/, '')
          }
          if (hasField) {
            events.push(ev)
            notify()
          }
        }
      })
      res.on('end', () => {
        ended = true
        while (waiters.length) {
          const w = waiters.pop()
          clearTimeout(w.timer)
          w.reject(new Error('SSE stream ended before expected event'))
        }
      })
      resolve({
        nextEvent(pred = () => true, waitMs = timeoutMs) {
          const idx = events.findIndex(pred)
          if (idx >= 0) return Promise.resolve(events.splice(idx, 1)[0])
          if (ended) return Promise.reject(new Error('SSE stream already ended'))
          return new Promise((resEv, rejEv) => {
            const entry = { pred, resolve: resEv, reject: rejEv, timer: null }
            entry.timer = setTimeout(() => {
              const wi = waiters.indexOf(entry)
              if (wi >= 0) waiters.splice(wi, 1)
              rejEv(new Error(`Timed out waiting for SSE event after ${waitMs}ms`))
            }, waitMs)
            waiters.push(entry)
          })
        },
        close() {
          ended = true
          while (waiters.length) {
            const w = waiters.pop()
            clearTimeout(w.timer)
          }
          req.destroy()
          resRef?.destroy()
        },
      })
    })

    const connectTimer = setTimeout(() => {
      req.destroy(new Error(`SSE connect timeout after ${timeoutMs}ms`))
    }, timeoutMs)
    req.on('response', () => clearTimeout(connectTimer))
    req.on('error', err => {
      clearTimeout(connectTimer)
      reject(err)
    })
    req.end()
  })
}

export async function startApp(env, { timeoutMs = 10_000, cli } = {}) {
  const srv = await start({ port: 0, home: env.home, sourceHome: env.sourceHome, cli })
  const port = Number(new URL(srv.url).port)
  try {
    const state = await waitUntil(async () => {
      const res = await rawRequest(port, { path: '/api/state', timeoutMs })
      if (res.status !== 200) return null
      const data = res.json()
      return data.scanning === false ? data : null
    }, { timeoutMs, label: 'initial scan completion' })
    return {
      url: srv.url,
      port,
      state,
      req: opts => rawRequest(port, opts),
      close: () => srv.close(),
    }
  } catch (err) {
    await srv.close()
    throw err
  }
}
