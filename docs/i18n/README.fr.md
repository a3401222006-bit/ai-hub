# AI 总管 (AI Hub)

[简体中文](../../README.md) · [English](README.en.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Español](README.es.md) · **Français** · [Deutsch](README.de.md) · [Português](README.pt-BR.md) · [Русский](README.ru.md)

AI Hub réunit dans une seule fenêtre les outils en ligne de commande Claude Code, Codex (GPT) et Antigravity (Gemini). Vous pouvez discuter avec chaque IA en tête-à-tête, les réunir pour réfléchir en groupe ou comparer leurs trois réponses à une même question. Elles peuvent aussi se confier des tâches et vérifier le travail des autres. Vous pouvez ajouter d’autres fournisseurs, comme DeepSeek. AI Hub fonctionne sous Windows et Linux.

AI Hub utilise les outils en ligne de commande déjà installés sur votre ordinateur et vos propres comptes. Il fonctionne uniquement en local et n’a pas de serveur à lui. L’outil de chaque fournisseur lui envoie directement vos messages et les fichiers que l’IA doit consulter.

![Comparaison des réponses à une même question](compare.fr.jpg)

L’interface est disponible en 10 langues, suit la langue du système par défaut et peut être modifiée dans les paramètres. Un seul outil installé suffit. Il faut au moins deux fournisseurs pour les discussions de groupe, les comparaisons, les demandes d’aide à une autre IA et les vérifications.

## Ce que vous pouvez faire

- **Tout retrouver au même endroit**. La colonne de gauche regroupe les conversations des trois fournisseurs par date ou par projet. Vous pouvez les rechercher, les épingler, les glisser dans des rubriques que vous créez et les reprendre. La consultation et la recherche ne modifient pas les fichiers d’origine. Quand vous envoyez un nouveau message, l’outil du fournisseur l’inscrit dans le fichier correspondant.
- **Utiliser les applications de bureau en parallèle**. Vous pouvez écrire ici dans une conversation ouverte dans l’application ChatGPT. C’est l’application qui répond. Si vous alternez entre AI Hub et l’application Claude, AI Hub compare les deux historiques et complète ici les échanges manquants. Pour que l’application Claude ait connaissance de vos échanges ici, ajoutez vous-même un hook. Consultez `server/recall.mjs` dans `SPEC.md`. Les conversations créées ici apparaissent aussi dans les applications de bureau de chaque fournisseur (vous pouvez désactiver cette option dans les paramètres).
- **Rôles (facultatifs)**. Dans Paramètres → Rôles (设置 → 角色), indiquez à l’IA comment procéder ou partez d’un exemple, comme correcteur ou examinateur. Choisissez un rôle en début de conversation ou changez-le en cours de route à gauche du champ de saisie. Si vous laissez le champ IA vide, le fournisseur actuel répond. Vous pouvez aussi discuter directement.
- **Passer le relais**. Quand vous épuisez le quota d’un fournisseur, transmettez un résumé à un autre pour qu’il prenne la suite.
- **Discussion de groupe**. Plusieurs fournisseurs participent à la même conversation. L’un répond en premier et interpelle les autres avec @. Une fois la réponse terminée, vous pouvez demander à un autre de la vérifier.
- **Ajouter d’autres fournisseurs**. Ajoutez Grok, Qwen, Kimi, DeepSeek ou d’autres dans Paramètres → Ajouter une IA (设置 → 加一家 AI). Le fonctionnement est le même. Si un fournisseur manque à la liste, envoyez [ADDING-AI.md](../../ADDING-AI.md) à votre IA. Elle suivra les instructions pour le connecter. Vérifiez le résultat et cliquez sur Autoriser (允许).
- **Comparer les réponses**. Posez la même question à deux ou trois fournisseurs, lisez leurs réponses côte à côte et choisissez avec qui poursuivre.
- **Suivre le travail**. Une phrase simple indique quel fichier l’IA a modifié ou quel test elle a lancé. Si Git est installé, vous pouvez annuler un tour entier, accepter ou refuser des fichiers ou des portions de fichier, et laisser un commentaire sur une ligne pour demander une modification. Les autres effets des commandes sont irréversibles, par exemple la suppression d’éléments hors du dossier ou l’envoi de code vers un dépôt distant.
- **Planifier d'abord ou travailler jusqu'au bout** : le mode plan rédige un plan et attend votre accord avant de commencer. Le mode objectif poursuit le travail tour après tour jusqu'à atteindre l'objectif ou demander votre décision. Vous pouvez l'arrêter à tout moment.
- **Panneau latéral** : à droite, vous trouvez une vue d'ensemble et une rangée d'onglets fermables pour consulter des fichiers, du code, des images, des pages web et des diffs, ainsi que les modifier directement. Les pages web s'exécutent dès leur ouverture et sont isolées par défaut. L'application Windows inclut également un terminal dans le panneau droit, détachable dans une fenêtre séparée, avec un bouton « Ouvrir le terminal » dans la barre supérieure. Vous pouvez aussi ouvrir une conversation latérale pour poser une question sans interrompre le travail en cours.
- **Tableau d'état** : voyez qui est occupé, qui attend votre réponse et ce qui n'a pas abouti. Le schéma en bas affiche les branches et les dossiers du projet, et permet de nettoyer les anciennes branches éligibles.
- **En cours de discussion** : vous pouvez intervenir et envoyer un message immédiatement pendant que l'IA travaille ; la liste d'étapes et le champ « Étape suivante » aident à suivre l'avancement et à continuer. Saisissez / pour utiliser les commandes et les compétences de chaque fournisseur. Cliquez sur le contexte pour voir le détail de l'utilisation et, si la conversation devient trop longue, cliquez sur « Compacter » au même endroit.
- **Copie séparée** : une nouvelle session peut travailler dans une copie indépendante du projet sans occuper le dossier d'origine.
- **Goutte de bureau** : dans l'application Windows, vous pouvez l'activer depuis les paramètres ou le menu de la barre d'état système pour suivre l'état de l'IA sur le bureau. Désactivée par défaut.
- **Entre IA**. Un organigramme à part indique qui a confié quelle tâche à qui et avec quel résultat, sans se mêler à vos conversations.
- **Quotas et consommation**. Consultez le solde, l’heure de renouvellement et la consommation quotidienne de chaque fournisseur.
- **Tâches planifiées, mur des décisions, mémoire et règles**.
- **Ctrl + K**. Recherchez une conversation, lancez une commande ou dites simplement ce que vous voulez faire.
- 10 palettes de couleurs et un visage qui change d’expression pour chaque fournisseur.

