// Planet War (Guerre des Planètes): a 3-day guild tournament where members occupy planets to collect rare earths.
// The game has no API, so members declare their occupations here. The app then reminds them before the 8 hours
// run out, raises the alarm when someone is beaten, tracks who goes to retake the planet, and keeps the guild
// ranking that officers copy from the game.
import { db, now, tx } from './db.js';
import { notify, activeUserIds } from './push.js';

db.exec(`
CREATE TABLE IF NOT EXISTS pw_events (
  id INTEGER PRIMARY KEY,
  tier TEXT NOT NULL DEFAULT 'diamond',     -- bronze | silver | gold | platinum | diamond | master | legend
  ends_at INTEGER,
  status TEXT NOT NULL DEFAULT 'active',    -- active | ended
  warned_end INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS pw_scores (
  event_id INTEGER NOT NULL REFERENCES pw_events(id) ON DELETE CASCADE,
  guild TEXT NOT NULL,
  score INTEGER NOT NULL DEFAULT 0,
  ours INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (event_id, guild)
);
CREATE TABLE IF NOT EXISTS pw_occupations (
  id INTEGER PRIMARY KEY,
  event_id INTEGER NOT NULL REFERENCES pw_events(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  level INTEGER NOT NULL,
  started_at INTEGER NOT NULL,
  ends_at INTEGER NOT NULL,
  protect_until INTEGER,
  status TEXT NOT NULL DEFAULT 'active',    -- active | done | lost
  warned INTEGER NOT NULL DEFAULT 0,        -- "ends in 15 min" sent
  lost_at INTEGER,
  enemy_guild TEXT NOT NULL DEFAULT '',
  enemy_name TEXT NOT NULL DEFAULT '',
  retake_by INTEGER REFERENCES users(id),
  retaken INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS pw_occ_event ON pw_occupations(event_id, status);
`);

export const OCCUPY_MS = 8 * 3600e3;        // an occupation lasts 8 hours at most
export const WARN_MS = 15 * 60e3;           // remind the occupant 15 minutes before the end
const PROTECT_MS = 3600e3;                  // 1 hour of protection on low-level planets
const LOSS_SHOWN_MS = 8 * 3600e3;           // a loss stays on the board for 8 hours unless retaken
export const TIERS = ['bronze', 'silver', 'gold', 'platinum', 'diamond', 'master', 'legend'];

// Bronze to Diamond: level 1-3 planets are protected for 1 h. Master and Legend: only level 1.
export const protectedLevel = (tier, level) => (tier === 'master' || tier === 'legend' ? level <= 1 : level <= 3);

// "Mors Principium Est 2,35K" or "fanRose 2740" -> { guild, score }
export function parseScoreLine(line) {
  const m = /^(.*?)[\s:;|-]+([\d.,\s]+\s*[kKmM]?)$/.exec(line.trim());
  if (!m) return null;
  let n = m[2].replace(/\s/g, '');
  const unit = /[kKmM]$/.test(n) ? n.slice(-1).toLowerCase() : '';
  if (unit) n = n.slice(0, -1).replace(',', '.'); else n = n.replace(/[.,]/g, '');
  const score = Math.round((parseFloat(n) || 0) * ({ k: 1e3, m: 1e6 }[unit] || 1));
  const guild = m[1].trim().slice(0, 40);
  return guild ? { guild, score } : null;
}

