# ai-hub 里程碑 1：只看（规格）

单用户本地软件：把 Claude Code、Codex、Antigravity 的会话放进一个界面看。Node 24，零第三方依赖（node:sqlite、node:http、worker_threads）。
三家会话文件的格式见 `reference/validate.mjs` 和 `server/adapters/`。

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
- `GET /api/threads/:id/items?before=<ord>&around=<ord>&limit=100`（打开会话时界面先取 20 条，不够两屏自动补，往上滚再补） → `{thread, items:[{id,ord,kind,author,text,toolName,toolStatus,toolInput,toolOutput,truncated,createdAt}], hasOlder, hasNewer}`；默认最新一页，items 按 ord 升序；limit ≤ 300。支持 `after=<ord>`。
- `GET /api/items/:id/full` → `{text,toolInput,toolOutput}`，按 raw_offset/output_offset 回原文件取全文；原文件没了返回 410。
- `GET /api/search?q=&provider=&offset=` → `{results:[{itemId,threadId,ord,title,provider,origin,author,snippet,createdAt,hits}],next,rest}`。≥3 字用 FTS（普通短语），更短按字面匹配。按会话取最近一处，先按可选的 AI 筛选（群聊看成员），每页最多 50 个会话，`next` 是下页的 offset，末页为 null，筛选时首页的 `rest` 是其他 AI 命中的会话数。面板正文先列 4 个会话，点击「显示更多」或选中后回车每次再列 4 个；会话内仍可单独展开其余匹配。
- `PATCH /api/threads/:id` 体 `{title?,pinned?,archived?}` → 更新后的 thread；体 ≤ 64 KB，字段校验，写 event。
- `GET /api/quotas` → `{quotas:[{provider,pool,usedPct,resetsAt,takenAt}]}` 每个 pool 最新一条。
- `GET /api/events`：SSE。`id:` 用 seq，`event:` 用 type，`data:` 为 `{threadId}`。支持 Last-Event-ID 补发；游标小于 events_pruned_to 时发 `event: resync`。导入进度发 `event: progress`（无 id，不落库）。每 20 秒发注释保活。

## 目录
server/main.mjs（启动、打印网址，不自动开浏览器；`export async function start({port,home,sourceHome})` 返回 `{url,close}` 供测试）、server/http.mjs、server/db.mjs、server/importer.mjs（worker）、server/mask.mjs、server/adapters/*.mjs；web/（界面，由另一方写）；test/。

# 里程碑 2：能聊（规格，2026-12-24）

## 硬规则
1. 每发一句话启动一次原厂命令行，这一轮结束就退出（不留常驻进程，避免原厂 app 里接着聊之后这边拿着旧上下文）。原始会话文件仍只由原厂程序写，总管只读。
2. 单聊和群聊都按会话权限执行，默认改文件、跑命令前先问（见「AI 权限」）。每轮改动前后各存一次快照，可一键撤回。快照存不了（文件夹太大、是家目录或盘符根目录、超时）时返回 409 `no_snapshot`，用户确认后带 `force:true` 重发。
3. 快照放 `~/.ai-hub/snapshots/`，用独立的 git 目录，不碰项目自己的 .git。遵守 .gitignore，所以被忽略的文件（.env、node_modules）不在快照里，撤回也不动它们；内嵌的其他 git 仓库同样不在内。不管文件夹以外的改动和联网操作。
4. 同一个文件夹（含上下级）同时只能有一轮在跑，否则 409 `folder_busy`。
5. 撤回只还原这一轮改过的文件；之后又被改过的文件返回 409 `changed_since` 和文件清单，带 `force:true` 才覆盖。撤回前先存一份当前状态。
6. 子进程去掉 CLAUDE*/ANTHROPIC*/CODEX* 等继承来的环境变量；没设代理而本机 7897 端口开着时走 Clash。
7. 只有 origin 为 app / scheduled 的会话能接着聊，其余只读（409 `read_only`）。

## API（非 GET 都要 `x-ai-hub: 1`，错误体 `{error:'代码', message:'中文说明', files?:[]}`，message 可直接给用户看）
- `GET /api/options` → `{providers:[{id:'claude'|'codex'|'antigravity', ok, message, models:[{id,name,efforts:[string]}]}], folders:[{name,cwd}]}`。models 里没有“默认”项，界面自己加（发送时不带 model/effort）。efforts 可能为空数组。首次可能要几秒。
- `POST /api/chats` `{provider?,grp?,cwd,text,permission?,model?,effort?,force?}` → 202 `{threadId,runId}`。单聊指定 provider，群聊指定 grp。
- `POST /api/threads/:id/send` `{text,model?,effort?,mode?,force?}` → 202 `{runId, queued?:bool, steered?:bool}`。空闲时直接开始。正在跑时 mode：`steer`（插话，默认）/ `queue`（排队）/ `interrupt`（打断并改做这句）。Antigravity 不支持插话，steer 会变成排队（queued:true）。
- `POST /api/threads/:id/stop` → 200 `{}`，同时清空排队。
- `GET /api/threads/:id/run` → `{canSend, reason, active:null|{runId,startedAt,status:'starting'|'running'|'stopping',live:[{kind:'user'|'text'|'tool',text}],queued:[string]}, runs:[{id,model,effort,status:'done'|'interrupted'|'error',error,startedAt,endedAt,changedFiles:[{status:'A'|'M'|'D',path}],canUndo,undone}]}`，runs 最新在前，≤ 20 条。
- `POST /api/runs/:id/undo` `{force?}` → 200 `{restored:数量, kept:[路径]}`（kept：这一轮新增、但现在被忽略或之前就在磁盘上的，不删）；撤不了时 409 `undo_failed`，文件保持原样
- `POST /api/runs/:id/revert` `{path, part?:{oldStart,oldCount,newStart,newCount}, back?:true, force?}`：只退回这一轮里的一个文件或其中一小段，`back` 是放回去。`part` 照抄 diff 接口给的 `parts`。记在 `reverts` 表（删轮次时跟着删）；下次发话时在交接里告诉 AI 退回了哪些、又放回了哪些（各最多列 30 条）。
- SSE 新增：`event: live`，data = `{threadId,active}`（active 同上，约每 120ms 最多一次，无 id）；`event: run`，data = `{threadId}`，表示一轮开始或结束，要重取 `/run`。
- GPT 会话被 ChatGPT 应用占用时，普通发送排队交给应用，用那边的模型和权限。90 秒没接就尝试撤回，接走后要到应用里停止。只读、复核或版本不支持排队时返回 409 `open_elsewhere`。
- 会产生 409 且可带 force 重试的代码：`no_snapshot`、`recently_active`（两分钟内别处有动静，GPT 放行，Claude 只在还没答完时拦，接着聊会补回分叉漏掉的对话；反方向由 Claude 设置里的 UserPromptSubmit 钩子 `server/recall.mjs` 在桌面版发话前补，不装也不影响总管）、`desktop_session`（Antigravity 桌面版的会话：桌面版正开着，并且这个会话在我们上一轮之后被别处写过、或从没在总管里聊过，才要先关桌面版；没开不报，查不出开没开按开着算）、`changed_since`。

## 软件模式
`GluB.exe`（launcher/launcher.cs，用 Windows 自带的 csc 编译）：没启动就在后台拉起 node，不出现黑窗口；用 Edge 的应用窗口打开。

# 「AI 之间」（2026-12-24 用户提出）
主页左栏只留用户自己的对话；AI 派给 AI 的活（含子 agent、命令行派的 agy）只在「AI 之间」页面看。
- 对照关系现算，不落库（server/flows.mjs）：①返回里的会话编号 / agentId；②对方第一条发言含派活原文；③命令行派的 agy：派出后 90 秒内开始，且命令里写着那句话；④原厂记录里的上级编号；⑤用脚本派的 agy：那句话原样出现在 10 分钟内 Claude 执行的命令或写的脚本里。只有时间接近、没有原话的不算，留在主页（2026-12-24 复核后定）。从总管里发起的会话永远算用户的。
- `GET /api/threads?mine=1&all=0|1`：mine=1 去掉所有派活；all=1 只再加上定时和已归档。
- `GET /api/flows` → `{flows:[{threadId,title,provider,updatedAt,count,to:[provider|'jev']}]}`，按最近排序；threadId='unlinked' 表示没对上发起会话的（title 已写好说明）。
- `GET /api/flows/:threadId` → `{threadId,title,provider,steps:[step]}`，step = `{id,from,to,label,createdAt,ask,answer,jev,childThreadId,status:'done'|'running'|'error',steps:[step]}`。from/to 是 claude/codex/antigravity/jev；label 如「复核 · gpt-6.2-sol/medium」「子 agent · runner」，可能为空；jev 如 `{verdict:'pass'|'check'|'fail'|'none',text}` 或 null；steps 是对方又派出去的活（可嵌套）；ask/answer 可能为 null，已截到 3000 字。

# 额度
演示或测试可设 `AI_HUB_ONLY=claude,codex`，逗号分隔，未列出的 AI 按没装处理。`/api/quotas` 和 `/api/options` 的 `members` 按 Claude、GPT、Gemini 排列，全没装时列出三家供报到。

有人开着界面时每 5 分钟、以及每轮结束后，只问已安装的命令行（server/quota.mjs，不花额度），存进 quotas 表，SSE 发 `quota`。界面放右上角（用户 2026-12-24：左下角太挤，要可视化）；左下角只在读取会话或出错时出现。自动选档、GPT 猜下一句、选复核人、群聊自动接力和定时任务都取 5 小时和每周窗口各自最新有效读数中的较大值。已过重置时间的窗口不算，没数据不拦。

# 里程碑 3：设置、风格、自动选档、自检、快照期限（2026-12-24）

## 设置
存在 `<AI_HUB_HOME>/settings.json`（缩进 2 格，人能直接看；不放密钥）。只存和默认不同的项。文件坏了：改名留底为 `settings.bad.json`，用默认值，不能让后台起不来。写入用临时文件再改名。
- `GET /api/settings` → `{settings:{…全部项的当前值}, defaults:{…}, jevKey:bool}`（只说有没有 key，绝不返回 key）
- `PATCH /api/settings` 体 `{项:值,…}` → 同上；有不认识的项或值不对就 400 `bad_request` 且一项都不改；值为 null 表示恢复默认。成功后 SSE 发 `event: settings`，data=`{}`。
| 项 | 取值（默认在前） |
|---|---|
| style | 现在的名单看 `web/settings.js` 的 styles；删掉的旧名字在 `server/settings.mjs` 的 renamed 里换成最像的 |
| fontSize | normal, small, large, xlarge |
| density | comfy, compact |
| sendKey | enter, ctrl-enter |
| busyMode | steer, queue, interrupt（AI 正忙时发送的默认方式） |
| autoPick | true, false（新选择器的默认是不是「自动」） |
| claudePick | `fixed`（自动选档时 Claude 固定 Opus / medium，不分类、不降档；用户 2026-12-29 定）/ `auto`（按难度） |
| lowQuota | 70（50–95 的整数：额度条变黄、自动选档开始降档的线） |
| snapshotDays | 30（0=一直留，或 1–365 的整数） |

## 自动选模型和强度（server/auto.mjs）
- `POST /api/chats` 和 `send` 可带 `auto:true`（带了就忽略 model/effort）。在 launch() 里、存快照之前判断，排队的话轮到它时才判断。插话不判断。
- 分类用 model-triage（`~/.agents/skills/model-triage/scripts/router.mjs`，`MODEL_TRIAGE_ROUTER` 可改路径，动态 import）的 `classifyWithJev`，再用它的 `triage()`；超时 8 秒。发出去的只有用户这句话（密码、密钥、认证头、长随机串先遮掉，比界面上的 mask() 更严，最多 6000 字），不带标题、文件和历史。key 只从环境变量 TYPESAFE_API_KEY 取。
- Codex：triage() 的 model/effort。Gemini：geminiTier()（返回 null 时用 gemini-4-neon-high）。Claude 用本项目自己的表，分五档：haiku（无强度）→ sonnet/medium → opus/medium → opus/high → opus/xhigh；难度 <1、<2、<2.8、<3.5、其余；安全等级 ≥1.6 保底 opus/high；kindConfidence 或 difficultyConfidence <0.5 用 opus/medium（保底照样生效）。不用 fable。
- 选出的模型不在 `list(id)` 的结果里时，不传 model/effort，用默认。
- 同一会话里只升不降（换模型会让上文缓存失效，更费额度）：拿同一会话里最近一轮 runs 的 model/effort 在本家档位表里的位置比较，比它低就沿用它；不在表里就按新判断。不到 12 个字的话（「继续」「好」）如果上一轮在表里，就直接沿用，不去问 Jev。
- 额度：这一家有效窗口的最高用量≥ lowQuota 且安全等级 <1.6 时，最终结果降一档（已是最低就不动）；这条优先于「只升不降」；短句沿用时也降，但上一轮已经降过就不再降。
- Jev 用不了（没 key、超时、地区限制）时由 GPT 判断（用户 2026-12-25 定）：模型和问法同 model-triage 的 codex 分类器，不留会话，最多等 30 秒，等待时能停止；Jev 失败后 10 分钟内直接走 GPT；GPT 5 小时用量 ≥ lowQuota 时不用它判断。
- 都判断不了（或没装 model-triage）：有上一轮就沿用，没有就用默认模型，不能因此发不出话。
- 结果写进 runs.pick（新列，数据库升到 user_version 4）：JSON `{reason:'大白话中文一句，如「难度 2.1，普通写代码」「额度已用 82%，降一档」'}`；手动选的为 null。`/run` 的 runs[] 和 active 都带 `model`、`effort`、`pick`。
- 测试用注入：`start({cli, classify})`，classify(text)→分类结果。

## 启动自检（server/health.mjs）
`GET /api/health`（要 `x-ai-hub: 1`，和 options 一样）→ `{checkedAt, items:[{id:'claude'|'codex'|'antigravity'|'git'|'jev', name, state:'ok'|'warn'|'bad', version, loggedIn, message, fix}]}`；结果缓存 10 分钟，`?fresh=1` 重查；同时来的请求共用一次检查。
- 三家：找得到命令行 → `--version` → 登录：`claude auth status`（JSON 的 loggedIn，不输出里面的邮箱等）、`codex login status`（退出码 0）、`agy usage`（退出码 0 且有输出）。每条命令 20 秒超时，三家并行。（`agy usage` 实测要 10–25 秒，给 60 秒。）
- 版本和上次记下的不同（meta 表 `cli_version:<id>`）→ warn，说明「从 x 变成 y，聊天不正常时先怀疑它」；24 小时内一直显示，之后算正常。没装、没登录 → bad，fix 写要用户在自己终端里跑的那一条命令。三家 AI 的 `loggedIn` 分别用 true、false、null 表示登录已确认、明确未登录、无法确认。报到只在 true 时显示已就绪（包括版本变更的 warn）。已找到工具但登录检查超时或出错 → warn，说明暂时无法确认并可重新检查。
- git 没有 → bad（存不了快照、不能撤回）；没有 TYPESAFE_API_KEY → warn（自动选档用不了）。有 key 时真问一次 Jev：它按地区限制（HTTP 451），连不上 → warn，写清原因。不想办法绕地区限制。

## 快照期限
启动 1 分钟后和之后每 24 小时清一次（snapshotDays=0 不清）。结束时间早于期限的 runs：before_ref/after_ref 置空（记录留着，界面显示不能撤回）。然后逐个影子仓库处理：该文件夹没有任何留着的 ref，且仓库里没有期限内的动静 → 删整个 `<sha1>.git`；否则给留着的每个 ref 的 tree 建 `refs/keep/<ref>`，删掉多余的 refs/keep 和 `outside/*.json`（只删超过期限的），再 `git prune --expire=<期限天数>.days.ago`。
- 只能动 `<AI_HUB_HOME>/snapshots/` 里 `^[0-9a-f]{40}\.git$` 的真实文件夹（不跟链接）。清理某个文件夹时要占用它的锁，正在跑就跳过、下次再清。项目文件夹已经不在了也要能清（从 runs.cwd 算 sha1 时不能用 realpath 报错中断；对不上的仓库按它自己最近的修改时间判断）。清理失败只写日志，不影响聊天。

## 界面
- 左上角的深浅按钮换成「设置」。设置是 main 里的一整页（和「AI 之间」同样的进出方式），改了马上生效，没有保存按钮；保存失败要显示并退回原值。分四块：外观（10 种风格的小预览图、字号、疏密）、聊天（发送键、忙时发送、默认自动选档并说明会把那句话发给 Jev）、额度和快照（提醒线、快照保留天数）、自检（五项状态、版本、怎么修，「重新检查」按钮）。
- 开着界面时自检有 bad，在左下角状态区显示一行，点了进设置页的自检；warn 不打扰。
- 模型下拉第一项「自动」（value `auto`），第二项「默认模型」。autoPick 决定没手动选过时停在哪一项；选了「自动」就隐藏强度。每轮结束后显示用的模型和理由，正在跑时也显示。
- 风格只改颜色、圆角、字体、边框，不改布局。三家各自的字体在所有风格里都保留。风格写在 `web/themes.css`，色值取自 `claude-config/projects/ai-hub/mockup/index.html`（不要 arwes / Win98 / 新粗野）。
- 为免闪一下旧颜色，风格另存一份在 localStorage，页面加载最早的时候用上（CSP 不许内联脚本，用单独的小文件）。