![Tableau de suivi](board.fr.jpg)

## Installation

### Windows

Il vous faut Windows 11 64 bits (Windows 10 n’a pas été testé). L’archive contient l’environnement d’exécution. Vous n’avez pas besoin d’installer Node.js séparément.

1. Dans **Releases**, à droite de cette page, téléchargez `ai-hub-VERSION-win-x64.zip` et évitez Source code. **Extrayez toute l’archive** dans un dossier permanent. Ne double-cliquez pas sur l’exécutable dans l’archive.
2. Double-cliquez sur `AI 总管.exe`.
3. Au premier lancement, AI Hub vérifie la présence des trois outils. Pour chaque outil manquant, exécutez la commande indiquée sur sa fiche. Vous pouvez commencer dès qu’un outil est prêt.

Votre navigateur peut signaler un téléchargement inhabituel. À l’ouverture, Windows peut afficher un écran bleu « Windows a protégé votre ordinateur ». L’antivirus peut aussi bloquer le programme. Aucun certificat de signature de code n’a été acheté. Le logiciel est donc sans signature et le système ne le reconnaît pas. Vérifiez que vous l’avez téléchargé ici, puis cliquez sur « Informations complémentaires » → « Exécuter quand même ». En cas de doute, n’exécutez pas la version précompilée. Compilez-la vous-même en suivant la dernière section. Le fichier `.sha256` permet uniquement de détecter une corruption du téléchargement. Il ne prouve pas que le logiciel est sûr.

N’utilisez pas « Exécuter en tant qu’administrateur ». L’IA dispose des mêmes droits que le logiciel.

### Linux

L’archive contient aussi Node.js. Vous n’avez pas besoin des droits root et vous ne devez pas lancer le programme en tant que root. Des versions 64 bits existent pour x86 et ARM.

```bash
tar -xzf ai-hub-*-linux-x64.tar.gz -C ~     # Extrayez dans ~/ai-hub et ne déplacez plus le dossier
~/ai-hub/ai-hub install                     # Ajoutez AI Hub au menu des applications et la commande ai-hub dans ~/.local/bin
~/ai-hub/ai-hub                             # Ouvrez AI Hub
```

Si Chrome, Chromium, Edge ou Brave est installé, AI Hub s’ouvre dans une fenêtre distincte. Sinon, il utilise le navigateur par défaut. Si des carrés remplacent les caractères chinois, il manque une police chinoise sur votre système. Sous Ubuntu / Debian, exécutez `sudo apt install fonts-noto-cjk`. Le service continue de tourner en arrière-plan après la fermeture de la fenêtre. Arrêtez-le avec `ai-hub stop`.

