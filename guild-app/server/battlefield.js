// Hyper Battlefield (Champ de Bataille Surpuissant): a live board for the Saturday tournament.
// Officers list the objectives (enemy targets to take, our positions to hold), members take a post,
// and anyone can sound the alarm on a position under attack. The game has no API: everything is manual.
import { db, now, tx } from './db.js';
import { notify, activeUserIds, officerIds } from './push.js';

db.exec(`
CREATE TABLE IF NOT EXISTS battles (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  brief TEXT NOT NULL DEFAULT '',
  starts_at INTEGER,
  status TEXT NOT NULL DEFAULT 'active',    -- active | ended
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS objectives (
  id INTEGER PRIMARY KEY,
  battle_id INTEGER NOT NULL REFERENCES battles(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  side TEXT NOT NULL DEFAULT 'attack',      -- attack (target to take) | defend (ours, to hold)
  focus INTEGER NOT NULL DEFAULT 0,         -- the one target everybody hits now
  note TEXT NOT NULL DEFAULT '',
  alert_at INTEGER,                         -- last "under attack" alarm
  alert_by INTEGER REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS bf_rsvp (
  battle_id INTEGER NOT NULL REFERENCES battles(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  answer TEXT NOT NULL,                     -- yes | no
  at INTEGER NOT NULL,
  PRIMARY KEY (battle_id, user_id)
);
CREATE TABLE IF NOT EXISTS bf_posts (
  battle_id INTEGER NOT NULL REFERENCES battles(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  objective_id INTEGER NOT NULL REFERENCES objectives(id) ON DELETE CASCADE,
  PRIMARY KEY (battle_id, user_id)
);
`);
// Columns added after the first release.
const cols = db.prepare('PRAGMA table_info(battles)').all().map((c) => c.name);
if (!cols.includes('remind_min')) db.exec('ALTER TABLE battles ADD COLUMN remind_min INTEGER NOT NULL DEFAULT 30');
if (!cols.includes('reminded_at')) db.exec('ALTER TABLE battles ADD COLUMN reminded_at INTEGER');

export const ALERT_MS = 3 * 60e3;    // an alarm shows as live for 3 minutes
const ALERT_COOLDOWN = 45e3;
export const REMIND_CHOICES = [0, 10, 15, 30, 60, 120]; // minutes before the start; 0 = no reminder          // one push per position every 45 s, however many people tap

