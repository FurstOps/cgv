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
CREATE TABLE IF NOT EXISTS bf_posts (
  battle_id INTEGER NOT NULL REFERENCES battles(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  objective_id INTEGER NOT NULL REFERENCES objectives(id) ON DELETE CASCADE,
  PRIMARY KEY (battle_id, user_id)
);
`);

export const ALERT_MS = 3 * 60e3;    // an alarm shows as live for 3 minutes
const ALERT_COOLDOWN = 45e3;          // one push per position every 45 s, however many people tap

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
  const url = '/#battle';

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
    const placed = new Set(posts.map((p) => p.user_id));
    const free = db.prepare("SELECT id, username FROM users WHERE status = 'active' ORDER BY username").all().filter((u) => !placed.has(u.id));
    res.json({ battle: { ...b, objectives, free, my_post: posts.find((p) => p.user_id === req.user.id)?.objective_id ?? null } });
  });

  app.post('/api/bf', officer, (req, res) => {
    const title = str(req.body?.title, 60) || fail(400, 'name_too_short');
    const startsAt = Number(req.body?.starts_at) || null;
    let copy = [];
    tx(() => {
      const prev = activeBattle();
      // Positions usually repeat from one Saturday to the next: keep the list, drop the posts.
      if (prev && req.body?.keep_objectives) copy = db.prepare('SELECT name, side, note FROM objectives WHERE battle_id = ? ORDER BY id').all(prev.id);
      db.prepare("UPDATE battles SET status = 'ended' WHERE status = 'active'").run();
      const id = db.prepare('INSERT INTO battles (title, starts_at, brief, created_by, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(title, startsAt, prev && req.body?.keep_objectives ? prev.brief : '', req.user.id, now()).lastInsertRowid;
      const ins = db.prepare('INSERT INTO objectives (battle_id, name, side, note) VALUES (?, ?, ?, ?)');
      for (const o of copy) ins.run(id, o.name, o.side, o.note);
    });
    broadcast('bf');
    notify(activeUserIds(req.user.id), 'war', 'bf_start', { title }, { url, tag: 'bf' });
    res.json({ ok: true });
  });

  app.patch('/api/bf/:id', officer, (req, res) => {
    const b = battleById(req.params.id);
    if (typeof req.body?.title === 'string' && str(req.body.title, 60)) db.prepare('UPDATE battles SET title = ? WHERE id = ?').run(str(req.body.title, 60), b.id);
    if ('starts_at' in (req.body || {})) db.prepare('UPDATE battles SET starts_at = ? WHERE id = ?').run(Number(req.body.starts_at) || null, b.id);
    if (typeof req.body?.brief === 'string') {
      const brief = req.body.brief.trim().slice(0, 4000);
      db.prepare('UPDATE battles SET brief = ? WHERE id = ?').run(brief, b.id);
      if (brief && brief !== b.brief) notify(activeUserIds(req.user.id), 'war', 'bf_brief', { name: req.user.username }, { url, tag: 'bf-brief' });
    }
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
      const placed = new Set(db.prepare('SELECT user_id FROM bf_posts WHERE battle_id = ?').all(o.battle_id).map((r) => r.user_id));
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
