# AI 总管 (AI Hub)

[简体中文](../../README.md) · [English](README.en.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Español](README.es.md) · [Français](README.fr.md) · **Deutsch** · [Português](README.pt-BR.md) · [Русский](README.ru.md)

AI Hub vereint die Kommandozeilenprogramme Claude Code, Codex (GPT) und Antigravity (Gemini) in einem Fenster. Du kannst einzeln mit ihnen chatten, gemeinsam in der Gruppe beraten oder drei Antworten auf dieselbe Frage vergleichen. Die KIs können sich auch gegenseitig Aufgaben übertragen und die Ergebnisse prüfen. Weitere Anbieter wie DeepSeek kannst du hinzufügen. AI Hub läuft unter Windows und Linux.

AI Hub nutzt die bereits auf deinem Rechner installierten Kommandozeilenprogramme und deine eigenen Konten. Es läuft nur lokal und hat keinen eigenen Server. Das jeweilige Programm schickt deine Nachrichten und die Dateien, die die KI einsehen muss, direkt an den zugehörigen Anbieter.

![Antworten auf dieselbe Frage im Vergleich](compare.de.jpg)

Die Oberfläche ist in 10 Sprachen verfügbar, richtet sich standardmäßig nach dem System und lässt sich in den Einstellungen ändern. Ein installiertes Programm reicht aus. Für Gruppenchats, Vergleiche, Rückfragen bei einer anderen KI und Prüfungen brauchst du mindestens zwei Anbieter.

## Was du tun kannst

