# AI Hub (AI 总管)

[简体中文](../../README.md) · [English](README.en.md) · **繁體中文** · [日本語](README.ja.md) · [한국어](README.ko.md) · [Español](README.es.md) · [Français](README.fr.md) · [Deutsch](README.de.md) · [Português](README.pt-BR.md) · [Русский](README.ru.md)

AI Hub 把 Claude Code、Codex (GPT) 和 Antigravity (Gemini) 命令列工具放在同一個視窗裡。一個問題可以比較三份回答、在額度用完時切換到另一個 AI，也能復原出錯的修改。它使用你原本就有的工具和帳號，在你的電腦上執行，沒有自己的伺服器。

**[網站](https://a3401222006-bit.github.io/ai-hub/)** · **[下載](https://github.com/a3401222006-bit/ai-hub/releases/latest)** · **[使用說明](../GUIDE.md)**

![一個問題送給三個 AI，回答並排顯示](compare.zh-TW.jpg)

<sub>圖中的對話和回答都是示範內容。</sub>

## 可以做什麼

- **集中在同一處看**：三個工具的對話都在左側邊欄。可以搜尋、釘選、繼續對話；瀏覽不會改動原本的對話檔案。
- **比較回答**：把一個問題送給兩三個 AI，並排看回答，再選其中一個繼續。
- **交接工作**：某個額度用完時，把摘要交給另一個 AI。
- **群組對話與交辦**：把幾個 AI 放在同一個對話裡，用 @ 呼叫其中一個。它們也能互相交辦工作並審查。
- **看得見，也能復原**：查看哪個檔案有改動、跑了哪個測試。可以復原整輪，或接受與拒絕小區塊（需要 Git）。
- **狀態台**：誰正在忙、誰在等你，以及還剩多少額度。
- **不只這三個**：可以在設定裡加入 Grok、Qwen、Kimi、DeepSeek 等其他工具，或把 [ADDING-AI.md](../../ADDING-AI.md) 交給你的 AI，讓它來處理。

排程任務、計畫模式、終端機、桌面水滴和其他電腦的用法，都寫在[使用說明](../GUIDE.md)裡。

![狀態台](board.zh-TW.jpg)

## 安裝

請先安裝並登入至少一個命令列工具（[怎麼做](../GUIDE.md#三家的命令行)）。

| 系統 | 方式 |
| --- | --- |
| Windows 11 (64-bit) | [下載](https://github.com/a3401222006-bit/ai-hub/releases/latest) `win-x64.zip`，把整個資料夾解壓縮到固定位置，雙擊 `AI 总管.exe` |
| Linux (x64 / ARM64) | [下載](https://github.com/a3401222006-bit/ai-hub/releases/latest) `tar.gz`，執行 `tar -xzf ai-hub-*.tar.gz -C ~`，再執行 `~/ai-hub/ai-hub install` |
| Mac | 目前沒有安裝檔。可以花一兩分鐘[自己建置](../GUIDE.md#mac) |

因為沒有付費的程式碼簽章憑證，Windows 會顯示「Windows 已保護您的電腦」。如果檔案是從這裡下載的，請點「其他資訊」→「仍要執行」。如果不想這麼做，也可以[從原始碼建置](../GUIDE.md#从源码跑)。

## 先知道這幾件事

- 預設情況下，AI 在修改檔案或執行指令前會先詢問。開啟「完全放行」後，它們擁有和你帳號相同的權限。**群組對話是例外：在那裡，AI 不會先問就直接執行。**
- 群組對話、同題比較和交接都會把相同的內容送給每個參與的 AI，而且各自會消耗自己的額度。
- 這是個人專案，與 Anthropic、OpenAI 或 Google 無關。

更多說明請見[使用說明](../GUIDE.md#你该知道的)。

## 開發

Node.js 24 或更新版本，沒有其他相依套件：

```
node --no-warnings server/main.mjs   # open http://127.0.0.1:4777
npm test
```

設計筆記放在 [SPEC.md](../../SPEC.md) 和 [UI-PLAN.md](../../UI-PLAN.md)（中文）。建置與打包的方式請見[使用說明](../GUIDE.md#从源码跑)。網站在 `site/`，可以用 `node site/build.mjs --serve` 預覽。

採用 MIT 授權。`launcher/webview2` 是 Microsoft 的 WebView2 元件，適用它自己的授權；`web/katex` 是 [KaTeX](https://katex.org)（MIT）。