# 里程碑 4：第一期收尾（2026-12-25）
- **上下文用量**：`GET /api/threads/:id/items` 的 thread 里加 `context:{used,limit}|null`，取该会话最近一条 context_used 不为空的 turns；limit 可能为 null（Claude 的记录里没有上限）。会话顶部显示：有上限时「上下文 63%」加小条，≥70% 变黄、≥90% 变红；没上限时只写「上下文 12.3 万」，不猜百分比。两种都有悬停说明（具体数字）。没有数据就不显示。
- **自己压缩**：上下文小卡片里有「压缩对话」，等于替用户单独发一句 `/compact`，不动打字框里的草稿，也不带走选好的决定。Claude 自己认这个命令；Codex 改调 `thread/compact/start`（回包没有轮号，从 `turn/started` 里认），算一轮，能停。带了别的话（`/compact 只留结论`）对 Codex 就是普通一句。正在答时按钮点不了；群聊、Gemini 和自己加的 AI 不显示；会话开在 ChatGPT 应用里时提示到那边压。
- **导出**：`GET /api/threads/:id/export?format=md|json`，要 `x-ai-hub: 1`。界面用 fetch 取回再存成文件（Blob 下载）。md：标题、AI、项目、导出时间，然后按顺序写发言（谁、时间、原文）；工具调用只写一行「运行命令：…」，不带输出；思考和系统提示不写。json：thread 加全部 items（字段同 items 接口）。正文照样过 mask()，工具内容用库里截断过的。大会话分批读库，不能一次占住后台很久；文件名由标题生成，去掉 Windows 不许的字符和保留名，最长 60 字。
- **标签**：用已有的 threads.tags（JSON 数组）。`PATCH /api/threads/:id` 接受 `tags:[字符串]`：去首尾空格、去重、去空，每个 ≤ 20 字，最多 8 个，不合规就 400。threads 列表和 thread 都带 `tags`。会话顶部「标签」按钮打开小编辑框（回车加、点叉删）；左栏会话下显示标签；筛选区有标签时多一行标签按钮（按使用次数，最多 12 个，单选可取消），和按 AI 筛选叠加。
- **撤回更早的轮次**：每轮记录里（现在的「前几轮用的模型」改叫「前几轮」）对 canUndo 的轮次给「撤回」按钮，显示改了几个文件；沿用现有接口，之后改过的文件照旧提示 changed_since 再确认。

# 里程碑 5（第二期第一版）：执行 → 复核、全部停止、等你处理（2026-12-25）
Claude、Gemini 各出方案后合并。后面几版：换 AI + 角色 → 受限互派 → 群聊。

## 复核流程（server/review.mjs，表 reviews，user_version 5）
- 触发：① 一轮正常结束后，点「请别的 AI 复核」；② 设置 `autoReview`（默认关，输入框旁也有开关），只对 app 会话里改了文件且正常结束、没有排队的话的一轮生效。对同一会话同时只有一个复核在进行。
- 谁来复核：设置 `reviewer` = `auto`（默认）/ claude / codex / antigravity。auto 顺序：执行者 claude → codex、antigravity；codex → claude、antigravity；antigravity → codex、claude。有效窗口的最高用量 ≥ lowQuota 的跳过（没有额度数据算可用）；没装的跳过。都不行就不复核，状态 needs_you，说明原因。指定的那家等于执行者、没装或额度不够时也按 auto 换，并写明原因。模型：codex `gpt-6.2-sol`/medium，claude `opus`/medium，antigravity `gemini-4-neon-high`；列表里没有就用默认模型。
- 材料（过 mask，不给历史）：用户原话、执行者最后的回答（各截 8000 字）、改动清单、快照之间的文本 diff（最多 40000 字，二进制只列名字，截断要写明）。第 2 次复核接着同一个复核会话，只给执行者的新回答和新 diff。为此 runs 加 `text`、`answer` 两列（旧记录为空时取会话里对应的发言）。
- 只读：claude 用 `--tools Read,Grep,Glob` 且不免确认；codex 用 `sandbox:'read-only'`，Windows 上给命令行加 `--enable prefer_mxc`（不加沙箱起不来）；antigravity 不带 `--dangerously-skip-permissions`，并用 `session/set_mode` 切到 `plan`（只去掉免确认不够，实测仍会直接写文件；切不成算启动失败），权限请求一律拒绝（选 reject 类选项，没有就 cancelled）。兜底：复核前后照常存快照，期间文件有变动就记 `touched:true`、转 needs_you 并列出文件，**不自动还原**（多半是用户自己在别处改的，2026-12-25 复核后定）；要撤回就到复核会话里撤回那一轮。
- 主次（2026-12-28）：每条问题行首标【主要】（不改会出错、丢数据、不安全、没做到用户要的）或【次要】。只有次要的写 `【结论：小问题】`，直接算 passed，不再打回去改，界面写「复核通过，有 n 个小问题」并给「让它改小问题」（改一次，不再复核；之后又聊过别的就不提了）。写了小问题却列了主要的，按要改算。第 2 次复核只看主要问题改好没有。
- 结论：要求最后一行只写 `【结论：通过】`、`【结论：小问题】`、`【结论：要改】` 或 `【结论：要用户定】`。从最后 5 个非空行里认，容忍空格、半角冒号、加粗；认不出或出现不止一种 → needs_you，不重问。
- 要改：把意见作为下一条消息发回原会话，开头固定 `【复核意见 · GPT · 第 1 次】`（界面据此显示成「GPT 的复核意见」，不当成用户说的话），并说明「不同意就讲理由，别照单全收」。执行者改完（正常结束）自动再复核一次。**复核最多 2 次**，第 2 次仍要改 → needs_you。
- 手动触发也走同样流程。
- 用户在原会话说话 → 立刻停掉复核，状态 stopped，用户的话照常处理。用户按停止、执行者出错、被打断、复核启动失败或出错 → 结束流程（stopped 或 error），不自动重试，已改的文件不动（仍可撤回）。总管重启时，进行中的复核记为 error。
- 复核会话 origin 为 `review`：不进主页列表，只能看，重新导入后 origin 不变；在「AI 之间」里挂在原会话下，label「复核 · 第 n 次」，发回意见这一步也看得出来。

## API
- `POST /api/runs/:id/review` → 202 `{reviewId}`；只接受该会话最后一轮，且空闲；否则 409 + 中文说明。
- `POST /api/threads/:id/review/stop` → 200。`POST /api/reviews/:id/resolve` `{action:'accept'|'fix'}` → 就这样（标记已处理）/ 让它按意见改（再发回一次，改完不再自动复核）。只对 needs_you 有效；`minor>0` 的 passed 也能 fix。
- `GET /api/threads/:id/run` 加 `review:null|{id,status:'reviewing'|'fixing'|'passed'|'needs_you'|'stopped'|'error',round,reviewer,opinion,note,touched,threadId(复核会话)}`（最近一个）。变化时发 SSE `run`。
- `POST /api/stop-all` → `{stopped:数量}`：停掉所有正在跑的（含启动中、复核、修改），清空排队，复核流程一起结束。
- `GET /api/inbox` → `{items:[{threadId,title,provider,kind:'needs_you'|'error'|'done',text,at}]}`：没处理的 needs_you；从总管发起、最后一轮出错或做完、结束后还没看过的会话。每个会话最多一条，按 needs_you、error、done 再按时间排。用户自己停的不算。复核进行中不算 done。
- `POST /api/threads/:id/seen` → 200。看过的时间存表 `seen`；升级时已有的会话都算看过。

## 界面
- 复核状态是会话末尾的一行：「GPT 正在复核…」「GPT 挑出问题，Claude 正在改」「复核通过」「复核了 2 次还有分歧，要你定」，点开看意见原文，能跳到复核会话。needs_you 时给「就这样」「让它按意见改」，或直接打字。
- 左栏顶部「等你处理」带数字，没有就不显示；点开是清单，点一条打开会话。打开会话、并且窗口在前台时才算看过；正在看的会话做完不进清单。
- 有东西在跑时，顶部出现「全部停止」，点一下就停，不用二次确认，停完提示停了几个。
- 设置里加「协作」：自动复核开关、谁来复核。

## 运行日志
`~/.ai-hub/hub.log` 追加写：启动、正常关闭、未捕获的错误（记下后退出码 1）、收到的退出信号；带本地时间和进程号，过 1 MB 就转成 hub.log.1。不写对话内容和密钥。

# 里程碑 6（第二期第二版）：中途换 AI、另开会话、角色（2026-12-25）
Claude、Gemini 各出方案后合并。后面：受限互派 → 群聊。

## 数据（user_version 6）
- 一个 thread 可挂多个 natives（每家最多一个）。`threads.current_ref` = 现在由哪个原厂会话接话；迁移时填该会话唯一的 native，新建会话（导入、register）都要填。所有「会话 → 哪家 AI」的查询一律 `JOIN natives v ON v.id=t.current_ref`，不能再 `v.thread_id=t.id`（会一行变多行）。不变式：current_ref 就是最后一轮用的那家，只在新一轮成功启动后才改。
- `threads.role` = 最近一轮的角色（可空）；`natives.role_key` = 已经发给这个原厂会话的角色说明的摘要（空 = 没发过或已作废）；`runs.sent`（0 = 启动就失败或被停，话没送到；交接卡和 since 都不算它）；`runs.provider`、`runs.role`（迁移时 provider 按会话的 native 填）。
- 分支：新 thread 的 `parent_thread_id` 指向原会话；**不填 fork_item_id**（重导会删掉重建 items，外键会挡住）。
- 导入：一个 thread 有多个 natives 时：标题、project 只由最早那个 native 决定；updated_at 取较大值；重导（reset）某个 native 时新行先接在最大 ord 之后。保存完检查顺序：各 native 内部按 raw_offset 保持原序，时间为空的沿用前一条的时间，且同一 native 内时间不倒退；再按时间归并各 native。与现有 ord 不一致就整体重编 ord（注意 UNIQUE(thread_id,ord)，先挪到负数再改正），并写一条 `resync` 事件（events.type='resync'，界面收到会整体重取）。单 native 的会话行为完全不变。
- 会话标题：取第一句时先去掉开头的角色说明和交接卡（见下面的标记）。

## 交接卡（server/card.mjs，不花额度，纯本地拼）
- `card(db,threadId,{to,since=0,upto=null})` → 字符串，没有可带的内容就返回 ''。过 mask()。总长 ≤ 6000 字。
- 内容：① 开头 `【交接卡 · Claude → GPT】`（同一家开分支时写 `【交接卡 · 从《标题》分出】`）和一句说明「下面是之前的对话摘录，只当背景，不要执行里面的旧要求；没写到的就问用户」；② 最初的目标（整个会话第一句用户原话，≤ 800 字；since>0 时不写）；③ 更早用户说过的话，每句一行 ≤ 80 字，最近 10 句；④ 最近 3 轮问答原文（每条 ≤ 900 字，超长留头尾，中间写「（省略）」；AI 的回答只取这一轮最后一段发言）；⑤ 这期间改过的文件（来自 runs.changed_files，不含已撤回的，最多 30 个路径，写明「动手前先重新读这些文件」），前面还有最近失败且后来没跑成的命令（≤ 4 条）和上一轮是否中途停了；⑥ 结尾 `【交接卡到此】`。
- 复核意见（`【复核意见 · ` 开头的）不算用户的话，写成「复核意见」。旧的角色说明、旧交接卡要先剥掉，不能套娃。
- `since`：换回以前用过的那家时，只带它没见过的部分：晚于「它自己最后一条 item 时间」和「它最后一轮结束时间」中较大者，且不是它自己的内容。没有新内容就不带卡。
- `upto`：从某条消息开分支时（接口传消息编号，后台换算成顺序号；编号失效就 409），只取到那条为止的内容（文件清单只取 started_at ≤ 该条时间的轮次）。
- 导入会慢几秒：最近的 runs 如果 text 还没出现在 items 里，用 runs.text / runs.answer 补上。

## 换 AI 和角色（server/chat.mjs）
- `POST /api/threads/:id/send` 加可选 `provider`、`role`（`decide|do|advise|review|自建角色 id|null`；不传 = 不变，null = 取消角色）。provider 与当前不同 = 原地换：该会话已有那家的 native 就续它（带增量卡），没有就新开一个 native 挂在同一 thread（带整卡）。会话正在跑时换 AI 或换角色 → 409 `switch_busy`「等这一轮做完（或先停止）再换。」；复核在跑时照旧先停复核。启动失败 → current_ref、role、role_key 都不变，新插的空 native 删掉。启动了但一个字没答就出错或被停（没有排队的话）→ 同样退回原来那家，runs.sent=0，前情下次照带。
- `POST /api/chats` 加可选 `role`。
- `POST /api/threads/:id/branch` `{provider,text,model?,effort?,auto?,role?,upto?,force?}` → 202 `{threadId,runId}`，文件夹用原会话的；原会话只能看（派活、子 agent、文件已不在）也可以开分支。
  - **完整带走**（2027-01-01）：Claude 接 Claude、停在一轮回答的末尾、原文件没压缩过、不超过 32 MB、逐行核对得上时，用原厂的 `--resume 原会话 --fork-session --resume-session-at 消息 --session-id 新编号`，新会话带着到那里为止的全部内容；编号由总管指定（等 CLI 自己报编号行不通：它收到第一句才报）。其他情况带摘要。`GET …/card?branch=1` 多回 `native`、`reason`、`version`；发 `version` 时，原会话变了回 409。
- `GET /api/threads/:id/card?provider=codex[&branch=1][&upto=消息编号]` → `{text}`，给界面预览。
- 发给 AI 的正文 = 角色说明（需要时）+ 交接卡（需要时）+ 用户原话；`runs.text`、live、自动选档只用用户原话。
- 角色说明格式：`【角色 · 军师】\n说明\n【角色说明到此】\n\n`；只在这个原厂会话没发过、或说明改过时发一次；取消角色时发一次 `【角色 · 无】\n之前的角色说明不再适用。\n【角色说明到此】\n\n`。
- 角色设了 readOnly 就用三家的只读方式启动（和复核同一套），但不走复核的「文件变了」逻辑；排队的话沿用同一轮的角色和只读；复核后「按意见改」沿用那一轮的角色。
- `GET /api/threads/:id/run`：runs 每条和 active 都加 `provider`、`role`。thread 对象（列表、items）加 `role`、`parent:{id,title}|null`、`providers:[这个会话里用过的家]`；`context` 只算当前这家。
- 只能选装了命令行的 AI；角色配置的模型不在列表里就用默认模型（界面负责）。

## 角色设置
设置键 `roles`：`{decide,do,advise,review}`，每个都是 `{provider,model,effort,prompt,readOnly}`。四个角色默认的 provider、model、effort 都是空字符串。可选已知的 AI；不指定 AI 时模型和强度都必须留空。说明最多 2000 字，review 固定只读。PATCH 整个 roles 一起存。已有设置照旧生效。
- decide 拍板：不只读，「你负责拍板：先弄清目标，再给一个明确的决定和理由，说明放弃了什么。涉及钱、目标、内容取舍的问用户。」
- do 执行：不只读，「你负责执行：按要求做完，不扩大范围。做完贴出验收命令和输出原文，没做到的直说。」
- advise 军师：只读，「你是军师：出主意、找漏洞、说风险和更简单的做法。只看不改。」
- review 复核：只读，「你负责复核：找真会出错的地方，每条给证据（文件和行号）。没问题就直说，别凑数。」
自动复核选中的那家正好等于 review 角色的 provider 时，用这个角色的模型和强度；谁来复核仍由 `reviewer` 设置定。

## 界面
- 输入栏最左加「谁来答」下拉：两组「角色」（执行 · GPT …）和「AI」（Claude / GPT / Gemini）。选角色 = 填好那家的模型和强度，之后可再改。正在跑时不能换（禁用，悬停说明）。新会话页也用它，和「选 AI」按钮联动（点按钮换 AI 时保留没有指定 AI 的角色）。
- 选的和当前不同那家时**先不发**，输入框上方出一条：「下一句起由 GPT 接着答，会带上前面的摘要。」［看摘要］［改成另开会话］［取消］。看摘要用弹窗显示交接卡原文。
- 会话顶部按钮「另开会话」，每条消息悬停（手机上常显）有「从这里另开」：弹窗里选谁来答、写第一句、可展开看摘要，按钮「创建并打开」。只能看的会话也有。分出来的会话顶部有「来自：《标题》」可点回去。
- 会话里交接卡和角色说明不当成用户的话显示：开头折叠成一行「换成 GPT 接着答 · 看摘要」「角色：军师」，后面才是用户原话。每轮小字「用了 …」前加上是谁（多家或有角色时）。
- 左栏和顶部显示当前那家。设置页「协作」里加四个角色的编辑（AI、模型、强度、说明、只读），带「恢复默认」。

## 里程碑 7：请帮忙（受限互派）、通知、找回没发出的话、贴图

### 请帮忙
AI 答完一轮时，最后一个非空行写成 `【请帮忙：军师】一句问题`（可叫任一未删除的角色），总管就去问对应角色的那家，再把答案发回原会话，让它接着做完。

护栏（一条都不能少）：
- 设置 `delegate`，默认 false。关着时不告诉 AI 有这回事，标记也只当普通文字。
- 被请的一律只读启动，不管角色设置怎么写；它写的标记不认（只有一层）。
- 用户每发一句，最多请一次；答案发回后的那一轮再写标记也不认。
- 只认用户自己的会话（origin='app' 或已接着聊的会话），被停止、出错、有排队的话、用户中途插话的轮次不认。
- 对方就是自己这家时，按复核的顺序换另一家；没装或额度到了提醒线就不请，状态写明原因，不发回、不重试。
- 停止键一次停掉两边；总管中途退出，按复核同样的办法收尾。
- 问题 ≤ 2000 字；发给对方的材料：用户原话 ≤ 8000、提问方回答 ≤ 8000、问题；发回的答案 ≤ 8000。都先遮盖密钥。

实现：复用 reviews 表和 Reviews 的占位、停止、恢复。reviews 加列 `kind TEXT NOT NULL DEFAULT 'review'`（'help'）、`question TEXT`、`role TEXT`，升到 user_version 7。状态沿用：reviewing=正在问、fixing=正在发回、passed=完成、needs_you/error/stopped。
- 告诉 AI：开着时，角色说明后面接一段固定文字（怎么写标记、只在真需要第二意见时用、一次一个问题）；没有角色时用名字「普通」。照旧只在变了时发一次；关掉后发一次「不再适用」。复核和被请的会话不发。
- 发回的正文：`【帮忙结果 · Gemini · 军师】\n…\n【帮忙结果到此】\n\n按它的意见接着做完，不同意就说明理由。`；交接卡里不算用户的话。
- 答案发回后的那轮改了文件而且开着自动复核 → 正常触发复核。
- 流程图多一种步骤「请帮忙」，标出谁问谁、问题；会话底部状态行写「正在请 Gemini（军师）帮忙…」。

### 通知
设置 `notify`，默认 false，打开时向浏览器要权限；被拒就把开关退回去并说明。做完、出错、要你定时弹一次；自己停的不弹；窗口在前台并且正看着那个会话时不弹。同一轮只弹一次（tag=轮次编号）。点通知 → 聚焦窗口并打开会话。窗口标题前面写待处理数。