- **Alle Chats im Blick behalten**. Links findest du die Chats der drei Anbieter nach Zeit oder Projekt gruppiert. Du kannst sie durchsuchen, anheften, in eigene Bereiche ziehen und fortsetzen. Beim Lesen und Suchen bleiben die ursprünglichen Chatdateien unverändert. Wenn du wieder schreibst, speichert das Kommandozeilenprogramm des Anbieters deine Nachricht darin.
- **Desktop-Apps parallel nutzen**. In einem Chat, der in der ChatGPT-App geöffnet ist, kannst du hier weiterschreiben. Die App antwortet. Wechselst du zwischen AI Hub und der Claude-Desktop-App, gleicht AI Hub die Verläufe ab und ergänzt hier fehlende Nachrichtenwechsel. Damit die Claude-Desktop-App auch von deinen Gesprächen hier erfährt, musst du selbst einen Hook hinzufügen. Siehe `server/recall.mjs` in `SPEC.md`. Hier neu erstellte Chats erscheinen auch in den Desktop-Apps der jeweiligen Anbieter (das lässt sich in den Einstellungen ausschalten).
- **Rollen (optional)**. Beschreibe unter Einstellungen → Rollen (设置 → 角色), wie die KI vorgehen soll, oder nutze ein Beispiel wie Lektor oder Prüfer. Wähle die Rolle beim Start eines Chats oder wechsle sie währenddessen links neben dem Eingabefeld. Lässt du das KI-Feld leer, antwortet der aktuelle Anbieter. Du kannst auch einfach loschatten.
- **Arbeit übergeben**. Ist dein Kontingent bei einem Anbieter erschöpft, gib einem anderen eine Zusammenfassung, damit er weitermachen kann.
- **Gruppenchat**. Mehrere Anbieter teilen sich einen Chat. Einer antwortet zuerst und ruft mit @ weitere hinzu. Danach kannst du einen anderen die Antwort prüfen lassen.
- **Weitere Anbieter**. Unter Einstellungen → KI hinzufügen (设置 → 加一家 AI) kannst du Grok, Qwen, Kimi, DeepSeek und weitere hinzufügen. Die Bedienung ist gleich. Fehlt ein Anbieter in der Liste, schick deiner KI [ADDING-AI.md](../../ADDING-AI.md). Sie richtet ihn nach der Anleitung ein. Prüfe das Ergebnis und klicke auf Zulassen (允许).
- **Antworten vergleichen**. Stelle zwei oder drei Anbietern dieselbe Frage, lies die Antworten nebeneinander und wähle aus, mit wem du weiterschreibst.
- **Arbeit verfolgen**. Ein leicht verständlicher Satz zeigt, welche Datei die KI geändert oder welchen Test sie ausgeführt hat. Mit installiertem Git kannst du einen ganzen Durchlauf rückgängig machen, einzelne Dateien oder Abschnitte annehmen oder ablehnen und an einer Zeile einen Änderungswunsch hinterlassen. Andere Folgen von Befehlen lassen sich hier nicht rückgängig machen, etwa wenn die KI etwas außerhalb des Ordners gelöscht oder Code bereits ins Remote-Repository gepusht hat.
- **Erst planen oder bis zum Ziel arbeiten**. Im Planmodus wird zuerst ein Plan erstellt und erst nach deiner Zustimmung gearbeitet. Im Zielmodus geht die Arbeit Runde für Runde weiter, bis das Ziel erreicht ist oder du entscheiden musst. Du kannst jederzeit stoppen.
- **Seitenpanel**: Rechts gibt es eine Übersicht und eine Reihe schließbarer Tabs für Dateien, Code, Bilder, Webseiten und Änderungsvergleiche – auch zum direkten Bearbeiten. Webseiten starten sofort beim Öffnen und laufen standardmäßig isoliert. In der Windows-App bietet die rechte Seitenleiste zusätzlich ein Terminal, das sich in ein eigenes Fenster abdocken lässt; in der oberen Leiste gibt es die Schaltfläche „Terminal öffnen“. Du kannst auch einen Seitenchat für eine kurze Frage öffnen, ohne die laufende Arbeit zu unterbrechen.
- **Statusübersicht**: Wer gerade arbeitet, wer auf dich wartet und was nicht geklappt hat. Die Verlaufskarte unten zeigt Branches und Ordner des Projekts und kann geeignete alte Branches aufräumen.
- **Mitten im Gespräch**: Du kannst jederzeit direkt nachhaken, während die KI arbeitet; die Schrittliste und das Feld für den nächsten Schritt helfen dir, den Fortschritt im Blick zu behalten und weiterzumachen. Gib / ein, um die Befehle und Fähigkeiten der Anbieter zu nutzen. Ein Klick auf den Kontext zeigt die Nutzungsdetails. Wird der Chat zu lang, kannst du dort auf „Chat verdichten“ klicken.
- **Eigene Kopie**: Neue Sitzungen können in einer separaten Kopie des Projekts arbeiten, ohne den ursprünglichen Ordner zu blockieren.
- **Desktop-Tropfen**: Lässt sich in der Windows-App über die Einstellungen oder das Tray-Menü einschalten, um den KI-Status direkt auf dem Desktop zu sehen. Standardmäßig aus.
- **Zwischen den KIs**. Ein separates Flussdiagramm zeigt, wer wem welche Aufgabe übertragen hat und was dabei herauskam. Deine eigenen Chats bleiben davon getrennt.
- **Kontingente und Verbrauch**. Prüfe für jeden Anbieter, wie viel übrig ist, wann das Kontingent zurückgesetzt wird und wie viel du täglich verbrauchst.
- **Geplante Aufgaben, Pinnwand für Entscheidungen, Gedächtnis und Regeln**.
- **Ctrl + K**. Suche Chats, rufe Befehle auf oder sag einfach, was erledigt werden soll.
- 10 Farbschemata und für jeden Anbieter ein Gesicht mit wechselnder Mimik.

![Statusübersicht](board.de.jpg)

## Installation

### Windows

Du brauchst Windows 11 mit 64 Bit (Windows 10 wurde nicht getestet). Die Laufzeitumgebung liegt im Archiv. Node.js musst du nicht separat installieren.

1. Lade rechts auf dieser Seite unter **Releases** die Datei `ai-hub-VERSION-win-x64.zip` herunter. Lass Source code aus. **Entpacke das gesamte Archiv** in einen festen Ordner. Starte die Anwendung nicht per Doppelklick direkt im Archiv.
2. Doppelklicke auf `AI 总管.exe`.
3. Beim ersten Start prüft AI Hub, ob alle drei Programme installiert sind. Installiere fehlende Programme mit dem Befehl auf der jeweiligen Karte. Sobald eines bereit ist, kannst du anfangen.