export function mountPlanets(app, { active, officer, isOfficer, broadcast, str, fail, guildName, nameKey }) {
  const url = '/#battle/planets';
  const activeEvent = () => db.prepare("SELECT * FROM pw_events WHERE status = 'active' ORDER BY id DESC LIMIT 1").get();
  const eventById = (id) => db.prepare("SELECT * FROM pw_events WHERE id = ? AND status = 'active'").get(Number(id)) || fail(404, 'not_found');
  const occById = (id) => {
    const o = db.prepare('SELECT * FROM pw_occupations WHERE id = ?').get(Number(id)) || fail(404, 'not_found');
    eventById(o.event_id);
    return o;
  };
  const name = (id) => (id ? db.prepare('SELECT username FROM users WHERE id = ?').get(id)?.username : null);
  const isActiveUser = (id) => !!db.prepare("SELECT 1 FROM users WHERE id = ? AND status = 'active'").get(id);
  const level = (v) => { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > 5) fail(400, 'bad_level'); return n; };
  const ourKey = nameKey(guildName);

  app.get('/api/pw', active, (req, res) => {
    const e = activeEvent();
    if (!e) return res.json({ event: null });
    const t = now();
    const occ = db.prepare(
      `SELECT o.*, u.username FROM pw_occupations o JOIN users u ON u.id = o.user_id
       WHERE o.event_id = ? AND (o.status = 'active' OR (o.status = 'lost' AND o.retaken = 0 AND o.lost_at > ?))
       ORDER BY o.ends_at`
    ).all(e.id, t - LOSS_SHOWN_MS);
    const holding = occ.filter((o) => o.status === 'active');
    const losses = occ.filter((o) => o.status === 'lost').map((o) => ({ ...o, retake_name: name(o.retake_by) })).sort((a, b) => b.lost_at - a.lost_at);
    const busy = new Set(holding.map((o) => o.user_id));
    const idle = db.prepare("SELECT id, username FROM users WHERE status = 'active' ORDER BY username").all().filter((u) => !busy.has(u.id));
    const scores = db.prepare('SELECT guild, score, ours FROM pw_scores WHERE event_id = ? ORDER BY score DESC, guild').all(e.id);
    // Who beats us most: one line per enemy guild, with the players' names.
    const rivals = [];
    for (const r of db.prepare("SELECT enemy_guild, enemy_name FROM pw_occupations WHERE event_id = ? AND status = 'lost' AND enemy_guild != ''").all(e.id)) {
      let g = rivals.find((x) => nameKey(x.guild) === nameKey(r.enemy_guild));
      if (!g) rivals.push(g = { guild: r.enemy_guild, wins: 0, players: [] });
      g.wins++;
      if (r.enemy_name && !g.players.some((p) => nameKey(p) === nameKey(r.enemy_name))) g.players.push(r.enemy_name);
    }
    rivals.sort((a, b) => b.wins - a.wins);
    res.json({
      event: {
        ...e, holding, losses, idle, scores, rivals,
        mine: holding.find((o) => o.user_id === req.user.id) || null,
        stats: db.prepare("SELECT COUNT(*) AS n, SUM(status = 'lost') AS lost FROM pw_occupations WHERE event_id = ? AND user_id = ?").get(e.id, req.user.id),
      },
    });
  });

  app.post('/api/pw', officer, (req, res) => {
    const tier = TIERS.includes(req.body?.tier) ? req.body.tier : 'diamond';
    const endsAt = Number(req.body?.ends_at) || null;
    tx(() => {
      db.prepare("UPDATE pw_events SET status = 'ended' WHERE status = 'active'").run();
      db.prepare('INSERT INTO pw_events (tier, ends_at, created_by, created_at) VALUES (?, ?, ?, ?)').run(tier, endsAt, req.user.id, now());
    });
    broadcast('pw');
    notify(activeUserIds(req.user.id), 'war', 'pw_start', {}, { url, tag: 'pw' });
    res.json({ ok: true });
  });

  app.patch('/api/pw/:id', officer, (req, res) => {
    const e = eventById(req.params.id);
    if (TIERS.includes(req.body?.tier)) db.prepare('UPDATE pw_events SET tier = ? WHERE id = ?').run(req.body.tier, e.id);
    if ('ends_at' in (req.body || {})) db.prepare('UPDATE pw_events SET ends_at = ?, warned_end = 0 WHERE id = ?').run(Number(req.body.ends_at) || null, e.id);
    broadcast('pw');
    res.json({ ok: true });
  });

  app.post('/api/pw/:id/end', officer, (req, res) => {
    const e = eventById(req.params.id);
    tx(() => {
      db.prepare("UPDATE pw_occupations SET status = 'done' WHERE event_id = ? AND status = 'active'").run(e.id);
      db.prepare("UPDATE pw_events SET status = 'ended' WHERE id = ?").run(e.id);
    });
    broadcast('pw');
    res.json({ ok: true });
  });

  // The in-game guild ranking, pasted by an officer: one guild per line, name then rare earths.
  app.put('/api/pw/:id/scores', officer, (req, res) => {
    const e = eventById(req.params.id);
    const rows = String(req.body?.text || '').split('\n').map(parseScoreLine).filter(Boolean).slice(0, 12);
    if (!rows.length) fail(400, 'empty_list');
    tx(() => {
      db.prepare('DELETE FROM pw_scores WHERE event_id = ?').run(e.id);
      const ins = db.prepare('INSERT OR REPLACE INTO pw_scores (event_id, guild, score, ours) VALUES (?, ?, ?, ?)');
      for (const r of rows) ins.run(e.id, r.guild, r.score, nameKey(r.guild) === ourKey ? 1 : 0);
    });
    broadcast('pw');
    res.json({ ok: true, count: rows.length });
  });

  // "I occupy a level N planet" (yourself, or an officer for someone). started_min_ago lets you declare late.
  app.post('/api/pw/:id/occupy', active, (req, res) => {
    const e = eventById(req.params.id);
    const uid = req.body?.user_id == null ? req.user.id : Number(req.body.user_id);
    if (uid !== req.user.id && !isOfficer(req.user)) fail(403, 'officers_only');
    if (!isActiveUser(uid)) fail(400, 'bad_target');
    const lvl = level(req.body?.level);
    const ago = Math.min(Math.max(Number(req.body?.started_min_ago) || 0, 0), 479) * 60e3;
    const start = now() - ago;
    tx(() => {
      // One planet at a time in the game: a new occupation closes the previous one.
      db.prepare("UPDATE pw_occupations SET status = 'done' WHERE event_id = ? AND user_id = ? AND status = 'active'").run(e.id, uid);
      db.prepare('INSERT INTO pw_occupations (event_id, user_id, level, started_at, ends_at, protect_until) VALUES (?, ?, ?, ?, ?, ?)')
        .run(e.id, uid, lvl, start, start + OCCUPY_MS, protectedLevel(e.tier, lvl) ? start + PROTECT_MS : null);
      // Going back on a planet we lost counts as a retake.
      db.prepare("UPDATE pw_occupations SET retaken = 1 WHERE event_id = ? AND status = 'lost' AND retaken = 0 AND retake_by = ?").run(e.id, uid);
    });
    broadcast('pw');
    res.json({ ok: true });
  });

  // Finished, or left the planet: closes the occupation without any alarm.
  app.post('/api/pw/occupations/:id/done', active, (req, res) => {
    const o = occById(req.params.id);
    if (o.user_id !== req.user.id && !isOfficer(req.user)) fail(403, 'officers_only');
    db.prepare("UPDATE pw_occupations SET status = 'done' WHERE id = ? AND status = 'active'").run(o.id);
    broadcast('pw');
    res.json({ ok: true });
  });

  // "I got beaten": marks the planet as lost and asks the guild who goes to take it back.
  app.post('/api/pw/:id/lost', active, (req, res) => {
    const e = eventById(req.params.id);
    const guild = str(req.body?.guild, 40);
    const enemy = str(req.body?.name, 40);
    const t = now();
    let o = db.prepare("SELECT * FROM pw_occupations WHERE event_id = ? AND user_id = ? AND status = 'active'").get(e.id, req.user.id);
    if (o) {
      db.prepare("UPDATE pw_occupations SET status = 'lost', lost_at = ?, enemy_guild = ?, enemy_name = ? WHERE id = ?").run(t, guild, enemy, o.id);
    } else {
      // Not declared before: record the loss anyway, the level is then needed.
      const lvl = level(req.body?.level);
      const id = db.prepare("INSERT INTO pw_occupations (event_id, user_id, level, started_at, ends_at, status, lost_at, enemy_guild, enemy_name) VALUES (?, ?, ?, ?, ?, 'lost', ?, ?, ?)")
        .run(e.id, req.user.id, lvl, t, t, t, guild, enemy).lastInsertRowid;
      o = { id, level: lvl };
    }
    const lvl = o.level;
    notify(activeUserIds(req.user.id), 'war', 'pw_lost', { name: req.user.username, level: lvl, enemy: [enemy, guild && `[${guild}]`].filter(Boolean).join(' ') },
      { urgent: true, url, tag: `pw-lost-${o.id}`, ttl: 1800 });
    broadcast('pw', { lost: req.user.username, level: lvl });
    res.json({ ok: true });
  });

  // "I go" on a lost planet, or an officer sends someone.
  app.post('/api/pw/occupations/:id/retake', active, (req, res) => {
    const o = occById(req.params.id);
    if (o.status !== 'lost') fail(400, 'not_lost');
    const uid = req.body?.user_id == null ? req.user.id : Number(req.body.user_id);
    if (uid !== req.user.id && !isOfficer(req.user)) fail(403, 'officers_only');
    if (!isActiveUser(uid)) fail(400, 'bad_target');
    db.prepare('UPDATE pw_occupations SET retake_by = ? WHERE id = ?').run(uid, o.id);
    const target = [o.enemy_name, o.enemy_guild && `[${o.enemy_guild}]`].filter(Boolean).join(' ');
    if (uid !== req.user.id) notify([uid], 'war', 'pw_retake', { name: req.user.username, level: o.level, enemy: target }, { urgent: true, url, tag: `pw-retake-${o.id}`, ttl: 1800 });
    else if (o.user_id !== uid) notify([o.user_id], 'war', 'pw_coming', { name: req.user.username, level: o.level }, { url, tag: `pw-retake-${o.id}` });
    broadcast('pw');
    res.json({ ok: true });
  });

  // Retaken, or not worth it: takes the loss off the board.
  app.post('/api/pw/occupations/:id/clear', active, (req, res) => {
    const o = occById(req.params.id);
    if (o.status !== 'lost') fail(400, 'not_lost');
    if (![o.user_id, o.retake_by].includes(req.user.id) && !isOfficer(req.user)) fail(403, 'officers_only');
    db.prepare('UPDATE pw_occupations SET retaken = 1 WHERE id = ?').run(o.id);
    broadcast('pw');
    res.json({ ok: true });
  });

  // Reminders: 15 minutes before an occupation ends, when it ends, and 1 hour before the event closes.
  function tick() {
    const t = now();
    let changed = false;
    for (const o of db.prepare(`SELECT o.* FROM pw_occupations o JOIN pw_events e ON e.id = o.event_id
      WHERE e.status = 'active' AND o.status = 'active' AND o.warned = 0 AND o.ends_at - ? <= ? AND o.ends_at > ?`).all(t, WARN_MS, t)) {
      db.prepare('UPDATE pw_occupations SET warned = 1 WHERE id = ?').run(o.id);
      notify([o.user_id], 'war', 'pw_end_soon', { level: o.level, left: Math.max(1, Math.round((o.ends_at - t) / 60e3)) }, { urgent: true, url, tag: `pw-occ-${o.id}`, ttl: 900 });
    }
    for (const o of db.prepare("SELECT * FROM pw_occupations WHERE status = 'active' AND ends_at <= ?").all(t)) {
      db.prepare("UPDATE pw_occupations SET status = 'done' WHERE id = ?").run(o.id);
      notify([o.user_id], 'war', 'pw_ended', { level: o.level }, { urgent: true, url, tag: `pw-occ-${o.id}`, ttl: 3600 });
      changed = true;
    }
    for (const e of db.prepare("SELECT * FROM pw_events WHERE status = 'active' AND warned_end = 0 AND ends_at IS NOT NULL AND ends_at - ? <= 3600e3 AND ends_at > ?").all(t, t)) {
      db.prepare('UPDATE pw_events SET warned_end = 1 WHERE id = ?').run(e.id);
      notify(activeUserIds(), 'war', 'pw_last_hour', {}, { urgent: true, url, tag: 'pw-end', ttl: 3600 });
    }
    for (const e of db.prepare("SELECT id FROM pw_events WHERE status = 'active' AND ends_at IS NOT NULL AND ends_at <= ?").all(t)) {
      db.prepare("UPDATE pw_occupations SET status = 'done' WHERE event_id = ? AND status = 'active'").run(e.id);
      db.prepare("UPDATE pw_events SET status = 'ended' WHERE id = ?").run(e.id);
      changed = true;
    }
    if (changed) broadcast('pw');
  }
  setInterval(tick, 15000).unref();
  return { tick };
}

