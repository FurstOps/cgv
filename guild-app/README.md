# Wing Fighter Guild

Appli web installable (PWA) pour coordonner une guilde Wing Fighter, hébergée sur ton NAS.

- **Aide** : un bouton pour appeler à l'aide sur un transport ou un pillage. Tous les membres reçoivent une notification, trois peuvent répondre « J'arrive ».
- **Events** : un seul onglet pour les trois événements de guilde, avec un sous-onglet chacun (Guerre de guilde, Bataille, Planètes). Les anciens liens `#war` et `#battle` y mènent toujours.
  - **Guerre de guilde** : tableau des ennemis, brief, attribution des cibles (qui fait tomber l'objet, qui achève), notification quand l'objet est tombé et quand le tableau est réinitialisé.
  - **Bataille** : tableau du Champ de Bataille Surpuissant (tournoi du samedi). Un officier ouvre la bataille avec son heure de début : chacun répond « Je participe » ou « Je ne peux pas », les officiers voient qui a répondu et peuvent relancer les autres, et tout le monde (sauf les absents) reçoit un rappel avant le début (10 min à 2 h, au choix). Pendant le combat : cibles à attaquer, positions à tenir, postes, **focus** et alerte « On est attaqués ! ». La carte repart de zéro à chaque partie, donc chaque bataille commence avec un tableau vide.
- **Configs** : chaque membre saisit ses 3 formations, affichées comme l'écran Formation du jeu (chasseur et mimétisme, set et niveaux des 4 équipements, Ultimate, gemmes, 3 drones, moteur avec rang et niveau, pilote, module, sentinelle, 3 âmes Mecha, attributs) et voit celles des autres, triées par puissance. Un catalogue de référence liste les 3 chasseurs SSR les plus joués, les mimétismes, les pilotes, drones, sentinelles et âmes Mecha (compétence et bonus) et gemmes du jeu par rareté, avec les combinaisons de sentinelles et leurs bonus (`public/catalog.js`, à compléter quand le jeu en ajoute). Les 3 formations de XFRESS sont préremplies une fois son compte validé.
- **Tchat** : trois canaux (Général, Guerre, Builds), captures d'écran, mentions `@nom` et `@all`, traduction des messages.
- **Guilde** : invitations, validation des nouveaux, retrait des partants, rôles, rappels programmés, journal des arrivées et départs.

Chaque écran est illustré : portraits des pilotes, drones, sentinelles, âmes Mecha, chasseurs et mimétismes découpés dans les captures du jeu (`public/art/`, liste dans `public/art-index.js`), avatars des membres, jauges, minuteurs en anneau, camembert des présences et classements en barres (`public/visuals.js`, `public/visuals.css`).

L'appli ne lit rien dans le jeu (il n'a pas d'API) : tout part d'une action d'un membre ou d'un rappel programmé.

| Aide | Guerre | Tchat |
|---|---|---|
| ![Aide](docs/help.png) | ![Guerre](docs/war.png) | ![Tchat](docs/chat.png) |

## Installation sur le NAS

Il faut Docker (Container Manager sur Synology, Container Station sur QNAP).

1. Copie le dossier `guild-app` sur le NAS.
2. Dans ce dossier, copie `.env.example` en `.env` et renseigne au moins `SETUP_CODE` et `VAPID_SUBJECT` (une vraie adresse e-mail à toi).
3. Lance l'appli :
   ```
   docker compose up -d --build
   ```
   Elle écoute sur le port `3080` du NAS.
4. Publie-la en **HTTPS** sur un nom de domaine (voir ci-dessous). Sans HTTPS, ni l'installation sur l'écran d'accueil ni les notifications ne fonctionnent.
5. Ouvre l'adresse, saisis le code d'installation et crée le compte du chef.

### HTTPS

Deux façons courantes :

- **Reverse proxy du NAS** : un sous-domaine (par exemple `guilde.ton-domaine.com`) qui pointe vers ta box, le port 443 redirigé vers le NAS, un certificat Let's Encrypt, et une règle de reverse proxy vers `http://localhost:3080`.
- **Cloudflare Tunnel** : aucun port à ouvrir sur la box, le tunnel publie `http://guild:3000` en HTTPS.
- **Tailscale Funnel** (ce qui tourne sur le NAS UGREEN) : `docker-compose.nas.yml` ajoute un conteneur Tailscale nommé `guilde` qui publie l'appli en HTTPS sur `https://guilde.<ton-tailnet>.ts.net`, sans ouvrir de port sur la box. Ajoute `TS_AUTHKEY=` (clé à usage unique créée dans la console Tailscale, Settings > Keys) à la fin du `.env`, puis lance `docker compose -f docker-compose.nas.yml up -d --build`. Dans la console Tailscale, désactive ensuite l'expiration de clé de la machine `guilde`.
  - Dans l'appli Docker d'UGOS, « Redéployer » ne reconstruit l'image que si son tag change : augmente le numéro de `image: guild-ops-guild:N` après chaque mise à jour du code.

Le NAS doit aussi pouvoir sortir sur Internet : les notifications passent par les serveurs de Google, Apple et Mozilla.

## Faire entrer et sortir les membres

Le chat du jeu n'ouvre pas les liens : tout se fait avec une adresse et un code tapés à la main.

1. Un officier (onglet Guilde > **Recruter un joueur**) tape le pseudo en jeu du nouveau. L'appli donne un **code à 6 chiffres** valable 24 h, à usage unique (le chat de guilde est lu par tous) et un message de moins de 125 caractères, avec le pseudo, prêt à coller dans le chat du jeu, dans la langue choisie (une version avec l'adresse espacée existe si le jeu masque les adresses). Le pseudo est ajouté à la Liste en jeu.
2. Le nouveau tape l'adresse dans son navigateur, entre le code, choisit un mot de passe : il est dedans, sans validation (le code nominatif vaut validation).
3. Quand un joueur quitte la guilde, un officier touche sa ligne dans la Liste en jeu > **A quitté la guilde** : il sort de la liste, perd l'accès à l'appli (session, notifications, cibles) et ses codes ne marchent plus.
4. Si quelqu'un a utilisé le code d'un autre, ou si un membre a oublié son mot de passe : onglet Guilde > le membre > **Réinitialiser l'accès**. Il est déconnecté partout et reçoit un nouveau code de 24 h pour choisir un nouveau mot de passe.
5. Pour un joueur déjà dans la Liste en jeu (le chef par exemple), le bouton **Code** sur sa ligne donne son code tout de suite : un premier code s'il n'a pas encore de compte, sinon un nouveau code (comme « Réinitialiser l'accès »).

L'adresse affichée dans le message vient de `PUBLIC_ADDRESS` dans le `.env` (ex. `PUBLIC_ADDRESS=guilde.tailb7ec3b.ts.net`), sinon de l'adresse où l'officier a ouvert l'appli.

**Rôles et pouvoirs** (onglet Guilde > Rôles et pouvoirs) : le chef nomme officiers et membres, et coche ce que les officiers et les membres ont le droit de faire (recruter, départs, liste en jeu, guerre, champ de bataille et planètes, modération du tchat, rappels). Par défaut, les officiers peuvent tout et les membres rien, comme avant. Retirer un officier et changer les rôles restent réservés au chef.

Les anciens codes d'invitation à lettres marchent encore ; les inscriptions faites avec restent en attente de validation.

## Notifications sur les téléphones

Chaque membre les active lui-même dans Guilde > Tes réglages.

- **Android** : ouvrir le site dans Chrome, installer l'appli quand c'est proposé, activer les notifications.
- **iPhone** (iOS 16.4 ou plus) : ouvrir le site dans Safari, Partager > « Sur l'écran d'accueil », ouvrir l'appli depuis son icône, puis activer les notifications. Elles ne fonctionnent pas depuis Safari directement.

Les officiers voient dans la liste des membres qui n'a pas encore activé les notifications.

## Traduction du tchat

Chaque membre choisit sa langue ; un bouton « Traduire » apparaît sous les messages des autres, avec une option de traduction automatique. Deux fournisseurs possibles, à régler dans `.env` :

- `TRANSLATE_PROVIDER=libretranslate` : service gratuit hébergé sur le NAS. Démarre-le avec `docker compose --profile translate up -d`. Il télécharge les modèles au premier lancement et demande environ 2 à 4 Go de RAM selon le nombre de langues (`TRANSLATE_LANGS`).
- `TRANSLATE_PROVIDER=deepl` : service en ligne, meilleure qualité (`DEEPL_API_KEY`). Attention : la formule gratuite « Developer » de DeepL (décembre 2026) donne un crédit unique d'1 million de caractères, pas un forfait mensuel. Les messages traduits sortent alors du NAS.
- Quelles langues installer pour LibreTranslate : l'onglet Guilde (officiers) affiche « Langues de la guilde » et la ligne `TRANSLATE_LANGS=...` à recopier dans le `.env`. Chaque joueur choisit sa langue en s'inscrivant (préremplie avec celle du téléphone).

L'interface existe en anglais et en français. Pour ajouter une langue, copie le bloc `en` dans `public/i18n.js` et traduis-le.

## Sauvegarde et mise à jour

- Toutes les données (base SQLite et captures d'écran) sont dans le volume Docker `guild-data`. Sauvegarde ce volume.
- Mise à jour : remplace les fichiers puis relance `docker compose up -d --build`. Les données sont conservées.

### Annoncer une nouvelle version

Avant chaque mise à jour, ajoute une entrée **en tête** de `public/changelog.js` avec le numéro suivant (`v`), la date et quelques phrases courtes en anglais et en français. C'est ce numéro qui fait la version de l'appli :

- les membres qui ont l'appli ouverte voient un bandeau « La version N est sortie » avec un bouton **Mettre à jour** ;
- au premier démarrage du serveur sur cette version, les membres qui ont les notifications reçoivent une notification avec la première nouveauté (réglage « Nouvelles versions de l'appli », coupable par chacun) ;
- après la mise à jour, chaque téléphone affiche une fois la fenêtre **Nouveautés** ; l'historique complet reste dans Guilde > Réglages.

Sans nouvelle entrée, rien n'est annoncé.

## Développement

```
npm install
SETUP_CODE=test npm start     # http://localhost:3000
npm test                      # parcours complet de l'API sur une base temporaire
```

Node 22.13 ou plus. Deux dépendances : `express` et `web-push`.