Dein Browser meldet eventuell einen ungewöhnlichen Download. Beim Öffnen zeigt Windows möglicherweise den blauen Bildschirm „Der Computer wurde durch Windows geschützt“. Auch der Virenscanner kann das Programm blockieren. Für die Software wurde kein Codesignaturzertifikat gekauft. Sie ist unsigniert und dem System unbekannt. Vergewissere dich, dass du sie von hier heruntergeladen hast, und klicke auf „Weitere Informationen“ → „Trotzdem ausführen“. Wenn du Bedenken hast, starte das fertige Paket nicht. Kompiliere das Programm wie im letzten Abschnitt beschrieben selbst. Mit `.sha256` kannst du nur prüfen, ob die Datei beim Herunterladen beschädigt wurde. Die Sicherheit der Software lässt sich damit nicht belegen.

Verwende „Als Administrator ausführen“ nicht. Die KI hat dieselben Rechte wie das Programm.

### Linux

Auch hier enthält das Archiv Node.js. Du brauchst keine Root-Rechte und darfst das Programm nicht als root ausführen. Es gibt 64-Bit-Versionen für x86 und ARM.

```bash
tar -xzf ai-hub-*-linux-x64.tar.gz -C ~     # Nach ~/ai-hub entpacken und später nicht verschieben
~/ai-hub/ai-hub install                     # Ins Anwendungsmenü eintragen und den Befehl ai-hub in ~/.local/bin ablegen
~/ai-hub/ai-hub                             # Öffnen
```

Ist Chrome, Chromium, Edge oder Brave installiert, öffnet sich AI Hub in einem eigenen Fenster. Sonst nutzt es den Standardbrowser. Kästchen anstelle chinesischer Zeichen bedeuten, dass eine chinesische Schriftart fehlt. Führe unter Ubuntu / Debian `sudo apt install fonts-noto-cjk` aus. Wenn du das Fenster schließt, läuft der Hintergrunddienst weiter. Mit `ai-hub stop` hältst du ihn an.

- Weitere Befehle sind `ai-hub status` für den Status, `ai-hub autostart on` für den automatischen Start und `ai-hub uninstall` zum Deinstallieren ohne Datenverlust.
- Bei jeder Änderung laufen unter Ubuntu automatisch Tests sowie je eine Installation und Deinstallation. Andere Distributionen wurden nicht ausprobiert. Auch die Anmeldung und das Chatten auf einem echten Linux-Rechner wurden noch nicht getestet. Eröffne bei Problemen bitte ein Issue.
- Ein Symbol im Infobereich und Systembenachrichtigungen gibt es nur unter Windows.
- API-Schlüssel, die du in den Einstellungen einträgst, werden unverschlüsselt in `~/.ai-hub/keys/` gespeichert. Nur dein Konto kann sie lesen (unter Windows werden sie verschlüsselt).

Für den Mac gibt es noch kein Installationspaket. Die Tests sind noch nicht abgeschlossen.

### Die drei Kommandozeilenprogramme

| Anbieter | Windows | Linux | Benötigtes Konto |
| --- | --- | --- | --- |
| Claude | `winget install Anthropic.ClaudeCode` | `curl -fsSL https://claude.ai/install.sh \| bash` | Kostenpflichtiges Claude-Abo |
| GPT | `winget install OpenAI.Codex` | `npm install -g @openai/codex` | ChatGPT-Konto |
| Gemini | `winget install Google.AntigravityCLI` | Siehe offizielle Antigravity-Website | Google-Konto |

AI Hub erkennt auch Installationen über npm. Die Windows-Version erkennt keine Installationen in WSL.