### 找回没发出的话
runs 加列 `unsent TEXT`（JSON 数组，没有就空）。所有「排队的话没有发出」的地方都记进去，界面上给「放回输入框」：接在现有草稿后面，不覆盖，每句之间空一行；放回后清掉。
出错且那家额度 ≥ 99% 时，写「额度用完了，大约 HH:MM 恢复」，并给「换一家接着做」（只切到换 AI 状态，不自动发）。

### 贴图
输入框粘贴或拖入图片（PNG/JPEG/WebP/GIF，按文件头判断，单张 ≤ 10 MB，一次 ≤ 6 张）。POST /api/attachments 收原始字节，存 `~/.ai-hub/attachments/<uid>.<ext>`，返回编号；发送时 body 带 `images:[编号]`。只许用编号，路径由后台拼。
实测（2026-12-25）：GPT、Gemini 只读时能读工作文件夹外的图，Claude 只读时不能。所以按各家原生方式发：Claude 用 base64 图片块，Codex 用 localImage，agy 把路径写进正文 `【图片】\n路径\n【图片到此】`。按快照保留天数清理。

## 里程碑 8：群聊
Claude、Gemini 各出方案后合并（2026-12-26）。群聊就是一条普通对话加一张成员表：每家在里面各有一个原厂会话，轮到谁就换到谁，用交接卡补上它没看到的话。不另造一套会话。

### 谁来答
- 没 @ 人：主持人答。@ 一个：那家直接答，不经过主持人。@ 几个：按出现的先后一个个答，后面的看得到前面说的。
- 认的写法：`@Claude`、`@GPT`、`@Gemini`（大小写不管，前后不能紧贴字母、数字、点、斜杠，免得把邮箱、包名当成点名；代码块里的不算）。点了不在群里或没装的，不发出去，写明原因，话留在输入框。
- 同一时间只有一家在跑（同一个文件夹会改文件）。

### AI 叫人
- 回答的最后一个非空行整行写成 `【@GPT】一句话交代` 才算；正文里提到名字不算。只认群里别的成员，不能叫自己。
- 被叫的答完就把话交回用户，不自动回到主持人；它自己也可以再叫人。
- 用户每发一句，AI 之间最多接力 3 次。第 3 棒的正文里写明「这是最后一次接力，请直接收尾」；它还写就不认，对话末尾写「已接力 3 次，等你说话」。
- 用户一次 @ 了几个人时，这一串里 AI 写的标记不认。
- 对方额度到提醒线（lowQuota）或没装：不接力，写明原因，等用户。用户自己 @ 的不拦。
- 出错、被停止、用户中途插过话的轮次，标记不认。

### 做法
- 库升到 user_version 8：threads 加 `grp TEXT`（JSON：{"members":["claude","codex"],"host":"claude"}，不是群聊就空）；runs 加 `relay TEXT`（JSON：{"n":第几次接力,"from":谁叫的,"multi":是否用户点了几个人}，不是就空）。每句最多 3 次要从库里或排队项里算，不靠内存计数。
- 接力和「@ 几个」都走现有的排队：排队项多带 `to`（给谁）、`relay`。一轮答完接下一项时，`to` 和现在不是同一家就按换 AI 的办法起：找它在这条对话里的会话，没有就新建；交接卡从它上次发言之后算起。
- 排队里分两种：用户说的话、自动接力。用户发新话（不管插话、排队还是打断）就清掉还没开始的自动接力和「@ 几个」里没轮到的，并按新话决定谁答。插话只在「正在答的就是该答的那家」时用，否则改成排队。停止清掉全部。自动接力和没轮到的不算「没发出的话」；用户自己排的话照旧能找回。
- 被叫时发的正文：`【群里 · Claude 叫你】\n它交代的那句\n【交代到此】`，前面照旧带交接卡。遮盖、截断（2000 字）、防伪造结束标记照「请帮忙」。交接卡里不当成用户的话。
- 群规：第一次轮到某家时发一次（群里有谁、谁主持、怎么叫人、没必要别叫、不要客套），成员或主持人变了才重发。和角色说明用同一套 role_key 办法。
- 群聊里不自动复核、不「请帮忙」；手动复核照旧能点。
- 新群和已有群都在打字框下选权限。新群沿用新会话默认权限，存进 `threads.permission`。群聊不提供「计划」，遇到 plan 存 read。旧群的 ask 继续有效，无需迁移。
- 首轮、续聊、多人点名、AI 接力和排队的插话都在每一棒开始时取当前权限，预热与发送用同一档。审批卡写明是哪家在问。拒绝只拒这次操作，答完仍可接力。等审批时不报太久没动静，停止会撤掉待批卡并取消后续接力。

### 界面
- 新会话页：「谁来答」多一项「群聊」，选了就出现已装的几家勾选（默认全选，至少两家）和主持人（默认 Claude）。
- 头部成员条：`Claude（主持） · GPT · Gemini`，正在答的亮一个点。点开可以增减成员、换主持人；有人在答时不能改。移出不删记录。
- 输入框提示写明发给谁：`发给 Claude（主持），打 @ 可以点别人`。打 @ 弹出成员，方向键加回车或点一下选中；手机宽度下多一个 @ 按钮。群聊里不显示「谁来答」。
- 每条回答用各家字体和颜色；接力来的上面一行淡字「Claude 叫了 GPT」。底部状态写「GPT 正在答（接力 1/3）」。
- 左栏群聊条目显示成员简称。
- 不做：单聊变群聊、@全体、几家同时答、群里单独配角色和模型、自定义次数、同一家进群两次。

# 里程碑 9：日常手感（2026-12-26，依据 claude-config `projects/ai-hub/界面对比-2026-12-26.md`）

## 第一批（只动 web/）
1. **草稿和位置**：localStorage 键 `hub:drafts`（JSON，draftKey → {text,picked,model,effort,…选择}，只存能序列化的选择，不存图、不存错误提示）、`hub:thread`（正在看的会话 id）、`hub:cwd`（上次真的发出新会话的文件夹）。打字存盘延迟 300 毫秒，离开页面（pagehide）立刻存；文字空且没有选择就删这一条；发送成功后草稿照原逻辑清掉，盘上也要清；最多留 50 条最近的；localStorage 坏了、满了、不可用都不能影响使用。启动后恢复：上次在看的会话还在就打开（在「新会话」页离开的就回新会话页），已不存在就停在空白页，不弹错误。恢复不抢用户已经点开的东西。新会话的文件夹默认填 `hub:cwd`。
2. **左栏状态**：一行一个状态，优先级 运行中 > 要你定 > 出了错 > 做完没看。运行中沿用呼吸点；要你定是「!」小圆标；出错是红色点；做完没看是实心点并加粗标题。用 /api/inbox 现成的 items（threadId、kind），不加接口。颜色用现有主题变量，10 种风格都看得清；每种都有 title 和给读屏的文字，不只靠颜色。标记不进列表的 sig，和 running 一样单独对一遍；搜索结果里的行也有。正在看的会话看过后消失（沿用 markSeen）。
3. **复制**：每条 AI 回答和用户的话有「复制」（复制原始 markdown，用户的话去掉角色说明、交接卡这些总管加的前缀）；每个代码块右上角有「复制」（只有代码本身）。平时淡，悬停或键盘聚焦时清楚；点了变「已复制」1.5 秒再变回，失败写「没复制成」。正在生成的回答不加整条复制，也不能因为加按钮让每次刷新重画或闪动、让代码块里的选中丢失。复制按钮的字不能混进选中文字和复制内容。
4. **快捷键**（一个 document 级 keydown；输入法组字中、e.repeat、e.defaultPrevented 时都不管）：
   - Esc：没有打开的 dialog / 弹层（额度详情、点名菜单），焦点不在别的输入框，且消息框是空的（没有字也没有图）、停止按钮可见可用 → 等于点「停止」。焦点在消息框里也适用。搜索框里按 Esc 是清空搜索并回到消息框。
   - Ctrl/⌘+K：聚焦并全选搜索框（窄窗口先回到列表）。搜索框里 ↓ 进列表，列表里 ↑↓ 移动，回车打开。
   - Ctrl/⌘+Shift+O：新会话。Alt+↑ / Alt+↓：按左栏现在的顺序打开上一个 / 下一个会话。
   - 有 dialog 打开时，除 Esc 的原生关闭外都不响应。
   - 停止按钮可见时，它的 title 写「Esc」；搜索框占位写「搜索会话和内容（Ctrl+K）」，新会话按钮 title 写快捷键。
5. 输入框里的「自动复核」改成「自动复核（所有会话）」，title 说明在设置里也能改。
6. **工具名**：常见内部名补成大白话；外接工具按来源归类（用浏览器、写文档…），认不出的英文名统一叫「其他工具」（展开那一条时能看到原名）。摘要里相同的名字照旧合并计数；工具组里有出错的，摘要末尾加「（有出错）」并用错误色。

## 第二批：设置页重排（只动 web/）
仍是一页到底，改了马上存，保存队列和失败恢复的逻辑不动。
- **布局**：宽 ≥760 时左边一列小目录（六个分类，点了滚到那节，滚动时当前那节高亮），窄屏不显示目录。顶部一个过滤框「找设置」：按名称、说明、选项文字过滤，没有匹配的节整节藏起，「高级」里有匹配就自动展开，清空后恢复原样；没有结果写「没有找到」。
- **分类和顺序**（名称 → 键）：
  1. 外观：风格 style（小图去掉圆点，描边表示选中，仍是可用键盘操作的单选）、字号 fontSize、间距 density
  2. 聊天：按哪个键发送 sendKey、AI 忙时再发一句 busyMode、「做完、出错、等我决定时通知我」notify（旁边「发一条试试」：没权限先要权限，成功弹一条，失败用现有的提示文字）、「快捷键」按钮（弹出一张小表，只看不改）
  3. 模型和额度：新的一句怎么选模型 autoPick（按难度自动 / 用各家默认）、额度用到多少提醒 lowQuota（数字，后面跟 %）、〔高级〕四个角色 roles
  4. 协作：改了文件自动请别家复核 autoReview、谁来复核 reviewer、让 AI 自己找别家帮忙 delegate
  5. 改动和撤回：一行说明「AI 改文件、跑命令不会问你；每轮前后自动存一份，文件改动可以撤回。.gitignore 里排除的文件、文件夹以外的改动和联网操作撤不回；文件夹太大存不了时会提示。」、〔高级〕撤回能保留几天 snapshotDays（0 表示一直留）
  6. 自检：全部正常时合成一行「N 项都正常」（可展开看明细），有问题的直接列出来
- **控件**：两三个短选项用分段按钮（radio 组，方向键可切换），开/关用开关（checkbox，role=switch），选项长的继续用下拉。每项一行：左边名称和一句说明，右边控件；窄屏上下排。
- **说明按当前选中的写后果**：busyMode 插话「直接加进它正在做的这一轮。Gemini 不支持，会改成排队。」/ 排队「等它做完这一轮再发。」/ 打断「停下现在这一轮，马上做新的。」；sendKey 写另一种组合是换行；lowQuota「到这条线，额度条变黄，自动选的档降一档，也不再自动请这一家帮忙。」；autoPick、delegate、autoReview、snapshotDays 沿用现有说明的意思。
- **已改 · 恢复默认**：值和后台返回的 defaults 不同时，那一行出现「恢复默认」小按钮，点了 PATCH 该键为 null（save 要支持 null：界面先按默认值显示）。角色是整个 roles 一项，每个角色保留自己的「恢复默认」。页面最底「全部恢复默认」：先确认（原生 dialog，说清楚只动设置、不动会话），一次 PATCH 全部键为 null。
- 从别处点「自检」直达仍然可用；设置在别的窗口被改了，这里跟着变；正在输入的数字和说明不被打断。

## 第三批：顶部和新会话页（只动 web/）
- **顶部一行**：额度条挪到标题栏右端，和标题同一行；没有会话标题时（新会话、设置、AI 之间、空白页）仍在右上角同一位置，切换时不跳动。「全部停止」和提示照旧能看到。宽度不够时先把额度收成「圆点 + 百分比」，再省略标题；1280 和 700 宽都只占一行，标题至少看得到 6 个字。额度详情弹层照旧。
- **「⋯」菜单**：置顶、改名、标签、导出、归档收进去；留在外面的只有上下文、另开会话、派活（及群成员、上级会话、回到流程图这些有才出现的）。菜单：点外面或 Esc 关，方向键可走，关了焦点回按钮，Esc 只关菜单不停止任务（canStop 的 popup 要算上它）。已置顶时写「取消置顶」。
- **改名**：点「改名」后标题原地变输入框，Enter 或失焦保存，Esc 取消，空的不保存；去掉 prompt()；保存失败在页面里提示，不用 alert()。
- **新会话页只留一处选 AI**：新会话时输入框里的「谁来答」藏起来；四个大按钮下面加一行小字按钮「按角色」：拍板、执行、军师、复核（选了等于选对应角色，按钮上高亮那个角色，同时上面标出是哪家）。模型和强度仍在输入框里。
- **文件夹**：输入框下面放最近用过的 4 个文件夹小按钮（用 options.folders，显示文件夹名，悬停看完整路径，重名的带上一级），点了就填进去。没有就不显示。

### 第四批：复核修正 + 消息按钮

**A. 复核修正（9 处）**
1. 草稿跨窗口：每个会话一个本机存储键 `hub:draft:<key>`，值带保存时间；只写、只删本窗口改过的键，不再整份覆盖。启动时读全部键，按时间留最近 50 条，旧的 `hub:drafts` 迁过来后删掉。发送成功只在盘上仍是刚发出的那份（或本窗口后来写的）时才删，别删掉别的窗口的新稿。
2. 新会话发送时冻结 who / model / effort / group；成功回来只清本次用过的选择，期间换了 AI、选了群聊、改了模型都留给下一条。新建会话只继承请求实际用的模型和强度。
3. 角色设置：保存队列里存「哪个角色改了哪些字段」，出队时叠在最近一次成功读到的值上再发；前一笔失败，后一笔不能把失败的修改带出去。发之前先 GET 最新设置再合并，缩小两个窗口互相覆盖的机会。不改后台。
4. 草稿里的模型和强度只在用户动了模型或强度选择时更新；普通打字不写。模型暂时不在列表里时原选择留着，恢复后照用。
5. 左栏运行状态：`/api/inbox` 发出后又收到 live 或本机 setRunning 的会话，以后到的为准，不被旧回应盖掉；「全部停止」按合并后的结果显示。
6. 恢复会话期间收到这个会话的 thread.updated / live，拿到结果后重取一次再标已读。用户聚焦了搜索框，或已经点开别的，就不恢复。
7. 发出去还没确认的原文要留在盘上（和下一稿分开存），成功才清；这时关窗或刷新，重开后原文回到输入框，并提示「上次这句没确认发出，先看看会话里有没有再发」。
8. 搜索结果里同一会话出现多次时，Alt+↑/↓ 从实际打开的那一行往下走。
9. 代码块闭合：只有同一种符号、长度不短于开头、后面只有空白的行才算结束。md.js 和 app.js 共用一个判断。

**B. 每条消息下面一排小按钮**
- 只用图标（内联 SVG，16px 左右，线条，currentColor），有 title 和 aria-label；键盘能走到。平时不显示，鼠标移到这条消息或键盘焦点在里面时显示；最后一条 AI 回答常显；触屏常显。显示和隐藏不能让版面跳动。不加动画。
- 取代现在的「从这里另开」文字按钮和整条「复制」。代码块自己的复制不动。
- AI 回答（左对齐）：复制、从这里另开、钉住、朗读、引用着问、时间（刚刚 / 3分钟前 / 今天只写时:分 / 更早带日期，title 写完整时间）。
- 用户的话（右对齐）：时间、从这里另开、撤回、改了重发、复制。复核回信（.feedback）不给「改了重发」。
- 流式输出中的回答不出这排按钮。同一位 AI 连着几条短消息，每条都能悬停出按钮。
- **从这里另开**：沿用 startBranch(id)。
- **改了重发**：打开另开窗口，标题「改了重发」，第一句填好这条原文，上下文截到这条**之前**的那条消息（不含这条；如果它是第一条，就不带摘要，直接到新会话页并填好文件夹和文字）。原会话不动。窗口里写明「会另开一个会话，原来的不变」。更早的消息可能还没加载，找不到前一条时先取，不能当成第一条。
- **撤回**：把这句话引起的那一轮的文件改动退回去，用现有 undoRun。只在能准确对应到某一轮且 canUndo 时出现（用 run.startedAt 和消息时间对，要唯一、时间接近；对不准就不出）。title「撤回这一轮改的文件」。
- **钉住**：按会话存在本机（localStorage，存消息 id、ord、前 60 字），已钉住的图标实心并 aria-pressed。会话有钉住时，标题栏「⋯」左边出「钉住 n」，点开是列表，点一条跳过去（open(id, ord)），能在列表里取消。
- **朗读**：speechSynthesis，只用 localService 为真的声音，不把内容送到网上；中文优先 zh-CN。先去掉代码块、链接地址和 markdown 符号。分段念，避免长文中断。再点一次停；切会话、关窗口、念别的都先停。没有本机声音时提示「这台电脑没装朗读的声音」。
- **引用着问**：把这条里选中的文字（没选就用前 200 字）以 `> ` 引用放进输入框最前面，光标落在后面，不覆盖已有草稿。
- 纯函数（相对时间、朗读文字清理、引用、匹配轮次、草稿合并）放 `web/ui.js` 并写测试。

**C. 左栏右键菜单**：会话行右键（或菜单键）出：置顶 P、标记为未读 U、改名 R、标签 T、另开会话 F、导出 E、归档 A；菜单开着时按字母直接做。未读存本机（`hub:unread`），打开就清。没有「删除」：原厂会话文件只读，要删得用户先定。

**D. 图标按钮**：常用操作用图标（`web/icons.css`，遮罩画，跟主题走），悬停出说明；新会话、等你处理、AI 之间保留文字。按下轻微缩小、悬停变亮、已钉住和已置顶变实心、复制成功变对勾；系统关了动画就不动。

