# GluB

<sub>原名「AI 总管」（AI Hub）。</sub>

**One window for all your AIs: Claude, GPT, Gemini, Grok, Qwen, Kimi, DeepSeek and more.** [Read this in English →](docs/i18n/README.en.md)

[English](docs/i18n/README.en.md) · [繁體中文](docs/i18n/README.zh-TW.md) · [日本語](docs/i18n/README.ja.md) · [한국어](docs/i18n/README.ko.md) · [Español](docs/i18n/README.es.md) · [Français](docs/i18n/README.fr.md) · [Deutsch](docs/i18n/README.de.md) · [Português](docs/i18n/README.pt-BR.md) · [Русский](docs/i18n/README.ru.md)

把你用的几家 AI 放进一个窗口：自带 Claude、GPT、Gemini，也能加 Grok、Qwen、Kimi、DeepSeek、GitHub Copilot 等。同一个问题比几份答案，一家额度用完换另一家接着干，改坏了能撤回。用的是你电脑上装好的命令行（Claude Code、Codex、Antigravity 等）和你自己的账号，软件只在本机跑，没有自己的服务器。

**[项目主页](https://a3401222006-bit.github.io/ai-hub/)** · **[下载](https://github.com/a3401222006-bit/ai-hub/releases/latest)** · **[使用说明](docs/GUIDE.md)**

![同一个问题发给三家，答案并排出来](docs/demo.gif)

<sub>动图里的会话和回答是演示内容，速度也比真实的快。</sub>

## 桌面水滴

![桌面水滴：等你决定、互相帮忙、额度用完](docs/drops.png)

一家 AI 一颗水滴，浮在桌面上。水位是剩下的额度；冒泡是在干活，头上有黄珠是等你决定，融成一团是在互相帮忙，水干了就是额度用完了。能拖、能甩、会互相撞；左键点开看它在忙什么，还能直接交代一句。水里可以养小鱼，也可以换成表情，你加进来的 AI 还能自己画一套。

目前只有 Windows 有，默认关着，在设置或托盘菜单里打开。[主页](https://a3401222006-bit.github.io/ai-hub/)上可以先拖着玩。

## 能做什么

- **一处看全**：各家的会话都在左栏，能搜、能置顶、能接着聊，不改原来的会话文件。
- **想接哪家接哪家**：Claude、GPT、Gemini 装好就能用；Grok、Qwen Code、Kimi Code、DeepSeek、GitHub Copilot、OpenCode、CodeBuddy 在设置里加。名单上没有的，把 [ADDING-AI.md](ADDING-AI.md) 发给你的 AI 让它接。
- **同题对比**：同一个问题发给两三家，并排看，挑一个接着聊。
- **额度用完不停工**：让另一家先接手，额度恢复后自动换回原来那家；也可以带上摘要，直接换人接着干。
- **群聊和互相派活**：几家在同一个会话里，用 @ 点名；也能让它们互相派活、复核。
- **动手前先问你**：改文件、跑命令前要你点头，也能设成只读或完全权限。大活可以先出计划，或者定个目标让它一轮一轮做完。
- **看得见，退得回**：改了哪个文件、跑了什么测试都写清楚；能整轮撤回，也能一小段一小段地收下或退回（要装 Git）。
- **右侧栏**：看文件、改动、网页和终端。Windows 上 AI 还能替你看网页、点网页，点之前先问你；也能截一块图直接问它。
- **手机上接着聊**：手机和电脑都连上 Tailscale，就能用手机浏览器看会话、发消息、批准操作，每台设备单独给权限。
- **任务状态**：谁在忙、谁在等你、各家还剩多少额度。

定时任务、角色、用量统计、让 AI 在另一台 Mac 或 Linux 上干活等，见[使用说明](docs/GUIDE.md)。

![任务状态](docs/board.jpg)

## 装

先装好至少一家的命令行并登录（[怎么装](docs/GUIDE.md#三家的命令行)）。

| 系统 | 怎么装 |
| --- | --- |
| Windows 11（64 位） | [下载](https://github.com/a3401222006-bit/ai-hub/releases/latest) `win-x64.zip`，整个解压到固定的文件夹，双击 `GluB.exe` |
| Linux（x64 / ARM64） | [下载](https://github.com/a3401222006-bit/ai-hub/releases/latest) `tar.gz`，`tar -xzf ai-hub-*.tar.gz -C ~`，再跑 `~/ai-hub/ai-hub install` |
| Mac | 还没有安装包，[自己编译](docs/GUIDE.md#mac)，一两分钟 |

软件没有买代码签名证书，Windows 会弹「已保护你的电脑」。确认是从这里下载的，点「更多信息」→「仍要运行」；不放心就[从源码编译](docs/GUIDE.md#从源码跑)。

## 先知道这几件事

- 默认改文件、跑命令之前先问你。选「完全权限」后 AI 的权限和你自己的账号一样大。**群聊里的每个 AI 都遵守你选的权限，接力时也一样。**
- 群聊、对比、换人会把同样的内容发给参与的每一家，每多一家就多花一家的额度。
- 这是个人作品，和 Anthropic、OpenAI、Google 等各家公司都没有关系。

更多见[使用说明](docs/GUIDE.md#你该知道的)。

## 开发

要 Node.js 24 或更新，没有别的依赖：

```
node --no-warnings server/main.mjs   # 打开 http://127.0.0.1:4777
npm test
```

设计说明在 [SPEC.md](SPEC.md) 和 [UI-PLAN.md](UI-PLAN.md)，编译和打包见[使用说明](docs/GUIDE.md#从源码跑)。主页在 `site/`，`node site/build.mjs --serve` 本机预览。

MIT 许可证。`launcher/webview2` 是微软的 WebView2 组件，按它自己的许可证分发；`web/katex` 是 [KaTeX](https://katex.org)（MIT）。
