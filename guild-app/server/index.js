import express from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import { writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { db, now, tx, audit, getSetting, setSetting, UPLOAD_DIR, CHANNELS } from './db.js';
import { notify, vapidPublicKey, activeUserIds, officerIds } from './push.js';
import { translate, translateEnabled } from './translate.js';
import { mountGlossary, translateWithGlossary } from './glossary.js';
import { mountBattlefield } from './battlefield.js';
import { mountSetups } from './setups.js';
import { mountPlanets } from './planets.js';
import { POWERS, can, powersOf, powerTable, savePowerTable } from './powers.js';
import { CHANGES, VERSION, itemText } from '../public/changelog.js';
import { mountWarPlan, MAX_FIGHTERS, addSlots, nextEnemyPos, fighters, enemyLabel } from './warplan.js';

const PORT = Number(process.env.PORT || 3000);
const GUILD_NAME = process.env.GUILD_NAME || 'Mors Principium Est';
const GUILD_SHORT = process.env.GUILD_SHORT || 'MPE';
// The app's own name, shown on phones and in notifications. APP_SHORT goes in the game-chat message, which is short.
const APP_NAME = process.env.APP_NAME || 'Wing Fighter Guild';
const APP_SHORT = process.env.APP_SHORT || 'WFG';
// The short address recruits type by hand (e.g. mpe.furst-ops.com). Empty: the address the app is opened at.
const PUBLIC_ADDRESS = (process.env.PUBLIC_ADDRESS || '').replace(/^https?:\/\//, '').replace(/\/$/, '');
const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const SESSION_DAYS = 60;
const MAX_HELPERS = 3;
// What a loot container can hold in the pillage screen. Keep in sync with public/app.js and the i18n labels.
const LOOT_KINDS = ['nano', 'stars', 'alloy', 'pilot', 'exp', 'badge', 'manual', 'fighter', 'module', 'diamond', 'other'];

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', Number(process.env.TRUST_PROXY ?? 1));

// ---------- helpers ----------
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const isOfficer = (u) => u.role === 'leader' || u.role === 'officer';
// Cut on code points so an emoji at the limit is never split in half.
const str = (v, max) => {
  if (typeof v !== 'string') return '';
  const s = v.trim();
  return s.length <= max ? s : s.slice(0, max).replace(/[\uD800-\uDBFF]$/, '');
};
const int = (v, min, max, dflt) => (Number.isInteger(v) && v >= min && v <= max ? v : dflt);

class HttpError extends Error {
  constructor(status, code) { super(code); this.status = status; this.code = code; }
}
const fail = (status, code) => { throw new HttpError(status, code); };

function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  return `${salt.toString('hex')}:${crypto.scryptSync(pw, salt, 64).toString('hex')}`;
}
function checkPassword(pw, stored) {
  const [salt, hash] = stored.split(':');
  const a = crypto.scryptSync(pw, Buffer.from(salt, 'hex'), 64);
  return crypto.timingSafeEqual(a, Buffer.from(hash, 'hex'));
}

// Small in-memory limiter: enough to slow down password and invite-code guessing.
const buckets = new Map();
function limit(key, max, windowMs) {
  const t = now();
  let b = buckets.get(key);
  if (!b || b.reset < t) buckets.set(key, (b = { n: 0, reset: t + windowMs }));
  if (++b.n > max) fail(429, 'too_many_attempts');
}
setInterval(() => { const t = now(); for (const [k, b] of buckets) if (b.reset < t) buckets.delete(k); }, 60000).unref();

// The very first account (the leader) is created with a setup code shown in the server logs.
let setupCode = process.env.SETUP_CODE || getSetting('setup_code');
if (!setupCode) { setupCode = crypto.randomBytes(6).toString('hex'); setSetting('setup_code', setupCode); }
const userCount = () => db.prepare("SELECT COUNT(*) AS n FROM users WHERE status != 'removed'").get().n;
// Codes are typed by hand from the game chat: ignore spaces, dashes and letter case.
function openInvite(code) {
  const clean = String(code || '').toUpperCase().replace(/[\s.-]/g, '');
  if (!clean) return null;
  const i = db.prepare('SELECT * FROM invites WHERE code = ?').get(clean);
  return i && !i.revoked && i.expires_at > now() && i.uses < i.max_uses ? i : null;
}

// ---------- live updates (Server-Sent Events) ----------
const streams = new Map(); // userId -> Set<res>
function broadcast(event, data = {}, only) {
  const line = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const [uid, set] of streams) {
    if (only && !only.includes(uid)) continue;
    for (const res of set) res.write(line);
  }
}
function closeStreams(uid) {
  for (const res of streams.get(uid) || []) res.end();
  streams.delete(uid);
  wentOffline(uid);
}

// ---------- who is online ----------
// A member is online while the app is open on one of their devices (its live-update stream is connected).
// Going offline waits a few seconds, so a dropped connection that comes straight back does not flicker.
const OFFLINE_GRACE = 15e3;
const offlineTimers = new Map(); // userId -> timer
const onlineIds = () => [...streams.keys()];
const sendPresence = () => broadcast('presence', { online: onlineIds() });
function wentOnline(uid) {
  if (offlineTimers.has(uid)) { clearTimeout(offlineTimers.get(uid)); offlineTimers.delete(uid); return; }
  sendPresence();
}
function wentOffline(uid) {
  if (streams.has(uid) || offlineTimers.has(uid)) return;
  db.prepare('UPDATE users SET last_online = ? WHERE id = ?').run(now(), uid);
  offlineTimers.set(uid, setTimeout(() => { offlineTimers.delete(uid); if (!streams.has(uid)) sendPresence(); }, OFFLINE_GRACE).unref());
}
setInterval(() => { for (const set of streams.values()) for (const res of set) res.write(': ping\n\n'); }, 25000).unref();

// ---------- middleware ----------
app.use((req, res, next) => {
  res.set({
    'Content-Security-Policy': "default-src 'self'; img-src 'self' blob: data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  });
  // Refuse state-changing requests coming from another website.
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.headers.origin) {
    let host = '';
    try { host = new URL(req.headers.origin).host; } catch { /* malformed origin */ }
    if (host !== req.headers.host && host !== req.headers['x-forwarded-host']) return res.status(403).json({ error: 'bad_origin' });
  }
  next();
});
app.use(express.json({ limit: '64kb' }));

function currentUser(req) {
  const m = /(?:^|;\s*)sid=([a-f0-9]{64})/.exec(req.headers.cookie || '');
  if (!m) return null;
  const hash = sha(m[1]);
  const u = db.prepare(
    `SELECT u.id, u.username, u.role, u.status, u.lang, u.auto_translate, u.notify, s.last_seen
     FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`
  ).get(hash);
  if (!u || u.status === 'removed') return null;
  if (now() - u.last_seen > SESSION_DAYS * 864e5) { db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hash); return null; }
  if (now() - u.last_seen > 3600e3) db.prepare('UPDATE sessions SET last_seen = ? WHERE token_hash = ?').run(now(), hash);
  return u;
}
const auth = (req, res, next) => {
  req.user = currentUser(req);
  if (!req.user) return res.status(401).json({ error: 'not_signed_in' });
  next();
};
const active = (req, res, next) => auth(req, res, () => (req.user.status === 'active' ? next() : res.status(403).json({ error: 'not_approved' })));
const officer = (req, res, next) => active(req, res, () => (isOfficer(req.user) ? next() : res.status(403).json({ error: 'officers_only' })));
const leader = (req, res, next) => active(req, res, () => (req.user.role === 'leader' ? next() : res.status(403).json({ error: 'leader_only' })));
// A route that needs one power from the Roles & powers screen.
const need = (power) => (req, res, next) => active(req, res, () => (can(req.user, power) ? next() : res.status(403).json({ error: 'officers_only' })));

