import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'
import { randomUUID } from 'node:crypto'

export const FAKE_SECRET = 'sk-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcd'

const rawArgs = process.argv.slice(2)
const provider = rawArgs[0]
let logFile = null
let restArgs = rawArgs.slice(1)
if (restArgs[0] === '--log' && restArgs[1]) {
  logFile = restArgs[1]
  restArgs = restArgs.slice(2)
}

function log(entry) {
  if (!logFile) return
  fs.mkdirSync(path.dirname(logFile), { recursive: true })
  fs.appendFileSync(logFile, JSON.stringify({ provider, ...entry }) + '\n')
}

if (process.argv.includes('mcp') && process.argv.includes('list')) {
  process.stdout.write('[{"name":"node_repl","enabled":true}]')
  process.exit(0)
}
function send(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n')
}

// 测试脚本在临时项目之外，避免被计为项目改动。
function replyFor(text, normal) {
  const goal = text.includes('【目标模式】')
  if (!logFile || !goal && !text.startsWith('只读复核，')) return normal
  const script = logFile + (goal ? '.goal' : '.reviews')
  if (!fs.existsSync(script)) return normal
  const [answer, ...rest] = JSON.parse(fs.readFileSync(script, 'utf8'))
  fs.writeFileSync(script, JSON.stringify(rest))
  if (answer?.touch) doWrite('review')
  return answer?.text ?? answer ?? ''
}

function doWrite(tag) {
  fs.writeFileSync(path.join(process.cwd(), 'a.txt'), `modified by ${tag}\n`)
  fs.writeFileSync(path.join(process.cwd(), 'b.txt'), `created by ${tag}\n`)
}

function waitPathOf(text) {
  text = text.replace(/^【目标模式】[\s\S]*?【目标模式到此】\n\n/, '')
  return text.startsWith('WAIT:') ? text.slice(5).trim() : null
}

if (import.meta.main) {
  // 受限环境里 taskkill 可能失效，给假进程设退出时间。
  if(process.argv.includes('--once')||process.env.HUB_FAKE_ONCE)setTimeout(()=>process.exit(0),1500).unref()
  process.stdout.on('error', () => {})
  if (provider) {
    log({ event: 'start', pid: process.pid, cwd: process.cwd(), args: restArgs })
  }
  if (provider === 'claude' && restArgs.includes('--desktop')) {
    // 假的「放进桌面版」：记下是不是真终端、在哪个文件夹跑的；文件夹里有 desktop-fail 就算失败
    log({ event: 'desktop', args: restArgs, cwd: process.cwd(), tty: !!process.stdout.isTTY })
    process.exit(fs.existsSync('desktop-fail') ? 3 : 0)
  }
  if (provider === 'claude') {
    runClaude()
  } else if (provider === 'codex') {
    runCodex()
  } else if (provider === 'agy' || provider === 'antigravity') {
    runAgy()
  }
}

