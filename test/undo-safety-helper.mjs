// 来自 2026-12-24 GPT 复核：撤回不能删错、不能越界、不能停在一半。
import fs from 'node:fs'
import path from 'node:path'
import { spawn, execFileSync } from 'node:child_process'
import test from 'node:test'
import assert from 'node:assert/strict'
import { Snapshots } from '../server/snapshot.mjs'
import { makeEnv, writeFile } from './helper.mjs'

const win = process.platform === 'win32'
async function setup(fn) {
  const env = makeEnv('ai-hub-undo-'), dir = path.join(env.root, 'project')
  fs.mkdirSync(dir)
  try { await fn({ env, dir, snaps: new Snapshots(path.join(env.home, 'snapshots'), env.sourceHome), put: (f, s) => writeFile(path.join(dir, f), s), read: f => fs.readFileSync(path.join(dir, f), 'utf8'), has: f => fs.existsSync(path.join(dir, f)) }) }
  finally { env.cleanup() }
}


export { fs, path, spawn, execFileSync, test, assert, Snapshots, makeEnv, writeFile, win, setup }
