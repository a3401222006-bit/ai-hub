# AI Hub (AI 总管)

[简体中文](../../README.md) · [English](README.en.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Español](README.es.md) · [Français](README.fr.md) · **Deutsch** · [Português](README.pt-BR.md) · [Русский](README.ru.md)

AI Hub vereint die Kommandozeilen-Tools Claude Code, Codex (GPT) und Antigravity (Gemini) in einem Fenster. Vergleiche drei Antworten auf eine Frage, wechsle zu einer anderen KI, wenn ein Kontingent aufgebraucht ist, und mache Änderungen rückgängig, die schiefgegangen sind. Es nutzt die Tools und Konten, die du bereits hast, läuft auf deinem Computer und hat keinen eigenen Server.

**[Website](https://a3401222006-bit.github.io/ai-hub/en/)** · **[Download](https://github.com/a3401222006-bit/ai-hub/releases/latest)** · **[Anleitung](../GUIDE.en.md)**

![Eine Frage an drei KIs, mit den Antworten nebeneinander](compare.de.jpg)

<sub>Die gezeigten Sitzungen und Antworten sind Demo-Inhalte.</sub>

## Was du damit machen kannst

- **Alles an einem Ort sehen**: Sitzungen aus allen drei Tools stehen in der linken Seitenleiste. Du kannst sie durchsuchen, anheften und fortsetzen; beim Durchsehen werden die ursprünglichen Sitzungsdateien nicht verändert.
- **Antworten vergleichen**: Schicke eine Frage an zwei oder drei KIs, lies die Antworten nebeneinander und mache mit einer davon weiter.
- **Arbeit übergeben**: Wenn ein Kontingent aufgebraucht ist, übergib eine Zusammenfassung an eine andere KI.
- **Gruppenchat und Delegation**: Hole mehrere KIs in eine Sitzung und sprich eine davon mit @ an. Sie können sich auch gegenseitig Aufgaben übertragen und sie prüfen.
- **Ansehen, rückgängig machen**: Sieh nach, welche Datei geändert wurde und welcher Test lief. Mache einen ganzen Durchgang rückgängig oder übernimm und verwirf kleine Abschnitte (erfordert Git).
- **Statusübersicht**: wer beschäftigt ist, wer auf dich wartet und wie viel Kontingent noch übrig ist.
- **Mehr als diese drei**: Füge Grok, Qwen, Kimi, DeepSeek und andere in den Einstellungen hinzu oder gib [ADDING-AI.md](../../ADDING-AI.md) deiner KI und lass sie das erledigen.

Geplante Aufgaben, der Plan-Modus, das Terminal, der Desktop-Tropfen und andere Rechner werden in der [Anleitung](../GUIDE.en.md) erklärt.

![Statusübersicht](board.de.jpg)

## Installation

Installiere zuerst mindestens ein Kommandozeilen-Tool und melde dich dort an ([wie](../GUIDE.en.md#the-three-command-line-tools)).

| System | So geht's |
| --- | --- |
| Windows 11 (64-Bit) | `win-x64.zip` [herunterladen](https://github.com/a3401222006-bit/ai-hub/releases/latest), den gesamten Ordner an einen dauerhaften Ort entpacken und `AI 总管.exe` doppelklicken |
| Linux (x64 / ARM64) | Die `tar.gz` [herunterladen](https://github.com/a3401222006-bit/ai-hub/releases/latest), `tar -xzf ai-hub-*.tar.gz -C ~` ausführen, dann `~/ai-hub/ai-hub install` |
| Mac | Noch kein Installer. In ein bis zwei Minuten [selbst bauen](../GUIDE.en.md#mac) |

Es gibt kein kostenpflichtiges Code-Signing-Zertifikat, daher zeigt Windows „Der Computer wurde durch Windows geschützt“ an. Wenn du es von hier heruntergeladen hast, klicke auf „Weitere Informationen“ → „Trotzdem ausführen“. Wenn du das lieber nicht möchtest, [baue es aus dem Quellcode](../GUIDE.en.md#run-from-source).

## Das solltest du vorher wissen

- Standardmäßig fragen KIs nach, bevor sie Dateien bearbeiten oder Befehle ausführen. Mit Vollzugriff haben sie dieselben Rechte wie dein eigenes Konto. **Der Gruppenchat ist die Ausnahme: Dort handeln KIs, ohne zu fragen.**
- Gruppenchats, Vergleiche und Übergaben senden denselben Inhalt an jede beteiligte KI, und jede nutzt dabei ihr eigenes Kontingent.
- Dies ist ein privates Projekt und steht in keiner Verbindung zu Anthropic, OpenAI oder Google.

Mehr dazu in der [Anleitung](../GUIDE.en.md#what-you-should-know).

## Entwicklung

Node.js 24 oder neuer, keine weiteren Abhängigkeiten:

```
node --no-warnings server/main.mjs   # open http://127.0.0.1:4777
npm test
```

Entwurfsnotizen stehen in [SPEC.md](../../SPEC.md) und [UI-PLAN.md](../../UI-PLAN.md) (auf Chinesisch). Zum Bauen und Paketieren siehe die [Anleitung](../GUIDE.en.md#run-from-source). Die Website liegt in `site/`; eine Vorschau startest du mit `node site/build.mjs --serve`.

MIT-Lizenz. `launcher/webview2` ist Microsofts WebView2-Komponente unter einer eigenen Lizenz; `web/katex` ist [KaTeX](https://katex.org) (MIT).
