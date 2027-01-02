# AI Hub (AI 总管)

[简体中文](../../README.md) · [English](README.en.md) · [繁體中文](README.zh-TW.md) · **日本語** · [한국어](README.ko.md) · [Español](README.es.md) · [Français](README.fr.md) · [Deutsch](README.de.md) · [Português](README.pt-BR.md) · [Русский](README.ru.md)

AI Hub は、お使いの AI を 1 つのウィンドウにまとめるツールです。Claude、GPT、Gemini が組み込まれており、Grok、Qwen、Kimi、DeepSeek、GitHub Copilot なども追加できます。1 つの質問に対する回答を比較したり、利用枠がなくなったときに別の AI に切り替えたり、うまくいかなかった編集を元に戻したりできます。すでにお使いのコマンドラインツール（Claude Code、Codex、Antigravity など）とアカウントをそのまま使用し、お使いのパソコン上で動作します。独自のサーバーはありません。

**[Web サイト](https://a3401222006-bit.github.io/ai-hub/en/)** · **[ダウンロード](https://github.com/a3401222006-bit/ai-hub/releases/latest)** · **[ガイド](../GUIDE.en.md)**

![1 つの質問を 3 つの AI に送り、回答を並べて表示](compare.ja.jpg)

<sub>表示されているセッションと回答はデモ用の内容です。</sub>

## できること

- **ひとまとめに表示**: すべての AI のセッションが左サイドバーに並びます。検索やピン留め、再開ができ、閲覧するだけでは元のセッションファイルは変更されません。
- **好みの AI を利用**: Claude、GPT、Gemini は、それぞれのツールをインストールすれば使えます。Grok、Qwen Code、Kimi Code、DeepSeek、GitHub Copilot、OpenCode、CodeBuddy は設定から追加できます。一覧にない AI は、[ADDING-AI.md](../../ADDING-AI.md) を AI に渡して作業を任せられます。
- **回答の比較**: 1 つの質問を 2 つまたは 3 つの AI に送り、回答を並べて読んで、そのうちの 1 つで作業を続けられます。
- **利用枠がなくなっても作業を継続**: 別の AI に一時的に代わりを任せ、利用枠がリセットされたら AI Hub が元の AI に戻します。または、要約を渡してそのまま完全に引き継ぐこともできます。
- **グループチャットと委任**: 複数の AI を 1 つのセッションにまとめ、@ を使って特定の AI を呼び出せます。AI 同士で作業を任せ合ったり、レビューしたりすることもできます。
- **実行前に確認**: AI はファイルの編集やコマンドの実行前に確認を求めます。「読み取り専用」や「すべて許可」も選べます。大きな作業では、計画から始めることも、ゴールを設定して AI に進めてもらうこともできます。
- **変更の確認と取り消し**: どのファイルが変更され、どのテストが実行されたかを確認できます。1 ターン全体を元に戻したり、変更の一部だけを採用・却下したりできます（Git が必要です）。
- **サイドパネル**: ファイル、変更内容、Web ページ、ターミナルを表示できます。Windows では、AI が代わりに Web ページを読んだりクリックしたりすることもでき（クリック前に確認します）、ページの一部を切り取って質問することもできます。
- **スマートフォンから続行**: スマートフォンとパソコンを Tailscale で接続すると、スマートフォンのブラウザーからセッションの閲覧、メッセージの送信、操作の承認ができます。デバイスごとに個別の権限が設定されます。
- **ステータスボード**: どの AI が作業中か、返答待ちか、利用枠がどれだけ残っているかを確認できます。

スケジュールされたタスク、役割、使用量の統計、デスクトップしずく、別の Mac や Linux マシンでの AI の実行については [ガイド](../GUIDE.en.md) を参照してください。

![ステータスボード](board.ja.jpg)

## インストール

最初に、少なくとも 1 つのコマンドラインツールをインストールしてサインインしてください（[手順](../GUIDE.en.md#the-three-command-line-tools)）。

| OS | 手順 |
| --- | --- |
| Windows 11 (64-bit) | `win-x64.zip` を[ダウンロード](https://github.com/a3401222006-bit/ai-hub/releases/latest)し、フォルダごとそのまま置いておける場所に展開して、`AI 总管.exe` をダブルクリック |
| Linux (x64 / ARM64) | `tar.gz` を[ダウンロード](https://github.com/a3401222006-bit/ai-hub/releases/latest)し、`tar -xzf ai-hub-*.tar.gz -C ~` を実行してから `~/ai-hub/ai-hub install` を実行 |
| Mac | インストーラーはまだありません。1〜2 分で[自分でビルド](../GUIDE.en.md#mac)できます |

有料のコード署名証明書がないため、Windows では「Windows によって PC が保護されました」と表示されます。ここからダウンロードしたものであれば、「詳細情報」→「実行」をクリックしてください。避けたい場合は、[ソースからビルド](../GUIDE.en.md#run-from-source)することもできます。

## はじめに知っておくこと

- デフォルトでは、AI はファイルの編集やコマンドの実行前に確認します。「すべて許可」にすると、お使いのアカウントと同じ権限を持ちます。**グループチャットは例外で、そこでは確認なしで実行します。**
- グループチャット、比較、引き継ぎでは、参加しているすべての AI に同じ内容が送信され、それぞれの利用枠を消費します。
- これは個人プロジェクトであり、Anthropic、OpenAI、Google、その他の AI プロバイダーとは関係ありません。

詳しくは[ガイド](../GUIDE.en.md#what-you-should-know)を参照してください。

## 開発

Node.js 24 以降が必要です（その他の依存関係はありません）:

```
node --no-warnings server/main.mjs   # open http://127.0.0.1:4777
npm test
```

設計メモは [SPEC.md](../../SPEC.md) と [UI-PLAN.md](../../UI-PLAN.md)（中国語）にあります。ビルドとパッケージングについては[ガイド](../GUIDE.en.md#run-from-source)を参照してください。Web サイトは `site/` にあり、`node site/build.mjs --serve` でプレビューできます。

MIT ライセンスです。`launcher/webview2` は Microsoft の WebView2 コンポーネントで、独自のライセンスに従います。`web/katex` は [KaTeX](https://katex.org)（MIT）です。