function runClaude() {
  let session = process.argv[process.argv.indexOf(process.argv.includes('--session-id')?'--session-id':'--resume')+1]
  let active = false
  let timer = null
  let exitCode = 0
  const clear = () => {
    if (timer) {
      clearInterval(timer)
      timer = null
    }
  }
  const emitText = text => {
    send({ type: 'stream_event', event: { type: 'content_block_start', content_block: { type: 'text', text: '' } } })
    send({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text } } })
  }

  const rl = readline.createInterface({ input: process.stdin })
  rl.on('close', () => {
    clear()
    process.exit(exitCode)
  })
  rl.on('line', line => {
    let msg
    try {
      msg = JSON.parse(line)
    } catch {
      return
    }
    if (msg.type === 'control_request' && msg.request?.subtype === 'initialize' && !msg.request.promptSuggestions) {
      return send({ type: 'control_response', response: { subtype: 'success', request_id: msg.request_id, response: { commands: [
        { name: 'compact', description: 'Free up context', argumentHint: '<instructions>' }, { name: 'code-review', description: 'Review the diff', argumentHint: '' },
        { name: 'clear', description: 'Start over', argumentHint: '' }, { name: '__inner', description: '', argumentHint: '' }, { name: 'pdf', description: 'Work with PDF files', argumentHint: '' }] } } })
    }
    if (msg.type === 'control_request' && msg.request?.subtype === 'interrupt') {
      clear()
      active = false
      log({ event: 'interrupt' })
      send({ type: 'result', subtype: 'interrupted', is_error: true, result: 'interrupted' })
      return
    }
    if (msg.type === 'control_response') {
      log({ event: 'decision', response: msg.response })
      emitText('answered')
      send({ type: 'result', subtype: 'success', result: 'done' })
      return
    }
    if (msg.type !== 'user') return
    const text = (msg.message?.content ?? []).map(c => c.text ?? '').join('')
    log({ event: active ? 'steer' : 'prompt', text, session })

    if (text.includes('PLAN_ME')) {
      const input = { plan: '第一步：改 a.txt' }
      send({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'p1', name: 'ExitPlanMode', input }] } })
      send({ type: 'control_request', request_id: 'plan', request: { subtype: 'can_use_tool', tool_name: 'ExitPlanMode', input } })
      return
    }
    if (text.includes('APPROVE_ME')) {
      send({ type: 'control_request', request_id: 'check', request: { subtype: 'can_use_tool', tool_name: text.includes('ASK_QUESTION') ? 'AskUserQuestion' : 'Bash', input: { command: 'echo <hello>' } } })
      return
    }
    if (active) {
      emitText(`steered:${text}`)
      if (!text.startsWith('只读复核，') && text.includes('WRITE')) doWrite('claude')
      if (text.includes('FINISH')) {
        clear()
        active = false
        send({ type: 'result', subtype: 'success', is_error: false, result: 'done' })
      }
      return
    }

    if (text.includes('CRASH')) {
      fs.writeSync(2, 'fake claude crash: boom\n')
      process.exit(1)
    }
    if (text.includes('FAIL')) {
      exitCode = 1
      send({ type: 'result', subtype: 'error', is_error: true, result: 'fake claude fail: simulated failure' })
      return
    }
    if (text.includes('SECRET')) {
      emitText(`token: ${FAKE_SECRET} end `)
    }
    if (!text.startsWith('只读复核，') && text.includes('WRITE')) {
      send({
        type: 'assistant',
        message: {
          role: 'assistant',
          content: [{ type: 'tool_use', id: 'tu1', name: 'Write', input: { file_path: 'b.txt' } }],
        },
      })
      doWrite('claude')
    }
    const waitPath = waitPathOf(text)
    if (waitPath) {
      active = true
      emitText('waiting')
      timer = setInterval(() => {
        if (fs.existsSync(waitPath)) {
          clear()
          active = false
          send({ type: 'result', subtype: 'success', is_error: false, result: 'done' })
        }
      }, 20)
      return
    }
    if (text.includes('SLOW')) {
      active = true
      emitText('slow-start')
      timer = setInterval(() => {
        send({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: '.' } } })
      }, 40)
      return
    }
    emitText(replyFor(text, `claude-ok:${text}`))
    send({ type: 'result', subtype: 'success', is_error: false, result: 'done' })
  })
}

