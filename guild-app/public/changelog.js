// What changed in each version, shown to members after an update ("What's new").
// For every new version: add an entry at the TOP of CHANGES with the next number. The server reads
// the top entry as the running version: members with the app open see "New version", and those with
// notifications on get one push the first time the server starts on it.
// Write short lines a player understands, in English and French; other languages read the English.
// icon: a name from GLYPHS in visuals.js.
export const CHANGES = [
  {
    v: 21, date: '2026-12-21',
    items: [
      { icon: 'chat',
        en: 'Game slang in the chat: abbreviations (gg, tkt…) are written out before translating, and game words and player names stay as they are. Officers edit the list from "Game slang" under the chat charter.',
        fr: 'Argot du jeu dans le tchat : les abréviations (gg, tkt…) sont écrites en entier avant la traduction, et les mots du jeu et les pseudos restent tels quels. Les officiers modifient la liste depuis « Argot du jeu », sous la charte du tchat.' },
    ],
  },
  {
    v: 20, date: '2026-12-21',
    items: [
      { icon: 'alarm',
        en: '"Call for help" is now a real button, under the artwork at the top of the Help tab.',
        fr: '« Demander de l\'aide » est maintenant un vrai bouton, sous l\'illustration en haut de l\'onglet Aide.' },
    ],
  },
  {
    v: 19, date: '2026-12-21',
    items: [
      { icon: 'users',
        en: 'See who is online: a green dot on the avatar of every member who has the app open, in the chat and the Guild tab, and "seen 2 h ago" for the others.',
        fr: 'Vois qui est en ligne : un point vert sur l\'avatar de chaque membre qui a l\'appli ouverte, dans le chat et l\'onglet Guilde, et « vu il y a 2 h » pour les autres.' },
    ],
  },
  {
    v: 18, date: '2026-12-21',
    items: [
      { icon: 'star',
        en: 'The app is now called Wing Fighter Guild.',
        fr: 'L\'appli s\'appelle maintenant Wing Fighter Guild.' },
      { icon: 'users',
        en: 'Recruiting codes are posted in the guild chat, so the message names the new player; codes last 24 hours. A Code button on each line of the in-game list gives a player their code in one tap.',
        fr: 'Les codes de recrutement sont postés dans le chat de guilde : le message nomme le nouveau joueur ; les codes durent 24 h. Un bouton Code sur chaque ligne de la liste en jeu donne son code à un joueur en un geste.' },
      { icon: 'chat',
        en: 'New players pick their language when they join: the app and the chat translation use it. Officers see the guild\'s languages in the Guild tab.',
        fr: 'Les nouveaux choisissent leur langue en s\'inscrivant : l\'appli et la traduction du tchat l\'utilisent. Les officiers voient les langues de la guilde dans l\'onglet Guilde.' },
      { icon: 'crown',
        en: 'Officers can "Reset access" for a member: signed out everywhere, and a new code to choose a new password.',
        fr: 'Les officiers peuvent « Réinitialiser l\'accès » d\'un membre : déconnecté partout, et un nouveau code pour choisir un mot de passe.' },
      { icon: 'users',
        en: 'When a player\'s app name differs from their game name, officers pick their account on their line of the in-game list.',
        fr: 'Quand le nom dans l\'appli diffère du nom en jeu, les officiers choisissent le compte sur la ligne du joueur dans la liste en jeu.' },
    ],
  },
  {
    v: 17, date: '2026-12-21',
    items: [
      { icon: 'star',
        en: 'New app icon: the Conquérant. To see it on your home screen, remove the app and add it again.',
        fr: 'Nouvelle icône de l\'appli : le Conquérant. Pour la voir sur ton écran d\'accueil, retire l\'appli et ajoute-la de nouveau.' },
    ],
  },
  {
    v: 16, date: '2026-12-21',
    items: [
      { icon: 'sword',
        en: 'War and Battle are now one Events tab, with a sub-tab for each event: Guild War, Battlefield and Planet War.',
        fr: 'Guerre et Bataille forment maintenant un seul onglet Events, avec un sous-onglet par événement : Guerre de guilde, Bataille et Planètes.' },
    ],
  },
  {
    v: 15, date: '2026-12-21',
    items: [
      { icon: 'megaphone',
        en: 'New versions are announced: a banner offers to update in one tap, then this summary shows what changed.',
        fr: 'Les nouvelles versions sont annoncées : un bandeau propose la mise à jour en un geste, puis ce résumé montre ce qui a changé.' },
      { icon: 'alarm',
        en: 'A notification tells you when a new version is out. You can turn it off in Guild > Settings.',
        fr: 'Une notification te prévient quand une version sort. Tu peux la couper dans Guilde > Réglages.' },
      { icon: 'star',
        en: 'All past summaries stay in Guild > What\'s new.',
        fr: 'Tous les résumés restent dans Guilde > Nouveautés.' },
    ],
  },
  {
    v: 14, date: '2026-12-20',
    items: [
      { icon: 'flag',
        en: 'New Home tab: one screen with what needs you now and a tile for each part of the app.',
        fr: 'Nouvel onglet Accueil : un écran avec ce qui t\'attend maintenant et une tuile pour chaque partie de l\'appli.' },
      { icon: 'alarm',
        en: 'The "Ask for help" button now looks like a real game button.',
        fr: 'Le bouton « Demander de l\'aide » ressemble maintenant à un vrai bouton du jeu.' },
      { icon: 'users',
        en: 'Recruiting by in-game name: the new player gets a 6-digit code and a message to paste in the game chat.',
        fr: 'Recrutement par pseudo : le nouveau joueur reçoit un code à 6 chiffres et un message à coller dans le tchat du jeu.' },
      { icon: 'crown',
        en: 'Guild > Roles & powers: the leader chooses what officers and members may do. "Left the guild" in one tap.',
        fr: 'Guilde > Rôles et pouvoirs : le chef choisit ce que peuvent faire officiers et membres. « A quitté la guilde » en un geste.' },
    ],
  },
];

export const VERSION = CHANGES[0].v;

// The text of an item in a language, English when that language has none.
export const itemText = (item, lang) => item[lang] || item.en;