- Das jeweilige Kommandozeilenprogramm muss in deinem Terminal bereits funktionieren. Jeder Anbieter hat eigene Anforderungen an Region und Netzwerk.
- Schlüssel und Weiterleitungsadressen aus Umgebungsvariablen (`ANTHROPIC_…`, `CODEX_…`) werden nicht an die Programme weitergegeben. Melde dich mit deinem Konto an.
- Ist keine Proxy-Umgebungsvariable gesetzt und lauscht ein Programm am lokalen Port 7897 (Standardport von Clash Verge), nutzt AI Hub es als Proxy. Wenn du das vermeiden möchtest, setze `HTTPS_PROXY` selbst.
- Steht nach der Installation immer noch Nicht installiert (还没装) da, klicke auf Erneut prüfen (重新检查). Hilft das nicht, beende AI Hub vollständig und starte es neu.

## Einen anderen Rechner verbinden

Gib unter Einstellungen → Andere Rechner (设置 → 别的机器) `benutzer@adresse` ein. So kann die KI auf einem anderen Mac oder Linux-Rechner arbeiten, während du hier zusiehst und chattest. Sie nutzt die dort installierten KI-Programme und angemeldeten Konten. Wenn du AI Hub hier schließt, arbeitet sie dort weiter. Nach der Verbindung erscheinen auch die Chats dieses Rechners in der linken Seitenleiste. Du kannst zwischen den Rechnern wechseln. (Die Funktion ist ganz neu und wurde erst auf wenigen Rechnern getestet.)

- Du musst dich dort per SSH-Schlüssel anmelden können. Aktiviere auf dem Mac zuerst Entfernte Anmeldung (远程登录) unter Systemeinstellungen → Allgemein → Freigaben (系统设置 → 通用 → 共享). AI Hub fragt keine Passwörter ab und speichert keine. Bei der ersten Verbindung musst du den Fingerabdruck selbst im Terminal prüfen.
- AI Hub fragt dich zuerst und installiert dann auf dem anderen Rechner einen Hintergrunddienst in `~/.ai-hub-remote`. Fehlt Node 24, lädt es die offizielle Version von nodejs.org herunter und prüft die Prüfsumme. Administratorrechte sind nicht nötig. Der entfernte Dienst öffnet keinen Netzwerkport und ist nur per SSH erreichbar.
- Installiere die Kommandozeilenprogramme auf dem anderen Rechner mit `curl -fsSL https://claude.ai/install.sh | bash` für Claude und `npm install -g @openai/codex` für GPT.
- Zum Deinstallieren wählst du in den Einstellungen Dienst auf dem anderen Rechner stoppen (停掉那边的后台) und löschst dort anschließend `~/.ai-hub-remote`.
- Bisher gibt es das Ziehen von Dateien, die Diktierfunktion und Systembenachrichtigungen nur in der lokalen Oberfläche. Windows wird als entfernter Rechner nicht unterstützt.

## Beenden und deinstallieren

Windows:

- Mit × minimierst du AI Hub in den Infobereich unten rechts (eventuell unter `^` verborgen). Laufende Arbeiten und geplante Aufgaben gehen weiter. Erst ein Rechtsklick auf das Symbol und Alles beenden (全部退出) stoppen das Programm vollständig.
- Der automatische Start ist standardmäßig aus. Du kannst ihn in den Einstellungen oder im Menü des Symbols einschalten. Im Energiesparmodus und bei beendetem Programm laufen keine geplanten Aufgaben.
- **Aktualisieren**. Ab 0.3.0 aktualisiert sich AI Hub automatisch: Es sucht einmal täglich nach Updates, lädt neue Versionen im Hintergrund herunter und wendet sie an, wenn du unten links auf „Jetzt aktualisieren“ klickst oder das Programm das nächste Mal öffnest. Vor dem Wechsel wird der Chatverlauf gesichert; startet die neue Version nicht, wird automatisch auf die vorherige Version zurückgesetzt. Ausschalten lässt sich das unter Einstellungen → App. Für das Upgrade von 0.2.0 ist einmalig ein manueller Schritt nötig: Wähle Alles beenden (全部退出), lösche den alten Ordner `AI 总管` und entpacke die neue Version am selben Ort. Chats und Einstellungen liegen nicht in diesem Ordner und gehen nicht verloren.
- **Deinstallieren**. Schalte in den Einstellungen den automatischen Start aus, beende das Programm vollständig und lösche dann den entpackten Ordner.