function runCodex() {
  const desktop = logFile && fs.existsSync(logFile + '.desktop')
  let clientId, experimental
  let threadId = null
  let activeTurnId = null
  let timer = null
  const clear = () => {
    if (timer) {
      clearInterval(timer)
      timer = null
    }
  }
  const reply = (id, result) => send({ jsonrpc: '2.0', id, result })
  const replyErr = (id, message) => send({ jsonrpc: '2.0', id, error: { code: -32000, message } })
  const notify = (method, params) => send({ jsonrpc: '2.0', method, params })
  const completeTurn = (turnId, status, error) => {
    clear()
    activeTurnId = null
    notify('turn/completed', {
      threadId,
      turn: { id: turnId, status, ...(error ? { error: { message: error } } : {}) },
    })
  }

  const rl = readline.createInterface({ input: process.stdin })
  rl.on('close', () => {
    clear()
    process.exit(0)
  })
  rl.on('line', line => {
    let msg
    try {
      msg = JSON.parse(line)
    } catch {
      return
    }
    if (msg.id === 'check') {
      log({ event: 'decision', response: msg.result })
      completeTurn(activeTurnId, 'completed')
      return
    }
    const { id, method, params = {} } = msg
    if (method === 'initialize') {
      experimental = params.capabilities?.experimentalApi
      if (process.env.FAKE_HANG && fs.existsSync(process.env.FAKE_HANG)) return
      return reply(id, { userAgent: 'fake-codex' })
    }
    if (method === 'initialized') return
    if (method === 'skills/list') return reply(id, { data: [{ cwd: params.cwds[0], skills: [{ name: 'documents', description: 'Word files', enabled: true }, { name: 'off', description: '', enabled: false }] }] })
    if (method === 'model/list') {
      return reply(id, {
        data: [
          {
            model: 'gpt-5',
            displayName: 'GPT-5',
            hidden: false,
            supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'high' }],
          },
        ],
      })
    }
    if (method === 'thread/start' || method === 'thread/resume') log({ event: 'sandbox', params })
    if (method === 'thread/start') {
      threadId = randomUUID()
      const fakePath = path.join(os.tmpdir(), 'fake-codex', `rollout-2026-12-24T00-00-00-${threadId}.jsonl`)
      return reply(id, { model: 'fake-model', thread: { id: threadId, path: fakePath } })
    }
    if (method === 'thread/resume') {
      if (desktop) return replyErr(id, 'thread already has an active writer')
      threadId = params.threadId || randomUUID()
      const fakePath = path.join(os.tmpdir(), 'fake-codex', `rollout-2026-12-24T00-00-00-${threadId}.jsonl`)
      return reply(id, { model: 'fake-model', thread: { id: threadId, path: fakePath } })
    }
    if (method === 'thread/queue/add' && experimental) {
      clientId = params.clientUserMessageId
      log({ event: 'add', params })
      return reply(id, { queuedSubmission: { id: 'q' } })
    }
    if (method === 'thread/queue/delete') {
      log({ event: 'delete', params })
      const deleted = !fs.existsSync(logFile + '.race')
      if (!deleted) {
        const event = payload => JSON.stringify({ type: 'event_msg', payload }) + '\n'
        fs.appendFileSync(logFile + '.desktop', event({ type: 'item_completed', turn_id: 't', item: { type: 'UserMessage', client_id: clientId } }) +
          event({ type: 'task_complete', turn_id: 't', last_agent_message: '接到了' }))
      }
      return reply(id, { deleted })
    }
    if (method === 'turn/steer') {
      const text = (params.input ?? []).map(x => x.text ?? '').join('')
      log({ event: 'steer', text })
      if (!activeTurnId || (params.expectedTurnId && params.expectedTurnId !== activeTurnId)) {
        return replyErr(id, 'no active turn')
      }
      reply(id, {})
      notify('item/agentMessage/delta', { threadId, itemId: 'm1', delta: `steered:${text}` })
      if (!text.startsWith('只读复核，') && text.includes('WRITE')) doWrite('codex')
      if (text.includes('FINISH')) completeTurn(activeTurnId, 'completed')
      return
    }
    if (params?.model === 'bad-model') return replyErr(id, 'no such model')
    if (method === 'turn/interrupt') {
      log({ event: 'interrupt' })
      const tid = activeTurnId || params.turnId
      reply(id, {})
      if (tid) completeTurn(tid, 'interrupted')
      return
    }
    if (method === 'thread/compact/start') {
      const turnId = `turn-${randomUUID().slice(0, 8)}`
      log({ event: 'compact', threadId: params.threadId })
      activeTurnId = turnId
      reply(id, {})
      setTimeout(() => {
        notify('turn/started', { threadId, turn: { id: turnId } })
        notify('item/started', { threadId, turnId, item: { type: 'contextCompaction', id: 'c1' } })
        completeTurn(turnId, 'completed')
      }, 30)
      return
    }
    if (method === 'turn/start') {
      const text = (params.input ?? []).map(x => x.text ?? '').join('')
      const turnId = `turn-${randomUUID().slice(0, 8)}`
      activeTurnId = turnId
      log({ event: 'prompt', text, mode: params.collaborationMode })
      reply(id, { turn: { id: turnId } })
      notify('turn/started', { threadId, turn: { id: turnId } })
      if (text.includes('PLAN_ME')) notify('item/plan/delta', { threadId, turnId, itemId: 'plan', delta: '第一步：改 a.txt' })
      if (text.includes('APPROVE_ME')) {
        send({ jsonrpc: '2.0', id: 'check', method: 'item/commandExecution/requestApproval', params: { threadId, turnId, command: 'echo <hello>' } })
        return
      }
      if (text.startsWith('只读复核，') && fs.existsSync(logFile + '.hold')) {
        notify('item/agentMessage/delta', { threadId, itemId: 'm1', delta: 'waiting' })
        return
      }

      if (text.includes('SILENT')) return // 一个字不答，等人打断
      if (text.includes('CRASH')) {
        setTimeout(() => {
          fs.writeSync(2, 'fake codex crash: boom\n')
          process.exit(1)
        }, 30)
        return
      }
      if (text.includes('FAIL')) {
        setImmediate(() => completeTurn(turnId, 'failed', 'fake codex fail: simulated failure'))
        return
      }
      if (text.includes('SECRET')) {
        notify('item/agentMessage/delta', { threadId, itemId: 'm1', delta: `token: ${FAKE_SECRET} end ` })
      }
      if (!text.startsWith('只读复核，') && text.includes('WRITE')) {
        notify('item/started', { threadId, item: { type: 'fileChange', changes: [{ path: 'a.txt' }, { path: 'b.txt' }] } })
        doWrite('codex')
      }
      const waitPath = waitPathOf(text)
      if (waitPath) {
        notify('item/agentMessage/delta', { threadId, itemId: 'm1', delta: 'waiting' })
        timer = setInterval(() => {
          if (fs.existsSync(waitPath)) completeTurn(turnId, 'completed')
        }, 20)
        return
      }
      if (text.includes('SLOW')) {
        notify('item/agentMessage/delta', { threadId, itemId: 'm1', delta: 'slow-start' })
        timer = setInterval(() => {
          notify('item/agentMessage/delta', { threadId, itemId: 'm1', delta: '.' })
        }, 40)
        return
      }
      notify('item/agentMessage/delta', { threadId, itemId: 'm1', delta: replyFor(text, `codex-ok:${text}`) })
      setImmediate(() => completeTurn(turnId, 'completed'))
      return
    }
    if (id != null) replyErr(id, `unsupported method: ${method}`)
  })
}

