# GluB

<sub>Anciennement AI Hub (AI 总管).</sub>

[简体中文](../../README.md) · [English](README.en.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Español](README.es.md) · **Français** · [Deutsch](README.de.md) · [Português](README.pt-BR.md) · [Русский](README.ru.md)

GluB réunit les IA que vous utilisez dans une seule fenêtre. Claude, GPT et Gemini sont intégrés, et vous pouvez ajouter Grok, Qwen, Kimi, DeepSeek, GitHub Copilot et d'autres. Comparez les réponses à une même question, passez à une autre IA quand un quota est épuisé et annulez les modifications qui ont mal tourné. Il utilise les outils en ligne de commande (Claude Code, Codex, Antigravity, etc.) et les comptes que vous avez déjà, fonctionne sur votre ordinateur et n'a pas de serveur propre.

**[Site web](https://a3401222006-bit.github.io/ai-hub/en/)** · **[Télécharger](https://github.com/a3401222006-bit/ai-hub/releases/latest)** · **[Guide](../GUIDE.en.md)**

![Une question envoyée à trois IA, avec les réponses côte à côte](compare.fr.jpg)

<sub>Les sessions et réponses affichées sont des exemples.</sub>

## Gouttes de bureau

![Gouttes de bureau : en attente de vous, en entraide, quota épuisé](../drops.png)

Chaque IA a sa goutte, qui flotte sur le bureau. Le niveau d'eau indique le quota restant. Des bulles : elle travaille ; une perle ambrée : elle vous attend ; des gouttes fusionnées : elles s'entraident ; une goutte à sec : le quota est épuisé. Vous pouvez les déplacer, les lancer et les entrechoquer. Cliquez sur l'une d'elles pour voir ce qu'elle fait ou lui envoyer un message. À l'intérieur, choisissez un poisson ou un visage ; les IA que vous ajoutez peuvent dessiner les leurs.

Windows uniquement pour l'instant, et désactivé par défaut : activez-les dans Paramètres ou dans le menu de la zone de notification. Vous pouvez d'abord les essayer sur le [site](https://a3401222006-bit.github.io/ai-hub/en/) (en anglais).

## Ce que vous pouvez faire

- **Tout voir au même endroit** : les sessions de chaque IA sont dans la barre latérale gauche. Recherchez-les, épinglez-les et reprenez-les ; la consultation ne modifie pas les fichiers de session d'origine.
- **Utiliser les IA que vous préférez** : Claude, GPT et Gemini fonctionnent dès que leurs outils sont installés. Ajoutez Grok, Qwen Code, Kimi Code, DeepSeek, GitHub Copilot, OpenCode ou CodeBuddy dans Paramètres. Pour une IA qui ne figure pas dans la liste, donnez [ADDING-AI.md](../../ADDING-AI.md) à votre IA et laissez-la faire le travail.
- **Comparer les réponses** : envoyez une même question à deux ou trois IA, lisez les réponses côte à côte et continuez avec l'une d'elles.
- **Continuer quand un quota est épuisé** : laissez une autre IA prendre le relais, et GluB revient à la première quand le quota est réinitialisé. Ou transmettez définitivement le travail avec un résumé.
- **Discussion de groupe et délégation** : réunissez plusieurs IA dans une même session et utilisez @ pour en appeler une. Elles peuvent aussi se déléguer du travail et le passer en revue.
- **Elles demandent avant** : les IA ont besoin de votre accord avant de modifier des fichiers ou d'exécuter des commandes. Vous pouvez aussi choisir Lecture seule ou Accès complet. Pour les tâches plus importantes, commencez par un plan, ou fixez un objectif et laissez l'IA s'en charger.
- **Voir et annuler** : voyez quel fichier a changé et quel test a été exécuté. Annulez un tour complet, ou acceptez et rejetez de petites sections (nécessite Git).
- **Panneau latéral** : fichiers, modifications, pages web et un terminal. Sur Windows, les IA peuvent aussi lire des pages web et cliquer dessus à votre place, en demandant avant de cliquer, et vous pouvez capturer une zone d'une page pour poser une question à son sujet.
- **Continuer depuis votre téléphone** : reliez votre téléphone et votre ordinateur avec Tailscale, puis consultez les sessions, envoyez des messages et approuvez des actions dans le navigateur du téléphone. Chaque appareil a ses propres autorisations.
- **Tableau de suivi** : qui est occupé, qui vous attend et combien de quota il reste.

Les tâches planifiées, les rôles, les statistiques d'utilisation et l'exécution d'IA sur une autre machine Mac ou Linux sont abordés dans le [guide](../GUIDE.en.md).

![Tableau de suivi](board.fr.jpg)

## Installation

Commencez par installer au moins un outil en ligne de commande et vous y connecter ([comment faire](../GUIDE.en.md#the-three-command-line-tools)).

| Système | Comment faire |
| --- | --- |
| Windows 11 (64 bits) | [Téléchargez](https://github.com/a3401222006-bit/ai-hub/releases/latest) `win-x64.zip`, extrayez tout le dossier à un emplacement permanent, double-cliquez sur `GluB.exe` |
| Linux (x64 / ARM64) | [Téléchargez](https://github.com/a3401222006-bit/ai-hub/releases/latest) le `tar.gz`, exécutez `tar -xzf ai-hub-*.tar.gz -C ~`, puis `~/ai-hub/ai-hub install` |
| Mac | Pas encore d'installateur. [Compilez-le vous-même](../GUIDE.en.md#mac) en une minute ou deux |

Il n'y a pas de certificat payant de signature de code, donc Windows affiche « Windows a protégé votre ordinateur ». Si vous l'avez téléchargé ici, cliquez sur « Informations complémentaires » → « Exécuter quand même ». Si vous préférez éviter, [compilez-le depuis les sources](../GUIDE.en.md#run-from-source).

## À savoir avant de commencer

- Par défaut, les IA demandent avant de modifier des fichiers ou d'exécuter des commandes. Avec Accès complet, elles ont les mêmes autorisations que votre propre compte. **Dans une discussion de groupe, toutes les IA respectent les autorisations choisies, même quand elles se passent la parole.**
- Les discussions de groupe, les comparaisons et les passages de relais envoient le même contenu à chaque IA participante, et chacune utilise son propre quota.
- C'est un projet personnel, non affilié à Anthropic, OpenAI, Google ni à aucun autre fournisseur d'IA.

Plus de détails dans le [guide](../GUIDE.en.md#what-you-should-know).

## Développement

Node.js 24 ou plus récent, sans autre dépendance :

```
node --no-warnings server/main.mjs   # open http://127.0.0.1:4777
npm test
```

Les notes de conception se trouvent dans [SPEC.md](../../SPEC.md) et [UI-PLAN.md](../../UI-PLAN.md) (en chinois). Pour la compilation et l'empaquetage, consultez le [guide](../GUIDE.en.md#run-from-source). Le site web est dans `site/` ; prévisualisez-le avec `node site/build.mjs --serve`.

Licence MIT. `launcher/webview2` est le composant WebView2 de Microsoft, sous sa propre licence ; `web/katex` est [KaTeX](https://katex.org) (MIT).
