# 给 AI 看的接入指南：把一家新的 AI 接进「AI 总管」

你是用户正在用的某家 AI。用户让你把另一家 AI 接进来，照下面做。你只需要：帮用户装好它、写一份说明文件。不用改总管的代码。

## 不能做的事

- 不要替用户点「允许」，不要改 `~/.ai-hub/agents-state.json`、`~/.ai-hub/keys/`。允许哪条命令运行，只能由用户在界面上决定。
- 不要向用户要密钥，不要把密钥写进说明文件、命令或聊天里。密钥由用户自己在界面上填。
- 安装会改动用户的电脑：先说清要运行哪条命令、来自哪里，用户同意了再装。只用官方来源。

## 第 1 步：弄清它支持哪种接法

查它的官方文档（不要凭记忆）：

1. 有命令行，并且支持 **ACP（Agent Client Protocol，走标准输入输出）** → 用 `"kind": "acp"`。它能读写文件、跑命令，用起来和内置的几家一样。常见写法是 `xxx --acp`、`xxx acp`。支持的名单：<https://agentclientprotocol.com/get-started/registry>
2. 没有 ACP，但有 **OpenAI 兼容的接口**（`/chat/completions`，支持流式）→ 用 `"kind": "openai"`。它只能聊天和参加对比，碰不到电脑里的文件，要跟用户说明白。
3. 两样都没有 → 现在接不了，直接告诉用户，不要硬凑。

## 第 2 步：装好并登录（只有 acp 需要）

1. 用官方命令安装，运行 `<程序> --version` 确认装上了。
2. 让用户自己在终端里登录。登录要用到账号，你不要代办。

## 第 3 步：写说明文件

放在 `~/.ai-hub/agents/<id>.json`（Windows 是 `C:\Users\<用户名>\.ai-hub\agents\<id>.json`），UTF-8，文件名和里面的 `id` 一样，不超过 16KB。

有命令行的：

```json
{
  "id": "qwen",
  "name": "Qwen Code",
  "kind": "acp",
  "command": ["qwen", "--acp"],
  "install": "npm install -g @qwen-code/qwen-code",
  "login": "qwen",
  "home": "https://github.com/QwenLM/qwen-code"
}
```

只有接口的：

```json
{
  "id": "deepseek",
  "name": "DeepSeek",
  "kind": "openai",
  "baseUrl": "https://api.deepseek.com",
  "model": "deepseek-chat",
  "about": "只能聊天和对比，碰不到电脑里的文件",
  "home": "https://platform.deepseek.com/api_keys"
}
```

| 字段 | 必填 | 说明 |
|---|---|---|
| `id` | 是 | 2–24 个小写字母、数字、短横线，字母开头。不能用 claude、codex、antigravity、jev、user、peer、system、hub、group、compare、all、review |
| `name` | 是 | 界面上显示的名字，1–20 个字 |
| `kind` | 是 | `acp` 或 `openai` |
| `command` | acp 必填 | 字符串数组：第一个是程序名（能在 PATH 找到）或完整路径，后面一个参数占一格。不经过命令行外壳，所以不能写 `&&`、`>`、`%变量%` |
| `readOnlyMode` | 否 | 它自己的「只看不改」模式编号，如 `plan`。不写时总管会找 plan、read-only、ask 这类 |
| `readOnlyEnv` | 否 | 有的 AI 靠启动时的环境变量定只读，写在这里，如 `{"DSH_PERMISSION_MODE": "read-only"}`。只在只读任务里加上 |
| `writeMode` | 否 | 它自己的可写模式编号。不写就用它默认的 |
| `baseUrl` | openai 必填 | 总管会请求 `baseUrl + "/chat/completions"`。要 https；本机的（127.0.0.1、localhost）可以用 http |
| `model` | openai 必填 | 默认模型 |
| `models` | 否 | 可选的模型列表，字符串数组（仅 openai） |
| `color` | 否 | `#rrggbb`，它那颗球的颜色 |
| `about` | 否 | 一句话介绍，40 字以内 |
| `install`、`login`、`home` | 否 | 只显示给用户看，总管不会运行 |

不能有表里没有的字段。

## 第 4 步：交给用户

告诉用户打开「设置 → 加一家 AI」，那里已经多出一张卡：

1. 核对命令或网址，点「允许」。
2. 要密钥的，自己粘贴密钥。
3. 点「自检」。它会依次试：能启动、能回话、能停、能接着聊、只读可靠。前两步过了就能聊；「只读可靠」没过的，不能当军师和复核，也不能参加同题对比。自检会真的问它几句，用掉一点额度。

## 出问题时

| 界面上说 | 多半是 |
|---|---|
| 说明文件有误 | JSON 格式不对，或者有多余、写错的字段。照卡片上说的那个字段改 |
| 没找到命令 | 还没装好，或不在 PATH 里。把 `command` 第一格改成 .exe 或 .js 的完整路径 |
| 还没登录 | 让用户在终端里运行 `login` 那条命令 |
| 等待 initialize 超时 | 参数不对，程序没进 ACP 模式。查官方文档里 ACP 的启动写法 |
| 这家没有只读模式 | 查它有哪些模式，把只看不改的那个填进 `readOnlyMode`；真没有就不填，只是不能当军师和复核 |
| 密钥不对或过期 | 让用户重新生成一把，自己填 |

改了命令、网址或模式后，总管会要求用户重新允许、重新自检，这是正常的。
