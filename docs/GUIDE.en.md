# GluB guide

[简体中文](GUIDE.md) · [Back to README](i18n/README.en.md)

- [What you can do](#what-you-can-do)
- [Install](#install): [Windows](#windows) · [Linux](#linux) · [Mac](#mac) · [The three command-line tools](#the-three-command-line-tools)
- [Connect to another machine](#connect-to-another-machine)
- [Use it on your phone](#use-it-on-your-phone)
- [Close and uninstall](#close-and-uninstall)
- [What you should know](#what-you-should-know)
- [Run from source](#run-from-source)

The interface is available in 10 languages. It follows your system language by default, and you can change it in Settings. You can use GluB with just one provider. Group chat, comparisons, asking another AI for help, and reviews require at least two.

## What you can do

- **See everything in one place**: Sessions from every provider appear in the left sidebar, grouped by time or project. Search, pin, or drag them into sections you create, and pick up where you left off. Browsing and searching do not change the original session files. When you send another message, the provider's own command-line tool records it there.
- **Use it alongside desktop apps**: Continue an open ChatGPT app session here and receive replies from the app. When you alternate between Claude here and in its desktop app, GluB fills in the turns missing on either side. To let the Claude desktop app know what you discussed here, add a hook yourself; see `server/recall.mjs` in `SPEC.md`. New sessions created here also appear in each provider's desktop app (you can turn this off in Settings).
- **Roles (optional)**: Write instructions for the AI under Settings → Roles (设置 → 角色), or start with an example such as a reviewer or examiner. Choose a role when starting a session, or change it to the left of the input box mid-chat. Leave it blank to have the current provider answer. You can also just chat normally.
- **When a quota runs out**: A prompt above the input box offers to let another AI stand in, and GluB switches back when the quota resets. You can also hand the work over for good with a summary.
- **Group chat**: Put several providers in one session. One answers first and uses @ to call on another. You can ask another to review the answer.
- **More than three providers**: Add Grok, Qwen Code, Kimi Code, DeepSeek, GitHub Copilot, OpenCode, or CodeBuddy under Settings → Add an AI (设置 → 添加 AI). DeepSeek added with just an API key can only chat and take part in comparisons; it cannot reach files on your computer. AIs without a read-only mode cannot take part in comparisons or reviews. For one not on the list, give [ADDING-AI.md](../ADDING-AI.md) to your AI. It will follow the instructions to add it; review the result and click Allow (允许).
- **Compare answers**: Send the same question to two or three providers, view their answers side by side, and choose one to continue with.
- **See what it's doing**: Get a plain-language sentence explaining which file changed or which test ran. You can undo an entire turn, accept or reject individual files or small sections, and leave a comment on a line for the AI to address (Git must be installed). Other consequences of commands cannot be undone, such as deleting things outside the folder or pushing code.
- **Plan first or keep going until it's done**: Plan mode writes a plan before starting and waits for your approval. Goal mode keeps working turn by turn until it reaches the goal or needs your decision. You can stop it anytime.
- **Side panel**: On the right, an overview and a row of closable tabs let you view files, code, images, web pages, and diffs, or edit directly. Web pages run as soon as you open them and are isolated by default. The Windows app's right sidebar also includes a terminal that can be detached into its own window, with an "Open Terminal" button in the top bar. You can also open a side conversation to ask a quick question without interrupting the work in progress.
- **Let AIs read and click web pages** (Windows): AIs can read and screenshot pages open on the right, and click or type for you, asking first. You can also choose "Snap & Ask AI" (截图问 AI) to select part of the screen and ask about it.
- **Status board**: See who is busy, who is waiting on you, and what failed. The map at the bottom shows project branches and folders, and lets you clean up eligible old branches.
- **Mid-conversation**: Send a follow-up right away while the AI is working; the step checklist and next-step box help you track progress and continue. Type / to use each provider's own commands and skills. Click the context indicator to view usage details, or click "Compact chat" there when the conversation gets too long.
- **Isolated copy**: New sessions can work in a separate copy of the project without touching the original folder.
- **Desktop drops**: In the Windows app, turn them on from Settings or the tray menu. Off by default. Each AI gets a drop: the water level is the quota left, bubbles mean it is working, an amber bead means it is waiting on you, merged drops are helping each other, and a dry drop is out of quota. Drag or throw them, click one to see what it is doing or send it a message, and right-click to choose a fish or faces, line them up, or let them roll freely.
- **Between AIs**: See who delegated work to whom and the results in a separate flowchart, apart from your own sessions.
- **Quotas and usage**: See each provider's remaining quota, reset time, and daily usage.
- **Scheduled tasks, decision wall, memory, and rules**.
- **Ctrl + K**: Find sessions, run commands, or just say what you want done.
- 10 color schemes, and an expressive face for each provider.

![Status board](i18n/board.en.jpg)

## Install

### Windows

You need 64-bit Windows 11 (Windows 10 has not been tested). The archive includes the runtime, so you don't need to install Node.js separately.

1. Download `ai-hub-VERSION-win-x64.zip` from [Releases](https://github.com/a3401222006-bit/ai-hub/releases/latest) (not Source code). **Extract the entire archive** to a permanent folder; don't double-click the executable inside the archive.
2. Double-click `GluB.exe`.
3. On first launch, GluB checks whether the three providers are installed. For any missing provider, follow the command on its card to install it. You can use GluB once one is ready.

Your browser may flag the download as uncommon. Windows may show a blue “Windows protected your PC” screen when you open it, and antivirus software may also block it. The software does not have a purchased code-signing certificate, so the system does not recognize it. Once you have confirmed you downloaded it from here, click “More info” → “Run anyway”. If you are not comfortable with that, don't run the packaged version; build it yourself as described in the last section. The `.sha256` file can only check whether the download was corrupted; it cannot prove the software is safe.

Do not use “Run as administrator”: the AI has the same permissions as this software.

### Linux

The archive includes Node.js. You don't need root, and you should not run it as root. Both 64-bit x86 and ARM are supported.

```bash
tar -xzf ai-hub-*-linux-x64.tar.gz -C ~     # Extract to ~/ai-hub; don't move it later
~/ai-hub/ai-hub install                     # Add to the application menu and put an ai-hub command in ~/.local/bin
~/ai-hub/ai-hub                             # Open
```

If Chrome, Chromium, Edge, or Brave is installed, GluB opens in a separate window. Otherwise it uses the default browser. If Chinese characters in the interface appear as boxes, your system lacks a Chinese font. On Ubuntu / Debian, run `sudo apt install fonts-noto-cjk`. Closing the window leaves the background service running; use `ai-hub stop` to stop it.

- Other commands: `ai-hub status` checks status, `ai-hub autostart on` enables startup at login, and `ai-hub uninstall` uninstalls without deleting data.
- Every change is automatically tested on Ubuntu, including an install and uninstall. Other distributions have not been tried. Logging in and chatting on a real Linux computer has not been tested yet either; please open an issue if you encounter problems.
- There is no tray icon or system notification support; those are Windows-only.
- API keys entered in settings are stored unencrypted in `~/.ai-hub/keys/`, readable only by your user account (on Windows they are encrypted).

### Mac

There is no ready-made installer. Building it on your own Mac takes a minute or two. Install Apple's command-line tools (`xcode-select --install`) and Node.js 24 or newer (`brew install node`) first:

```bash
git clone https://github.com/a3401222006-bit/ai-hub.git ~/ai-hub   # don't move it later
bash ~/ai-hub/launcher/mac/build.sh --dock                          # put it in Applications and pin it to the Dock
```

- Closing the window doesn't quit the app, and work continues. Choose Quit from the menu to stop the background service. To update, choose “Update to latest” from the menu.
- If you have the Claude or ChatGPT desktop app, GluB uses the command-line tool that comes with it. You sign in to each one once.
- The browser in the right sidebar is view-only; AIs can't click in it yet. Desktop drops aren't available either. Both are Windows-only for now.

### The three command-line tools

| Provider | Windows | Linux | Account required |
| --- | --- | --- | --- |
| Claude | `winget install Anthropic.ClaudeCode` | `curl -fsSL https://claude.ai/install.sh \| bash` | Paid Claude subscription |
| GPT | `winget install OpenAI.Codex` | `npm install -g @openai/codex` | ChatGPT account |
| Gemini | `winget install Google.AntigravityCLI` | See the official Antigravity website | Google account |

Installations made with npm are recognized too. The Windows version does not recognize installations inside WSL.

- The provider's command-line tool must already work in your terminal. Each provider has its own regional and network requirements.
- Keys and relay addresses set in environment variables (`ANTHROPIC_…`, `CODEX_…`) are not passed to the command-line tools. Please sign in with an account.
- If no proxy environment variable is set and a program is listening on local port 7897 (the default port for Clash Verge), GluB uses it as a proxy. Set `HTTPS_PROXY` yourself if you don't want that.
- If an installed tool still shows Not installed yet (还没装), click Recheck (重新检查). If that doesn't help, quit everything and reopen it.

## Connect to another machine

Under Settings → Other machines (设置 → 其他机器), enter `username@address` to have an AI work on another Mac or Linux machine while you watch and chat here. It uses the AI tools installed and accounts signed in on that machine, and keeps working if you close GluB here. Once connected, that machine's sessions also appear in the left sidebar, where you can switch between machines. (This feature was just built and has not been tested on many machines.)

- You must be able to sign in to that machine with an SSH key. On a Mac, first enable Remote Login (远程登录) under System Settings → General → Sharing (系统设置 → 通用 → 共享). The software neither asks for nor stores passwords. On the first connection, you must check the fingerprint yourself in a terminal.
- GluB asks first, then places a background service in `~/.ai-hub-remote` on that machine. If Node 24 is missing, it downloads the official version from nodejs.org and verifies the checksum. No administrator privileges are needed. The remote service opens no network port and is accessible only through SSH.
- Install the command-line tools on the remote machine: use `curl -fsSL https://claude.ai/install.sh | bash` for Claude and `npm install -g @openai/codex` for GPT.
- To uninstall, select Stop remote service (停止远程后台) in settings, then delete `~/.ai-hub-remote` on the remote machine.
- Current limitations: file dragging, dictation, and system notifications are available only in the local interface; remote Windows is not supported.

## Use it on your phone

The work still runs on your computer and the phone is just another window, so the computer has to stay on and awake.

1. Install [Tailscale](https://tailscale.com/download) on both the computer and the phone, and sign in to the same account.
2. On the computer, turn on Settings → Allow other devices to connect, then click "Add device". It is off by default.
3. In the phone's browser, open the address shown in Settings and request access. Approve it on the computer only if the numbers match.
4. To use it like an app, choose Share → Add to Home Screen in the phone's browser, then open it from the icon and request access there.

Each device gets its own permissions: View only, Read-only chat, or Full control. A device with full control can have AIs edit files and run commands, and can approve actions. You can remove a device in Settings at any time. Another computer running GluB can connect the same way.

## Close and uninstall

Windows:

- Clicking × minimizes the app to the tray at the bottom right (possibly hidden under `^`). Work in progress and scheduled tasks continue. Right-click the tray icon → Quit all (全部退出) to stop it completely.
- Startup at login is off by default. Enable it in settings or the tray menu if you want it. Scheduled tasks do not run while the computer is asleep or the software is closed.
- **Update**: Auto-update starts in 0.3.0: it checks once a day, downloads new versions in the background, and applies them when you click "Update now" in the bottom left or next open the app. It backs up your chat history first and rolls back automatically if the new version fails to start. You can turn this off under Settings → App. Upgrading from 0.2.0 requires one manual update: Quit all → delete the old folder (then named `AI 总管`) → extract the new version to the same location; sessions and settings are stored elsewhere and won't be lost.
- **Uninstall**: Turn off startup at login in settings, quit everything, then delete the extracted folder.

Linux: `ai-hub stop` stops the background service, and `ai-hub update` applies an already downloaded new version. To upgrade from 0.2.0, stop it first, delete the old `~/ai-hub`, and extract the new version. To uninstall, run `ai-hub uninstall` first, then delete that folder.

Your data is in `%USERPROFILE%\.ai-hub` on Windows and `~/.ai-hub` on Linux (indexes, settings, drafts, and snapshots from before changes). Delete it too if you don't want to keep it. The providers' own session files are stored elsewhere.

Chat history is automatically backed up to `backups` in the data folder: one per day, keeping three copies; an extra backup is also saved before a database upgrade.

## What you should know

- **Switch AI permissions below the input box.** Choose Read-only, Plan, Ask first (default), Auto-approve, or Full access. With Full access, the AI can edit files and run commands anywhere your account can. Try it on a Git-tracked folder first. Side-by-side comparisons, reviews, and scheduled tasks are read-only by default.
- **Group chats** use your default permission for new chats. Plan is unavailable, so a Plan default becomes Read-only. Each AI follows the current setting when its turn starts. With Auto-approve, Gemini and external AIs still ask first. Each approval card names the AI asking. Switching to Full access immediately approves pending file edits and commands.
- Each additional provider in a group chat, comparison, or review uses that provider's quota. Scheduled tasks use quota even when nobody is watching.
- Group chats, comparisons, and handoffs send the same content to the providers involved. Think carefully before using company or sensitive data.
- The interface accepts only local connections (`127.0.0.1:4777`); other web pages cannot call it, but other programs on your computer are not blocked. Keys with common patterns are masked when displayed, but not every key is guaranteed to be recognized. The local index is not encrypted.
- The three command-line tools update quickly. If chat stops working properly, first check Self-check (检测) in Settings.
- This is a personal project and is not affiliated with Anthropic, OpenAI, or Google.

## Run from source

Node.js 24 or newer is required. There are no other dependencies.

```
node --no-warnings server/main.mjs        # Start only the background service, then open http://127.0.0.1:4777 in a browser
powershell -ExecutionPolicy Bypass -File launcher/build.ps1   # Build the window application using the system compiler
powershell -ExecutionPolicy Bypass -File launcher/pack.ps1    # Package; output goes to dist
bash launcher/linux/pack.sh "$(command -v node)"              # Package on Linux
npm test
```

The backend is in `server/`, the web interface is in `web/` (plain JS, no build step), the Windows window application is `launcher/launcher.cs`, and the Linux launch script is `launcher/linux/ai-hub`. See `SPEC.md` and `UI-PLAN.md` for design notes.

`launcher/webview2` contains Microsoft's [WebView2](https://www.nuget.org/packages/Microsoft.Web.WebView2) component, distributed under its own license. `web/katex` is [KaTeX](https://katex.org) (MIT), used to render formulas. The rest is licensed under MIT.
