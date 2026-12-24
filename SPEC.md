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