## 里程碑 10：六个小改动
1. **排队的话能单独改、删**：每条排队的话有稳定编号；`GET run` 里 `queued` 改为 `[{id,text,editable}]`。新接口 `POST /api/runs/:runId/queue`，正文 `{id}`，把这一条取出来，返回 `{text, attachments?}`；已经开跑、不存在或运行已结束返回 409，不能误删别的。取出后落盘的「没发出的话」（unsent）同步更新，崩溃后不会又冒出来；别的窗口跟着刷新。AI 之间接力产生的隐藏条目、复核回信不可改（editable=false），不露编号以外的内部信息。取出「打断」插到最前的那条也要正确。
   界面：每条右侧「改」「删」两个图标按钮（有 title 和读屏名字）。改 = 取出后用现有 putBack 放回输入框，图片附件能还原就还原，还原不了要提示；删 = 取出，并在提示里给「撤销」（放回输入框，不是重新排队）。409 时提示「这句已经开始发了」。请求没回来前按钮不可重复点。切换会话后回来的结果不能放进别的会话的输入框。
2. **回到底部**：往上翻超过一屏时出现 `#latest`，文字「回到底部」；有新内容时文字是「有新内容」。已加载到最新时点了平滑滚到底，不重新加载；`S.newer` 时沿用现在的行为。到底就消失。跟随输出的逻辑（底部附近才跟）不变。
3. **项目分组能折叠**：分组标题变成按钮（aria-expanded，带小箭头和条数），点了收起，记在本机 `hub:folded`。当前打开的会话所在组收起时照样能收；Ctrl+K 搜索结果不受影响；Alt+↑↓ 跳过收起的。组里有等你处理的或没看的，标题上显示一个小点。
4. **「AI 之间」变短**：列表按 今天 / 昨天 / 最近 7 天 / 更早（按月）分组，「更早」的月份默认收起。列表和详情都是**最近的在最上面**，发起的那句在最底下（一步里仍是先问后答）。详情超过 8 步时，只展开最近 5 步，更早的合成一个「更早还有 N 步」按钮，点了全部展开；刷新时保持展开状态。
5. **刚打开时有下一步**：没有打开任何会话时，主区中间显示一句话和按钮：「新会话」、最近的 3 个会话（标题 + 哪家 + 时间）、有待处理时「等你处理 · n」。数据没到时不闪错误内容。
6. **归档能撤销**：归档后提示「已归档」加「撤销」按钮，停 8 秒（鼠标停在上面或键盘焦点在里面时不消失），撤销后原样回来。右键菜单和标题栏菜单两处都有。提示区是 role=status；现有 6 秒自动消失的 MutationObserver 改成一个统一的 `notify(text, {label, action, ms})`，所有写 `$('notice').textContent` 的地方都走它。

## 里程碑 11：同题对比
一个问题同时发给两三家，并排看，选一个接着聊。每家各开一个独立的原厂会话，**只能看文件、不能改**（用各家命令行的只读模式，不靠嘱咐），所以能在同一个文件夹里同时跑。选定后它变成普通会话，下一句起才能改文件。

### 后台
- 库升到 v9：`compares(id, question, images, cwd, created_at, seen_at)`，`compare_members(compare_id, provider, thread_id, picked_at, error, ord)`，主键 (compare_id, provider)。旧库能升级，重复打开不出错。
- `POST /api/compares` `{text, images, cwd, providers}`：providers 是 2–3 个不重复的已知 AI；校验沿用 `check`。先写库，马上返回 202 `{id}`，三家在后台各自启动，互不影响。模型：设置 autoPick 是自动就各自自动选档，否则用各家默认。标题取问题前 40 字。
- 启动的每一轮带 `compare:id` 和 `readOnly:true`：不占文件夹锁、不存快照（只读，没有可撤回的），不请帮忙、不触发自动复核、不走 `reviews.changed`。别的会话正在同一文件夹里跑也可以对比；对比在跑时别的会话照常能用这个文件夹。
- 启动失败（没装、没登录、额度用完、超时）只记在那一家的 error。总管重启后没跑完的显示「总管中途退出了」，不留在「正在启动」。
- `GET /api/compares`：没收起的列表（id、标题、文件夹名、时间、每家状态、是否有新结果没看）。`GET /api/compares/:id`：问题、图片、每家 `{provider, threadId, status: starting|running|done|error|interrupted, model, effort, pick, startedAt, endedAt, answer, error, picked, live}`。answer 是完整正文（不截断），live 沿用现有形状和遮盖密钥的做法。
- `POST /api/compares/:id/stop`：停还在跑的（包括正在启动的）；可带 `{provider}` 只停一家。
- `POST /api/compares/:id/retry` `{provider}`：只有出错或被停的能重试；新开一个会话替换那一家的 thread_id，旧的继续藏着。连点两次只启动一次。
- `POST /api/compares/:id/pick` `{provider}`：那一家要有回答且已经停下（还在存就等一下）；还在跑的其他家立刻停掉。返回 `{threadId}`。重复选同一家返回一样的结果；之后还能再选另一家（各自变成一个普通会话）。
- **藏起来**：没被选的成员会话（含重试换下来的）不出现在左栏、搜索结果、等你处理、完成通知里；直接打开能看，但不能发，`canSend:false`，理由「先在对比里选它，再接着聊。」；`send`、`branch`、群聊修改等接口也要真拦住（branch 只读不改原会话，可以放行）。选中后一切照普通会话。
- 对比有任一家被选中后，不再出现在 `GET /api/compares` 列表（`?all=1` 能看到）；`GET /api/threads/:id/run` 或线程信息带 `compareId`，能回看。
- 「等你处理」：一次对比只出一条，三家都停下之后才出，标题「同题对比：…」，点开进对比页，看过就消。「全部停止」也停对比。关闭总管时照常等它们退出。
- 不改原厂会话文件，不删会话。

### 界面
- **入口**：新会话页第五个大按钮「同题对比」。选中后出现三家的勾选（默认上次选的，第一次三家全选；没装的不可选；至少两家），下面一行小字「每家各用一份额度；对比时只看不改文件」。「按角色」和输入框里的模型、强度选择藏起来。草稿、贴图、文件夹照常。
- **对比页**：标题栏是问题的前 40 字和「全部停止」（有在跑的才出）。上面一块是问题（过长收起，可展开，有图显示图）。下面并排几列，各自滚动，列头：哪家（用它的颜色和字体）、模型和强度、用时（在跑时每秒走）；列里是回答，边生成边显示，工具活动收成一行「正在看文件…」；列底：「用这个接着聊」、复制、「看完整过程」，在跑时是「停止」，出错时是原因和「重试」。快的先答完就能先选，不用等。
- **选定**：点「用这个接着聊」就停掉还在跑的，进入那个会话，并把焦点放进输入框。列底旁边有一个勾选「带上另外两家的回答」（记住选择，默认不勾）：勾了就在输入框里预先填好「另外两家是这样答的……请取长补短，给我一版更好的。」加上它们的正文，用户能改，**不自动发送**。没答完或出错的不带。
- **回看**：从对比里选出来的会话，标题栏有「回看对比」图标按钮；对比页里已选中的那列标「已选」，按钮变成「打开会话」。
- **左栏**：没选之前在它的项目组里占一行：标题前是几家的小圆点，副标题「同题对比 · 时间」，在跑、没看过的标记同普通会话。右键菜单只给能用的（不支持的别显示）。Alt+↑↓ 能走到它。刷新页面能回到刚才的对比页。
- **窄窗口**（主区 < 760）：改成顶部标签切换，标签带状态点，一次只看一家；焦点不在输入框时按 1 / 2 / 3 切换。各列记住滚动位置。
- 切到别的会话再回来、SSE 断线重连后内容要对得上，不重复不丢字。十种风格、400 宽不出界；读屏能分清是哪家的回答；只在必要处有动画，尊重 prefers-reduced-motion。
- 第一版不做：多轮同时追问、自动打分、自动总结、改文件的对比。

## 里程碑 12：用量统计
回答两个问题：额度够不够、花在哪里了。token 不等于订阅额度，两样分开放，不折算钱、不猜换算率。

### 后台
- 库升到 v10：`usage(key, native_ref, at, model, effort, tok_new, tok_cache, tok_out, PRIMARY KEY(key,native_ref))`，一次模型响应一行；`natives` 加 `usage_offset INTEGER NOT NULL DEFAULT 0`、`usage_state TEXT`。需要的索引一起建。
- 用量单独一趟读，写在新文件 `server/usage.mjs`，**不改 adapter 的 VERSION，不触发会话重导，不删 items / turns**。导入线程每次 scan 后，对 `usage_offset` 落后于文件大小的会话从该位置读到最后一个完整行，和偏移在同一个事务里写入；文件变短或 head_hash 变了，就清掉这个会话的 usage 从头读。历史约 3 GB，第一次要补：分批做（每次最多约 1.5 秒就让出，先新后旧），不能挡住正常导入新消息，中途退出下次接着补。`GET /api/usage` 返回 `backfill:{done,total}`，界面显示「正在整理旧记录 n/m」。坏行跳过，不停在原地。文件已不在的会话保留已有记录。只先用字符串判断这一行有没有用量，再 JSON.parse，省时间。
- 三家口径（tok_new = 新输入 + 写缓存；tok_cache = 读缓存；tok_out = 输出，含思考）：
  - claude：`type=assistant` 且有 `message.usage`；同一个 `message.id` 会重复好几行，用量一样，key 用 message.id，后来的行更大就取大的。new = input_tokens + cache_creation_input_tokens，cache = cache_read_input_tokens，out = output_tokens。`<synthetic>` 模型不算。
  - codex：有 `token_usage_record` 就用它（key = response_id，`payload.usage`，input_tokens **已包含** cached_input_tokens，new = input − cached，out = output_tokens，已含 reasoning）；老文件没有这种行才用 `event_msg/token_count` 的 `last_token_usage`，key 用会话号加 `total_token_usage.total_tokens`（同一读数会重复发），两种不能都算。模型优先用记录里的，没有就用前面最近的 `turn_context.model / effort`。子 agent 文件开头带父会话历史（`subagent_history_start_ordinal`，规则同 adapters/codex.mjs），要跳过。
  - antigravity：`PLANNER_RESPONSE` 的 input_tokens（不含缓存）、cache_read_tokens、output_tokens，key 用会话号加 step_index。
- 分叉出来的会话会带着一样的历史（同一个 key 出现在几个会话里）：汇总时同一个 key 只算一次，算给创建最早的那个会话。
- `GET /api/usage?days=1|7|30|90|365&who=all|me|ai&year=2026`（365 = 一个自然年，year 只能和它一起用，不给就是今年；days=1 就是今天，按本机时区从零点算；非法参数 400）：
  - `days:[{day:'YYYY-MM-DD', claude:{new,cache,out,replies}, codex:…, antigravity:…}]`，没用的栏补零。`unit`：今天 hour，7 / 30 天 day，90 天 week（最后一周到今天），一年 year（每天一栏，共 365 或 366 栏）；每栏带起始时刻 `at`。另给 `year`、`years`（有记录的年份）、`first`（第一条记录的时刻）。按本机时区分天（不能用 UTC；夏令时那天也不能错）。
  - `projects:[{name, path, …同样的数, byProvider}]`、`models:[{provider, model, …}]`，`totals`（这段）和 `prev`（上一段同样长度；这一段没过完时，只算上一段走到同样位置的部分；上一段的记录不全时为 null）。
  - who：`me` = 用户自己聊的；`ai` = 派活、子 agent、复核、定时任务、对比之外由 AI 发起的。来源以 natives.origin 为准；同题对比是用户发起的，算 me。
  - 子 agent / 派活没有自己的项目时，沿 parent_native_id 归到发起方的文件夹；项目名用文件夹末级名，同名不同路径分开；没有文件夹归「没有文件夹」。
  - 结果按参数缓存，usage 有新写入才失效；正式库（约 6000 轮、十万级响应）冷查询 < 400ms，不能阻塞聊天。
- `GET /api/usage/quota?days=7|30`：每家 5 小时和每周窗口的读数，降采样到每家每池最多 200 点，保留每段最高点；相邻读数隔超过 2 小时（每周窗口是 24 小时）、或重置时间变了，要断开（用分段数组），不连成假斜线。

### 界面
- 入口：右上角额度弹层底部加「用量统计」按钮；设置里不放；Ctrl+K 旁的左栏不再加新按钮，避免太挤。路由做法同 AI 之间（enterFlows / leaveFlows），代码放 `web/usage.js` + `web/usage.css`，刷新页面能回到这页，手机宽度有「会话」返回按钮。
- 从上到下：
  1. 标题「用量统计」，一行筛选：今天 / 7 天 / 30 天 / 90 天 / 一年（默认 7 天；选了一年旁边才出现选年份的框），全部 / 我聊的 / AI 自己跑的。选择记在本机。
  2. **额度**：三家各一块，5 小时和每周的进度条、重置时间（沿用 quota.js 的读法，过了重置时间按 0 算），下面一条近 7 天的每周额度小折线。某家只有几天记录就写「从 12月24日 开始记」。这块不受上面筛选影响，放在筛选的上面。
  3. **一句话**：例「这 7 天 AI 读写了 820 万 token，走了 1,234 步，再往前 7 天是 780 万。」，上一段没有数据就不说。
  4. **图**（`web/usage-plot.js`，2026-12-30 用户看草图定）：标题旁写各家占比，不画刻度。今天每小时一根柱 + 「现在」线；7 天每天一根、柱顶写总数；30 天每天一根细柱 + 平均线，只标最高的一天；90 天每家一行、每周一根，右边写合计和最近 7 天；一年每天一格、越亮越多（用过的日子按多少排队分四档），下面单独一排写每月总数。指标可切「读写量」（new + out，默认）和「步数」。悬停、键盘左右键、触摸都能看明细，含重看前文。
  5. **花在哪了**：左「项目」前 8 名加「其他」，右「模型」前 8 名加「其他」，横条，条后写数字；同一指标。窄屏上下排。
  6. 底部小字：用大白话解释 token、新读、写出、重看前文、一步各是什么，并说明和订阅额度不是一回事；「看表格」按钮把每一栏的数字摊成表格（一年按月），表格里才列缓存。
- 数字用「万 / 亿」，悬停给完整数。模型名显示成人能看懂的（gpt-6.2-sol → GPT-6.2 Sol，codex-auto-review → 自动审批）。
- 纯函数（数字格式、模型名、深浅分档、分段折线路径）放 `web/usage-fmt.js` 并写测试。
- 图是自己画的 SVG 或 div，不加依赖；柱子圆角 4px、段间留 2px，网格线淡，文字用文字色不用系列色；换数据时柱高过渡 200ms，尊重 prefers-reduced-motion；读屏有等价表格。十种风格、400 宽不出界；CSP 不许行内 style 属性的话用 el.style 赋值。
- 切走再回来、SSE 更新时不闪不跳，悬停中的提示不消失。开着页面时有新用量，最多每 30 秒刷新一次。

## 里程碑 13：手机通知（Bark）
人不在电脑前时，把「等你处理 / 做完了 / 没做成」推到手机。
- **设置**（settings.mjs）：`bark` 开关（默认关）、`barkWhen`：`away`（默认，离开时才推）/ `always`、`barkEvents`：`all`（默认）/ `wait`（只推等你处理和没做成）、`quietFrom` / `quietTo`（`HH:MM` 或空，默认空；可跨零点，安静时段不推，等你处理的攒到结束时合成一条）。
- **地址是密钥**：单独存 `<home>/bark.json`，不进 settings.json、不进日志、不在任何接口里返回。`GET /api/bark` → `{ready, tail:最后 4 位, last:{at, ok, message}}`；`POST /api/bark {key}` 接受 Bark 里复制的整条地址（`https://api.day.app/xxxx/...`）或只有 key，自建服务器必须 https（本机测试允许 http://127.0.0.1），空字符串就是删掉；`POST /api/bark/test` 发一条试试。错误文字里要遮掉 key。
- **推什么**：标题「Claude 等你处理」「GPT 做完了」「Gemini 没做成」「同题对比出结果了」，正文只放会话标题。**不放对话内容、文件名、命令**。用 `POST <服务器>/push` JSON：`device_key,title,body,group:'GluB'`，等你处理的加 `level:'timeSensitive'`。
- **什么时候推**：以 `reviews.inbox()` 的条目为准（对比、群聊、复核、帮忙的规则都已在里面，隐藏会话不会冒出来）。新条目出现后等 20 秒，还在并且还没看过才推；一条只推一次（记在库外的小文件或内存都行，重启后不能把旧的又推一遍：启动时已在的条目当作推过）。一分钟内超过 3 条就合成一条「有 n 件事等你看」。用户自己停掉的不推。
- **离开**：网页在有操作（按键、点击、滚动、窗口获得焦点）时最多每 30 秒 `POST /api/presence` 一次；最近 2 分钟没有就算离开。没有打开任何窗口也算离开。
- 发不出去：5 秒超时，隔 30 秒再试一次，还不行记在 `last`，设置里能看到，不弹窗打扰。不能影响聊天。关总管时不等它。
- 界面：设置「通知」里加一段：粘地址（密码框，存好后显示「已设好 ····ab12」和「换一个 / 删掉」）、开关、什么时候推、推哪些、安静时段、「发一条试试」及上次结果。没设地址时开关不可用并说明「先在手机装 Bark，把它给你的地址粘进来」。

## 里程碑 14：侧边面板
支持拆窗的 Windows 外壳可以把面板拆到一个独立窗口，跟随主窗口切换会话，关闭时放回，两个窗口合计最多保留六个原生网页。终端凭据仅通过同源 BroadcastChannel 在内存中交接，接收端从头读取后台保留的输出并确认连接后，原窗口才释放终端视图。交接超时或失败时由原窗口继续持有终端。

Windows 外壳声明支持网页标签后，每个网站用独立的 WebView2 控件，共用与总管隔离的 pages 配置，最多保留最近看过的六个，淘汰后按最后网址重开。切走或有菜单、对话框遮挡时隐藏控件，主界面重载时全部关闭。普通浏览器、嵌入界面和旧外壳先检查网站能否嵌入，拒绝时交给浏览器打开。

会话旁边打开成品、改动、文件、任务。不懂代码的人先看到结果，再看到改了什么，最后才是代码。本机终端在会话文件夹里启动，由用户输入命令。

