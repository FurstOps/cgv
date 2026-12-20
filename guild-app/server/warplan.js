// War plan: the two formations face to face, like the game's war screen (rows of 5, max 20 fighters a side).
// An officer draws a line with a finger from one of our fighters to an enemy: that is one planned attack.
// Each fighter has 8 attacks a day in the game, so the app refuses a 9th line for the same war day.
// Our side is the in-game roster (Guild tab); a fighter linked to an app account gets a notification.
import { db, now, tx } from './db.js';
import { notify } from './push.js';

export const ATTACKS_PER_DAY = 8;
export const MAX_FIGHTERS = 20;

db.exec(`
CREATE TABLE IF NOT EXISTS war_attacks (
  id INTEGER PRIMARY KEY,
  war_id INTEGER NOT NULL REFERENCES wars(id) ON DELETE CASCADE,
  roster_id INTEGER NOT NULL REFERENCES roster(id) ON DELETE CASCADE,
  enemy_id INTEGER NOT NULL REFERENCES enemies(id) ON DELETE CASCADE,
  day TEXT NOT NULL,                        -- war day, YYYY-MM-DD in UTC, starting at the 04:00 UTC reset
  status TEXT NOT NULL DEFAULT 'planned',   -- planned | done
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS war_attacks_day ON war_attacks (war_id, day);
`);
// Grid positions (0-based, rows of 5) so officers can make the app match the game screen.
const hasCol = (t, c) => db.prepare(`PRAGMA table_info(${t})`).all().some((x) => x.name === c);
if (!hasCol('enemies', 'pos')) db.exec('ALTER TABLE enemies ADD COLUMN pos INTEGER');
if (!hasCol('roster', 'pos')) db.exec('ALTER TABLE roster ADD COLUMN pos INTEGER');

const short = (n) => (n >= 1e9 ? (n / 1e9).toFixed(2) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'K' : String(n || '?'));
// Enemy names are optional (often in Chinese or Vietnamese): fall back on the slot number and power.
export const enemyLabel = (e) => e.name || `#${(e.pos ?? 0) + 1} ${short(e.power)}`;
export const nextEnemyPos = (warId) => (db.prepare('SELECT MAX(pos) AS m FROM enemies WHERE war_id = ?').get(warId).m ?? -1) + 1;
// Our side, pre-placed: officers' order first, then by power.
export const fighters = () => db.prepare('SELECT id, name, game_role, power, pos FROM roster ORDER BY pos IS NULL, pos, power DESC, id LIMIT ?').all(MAX_FIGHTERS);

// The game gives back the 8 attacks at 04:00 UTC (game time; 5:00 in Paris in winter). Each phone shows it in its own time.
const RESET_HOUR = process.env.WAR_RESET_UTC_HOUR ? Math.min(23, Math.max(0, Number(process.env.WAR_RESET_UTC_HOUR) || 0)) : 4;
export const warDay = (ms = now()) => new Date(ms - RESET_HOUR * 3600e3).toISOString().slice(0, 10);
export const nextReset = (ms = now()) => Date.parse(warDay(ms) + 'T00:00:00Z') + (24 + RESET_HOUR) * 3600e3;

export function addSlots(warId, n) {
  const ins = db.prepare("INSERT INTO enemies (war_id, name, power, pos) VALUES (?, '', 0, ?)");
  let pos = nextEnemyPos(warId);
  tx(() => { for (let i = 0; i < n; i++) ins.run(warId, pos++); });
}

