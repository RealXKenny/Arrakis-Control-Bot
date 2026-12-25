# Bot release notes: fr

## [3.0.6] - 2026-12-25

### Améliorations

- **Émojis personnalisés partout** : les étapes numérotées, les barres de progression, les flèches de prix et les dernières icônes par défaut utilisent maintenant les dessins du désert du bot.
- **Messages avec images et intégrations** : leur texte utilise aussi les émojis personnalisés.

## [3.0.5] - 2026-12-24

### Ajouts

- Rachat de glace traitée : les joueurs mettent du Processed Ice en vente sur le marché du jeu et le bot l'achète. Les Solari se récupèrent sur place. Désactivé tant que `ICE_BUYBACK_PRICE` et `GAME_DATABASE_URL` ne sont pas renseignés.
- Une ligne dans le journal quand le bot se connecte à la base de données du jeu Dune.

### Modifications

- Chaque panneau a désormais sa propre illustration.

## [3.0.4] - 2026-12-23

### Modifications

- `/chat feedback` affiche chaque avis avec son auteur, la question, la réponse et un lien vers le message.
- Les rôles de guilde s’appellent `・Nom de la guilde` sans l’emoji bouclier, sauf si `GUILD_ROLES_EMOJI` est défini. Les salons de discussion de guilde gardent l’emoji.
- Les rôles de guilde reçoivent leur propre icône (un médaillon de la couleur du rôle avec les initiales de la guilde) sur les serveurs qui ont les icônes de rôle. Les icônes choisies par l’équipe sont conservées.
- Chaque emoji que le bot affiche dans ses messages, boutons et menus est désormais une de ses propres icônes du désert, envoyées à l’application au premier démarrage du bot.

### Corrections

- Un défi `/duel` sans réponse met maintenant à jour son panneau dès que le temps est écoulé.
- Après la 3.0.3, les classements Solari, donjons et JcJ et le panneau des taux de commerce ne se mettaient plus à jour avec « not a recognized panel owned by this bot ». Le bot reconnaît maintenant ses messages quand ils utilisent ses propres emojis.
- Le panneau de bienvenue affichait deux boutons Traduire ; seul celui sous le panneau reste.
- « Unable to verify existing members » au démarrage, quand plusieurs fonctions demandaient en même temps la liste des membres à Discord.