### 后台（server/files.mjs、server/preview.mjs）
路径一律相对会话的文件夹（threads 当前 native 的 cwd），用 realpath 校验在文件夹里（链接、目录联接、`..`、盘符、UNC、`:` 数据流、设备名都不能跑出去），出去一律 403。会话没有文件夹返回 404 和说明。
- `GET /api/threads/:id/files?dir=`：一层目录，文件夹在前，`{name,dir,size,mtime,changed:[provider…]}`；`node_modules .git .venv __pycache__ dist build` 等标 `quiet:true`。最多 2000 条并注明截断。
- `GET /api/threads/:id/find?q=`：按文件名找（子序列匹配，文件名命中排前），跳过 quiet 目录，最多扫 20000 个、300ms，返回 50 条。不能阻塞事件循环。
- `GET /api/threads/:id/file?path=`：`{path,kind,size,mtime,hash,text?,truncated,encoding,eol,url?}`。kind：`text code markdown html csv image pdf audio video binary`。文字最多 2MB，超过只给前面并标 truncated（不能编辑）；认 UTF-8（带不带 BOM）、UTF-16、GBK。二进制类给 url（预览端口上的地址）。
- `POST /api/threads/:id/file {path,text,hash}`：只能改已存在、没截断的文字文件，hash 对不上返回 409；先写临时文件再改名，保留原编码、BOM、换行。这个文件夹里有 AI 在写文件时返回 409「它正在改文件，等它停下再存」。
- `GET /api/threads/:id/changes`：按轮从新到旧，最多 30 轮：`{runId, provider, at, endedAt, summary, files:[{path,status:'new'|'edit'|'gone',add,del}], canUndo, undone, source}`。source=`snapshot` 时用影子仓库 before_ref/after_ref 比；没有快照的轮次（在原厂应用里聊的）从 Claude 的 Edit/Write/MultiEdit、Codex 的 FileChange 工具记录里还原，source=`tools`，标明「从操作记录还原，可能不全」。summary 用那一轮 AI 最后一条发言的第一段（去掉 markdown，前 160 字），不另外调 AI。
- `GET /api/threads/:id/diff?run=&path=`：`{path,status,hunks:[{oldStart,newStart,lines:[[' '|'+'|'-',文字]]}],binary,truncated,before?,after?}`，最多 5000 行；图片给改前改后的 url。
- `GET /api/threads/:id/tasks`：最近一次 AI 列的任务清单 `{provider,at,items:[{text,status:'todo'|'doing'|'done'}]}`，从工具记录里取（Claude 的 TodoWrite 和 mcp__ccd_turn__update_plan、TaskCreate/TaskUpdate；Codex 的计划更新，若记录里有）。没有就空。
- **预览服务器**：另开随机端口，只绑 127.0.0.1，地址 `http://127.0.0.1:<端口>/<随机令牌>/<相对路径>`，令牌每个文件夹一个、每次启动都换、只从主接口拿到。只有 GET/HEAD；同样的越界检查；支持 Range；`Cache-Control: no-store`、`X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer`；校验 Host。html 注入一小段脚本（指着元素问），脚本只向父窗口发消息。html 另给一个 `safe` 地址（另一把随机令牌，只给 html），从那里打开的一律带隔离用的 CSP：`sandbox allow-scripts`（没有自己的来源）、`connect-src` 只剩 data/blob、文件夹里别的文件一概不给，只放行 widget 用的那份公共组件库名单；开头再塞一段：给 localStorage、sessionStorage、cookie 只存在内存里的替身，被拦下东西时告诉父窗口一声。隔离网页和互动演示都由外壳限制自身跳转，内页只响应 iframe 请求，并禁用 WebRTC 和 WebTransport。用户文件夹及其上级目录不给运行 HTML，「放开」提示标明文件夹，按钮一秒后才能点。历史图片（改前）用 `/<令牌>/.hub-blob/<run>/before/<路径>` 之类的只读地址。隐私文件（`.env*`、`*.pem`、`id_rsa*`、`.git/`）预览服务器不给。
- 主页面 CSP 加 `frame-src http://127.0.0.1:* http://localhost:* https:`，`img-src`、`media-src` 加 `http://127.0.0.1:*`。其他安全规则不变。

### 界面（web/panel.js、web/panel.css、web/code.js）
- **打开**：标题栏一个「面板」图标按钮（Ctrl+\），在「⋯」右边，不另设常驻的竖排图标；点消息里的文件路径、工具卡片里的文件名、「改了 n 个文件」里的文件、图片，都在面板里打开对应内容（带行号就跳到那行）。**绝不自己弹出**，只在按钮上亮一个小点（这一轮有新成品或新改动）。
- **布局**：面板在右边，左缘拖动调宽（双击回默认 45%，记住），Alt+箭头键能调；有「放大」（盖住对话，Esc 退回）和关闭。主区宽 < 900 时变成从右滑出的抽屉（宽 88%，点空白或 Esc 关）；手机宽度占满。开合有 180ms 过渡，尊重 prefers-reduced-motion。每个会话记住自己开着什么。
- 右侧栏放大时停在打字框上方：边看边打字、选模型、批准操作都不用缩小；打字框上面有一行最新的话，点它缩小回对话。手机和拆出的小窗照旧占满。
- **顶上一行**：左边固定概览，文件、网址、成品、对比、终端共用一排可关的标签，横向滚动、不限数量，未保存的文件标圆点。右边是「+」、放大、关闭。「+」可找文件、打开网址、打开终端。「+」每次新开终端，概览优先回到已有终端，全机最多同时运行六个。关标签前确认结束进程，刷新或离开页面时关掉本页终端。切标签、收起和切会话都保留页面。
- **概览**：成品两列，改动按文件列出，任务和出现过的本机网址各一组。空组隐藏，每组先看四条，点全部原地展开。底部可找文件、打开终端。展开时回到上次看的标签，没标签就看概览。收起后切会话也保持收起。
  - **成品**：这个会话里产出的能看的东西（html、图片、md、pdf、csv、音视频），从改动里挑，新的在前，做成两列小卡片，点开看大的。html 是真的网页，点开脚本就跑，但先隔离着；它要联网或读文件夹时才出一行提示，点「放开」按文件夹记住，「更多」里能收回。网页上面只留一行：刷新、地址、指一处、更多（看原文、手机/平板/电脑宽度、外面浏览器打开、放开或收回）；地址栏能填 `localhost:3000` 或网址，会话里出现过的本机地址做成建议；网站不让嵌入时给出「在浏览器里打开」。图片能放大、拖、看原尺寸、棋盘底。CSV 做成表格（能排序、能筛）。
  - **改动**：每轮一张卡：哪家（颜色）、什么时候、一句话说明（summary）、文件清单（新 / 改 / 删，+n −n）、「撤回这一轮」（沿用现有 undoRun）。点文件看对比：上下对照式，改的词标出来，没动的行收起来；图片是改前改后并排加滑块。最上面可以切「这一轮 / 整个会话」。
    - **收下**：点了打勾、关掉这个标签、跳到下一个没看过的文件，都看完回清单；清单上写「看过 n/m」。只记在这个浏览器里，不动文件，也不告诉 AI。
    - **退回**：可以退回整个文件，也可以只退回一小段（每段右上角「退回这段」），退了能「放回去」。小段按三方合并算，后来又改过的别处不受影响；正好改到同一处就说明合不上，什么都不动。会话正在干活时不让退。
    - **写意见**：点行号在那行写一句，攒在顶上一条里（最多 50 条，存在这个浏览器），「放进打字框」后自己发，不自动发。
  - **文件**：从任何标签都能临时盖上文件树，顶上搜文件名，选完收起并打开标签。代码有行号、简单着色；Markdown 默认排好版，能切「看原文」；文字能改，改了出现「保存」，Ctrl+S 存；409 时给「看看新的 / 用我的盖掉」。外部改动时没在编辑就自动换新，在编辑就提示。右键：复制路径、在资源管理器里显示。
  - **任务**：AI 列的清单，做完的打勾，正在做的亮着，跟着更新。
- **和对话互动**：在代码、文字、对比里选中几行，旁边出小按钮「问 AI」：把 `文件:行号` 和选中内容引用进输入框，光标放后面，不自动发。网页预览里点「指一处」，鼠标移到哪描框，点一下把那个元素（标签、文字、选择器、文件）引用进输入框。
- 颜色按哪家改的走；十种风格都要顺眼；读屏能用（页签、树用正确的角色，方向键能走）；切会话时旧请求作废。
- 代码着色自己写：注释、字符串、数字、关键字四类，支持 js/ts/json/css/html/py/c/cpp/java/go/rust/sh/ps1/sql/yaml/toml/matlab 够用就行，一万行不卡（只画看得见的行）。

### AI 用右侧栏（2027-01-01，server/panelai.mjs）
- **怎么接**：后台在自己的端口上开 `POST /mcp`（MCP，直接应答，不另起进程）。启动命令行时交给它：Claude 用 `--mcp-config`，Codex 用 `thread/start`、`thread/resume` 的 `config.mcp_servers`，Gemini 用 ACP 的 `mcpServers`。每个会话一把 32 字节的钥匙，只在内存里；带 `origin` 的请求一律拒绝。说明里告诉 AI 它在总管里。对比、复核、定时任务、远程机器上的会话不给。
- **工具**：`panel_open(target,line?)` 打开会话文件夹里的文件或网页；`panel_look(what)`：`list` 标签列表、`text` 网页文字（最多 12000 字）、`shot` 截图（长边 1280）。终端的内容不给看。
- **替用户操作**：`panel_act(do,on?,text?,enter?)`，只认 `panel_look text` 给过的编号，外壳点之前再核对名字、网站和有没有被挡住（`launcher/page.js`，在隔离环境里跑，点击用真的鼠标事件）。只读会话不给用。别的网站先问，「全放行」也问；付款、删除、发送这类、表单的提交按钮、没有名字的按钮，和填完按回车的，选过「本会话都允许」仍每次问。密码、验证码、银行卡的框不填。
- **先问谁**：文件和本机网页不问；别的网站，打开和读都按「网站 + 会话」问一次；「全放行」不问。列表里的网址去掉问号后面的部分。
- **不打扰**：用户 15 秒内动过右侧栏、又正看着别的标签，就只加标签不切走。没有窗口开着这个会话时不做，直接告诉 AI。
- **怎么传话**：后台发 SSE `panel {id,threadId,action,…}` 给本机窗口，每个窗口都用 `POST /api/panel/:id` 回话，没开着这个会话的回 `{away:true}`。面板拆成独立窗口时由那个窗口回。

## 里程碑 15：决定墙，和从外面打开会话

### 从外面打开（给桌面水滴用）
`POST /api/open {threadId}`：会话不存在 404；给所有打开着的窗口发 SSE `open {threadId}`，返回 `{windows:n}`（现在连着的、带 `ui=1` 的 events 连接数；网页的 EventSource 改成 `/api/events?ui=1`，水滴助手那条不带，不算窗口）。没有窗口时记住 20 秒，下一个窗口连上时发给它一次。网页收到就打开那条会话。

### 决定墙：定过的事不用再翻聊天
**什么算决定**：用户自己点「记成决定」的；同题对比里选定了一家的；用户回答了 AI 提问的。后两种只**提示**「要不要记下来」，点了才记。不用 AI 扫聊天，不自动记。

库 v11，新表：
```sql
CREATE TABLE decisions(id TEXT PRIMARY KEY, project TEXT, text TEXT NOT NULL, why TEXT NOT NULL DEFAULT '',
  thread_id TEXT REFERENCES threads(id) ON DELETE SET NULL, item_id TEXT, provider TEXT,
  state TEXT NOT NULL DEFAULT 'on' CHECK(state IN ('on','replaced','dropped')),
  replaced_by TEXT REFERENCES decisions(id) ON DELETE SET NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
```
project 存会话的文件夹完整路径（natives.cwd），没有就空（算「通用」）。item_id 只记不设外键（消息会重排重导）。
接口（写操作都走现有的 `x-ai-hub` 和 Origin 检查）：
- `GET /api/decisions?project=&q=&all=0|1`：`{items:[{id,project,projectName,text,why,threadId,threadTitle,itemId,provider,state,replacedBy,replaces,createdAt,updatedAt}],projects:[{project,name,count}]}`，新的在前；默认只给有效的；q 在 text、why 里找。最多 500 条。
- `POST /api/decisions {threadId?,itemId?,project?,text,why?,replaces?}`：text 1–500 字，why ≤1000 字。带 threadId 时项目从会话取。带 replaces 时一个事务里把旧条改成 replaced 并指过来（旧条必须是有效的，否则 409）。
- `PATCH /api/decisions/:id {text?,why?,state?,project?}`：state 只能在 on 和 dropped 之间改；被替代的那条不能直接改回来（要先作废新的）。
- `POST /api/decisions/:id/delete {}`：真删；被它替代的旧条恢复成有效。
改动后 SSE `decisions {}`。
- **带上决定**：`POST /api/chats` 和 `/send` 的正文可带 `decisions:[id…]`（最多 20 条，合计 ≤6000 字，超了 400）。做法跟现有「交接摘要」一样：作为给 AI 看的前情放在这一轮前面，写成「这个项目已经定下的事（用户定的，照着来；觉得不合适先说，不要自己改）：1. … 理由：…」；聊天里用户的消息仍只显示他自己写的话，下面有一行小字「带上了 n 条决定」，点开能看是哪几条。看清楚现有 card / given / stripReq 怎么保证「给 AI 的」和「显示的」分开，照同一条路走。

### 界面（web/decisions.js、web/decisions.css）
- 入口：左栏「AI 之间」下面加一项「决定」（图标按同一套画法）。打开后占主区（和用量页一样的接法，手机上能返回）。
- 页面：顶上搜索框 + 项目选择（全部 / 通用 / 各项目，默认当前会话的项目）+「写一条」。下面是卡片墙（宽时两三列，窄时一列；按时间排，不用真的瀑布流）：决定（大字）、理由（小字，没有就不占位）、底下一行「哪天 · 哪家 · 来自《会话》」点了跳到那句话。悬停出现按钮：改、换成新的（写新条，旧条折到新条下面「以前是：…」划掉）、作废、删除（确认）。作废和被替代的默认不显示，勾「看以前的」才出现，变灰划掉。
- 记：消息的操作按钮里加「记成决定」；选中消息里的文字时旁边出小按钮「记成决定」（沿用面板「问 AI」的样子）。点了弹出小框：决定（预填选中的文字；整条消息时预填第一句）、理由（空）、「替代哪一条」（可选，下拉选本项目有效的）。Enter 存、Esc 关。
- 轻提示：同题对比选定之后、用户回答 AI 的提问之后，在输入框上方出一条细条「定了：<选的内容>　记成决定 / 不用」，8 秒没理就自己消失，鼠标在上面时不消失；同一件事只提示一次；设置「聊天」里可以关（`decisionHint`，默认开）。
- 用：新会话页，选好文件夹后如果这个项目有有效的决定，输入框上方出现一个没勾上的小勾选「带上这个项目的 n 条决定」，点数字能挑哪几条。会话里在「⋯」菜单里有「带上决定…」（下一句带）。
- 十种风格都顺眼、键盘和读屏能用、空的时候说明怎么记。文字用大白话。

## 里程碑 16：工作状态台
一页看清三家现在在干什么、哪件事等着你。只放「现在」的事：不放闲着的会话、不放聊天正文、不放日志和技术参数。

### 后台 `server/activity.mjs`
- `activity(db,chat,now)`：谁在忙、谁在问谁。查法照搬 悬浮球项目 `server/overlay.mjs` 的 `overlay()` 和 `detail()` 里的任务部分（那份只读参考，不改）：总管自己发的（runs 在跑）、复核中的、别的应用里正在跑的（看最后一条记录）、正在等别家回话的派活。总管自己在跑的以 `chat.active` 为准（starting / running / finishing 都算；定时和对比也算）。
- `GET /api/board`：
  `{waiting:[…],running:[…],done:[…],failed:[…]}`
  - waiting：`chat.reviews.inbox()` 里 kind=needs_you 的（字段照 inbox），加上「AI 在问你」的：正在跑的会话最后一条是 AskUserQuestion / ask_question 且还没回答（总管发的和别的应用里的都算；后者标 `outside:true`，只能去那边回）。
  - running：`{threadId,compareId?,title,project,provider,activity,note,since,mine,queued,chain:[{provider,title?}]}`。activity 用大白话：想着 / 改文件 / 跑命令 / 看文件 / 上网查 / 派活 / 在写回答 / 正在启动 / 收尾；note 是具体对象的短名（文件名、命令的前 40 字，过 mask），没有就空。chain 是接力链：从发起的那家到现在干活的那家（A 等 B、B 等 C 就是三个），没派活就空数组。同一条派活不要在 running 里再单独占一行，它只出现在 chain 里。同题对比合成一行，provider 用数组 `providers`，带 `finished:n/total`。mine=true 才能停。
  - done / failed：inbox 里 kind=done / error 的，加 `summary`：回答最后一段里的第一句（去掉 Markdown 记号，≤80 字；空的就用第一句），`files` 改了几个文件（runs.changed_files 的个数，没有就 0）。done 最多 20 条，failed 全给，都新的在前。
  全部查询合计 <30ms（真库几万条消息）；不许全表扫 items，用现有索引。
- 事情一变网页就会重取（听现有的 run / live / thread.updated / progress / compare 事件，合并到最多每秒一次，页面没显示时不取）。已用时间由网页自己走，不靠重取。

### 界面 `web/board.js`、`web/board.css`
- 入口：左栏原来「等你处理」那个按钮改成「状态台」（一直在，放「AI 之间」上面；图标按同一套画法新画一个）。有等你处理的就在右边显示数字，有在跑的就有一个很轻的活动点。原来的「等你处理」弹窗删掉，凡是打开它的地方（欢迎页、通知点击、`$('inbox')` 相关判断）都改成打开状态台；「全部停止」按钮留在原处不变。没有打开任何会话时，欢迎页照旧。
- 打开后占主区（和用量页、决定墙同样的接法，手机能返回，`readLocal('thread')` 记 `__board__`）。
- 从上到下：
  1. 顶上一排三家：名字、在忙几件 / 闲着、5 小时剩多少（细条或小环，低于提醒线变色），点了去用量页。
  2. **等你**（没有就整块不出现）：每条一张卡：哪家、标题、它问的 / 卡住的那句话（最多 3 行）、按钮。kind=needs_you 的按钮和会话里复核卡片上的一样能直接处理（接口照会话里用的）；提问类按钮是「去回答」。
  3. **正在干**：每条一行：左边品牌色竖条 + 标题 + 项目；中间「改文件 · app.js」这样的当前动作；右边用时和停止（图标按钮，点了变成「停？」再点才停，2 秒不点还原）。有接力时下面一行画链：`Claude ─▶ GPT ─▶ Gemini`，正在干活的那家亮着、线上有一个很慢的小点在走（系统设了减少动画就不动）。都闲着时写一句「都闲着」加「新会话」按钮。
  4. **没做成**：标题、哪家、错在哪（一句话），按钮「看看」。
  5. **刚交卷**：标题、哪家、多久前、一句话摘要、「改了 n 个文件」；点了打开会话（打开即看过，会从这里消失）；整块右上角「都看过了」一次全部标为看过（逐条 `POST …/seen`，用返回的 at，免得把后到的也算看过；对比用它自己的 seen）。
