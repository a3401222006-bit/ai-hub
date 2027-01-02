# AI 总管 (AI Hub)

**One window for Claude Code, Codex and Antigravity (Gemini).** [Read this in English →](docs/i18n/README.en.md)

[English](docs/i18n/README.en.md) · [繁體中文](docs/i18n/README.zh-TW.md) · [日本語](docs/i18n/README.ja.md) · [한국어](docs/i18n/README.ko.md) · [Español](docs/i18n/README.es.md) · [Français](docs/i18n/README.fr.md) · [Deutsch](docs/i18n/README.de.md) · [Português](docs/i18n/README.pt-BR.md) · [Русский](docs/i18n/README.ru.md)

把 Claude Code、Codex（GPT）、Antigravity（Gemini）三家的命令行放进一个窗口。同一个问题比三份答案，一家额度用完换另一家接着干，改坏了能撤回。用你电脑上装好的命令行和你自己的账号，软件只在本机跑，没有自己的服务器。

**[项目主页](https://a3401222006-bit.github.io/ai-hub/)** · **[下载](https://github.com/a3401222006-bit/ai-hub/releases/latest)** · **[使用说明](docs/GUIDE.md)**

![同一个问题发给三家，答案并排出来](docs/demo.gif)

<sub>动图里的会话和回答是演示内容，速度也比真实的快。</sub>

## 能做什么

- **一处看全**：三家的会话都在左栏，能搜、能置顶、能接着聊，不改原来的会话文件。
- **同题对比**：同一个问题发给两三家，并排看，挑一个接着聊。
- **换人接着干**：一家额度用完，带上摘要交给另一家。
- **群聊和互相派活**：几家在同一个会话里，用 @ 点名；也能让它们互相派活、复核。
- **看得见，退得回**：改了哪个文件、跑了什么测试都写清楚；能整轮撤回，也能一小段一小段地收下或退回（要装 Git）。
- **任务状态**：谁在忙、谁在等你、各家还剩多少额度。
- **不止这三家**：Grok、Qwen、Kimi、DeepSeek 等在设置里加，或把 [ADDING-AI.md](ADDING-AI.md) 发给你的 AI 让它接。

定时任务、计划模式、终端、桌面水滴、连别的机器等见[使用说明](docs/GUIDE.md)。

![任务状态](docs/board.jpg)

## 装

先装好至少一家的命令行并登录（[怎么装](docs/GUIDE.md#三家的命令行)）。

| 系统 | 怎么装 |
| --- | --- |
| Windows 11（64 位） | [下载](https://github.com/a3401222006-bit/ai-hub/releases/latest) `win-x64.zip`，整个解压到固定的文件夹，双击 `AI 总管.exe` |
| Linux（x64 / ARM64） | [下载](https://github.com/a3401222006-bit/ai-hub/releases/latest) `tar.gz`，`tar -xzf ai-hub-*.tar.gz -C ~`，再跑 `~/ai-hub/ai-hub install` |
| Mac | 还没有安装包，[自己编译](docs/GUIDE.md#mac)，一两分钟 |

软件没有买代码签名证书，Windows 会弹「已保护你的电脑」。确认是从这里下载的，点「更多信息」→「仍要运行」；不放心就[从源码编译](docs/GUIDE.md#从源码跑)。

## 先知道这几件事

- 默认改文件、跑命令之前先问你。选「完全权限」后 AI 的权限和你自己的账号一样大。**群聊例外：群聊里 AI 会直接动手，不会先问。**
- 群聊、对比、换人会把同样的内容发给参与的每一家，每多一家就多花一家的额度。
- 这是个人作品，和 Anthropic、OpenAI、Google 都没有关系。

更多见[使用说明](docs/GUIDE.md#你该知道的)。

## 开发

要 Node.js 24 或更新，没有别的依赖：

```
node --no-warnings server/main.mjs   # 打开 http://127.0.0.1:4777
npm test
```

设计说明在 [SPEC.md](SPEC.md) 和 [UI-PLAN.md](UI-PLAN.md)，编译和打包见[使用说明](docs/GUIDE.md#从源码跑)。主页在 `site/`，`node site/build.mjs --serve` 本机预览。

MIT 许可证。`launcher/webview2` 是微软的 WebView2 组件，按它自己的许可证分发；`web/katex` 是 [KaTeX](https://katex.org)（MIT）。
