import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {execFileSync} from 'node:child_process'
import {Worktrees} from '../server/worktrees.mjs'
import {Chat} from '../server/chat.mjs'
import {open,uid} from '../server/db.mjs'
import {makeEnv,waitUntil} from './helper.mjs'
import {folderKey} from '../server/snapshot.mjs'

const run=(cwd,...args)=>execFileSync('git',['-c','user.name=test','-c','user.email=test@example.org','-c','core.hooksPath='+path.join(cwd,'no-hooks'),...args],{cwd,stdio:'pipe',encoding:'utf8'}).trim()

export { test, assert, fs, path, execFileSync, Worktrees, Chat, open, uid, makeEnv, waitUntil, folderKey, run }