- 宽屏时 3 占左边宽列，2 在它上面通栏，4、5 放右边窄列；窄屏一列。新出现、消失用现有的 reconcile 按 key 更新，不整块重画、不丢焦点；进出场动画只用一次轻的淡入上移（≤180ms）。
- 键盘能走完所有按钮，读屏能念出「谁在干什么、多久了」；十种风格都顺眼；文字用大白话。

### 测试 `test/board.test.mjs`
活动判断（总管发的、别处在跑的、等别家的、超时不算）、接力链三家、对比合并、提问算等你、回答后消失、summary 取句、标为看过不误伤后到的、没有东西时四个空数组、只能停自己发的。

## 里程碑 17：定时任务
到点自动让某一家干一件事，结果照常进「等你处理」和手机通知。只在总管开着时跑；默认只看不改；宁可少跑一次，不能偷偷乱改或把额度跑光。

### 库 v12
```sql
CREATE TABLE schedules(id TEXT PRIMARY KEY, name TEXT NOT NULL, text TEXT NOT NULL, provider TEXT NOT NULL,
  model TEXT, effort TEXT, cwd TEXT NOT NULL, rule TEXT NOT NULL, can_write INTEGER NOT NULL DEFAULT 0,
  limit_min INTEGER NOT NULL DEFAULT 20, state TEXT NOT NULL DEFAULT 'on' CHECK(state IN ('on','paused')),
  paused_why TEXT, fails INTEGER NOT NULL DEFAULT 0, next_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE schedule_runs(id TEXT PRIMARY KEY, schedule_id TEXT NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
  due_at INTEGER NOT NULL, at INTEGER NOT NULL, status TEXT NOT NULL CHECK(status IN ('running','done','error','stopped','skipped','missed')),
  thread_id TEXT REFERENCES threads(id) ON DELETE SET NULL, note TEXT);
CREATE INDEX schedule_runs_of ON schedule_runs(schedule_id,due_at);
```
rule 是 JSON，只有四种：`{type:'daily',time:'08:30'}`、`{type:'weekly',days:[1..7],time}`（1=周一）、`{type:'every',hours:1..168}`（从建好或上次到点算起）、`{type:'once',at:毫秒}`。时间按本机时区；换时区和夏令时按墙上的钟算（那天没有 01:30 就顺延到有的第一刻，那天有两个 01:30 只跑第一次）。

### 后台 `server/schedule.mjs`
- `nextAt(rule,after)` 纯函数，单独导出好测。
- 每 20 秒看一次到点的（计时器 unref；`now` 可注入）。到点后先在一个事务里算好并写下 next_at、插 schedule_runs，再启动，免得崩了重跑。
- 同时最多跑 1 个定时任务，其余排着（同一个任务上一轮还没完就把这次记 skipped「上一次还没跑完」）。
- 总管没开或电脑睡着错过的：晚了超过 10 分钟算错过。每个任务只记最近一次错过（missed），不自动补；界面上给「现在补跑」。晚 10 分钟以内照跑。
- 额度：到点时那家 5 小时或每周用量达到提醒线（`settings.lowQuota`）就记 skipped「GPT 额度到 72% 了」，不换家。额度没有数据时照跑。额度过期（resets_at 已过）的数据不算。
- 跑法：和同题对比一样走 `chat.register` + `chat.start` 开新会话，origin 用 'scheduled'（先查清 importer 会不会改掉它、列表怎么显示它）；标题是「任务名 · 12月27日」；can_write=0 时 readOnly:true，=1 时照普通会话跑（有改动前后快照，能撤回）。结果要进 inbox（needs_you/done/error）和 Bark，能接着聊（接着聊就是普通会话）。
- 提示词前加一段给 AI 的说明（用和【角色】【交接卡】同类的边界块，`card.mjs` 的 strip 要认）：这是定时任务，没有人在旁边，不要提问，直接做完，最后用三句话以内说结论。
- 到 limit_min 就停（走 `chat.halt`），记 stopped「超过 20 分钟，停了」。error 和超时算失败；连败 2 次自动暂停并写明原因，进「等你处理」。用户手动停不算失败。成功清零。
- 重启时把留在 running 的记成 error「总管中途退出了」。
- 每个任务只留最近 100 条记录（会话本身不删）。
- 接口（写操作走现有检查）：`GET /api/schedules`（含每个任务最近 10 次、下次时间、现在是否在跑）；`POST /api/schedules` 新建；`PATCH /api/schedules/:id`；`POST /api/schedules/:id/run {provider?}`（马上跑，可临时换家）、`/pause`、`/resume`、`/delete`。校验：名字 1–60 字，内容 1–10000 字，文件夹要存在，最多 50 个任务，every 最短 1 小时，once 必须在将来，limit 1–120。变了发 SSE `schedules {}`。
- 关总管时停掉计时器和在跑的定时任务。

### 界面 `web/schedules.js`、`web/schedules.css`
- 入口：左栏「决定」下面加「定时」（图标同一套画法）。占主区，接法同决定墙，记 `__schedules__`。
- 每个任务一张卡：左边开关；名字；一句话的时间（「每天 08:30」「每周一、三 09:00」「每 6 小时」「12月30日 20:00 一次」）；「2 小时后跑」；哪家（色点）· 文件夹；最近 10 次的小圆点（好 / 没成 / 跳过 / 错过，形状也要不同，不能只靠颜色，悬停说明，点了打开那次的会话）；按钮：马上跑、改、删。错过的显示一条「昨天 08:30 没开着，错过了　现在补跑 / 算了」。自动暂停的写明为什么和「继续」。
- 新建 / 改用一个弹窗：要做什么（大输入框）、名字（空着就用内容第一句）、哪家、文件夹（复用新会话页的选法）、什么时候（每天 / 每周 / 隔几小时 / 就一次，选完下面实时写出「接下来三次：…」）、「允许它改文件」（默认关，打开时下面写一句「改之前会存一份，可以撤回」）、最多跑几分钟、模型和强度（默认自动）。
- 空的时候放三个现成例子，点了填进弹窗：早上看看项目昨天改了什么、每周整理没做完的事、隔几小时看看测试过不过。
- 页面顶上写一句「总管开着的时候才会跑」。
- 十种风格都顺眼、键盘和读屏能用、窄屏一列；文字用大白话。

### 测试 `test/schedule.test.mjs`
nextAt 四种规则（跨月、跨年、周几、夏令时两头；用注入的时区或在子进程里设 TZ=Europe/London）、到点跑一次且只一次、并发排队、错过只记一次、额度跳过、连败暂停、超时停、只读真的只读、可改的能撤回、重启收尾、删除不删会话、接口校验、strip 认得说明块。

## 里程碑 18：记忆和规则
把三家每次开工前会读的东西放在一页里看清、改得动：全局规则、项目规则、它们记下的记忆。只碰名单里的文件，别的一律不给读写。

### 后台 `server/memory.mjs`（家目录用 sourceHome，测试可换）
- 名单（每次现查，不存库）：
  - 全局规则：`~/.claude/CLAUDE.md` 和它用 `@路径` 导入的文件（可嵌套，最多 5 层、30 个，防循环；只认 .md；`~/` 开头和相对路径都要认；代码块里的 @ 不算）、`~/.codex/AGENTS.md`、`~/.gemini/GEMINI.md`。
  - 项目规则：总管里见过的会话文件夹（natives.cwd，origin='app'，最近用过的 40 个，还存在的）下的 `CLAUDE.md`、`CLAUDE.local.md`、`AGENTS.md`、`GEMINI.md`、`.claude/CLAUDE.md`，只列存在的，以及它们导入的文件。
  - 记忆：`~/.claude/projects/*/memory/*.md`（项目名：能对上已知文件夹就显示文件夹名；对不上的临时目录——名字含 Temp、scratch——不列）。
- 每个文件：`{id,group:'global'|'project'|'memory',providers:['claude'…]（谁会读它）,name,title（记忆取 frontmatter 的 description 或第一个标题）,path,project,size,mtime,importedBy,git:{root,dirty}|null}`。id 是路径的 sha256，接口只收 id，不收路径；每次用 id 都在现查的名单里找。
- 读写安全：打开后核对真实路径还在原来的目录里（记忆文件夹、~/.claude、~/.codex 本身可以是链接，名单里认出来的真实路径算数）；不许设备名、`:` 流；单个 ≤1MB；二进制和认不出编码的只读；保留原来的 BOM 和换行（两种换行混着的，存时统一成占多数的那种，旧内容在备份里）；疑似密钥的行在返回时用 mask 处理，**有被遮的内容就只读**，免得把星号存回去。能复用 `server/files.mjs` 里的函数就导出来用，别抄一份。
- 接口（写操作走现有检查）：
  - `GET /api/memory`：`{files:[…]}`；`GET /api/memory/:id`：`{…,text,hash,readOnly,why}`；
  - `PATCH /api/memory/:id {text,hash}`：哈希对不上 409（带最新内容和哈希）；存之前把旧内容存到 `~/.ai-hub/memory-backup/<id 前 16 位>/<时间>.md`，每个文件留最近 20 份；写临时文件再替换；
  - `GET /api/memory/:id/history`、`POST /api/memory/:id/restore {at,hash}`（恢复前同样先备份当前的）；
  - `POST /api/memory {group:'project',cwd,name}` 只能在已知文件夹里新建名单里的那几种文件名；`POST /api/memory {group:'memory',like:id,name,text}` 在同一个记忆文件夹里新建（名字只许小写字母数字和 -）；
  - `POST /api/memory/:id/delete {hash}`：只有记忆文件能删，删之前备份，删后 8 秒内界面能撤销（用 restore）。CLAUDE.md 之类的不给删。
  - `GET /api/memory/search?q=`：在名单里的文件内容里找，返回文件和前后一小段，最多 50 条。
- git 只读查：`git status --porcelain -- 文件`，每个仓库一次、超时 3 秒，失败当 null。不提交不推送。

### 界面 `web/memory.js`、`web/memory.css`
- 入口：设置页顶部导航旁加一个按钮「记忆和规则」，打开独立一页（接法同决定墙，记 `__memory__`），标题旁能回设置。
- 左边是名单（搜索框 + 三组：全局 / 各项目 / 记忆，记忆按项目折叠），每行：名字、谁会读（三家的色点）、多久前改的；导入的文件缩进挂在导入它的那个下面。右边是编辑区：路径（点了复制）、「谁会读到它」一句大白话、编辑 / 预览切换（预览用现有 markdown）、撤销改动、保存（Ctrl+S）、历史（列时间，点了看和现在哪里不同，可恢复）。窄屏先名单后编辑。
- 没存就切走或关窗口要提醒；冲突时像侧边面板那样让用户选「用磁盘上的 / 用我的」，只对看过的那一版算数。
- git 仓库里的文件改完后下面写一句「这份在 git 仓库里，要提交才会同步到别的电脑」。
- 每个文件顶上写字数和「每次开工大约占多少上下文」（中文 1 字≈1 token，英文 4 字符≈1）；全局规则那组标题上写合计；超过 1 万字提示「太长会让每次开工都变慢」。
- 没有任何文件时说明这些文件是干什么的，给「给这个项目建一份 CLAUDE.md」。
- 十种风格都顺眼、键盘和读屏能用、文字大白话。

### 测试 `test/memory.test.mjs`
名单（导入嵌套、循环、代码块里的 @、临时目录不列）、名单外的 id 404、改名换链接后拒绝、哈希冲突、BOM 和换行保留、备份与恢复、只留 20 份、删除只限记忆、新建只限名单、有密钥只读、搜索。

## 接入任意 AI

- 说明文件 `<home>/agents/<id>.json`，字段见 `ADDING-AI.md`；允许过的 hash 和自检结果在 `<home>/agents-state.json`；密钥用 DPAPI 存 `<home>/keys/<id>.bin`。
- 状态：bad → missing → needs_allow → needs_key → needs_check → ready。命令、参数、模式或网址一变 hash 就变，要重新允许和自检；网址变了旧密钥直接删。没允许前不运行命令、不发请求、不收密钥。
- 两种接法：`server/runners/acp.mjs`（ACP v1，标准输入输出）、`server/runners/openai.mjs`（OpenAI 兼容接口，流式）。对话由总管写成 `<home>/talks/<id>/*.jsonl`，走同一个导入器。
- 自检五步：能启动、能回话、能停、能接着聊、只读可靠。只读那步要看到写入被拒；没看到就让它在可写时做同一件事，写得出来才算过。没过的不能当军师、复核，也不能参加对比。外接 AI 当军师、复核时一律只读启动。
- 接口：`GET/POST /api/agents`，`POST /api/agents/:id/{allow,key,check,remove}`；SSE `agents`；`/api/quotas`、`/api/options` 带 `agents`。

## 自定义角色（2026-12-28）

- 设置里的 `customRoles` 默认是空数组。每项恰好有 `{id,name,provider,model,effort,readOnly,prompt,off}`。网页用 crypto.getRandomValues 生成 id，以 c_ 开头，后接 8 个小写英文字母或数字，整个数组内唯一。最多用 30 个，自建角色连已删除的最多存 200 条。
- 名字去掉首尾空白后 1–12 个字符，不含换行、【】:：·/@。不能用四个自带名字、普通、无、群规、同题对比。还在用的名字忽略大小写后不能重复。说明可空，最多 2000 字。readOnly、off 都是布尔值。
- provider 为空时按请求、当前会话、新会话可用名单第一家的顺序选。指定 AI 时沿用原先的模型和强度校验，外接 AI 必须已知或与同一 id 上次存的相同。只读角色只用支持只读的 AI，预热、分支、排队、插话也遵守。军师和复核要求 AI 具备只读能力。名字或说明变化后下一句重发说明。
- PATCH 整体替换 customRoles，校验通过才原子写入，只存与默认不同的设置。窗口按顺序取最新设置，再按 id 叠加本次新增、字段修改、删除或撤销。off 为 true 时清空说明、AI、模型和强度，保留编号和名字供历史显示。8 秒内可撤销，列表满时新增会先丢掉最早删除的记录。恢复全部默认清空列表。
- 新指定不存在或已删除的角色报错。旧会话沿用它或队列出队时它已删除，按普通会话接着聊，撤销旧说明。帮忙按当前角色名查找，提示最多列 12 个，自带在前。没指定 AI 时自动请另外一家，指定但不可用时不转交第三家。被请的一律只读。复核未绑定 AI 时按 reviewer 和原有模型表选。

## AI 之间的搜索（2026-12-28）

列表按发起会话的项目筛选，可一起搜项目名、流程标题和 AI 之间的聊天。聊天只查子会话发言和没对上子会话的派活问答（含 Jev），按最近命中时间列前 50 条，同一子会话合并。点结果可回到原话或派活步骤。

## 里程碑 19：在外面连回这台电脑（经 Tailscale）

目标：Mac 上打开 GluB，能看到并接着聊家里 Windows 上的会话；手机浏览器也能打开。活都在 Windows 上干，两边不同步数据。用户 2026-12-29 定：用 Tailscale，不自建转发服务器；真机测试等用户回英国。

### 被连的那台（`server/gate.mjs`，class Gate）
- 默认关。打开后只在 Tailscale 网卡的 IPv4 上听 4790：地址在 100.64.0.0/10，且网卡名对得上（Windows `Tailscale`，Mac `utun*`，Linux `tailscale*`）。每 5 秒看一次地址，变了就重新听。绝不听 0.0.0.0、局域网地址。测试可注入地址、端口、时钟。
- 总管自己的后台照旧只听 127.0.0.1；门只做转发，把通过的请求交给它。
- 来的连接：对方地址要在 100.64.0.0/10（测试可注入），Host 要正好是「地址:端口」。
- 配对只在用户点了「添加设备」之后的 10 分钟里开放（`POST /api/devices {pairing:true}`），平时一律 403，不回任何细节。`POST /gate/pair {name,kind:'hub'|'browser'}` → `{id,secret,code}`，code 是 6 位数字，两边都显示，用户核对后在被连的电脑上点同意。最多同时 3 个等待，同一地址 1 个，5 分钟过期，同一地址每小时最多 10 次。`POST /gate/pair/<id> {secret}` 查结果，同意后只给一次凭证；browser 用 `HttpOnly; SameSite=Strict` 的 Cookie，不放进正文。
- 凭证 32 字节随机，本机只存 SHA-256（`devices.json`，0600，原子写），比对用 timingSafeEqual。名单：id、名字、kind、加入时间、最后一次来的时间。最多 10 台。
- 移除一台或关掉开关：它的连接（含 SSE）当场断开，凭证作废。
- hub 用 `Authorization: Bearer <id>.<凭证>`，带 Origin 的一律拒绝。browser 用 Cookie：非 GET 必须有 `x-ai-hub: 1` 且 Origin 等于自己的地址；`sec-fetch-site` 是 cross-site / same-site 的 API 请求拒绝。
- 不许远程做的（403，「这个只能在那台电脑上改」）：`/api/quit`、`/api/hello`、`/api/devices*`、`/api/hosts*`、`/api/open`（会动那台电脑的窗口）、`/api/agents` 的所有写操作（加 AI = 指定要运行的程序，还有密钥）。用规整过的路径判断，并且只转发规整过的路径。
- 远程也不许改会一直留着的东西：定时任务、记忆、手机通知，设置里只放行界面偏好（主题、字号、疏密、发送键、左栏）。在 `http.mjs` 里统一拦。聊天、停止、存文件、撤回照常。
- 已知的限制：手机的 Cookie 按地址走，同一个 Tailscale 地址上别的端口也会收到；AI 本身能改文件，移除设备不会撤回它已经让 AI 做的事。
- 只转发白名单里的请求头：accept、content-type、content-length、range、last-event-id、x-ai-hub、if-none-match；去掉回来的 set-cookie。请求体、回复、SSE 都用流，不攒在内存里；任一边断开，另一边跟着断。
- 文件预览：每个预览文件夹是本机的一个随机端口。给它们编 1–8 的位置，hub 设备请求 `/preview/<位置>/…` 时转到那个端口。hub 带 `x-ai-hub-base`（合法的端口段）时，后台给的预览地址写成 `http://127.0.0.1:<base+位置>/…`。预览里是项目自己的网页，可能有恶意脚本：用 Cookie 来的请求一律不给 `/preview/`（同一个来源会借 Cookie 操作电脑），只有带 Bearer 的 hub 能用，在对面落到单独的端口。browser 第一版不支持预览，给一句说明。
- 界面接口（只在本机）：`GET /api/devices`、`POST /api/devices {on}`、`POST /api/devices/<id>/approve|deny|remove|level`，变化时推 `devices` 事件。

