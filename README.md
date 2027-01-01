# AI 总管 (AI Hub)

**One window for Claude Code, Codex and Antigravity (Gemini).** [Read this in English →](docs/i18n/README.en.md)

[English](docs/i18n/README.en.md) · [繁體中文](docs/i18n/README.zh-TW.md) · [日本語](docs/i18n/README.ja.md) · [한국어](docs/i18n/README.ko.md) · [Español](docs/i18n/README.es.md) · [Français](docs/i18n/README.fr.md) · [Deutsch](docs/i18n/README.de.md) · [Português](docs/i18n/README.pt-BR.md) · [Русский](docs/i18n/README.ru.md)

把 Claude Code、Codex（GPT）、Antigravity（Gemini）三家的命令行放进一个窗口：单聊、拉群商量、同一道题比三份答案，也能让它们互相派活和复核。想多接一家（比如 DeepSeek）也行。支持 Windows 和 Linux。

用的是你电脑上已经装好的命令行和你自己的账号。软件只在本机跑，没有自己的服务器：你说的话和 AI 要看的文件，由各家命令行直接发给各家官方。

![同一个问题发给三家，答案并排出来](docs/demo.gif)

<sub>动图里的会话和回答是演示内容，速度也比真实的快。</sub>

界面有 10 种语言，默认跟随系统，也可以在设置里换。只装一家也能用；群聊、同题对比、互相请教、复核要两家以上。

## 能做什么

- **一处看全**：三家的会话都在左栏，按时间或按项目分，能搜、能置顶、能拖进自己建的分区，也能接着聊。翻看和搜索不会动原来的会话文件；你接着发消息时，由那家自己的命令行往里记。
- **和桌面版一起用**：ChatGPT 应用正开着的会话，在这里照样能接着发，由那边来答；Claude 两边轮流聊，这里会补上两边对不上的几轮。想让 Claude 桌面版也知道这里聊了什么，要自己加一条钩子，见 `SPEC.md` 里的 `server/recall.mjs`。在这里新建的会话，也会出现在各家自己的桌面应用里（设置里能关）。
- **角色（可选）**：在「设置 → 角色」写下你希望 AI 怎么做，也可以从审稿人、考官等例子开始。开新会话时选角色，聊到一半也能在输入框左边换。留空 AI 就由当前这家答，平时直接聊也行。
- **换人接着干**：一家额度用完，带上摘要交给另一家继续。
- **群聊**：几家在同一个会话里，一家先答，用 @ 点别人；答完可以请另一家复核。
- **不止这三家**：Grok、Qwen、Kimi、DeepSeek……在「设置 → 加一家 AI」里加，用法一样。名单上没有的，把 [ADDING-AI.md](ADDING-AI.md) 发给你的 AI，它会照着接，你核对后点允许。
- **同题对比**：同一个问题发给两三家，并排看，挑一个接着聊。
- **看得见它在干什么**：改了哪个文件、跑了什么测试，用一句人话说；改坏的能整轮撤回，也能一个文件、一小段地收下或退回，还能在某一行写意见让它改（要装 Git）。它跑命令造成的别的后果撤不回，比如删了文件夹外面的东西、已经推送的代码。
- **先出计划，或者一直干到完**：计划模式先写计划，你同意了才动手；目标模式一轮一轮接着做，直到达成或要你拿主意，随时能停。
- **侧边面板**：右侧有概览和一排可关闭的标签，看文件、代码、图片、网页和改动对比，也能直接改。网页点开就跑，默认隔离。Windows 软件的右侧栏还有终端，能拆成独立窗口；顶栏有「打开终端」按钮。还能开一个侧边会话顺便问一句，不打断正在干的活。
- **状态台**：谁在忙、谁在等你、哪件没做成。底部线路图能看项目的分支和文件夹，也能清理符合条件的旧分支。
- **AI 之间**：谁派了活给谁、结果怎样，单独放一处，画成流程图，不和你自己的会话混在一起。
- **额度和用量**：各家还剩多少、什么时候重置、每天用了多少。
- **定时任务、决定墙、记忆和规则**。
- **聊到一半**：AI 干活时可以插话立即发送；步骤清单和下一步框帮你看进度、接着做。输入 / 可以用各家自己的命令和技能。点上下文可以看用量明细，聊太长时在那里点「压缩对话」。
- **单独开一份**：新会话可以在项目的独立副本里干活，不挤占原来的文件夹。
- **桌面水滴**：Windows 软件里可以在设置或托盘菜单打开，放在桌面看 AI 的状态。默认关闭。
- **Ctrl + K**：找会话、调命令，或者直接说要干什么。
- **两个会话一起看**：按住 Alt 点会话，放到右边；按住 Ctrl 点，在新窗口打开。
- 10 种配色，每家一张会变表情的脸。

