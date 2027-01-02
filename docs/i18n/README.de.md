# GluB

<sub>Früher AI Hub (AI 总管).</sub>

[简体中文](../../README.md) · [English](README.en.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Español](README.es.md) · [Français](README.fr.md) · **Deutsch** · [Português](README.pt-BR.md) · [Русский](README.ru.md)

GluB vereint die KIs, die du nutzt, in einem Fenster. Claude, GPT und Gemini sind eingebaut, und du kannst Grok, Qwen, Kimi, DeepSeek, GitHub Copilot und andere hinzufügen. Vergleiche Antworten auf eine Frage, wechsle zu einer anderen KI, wenn ein Kontingent aufgebraucht ist, und mache Änderungen rückgängig, die schiefgegangen sind. Es nutzt die Kommandozeilen-Tools (Claude Code, Codex, Antigravity usw.) und Konten, die du bereits hast, läuft auf deinem Computer und hat keinen eigenen Server.

**[Website](https://a3401222006-bit.github.io/ai-hub/en/)** · **[Download](https://github.com/a3401222006-bit/ai-hub/releases/latest)** · **[Anleitung](../GUIDE.en.md)**

![Eine Frage an drei KIs, mit den Antworten nebeneinander](compare.de.jpg)

<sub>Die gezeigten Sitzungen und Antworten sind Demo-Inhalte.</sub>

## Desktop-Tropfen

![Desktop-Tropfen: wartet auf dich, helfen sich, Kontingent aufgebraucht](../drops.png)

Jede KI bekommt einen Tropfen, der auf dem Desktop schwebt. Der Wasserstand zeigt das restliche Kontingent. Blasen heißen: Sie arbeitet. Eine gelbe Perle heißt: Sie wartet auf dich. Verschmolzene Tropfen helfen sich gegenseitig, ein trockener Tropfen hat kein Kontingent mehr. Du kannst sie ziehen, werfen und zusammenstoßen lassen. Klicke einen an, um zu sehen, was die KI gerade macht, oder um ihr eine Nachricht zu schicken. Innen schwimmt ein Fisch, oder du wechselst zu Gesichtern; hinzugefügte KIs können eigene zeichnen.

Bisher nur unter Windows und standardmäßig aus: in den Einstellungen oder im Tray-Menü einschalten. Auf der [Website](https://a3401222006-bit.github.io/ai-hub/en/) (Englisch) kannst du sie vorher ausprobieren.

## Was du damit machen kannst

- **Alles an einem Ort sehen**: Sitzungen aller KIs stehen in der linken Seitenleiste. Du kannst sie durchsuchen, anheften und fortsetzen; beim Durchsehen werden die ursprünglichen Sitzungsdateien nicht verändert.
- **Die KIs nutzen, die du magst**: Claude, GPT und Gemini funktionieren, sobald ihre Tools installiert sind. Füge Grok, Qwen Code, Kimi Code, DeepSeek, GitHub Copilot, OpenCode oder CodeBuddy in den Einstellungen hinzu. Für eine KI, die nicht in der Liste steht, gib [ADDING-AI.md](../../ADDING-AI.md) deiner KI und lass sie das erledigen.
- **Antworten vergleichen**: Schicke eine Frage an zwei oder drei KIs, lies die Antworten nebeneinander und mache mit einer davon weiter.
- **Weitermachen, wenn ein Kontingent aufgebraucht ist**: Lass eine andere KI einspringen, und GluB wechselt zurück, sobald das Kontingent zurückgesetzt wird. Oder übergib die Arbeit dauerhaft mit einer Zusammenfassung.
- **Gruppenchat und Delegation**: Hole mehrere KIs in eine Sitzung und sprich eine davon mit @ an. Sie können sich auch gegenseitig Aufgaben übertragen und sie prüfen.
- **Sie fragen vorher**: KIs brauchen deine Zustimmung, bevor sie Dateien bearbeiten oder Befehle ausführen. Du kannst auch Nur Lesen oder Vollzugriff wählen. Bei größeren Aufgaben kannst du mit einem Plan starten oder ein Ziel festlegen und die KI es abarbeiten lassen.
- **Ansehen, rückgängig machen**: Sieh nach, welche Datei geändert wurde und welcher Test lief. Mache einen ganzen Durchgang rückgängig oder übernimm und verwirf kleine Abschnitte (erfordert Git).
- **Seitenbereich**: Dateien, Änderungen, Webseiten und ein Terminal. Unter Windows können KIs auch Webseiten für dich lesen und anklicken und fragen vor dem Klick nach; außerdem kannst du einen Teil einer Seite ausschneiden und etwas dazu fragen.
- **Vom Handy aus weitermachen**: Verbinde Handy und Computer über Tailscale, dann kannst du im Browser des Handys Sitzungen lesen, Nachrichten senden und Aktionen freigeben. Jedes Gerät bekommt seine eigenen Berechtigungen.
- **Statusübersicht**: wer beschäftigt ist, wer auf dich wartet und wie viel Kontingent noch übrig ist.

Geplante Aufgaben, Rollen, Nutzungsstatistiken und das Ausführen von KIs auf einem anderen Mac- oder Linux-Rechner werden in der [Anleitung](../GUIDE.en.md) erklärt.

![Statusübersicht](board.de.jpg)

## Installation

Installiere zuerst mindestens ein Kommandozeilen-Tool und melde dich dort an ([wie](../GUIDE.en.md#the-three-command-line-tools)).

| System | So geht's |
| --- | --- |
| Windows 11 (64-Bit) | `win-x64.zip` [herunterladen](https://github.com/a3401222006-bit/ai-hub/releases/latest), den gesamten Ordner an einen dauerhaften Ort entpacken und `GluB.exe` doppelklicken |
| Linux (x64 / ARM64) | Die `tar.gz` [herunterladen](https://github.com/a3401222006-bit/ai-hub/releases/latest), `tar -xzf ai-hub-*.tar.gz -C ~` ausführen, dann `~/ai-hub/ai-hub install` |
| Mac | Noch kein Installer. In ein bis zwei Minuten [selbst bauen](../GUIDE.en.md#mac) |

Es gibt kein kostenpflichtiges Code-Signing-Zertifikat, daher zeigt Windows „Der Computer wurde durch Windows geschützt“ an. Wenn du es von hier heruntergeladen hast, klicke auf „Weitere Informationen“ → „Trotzdem ausführen“. Wenn du das lieber nicht möchtest, [baue es aus dem Quellcode](../GUIDE.en.md#run-from-source).

## Das solltest du vorher wissen

- Standardmäßig fragen KIs nach, bevor sie Dateien bearbeiten oder Befehle ausführen. Mit Vollzugriff haben sie dieselben Rechte wie dein eigenes Konto. **Im Gruppenchat gelten die gewählten Berechtigungen für alle Mitglieder, auch wenn sie einander das Wort übergeben.**
- Gruppenchats, Vergleiche und Übergaben senden denselben Inhalt an jede beteiligte KI, und jede nutzt dabei ihr eigenes Kontingent.
- Dies ist ein privates Projekt und steht in keiner Verbindung zu Anthropic, OpenAI, Google oder einem anderen KI-Anbieter.

Mehr dazu in der [Anleitung](../GUIDE.en.md#what-you-should-know).

## Entwicklung

Node.js 24 oder neuer, keine weiteren Abhängigkeiten:

```
node --no-warnings server/main.mjs   # open http://127.0.0.1:4777
npm test
```

Entwurfsnotizen stehen in [SPEC.md](../../SPEC.md) und [UI-PLAN.md](../../UI-PLAN.md) (auf Chinesisch). Zum Bauen und Paketieren siehe die [Anleitung](../GUIDE.en.md#run-from-source). Die Website liegt in `site/`; eine Vorschau startest du mit `node site/build.mjs --serve`.

MIT-Lizenz. `launcher/webview2` ist Microsofts WebView2-Komponente unter einer eigenen Lizenz; `web/katex` ist [KaTeX](https://katex.org) (MIT).