- Autres commandes disponibles : `ai-hub status` affiche l’état du service, `ai-hub autostart on` active le démarrage automatique et `ai-hub uninstall` désinstalle le programme sans effacer les données.
- À chaque modification, les tests s’exécutent automatiquement sous Ubuntu, avec une installation et une désinstallation. Aucune autre distribution n’a été testée. La connexion à un compte et la discussion sur une machine Linux physique n’ont pas encore été testées. Si vous rencontrez un problème, ouvrez une issue.
- Seul Windows dispose d’une icône dans la zone de notification et de notifications système.
- Les clés API saisies dans les paramètres sont stockées en clair dans `~/.ai-hub/keys/` et seul votre compte peut les lire (sous Windows, elles sont chiffrées).

Il n’y a pas encore de programme d’installation pour Mac et les tests ne sont pas terminés.

### Les trois outils en ligne de commande

| Fournisseur | Windows | Linux | Compte requis |
| --- | --- | --- | --- |
| Claude | `winget install Anthropic.ClaudeCode` | `curl -fsSL https://claude.ai/install.sh \| bash` | Abonnement payant à Claude |
| GPT | `winget install OpenAI.Codex` | `npm install -g @openai/codex` | Compte ChatGPT |
| Gemini | `winget install Google.AntigravityCLI` | Voir le site officiel d’Antigravity | Compte Google |

AI Hub détecte aussi les installations via npm. La version Windows ne détecte pas les installations dans WSL.

- L’outil du fournisseur doit déjà fonctionner dans votre terminal. Chaque fournisseur a ses propres exigences géographiques et réseau.
- Les clés et les adresses de relais définies dans les variables d’environnement (`ANTHROPIC_…`, `CODEX_…`) ne sont pas transmises aux outils. Connectez-vous avec votre compte.
- Si aucune variable d’environnement ne définit de proxy et qu’un programme écoute sur le port local 7897 (port par défaut de Clash Verge), AI Hub l’utilise comme proxy. Pour éviter cela, définissez vous-même `HTTPS_PROXY`.
- Si la mention Pas encore installé (还没装) persiste après l’installation, cliquez sur Vérifier à nouveau (重新检查). Si cela ne suffit pas, quittez complètement AI Hub et relancez-le.

## Se connecter à une autre machine

Dans Paramètres → Autres machines (设置 → 别的机器), saisissez `utilisateur@adresse` pour faire travailler l’IA sur un autre Mac ou ordinateur Linux tout en suivant son travail et en discutant ici. Elle utilise les outils installés et les comptes déjà connectés sur cette machine. Elle continue même si vous fermez AI Hub ici. Une fois connecté, les conversations de cette machine apparaissent aussi dans la barre de gauche et vous pouvez passer d'une machine à l'autre. (Cette fonction vient de sortir et n’a été testée que sur peu de machines.)

- Vous devez pouvoir vous connecter à cette machine avec une clé SSH. Sur Mac, activez d’abord Session à distance (远程登录) dans Réglages Système → Général → Partage (系统设置 → 通用 → 共享). AI Hub ne demande ni ne conserve de mot de passe. À la première connexion, vérifiez vous-même l’empreinte dans un terminal.
- AI Hub vous demande votre accord avant d’installer un service d’arrière-plan dans `~/.ai-hub-remote` sur cette machine. Si Node 24 manque, il télécharge la version officielle sur nodejs.org et vérifie la somme de contrôle. Aucun droit d’administration n’est nécessaire. Le service distant n’ouvre aucun port réseau et n’est accessible que par SSH.
- Sur la machine distante, installez les outils avec `curl -fsSL https://claude.ai/install.sh | bash` pour Claude et `npm install -g @openai/codex` pour GPT.
- Pour désinstaller le service, choisissez Arrêter le service distant (停掉那边的后台) dans les paramètres, puis supprimez `~/.ai-hub-remote` sur la machine distante.
- Pour l’instant, seuls les utilisateurs de l’interface locale disposent du glisser-déposer de fichiers, de la dictée et des notifications système. Windows n’est pas pris en charge à distance.

## Fermer et désinstaller

Windows :