function startSession(req, res, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, last_seen) VALUES (?, ?, ?, ?)').run(sha(token), userId, now(), now());
  res.append('Set-Cookie', `sid=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 86400}${req.secure ? '; Secure' : ''}`);
}
const publicUser = (u) => ({
  id: u.id, username: u.username, role: u.role, status: u.status, lang: u.lang,
  auto_translate: !!u.auto_translate, notify: JSON.parse(u.notify || '{}'), powers: powersOf(u),
});

// ---------- public ----------
app.get('/api/config', (req, res) => {
  res.json({ guildName: GUILD_NAME, guildShort: GUILD_SHORT, needsSetup: userCount() === 0, address: PUBLIC_ADDRESS, appName: APP_NAME, appShort: APP_SHORT, version: VERSION });
});

app.get('/manifest.webmanifest', (req, res) => {
  res.type('application/manifest+json').json({
    name: APP_NAME, short_name: 'WF Guild', start_url: '/', scope: '/', display: 'standalone',
    background_color: '#0b1a2e', theme_color: '#0b1a2e',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  });
});

app.post('/api/register', (req, res) => {
  limit(`reg:${req.ip}`, 10, 600e3);
  let username = str(req.body?.username, 32).replace(/[\u0000-\u001f\u007f]/g, '');
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const code = str(req.body?.code, 64);
  if (username.length < 2 && !(userCount() > 0 && openInvite(code)?.name)) fail(400, 'name_too_short');
  if (password.length < 8 || password.length > 200) fail(400, 'password_too_short');
  // The language the player picked on the join screen: the app and chat translation use it.
  const lang = typeof req.body?.lang === 'string' && /^[a-z]{2}$/.test(req.body.lang) ? req.body.lang : null;

  const id = tx(() => {
    const first = userCount() === 0;
    let invite = null;
    if (first) {
      const a = Buffer.from(sha(code)), b = Buffer.from(sha(setupCode));
      if (!crypto.timingSafeEqual(a, b)) fail(403, 'bad_code');
    } else {
      invite = openInvite(code) || fail(403, 'bad_code');
      if (invite.reset_user_id) {
        // Access reset: the member keeps their account, gets the new password, and every other session ends.
        const u = db.prepare("SELECT * FROM users WHERE id = ? AND status = 'active'").get(invite.reset_user_id) || fail(403, 'bad_code');
        db.prepare('UPDATE users SET pass_hash = ? WHERE id = ?').run(hashPassword(password), u.id);
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
        db.prepare('UPDATE invites SET uses = uses + 1 WHERE id = ?').run(invite.id);
        audit(u.username, 'access_reset_used');
        return Number(u.id);
      }
      // An officer made this code for one recruit by name: that name is used and no approval is needed.
      if (invite.name) username = invite.name;
    }
    const existing = db.prepare('SELECT id, status FROM users WHERE username = ?').get(username);
    if (existing && existing.status !== 'removed') fail(409, 'name_taken');
    const role = first ? 'leader' : 'member';
    const status = first || invite?.name ? 'active' : 'pending';
    let uid;
    if (existing) {
      // A former member coming back keeps their message history; without a named invite they go through approval again.
      db.prepare("UPDATE users SET pass_hash = ?, role = 'member', status = ? WHERE id = ?").run(hashPassword(password), status, existing.id);
      uid = existing.id;
    } else {
      uid = db.prepare('INSERT INTO users (username, pass_hash, role, status, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(username, hashPassword(password), role, status, now()).lastInsertRowid;
    }
    if (lang) db.prepare('UPDATE users SET lang = ?, auto_translate = 1 WHERE id = ?').run(lang, uid);
    if (invite) db.prepare('UPDATE invites SET uses = uses + 1 WHERE id = ?').run(invite.id);
    audit(username, first ? 'created_guild' : invite?.name ? 'joined' : 'asked_to_join');
    return Number(uid);
  });
  startSession(req, res, id);
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (u.status === 'pending') {
    notify(officerIds(), 'admin', 'pending', { name: u.username }, { url: '/#guild' });
    broadcast('members', {}, officerIds());
  } else broadcast('members');
  res.json({ user: publicUser(u) });
});

// The join screen asks for the code first, then greets the recruit by the name the officer typed.
app.post('/api/invite/check', (req, res) => {
  limit(`chk:${req.ip}`, 20, 600e3);
  if (userCount() === 0) fail(403, 'bad_code');
  const invite = openInvite(str(req.body?.code, 64)) || fail(403, 'bad_code');
  res.json({ name: invite.name || null, reset: !!invite.reset_user_id });
});

app.post('/api/login', (req, res) => {
  limit(`login:${req.ip}`, 10, 600e3);
  const u = db.prepare('SELECT * FROM users WHERE username = ?').get(str(req.body?.username, 32));
  const pw = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!u || u.status === 'removed' || !checkPassword(pw, u.pass_hash)) fail(401, 'bad_login');
  startSession(req, res, u.id);
  res.json({ user: publicUser(u) });
});

app.post('/api/logout', auth, (req, res) => {
  const m = /(?:^|;\s*)sid=([a-f0-9]{64})/.exec(req.headers.cookie || '');
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(m[1]));
  if (typeof req.body?.endpoint === 'string') db.prepare('DELETE FROM push_subs WHERE endpoint = ? AND user_id = ?').run(req.body.endpoint, req.user.id);
  res.append('Set-Cookie', 'sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
  res.json({ ok: true });
});

// ---------- me ----------
app.get('/api/me', auth, (req, res) => {
  res.json({
    user: publicUser(req.user), vapidKey: vapidPublicKey, translate: translateEnabled,
    channels: channelsFor(req.user), reactions: REACTIONS,
  });
});

const NOTIFY_KEYS = ['help', 'war', 'reminders', 'mentions', 'chat', 'admin', 'updates'];
app.patch('/api/me', auth, (req, res) => {
  const b = req.body || {};
  if (typeof b.lang === 'string' && /^[a-z]{2}$/.test(b.lang)) db.prepare('UPDATE users SET lang = ? WHERE id = ?').run(b.lang, req.user.id);
  if (typeof b.tz === 'string' && b.tz.length <= 64) {
    try { new Intl.DateTimeFormat('en', { timeZone: b.tz }); db.prepare('UPDATE users SET tz = ? WHERE id = ?').run(b.tz, req.user.id); } catch { fail(400, 'bad_request'); }
  }
  if (typeof b.auto_translate === 'boolean') db.prepare('UPDATE users SET auto_translate = ? WHERE id = ?').run(b.auto_translate ? 1 : 0, req.user.id);
  if (b.notify && typeof b.notify === 'object') {
    const clean = {};
    for (const k of NOTIFY_KEYS) if (typeof b.notify[k] === 'boolean') clean[k] = b.notify[k];
    db.prepare('UPDATE users SET notify = ? WHERE id = ?').run(JSON.stringify(clean), req.user.id);
  }
  if (typeof b.new_password === 'string') {
    limit(`pw:${req.user.id}`, 5, 600e3);
    const row = db.prepare('SELECT pass_hash FROM users WHERE id = ?').get(req.user.id);
    if (!checkPassword(String(b.current_password || ''), row.pass_hash)) fail(403, 'bad_password');
    if (b.new_password.length < 8 || b.new_password.length > 200) fail(400, 'password_too_short');
    db.prepare('UPDATE users SET pass_hash = ? WHERE id = ?').run(hashPassword(b.new_password), req.user.id);
  }
  res.json({ user: publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id)) });
});