export function mountWarPlan(app, { active, officer, isOfficer, broadcast, fail, nameKey }) {
  const war = (id) => db.prepare("SELECT * FROM wars WHERE id = ? AND status = 'active'").get(Number(id)) || fail(404, 'not_found');
  const accountFor = (rosterName) => {
    const key = nameKey(rosterName);
    return db.prepare("SELECT id, username FROM users WHERE status = 'active'").all().find((u) => nameKey(u.username) === key) || null;
  };

  // Our formation and today's lines, added to GET /api/war by the caller.
  function plan(warId) {
    const day = warDay();
    const ours = fighters().map((r) => ({ ...r, user_id: accountFor(r.name)?.id ?? null }));
    const attacks = db.prepare(
      `SELECT a.id, a.roster_id, a.enemy_id, a.status, a.created_at, u.username AS created_by FROM war_attacks a
       JOIN users u ON u.id = a.created_by WHERE a.war_id = ? AND a.day = ? ORDER BY a.id`
    ).all(warId, day);
    return { day, next_reset: nextReset(), per_day: ATTACKS_PER_DAY, max_fighters: MAX_FIGHTERS, fighters: ours, attacks };
  }

  function tellFighter(w, rosterRow, me) {
    const acc = accountFor(rosterRow.name);
    if (!acc || acc.id === me.id) return;
    const targets = db.prepare(
      `SELECT e.name, e.pos, e.power FROM war_attacks a JOIN enemies e ON e.id = a.enemy_id
       WHERE a.war_id = ? AND a.day = ? AND a.roster_id = ? AND a.status = 'planned' ORDER BY a.id`
    ).all(w.id, warDay(), rosterRow.id).map(enemyLabel);
    if (!targets.length) return;
    notify([acc.id], 'war', 'plan', { name: me.username, targets: targets.join(', '), n: targets.length, max: ATTACKS_PER_DAY },
      { urgent: true, url: '/#events/war', tag: 'war-plan' });
  }

  app.post('/api/war/:id/attacks', officer, (req, res) => {
    const w = war(req.params.id);
    const r = db.prepare('SELECT * FROM roster WHERE id = ?').get(Number(req.body?.roster_id)) || fail(400, 'bad_target');
    const e = db.prepare('SELECT * FROM enemies WHERE id = ? AND war_id = ?').get(Number(req.body?.enemy_id), w.id) || fail(400, 'bad_target');
    const day = warDay();
    const used = db.prepare('SELECT COUNT(*) AS n FROM war_attacks WHERE war_id = ? AND day = ? AND roster_id = ?').get(w.id, day, r.id).n;
    if (used >= ATTACKS_PER_DAY) fail(409, 'attacks_used');
    const { lastInsertRowid } = db.prepare('INSERT INTO war_attacks (war_id, roster_id, enemy_id, day, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(w.id, r.id, e.id, day, req.user.id, now());
    tellFighter(w, r, req.user);
    broadcast('war');
    res.json({ ok: true, id: Number(lastInsertRowid), left: ATTACKS_PER_DAY - used - 1 });
  });

  const attack = (id) => db.prepare('SELECT * FROM war_attacks WHERE id = ?').get(Number(id)) || fail(404, 'not_found');
  const ownsAttack = (a, user) => {
    const r = db.prepare('SELECT name FROM roster WHERE id = ?').get(a.roster_id);
    return r && nameKey(r.name) === nameKey(user.username);
  };

  // The fighter (or an officer) ticks the attack off once it is done in the game.
  app.patch('/api/attacks/:id', active, (req, res) => {
    const a = attack(req.params.id);
    war(a.war_id);
    if (!isOfficer(req.user) && !ownsAttack(a, req.user)) fail(403, 'officers_only');
    const status = ['planned', 'done'].includes(req.body?.status) ? req.body.status : fail(400, 'nothing_to_change');
    db.prepare('UPDATE war_attacks SET status = ? WHERE id = ?').run(status, a.id);
    broadcast('war');
    res.json({ ok: true });
  });

  app.delete('/api/attacks/:id', officer, (req, res) => {
    const a = attack(req.params.id);
    db.prepare('DELETE FROM war_attacks WHERE id = ?').run(a.id);
    broadcast('war');
    res.json({ ok: true });
  });

  // The enemy grid: add empty slots (power typed in afterwards) up to the size of the matched guild.
  app.post('/api/war/:id/slots', officer, (req, res) => {
    const w = war(req.params.id);
    const want = Math.min(MAX_FIGHTERS, Math.max(0, Number(req.body?.count) || 0));
    const have = db.prepare('SELECT COUNT(*) AS n FROM enemies WHERE war_id = ?').get(w.id).n;
    if (have >= want) fail(400, 'too_many_enemies');
    addSlots(w.id, want - have);
    broadcast('war');
    res.json({ ok: true });
  });

  // New order of one grid after an officer dragged a fighter onto another slot: ids in grid order.
  app.post('/api/war/:id/order', officer, (req, res) => {
    const w = war(req.params.id);
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(Number) : fail(400, 'bad_request');
    const side = req.body?.side === 'ours' ? 'ours' : 'theirs';
    const known = side === 'ours' ? fighters().map((f) => f.id) : db.prepare('SELECT id FROM enemies WHERE war_id = ?').all(w.id).map((e) => e.id);
    if (ids.length !== known.length || new Set(ids).size !== ids.length || !ids.every((id) => known.includes(id))) fail(400, 'bad_request');
    const upd = db.prepare(side === 'ours' ? 'UPDATE roster SET pos = ? WHERE id = ?' : 'UPDATE enemies SET pos = ? WHERE id = ?');
    tx(() => ids.forEach((id, i) => upd.run(i, id)));
    broadcast('war');
    res.json({ ok: true });
  });

  // Wipe today's lines (a new plan after the enemy formation changed, for instance).
  app.post('/api/war/:id/attacks/clear', officer, (req, res) => {
    const w = war(req.params.id);
    db.prepare("DELETE FROM war_attacks WHERE war_id = ? AND day = ? AND status = 'planned'").run(w.id, warDay());
    broadcast('war');
    res.json({ ok: true });
  });

  return { plan };
}