function runAgy() {
  if (restArgs[0] === 'models') {
    process.stdout.write('gemini-pro\tGemini Pro\n')
    process.exit(0)
  }

  let sessionId = null
  let promptReqId = null
  let timer = null
  const clear = () => {
    if (timer) {
      clearInterval(timer)
      timer = null
    }
  }
  const reply = (id, result) => send({ jsonrpc: '2.0', id, result })
  const replyErr = (id, message) => send({ jsonrpc: '2.0', id, error: { code: -32000, message } })
  const emitChunk = text =>
    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: { sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } },
    })

  const rl = readline.createInterface({ input: process.stdin })
  rl.on('close', () => {
    clear()
    process.exit(0)
  })
  rl.on('line', line => {
    let msg
    try {
      msg = JSON.parse(line)
    } catch {
      return
    }
    const { id, method, params = {} } = msg
    if (method === 'initialize') {
      return reply(id, { protocolVersion: 1 })
    }
    if (msg.id === 'permission-check' && msg.result) { log({ event: 'permission', result: msg.result }); return }
    if (method === 'session/new') {
      sessionId = randomUUID()
      if (process.env.HUB_FAKE_BRAIN) { // 像真的 agy 一样，记录落在它用的那个数据文件夹里
        const app = restArgs.includes('--app-data-dir') ? restArgs[restArgs.indexOf('--app-data-dir') + 1] : 'antigravity-cli'
        const dir = path.join(process.env.HUB_FAKE_BRAIN, '.gemini', app, 'brain', sessionId, '.system_generated', 'logs')
        fs.mkdirSync(dir, { recursive: true })
        fs.writeFileSync(path.join(dir, 'transcript_full.jsonl'), '')
      }
      send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId, update: { sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'goal', description: 'Run until done' }, { name: 'schedule', description: '' }] } } })
      return reply(id, { sessionId })
    }
    if (method === 'session/load') {
      sessionId = params.sessionId || randomUUID()
      return reply(id, {})
    }
    if (method === 'session/set_mode') { log({ event: 'mode', params }); return reply(id, {}) }
    if (method === 'session/set_model') {
      if (params.modelId === 'bad-model') return send({ jsonrpc: '2.0', id, error: { code: -1, message: 'no such model' } })
      return reply(id, {})
    }
    if (method === 'session/list') {
      return reply(id, { sessions: [] })
    }
    if (method === 'session/cancel') {
      log({ event: 'interrupt' })
      clear()
      if (promptReqId != null) {
        const reqId = promptReqId
        promptReqId = null
        reply(reqId, { stopReason: 'cancelled' })
      }
      return
    }
    if (method === 'session/prompt') {
      const text = (params.prompt ?? []).map(x => x.text ?? '').join('')
      promptReqId = id
      log({ event: 'prompt', text })

      if (text.startsWith('只读复核，')) {
        send({ jsonrpc: '2.0', id: 'permission-check', method: 'session/request_permission',
          params: { options: [{ kind: 'allow_once', optionId: 'yes' }, { kind: 'reject_once', optionId: 'no' }] } })
        promptReqId = null
        return setTimeout(() => reply(id, { stopReason: 'cancelled' }), 50) // 真的 agy 被拒后就是这样，一个字不写
      }
      if (text.startsWith('命令不能运行。')) { emitChunk(replyFor('只读复核，', '')); promptReqId = null; return reply(id, { stopReason: 'end_turn' }) }
      if (text.includes('CRASH')) {
        fs.writeSync(2, 'fake agy crash: boom\n')
        process.exit(1)
      }
      if (text.includes('FAIL')) {
        promptReqId = null
        return replyErr(id, 'fake agy fail: simulated failure')
      }
      if (text.includes('SECRET')) {
        emitChunk(`token: ${FAKE_SECRET} end `)
      }
      if (!text.startsWith('只读复核，') && text.includes('WRITE')) {
        send({
          jsonrpc: '2.0',
          method: 'session/update',
          params: { sessionId, update: { sessionUpdate: 'tool_call', title: 'Write' } },
        })
        doWrite('agy')
      }
      const waitPath = waitPathOf(text)
      if (waitPath) {
        emitChunk('waiting')
        timer = setInterval(() => {
          if (fs.existsSync(waitPath)) {
            clear()
            if (promptReqId != null) {
              const reqId = promptReqId
              promptReqId = null
              reply(reqId, { stopReason: 'end_turn' })
            }
          }
        }, 20)
        return
      }
      if (text.includes('SLOW')) {
        emitChunk('slow-start')
        timer = setInterval(() => {
          emitChunk('.')
        }, 40)
        return
      }
      emitChunk(replyFor(text, `agy-ok:${text}`))
      promptReqId = null
      return reply(id, { stopReason: 'end_turn' })
    }
    if (id != null) replyErr(id, `unsupported method: ${method}`)
  })
}