app.post('/api/push/subscribe', active, (req, res) => {
  const s = req.body || {};
  if (typeof s.endpoint !== 'string' || !s.endpoint.startsWith('https://') || s.endpoint.length > 1000) fail(400, 'bad_subscription');
  if (typeof s.keys?.p256dh !== 'string' || typeof s.keys?.auth !== 'string') fail(400, 'bad_subscription');
  db.prepare(
    `INSERT INTO push_subs (user_id, endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth`
  ).run(req.user.id, s.endpoint, s.keys.p256dh.slice(0, 200), s.keys.auth.slice(0, 100), now());
  broadcast('members');
  res.json({ ok: true });
});
app.post('/api/push/unsubscribe', auth, (req, res) => {
  db.prepare('DELETE FROM push_subs WHERE endpoint = ? AND user_id = ?').run(String(req.body?.endpoint || ''), req.user.id);
  broadcast('members');
  res.json({ ok: true });
});
app.post('/api/push/test', active, async (req, res) => {
  limit(`ptest:${req.user.id}`, 5, 60e3);
  res.json({ sent: await notify([req.user.id], 'test', 'test', {}, { urgent: true }) });
});

app.get('/api/events', active, (req, res) => {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  // Sent on every (re)connect: after a restart on a new version, open apps see it and offer to update.
  res.write(`retry: 3000\nevent: version\ndata: ${JSON.stringify({ v: VERSION })}\n\n`);
  const uid = req.user.id;
  const first = !streams.has(uid);
  if (first) streams.set(uid, new Set());
  streams.get(uid).add(res);
  res.write(`event: presence\ndata: ${JSON.stringify({ online: onlineIds() })}\n\n`);
  if (first) wentOnline(uid);
  req.on('close', () => {
    const set = streams.get(uid);
    if (!set?.has(res)) return;
    set.delete(res);
    if (!set.size) { streams.delete(uid); wentOffline(uid); }
  });
});

// ---------- members ----------
app.get('/api/members', active, (req, res) => {
  const rows = db.prepare(
    `SELECT u.id, u.username, u.role, u.status, u.created_at, u.lang, u.last_online,
            EXISTS(SELECT 1 FROM push_subs s WHERE s.user_id = u.id) AS has_push
     FROM users u WHERE u.status IN ('active','pending')
     ORDER BY CASE u.role WHEN 'leader' THEN 0 WHEN 'officer' THEN 1 ELSE 2 END, u.username`
  ).all();
  const online = new Set(onlineIds());
  for (const r of rows) r.online = online.has(r.id);
  res.json({ members: isOfficer(req.user) || can(req.user, 'recruit') ? rows : rows.filter((r) => r.status === 'active') });
});

const target = (id) => db.prepare('SELECT * FROM users WHERE id = ?').get(Number(id)) || fail(404, 'not_found');

app.post('/api/members/:id/approve', need('recruit'), (req, res) => {
  const t = target(req.params.id);
  if (t.status !== 'pending') fail(409, 'not_pending');
  db.prepare("UPDATE users SET status = 'active' WHERE id = ?").run(t.id);
  audit(req.user.username, 'approved', t.username);
  broadcast('members');
  notify([t.id], 'admin', 'approved');
  res.json({ ok: true });
});

function removeUser(t) {
  db.prepare("UPDATE users SET status = 'removed', role = 'member' WHERE id = ?").run(t.id);
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(t.id);
  db.prepare('DELETE FROM push_subs WHERE user_id = ?').run(t.id);
  db.prepare('UPDATE enemies SET breaker_id = NULL WHERE breaker_id = ?').run(t.id);
  db.prepare('UPDATE enemies SET finisher_id = NULL WHERE finisher_id = ?').run(t.id);
  db.prepare('UPDATE help_requests SET closed = 1 WHERE user_id = ?').run(t.id);
  closeStreams(t.id);
  broadcast('members'); broadcast('war'); broadcast('help');
}

// Refusing a pending request is part of recruiting; removing a member is a departure.
function checkRemovable(t, me) {
  if (t.status === 'removed') fail(409, 'already_removed');
  if (t.role === 'leader') fail(403, 'cannot_remove_leader');
  if (t.role === 'officer' && me.role !== 'leader') fail(403, 'leader_only');
  if (t.id === me.id) fail(400, 'use_leave');
}
app.post('/api/members/:id/remove', active, (req, res) => {
  const t = target(req.params.id);
  if (!can(req.user, t.status === 'pending' ? 'recruit' : 'departures')) fail(403, 'officers_only');
  checkRemovable(t, req.user);
  audit(req.user.username, t.status === 'pending' ? 'rejected' : 'removed', t.username);
  removeUser(t);
  res.json({ ok: true });
});

app.post('/api/me/leave', active, (req, res) => {
  if (req.user.role === 'leader') fail(400, 'transfer_first');
  audit(req.user.username, 'left');
  removeUser(req.user);
  res.append('Set-Cookie', 'sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
  res.json({ ok: true });
});

app.post('/api/members/:id/role', leader, (req, res) => {
  const t = target(req.params.id);
  const role = req.body?.role;
  if (t.status !== 'active' || t.id === req.user.id) fail(400, 'bad_target');
  if (role === 'leader') {
    tx(() => {
      db.prepare("UPDATE users SET role = 'officer' WHERE id = ?").run(req.user.id);
      db.prepare("UPDATE users SET role = 'leader' WHERE id = ?").run(t.id);
    });
    audit(req.user.username, 'made_leader', t.username);
  } else if (role === 'officer' || role === 'member') {
    db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, t.id);
    audit(req.user.username, role === 'officer' ? 'made_officer' : 'made_member', t.username);
  } else fail(400, 'bad_role');
  broadcast('members');
  res.json({ ok: true });
});

// ---------- in-game roster ----------
// Game names carry decorations and accents (⁓XFRΞSS⁓, Ngọcminh): compare on letters and digits only.
const nameKey = (s) => String(s).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[Ξ∃Ǝ]/g, 'e').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const GAME_ROLES = ['leader', 'officer', 'member'];
// The app account of a roster line: the one an officer picked, otherwise the one with the same name.
function rosterAccount(row, statuses = ['active', 'pending']) {
  const users = db.prepare('SELECT * FROM users').all().filter((u) => statuses.includes(u.status));
  if (row.user_id) return users.find((u) => u.id === row.user_id) || null;
  const linked = new Set(db.prepare('SELECT user_id FROM roster WHERE user_id IS NOT NULL').all().map((x) => x.user_id));
  return users.find((u) => !linked.has(u.id) && nameKey(u.username) === nameKey(row.name)) || null;
}

app.get('/api/roster', active, (req, res) => {
  const rows = db.prepare(
    `SELECT id, name, game_role, level, power, user_id FROM roster
     ORDER BY CASE game_role WHEN 'leader' THEN 0 WHEN 'officer' THEN 1 ELSE 2 END, power DESC`
  ).all().map((r) => {
    const a = rosterAccount(r);
    return { ...r, linked: !!r.user_id, account: a ? { id: a.id, username: a.username, status: a.status } : null };
  });
  res.json({ roster: rows });
});

