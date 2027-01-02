# GluB

<sub>Formerly AI Hub (AI 总管).</sub>

[简体中文](../../README.md) · **English** · [繁體中文](README.zh-TW.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Español](README.es.md) · [Français](README.fr.md) · [Deutsch](README.de.md) · [Português](README.pt-BR.md) · [Русский](README.ru.md)

GluB puts the AIs you use in one window. Claude, GPT and Gemini are built in, and you can add Grok, Qwen, Kimi, DeepSeek, GitHub Copilot and others. Compare answers to one question, switch to another AI when a quota runs out, and undo edits that went wrong. It uses the command-line tools (Claude Code, Codex, Antigravity and so on) and accounts you already have, runs on your computer, and has no server of its own.

**[Website](https://a3401222006-bit.github.io/ai-hub/en/)** · **[Download](https://github.com/a3401222006-bit/ai-hub/releases/latest)** · **[Guide](../GUIDE.en.md)**

![One question sent to three AIs, with the answers side by side](demo.en.gif)

<sub>The sessions and answers shown are demo content, and replies are faster than in real use.</sub>

## Desktop drops

![Desktop drops: waiting on you, helping each other, out of quota](../drops.png)

Each AI gets a drop that floats on your desktop. The water level is the quota left. Bubbles mean it is working, an amber bead means it is waiting on you, merged drops are helping each other, and a dry drop is out of quota. You can drag them, throw them and bump them together. Click one to see what it is doing or to send it a message. Keep a fish inside or switch to faces; AIs you add can draw their own.

Windows only for now, and off by default: turn it on in Settings or the tray menu. You can play with them first on the [website](https://a3401222006-bit.github.io/ai-hub/en/).

## What you can do

- **See everything in one place**: sessions from every AI are in the left sidebar. Search, pin and continue them; browsing does not change the original session files.
- **Use the AIs you like**: Claude, GPT and Gemini work once their tools are installed. Add Grok, Qwen Code, Kimi Code, DeepSeek, GitHub Copilot, OpenCode or CodeBuddy in Settings. For one that isn't listed, give [ADDING-AI.md](../../ADDING-AI.md) to your AI and let it do the work.
- **Compare answers**: send one question to two or three AIs, read the answers side by side, and continue with one.
- **Keep going when a quota runs out**: let another AI stand in, and GluB switches back when the quota resets. Or hand the work over for good with a summary.
- **Group chat and delegation**: put several AIs in one session and use @ to call on one. They can also delegate work to each other and review it.
- **They ask first**: AIs need your approval before editing files or running commands. You can also choose read-only or full access. For bigger jobs, start with a plan, or set a goal and let the AI work through it.
- **See it, undo it**: read which file changed and which test ran. Undo a whole turn, or accept and reject small sections (needs Git).
- **Side panel**: files, changes, web pages and a terminal. On Windows, AIs can also read and click web pages for you, asking before they click, and you can snip part of a page and ask about it.
- **Carry on from your phone**: connect your phone and computer with Tailscale, then read sessions, send messages and approve actions in the phone's browser. Each device gets its own permissions.
- **Status board**: who is busy, who is waiting on you, and how much quota is left.

Scheduled tasks, roles, usage statistics, and running AIs on another Mac or Linux machine are covered in the [guide](../GUIDE.en.md).

![Status board](board.en.jpg)

## Install

First install and sign in to at least one command-line tool ([how](../GUIDE.en.md#the-three-command-line-tools)).

| System | How |
| --- | --- |
| Windows 11 (64-bit) | [Download](https://github.com/a3401222006-bit/ai-hub/releases/latest) `win-x64.zip`, extract the whole folder somewhere permanent, double-click `GluB.exe` |
| Linux (x64 / ARM64) | [Download](https://github.com/a3401222006-bit/ai-hub/releases/latest) the `tar.gz`, run `tar -xzf ai-hub-*.tar.gz -C ~`, then `~/ai-hub/ai-hub install` |
| Mac | No installer yet. [Build it yourself](../GUIDE.en.md#mac) in a minute or two |

There is no paid code-signing certificate, so Windows shows “Windows protected your PC”. If you downloaded it from here, click “More info” → “Run anyway”. If you'd rather not, [build it from source](../GUIDE.en.md#run-from-source).

## Know this first

- By default, AIs ask before editing files or running commands. With Full access, they have the same permissions as your own account. **Every AI in a group chat follows the permissions you choose, including when one hands off to another.**
- Group chats, comparisons and handoffs send the same content to every AI taking part, and each one uses its own quota.
- This is a personal project, not affiliated with Anthropic, OpenAI, Google or any other AI provider.

More in the [guide](../GUIDE.en.md#what-you-should-know).

## Development

Node.js 24 or newer, no other dependencies:

```
node --no-warnings server/main.mjs   # open http://127.0.0.1:4777
npm test
```

Design notes are in [SPEC.md](../../SPEC.md) and [UI-PLAN.md](../../UI-PLAN.md) (in Chinese). For building and packaging, see the [guide](../GUIDE.en.md#run-from-source). The website is in `site/`; preview it with `node site/build.mjs --serve`.

MIT license. `launcher/webview2` is Microsoft's WebView2 component, under its own license; `web/katex` is [KaTeX](https://katex.org) (MIT).