![状态台](docs/board.jpg)

## 装

### Windows

要 64 位的 Windows 11（Windows 10 没测过）。压缩包里已经带了运行环境，不用另外装 Node.js。

1. 到本页右边的 **Releases** 里下载 `ai-hub-版本号-win-x64.zip`（别下 Source code），**整个解压**到一个固定的文件夹（别在压缩包里直接双击）。
2. 双击 `AI 总管.exe`。
3. 头一次打开会看三家到位没有。没装的那家，照着卡片上的命令装；有一家到位就能用。

下载时浏览器可能说「不常见」，打开时 Windows 可能弹出蓝色的「已保护你的电脑」，杀毒软件也可能拦：这个软件没有买代码签名证书，系统不认识它。确认是从这里下载的，点「更多信息」→「仍要运行」。不放心就别运行打包好的，照最后一节自己编译。`.sha256` 只能查出文件有没有下坏，证明不了安全。

不要用「以管理员身份运行」打开：AI 的权限和这个软件一样大。

### Linux

压缩包里也带了 Node.js，不用 root，也不要用 root 运行。64 位 x86 和 ARM 都有。

```bash
tar -xzf ai-hub-*-linux-x64.tar.gz -C ~     # 解压到 ~/ai-hub，以后别挪地方
~/ai-hub/ai-hub install                     # 加进应用菜单，并在 ~/.local/bin 放一个 ai-hub 命令
~/ai-hub/ai-hub                             # 打开
```

装了 Chrome、Chromium、Edge 或 Brave 会开成单独的窗口，没有就用默认浏览器。界面里的中文显示成方框，是系统没有中文字体，Ubuntu / Debian 上运行 `sudo apt install fonts-noto-cjk`。关掉窗口后台还在，要停用 `ai-hub stop`。

- 其他命令：`ai-hub status` 看状态，`ai-hub autostart on` 开机自启，`ai-hub uninstall` 卸载（不删数据）。
- 每次改动都会在 Ubuntu 上自动跑测试、装一遍、卸一遍；别的发行版没试过。但还没在真的 Linux 电脑上登录账号聊过，碰到问题请提 issue。
- 没有托盘和系统通知，这些只有 Windows 有。
- 在设置里填的 API 密钥不加密，存在 `~/.ai-hub/keys/`，只有你的账号能读（Windows 上是加密的）。

### Mac

还没有现成的安装包，要在自己的 Mac 上编译，一两分钟。先装好苹果的命令行工具（`xcode-select --install`）和 Node.js 24 以上（`brew install node`）：

```bash
git clone https://github.com/a3401222006-bit/ai-hub.git ~/ai-hub   # 以后别挪地方
bash ~/ai-hub/launcher/mac/build.sh --dock                          # 放进「应用程序」，并固定到 Dock
```

- 关窗口不会退出，活照常干；菜单「退出」才会停掉后台。更新点菜单「更新到最新」。
- 装了 Claude、ChatGPT 桌面版的，会直接用它们自带的命令行，登录要各登一次。
- 右侧栏的浏览器只能看，AI 还不能在里面点按；桌面水滴也没有，这两样现在只有 Windows 有。

### 三家的命令行

| 哪家 | Windows | Linux | 要什么账号 |
| --- | --- | --- | --- |
| Claude | `winget install Anthropic.ClaudeCode` | `curl -fsSL https://claude.ai/install.sh \| bash` | Claude 付费订阅 |
| GPT | `winget install OpenAI.Codex` | `npm install -g @openai/codex` | ChatGPT 账号 |
| Gemini | `winget install Google.AntigravityCLI` | 见 Antigravity 官网 | Google 账号 |

用 npm 装过的也认得。Windows 版不认装在 WSL 里的。

- 前提是这家的命令行在你的终端里已经能正常用。各家对地区和网络有自己的要求。
- 写在环境变量里的密钥和中转地址（`ANTHROPIC_…`、`CODEX_…`）不会传给命令行，请用账号登录。
- 没设代理环境变量、本机 7897 端口又有程序在听（Clash Verge 的默认端口）时，会把它当代理用。不想这样就自己设好 `HTTPS_PROXY`。
- 装好了还显示「还没装」：点「重新检查」；还不行就全部退出再打开。

## 连别的机器

