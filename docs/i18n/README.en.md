# AI Hub (AI 总管)

[简体中文](../../README.md) · **English** · [繁體中文](README.zh-TW.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Español](README.es.md) · [Français](README.fr.md) · [Deutsch](README.de.md) · [Português](README.pt-BR.md) · [Русский](README.ru.md)

AI Hub puts the Claude Code, Codex (GPT) and Antigravity (Gemini) command-line tools in one window. Compare three answers to one question, switch to another AI when a quota runs out, and undo edits that went wrong. It uses the tools and accounts you already have, runs on your computer, and has no server of its own.

**[Website](https://a3401222006-bit.github.io/ai-hub/en/)** · **[Download](https://github.com/a3401222006-bit/ai-hub/releases/latest)** · **[Guide](../GUIDE.en.md)**

![One question sent to three AIs, with the answers side by side](demo.en.gif)

<sub>The sessions and answers shown are demo content, and replies are faster than in real use.</sub>

## What you can do

- **See everything in one place**: sessions from all three are in the left sidebar. Search, pin and continue them; the original session files are not changed by browsing.
- **Compare answers**: send one question to two or three AIs, read the answers side by side, and continue with one.
- **Hand work off**: when one quota runs out, pass a summary to another AI.
- **Group chat and delegation**: put several AIs in one session and use @ to call on one. They can also delegate work to each other and review it.
- **See it, undo it**: read which file changed and which test ran. Undo a whole turn, or accept and reject small sections (needs Git).
- **Status board**: who is busy, who is waiting on you, and how much quota is left.
- **More than these three**: add Grok, Qwen, Kimi, DeepSeek and others in Settings, or give [ADDING-AI.md](../../ADDING-AI.md) to your AI and let it do the work.

Scheduled tasks, plan mode, the terminal, the desktop droplet and other machines are covered in the [guide](../GUIDE.en.md).

![Status board](board.en.jpg)

## Install

First install and sign in to at least one command-line tool ([how](../GUIDE.en.md#the-three-command-line-tools)).

| System | How |
| --- | --- |
| Windows 11 (64-bit) | [Download](https://github.com/a3401222006-bit/ai-hub/releases/latest) `win-x64.zip`, extract the whole folder somewhere permanent, double-click `AI 总管.exe` |
| Linux (x64 / ARM64) | [Download](https://github.com/a3401222006-bit/ai-hub/releases/latest) the `tar.gz`, run `tar -xzf ai-hub-*.tar.gz -C ~`, then `~/ai-hub/ai-hub install` |
| Mac | No installer yet. [Build it yourself](../GUIDE.en.md#mac) in a minute or two |

There is no paid code-signing certificate, so Windows shows “Windows protected your PC”. If you downloaded it from here, click “More info” → “Run anyway”. If you'd rather not, [build it from source](../GUIDE.en.md#run-from-source).

## Know this first

- By default, AIs ask before editing files or running commands. With Full access, they have the same permissions as your own account. **Group chat is the exception: there, AIs act without asking.**
- Group chats, comparisons and handoffs send the same content to every AI taking part, and each one uses its own quota.
- This is a personal project, not affiliated with Anthropic, OpenAI or Google.

More in the [guide](../GUIDE.en.md#what-you-should-know).

## Development

Node.js 24 or newer, no other dependencies:

```
node --no-warnings server/main.mjs   # open http://127.0.0.1:4777
npm test
```

Design notes are in [SPEC.md](../../SPEC.md) and [UI-PLAN.md](../../UI-PLAN.md) (in Chinese). For building and packaging, see the [guide](../GUIDE.en.md#run-from-source). The website is in `site/`; preview it with `node site/build.mjs --serve`.

MIT license. `launcher/webview2` is Microsoft's WebView2 component, under its own license; `web/katex` is [KaTeX](https://katex.org) (MIT).