export function mountBattlefield(app, { active, officer, isOfficer, broadcast, str, fail }) {
  const activeBattle = () => db.prepare("SELECT * FROM battles WHERE status = 'active' ORDER BY id DESC LIMIT 1").get();
  const battleById = (id) => db.prepare("SELECT * FROM battles WHERE id = ? AND status = 'active'").get(Number(id)) || fail(404, 'not_found');
  const objById = (id) => {
    const o = db.prepare('SELECT * FROM objectives WHERE id = ?').get(Number(id)) || fail(404, 'not_found');
    battleById(o.battle_id);
    return o;
  };
  const postedOn = (objId) => db.prepare(
    "SELECT p.user_id FROM bf_posts p JOIN users u ON u.id = p.user_id WHERE p.objective_id = ? AND u.status = 'active'"
  ).all(objId).map((r) => r.user_id);
  const isActiveUser = (id) => !!db.prepare("SELECT 1 FROM users WHERE id = ? AND status = 'active'").get(id);
  const url = '/#events/field';
  const unanswered = (battleId) => db.prepare(
    "SELECT id FROM users WHERE status = 'active' AND id NOT IN (SELECT user_id FROM bf_rsvp WHERE battle_id = ?)"
  ).all(battleId).map((r) => r.id);

  app.get('/api/bf', active, (req, res) => {
    const b = activeBattle();
    if (!b) return res.json({ battle: null });
    const objectives = db.prepare('SELECT * FROM objectives WHERE battle_id = ? ORDER BY focus DESC, id').all(b.id);
    const posts = db.prepare(
      `SELECT p.user_id, p.objective_id, u.username, u.role FROM bf_posts p JOIN users u ON u.id = p.user_id
       WHERE p.battle_id = ? AND u.status = 'active' ORDER BY u.username`
    ).all(b.id);
    const t = now();
    for (const o of objectives) {
      o.members = posts.filter((p) => p.objective_id === o.id).map((p) => ({ id: p.user_id, username: p.username }));
      o.alert_live = !!(o.alert_at && t - o.alert_at < ALERT_MS);
      o.alert_by_name = o.alert_by ? db.prepare('SELECT username FROM users WHERE id = ?').get(o.alert_by)?.username : null;
    }
    const answers = db.prepare(
      `SELECT r.user_id AS id, r.answer, u.username FROM bf_rsvp r JOIN users u ON u.id = r.user_id
       WHERE r.battle_id = ? AND u.status = 'active' ORDER BY u.username`
    ).all(b.id);
    const answered = new Set(answers.map((a) => a.id));
    // Members still to place: not posted yet, and not out for this battle.
    const skip = new Set([...posts.map((p) => p.user_id), ...answers.filter((a) => a.answer === 'no').map((a) => a.id)]);
    const free = db.prepare("SELECT id, username FROM users WHERE status = 'active' ORDER BY username").all().filter((u) => !skip.has(u.id));
    const rsvp = {
      yes: answers.filter((a) => a.answer === 'yes').map(({ id, username }) => ({ id, username })),
      no: answers.filter((a) => a.answer === 'no').map(({ id, username }) => ({ id, username })),
      none: db.prepare("SELECT id, username FROM users WHERE status = 'active' ORDER BY username").all().filter((u) => !answered.has(u.id)),
      mine: answers.find((a) => a.id === req.user.id)?.answer ?? null,
    };
    res.json({ battle: { ...b, objectives, free, rsvp, my_post: posts.find((p) => p.user_id === req.user.id)?.objective_id ?? null } });
  });

  app.post('/api/bf', officer, (req, res) => {
    const title = str(req.body?.title, 60) || fail(400, 'name_too_short');
    const startsAt = Number(req.body?.starts_at) || null;
    const remind = REMIND_CHOICES.includes(Number(req.body?.remind_min)) ? Number(req.body.remind_min) : 30;
    // The in-game map is reset for every match: each battle starts from an empty board.
    tx(() => {
      db.prepare("UPDATE battles SET status = 'ended' WHERE status = 'active'").run();
      db.prepare('INSERT INTO battles (title, starts_at, remind_min, created_by, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(title, startsAt, remind, req.user.id, now());
    });
    broadcast('bf');
    notify(activeUserIds(req.user.id), 'war', 'bf_start', { title, when: startsAt }, { url, tag: 'bf' });
    battlefieldTick(); // opened at the last minute: remind straight away
    res.json({ ok: true });
  });

  // "Are you in?" One answer per member and battle, changeable until the end.
  app.post('/api/bf/:id/rsvp', active, (req, res) => {
    const b = battleById(req.params.id);
    const answer = req.body?.answer;
    if (answer === null) db.prepare('DELETE FROM bf_rsvp WHERE battle_id = ? AND user_id = ?').run(b.id, req.user.id);
    else if (answer === 'yes' || answer === 'no') {
      db.prepare('INSERT INTO bf_rsvp (battle_id, user_id, answer, at) VALUES (?, ?, ?, ?) ON CONFLICT(battle_id, user_id) DO UPDATE SET answer = excluded.answer, at = excluded.at')
        .run(b.id, req.user.id, answer, now());
      if (answer === 'no') db.prepare('DELETE FROM bf_posts WHERE battle_id = ? AND user_id = ?').run(b.id, req.user.id);
    } else fail(400, 'bad_request');
    broadcast('bf');
    res.json({ ok: true });
  });

  // Officers nudge the members who have not answered yet.
  app.post('/api/bf/:id/nudge', officer, (req, res) => {
    const b = battleById(req.params.id);
    const ids = unanswered(b.id).filter((id) => id !== req.user.id);
    notify(ids, 'war', 'bf_nudge', { title: b.title, name: req.user.username, when: b.starts_at }, { urgent: true, url, tag: 'bf-rsvp' });
    res.json({ ok: true, count: ids.length });
  });

  app.patch('/api/bf/:id', officer, (req, res) => {
    const b = battleById(req.params.id);
    if (typeof req.body?.title === 'string' && str(req.body.title, 60)) db.prepare('UPDATE battles SET title = ? WHERE id = ?').run(str(req.body.title, 60), b.id);
    if ('starts_at' in (req.body || {})) db.prepare('UPDATE battles SET starts_at = ?, reminded_at = NULL WHERE id = ?').run(Number(req.body.starts_at) || null, b.id);
    if (REMIND_CHOICES.includes(Number(req.body?.remind_min))) db.prepare('UPDATE battles SET remind_min = ?, reminded_at = NULL WHERE id = ?').run(Number(req.body.remind_min), b.id);
    if (typeof req.body?.brief === 'string') {
      const brief = req.body.brief.trim().slice(0, 4000);
      db.prepare('UPDATE battles SET brief = ? WHERE id = ?').run(brief, b.id);
      if (brief && brief !== b.brief) notify(activeUserIds(req.user.id), 'war', 'bf_brief', { name: req.user.username }, { url, tag: 'bf-brief' });
    }
    battlefieldTick();
    broadcast('bf');
    res.json({ ok: true });
  });

  app.post('/api/bf/:id/objectives', officer, (req, res) => {
    const b = battleById(req.params.id);
    const side = req.body?.side === 'defend' ? 'defend' : 'attack';
    const lines = String(req.body?.text || '').split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 40);
    if (!lines.length) fail(400, 'empty_list');
    const ins = db.prepare('INSERT INTO objectives (battle_id, name, side) VALUES (?, ?, ?)');
    tx(() => { for (const l of lines) ins.run(b.id, l.slice(0, 40), side); });
    broadcast('bf');
    res.json({ ok: true });
  });

  app.patch('/api/objectives/:id', officer, (req, res) => {
    const o = objById(req.params.id);
    const body = req.body || {};
    const set = {};
    if (typeof body.name === 'string' && str(body.name, 40)) set.name = str(body.name, 40);
    if (typeof body.note === 'string') set.note = str(body.note, 120);
    if (body.side === 'attack' || body.side === 'defend') set.side = body.side;
    if (typeof body.focus === 'boolean') set.focus = body.focus ? 1 : 0;
    if (body.clear_alert) { set.alert_at = null; set.alert_by = null; }
    const keys = Object.keys(set);
    if (!keys.length) fail(400, 'nothing_to_change');
    tx(() => {
      if (set.focus) db.prepare('UPDATE objectives SET focus = 0 WHERE battle_id = ?').run(o.battle_id);
      if (set.side && set.side !== o.side) { set.focus = 0; set.alert_at = null; set.alert_by = null; }
      const k = Object.keys(set);
      db.prepare(`UPDATE objectives SET ${k.map((x) => `${x} = ?`).join(', ')} WHERE id = ?`).run(...k.map((x) => set[x]), o.id);
    });
    const name = set.name || o.name;
    if (set.focus && !o.focus) {
      notify(activeUserIds(req.user.id), 'war', 'bf_focus', { target: name, name: req.user.username }, { urgent: true, url, tag: 'bf-focus', ttl: 600 });
    }
    if (set.side && set.side !== o.side) {
      // Taken -> now ours to hold; lost -> now a target again. Tell the people posted there.
      notify(postedOn(o.id).filter((id) => id !== req.user.id), 'war', set.side === 'defend' ? 'bf_taken' : 'bf_lost', { target: name }, { urgent: true, url, tag: `bf-obj-${o.id}`, ttl: 600 });
    }
    broadcast('bf');
    res.json({ ok: true });
  });

  app.delete('/api/objectives/:id', officer, (req, res) => {
    const o = objById(req.params.id);
    db.prepare('DELETE FROM objectives WHERE id = ?').run(o.id);
    broadcast('bf');
    res.json({ ok: true });
  });

  // Take a post (yourself), or place someone (officers). One post per member: taking a new one moves you.
  app.post('/api/objectives/:id/post', active, (req, res) => {
    const o = objById(req.params.id);
    const uid = req.body?.user_id == null ? req.user.id : Number(req.body.user_id);
    if (uid !== req.user.id && !isOfficer(req.user)) fail(403, 'officers_only');
    if (!isActiveUser(uid)) fail(400, 'bad_target');
    db.prepare('INSERT INTO bf_posts (battle_id, user_id, objective_id) VALUES (?, ?, ?) ON CONFLICT(battle_id, user_id) DO UPDATE SET objective_id = excluded.objective_id')
      .run(o.battle_id, uid, o.id);
    if (uid !== req.user.id) {
      notify([uid], 'war', 'bf_post', { target: o.name, side: o.side, name: req.user.username }, { urgent: true, url, tag: 'bf-post', ttl: 1800 });
    }
    broadcast('bf');
    res.json({ ok: true });
  });

  app.post('/api/bf/:id/unpost', active, (req, res) => {
    const b = battleById(req.params.id);
    const uid = req.body?.user_id == null ? req.user.id : Number(req.body.user_id);
    if (uid !== req.user.id && !isOfficer(req.user)) fail(403, 'officers_only');
    db.prepare('DELETE FROM bf_posts WHERE battle_id = ? AND user_id = ?').run(b.id, uid);
    broadcast('bf');
    res.json({ ok: true });
  });

  // "We're under attack": pushes the defenders posted there, plus officers and free members.
  app.post('/api/objectives/:id/alert', active, (req, res) => {
    const o = objById(req.params.id);
    if (o.side !== 'defend') fail(400, 'not_defended');
    const t = now();
    const fresh = !o.alert_at || t - o.alert_at >= ALERT_COOLDOWN;
    db.prepare('UPDATE objectives SET alert_at = ?, alert_by = ? WHERE id = ?').run(t, req.user.id, o.id);
    if (fresh) {
      const placed = new Set([
        ...db.prepare('SELECT user_id FROM bf_posts WHERE battle_id = ?').all(o.battle_id).map((r) => r.user_id),
        ...db.prepare("SELECT user_id FROM bf_rsvp WHERE battle_id = ? AND answer = 'no'").all(o.battle_id).map((r) => r.user_id),
      ]);
      const to = new Set([...postedOn(o.id), ...officerIds(), ...activeUserIds().filter((id) => !placed.has(id))]);
      to.delete(req.user.id);
      const note = str(req.body?.note, 80);
      notify([...to], 'war', 'bf_alert', { target: o.name, name: req.user.username, note }, { urgent: true, url, tag: `bf-alert-${o.id}`, ttl: 300 });
    }
    broadcast('bf', { alert: o.name });
    res.json({ ok: true, notified: fresh });
  });

  app.post('/api/bf/:id/end', officer, (req, res) => {
    db.prepare("UPDATE battles SET status = 'ended' WHERE id = ?").run(battleById(req.params.id).id);
    broadcast('bf');
    res.json({ ok: true });
  });
}