Unter Linux stoppt `ai-hub stop` den Hintergrunddienst und `ai-hub update` wendet eine bereits heruntergeladene neue Version an. Für das Upgrade von 0.2.0 stoppst du ihn zuerst, löschst den alten Ordner `~/ai-hub` und entpackst die neue Version. Zum Deinstallieren führst du zuerst `ai-hub uninstall` aus und löschst anschließend den Ordner.

Deine Daten (Indizes, Einstellungen, Entwürfe und Momentaufnahmen vor Änderungen) liegen unter Windows in `%USERPROFILE%\.ai-hub` und unter Linux in `~/.ai-hub`. Lösche sie ebenfalls, wenn du sie nicht behalten möchtest. Die Chatdateien der Anbieter liegen woanders.

Chatverläufe werden automatisch im Ordner `backups` im Datenverzeichnis gesichert: eine Sicherung pro Tag, maximal drei Stück; vor einem Datenbank-Upgrade wird ebenfalls eine Kopie angelegt.

## Was du wissen solltest

- **KI-Berechtigungen unter dem Eingabefeld umschalten**: Nur lesen, Vorher fragen (Standard) und Vollzugriff. Bei Vollzugriff kann die KI Dateien direkt ändern und Befehle ausführen – mit denselben Rechten wie dein eigenes Konto, nicht nur im ausgewählten Ordner. Probier es zuerst in einem Git-Ordner aus. Vergleiche zur selben Aufgabe, Prüfungen und geplante Aufgaben laufen standardmäßig im Nur-lesen-Modus. Diese Einstellung gilt nicht für Gruppenchats: Dort bearbeitet die KI Dateien und führt Befehle direkt aus, ohne vorher zu fragen.
- Jeder weitere Anbieter bei Gruppenchats, Vergleichen und Prüfungen verbraucht eigenes Kontingent. Geplante Aufgaben verbrauchen auch dann Kontingent, wenn niemand zusieht.
- Bei Gruppenchats, Vergleichen und Übergaben erhalten die beteiligten Unternehmen dieselben Inhalte. Überlege dir vorher gut, ob du Firmendaten oder sensible Informationen verwenden möchtest.
- Die Oberfläche akzeptiert nur lokale Verbindungen (`127.0.0.1:4777`). Andere Webseiten können sie nicht aufrufen. Andere Programme auf deinem Rechner lassen sich aber nicht daran hindern. Schlüssel in gängigen Formaten werden bei der Anzeige verdeckt. Es gibt keine Garantie, dass alle erkannt werden. Der lokale Index ist unverschlüsselt.
- Die drei Kommandozeilenprogramme erhalten häufig Updates. Wenn der Chat nicht mehr richtig funktioniert, sieh zuerst unten links unter Selbsttest (自检) nach.
- Dies ist ein privates Projekt ohne Verbindung zu Anthropic, OpenAI oder Google.

## Aus dem Quellcode starten

Du brauchst Node.js 24 oder neuer. Weitere Abhängigkeiten gibt es nicht.

```
node --no-warnings server/main.mjs        # Nur den Hintergrunddienst starten, dann http://127.0.0.1:4777 im Browser öffnen
powershell -ExecutionPolicy Bypass -File launcher/build.ps1   # Fensteranwendung mit dem Systemcompiler kompilieren
powershell -ExecutionPolicy Bypass -File launcher/pack.ps1    # Paket erstellen, Ausgabe in dist
bash launcher/linux/pack.sh "$(command -v node)"              # Paket unter Linux erstellen
npm test
```

Das Backend liegt in `server/`, die Weboberfläche in `web/` (reines JS ohne Build-Schritt). Die Windows-Fensteranwendung findest du in `launcher/launcher.cs`, das Linux-Startskript in `launcher/linux/ai-hub`. Hinweise zum Entwurf stehen in `SPEC.md` und `UI-PLAN.md`.

`launcher/webview2` enthält Microsofts [WebView2](https://www.nuget.org/packages/Microsoft.Web.WebView2), das unter eigener Lizenz weitergegeben wird. In `web/katex` liegt [KaTeX](https://katex.org) (MIT) für den Formelsatz. Für den Rest gilt die MIT-Lizenz.