设置 →「别的机器」，填 `用户名@地址`，就能让 AI 在另一台 Mac 或 Linux 上干活，在这边看、在这边聊。用的是那台机器上装好的 AI 和登录，关掉这边它也接着干。连上以后，那台的会话也在左栏里，可以切换看哪一台的。（刚做好，还没在很多机器上试过。）

- 那台机器要能用 SSH 密钥登录。Mac 先在「系统设置 → 通用 → 共享」里打开「远程登录」。软件不问也不存密码；第一次连要你自己在终端里核对指纹。
- 会先问你，再往那台机器的 `~/.ai-hub-remote` 放一份后台；没有 Node 24 就从 nodejs.org 下载官方的，核对校验值。不用管理员权限。那边的后台不开网络端口，只能经 SSH 连进去。
- 那边装命令行：Claude 用 `curl -fsSL https://claude.ai/install.sh | bash`，GPT 用 `npm install -g @openai/codex`。
- 卸载：在设置里「停掉那边的后台」，再到那台机器上删掉 `~/.ai-hub-remote`。
- 还做不到：拖文件、听写和系统通知只在本机的界面里有；远程不支持 Windows。

## 关掉和卸载

Windows：

- 点 × 会收到右下角托盘（可能藏在 `^` 里），正在干的活和定时任务照常跑。右键托盘图标 →「全部退出」才是真的停。
- 默认不会开机自启，要的话在设置或托盘菜单里打开。电脑睡着或没开软件时，定时任务不会跑。
- **更新**：0.3.0 起自动更新：每天查一次，有新版先在后台下好，点左下角「换上新版」或下次打开时换上；换之前备份聊天记录，新版打不开就自动退回。设置 → 软件里能关。从 0.2.0 升上来要手动一次：全部退出 → 删掉旧的 `AI 总管` 文件夹 → 把新版解压到同一个位置，会话和设置不在这个文件夹里，不会丢。
- **卸载**：先在设置里关掉开机自启，全部退出，然后删掉解压出来的文件夹。

Linux：`ai-hub stop` 停后台，`ai-hub update` 换上已经下好的新版。从 0.2.0 升上来先停掉，删掉旧的 `~/ai-hub`，再解压新版。卸载先跑 `ai-hub uninstall`，再删这个文件夹。

聊天记录会自动备份到数据文件夹的 `backups`：每天一份，留三份；数据库升级前也会留一份。

你的数据在 Windows 的 `%USERPROFILE%\.ai-hub`、Linux 的 `~/.ai-hub`（索引、设置、草稿、改动前的快照）。不想留就一起删，三家自己的会话文件不在里面。

## 你该知道的

- **打字框下面可以切换 AI 权限**：只读、改前先问（默认）、全放行。全放行时 AI 能直接改文件、跑命令，权限和你自己的账号一样大，不只限于选的那个文件夹。先拿有 Git 的文件夹试。同题对比、复核和定时任务默认只读。这个设置不管群聊：群聊里 AI 会直接改文件、跑命令，不会先问。
- 群聊、对比、复核每多一家，就多花一家的额度；定时任务没人看着也会花。
- 拉群、对比、换人接着干，会把同样的内容发给那几家公司。公司的或敏感的资料先想清楚。
- 界面只接受本机访问（`127.0.0.1:4777`），别的网页调用不了；但本机上的其他程序拦不住。常见样子的密钥显示时会遮住，不保证全认得出来。索引存在本机，没有加密。
- 三家的命令行更新很快。哪天聊天不正常，先看左下角的「自检」。
- 这是个人作品，和 Anthropic、OpenAI、Google 都没有关系。

## 从源码跑

要 Node.js 24 或更新，没有别的依赖。

```
node --no-warnings server/main.mjs        # 只开后台，然后用浏览器打开 http://127.0.0.1:4777
powershell -ExecutionPolicy Bypass -File launcher/build.ps1   # 编译窗口程序，用系统自带的编译器
powershell -ExecutionPolicy Bypass -File launcher/pack.ps1    # 打包，结果在 dist
bash launcher/linux/pack.sh "$(command -v node)"              # 在 Linux 上打包
npm test
```

后台在 `server/`，网页在 `web/`（原生 JS，没有构建步骤），Windows 的窗口程序是 `launcher/launcher.cs`，Linux 的启动脚本是 `launcher/linux/ai-hub`。设计说明看 `SPEC.md` 和 `UI-PLAN.md`。

`launcher/webview2` 里是微软的 [WebView2](https://www.nuget.org/packages/Microsoft.Web.WebView2) 组件，按它自己的许可证分发。`web/katex` 是排公式用的 [KaTeX](https://katex.org)（MIT）。其余部分用 MIT 许可证。
