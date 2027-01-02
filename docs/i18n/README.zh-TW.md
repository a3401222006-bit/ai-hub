# GluB

<sub>原名「AI 总管」（AI Hub）。</sub>

[简体中文](../../README.md) · [English](README.en.md) · **繁體中文** · [日本語](README.ja.md) · [한국어](README.ko.md) · [Español](README.es.md) · [Français](README.fr.md) · [Deutsch](README.de.md) · [Português](README.pt-BR.md) · [Русский](README.ru.md)

GluB 把你使用的 AI 放在同一個視窗裡。內建 Claude、GPT 和 Gemini，也可以加入 Grok、Qwen、Kimi、DeepSeek、GitHub Copilot 等其他 AI。一個問題可以比較多份回答、在額度用完時切換到另一個 AI，也能復原出錯的修改。它使用你原本就有的命令列工具（Claude Code、Codex、Antigravity 等）和帳號，在你的電腦上執行，沒有自己的伺服器。

**[網站](https://a3401222006-bit.github.io/ai-hub/)** · **[下載](https://github.com/a3401222006-bit/ai-hub/releases/latest)** · **[使用說明](../GUIDE.md)**

![一個問題送給三個 AI，回答並排顯示](compare.zh-TW.jpg)

<sub>圖中的對話和回答都是示範內容。</sub>

## 桌面水滴

![桌面水滴：等你決定、互相幫忙、額度用完](../drops.png)

一家 AI 一顆水滴，浮在桌面上。水位是剩下的額度；冒泡是在工作，頭上有黃珠是等你決定，融成一團是在互相幫忙，水乾了就是額度用完了。可以拖、可以甩，也會互相碰撞；點一下就能看它在忙什麼，還能直接交代一句。水裡可以養小魚，也可以換成表情，你加進來的 AI 還能自己畫一套。

目前只有 Windows 有，預設關閉，可在設定或系統匣選單開啟。[官網](https://a3401222006-bit.github.io/ai-hub/)上可以先拖著玩。

## 可以做什麼

- **集中在同一處看**：所有 AI 的對話都在左側邊欄。可以搜尋、釘選、繼續對話；瀏覽不會改動原本的對話檔案。
- **用你喜歡的 AI**：Claude、GPT 和 Gemini 裝好對應的工具就能用。可以在設定裡加入 Grok、Qwen Code、Kimi Code、DeepSeek、GitHub Copilot、OpenCode 或 CodeBuddy。如果不在清單上，把 [ADDING-AI.md](../../ADDING-AI.md) 交給你的 AI，讓它來處理。
- **比較回答**：把一個問題送給兩三個 AI，並排看回答，再選其中一個繼續。
- **額度用完也能繼續**：先讓另一個 AI 暫時接手，額度重設後 GluB 會切回來；也可以附上摘要，直接把工作交接過去。
- **群組對話與交辦**：把幾個 AI 放在同一個對話裡，用 @ 呼叫其中一個。它們也能互相交辦工作並審查。
- **會先問你**：AI 在修改檔案或執行指令前需要你的同意。你也可以選擇「唯讀」或「完全放行」。遇到比較大的工作，可以先從計畫開始，或設定目標讓 AI 逐步完成。
- **看得見，也能復原**：查看哪個檔案有改動、跑了哪個測試。可以復原整輪，或接受與拒絕小區塊（需要 Git）。
- **側邊面板**：檔案、變更、網頁和終端機。在 Windows 上，AI 也能幫你讀取和點擊網頁，點擊前會先詢問；你還可以截下網頁的一部分來發問。
- **用手機接著做**：用 Tailscale 把手機和電腦連起來，就能在手機瀏覽器裡看對話、傳訊息和核准操作。每台裝置都有自己的權限。
- **狀態台**：誰正在忙、誰在等你，以及還剩多少額度。

排程任務、角色、用量統計，以及在另一台 Mac 或 Linux 電腦上執行 AI 的用法，都寫在[使用說明](../GUIDE.md)裡。

![狀態台](board.zh-TW.jpg)

## 安裝

請先安裝並登入至少一個命令列工具（[怎麼做](../GUIDE.md#三家的命令行)）。

| 系統 | 方式 |
| --- | --- |
| Windows 11 (64-bit) | [下載](https://github.com/a3401222006-bit/ai-hub/releases/latest) `win-x64.zip`，把整個資料夾解壓縮到固定位置，雙擊 `GluB.exe` |
| Linux (x64 / ARM64) | [下載](https://github.com/a3401222006-bit/ai-hub/releases/latest) `tar.gz`，執行 `tar -xzf ai-hub-*.tar.gz -C ~`，再執行 `~/ai-hub/ai-hub install` |
| Mac | 目前沒有安裝檔。可以花一兩分鐘[自己建置](../GUIDE.md#mac) |

因為沒有付費的程式碼簽章憑證，Windows 會顯示「Windows 已保護您的電腦」。如果檔案是從這裡下載的，請點「其他資訊」→「仍要執行」。如果不想這麼做，也可以[從原始碼建置](../GUIDE.md#从源码跑)。

## 先知道這幾件事

- 預設情況下，AI 在修改檔案或執行指令前會先詢問。開啟「完全放行」後，它們擁有和你帳號相同的權限。**群組對話裡，每個 AI 都會遵守你選的權限，接力時也一樣。**
- 群組對話、同題比較和交接都會把相同的內容送給每個參與的 AI，而且各自會消耗自己的額度。
- 這是個人專案，與 Anthropic、OpenAI、Google 或任何其他 AI 供應商無關。

更多說明請見[使用說明](../GUIDE.md#你该知道的)。

## 開發

Node.js 24 或更新版本，沒有其他相依套件：

```
node --no-warnings server/main.mjs   # open http://127.0.0.1:4777
npm test
```

設計筆記放在 [SPEC.md](../../SPEC.md) 和 [UI-PLAN.md](../../UI-PLAN.md)（中文）。建置與打包的方式請見[使用說明](../GUIDE.md#从源码跑)。網站在 `site/`，可以用 `node site/build.mjs --serve` 預覽。

採用 MIT 授權。`launcher/webview2` 是 Microsoft 的 WebView2 元件，適用它自己的授權；`web/katex` 是 [KaTeX](https://katex.org)（MIT）。
