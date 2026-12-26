# AI 总管

把 Claude Code、Codex（GPT）、Antigravity（Gemini）三家的命令行放进一个窗口：单聊、拉群商量、同一道题比三份答案，也能让它们互相派活和复核。

用的是你电脑上已经装好的命令行和你自己的账号。软件只在本机跑，不经过别的服务器，也不用填密钥。

![同题对比](docs/compare.jpg)

## 能做什么

- **一处看全**：三家的会话都在左栏，能搜、能置顶、能归档，也能接着聊。原来的会话文件只读，不会被改。
- **换人接着干**：一家额度用完，带上摘要交给另一家继续。
- **群聊**：几家在同一个会话里，一家先答，用 @ 点别人；答完可以请另一家复核。
- **同题对比**：同一个问题发给两三家，并排看，挑一个接着聊。
- **看得见它在干什么**：改了哪个文件、跑了什么测试，用一句人话说；改坏了能撤回（要装 Git）。
- **侧边面板**：看文件、代码、图片、网页预览和改动对比，也能直接改。
- **状态台**：谁在忙、谁在等你、哪件没做成。
- **定时任务、决定墙、用量统计、记忆和规则**。
- **Ctrl + K**：找会话、调命令，或者直接说要干什么。
- 10 种配色，三张会变表情的脸。

![状态台](docs/board.jpg)

## 装

要 Windows 11（Windows 10 没测过）。

1. 下载压缩包，**整个解压**到一个固定的文件夹（别在压缩包里直接双击）。
2. 双击 `AI 总管.exe`。
3. 头一次打开会看三家到位没有。没装的那家，照着卡片上的命令装；有一家到位就能用。

Windows 可能会弹出蓝色的「已保护你的电脑」：这个软件没有买代码签名证书，系统不认识它。点「更多信息」，再点「仍要运行」。不放心可以对一下 `.sha256` 文件里的校验值，或者自己从源码编译。

| 哪家 | 命令行 | 要什么账号 |
| --- | --- | --- |
| Claude | `npm install -g @anthropic-ai/claude-code` | Claude 订阅 |
| GPT | `npm install -g @openai/codex` | ChatGPT 订阅 |
| Gemini | `winget install Google.AntigravityCLI` | Google 账号 |

前两条要先装 [Node.js](https://nodejs.org/)。

## 关掉和卸载

- 点 × 会收到右下角托盘，正在干的活和定时任务照常跑。右键托盘图标 →「全部退出」才是真的停。
- 卸载：全部退出，然后删掉解压出来的文件夹。
- 你的数据在 `C:\Users\你的用户名\.ai-hub`（索引、设置、草稿、改动前的快照）。不想留就一起删，三家自己的会话文件不在里面。

## 你该知道的

- **单聊时 AI 会直接改文件、跑命令，不会每一步都问你**，权限和你自己的账号一样大，不只限于选的那个文件夹。先拿有 Git 的文件夹试。同题对比、复核和定时任务默认只读；群聊和单聊一样能改。
- 群聊、对比、复核每多一家，就多花一家的额度。
- 界面只接受本机访问（`127.0.0.1:4777`），显示出来的密钥会遮住。索引存在本机，没有加密。
- 三家的命令行更新很快。哪天聊天不正常，先看左下角的「自检」。
- 这是个人作品，和 Anthropic、OpenAI、Google 都没有关系。

## 从源码跑

要 Node.js 24 或更新，没有别的依赖。

```powershell
node --no-warnings server/main.mjs        # 只开后台，然后用浏览器打开 http://127.0.0.1:4777
powershell -ExecutionPolicy Bypass -File launcher/build.ps1   # 编译窗口程序，用系统自带的编译器
powershell -ExecutionPolicy Bypass -File launcher/pack.ps1    # 打包，结果在 dist
npm test
```

后台在 `server/`，网页在 `web/`（原生 JS，没有构建步骤），窗口程序是 `launcher/launcher.cs`。设计说明看 `SPEC.md` 和 `UI-PLAN.md`。

`launcher/webview2` 里是微软的 [WebView2](https://www.nuget.org/packages/Microsoft.Web.WebView2) 组件，按它自己的许可证分发。其余部分用 MIT 许可证。