function rosterFields(b, row = {}) {
  const name = b.name !== undefined ? str(b.name, 32).replace(/[\u0000-\u001f\u007f]/g, '') : row.name;
  if (!name || name.length < 2) fail(400, 'name_too_short');
  const game_role = b.game_role !== undefined ? b.game_role : row.game_role || 'member';
  if (!GAME_ROLES.includes(game_role)) fail(400, 'bad_role');
  const level = b.level !== undefined ? int(b.level, 0, 999, -1) : row.level ?? 0;
  const power = b.power !== undefined ? int(b.power, 0, 1e12, -1) : row.power ?? 0;
  if (level < 0 || power < 0) fail(400, 'bad_number');
  let user_id = row.user_id ?? null;
  if (b.user_id !== undefined) {
    user_id = b.user_id === null || b.user_id === '' ? null : Number(b.user_id);
    if (user_id !== null && !db.prepare("SELECT 1 FROM users WHERE id = ? AND status IN ('active','pending')").get(user_id)) fail(400, 'bad_account');
    if (user_id !== null && db.prepare('SELECT 1 FROM roster WHERE user_id = ? AND id IS NOT ?').get(user_id, row.id ?? null)) fail(409, 'account_already_linked');
  }
  return { name, game_role, level, power, user_id };
}
const rosterSave = (fn) => {
  try { return fn(); } catch (e) { if (/UNIQUE/.test(e.message)) fail(409, 'already_in_roster'); throw e; }
};

