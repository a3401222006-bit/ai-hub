import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { open } from '../server/db.mjs'
import { FAKE_SECRET } from './fake-cli.mjs'
import { makeEnv, writeFile, writeLines, startApp, openSse, waitUntil } from './helper.mjs'

const fakeCliPath = fileURLToPath(new URL('./fake-cli.mjs', import.meta.url))

function makeCli(logFile) {
  const extra = logFile ? ['--log', logFile] : []
  return {
    claude: [process.execPath, fakeCliPath, 'claude', ...extra],
    codex: [process.execPath, fakeCliPath, 'codex', ...extra],
    antigravity: [process.execPath, fakeCliPath, 'agy', ...extra],
  }
}

function readLog(logFile) {
  if (!fs.existsSync(logFile)) return []
  return fs
    .readFileSync(logFile, 'utf8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map(l => JSON.parse(l))
}

const post = (app, reqPath, body = {}, headers = {}) =>
  app.req({ method: 'POST', path: reqPath, headers: { 'x-ai-hub': '1', ...headers }, body })

const waitRunDone = (app, threadId, minRuns = 1) =>
  waitUntil(async () => {
    const res = await app.req({ path: `/api/threads/${threadId}/run` })
    if (res.status !== 200) return null
    const data = res.json()
    return data.active === null && data.runs.length >= minRuns ? data : null
  }, { label: `run done (${threadId}, minRuns=${minRuns})` })

const waitActiveText = (app, threadId) =>
  waitUntil(async () => {
    const res = await app.req({ path: `/api/threads/${threadId}/run` })
    if (res.status !== 200) return null
    const data = res.json()
    return data.active?.status === 'running' && data.active.live.some(x => x.kind === 'text') ? data : null
  }, { label: `active text (${threadId})` })


export { fs, path, fileURLToPath, test, assert, open, FAKE_SECRET, makeEnv, writeFile, writeLines, startApp, openSse, waitUntil, fakeCliPath, makeCli, readLog, post, waitRunDone, waitActiveText }
