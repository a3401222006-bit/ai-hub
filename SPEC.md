# ai-hub 里程碑 1：只看（规格）

单用户本地软件：把 Claude Code、Codex、Antigravity 的会话放进一个界面看。Node 24，零第三方依赖（node:sqlite、node:http、worker_threads）。
背景和数据格式：`C:/Users/MADAO/claude-config/projects/ai-hub/` 的 DATA-FORMAT.md、FEATURES.md。

## 硬规则
1. 原厂会话文件只读：只能用只读方式打开，任何代码路径都不写、不改名、不删。
2. 只监听 127.0.0.1（默认端口 4777，`AI_HUB_PORT` 可改）。Host 头只接受 `127.0.0.1:<port>` / `localhost:<port>`，否则 403。非 GET 请求要有 `x-ai-hub: 1` 头，且若有 Origin 必须同源，否则 403。不发 CORS 头。静态页带 CSP：`default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'`，并有 `X-Content-Type-Options: nosniff`。静态文件防目录穿越。
3. 数据库默认 `~/.ai-hub/hub.db`（`AI_HUB_HOME` 可改目录；不要放 AppData）。会话来源的家目录可用 `AI_HUB_SOURCE_HOME` 覆盖，测试用。
4. 所有 API 输出的正文先遮密钥（常见形式：sk-…、ghp_/github_pat_、AKIA…、AIza…、xox…、`Bearer …`、JWT、PEM 私钥块）→ `[已遮住]`。库里存原文。

## 导入（在 worker 线程，不卡界面）
- 解析规则照 `reference/validate.mjs`（已用真实会话验证过，不要改变它的归类和去重），拆成 `server/adapters/{claude,codex,antigravity}.mjs`。
- 来源目录：`.claude/projects/**/*.jsonl`；`.codex/sessions/**/*.jsonl`；`.claude/codex-gpt/sessions/**/*.jsonl`（origin=ask_gpt）；`.gemini/antigravity/brain/*/.system_generated/logs/transcript_full.jsonl` 与 `antigravity-cli` 同结构。
- origin：app / ask_gpt / ask_gemini / subagent / scheduled（首条发言以 `<scheduled-task` 开头）。Claude 的 `subagents/` 目录、Codex 的 session_meta.source 为 subagent 时都算 subagent。
- 最近修改的文件先导入。文件可达 125 MB：按块读（≤ 4 MB），不能整个读进内存；按字节找换行；半行留到下次；每块一个事务，同时写 read_offset 和 cursor_state。
- 启动扫描一次，之后 fs.watch（递归）去抖 300ms + 每 30 秒兜底扫描，只读新增部分。
- head_hash = 前 min(4096, 首行长度) 字节的 sha256。文件变小或 head_hash 变了：删掉该 native 的 items/turns 重导，thread 保留（用户改的标题、置顶不丢）。文件没了：state='missing'，内容保留。
- 单个文件出错不影响其他文件；错误计数放进 state。
- 标题：用户改过的不动。Claude 用最后一条 custom-title，其次 ai-title；否则取第一条不以 `<` 开头的用户发言前 40 字（Antigravity 先去掉 `<USER_REQUEST>` 标签）；都没有用“未命名”。
- project = 会话 cwd 的最后一段文件夹名（Claude 记录里的 cwd、Codex 的 session_meta.cwd）；取不到为 null。cwd 存 natives.cwd。
- threads.updated_at = 最新 item 的时间。
- 每个文件有变化时写一条 events（type=thread.updated, thread_id）；events 只留 7 天并更新 meta.events_pruned_to。

## API（JSON，时间 UTC 毫秒）
- `GET /api/state` → `{version, seq, scanning, filesTotal, filesDone, sources:[{provider,origin,files,threads,errors,unknown}]}`
- `GET /api/threads?all=0|1` → `{threads:[{id,title,project,provider,origin,updatedAt,messageCount,pinned,archived}]}`；没有发言的不列；all=0 时不含 origin≠app 和 archived；按 updatedAt 倒序。
- `GET /api/threads/:id/items?before=<ord>&around=<ord>&limit=100` → `{thread, items:[{id,ord,kind,author,text,toolName,toolStatus,toolInput,toolOutput,truncated,createdAt}], hasOlder, hasNewer}`；默认最新一页，items 按 ord 升序；limit ≤ 300。支持 `after=<ord>`。
- `GET /api/items/:id/full` → `{text,toolInput,toolOutput}`，按 raw_offset/output_offset 回原文件取全文；原文件没了返回 410。
- `GET /api/search?q=` → `{results:[{itemId,threadId,ord,title,provider,origin,author,snippet,createdAt}]}`，≤ 50 条；≥3 字用 FTS（用户输入当普通短语，正确转义），更短用 LIKE（转义 % _）。
- `PATCH /api/threads/:id` 体 `{title?,pinned?,archived?}` → 更新后的 thread；体 ≤ 64 KB，字段校验，写 event。
- `GET /api/quotas` → `{quotas:[{provider,pool,usedPct,resetsAt,takenAt}]}` 每个 pool 最新一条。
- `GET /api/events`：SSE。`id:` 用 seq，`event:` 用 type，`data:` 为 `{threadId}`。支持 Last-Event-ID 补发；游标小于 events_pruned_to 时发 `event: resync`。导入进度发 `event: progress`（无 id，不落库）。每 20 秒发注释保活。

