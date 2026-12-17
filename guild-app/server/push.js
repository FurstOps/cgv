import webpush from 'web-push';
import { db, getSetting, setSetting } from './db.js';

// VAPID keys are generated once and kept in the database, so subscriptions survive restarts.
let keys = JSON.parse(getSetting('vapid') || 'null');
if (!keys) {
  keys = webpush.generateVAPIDKeys();
  setSetting('vapid', JSON.stringify(keys));
}
webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:admin@example.com', keys.publicKey, keys.privateKey);
export const vapidPublicKey = keys.publicKey;

// Loot names, per language, used in help notifications.
const LOOT = {
  en: { nano: 'Nanomaterials', stars: 'Stars', alloy: 'Alloy plates', pilot: 'Pilot fragments', exp: 'EXP cards', badge: 'Pilot badges', manual: 'Training manuals', fighter: 'Fighter fragments', module: 'Random modules', diamond: 'Diamonds', other: 'Resources' },
  fr: { nano: 'Nanomatériaux', stars: 'Étoiles', alloy: 'Plaques en alliage', pilot: 'Fragments de pilote', exp: "Cartes d'Exp", badge: 'Badges de pilote', manual: 'Manuels de formation', fighter: 'Fragments de chasseur', module: 'Modules aléatoires', diamond: 'Diamants', other: 'Ressources' },
};
const loot = (lang, kind) => LOOT[lang][kind] || LOOT[lang].other;