### 每台设备的权限（2027-01-01）
- 三档：`view` 只看、`chat` 只读聊、`full` 完全控制。同意连接时在电脑上选（界面默认只读聊，接口不带就不给过），之后能改；一改就断开那台，重连后按新的来。名单里没写的按只看算。
- 门把档位放进 `x-ai-hub-level` 交给后台，设备自己带的不转发；后台只在门的令牌对得上时采用，认不出的按只看。
- 只看：除了 GET 一律 403。只读聊：只多了新会话、传图、发消息、停止、标记看过。它发的每一句都带 `limit:'read'`，不管会话是什么档，这一轮都只读，也拿不到右侧栏工具；会话自己的档位不变。电脑上正跑着能改文件的一轮、或帮忙和复核还没完时回 409，不插话、不排队、不打断；电脑发起的只读轮里只排队不插话。它那一轮不接「请帮忙」和自动复核，因为意见发回来会再开一轮。AI 仍能读电脑上别的文件夹。群聊和同题对比不给。
- 前两档打不开点开头的和常见的密钥文件（`.env`、`id_*`、`*.pem` 等），也看不了它们的改动。
- 完全控制：多了批准或拒绝单次请求；「本会话都允许」和改成全放行仍只能在电脑上点。
- 主屏幕网页：`phone.webmanifest` 和两张图标不用配对就能取（手机取它们不带凭证）。http 页面没有 `randomUUID` 和剪贴板，由 `boot.js` 补。
- 手机和普通浏览器里，右侧栏的网站是嵌进来的。搜索结果多半要开新窗口，所以 sandbox 放行 `allow-popups allow-popups-to-escape-sandbox`（点了在手机浏览器里打开），仍不许把整个总管带走。自己项目里的网页预览不放行。
- 手机边缘滑动和返回键（`web/back.js`）：会话、右侧栏、弹窗每开一层多记一页历史，滑一次退一层，往前滑再打开（弹窗不再打开）。不能少记：iPhone 滑动时先放上一页的画面，少一层就会闪到列表再跳回来。屏幕中间横滑由网页自己认：往右返回，往左从列表回到刚才的会话；正在选字、先竖着动、碰到的表格或代码块还能往那边滚时不算；最左边 24px 留给系统。浏览器自带的横滑后退用 `overscroll-behavior-x:none` 关掉，不然会退两次。来回切时列表和会话各自回到原来的滚动位置，本来在底部就继续贴底。只在窄屏生效。

### 去连的那台（`server/link.mjs`，挂在 Remotes 里，hosts.json 的一行加 `kind:'hub'`）
- 填 Tailscale 地址（IP 或名字）。名字只在配对时解析一次，之后只连配对时的那个 IP，而且必须在 100.64.0.0/10。复用现有的端口段（base～base+8）、左上角切换和 iframe。
- 本机 base 端口开一个代理，和总管后台同样严格地查 Host、Origin、sec-fetch-site，再带凭证转给对面；base+1～8 转 `/preview/<位置>/`。回来的 CSP 里 frame-ancestors 换成本机总管的地址。
- 状态：checking → pairing（显示 6 位数，等对面同意）→ connected；断了 retrying 自动重连（沿用现有间隔）。隧道每 15 秒敲一下 `/gate/hello`，连着 3 次没回应就把手里所有连接断掉重连（睡眠、换网络会留下半开的死连接）；窗口重新可见时马上敲一次。凭证被移除：回到没配对，请用户重新配对，不自动重试。凭证存在本机钥匙文件里（keys.mjs），不进日志和界面。
- 连不上要说清：这台没有 Tailscale 地址 →「这台电脑的 Tailscale 没连上」；拒绝连接 →「那台电脑开着，但总管没开，或没打开允许连接」；超时 →「那台电脑没响应：可能睡了、关机，或它的 Tailscale 没连上」。

### 混在同一个列表里（`server/away.mjs`、`web/away.js`）
- 连上的机器，它的会话和本机的并在一个列表里，行上带机器名的小标记；点开在右边嵌那台的 `/?only=<id>`，活还在那台上干。没断开过的，下次开软件自己接着连（hosts.json 的 `on`）；睡着、关机时显示成灰的，一直重连；用户点了「断开」就不列。
- 左栏上方有「全部｜本机｜各台机器」切换条（`web/hosts.js` 的 `drawPick`，没连别的机器时不显示）：挑一台就只列那台的会话，新会话也开在那台；右端的图标整页打开那台的总管；没连着的点了去看原因。「已归档」「最近删除」不受它管。
- 本机拖过项目顺序时，只有那台才有、又没拖过的项目按最近活动插进去（`slipIn`），不沉底；钉住的仍在最前。
- `GET /api/hosts/<id>/threads`：后台经本机代理端口取，只留认识的字段，条数和长度都有上限。推送也由后台听着，只在会话有变化、开始或结束时发 `away` 事件。这个接口和事件不给别的设备。
- 远程的行只有 `data-away`，没有 `data-id`：拖动、批量、右键菜单、归档这些本机操作碰不到它。编号前面加 `<机器>~`，两台上编号相同也不会混。
- 左上角按 AI 筛选时，那台有会话的 AI 也列出来。项目的排法：本机拖过的在前，没拖过的照那台的（接口顺带给 `order`：钉住的在前，再是拖出来的顺序）；在本机拖一次后就以本机为准。
- 在那台上开新会话：新会话页上方有「这台电脑 | 那台的名字」；筛着本机没有的 AI、或在只有那台才有的项目上点 ＋，直接开在那台。嵌的是 `/?only=__new__&who=<AI>&project=<项目>`，发出第一句后换成那条会话。

### 验收
- `test/gate.test.mjs`、`test/link.test.mjs`：同一台机器上开两个独立后台（注入 127.0.0.1），配对、同意、看会话列表、发消息（假命令行）、SSE、预览、断线重连、移除当场断开、每一条拒绝规则。全量测试 0 败。
- 真机（回英国后，按顺序）：Mac 版自己能装、能开、能找到 Claude/GPT 命令行并聊天 → Mac 连 Windows → 手机浏览器 → 用手机流量在外面试 → 睡眠、断网、重启后重连。

## 界面多语言（2026-12-29）
- 10 种语言，和 `docs/i18n` 一致。设置项 `language`，默认 `auto` 跟随系统；换语言会重新载入页面，但看起来在原地不动：`web/relang.js` 记下停在哪，`boot.js` 用浏览器的跨页过渡盖着旧画面，新画面摆好才揭开（不支持的浏览器会闪一下）。中文原文当 key，译文在 `web/lang/<语言>.json`，缺的退回中文；简体中文不读词表。
- 写法（`web/i18n.js`）：`t('共 {0} 条', n)`，文件里 `t` 被占用就 `import { t as tr }`；`tn()` 用在句子里要嵌元素时；`sep` 是拼名单用的标点。同一个词意思不同时在 key 后面加 `#act` 这类后缀。有单复数的写成 `{"one":…,"other":…}`，按第一个数字选。
- 后台照旧返回中文，库里也存中文，界面显示时用 `ts()` 翻：先整句，再带占位符的模板，再逐行、逐句。只有手机推送和配对页在后台翻（`server/lang.mjs`），托盘菜单在 `launcher.cs` 的 `L` 类，读的是同一份词表。
- 不翻：发给 AI 的提示词和标记、库里的值、会话内容、AI 名字。这类句子行尾写 `// 不翻`。代码里不许拿界面文案做判断。
- 加新句子：写完跑 `node --expose-internals test/i18n-scan.cjs list` 看 key，再给每份词表补译文；`test/i18n.test.mjs` 会查漏抽、缺译、占位符、单复数和混进译文的中文。
- 查漏：网址加 `?lang=pseudo`，走词表的字会包上 ⟦⟧，没包住的中文就是漏网的。
- README 的图：`node docs/shots/shoot.mjs [语言…]` 用假数据重拍 10 种语言的两张图，不碰真会话；演示文字在 `docs/shots/text.json`，问题别超过 40 字，不然标题会被截断。界面大改后重拍一次。

- **线路图**（状态台底部）：`server/lanes.mjs` 只读 git，列出 7 天内有会话的仓库的分支和工作文件夹；`GET /api/lanes`、`GET /api/lanes/<仓库>/files?branch=`。只有一条线的仓库不显示，绝不写仓库。

## 桌面水滴（2026-12-29 并入）
- 只有 Windows 的窗口版有：`launcher/drops.exe`（`overlay.cs card.cs fish.cs face.cs lang.cs`，用 `launcher/drops.ps1` 编译，`build.ps1` 和 `pack.ps1` 都会带上）。默认关；设置「软件 → 桌面水滴」和托盘菜单里能开，记在 `shell.json` 的 `Drops`。
- 单独一个进程，由窗口拉起，参数 `--url --home --parent --stop`。窗口全部退出、窗口进程没了，水滴都跟着退；水滴意外退出两秒后重开，十分钟内最多三次；在水滴菜单里关（退出码 5）等于把开关关掉。
- 它自己再开一个只读助手 `server/overlay.mjs`，每秒要一次状态；位置和外观存在数据文件夹的 `overlay.json`。
- 文字和窗口共用 `launcher/lang.cs`，跟着软件语言走，每次弹菜单、卡片时看设置有没有变。画法和历次规格在 `reference/drops/`。

## 读会话的线程（2026-12-29）
- 一轮读取出错（比如数据库被别的程序占着）不让线程退出：3 秒后再来，再不行就等每 30 秒那一轮。
- 线程真退出了由 `server/keep.mjs` 重开，等 1、2、4 秒各一次，十分钟内第四次就停手。`/api/state` 带 `stuck`：`retry` 或 `stopped`，界面在左下写明。

## 撤回后告诉 AI、久没动静提醒、自动备份（2026-12-29）
- **撤回**：撤回某一轮后，同一会话里每家 AI 收到的下一句前面加一段【已撤回 · N 轮】…【已撤回到此】，列出退回的文件，叫它重新读。每家只说一次：以它上一次真收到话的时间为准（`undoneText`）。标题、搜索和交接里看不到这段，会话里折成一行。
- **久没动静**：命令行十分钟没有任何输出就标 `quietAt`，进「等你处理」、发系统通知和手机推送，会话里写明；有输出就收回。只提醒，不自动停。电脑睡眠的时间不算；对比页只在列上写，定时任务和直连 API 的各有自己的时限。复核的那家卡住时，提醒挂在原会话上。
- **备份**：`server/backup.mjs` 在单独线程里做，存在数据文件夹的 `backups/`。日常备份每 24 小时一份、留 3 份；数据库升级前另存一份 `before-vN.db`、留 1 份。拷完先检查，好了才算数，旧的才删；空间不到 3 倍就跳过。
- **恢复**：设置 → 改动和撤回里按时间、大小、类型选一份，确认后从托盘全部退出总管再打开。索引回到备份时，AI 原始会话文件会重新导入。新备份同时在 `backup-settings/` 留存设置，打开着的本机网页在本浏览器保存草稿快照，随备份轮换。旧备份缺哪项就保留该项现状。仅本机同源 POST `/api/backup/restore`，需要 `x-ai-hub: 1`，只收列表中的文件名。有 AI 在工作、终端开着或定时任务未结束时拒绝。重开之前能「取消恢复」（POST `/api/backup/cancel`）。
- 后台拿到独占锁后、打开主库前一次性取走 `restore.json`，复核备份名和文件信息，复制到临时目录检查 `quick_check` 和版本。将 `hub.db`、`hub.db-wal`、`hub.db-shm` 一起移至 `before-restore/`，改名装入副本。成功后只留最近一组，失败放回原文件，设置里显示原因。换到一半断电（没有 `hub.db`、存档里有）时，下次启动先把存档放回去，不会开出空库。
- 数据库版本比软件新时不打开（`newer_db`），免得旧软件写坏它。

## 单独开一份（git 工作树基本版，2026-12-29）
给会话开一个独立的 git 工作树，用完清掉，清理已全部合进主线的旧分支。不做分配、排队、合并、强删、自动清理。以后可能整块换成别人的后端，所以 **git 写操作只许出现在 `server/worktrees.mjs`**，`server/lanes.mjs` 保持只读。

### 登记
- `<数据目录>/worktrees.json`：`{version:1,trees:[{path,root,branch,createdAt,byApp,goneAt?}]（不是总管建的，清掉时才登记，byApp:false，只用来指回原项目）,removed:[{id,root,branch,head,at}],checking:[{from,to}]}`。先写临时文件再改名；读不懂就当空的，但不覆盖原文件（改名留底）。**不动数据库，数据格式仍是 12**。存在与否、干不干净一律现问 git，登记只用来认「谁建的、原项目在哪、清掉了什么」。
- `treeOf(cwd)`：cwd 在某个登记过的 path 里（含子文件夹，Windows 不分大小写）→ `{path,root,branch,home,gone}`。home = root + 相对的子文件夹，子文件夹不在就是 root；gone = path 现在不存在。
- 导入线程是另一个线程，也要认（按文件修改时间缓存）：会话的 `project` 用 `basename(root)`，不用工作树的文件夹名。

### 开：`probe(cwd)`、`create(cwd)`
- probe 只读：`{ok,message?,branch,dirty}`。不是 git 仓库、裸仓库、还没有提交、所选子文件夹不在 HEAD 里 → ok:false。dirty = 仓库里没存档的文件数。
- 起点是所选文件夹当前 HEAD。位置：数据目录是默认的 `~/.ai-hub` 时放 `~/ai-hub-worktrees/`，否则放 `<数据目录>-worktrees/`；构造时可注入。文件夹名 `<项目名>-<MMDD>-<4 位小写字母数字>`（项目名去掉路径不允许的字符，最多 24 字），分支 `ai/<MMDD>-<同一个 4 位>`；撞名重抽。
- `git -c core.longpaths=true -c core.hooksPath=<不存在的路径> worktree add -b <分支> <路径> <提交号>`，参数数组传，不过 shell；子进程去掉所有 GIT_ 开头的环境变量，`GIT_TERMINAL_PROMPT=0`。失败要把自己刚建的半截收干净（只收自己建的）。
- 返回 `{cwd,path,root,branch,head}`，cwd 是工作树里对应的子文件夹。
- 会话：`POST /api/chats` 带 `tree:true`。所有参数检查都过了才建；会话没登记成功就收回这个工作树和分支（走和清理一样的检查，只是提交号没变时不要求在主线里；不满足就留着）；登记成功以后再出错就留着。

### 清：`check({root,branch})`、`remove({root,branch,head,path,caches})`
主线的认法和线路图同一个函数（origin/HEAD → main → master → 主文件夹的分支）。check 返回 `{branch,path,head,ok,reasons:[{code,message,files?}],caches:[…]}`。**任何一条不满足、git 报错或超时，都是 ok:false**：
1. `dirty` 没存档的改动或新文件（`--untracked-files=all --ignore-submodules=none`）；`hidden` 索引里有 assume-unchanged 或 skip-worktree 的文件；`busy_git` 合并、变基、拣选、回退、二分做到一半，或有 index.lock。
2. `unmerged` 分支的提交不全在主线里（`merge-base --is-ancestor`，只认本地主线）。
3. `running` 有会话在里面：总管 `active` 里的（含同题对比、只读定时任务）、复核中或等着复核的、别的应用里正在答的（用状态台 `board()` 的判断）；`schedule` 有定时任务用这个文件夹。
4. `main` 主文件夹或主线分支；`locked` 被 `git worktree lock`；`submodule` 有子模块；`link` 缓存文件夹以外有符号链接或目录联接；`missing` 文件夹不见了。
5. `ignored` 被 git 忽略的文件：名单内的缓存（node_modules、.venv、__pycache__、.pytest_cache、.mypy_cache、.ruff_cache、.next、.nuxt、.turbo、.parcel-cache、.gradle，必须是真文件夹不是链接，里面没有存了档的文件和别的 git 仓库；Thumbs.db、.DS_Store）可以一起删，列在 caches；其余一律挡住，files 列出前 20 个名字。
- remove 的顺序：同一仓库排队 → 占住文件夹（新会话、对比、定时任务这时都进不来）→ 放开这个文件夹里会话占着的常驻进程（同撤回）→ check，并且 head、文件夹、缓存都和用户确认时的一样（多出一样就不删）→ 整个文件夹改成 `<原名>.checking-<uuid>`，改不动就是有程序占着（`in_use`），原样不动 → 在新位置再 check 一遍，不过就改回来 → 登记 goneAt → 用 `fs.rm` 删掉它（有目录联接时 git 会留下半个文件夹还报成功，`fs.rm` 只断开联接）→ `git worktree remove` 去掉登记（文件夹已经不在）→ 登记 removed → `git update-ref --stdin` 一次核对主线和分支都没动过，再删分支。
- 改名前把 from、to 加进 `checking`（几个仓库可以同时清，各记各的）；启动时发现 from 不在、to 在，就改回来。复查通过、开始删时给这条记上 root：从这时起只剩一部分，启动时不改回，接着删完。
- 只有分支、没有文件夹的，只做 1–4 里适用的几条，再确认没有别的工作树正用着它。
- 不带 `--force`、不用 `git branch -D/-d`、不用全局 `git worktree prune`、不碰远端。
- `restore(id)`：`git update-ref refs/heads/<分支> <head> 0000…`（已有同名就报错不盖）。