app.post('/api/roster', need('roster'), (req, res) => {
  const f = rosterFields(req.body || {});
  const id = rosterSave(() => db.prepare('INSERT INTO roster (name, game_role, level, power, user_id, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(f.name, f.game_role, f.level, f.power, f.user_id, now()).lastInsertRowid);
  audit(req.user.username, 'roster_added', f.name);
  broadcast('members');
  res.json({ id: Number(id) });
});
app.patch('/api/roster/:id', need('roster'), (req, res) => {
  const row = db.prepare('SELECT * FROM roster WHERE id = ?').get(Number(req.params.id)) || fail(404, 'not_found');
  const f = rosterFields(req.body || {}, row);
  rosterSave(() => db.prepare('UPDATE roster SET name = ?, game_role = ?, level = ?, power = ?, user_id = ?, updated_at = ? WHERE id = ?')
    .run(f.name, f.game_role, f.level, f.power, f.user_id, now(), row.id));
  if (f.user_id !== (row.user_id ?? null)) audit(req.user.username, 'roster_linked', f.name);
  broadcast('members');
  res.json({ ok: true });
});
app.delete('/api/roster/:id', need('roster'), (req, res) => {
  const row = db.prepare('SELECT * FROM roster WHERE id = ?').get(Number(req.params.id)) || fail(404, 'not_found');
  db.prepare('DELETE FROM roster WHERE id = ?').run(row.id);
  audit(req.user.username, 'roster_removed', row.name);
  broadcast('members');
  res.json({ ok: true });
});

// Someone left the guild in the game: one tap takes them off the roster, cuts their app access and drops their open invites.
app.post('/api/roster/:id/left', need('departures'), (req, res) => {
  const row = db.prepare('SELECT * FROM roster WHERE id = ?').get(Number(req.params.id)) || fail(404, 'not_found');
  const acc = rosterAccount(row);
  if (acc) checkRemovable(acc, req.user);
  tx(() => {
    db.prepare('DELETE FROM roster WHERE id = ?').run(row.id);
    for (const i of db.prepare('SELECT id, name FROM invites WHERE name IS NOT NULL AND revoked = 0').all()) {
      if (nameKey(i.name) === nameKey(row.name)) db.prepare('UPDATE invites SET revoked = 1 WHERE id = ?').run(i.id);
    }
  });
  if (acc) removeUser(acc);
  audit(req.user.username, 'left_guild', row.name);
  broadcast('members');
  res.json({ ok: true, had_account: !!acc });
});

// ---------- roles & powers ----------
app.get('/api/powers', active, (req, res) => res.json({ powers: POWERS, table: powerTable() }));
app.put('/api/powers', leader, (req, res) => {
  const table = savePowerTable(req.body?.table);
  audit(req.user.username, 'powers_changed');
  broadcast('powers');
  res.json({ powers: POWERS, table });
});

app.get('/api/audit', officer, (req, res) => {
  res.json({ entries: db.prepare('SELECT actor, action, target, created_at FROM audit ORDER BY id DESC LIMIT 60').all() });
});

// ---------- invites ----------
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
app.get('/api/invites', need('recruit'), (req, res) => {
  res.json({
    invites: db.prepare(
      `SELECT i.id, i.code, i.name, i.reset_user_id IS NOT NULL AS reset, i.expires_at, i.max_uses, i.uses, u.username AS created_by FROM invites i
       JOIN users u ON u.id = i.created_by WHERE i.revoked = 0 AND i.expires_at > ? AND i.uses < i.max_uses ORDER BY i.id DESC`
    ).all(now()),
  });
});
// With a name: a 6-digit code for that one recruit, easy to type from the game chat, and the name joins the roster.
// Without: the older multi-use code, whose sign-ups wait for an officer.
// Named and reset codes last 24 hours unless asked otherwise (Fred's choice: 1 hour was too short).
const CODE_HOURS = 24;
const freshCode = (named) => {
  let c;
  do {
    c = named ? String(crypto.randomInt(100000, 1000000)) : Array.from(crypto.randomBytes(10), (b) => CODE_CHARS[b % CODE_CHARS.length]).join('');
  } while (db.prepare('SELECT 1 FROM invites WHERE code = ?').get(c) && !db.prepare('DELETE FROM invites WHERE code = ? AND (revoked = 1 OR expires_at < ? OR uses >= max_uses)').run(c, now()).changes);
  return c;
};
function namedInvite(by, name, hours) {
  const taken = db.prepare("SELECT username FROM users WHERE status IN ('active','pending')").all().some((u) => nameKey(u.username) === nameKey(name));
  if (taken) fail(409, 'name_taken');
  const code = tx(() => {
    const c = freshCode(true);
    // Earlier codes for the same recruit stop working: only the last one sent counts.
    for (const i of db.prepare('SELECT id, name FROM invites WHERE name IS NOT NULL AND reset_user_id IS NULL AND revoked = 0').all()) {
      if (nameKey(i.name) === nameKey(name)) db.prepare('UPDATE invites SET revoked = 1 WHERE id = ?').run(i.id);
    }
    const inRoster = db.prepare('SELECT name FROM roster').all().some((r) => nameKey(r.name) === nameKey(name));
    if (!inRoster) {
      db.prepare("INSERT INTO roster (name, game_role, level, power, updated_at) VALUES (?, 'member', 0, 0, ?)").run(name, now());
      audit(by.username, 'roster_added', name);
    }
    db.prepare('INSERT INTO invites (code, name, created_by, created_at, expires_at, max_uses) VALUES (?, ?, ?, ?, ?, 1)')
      .run(c, name, by.id, now(), now() + hours * 3600e3);
    return c;
  });
  audit(by.username, 'created_invite', name);
  broadcast('members');
  return { code, name, expires_at: now() + hours * 3600e3 };
}
// Reset access: someone used a member's code before them, or a member forgot their password.
// All their sessions and their password end now; a new code lets the real player set a new password.
function resetCode(by, t, hours) {
  if (t.status !== 'active') fail(400, 'bad_target');
  if (t.id !== by.id && (t.role === 'leader' || (t.role === 'officer' && by.role !== 'leader'))) fail(403, 'leader_only');
  const code = tx(() => {
    db.prepare('UPDATE invites SET revoked = 1 WHERE reset_user_id = ? AND revoked = 0').run(t.id);
    const c = freshCode(true);
    db.prepare('INSERT INTO invites (code, name, reset_user_id, created_by, created_at, expires_at, max_uses) VALUES (?, ?, ?, ?, ?, ?, 1)')
      .run(c, t.username, t.id, by.id, now(), now() + hours * 3600e3);
    // The old password stops working too, so whoever took the account cannot sign in again.
    db.prepare('UPDATE users SET pass_hash = ? WHERE id = ?').run(hashPassword(crypto.randomBytes(24).toString('hex')), t.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(t.id);
    return c;
  });
  closeStreams(t.id);
  audit(by.username, 'access_reset', t.username);
  broadcast('members');
  return { code, name: t.username, reset: true, expires_at: now() + hours * 3600e3 };
}
app.post('/api/invites', need('recruit'), (req, res) => {
  const named = req.body?.name !== undefined;
  const hours = int(req.body?.hours, 1, 168, named ? CODE_HOURS : 48);
  const name = str(req.body?.name, 32).replace(/[\u0000-\u001f\u007f]/g, '');
  if (named) {
    if (name.length < 2) fail(400, 'name_too_short');
    return res.json(namedInvite(req.user, name, hours));
  }
  const maxUses = int(req.body?.max_uses, 1, 20, 1);
  const code = tx(() => {
    const c = freshCode(false);
    db.prepare('INSERT INTO invites (code, name, created_by, created_at, expires_at, max_uses) VALUES (?, NULL, ?, ?, ?, ?)')
      .run(c, req.user.id, now(), now() + hours * 3600e3, maxUses);
    return c;
  });
  audit(req.user.username, 'created_invite', '');
  broadcast('members');
  res.json({ code, name: null, expires_at: now() + hours * 3600e3 });
});
app.post('/api/members/:id/reset-access', need('recruit'), (req, res) => {
  res.json(resetCode(req.user, target(req.params.id), int(req.body?.hours, 1, 48, CODE_HOURS)));
});
// One tap from the in-game list: a first code if the player has no account yet, a reset code if they do.
app.post('/api/roster/:id/code', need('recruit'), (req, res) => {
  const r = db.prepare('SELECT * FROM roster WHERE id = ?').get(Number(req.params.id));
  if (!r) fail(404, 'not_found');
  const hours = int(req.body?.hours, 1, 48, CODE_HOURS);
  const acc = rosterAccount(r);
  if (!acc) return res.json(namedInvite(req.user, r.name, hours));
  if (acc.status === 'pending') fail(409, 'still_pending');
  res.json(resetCode(req.user, acc, hours));
});
app.delete('/api/invites/:id', need('recruit'), (req, res) => {
  db.prepare('UPDATE invites SET revoked = 1 WHERE id = ?').run(Number(req.params.id));
  res.json({ ok: true });
});

// ---------- chat ----------
const msgSelect = `SELECT m.id, m.channel_id, m.body, m.image, m.created_at, m.pinned_at, u.id AS user_id, u.username, u.role
                   FROM messages m JOIN users u ON u.id = m.user_id`;
export const REACTIONS = ['👍', '✅', '❌', '❤️', '😂', '🔥'];
const chanRule = (slug) => CHANNELS.find((c) => c.slug === slug) || {};
const canRead = (u, ch) => chanRule(ch.slug).read !== 'officers' || isOfficer(u);
// The officers room stays for officers; announcements follow the "chat" power.
const canWrite = (u, ch) => canRead(u, ch) && (chanRule(ch.slug).write !== 'officers' || (ch.slug === 'officers' ? isOfficer(u) : can(u, 'chat')));
// Who gets live events for a channel: everyone, or only officers for the officers room.
const audience = (ch) => (chanRule(ch.slug).read === 'officers' ? officerIds() : undefined);
const readableChannel = (u, id) => {
  const ch = db.prepare('SELECT * FROM channels WHERE id = ?').get(Number(id)) || fail(404, 'not_found');
  if (!canRead(u, ch)) fail(403, 'officers_only');
  return ch;
};
const messageOf = (u, id) => {
  const m = db.prepare('SELECT * FROM messages WHERE id = ? AND deleted = 0').get(Number(id)) || fail(404, 'not_found');
  return { m, ch: readableChannel(u, m.channel_id) };
};
function withReactions(rows) {
  if (!rows.length) return rows;
  const rx = db.prepare(`SELECT r.message_id, r.emoji, r.user_id, u.username FROM reactions r JOIN users u ON u.id = r.user_id
    WHERE r.message_id IN (${rows.map(() => '?').join(',')}) ORDER BY r.rowid`).all(...rows.map((r) => r.id));
  return rows.map((r) => ({ ...r, reactions: rx.filter((x) => x.message_id === r.id).map(({ emoji, user_id, username }) => ({ emoji, user_id, username })) }));
}
const pinsOf = (chId) => db.prepare(`${msgSelect} WHERE m.channel_id = ? AND m.deleted = 0 AND m.pinned_at IS NOT NULL ORDER BY m.pinned_at DESC LIMIT 20`).all(chId);
export const channelsFor = (u) => db.prepare('SELECT id, slug FROM channels ORDER BY sort').all()
  .filter((c) => canRead(u, c)).map((c) => ({ ...c, can_write: canWrite(u, c) }));

app.get('/api/channels/:id/messages', active, (req, res) => {
  const ch = readableChannel(req.user, req.params.id);
  const before = Number(req.query.before) || Number.MAX_SAFE_INTEGER;
  const rows = db.prepare(`${msgSelect} WHERE m.channel_id = ? AND m.deleted = 0 AND m.id < ? ORDER BY m.id DESC LIMIT 50`)
    .all(ch.id, before);
  res.json({ messages: withReactions(rows.reverse()), pins: req.query.before ? undefined : pinsOf(ch.id) });
});

app.post('/api/channels/:id/messages', active, (req, res) => {
  limit(`msg:${req.user.id}`, 30, 60e3);
  const ch = readableChannel(req.user, req.params.id);
  if (!canWrite(req.user, ch)) fail(403, 'officers_only');
  const body = str(req.body?.body, 4000);
  const image = typeof req.body?.image === 'string' && /^[a-f0-9]{32}\.(png|jpg|webp)$/.test(req.body.image) ? req.body.image : null;
  if (!body && !image) fail(400, 'empty_message');
  const id = db.prepare('INSERT INTO messages (channel_id, user_id, body, image, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(ch.id, req.user.id, body, image, now()).lastInsertRowid;
  const msg = { ...db.prepare(`${msgSelect} WHERE m.id = ?`).get(id), reactions: [] };
  broadcast('message', msg, audience(ch));

  // Push: @all (officers only), @officers (anyone) and @name reach people by "mentions";
  // the rest only if they asked for every message. Announcements reach everyone by "mentions".
  const lower = body.toLowerCase();
  const others = db.prepare("SELECT id, username, role FROM users WHERE status = 'active' AND id != ?").all(req.user.id)
    .filter((u) => canRead(u, ch));
  const everyone = (can(req.user, 'chat') && /(^|\s)@(all|tous)\b/.test(lower)) || ch.slug === 'announcements';
  const toOfficers = /(^|\s)@(officers|officiers)\b/.test(lower);
  const mentioned = others.filter((u) => everyone || (toOfficers && isOfficer(u)) || lower.includes('@' + u.username.toLowerCase())).map((u) => u.id);
  const rest = others.map((u) => u.id).filter((uid) => !mentioned.includes(uid));
  const short = Array.from(body); // a push payload is capped at about 4 KB
  const p = { name: req.user.username, channel: ch.slug, text: (short.length > 180 ? short.slice(0, 179).join('') + '…' : body) || '📷' };
  const o = { url: `/#chat/${ch.slug}`, tag: `chat-${ch.id}` };
  notify(mentioned, 'mentions', 'mention', p, o);
  const optedIn = db.prepare("SELECT id, notify FROM users WHERE status = 'active'").all()
    .filter((u) => rest.includes(u.id) && JSON.parse(u.notify || '{}').chat === true).map((u) => u.id);
  notify(optedIn, 'chat', 'mention', p, o);
  res.json({ message: msg });
});

app.delete('/api/messages/:id', active, (req, res) => {
  const { m, ch } = messageOf(req.user, req.params.id);
  if (m.user_id !== req.user.id && !can(req.user, 'chat')) fail(403, 'officers_only');
  db.prepare('UPDATE messages SET deleted = 1, pinned_at = NULL WHERE id = ?').run(m.id);
  if (m.user_id !== req.user.id) {
    const author = db.prepare('SELECT username FROM users WHERE id = ?').get(m.user_id)?.username || '?';
    audit(req.user.username, 'message_removed', `${author} #${ch.slug}`);
  }
  broadcast('message_deleted', { id: m.id, channel_id: m.channel_id }, audience(ch));
  if (m.pinned_at) broadcast('pins', { channel_id: ch.id }, audience(ch));
  res.json({ ok: true });
});

// Quick reactions: one tap toggles, a fixed short set so the thread stays readable.
app.post('/api/messages/:id/react', active, (req, res) => {
  limit(`rx:${req.user.id}`, 60, 60e3);
  const { m, ch } = messageOf(req.user, req.params.id);
  const emoji = req.body?.emoji;
  if (!REACTIONS.includes(emoji)) fail(400, 'bad_reaction');
  const del = db.prepare('DELETE FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?').run(m.id, req.user.id, emoji);
  if (!del.changes) db.prepare('INSERT INTO reactions (message_id, user_id, emoji) VALUES (?, ?, ?)').run(m.id, req.user.id, emoji);
  const [{ reactions }] = withReactions([{ id: m.id }]);
  broadcast('reaction', { id: m.id, channel_id: ch.id, reactions }, audience(ch));
  res.json({ reactions });
});

// Pinned messages: officers keep the rules and the news of the moment at the top of a channel.
app.post('/api/messages/:id/pin', active, (req, res) => {
  if (!can(req.user, 'chat')) fail(403, 'officers_only');
  const { m, ch } = messageOf(req.user, req.params.id);
  const pin = req.body?.pinned !== false;
  db.prepare('UPDATE messages SET pinned_at = ? WHERE id = ?').run(pin ? now() : null, m.id);
  broadcast('pins', { channel_id: ch.id, id: m.id, pinned_at: pin ? now() : null }, audience(ch));
  res.json({ pins: pinsOf(ch.id) });
});
// Home screen: the last message of each channel the member can read, and how many others wrote since the
// message ids the phone last showed (?seen=channelId:messageId,...). A channel never opened counts as read.
app.get('/api/chat/summary', active, (req, res) => {
  const seen = new Map(String(req.query.seen || '').split(',').map((p) => p.split(':').map(Number))
    .filter(([c, m]) => Number.isInteger(c) && Number.isInteger(m) && m >= 0));
  const lastOf = db.prepare(`${msgSelect} WHERE m.channel_id = ? AND m.deleted = 0 ORDER BY m.id DESC LIMIT 1`);
  const countAfter = db.prepare('SELECT COUNT(*) AS n FROM messages WHERE channel_id = ? AND deleted = 0 AND id > ? AND user_id != ?');
  const channels = channelsFor(req.user).map((c) => {
    const last = lastOf.get(c.id) || null;
    const unread = last && seen.has(c.id) ? Math.min(99, countAfter.get(c.id, seen.get(c.id), req.user.id).n) : 0;
    return { id: c.id, slug: c.slug, unread, last: last && { id: last.id, username: last.username, body: last.body.slice(0, 140), image: !!last.image, created_at: last.created_at } };
  });
  res.json({ channels });
});
app.get('/api/channels/:id/pins', active, (req, res) => res.json({ pins: pinsOf(readableChannel(req.user, req.params.id).id) }));

// The chat charter, short and editable by officers. Empty means the app's default text.
app.get('/api/chat-rules', active, (req, res) => res.json({ rules: getSetting('chat_rules') || '', updated_at: Number(getSetting('chat_rules_at')) || 0 }));
app.put('/api/chat-rules', active, (req, res) => {
  if (!can(req.user, 'chat')) fail(403, 'officers_only');
  const rules = typeof req.body?.rules === 'string' ? req.body.rules.trim().slice(0, 3000) : fail(400, 'bad_request');
  setSetting('chat_rules', rules); setSetting('chat_rules_at', String(now()));
  audit(req.user.username, 'chat_rules');
  broadcast('chat_rules', {});
  res.json({ rules, updated_at: Number(getSetting('chat_rules_at')) });
});

app.post('/api/messages/:id/translate', active, async (req, res) => {
  if (!translateEnabled) fail(503, 'translation_off');
  const { m } = messageOf(req.user, req.params.id);
  const lang = req.user.lang;
  let t = db.prepare('SELECT text, detected FROM translations WHERE message_id = ? AND lang = ?').get(m.id, lang);
  if (!t) {
    if (!m.body) fail(400, 'empty_message');
    limit(`tr:${req.user.id}`, 120, 60e3);
    try { t = await translateWithGlossary(translate, m.body, lang); } catch (e) { console.error('translate', e.message); fail(502, 'translation_failed'); }
    db.prepare('INSERT OR REPLACE INTO translations (message_id, lang, text, detected) VALUES (?, ?, ?, ?)').run(m.id, lang, t.text, t.detected);
  }
  res.json({ text: t.text, same: t.detected === lang || t.text.trim() === m.body.trim() });
});

// Screenshots for the chat. The type is decided from the file's first bytes, never from what the client claims.
app.post('/api/upload', active, express.raw({ type: ['image/png', 'image/jpeg', 'image/webp'], limit: '6mb' }), (req, res) => {
  limit(`up:${req.user.id}`, 10, 60e3);
  const b = req.body;
  if (!Buffer.isBuffer(b) || b.length < 12) fail(400, 'bad_image');
  const ext = b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? 'png'
    : b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'jpg'
    : b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP' ? 'webp' : null;
  if (!ext) fail(400, 'bad_image');
  const name = `${crypto.randomBytes(16).toString('hex')}.${ext}`;
  writeFileSync(path.join(UPLOAD_DIR, name), b);
  res.json({ image: name });
});
app.get('/uploads/:name', active, (req, res) => {
  if (!/^[a-f0-9]{32}\.(png|jpg|webp)$/.test(req.params.name)) fail(404, 'not_found');
  const file = path.join(UPLOAD_DIR, req.params.name);
  if (!existsSync(file)) fail(404, 'not_found');
  res.set('Cache-Control', 'private, max-age=31536000, immutable').sendFile(file);
});

// ---------- help calls ----------
function openHelp() {
  const reqs = db.prepare(
    `SELECT h.id, h.level, h.kind, h.note, h.created_at, h.expires_at, u.id AS user_id, u.username
     FROM help_requests h JOIN users u ON u.id = h.user_id WHERE h.closed = 0 AND h.expires_at > ? ORDER BY h.id DESC`
  ).all(now());
  const helpers = db.prepare('SELECT r.request_id, u.id, u.username FROM help_responders r JOIN users u ON u.id = r.user_id ORDER BY r.created_at');
  const all = helpers.all();
  return reqs.map((r) => ({ ...r, helpers: all.filter((h) => h.request_id === r.id).map(({ id, username }) => ({ id, username })) }));
}
app.get('/api/help', active, (req, res) => res.json({ requests: openHelp(), max: MAX_HELPERS }));

app.post('/api/help', active, (req, res) => {
  limit(`help:${req.user.id}`, 6, 600e3);
  const level = int(req.body?.level, 1, 10, null) ?? fail(400, 'bad_level');
  const kind = LOOT_KINDS.includes(req.body?.kind) ? req.body.kind : fail(400, 'bad_kind');
  const minutes = int(req.body?.minutes, 5, 180, 30);
  const note = str(req.body?.note, 80);
  const id = Number(db.prepare('INSERT INTO help_requests (user_id, level, kind, note, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(req.user.id, level, kind, note, now(), now() + minutes * 60e3).lastInsertRowid);
  broadcast('help');
  notify(activeUserIds(req.user.id), 'help', 'help', { name: req.user.username, level, kind, note },
    { urgent: true, ttl: minutes * 60, tag: `help-${id}`, url: '/#help' });
  res.json({ id });
});

const helpReq = (id) => db.prepare('SELECT * FROM help_requests WHERE id = ? AND closed = 0 AND expires_at > ?').get(Number(id), now()) || fail(404, 'request_gone');

app.post('/api/help/:id/join', active, (req, res) => {
  const h = helpReq(req.params.id);
  if (h.user_id === req.user.id) fail(400, 'own_request');
  const count = tx(() => {
    const n = db.prepare('SELECT COUNT(*) AS n FROM help_responders WHERE request_id = ?').get(h.id).n;
    if (n >= MAX_HELPERS) fail(409, 'request_full');
    const r = db.prepare('INSERT OR IGNORE INTO help_responders (request_id, user_id, created_at) VALUES (?, ?, ?)').run(h.id, req.user.id, now());
    return n + Number(r.changes);
  });
  broadcast('help');
  notify([h.user_id], 'help', 'help_join', { name: req.user.username, count, level: h.level, kind: h.kind }, { urgent: true, tag: `help-${h.id}`, url: '/#help' });
  res.json({ ok: true });
});
app.post('/api/help/:id/leave', active, (req, res) => {
  db.prepare('DELETE FROM help_responders WHERE request_id = ? AND user_id = ?').run(Number(req.params.id), req.user.id);
  broadcast('help');
  res.json({ ok: true });
});
app.post('/api/help/:id/close', active, (req, res) => {
  const h = helpReq(req.params.id);
  if (h.user_id !== req.user.id && !isOfficer(req.user)) fail(403, 'officers_only');
  db.prepare('UPDATE help_requests SET closed = 1 WHERE id = ?').run(h.id);
  broadcast('help');
  res.json({ ok: true });
});

// ---------- guild war ----------
const warPlan = mountWarPlan(app, { active, officer: need('war'), isOfficer: (u) => can(u, 'war'), broadcast, fail, rosterAccount });
const activeWar = () => db.prepare("SELECT * FROM wars WHERE status = 'active' ORDER BY id DESC LIMIT 1").get();
const warById = (id) => db.prepare("SELECT * FROM wars WHERE id = ? AND status = 'active'").get(Number(id)) || fail(404, 'not_found');

app.get('/api/war', active, (req, res) => {
  const war = activeWar();
  if (!war) return res.json({ war: null });
  const enemies = db.prepare(
    `SELECT e.*, b.username AS breaker, f.username AS finisher FROM enemies e
     LEFT JOIN users b ON b.id = e.breaker_id LEFT JOIN users f ON f.id = e.finisher_id
     WHERE e.war_id = ? ORDER BY e.power DESC, e.id`
  ).all(war.id);
  res.json({ war: { ...war, enemies, plan: warPlan.plan(war.id) } });
});

app.post('/api/war', need('war'), (req, res) => {
  const opponent = str(req.body?.opponent, 60) || fail(400, 'name_too_short');
  db.prepare("UPDATE wars SET status = 'ended' WHERE status = 'active'").run();
  const { lastInsertRowid: warId } = db.prepare('INSERT INTO wars (opponent, created_by, created_at) VALUES (?, ?, ?)').run(opponent, req.user.id, now());
  // The game matches us with a guild of the same size: open an enemy grid as big as ours, powers to type in.
  addSlots(Number(warId), fighters().length);
  broadcast('war');
  notify(activeUserIds(req.user.id), 'war', 'war_start', { opponent }, { url: '/#events/war', tag: 'war' });
  res.json({ ok: true });
});

app.patch('/api/war/:id', need('war'), (req, res) => {
  const war = warById(req.params.id);
  if (typeof req.body?.opponent === 'string' && str(req.body.opponent, 60)) db.prepare('UPDATE wars SET opponent = ? WHERE id = ?').run(str(req.body.opponent, 60), war.id);
  if (typeof req.body?.brief === 'string') {
    const brief = req.body.brief.trim().slice(0, 4000);
    db.prepare('UPDATE wars SET brief = ? WHERE id = ?').run(brief, war.id);
    if (brief && brief !== war.brief) notify(activeUserIds(req.user.id), 'war', 'brief', { name: req.user.username }, { url: '/#events/war', tag: 'war-brief' });
  }
  broadcast('war');
  res.json({ ok: true });
});

// "7,88M", "735.41K", "52854921" -> number
export function parsePower(s) {
  const m = /^([\d.,\s]+)\s*([kmb])?$/i.exec(String(s).trim());
  if (!m) return 0;
  let n = m[1].replace(/\s/g, '');
  if (m[2]) n = n.replace(',', '.'); else n = n.replace(/[.,]/g, '');
  const mult = { k: 1e3, m: 1e6, b: 1e9 }[(m[2] || '').toLowerCase()] || 1;
  return Math.round((parseFloat(n) || 0) * mult);
}

app.post('/api/war/:id/enemies', need('war'), (req, res) => {
  const war = warById(req.params.id);
  // One enemy per line: a name, optionally followed by a power ("BoyPho 7.88M").
  const lines = String(req.body?.text || '').split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 40);
  if (!lines.length) fail(400, 'empty_list');
  // A guild has 20 fighters at most, and the server matches us with a guild of the same size.
  const have = db.prepare('SELECT COUNT(*) AS n FROM enemies WHERE war_id = ?').get(war.id).n;
  if (have + lines.length > MAX_FIGHTERS) fail(400, 'too_many_enemies');
  const ins = db.prepare('INSERT INTO enemies (war_id, name, power, pos) VALUES (?, ?, ?, ?)');
  let pos = nextEnemyPos(war.id);
  tx(() => {
    for (const line of lines) {
      const m = /^(.*?)[\s:;\t]+([\d.,]+\s*[kmb]?)$/i.exec(line);
      ins.run(war.id, (m ? m[1] : line).slice(0, 40), m ? parsePower(m[2]) : 0, pos++);
    }
  });
  broadcast('war');
  res.json({ ok: true });
});

function resetBoard(war, exceptId) {
  db.prepare('UPDATE wars SET round = round + 1 WHERE id = ?').run(war.id);
  db.prepare("UPDATE enemies SET state = 'alive', item = 'unknown' WHERE war_id = ?").run(war.id);
  notify(activeUserIds(exceptId), 'war', 'reset', { round: war.round + 1 }, { urgent: true, url: '/#events/war', tag: 'war-reset' });
}

app.patch('/api/enemies/:id', active, (req, res) => {
  const e = db.prepare('SELECT * FROM enemies WHERE id = ?').get(Number(req.params.id)) || fail(404, 'not_found');
  const war = warById(e.war_id);
  const b = req.body || {};
  const me = req.user;
  const set = {};

  if (['unknown', 'up', 'down', 'none'].includes(b.item)) set.item = b.item;
  if (['alive', 'defeated'].includes(b.state)) set.state = b.state;
  for (const slot of ['breaker_id', 'finisher_id']) {
    if (!(slot in b)) continue;
    const v = b[slot] === null ? null : Number(b[slot]);
    if (v !== null && !db.prepare("SELECT 1 FROM users WHERE id = ? AND status = 'active'").get(v)) fail(400, 'bad_target');
    // Members may take a free slot or give theirs back; officers assign anyone.
    const allowed = can(me, 'war') || (v === me.id && e[slot] === null) || (v === null && e[slot] === me.id);
    if (!allowed) fail(403, 'officers_only');
    set[slot] = v;
  }
  if (can(me, 'war')) {
    if (typeof b.name === 'string') set.name = str(b.name, 40); // optional: the power is what identifies an enemy
    if (b.power !== undefined) set.power = parsePower(b.power);
    if (typeof b.note === 'string') set.note = str(b.note, 120);
  }
  const keys = Object.keys(set);
  if (!keys.length) fail(400, 'nothing_to_change');
  db.prepare(`UPDATE enemies SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => set[k]), e.id);

  const name = enemyLabel({ ...e, ...set });
  const o = { urgent: true, url: '/#events/war', tag: `enemy-${e.id}` };
  for (const [slot, role] of [['breaker_id', 'breaker'], ['finisher_id', 'finisher']]) {
    if (set[slot] && set[slot] !== e[slot] && set[slot] !== me.id) notify([set[slot]], 'war', 'assigned', { enemy: name, role }, o);
  }
  const finisher = 'finisher_id' in set ? set.finisher_id : e.finisher_id;
  if (set.item === 'down' && e.item !== 'down' && finisher && finisher !== me.id) {
    notify([finisher], 'war', 'item_down', { enemy: name, name: me.username }, o);
  }
  let reset = false;
  if (set.state === 'defeated' && e.state !== 'defeated') {
    // In the game, once every defender is down they all come back at once and can be attacked again.
    const left = db.prepare("SELECT COUNT(*) AS n FROM enemies WHERE war_id = ? AND state = 'alive'").get(war.id).n;
    if (left === 0) { resetBoard(war, me.id); reset = true; }
  }
  broadcast('war', { reset, round: war.round + 1 });
  res.json({ ok: true, reset });
});

app.delete('/api/enemies/:id', need('war'), (req, res) => {
  db.prepare('DELETE FROM enemies WHERE id = ?').run(Number(req.params.id));
  broadcast('war');
  res.json({ ok: true });
});
app.post('/api/war/:id/reset', need('war'), (req, res) => {
  const war = warById(req.params.id);
  resetBoard(war, req.user.id);
  broadcast('war', { reset: true, round: war.round + 1 });
  res.json({ ok: true });
});
app.post('/api/war/:id/end', need('war'), (req, res) => {
  db.prepare("UPDATE wars SET status = 'ended' WHERE id = ?").run(warById(req.params.id).id);
  broadcast('war');
  res.json({ ok: true });
});

// ---------- hyper battlefield ----------
mountBattlefield(app, { active, officer: need('battle'), isOfficer: (u) => can(u, 'battle'), broadcast, str, fail });
mountSetups(app, { active, broadcast, str, fail, nameKey, parsePower });
mountGlossary(app, { active, can, audit, broadcast, str, fail });
mountPlanets(app, { active, officer: need('battle'), isOfficer: (u) => can(u, 'battle'), broadcast, str, fail, guildName: GUILD_NAME, nameKey });

// ---------- reminders ----------
app.get('/api/reminders', active, (req, res) => {
  res.json({
    reminders: db.prepare(
      `SELECT r.id, r.title, r.body, r.fire_at, r.repeat, u.username AS created_by FROM reminders r
       JOIN users u ON u.id = r.created_by WHERE r.sent_at IS NULL ORDER BY r.fire_at`
    ).all(),
  });
});
app.post('/api/reminders', need('reminders'), (req, res) => {
  const title = str(req.body?.title, 80) || fail(400, 'name_too_short');
  const fireAt = Number(req.body?.fire_at);
  if (!Number.isFinite(fireAt) || fireAt < now() - 60e3 || fireAt > now() + 366 * 864e5) fail(400, 'bad_time');
  const repeat = ['none', 'daily', 'weekly'].includes(req.body?.repeat) ? req.body.repeat : 'none';
  db.prepare('INSERT INTO reminders (title, body, fire_at, repeat, created_by) VALUES (?, ?, ?, ?, ?)')
    .run(title, str(req.body?.body, 200), fireAt, repeat, req.user.id);
  broadcast('reminders');
  res.json({ ok: true });
});
app.delete('/api/reminders/:id', need('reminders'), (req, res) => {
  db.prepare('DELETE FROM reminders WHERE id = ?').run(Number(req.params.id));
  broadcast('reminders');
  res.json({ ok: true });
});

export function tick() {
  const t = now();
  for (const r of db.prepare('SELECT * FROM reminders WHERE sent_at IS NULL AND fire_at <= ?').all(t)) {
    notify(activeUserIds(), 'reminders', null, {}, { raw: [r.title, r.body], urgent: true, tag: `reminder-${r.id}`, url: '/#guild' });
    if (r.repeat === 'none') db.prepare('UPDATE reminders SET sent_at = ? WHERE id = ?').run(t, r.id);
    else {
      const step = r.repeat === 'daily' ? 864e5 : 7 * 864e5;
      let next = r.fire_at; while (next <= t) next += step;
      db.prepare('UPDATE reminders SET fire_at = ? WHERE id = ?').run(next, r.id);
    }
    broadcast('reminders');
  }
  const expired = db.prepare('UPDATE help_requests SET closed = 1 WHERE closed = 0 AND expires_at <= ?').run(t);
  if (expired.changes) broadcast('help');
  db.prepare('DELETE FROM sessions WHERE last_seen < ?').run(t - SESSION_DAYS * 864e5);
}
setInterval(tick, 15000).unref();

// ---------- static + errors ----------
app.use(express.static(PUBLIC_DIR, {
  setHeaders: (res, file) => {
    if (/\.(html|js|css)$/.test(file)) res.set('Cache-Control', 'no-cache');
    else if (/\.woff2$/.test(file)) res.set('Cache-Control', 'public, max-age=31536000, immutable');
  },
}));
app.use('/api', (req, res) => res.status(404).json({ error: 'not_found' }));
app.use((err, req, res, next) => {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.code });
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'too_large' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'bad_request' });
  console.error(err);
  res.status(500).json({ error: 'server_error' });
});

// The first start on a new version tells members by push what changed (once per version).
function announceVersion() {
  const last = Number(getSetting('announced_version') || 0);
  if (last >= VERSION) return;
  setSetting('announced_version', String(VERSION));
  if (userCount() === 0) return;
  const entry = CHANGES[0];
  const members = db.prepare("SELECT id, lang FROM users WHERE status = 'active'").all();
  // One push per language so each member reads the first change in their own words.
  const byLang = new Map();
  for (const u of members) { const l = entry.items[0][u.lang] ? u.lang : 'en'; byLang.set(l, [...(byLang.get(l) || []), u.id]); }
  for (const [lang, ids] of byLang) {
    const title = lang === 'fr' ? `${APP_NAME} : version ${VERSION}` : `${APP_NAME}: version ${VERSION}`;
    const more = entry.items.length - 1;
    const body = itemText(entry.items[0], lang) + (more > 0 ? (lang === 'fr' ? ` (+${more} nouveauté${more > 1 ? 's' : ''})` : ` (+${more} more)`) : '');
    notify(ids, 'updates', null, {}, { raw: [title, body], tag: `version-${VERSION}`, url: '/#whatsnew', ttl: 86400 }).catch(() => {});
  }
}

app.listen(PORT, () => {
  console.log(`${APP_NAME} (${GUILD_NAME}) v${VERSION} listening on port ${PORT}`);
  if (userCount() === 0) console.log(`\n  No account yet. Create the leader account with this setup code: ${setupCode}\n`);
  announceVersion();
});