## 目录
server/main.mjs（启动、打印网址，不自动开浏览器；`export async function start({port,home,sourceHome})` 返回 `{url,close}` 供测试）、server/http.mjs、server/db.mjs、server/importer.mjs（worker）、server/mask.mjs、server/adapters/*.mjs；web/（界面，由另一方写）；test/。

# 里程碑 2：能聊（规格，2026-12-24）

## 硬规则
1. 每发一句话启动一次原厂命令行，这一轮结束就退出（不留常驻进程，避免原厂 app 里接着聊之后这边拿着旧上下文）。原始会话文件仍只由原厂程序写，总管只读。
2. 全程免确认（用户定）。兜底：每轮改动前后各存一次快照，可一键撤回。快照存不了（文件夹太大、是家目录或盘符根目录、超时）时返回 409 `no_snapshot`，用户确认后带 `force:true` 重发。
3. 快照放 `~/.ai-hub/snapshots/`，用独立的 git 目录，不碰项目自己的 .git。遵守 .gitignore，所以被忽略的文件（.env、node_modules）不在快照里，撤回也不动它们；内嵌的其他 git 仓库同样不在内。不管文件夹以外的改动和联网操作。
4. 同一个文件夹（含上下级）同时只能有一轮在跑，否则 409 `folder_busy`。
5. 撤回只还原这一轮改过的文件；之后又被改过的文件返回 409 `changed_since` 和文件清单，带 `force:true` 才覆盖。撤回前先存一份当前状态。
6. 子进程去掉 CLAUDE*/ANTHROPIC*/CODEX* 等继承来的环境变量；没设代理而本机 7897 端口开着时走 Clash。
7. 只有 origin 为 app / scheduled 的会话能接着聊，其余只读（409 `read_only`）。

## API（非 GET 都要 `x-ai-hub: 1`，错误体 `{error:'代码', message:'中文说明', files?:[]}`，message 可直接给用户看）
- `GET /api/options` → `{providers:[{id:'claude'|'codex'|'antigravity', ok, message, models:[{id,name,efforts:[string]}]}], folders:[{name,cwd}]}`。models 里没有“默认”项，界面自己加（发送时不带 model/effort）。efforts 可能为空数组。首次可能要几秒。
- `POST /api/chats` `{provider,cwd,text,model?,effort?,force?}` → 202 `{threadId,runId}`
- `POST /api/threads/:id/send` `{text,model?,effort?,mode?,force?}` → 202 `{runId, queued?:bool, steered?:bool}`。空闲时直接开始。正在跑时 mode：`steer`（插话，默认）/ `queue`（排队）/ `interrupt`（打断并改做这句）。Antigravity 不支持插话，steer 会变成排队（queued:true）。
- `POST /api/threads/:id/stop` → 200 `{}`，同时清空排队。
- `GET /api/threads/:id/run` → `{canSend, reason, active:null|{runId,startedAt,status:'starting'|'running'|'stopping',live:[{kind:'user'|'text'|'tool',text}],queued:[string]}, runs:[{id,model,effort,status:'done'|'interrupted'|'error',error,startedAt,endedAt,changedFiles:[{status:'A'|'M'|'D',path}],canUndo,undone}]}`，runs 最新在前，≤ 20 条。
- `POST /api/runs/:id/undo` `{force?}` → 200 `{restored:数量, kept:[路径]}`（kept：这一轮新增、但现在被忽略或之前就在磁盘上的，不删）；撤不了时 409 `undo_failed`，文件保持原样
- SSE 新增：`event: live`，data = `{threadId,active}`（active 同上，约每 120ms 最多一次，无 id）；`event: run`，data = `{threadId}`，表示一轮开始或结束，要重取 `/run`。
- 另有 409 `open_elsewhere`：会话正被 Codex 桌面版占着，不能强行继续。
- 会产生 409 且可带 force 重试的代码：`no_snapshot`、`recently_active`（这个会话两分钟内在别处有动静）、`desktop_session`（Antigravity 桌面版的会话，要先关桌面版）、`changed_since`。

## 软件模式
`AI 总管.exe`（launcher/launcher.cs，用 Windows 自带的 csc 编译）：没启动就在后台拉起 node，不出现黑窗口；用 Edge 的应用窗口打开。

# 「AI 之间」（2026-12-24 用户提出）
主页左栏只留用户自己的对话；AI 派给 AI 的活（含子 agent、命令行派的 agy）只在「AI 之间」页面看。
- 对照关系现算，不落库（server/flows.mjs）：①返回里的会话编号 / agentId；②对方第一条发言含派活原文；③命令行派的 agy：派出后 90 秒内开始，且命令里写着那句话；④原厂记录里的上级编号；⑤用脚本派的 agy：那句话原样出现在 10 分钟内 Claude 执行的命令或写的脚本里。只有时间接近、没有原话的不算，留在主页（2026-12-24 复核后定）。从总管里发起的会话永远算用户的。
- `GET /api/threads?mine=1&all=0|1`：mine=1 去掉所有派活；all=1 只再加上定时和已归档。
- `GET /api/flows` → `{flows:[{threadId,title,provider,updatedAt,count,to:[provider|'jev']}]}`，按最近排序；threadId='unlinked' 表示没对上发起会话的（title 已写好说明）。
- `GET /api/flows/:threadId` → `{threadId,title,provider,steps:[step]}`，step = `{id,from,to,label,createdAt,ask,answer,jev,childThreadId,status:'done'|'running'|'error',steps:[step]}`。from/to 是 claude/codex/antigravity/jev；label 如「复核 · gpt-6.2-sol/medium」「子 agent · runner」，可能为空；jev 如 `{verdict:'pass'|'check'|'fail'|'none',text}` 或 null；steps 是对方又派出去的活（可嵌套）；ask/answer 可能为 null，已截到 3000 字。

# 额度
有人开着界面时每 5 分钟、以及每轮结束后，直接问三家命令行（server/quota.mjs，不花额度），存进 quotas 表，SSE 发 `quota`。界面放右上角（用户 2026-12-24：左下角太挤，要可视化）；左下角只在读取会话或出错时出现。