### 接口
- `GET /api/worktrees/probe?cwd=`；`GET /api/worktrees/check?repo=<线路图的仓库 id>&branch=…&branch=…`（最多 50 个）→ `{items:[…]}`；`POST /api/worktrees/clean {repo,items:[{branch,head,path,caches}]}` → `{results:[{branch,ok,id?,message?}]}`，逐条独立，一条不行不影响别的；`POST /api/worktrees/restore {id}`。仓库只认线路图当前列出的 id，不收任意路径。做完让线路图马上重扫并发 `lanes` 事件。
- `GET /api/lanes` 的 merged 每条加 `{head,at,behind,pick}`：pick = 没有文件夹、behind>0、名字不是 main/master/dev/develop/development/next/staging/stage/test/release/prod/production 或 release/ 开头。每个仓库加 `removed`（30 天内清掉的、现在没有同名分支的，最多 5 条）。工作树的文件夹被用户手动删了时，线路图照常显示别的分支，不能整个仓库消失。
- 会话列表和详情加 `tree:{branch,root,gone}`（不是工作树就没有）。
- 清掉以后：接着发话 → 409 `tree_gone`「这个会话单独开的那份已经清掉了，可以在原项目里另开会话接着聊。」；「另开会话」用 home 当文件夹；撤回同样 409。
- `options().folders`、记忆页的项目列表：工作树换成 root 再去重。决定（decisions）存 root。

### 界面
- 新会话页文件夹按钮右边一个开关「单独开一份」（probe.ok 才出现，同题对比时不出现，每次新会话默认关）。开着且 dirty>0 时下面一行：「原文件夹有 N 个文件没存档，不会带过去。」换文件夹要重新问，晚到的旧回答作废。
- 新会话碰到 `folder_busy` 且 probe.ok：报错旁边一个按钮「单独开一份来跑」，点了就把同一句话带 tree:true 发出去。
- 侧栏会话行和顶栏：「单独一份」小标记，悬停看分支名。
- 清掉的会话：输入框上方一条「这个会话单独开的那份已经清掉了。」和按钮「在原项目另开会话」（就是现有的另开会话），发送关掉。
- 线路图：非主线的一条展开后底部有「清理…」。旧分支那行展开时才去 check，每条一个勾（默认按 pick，且 check.ok、没有文件夹），说明「只有分支名，没有文件夹」或「会连文件夹 X 一起删」；不能删的没有勾，写原因，有文件夹的给「打开文件夹」（只在本机窗口版有）。底部「清理选中的 N 条」。下面列 removed，每条「恢复分支」。
- 确认框（`<dialog class="ask">`，默认焦点在取消）：写明分支、要删的文件夹完整路径、会一起删的缓存、「聊天记录会留着，但这几轮不能再撤回。」；按钮「取消」「删掉」。不能删时只写原因和「知道了」。
- 用词：不出现「工作树」「worktree」「HEAD」「提交」，说「单独开的那份」「存档」「主线」「分支」。

### 验收
`node --no-warnings --test test/worktrees.test.mjs test/lanes.test.mjs test/chat.test.mjs test/api.test.mjs test/ui-worktrees.test.mjs`，再跑全量。测试用真 git 临时仓库，至少覆盖：每个 reason 各一条；确认后又有新提交；改名失败时文件一个不少；node_modules 里有指向外面的联接，删完外面还在；改名中途崩溃能恢复；恢复分支不盖已有的；会话没起来时收回；两个会话在同一项目里真的能同时跑；旧数据没有 worktrees.json 照常。

## AI 权限

新会话默认「改前先问」（ask），可在设置里改默认值。另开会话继承原会话的档位。切档从下一轮生效。

- 只读（read）只允许查看，改前先问（ask）在 AI 请求改文件或执行命令时显示待批卡，全放行（full）允许直接改文件和执行命令。
- 可查看目录、命令、修改前后和完整参数，再允许一次或拒绝。「本会话都允许」只记住当前会话中同一 AI、同一工具的相同命令或请求，改文件的按同一个文件记，其他工具按完整参数记，另开会话不继承。切回改前先问或只读、重启后台都会清除授权。
- 群聊的每一棒都遵守会话权限。「自动确认」（auto）由 Claude 和 GPT 自带的审核判断，Gemini 和外接 AI 按「需确认」走。切到「完全权限」时，正在跑的需确认或自动确认轮次也立即放行文件修改和命令。
- 定时任务、复核、同题对比和互相请教沿用各自的权限；但帮忙或复核的意见发回原会话的那轮，照会话自己的权限走：只读就不改，改前先问就先问。配对设备看里程碑 19 的权限。

**右侧网页里下载**（2027-01-01）：交给默认浏览器。带 `download` 的链接不算跳转，所以另问浏览器「刚刚有没有人点过」（隔离环境里问，网页造不了假）；没人点过的一律拦下，10 秒最多一次。网页自己生成的文件（blob）改成在默认浏览器打开这一页。

## Mac 外壳（2027-01-01）
- `launcher/mac/app.swift`：WebKit 窗口。启动时把 `window.chrome.webview` 换成自己的通道，网页和 Windows 外壳说同一套命令（ready / theme / folder / terminal / reveal / find / drop / prefs / dictate），再多一个 note（系统通知，WebKit 没有 Notification）。不回 pages / screenshot / detachable，所以右侧栏的原生网页、截图、拆窗口都不出现。网页用 `desktop.mac` 区分。
- 只听主框架、自己端口发来的命令；主框架去别的网址一律交给默认浏览器。
- 后台由它拉起，认人和 Windows 一样：`/api/hello` 对暗号。关窗口只藏起来；退出时有活在干先问，再发 `/api/quit`。
- `launcher/mac/pty.c`：终端助手，帧格式和 `pty.cs` 一样，能改尺寸；build.sh 编译成 `launcher/pty`（不进仓库）。Linux 仍用系统的 `script`。
- `build.sh` 把代码文件夹和 node 的位置写进 Info.plist；`update.sh` 拉代码、重编译、重开。签名是临时的，只能在自己机器上用，发给别人要苹果开发者账号。
- 读会话：Mac 和 Windows 要等写的程序关上文件才通知，所以每 0.7 秒看一眼最近 8 个文件长没长（`test/held-open.test.mjs`）。

## 侧边会话（2027-01-01）
- 带着一个会话的内容另问一句，在右侧栏里答。就是从它分出来的一个会话，`threads.side=1`：权限固定只读（`chat.launch` 里强制，改设置、远程都绕不过），不锁文件夹、不拍快照，所以主会话正在干活时也能问。只能从会话里开，不能单独建。
- 显示用 `/?only=<会话 id>`：同一份界面只留消息和输入框。嵌在右侧栏时借外层窗口的实时连接（浏览器同一地址最多 6 条）；只有这个地址允许被自己嵌入（`frame-ancestors 'self'`）。
- 拆成小窗：外壳命令 `side-open`，最多三个，同一会话再点就放到前面，关掉就是关掉。Mac 外壳一样。
- AI 用右侧栏时，手机和电脑都开着就听电脑的（手机的回话带 `plain`，电脑没回才用）。

## 左右各放一个会话（2027-01-01）
- 左边是原来的主界面，右边嵌一页 `/?only=<会话 id>`（`web/split.js`）。放进去：Alt + 点会话、拖到右半边、右键「放到右边」。窗口不到 1000 宽时先藏起右边，拉宽就回来。记在本机：`right`、`split-at`。
- 顶上亮线的是正在用的那边，点列表就在那边打开；点到已经显示着的那个，只是切过去。从别处（通知、搜索）打开右边那个，就挪到左边。
- Ctrl（Mac 是 ⌘）+ 点会话：在新窗口打开，用的是侧边会话的小窗，命令多带 `wide:true`，旧外壳会忽略它、开成小的。所以多选改成从 Shift + 点开始，选中一个之后照旧点着加减。
- 换边、关掉之前先让那一页存草稿（`hubFlush`），再把存下的读回来（`rereadDraft`）。
- 右侧栏这时盖在上面，占一半，不挤两个会话；切会话时不自动打开。
- 右边那页里按 Ctrl+K、Ctrl+B、Ctrl+Shift+O，转给主窗口。

## GPT 画的图（2027-01-01）

- Codex 记录里是 `item_completed`，`type:'Extension'`、`kind:'image_gen.…'`；`result` 是整张图的 base64，没有时看 `savedPath`（`~/.codex/generated_images/<会话>/`）。入库成工具 `generate_image`，输入是它改写后的画图说明，输出只记 `[{"type":"image"}]`，图本身回原文件取（`/api/items/<id>/image`）。
- `savedPath` 只认 `generated_images` 里面的图片，解开链接后仍要在里面，别处一律 404。
- 画完它会把同一张图再给自己看一遍（`custom_tool_call_output`），同一轮里按张数抵掉，不重复显示。
- 界面上成果图比过程截图大（最宽、最高 420），不限张数，点一下放大，悬停有「下载」（手机一直显示）。画坏了显示它给的原因。

## 目标模式（2027-01-01）

打字框旁的「目标」开着时，发出的那句就是目标（`goal:true`，新会话和旧会话都行）。一轮做完，后台自己接着发下一轮，三家和自接的 AI 通用，不用哪家自带的（`server/goals.mjs`，表 `goals`，一个会话一个）。

- 每轮的话前面加一段【目标模式】说明和目标原文，界面上收起来。AI 在最后一行单独写【目标达成】就停，写【等你决定】就停下等用户，用户回一句接着做。正文里提到这两个词不算。
- 出错、按停止、没回话、做满轮数（一开始 10 轮，点「继续」再给 10 轮）、换成计划模式、后台重开，都只是暂停，不自己接着花额度。
- 中途插话、排队照常，先做用户那句。目标做着时不互相请教，复核留到最后一轮，提醒也只在停下来时响。
- 打字框上方一条：状态、目标、第几轮、读写量（定下目标之后新读的和写的）、跑了多久，和「继续 / 停下 / 收起」。群聊、侧边会话、计划模式、只能聊的设备没有。
- 接口：`POST /api/threads/<id>/goal {action:'resume'|'clear'}`，停下用原来的 `stop`；`GET …/run` 带 `goal`。

## 计划模式（2027-01-01）

会话权限多一档 `plan`，和只读、改前先问、全放行并排。AI 只出计划，用户点头才动手；不进「新会话默认权限」。

- Claude：`--permission-mode plan`，要跑命令照样走待批卡。它用 `ExitPlanMode` 交计划时回「不批」并叫它停下，计划另存成一条消息（`toolName:'plan'`，全文不截断）。
- GPT：只读沙箱 + `turn/start` 的 `collaborationMode:{mode:'plan'}`；记录里的 `Plan` 同样存成一条消息。这个模式会留在会话里，离开后的下一轮要明说 `default`。它用 `requestUserInput` 弹选项时，叫它改成写在回复里。
- Gemini 和其他 AI：按只读跑，话前面加一段【计划模式】说明，界面上收起来。
- 计划出来、后面没再动工具时，打字框上方出现「照这个做」（换成改前先问）和「照这个做，不用再问」（换成全放行）；打字框里有字就当补充一起发。侧边会话、只能聊的设备不出现。

## 新会话放进各家桌面端（server/desktop.mjs）

设置项 `desktopSync`（默认开）。只管在总管里新建的普通会话（含手机只读新建的、另开的）；侧边会话、群聊、同题对比、定时任务、复核和请帮忙都不放。

- GPT：总管走 codex app-server，和 ChatGPT 桌面版共用登记，不用做事。
- Gemini：设置开着、且 `~/.gemini/antigravity` 已经存在时，新会话建在桌面版的数据文件夹（`--app-data-dir antigravity`），否则照旧建在 `antigravity-cli`。导入前没有 path，看 `brain/<编号>` 在哪个文件夹。桌面版开着时新建的，要重开它才看得到。
- Claude：第一轮正常结束时记一条待办（`meta` 表 `deskapp:<会话>`；第一轮停了或出错的，算之后第一个正常结束的那轮；那时设置关着就不记，以后打开也不补）。只在 Windows 和 Mac、查到桌面版正开着时跑 `claude --desktop --resume <编号>`（没开时这条命令会把它启动起来，所以不跑）。Windows 用 PowerShell `Start-Process -WindowStyle Hidden` 给它一个终端，参数全经环境变量传；Mac 用 `/usr/bin/script`。
  - 下一轮结束时或每 60 秒（只在有待办时）再试；30 秒超时杀掉进程树；同一会话最多失败 5 次；桌面版没开不算失败。一次只跑一个，后台重启后待办还在。
  - 每个会话只登记一次，用户在桌面版删掉后不再塞回去；桌面版登记表里已经有的不再跑；会话的文件夹不在了就放弃。
  - 失败只记一行日志（不含对话内容），不影响聊天。
- 怎么认桌面版开着：一次查完两家，缓存几秒。Windows 上 Claude 桌面版和命令行版都叫 `claude.exe`，只认路径在 `WindowsApps` 里的。
- 测试时（家目录不是真的，或设了 `AI_HUB_SOURCE_HOME`）不查进程、不跑命令。

## 额度用完，别家先接手（web/standin.js）

- `GET /api/threads/:id/run` 多给两项：`full:{provider,resetsAt}`（现在这家 5 小时或每周额度用完了，几点恢复，两个都满取晚的）、`standIn:{from,until}`（正在替谁、到几点）。
- 界面：会话那家用完时，输入框上方出现「让 X 先接着」，X 是能用的里面剩得最多的；没答成的那句放回输入框。发送时带 `standIn:true`，后台把 `{from,until}` 记在 `meta` 的 `standin:<会话>`。
- 到了恢复时间再打开（或页面开着到点），输入框自动换回原来那家，照常带上中间聊的增量摘要；点「取消」或「一直用 X」就不换回，下一句带 `standIn:false` 清掉记录。自己手动换过人的，也清掉。
- 群聊不适用。不会自动替用户发话，只换输入框里选的人。

## 配色和手机尺寸

- `style` 多了 `auto`（跟随系统，深浅各用默认那套，系统一变当场跟着变）、`nord`、`gruvbox`、`dawn`、`latte`、`celadon`。`data-look` 存选的，`data-style` 存实际用的。`test/themes.test.mjs` 保证每套配色字和底的对比度不低于 4.5。
- `web/touch.css` 放在最后：手机和触屏上能点的都不小于 44px，侧栏的字和图标也放大。鼠标用的尺寸不动。

- 用量页「每天」的指标多一项「连重看前文」：总结句、图、占比、排行都把重看的算上，方便和别家页面比。默认仍是「读写量」，因为重看单价低得多，加进去会把真正的花费盖住；一天按本机时区分。

- 接力报告（2027-01-01 用户提）：替了两句以上，用户在原来那家恢复后发下一句时，后台先让替它的那家用只读权限写一份报告（看得见的一轮，最多等 2 分钟），再把用户那句发给原来那家。写失败、替它的那家也没额度、只替了一句，就不写，只带原文；这时点停下，用户那句也不发。
- 原来那家额度用完时换家（含手动换家）、代答后换回原来那家，预览和发送都用长交接卡：最多 12 轮、每段 3000 字、总共 24000 字（普通换家和分支仍是 3 轮、900 字、6000 字），报告另算 5000 字。原文和报告对不上时以原文为准。
- 替它的那家留着自己的原厂会话，不删：下次接手直接续上，中间几轮的原文也靠它。

## 会话归到哪个项目（2027-01-01 用户提）

- 项目 = 会话所在文件夹往上、有 `.git` 或 `CLAUDE.md` 的最外面那层；都没有就是文件夹本身。单独的工作树不往上并。
- 没选文件夹的归「没有项目」：用户主目录、Codex 自动建的 `Documents/Codex/<日期>/…`、Claude 的 `scratch-…`。这些文件夹也不进选文件夹的列表。
- 程序一次性发起的会话（来源 `exec`）不进主列表，只在「全部」里看得到，只读：GPT 认 `codex_exec`；Claude 认 `sdk-cli` 且各句开头都一样；Gemini 认命令行发的、没有标题的，和它自己派的子会话。总管发过消息的、置顶的、改过名的不算。之后接着聊了会自动放回来。原始文件都不动。

## 网页文件怎么缓存、怎么传（2027-01-02，`server/assets.mjs`）

- 首页里的 js、css 地址带 `?v=指纹`（文件内容算出来的），其余模块由 importmap 换成带指纹的地址。指纹对得上就让浏览器长期留着，文件一改地址就变；对不上或没带指纹的每次都问，没变回 304。
- 手机网页来取文字类内容时压缩了再传；实时推送、跨电脑的连接不压缩。
- 输入框高度由浏览器自己算（`field-sizing`），不支持的浏览器才用脚本量。
- 切会话时先把别的都画好，最后才换上对话内容，少排版几遍。别在 `open()` 里把 `mount()` 挪回前面。
- 互动演示快滚到才去取。

## 几条容易改坏的（2027-01-02 整个软件复核后定）

- 「本会话都允许」还要看文件夹：换了文件夹，同一条命令要再问。右侧网页的「允许一次」只管这一轮、同一页。计划模式不能操作网页。
- 新会话页选过的权限没发就离开，不带到下一个新会话。
- 手机和别的电脑看互动演示：外层页面有登录，里层靠一次性口令取，只能用一次。
- 目标模式的标记要单独占一行才算。到了轮数还有排队的话，先停下来。
- 快照没了或坏了，改动页改从操作记录还原，不整页报错；超时和没装 git 照样报。
- 记忆页存项目规则时先拿项目的锁再留备份，AI 正在改就不让存；规则里导入的、项目外面的文件不归这把锁管。
- 别的电脑的凭证一时读不出来不能删，只有对方明确不认了才删。
- `later()` 停下来才做，但最多等四倍时间，AI 一直在写时左栏也会刷新。
- 后台提速：改动页数过的行数记住（记录没变就不重读），`items_turn` 索引按轮次找操作记录；AI 协作页的分支图先给上次存下的（`~/.ai-hub/lanes.json`），后台再扫新的。加按轮次查的语句时确认走得到索引。
- 补载更早内容时，无头浏览器偶尔会整页滚不动（新旧版都有），真窗口没有，别当成产品毛病追。