// Reminder before the start: every member who has not said "no" (those who said yes, and those who have not answered).
export function battlefieldTick() {
  const t = now();
  const due = db.prepare(
    `SELECT * FROM battles WHERE status = 'active' AND starts_at IS NOT NULL AND remind_min > 0 AND reminded_at IS NULL
     AND starts_at - remind_min * 60000 <= ? AND starts_at > ?`
  ).all(t, t - 10 * 60e3);
  for (const b of due) {
    db.prepare('UPDATE battles SET reminded_at = ? WHERE id = ?').run(t, b.id);
    const no = new Set(db.prepare("SELECT user_id FROM bf_rsvp WHERE battle_id = ? AND answer = 'no'").all(b.id).map((r) => r.user_id));
    const yes = db.prepare("SELECT COUNT(*) AS n FROM bf_rsvp r JOIN users u ON u.id = r.user_id WHERE r.battle_id = ? AND r.answer = 'yes' AND u.status = 'active'").get(b.id).n;
    const mins = Math.max(1, Math.round((b.starts_at - t) / 60e3));
    notify(activeUserIds().filter((id) => !no.has(id)), 'war', 'bf_soon', { title: b.title, mins, yes }, { urgent: true, url: '/#events/field', tag: 'bf-soon', ttl: 1800 });
  }
}
setInterval(battlefieldTick, 15000).unref();
