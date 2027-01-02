# AI Hub (AI 总管)

[简体中文](../../README.md) · [English](README.en.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Español](README.es.md) · **Français** · [Deutsch](README.de.md) · [Português](README.pt-BR.md) · [Русский](README.ru.md)

AI Hub réunit les outils en ligne de commande Claude Code, Codex (GPT) et Antigravity (Gemini) dans une seule fenêtre. Comparez trois réponses à une même question, passez à une autre IA quand un quota est épuisé et annulez les modifications qui ont mal tourné. Il utilise les outils et les comptes que vous avez déjà, fonctionne sur votre ordinateur et n'a pas de serveur propre.

**[Site web](https://a3401222006-bit.github.io/ai-hub/en/)** · **[Télécharger](https://github.com/a3401222006-bit/ai-hub/releases/latest)** · **[Guide](../GUIDE.en.md)**

![Une question envoyée à trois IA, avec les réponses côte à côte](compare.fr.jpg)

<sub>Les sessions et réponses affichées sont des exemples.</sub>

## Ce que vous pouvez faire

- **Tout voir au même endroit** : les sessions des trois outils sont dans la barre latérale gauche. Recherchez-les, épinglez-les et reprenez-les ; la consultation ne modifie pas les fichiers de session d'origine.
- **Comparer les réponses** : envoyez une même question à deux ou trois IA, lisez les réponses côte à côte et continuez avec l'une d'elles.
- **Passer le relais** : quand un quota est épuisé, transmettez un résumé à une autre IA.
- **Discussion de groupe et délégation** : réunissez plusieurs IA dans une même session et utilisez @ pour en appeler une. Elles peuvent aussi se déléguer du travail et le passer en revue.
- **Voir et annuler** : voyez quel fichier a changé et quel test a été exécuté. Annulez un tour complet, ou acceptez et rejetez de petites sections (nécessite Git).
- **Tableau de suivi** : qui est occupé, qui vous attend et combien de quota il reste.
- **Plus que ces trois-là** : ajoutez Grok, Qwen, Kimi, DeepSeek et d'autres dans Paramètres, ou donnez [ADDING-AI.md](../../ADDING-AI.md) à votre IA et laissez-la faire le travail.

Les tâches planifiées, le mode Plan, le terminal, la goutte de bureau et les autres machines sont abordés dans le [guide](../GUIDE.en.md).

![Tableau de suivi](board.fr.jpg)

## Installation

Commencez par installer au moins un outil en ligne de commande et vous y connecter ([comment faire](../GUIDE.en.md#the-three-command-line-tools)).

| Système | Comment faire |
| --- | --- |
| Windows 11 (64 bits) | [Téléchargez](https://github.com/a3401222006-bit/ai-hub/releases/latest) `win-x64.zip`, extrayez tout le dossier à un emplacement permanent, double-cliquez sur `AI 总管.exe` |
| Linux (x64 / ARM64) | [Téléchargez](https://github.com/a3401222006-bit/ai-hub/releases/latest) le `tar.gz`, exécutez `tar -xzf ai-hub-*.tar.gz -C ~`, puis `~/ai-hub/ai-hub install` |
| Mac | Pas encore d'installateur. [Compilez-le vous-même](../GUIDE.en.md#mac) en une minute ou deux |

Il n'y a pas de certificat payant de signature de code, donc Windows affiche « Windows a protégé votre ordinateur ». Si vous l'avez téléchargé ici, cliquez sur « Informations complémentaires » → « Exécuter quand même ». Si vous préférez éviter, [compilez-le depuis les sources](../GUIDE.en.md#run-from-source).

## À savoir avant de commencer

- Par défaut, les IA demandent avant de modifier des fichiers ou d'exécuter des commandes. Avec Accès complet, elles ont les mêmes autorisations que votre propre compte. **La discussion de groupe fait exception : là, les IA agissent sans demander.**
- Les discussions de groupe, les comparaisons et les passages de relais envoient le même contenu à chaque IA participante, et chacune utilise son propre quota.
- C'est un projet personnel, non affilié à Anthropic, OpenAI ou Google.

Plus de détails dans le [guide](../GUIDE.en.md#what-you-should-know).

## Développement

Node.js 24 ou plus récent, sans autre dépendance :

```
node --no-warnings server/main.mjs   # open http://127.0.0.1:4777
npm test
```

Les notes de conception se trouvent dans [SPEC.md](../../SPEC.md) et [UI-PLAN.md](../../UI-PLAN.md) (en chinois). Pour la compilation et l'empaquetage, consultez le [guide](../GUIDE.en.md#run-from-source). Le site web est dans `site/` ; prévisualisez-le avec `node site/build.mjs --serve`.

Licence MIT. `launcher/webview2` est le composant WebView2 de Microsoft, sous sa propre licence ; `web/katex` est [KaTeX](https://katex.org) (MIT).