// Dates in notifications are written in each member's own time zone (sent by their phone), else GUILD_TZ.
const GUILD_TZ = process.env.GUILD_TZ || 'Europe/Paris';
const fmt = (ms, lang, tz) => new Date(ms).toLocaleString(lang === 'fr' ? 'fr-FR' : 'en-GB', { timeZone: tz || GUILD_TZ, timeZoneName: 'short', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

// Notification texts, per language. Unknown languages fall back to English.
const T = {
  en: {
    help: (p) => [`${p.name} needs help`, `${loot('en', p.kind)}, level ${p.level}${p.note ? ' · ' + p.note : ''}. Open to join the transport.`],
    help_join: (p) => [`${p.name} is coming`, `${p.count}/3 helpers on your ${loot('en', p.kind)} (level ${p.level}).`],
    assigned: (p) => [`War target: ${p.enemy}`, p.role === 'breaker' ? 'You are assigned to drop the defensive item.' : 'You are assigned to finish this enemy.'],
    plan: (p) => [`War targets: ${p.targets}`, `${p.name} planned ${p.n}/${p.max} of your attacks today. Open the war board.`],
    item_down: (p) => [`${p.enemy}: item down`, `${p.name} dropped the item. Your turn to finish.`],
    reset: (p) => ['Board reset', `All enemies are down. Round ${p.round} is open: attack again.`],
    war_start: (p) => [`Guild war vs ${p.opponent}`, 'The war board is open. Read the brief and check your targets.'],
    brief: (p) => ['War brief updated', `${p.name} changed the brief. Open the war board.`],
    bf_start: (p) => [`Battlefield: ${p.title}`, `${p.when ? 'Starts ' + fmt(p.when, 'en', p.tz) + '. ' : ''}Are you in? Answer in the Battle tab.`],
    bf_nudge: (p) => [`${p.title}: are you in?`, `${p.name} asks who takes part${p.when ? ' (' + fmt(p.when, 'en', p.tz) + ')' : ''}. Answer in the Battle tab.`],
    bf_soon: (p) => [`${p.title} in ${p.mins} min`, `${p.yes} confirmed. Get ready and take your post.`],
    bf_brief: (p) => ['Battle plan updated', `${p.name} changed the plan. Open the battle board.`],
    bf_focus: (p) => [`Focus ${p.target}`, `${p.name}: everybody on ${p.target} now.`],
    bf_post: (p) => [p.side === 'defend' ? `Defend ${p.target}` : `Attack ${p.target}`, `${p.name} put you on ${p.target}.`],
    bf_alert: (p) => [`${p.target} under attack!`, `${p.name} needs defenders${p.note ? ': ' + p.note : ''}. Go now.`],
    bf_taken: (p) => [`${p.target} taken`, 'It is ours now: stay and hold it.'],
    bf_lost: (p) => [`${p.target} lost`, 'It is a target again: retake it.'],
    pw_start: () => ['Planet War is on', 'Occupy a planet, then tell the app: it reminds you before the 8 hours run out.'],
    pw_lost: (p) => [`${p.name} lost a level ${p.level} planet`, `Beaten by ${p.enemy || 'an enemy'}. Who goes to take it back?`],
    pw_retake: (p) => [`Retake a level ${p.level} planet`, `${p.name} sends you${p.enemy ? ' against ' + p.enemy : ''}.`],
    pw_coming: (p) => [`${p.name} goes to retake it`, `Your level ${p.level} planet is being taken back.`],
    pw_end_soon: (p) => [`Planet ends in ${p.left} min`, `Your level ${p.level} occupation is nearly over: get ready to occupy the next one.`],
    pw_ended: (p) => ['Occupation over', `Your level ${p.level} planet is done. Occupy another one if you have occupations left.`],
    pw_last_hour: () => ['Planet War: last hour', 'Every rare earth counts: start your last occupations now.'],
    mention: (p) => [`${p.name} in #${p.channel}`, p.text],
    pending: (p) => ['New member waiting', `${p.name} asks to join. Check the in-game roster, then approve.`],
    approved: () => ['Welcome aboard', 'Your account is approved. You can use the app now.'],
    test: () => ['Notifications work', 'This phone will receive guild alerts.'],
  },
  fr: {
    help: (p) => [`${p.name} a besoin d'aide`, `${loot('fr', p.kind)}, niveau ${p.level}${p.note ? ' · ' + p.note : ''}. Ouvre pour rejoindre le transport.`],
    help_join: (p) => [`${p.name} arrive`, `${p.count}/3 renforts sur tes ${loot('fr', p.kind)} (niveau ${p.level}).`],
    assigned: (p) => [`Cible de guerre : ${p.enemy}`, p.role === 'breaker' ? "Tu dois faire tomber l'objet défensif." : 'Tu dois achever cet ennemi.'],
    plan: (p) => [`Cibles de guerre : ${p.targets}`, `${p.name} a prévu ${p.n}/${p.max} de tes attaques du jour. Ouvre le tableau de guerre.`],
    item_down: (p) => [`${p.enemy} : objet tombé`, `${p.name} a fait tomber l'objet. À toi d'achever.`],
    reset: (p) => ['Tableau réinitialisé', `Tous les ennemis sont tombés. Manche ${p.round} ouverte : on peut réattaquer.`],
    war_start: (p) => [`Guerre des guildes contre ${p.opponent}`, 'Le tableau est ouvert. Lis le brief et regarde tes cibles.'],
    brief: (p) => ['Brief de guerre modifié', `${p.name} a modifié le brief. Ouvre le tableau de guerre.`],
    bf_start: (p) => [`Champ de bataille : ${p.title}`, `${p.when ? 'Début ' + fmt(p.when, 'fr', p.tz) + '. ' : ''}Tu participes ? Réponds dans l'onglet Bataille.`],
    bf_nudge: (p) => [`${p.title} : tu participes ?`, `${p.name} demande qui sera là${p.when ? ' (' + fmt(p.when, 'fr', p.tz) + ')' : ''}. Réponds dans l'onglet Bataille.`],
    bf_soon: (p) => [`${p.title} dans ${p.mins} min`, `${p.yes} confirmés. Prépare-toi et prends ton poste.`],
    bf_brief: (p) => ['Plan de bataille modifié', `${p.name} a modifié le plan. Ouvre le tableau.`],
    bf_focus: (p) => [`Focus ${p.target}`, `${p.name} : tout le monde sur ${p.target} maintenant.`],
    bf_post: (p) => [p.side === 'defend' ? `Défends ${p.target}` : `Attaque ${p.target}`, `${p.name} t'a placé sur ${p.target}.`],
    bf_alert: (p) => [`${p.target} attaqué !`, `${p.name} demande des défenseurs${p.note ? ' : ' + p.note : ''}. Vas-y maintenant.`],
    bf_taken: (p) => [`${p.target} pris`, 'Il est à nous : reste dessus et tiens-le.'],
    bf_lost: (p) => [`${p.target} perdu`, "C'est de nouveau une cible : reprends-le."],
    pw_start: () => ['La Guerre des Planètes commence', "Occupe une planète puis signale-le dans l'appli : elle te prévient avant la fin des 8 h."],
    pw_lost: (p) => [`${p.name} a perdu une planète niv.${p.level}`, `Battu par ${p.enemy || 'un ennemi'}. Qui va la reprendre ?`],
    pw_retake: (p) => [`Reprends une planète niv.${p.level}`, `${p.name} t'envoie${p.enemy ? ' contre ' + p.enemy : ''}.`],
    pw_coming: (p) => [`${p.name} va la reprendre`, `Ta planète niv.${p.level} va être reprise.`],
    pw_end_soon: (p) => [`Planète : fin dans ${p.left} min`, `Ton occupation niv.${p.level} se termine bientôt : prépare la suivante.`],
    pw_ended: (p) => ['Occupation terminée', `Ta planète niv.${p.level} est finie. Occupe-en une autre s'il te reste des occupations.`],
    pw_last_hour: () => ['Guerre des Planètes : dernière heure', 'Chaque terre rare compte : lance tes dernières occupations maintenant.'],
    mention: (p) => [`${p.name} dans #${p.channel}`, p.text],
    pending: (p) => ['Nouveau membre en attente', `${p.name} demande à rejoindre. Vérifie la liste en jeu, puis valide.`],
    approved: () => ['Bienvenue', "Ton compte est validé. Tu peux utiliser l'appli."],
    test: () => ['Les notifications fonctionnent', 'Ce téléphone recevra les alertes de la guilde.'],
  },
};

const delSub = db.prepare('DELETE FROM push_subs WHERE id = ?');

/**
 * Send one notification to a set of users.
 * @param {number[]} userIds
 * @param {string} category  key checked against each user's notification preferences
 * @param {string|null} kind template name in T, or null with opts.raw = [title, body]
 */
export async function notify(userIds, category, kind, params = {}, opts = {}) {
  if (!userIds.length) return 0;
  const rows = db.prepare(
    `SELECT s.id, s.endpoint, s.p256dh, s.auth, u.lang, u.tz, u.notify FROM push_subs s
     JOIN users u ON u.id = s.user_id
     WHERE u.status = 'active' AND s.user_id IN (${userIds.map(() => '?').join(',')})`
  ).all(...userIds);
  let sent = 0;
  await Promise.all(rows.map(async (r) => {
    const prefs = JSON.parse(r.notify || '{}');
    if (prefs[category] === false) return;
    const [title, body] = opts.raw || (T[r.lang]?.[kind] || T.en[kind])({ ...params, tz: r.tz || null });
    const payload = JSON.stringify({ title, body: String(body).slice(0, 240), tag: opts.tag || kind, url: opts.url || '/' });
    try {
      await webpush.sendNotification(
        { endpoint: r.endpoint, keys: { p256dh: r.p256dh, auth: r.auth } },
        payload,
        { TTL: opts.ttl ?? 3600, urgency: opts.urgent ? 'high' : 'normal' }
      );
      sent++;
    } catch (e) {
      // 404/410 mean the phone unsubscribed or the subscription expired.
      if (e.statusCode === 404 || e.statusCode === 410) delSub.run(r.id);
      else console.error('push failed', e.statusCode || e.code || e.message);
    }
  }));
  return sent;
}

export const activeUserIds = (exceptId) =>
  db.prepare("SELECT id FROM users WHERE status = 'active'").all().map((u) => u.id).filter((id) => id !== exceptId);
export const officerIds = () =>
  db.prepare("SELECT id FROM users WHERE status = 'active' AND role IN ('leader','officer')").all().map((u) => u.id);