- Un clic sur × réduit l’application dans la zone de notification en bas à droite (l’icône peut se cacher sous `^`). Le travail en cours et les tâches planifiées continuent. Pour tout arrêter, faites un clic droit sur l’icône et choisissez Tout quitter (全部退出).
- Le démarrage automatique est désactivé par défaut. Vous pouvez l’activer dans les paramètres ou le menu de l’icône. Les tâches planifiées ne s’exécutent pas si l’ordinateur est en veille ou si le programme est fermé.
- **Mise à jour**. Mise à jour automatique à partir de la version 0.3.0 : vérification une fois par jour, téléchargement de la nouvelle version en arrière-plan, puis installation en cliquant sur « Mettre à jour » en bas à gauche ou à la prochaine ouverture ; l’historique de conversation est sauvegardé avant le changement et l’ancienne version est rétablie automatiquement si la nouvelle ne s’ouvre pas. Vous pouvez la désactiver dans Paramètres → Application. Pour passer de la version 0.2.0 à une plus récente, une mise à jour manuelle est nécessaire une fois : choisissez Tout quitter (全部退出), supprimez l’ancien dossier `AI 总管` et extrayez la nouvelle version au même endroit ; les conversations et les paramètres sont stockés ailleurs et ne seront pas perdus.
- **Désinstallation**. Désactivez le démarrage automatique dans les paramètres, quittez complètement le programme et supprimez le dossier extrait.

Sous Linux, `ai-hub stop` arrête le service d’arrière-plan et `ai-hub update` installe la nouvelle version déjà téléchargée. Pour passer de la version 0.2.0 à une plus récente, arrêtez-le d’abord, supprimez l’ancien dossier `~/ai-hub` et extrayez la nouvelle version. Pour désinstaller, lancez d’abord `ai-hub uninstall`, puis supprimez ce dossier.

Vos données (index, paramètres, brouillons et instantanés avant modification) se trouvent dans `%USERPROFILE%\.ai-hub` sous Windows et dans `~/.ai-hub` sous Linux. Supprimez-les aussi si vous ne souhaitez pas les garder. Les fichiers de conversation des fournisseurs sont stockés ailleurs.

L'historique des discussions est sauvegardé automatiquement dans le dossier `backups` du répertoire de données : une sauvegarde par jour, les trois dernières conservées, plus une avant toute mise à niveau de la base de données.

## À savoir

- **Sélecteur d'autorisations de l'IA sous la zone de saisie** : lecture seule, demander avant de modifier (par défaut) ou accès complet. En mode accès complet, l'IA peut modifier des fichiers et exécuter des commandes directement avec les mêmes droits que votre compte, pas seulement dans le dossier sélectionné. Essayez d'abord sur un dossier géré par Git. Les comparaisons sur un même sujet, les revues et les tâches planifiées sont en lecture seule par défaut. Ce paramètre ne s'applique pas aux discussions de groupe : dans les discussions de groupe, l'IA modifie directement les fichiers et exécute les commandes sans demander au préalable.
- Chaque fournisseur ajouté à un groupe, à une comparaison ou à une vérification consomme son propre quota. Les tâches planifiées en consomment même sans surveillance.
- Les discussions de groupe, les comparaisons et les passages de relais envoient le même contenu aux entreprises concernées. Réfléchissez avant d’utiliser des données professionnelles ou sensibles.
- L’interface accepte uniquement les connexions locales (`127.0.0.1:4777`). Les autres pages web ne peuvent pas l’appeler, mais rien ne bloque les autres programmes de votre ordinateur. Les clés de format courant sont masquées à l’écran, sans garantie de toutes les reconnaître. L’index local est stocké en clair.
- Les trois outils évoluent vite. Si la discussion fonctionne mal, consultez d’abord Autodiagnostic (自检) en bas à gauche.
- Ce projet personnel n’a aucun lien avec Anthropic, OpenAI ou Google.

## Exécuter à partir des sources

Il faut Node.js 24 ou une version ultérieure. Il n’y a pas d’autre dépendance.

```
node --no-warnings server/main.mjs        # Lancez uniquement le service en arrière-plan, puis ouvrez http://127.0.0.1:4777 dans un navigateur
powershell -ExecutionPolicy Bypass -File launcher/build.ps1   # Compilez l’application graphique avec le compilateur du système
powershell -ExecutionPolicy Bypass -File launcher/pack.ps1    # Créez le paquet dans dist
bash launcher/linux/pack.sh "$(command -v node)"              # Créez le paquet sous Linux
npm test
```

Le serveur se trouve dans `server/` et l’interface web dans `web/` (JS pur, sans compilation). L’application graphique Windows est dans `launcher/launcher.cs` et le script de lancement Linux dans `launcher/linux/ai-hub`. Consultez `SPEC.md` et `UI-PLAN.md` pour les notes de conception.

`launcher/webview2` contient le composant [WebView2](https://www.nuget.org/packages/Microsoft.Web.WebView2) de Microsoft, distribué sous sa propre licence. `web/katex` contient [KaTeX](https://katex.org) (MIT) pour la composition des formules. Le reste est sous licence MIT.
