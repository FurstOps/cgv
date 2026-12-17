// Formations: each member keeps up to 3 setups (the game's Formation 1/2/3) so officers can plan
// who goes where. Pilot, drone and sentinel names come from public/catalog.js but stay free text,
// because the catalog may miss what the game adds next.
import { db, now, getSetting, setSetting } from './db.js';

db.exec(`
CREATE TABLE IF NOT EXISTS setups (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  slot INTEGER NOT NULL,                    -- 1..3, like Formation 1/2/3 in the game
  name TEXT NOT NULL DEFAULT '',
  power INTEGER NOT NULL DEFAULT 0,
  equipment TEXT NOT NULL DEFAULT '',
  fighter TEXT NOT NULL DEFAULT '',
  skin TEXT NOT NULL DEFAULT '',          -- fighter skin (Mimétisme)
  pilot TEXT NOT NULL DEFAULT '',
  drone TEXT NOT NULL DEFAULT '',
  sentinel TEXT NOT NULL DEFAULT '',
  mecha TEXT NOT NULL DEFAULT '',         -- mecha soul (hexagon slot under Base)
  note TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, slot)
);
`);

export const SLOTS = 3;
const FIELDS = ['name', 'power', 'equipment', 'fighter', 'skin', 'pilot', 'drone', 'sentinel', 'mecha', 'note'];

// Fred's (XFRESS) three formations from his screenshots of 17/12/2026, given to his account once it exists.
const EQUIP = 'Set Conquérant 5/5 (345 / 345 / 345 / 315), gems 12/12';
const SEED = {
  xfress: [
    { slot: 1, name: 'Pour PvP', power: 53954932, equipment: `${EQUIP}, no Ultimate`, fighter: 'Conquérant', skin: 'Corgi', pilot: 'Héphaïstos', drone: 'Lyre', sentinel: 'Bombardier', mecha: 'Esprit Aqueux', note: 'Drone Lv 131, sentinel Lv 118, mecha soul Lv 11' },
    { slot: 2, name: 'PvP critique', power: 54348478, equipment: `${EQUIP}, no Ultimate`, fighter: 'Conquérant', skin: 'Corgi', pilot: 'Héphaïstos', drone: 'Lyre', sentinel: 'Bombardier', mecha: 'Esprit Aqueux', note: 'Selected in game. Drone Lv 131, sentinel Lv 118, mecha soul Lv 11' },
    { slot: 3, name: 'boss', power: 51443245, equipment: `${EQUIP}, Ultimate Lv 360`, fighter: 'Conquérant', skin: 'Corgi', pilot: 'Héphaïstos', drone: 'Lyre', sentinel: 'Plume Rapide', mecha: '', note: 'Drone Lv 131, sentinel Lv 96. Mecha soul Lv 11 (not in the catalog screenshots yet)' },
  ],
};

export function mountSetups(app, { active, broadcast, str, fail, nameKey, parsePower }) {
  const upsert = db.prepare(
    `INSERT INTO setups (user_id, slot, name, power, equipment, fighter, skin, pilot, drone, sentinel, mecha, note, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, slot) DO UPDATE SET name = excluded.name, power = excluded.power, equipment = excluded.equipment, fighter = excluded.fighter, skin = excluded.skin,
       pilot = excluded.pilot, drone = excluded.drone, sentinel = excluded.sentinel, mecha = excluded.mecha, note = excluded.note, updated_at = excluded.updated_at`
  );

  // Seeds go to the matching account the first time the list is read after that account is approved.
  function applySeeds() {
    for (const u of db.prepare("SELECT id, username FROM users WHERE status = 'active'").all()) {
      const key = nameKey(u.username);
      if (!SEED[key] || getSetting(`setups_seeded:${key}`)) continue;
      const has = db.prepare('SELECT 1 FROM setups WHERE user_id = ?').get(u.id);
      if (!has) for (const s of SEED[key]) upsert.run(u.id, s.slot, s.name, s.power, s.equipment, s.fighter, s.skin, s.pilot, s.drone, s.sentinel, s.mecha, s.note, now());
      setSetting(`setups_seeded:${key}`, '1');
    }
  }

  app.get('/api/setups', active, (req, res) => {
    applySeeds();
    const rows = db.prepare(
      `SELECT s.*, u.username, u.role FROM setups s JOIN users u ON u.id = s.user_id
       WHERE u.status = 'active' ORDER BY s.slot`
    ).all();
    const byUser = new Map();
    for (const r of rows) {
      if (!byUser.has(r.user_id)) byUser.set(r.user_id, { id: r.user_id, username: r.username, role: r.role, setups: [] });
      const { user_id, username, role, ...setup } = r;
      byUser.get(r.user_id).setups.push(setup);
    }
    const best = (m) => Math.max(0, ...m.setups.map((s) => s.power));
    const members = [...byUser.values()].sort((a, b) => best(b) - best(a));
    res.json({ members, slots: SLOTS });
  });

  const slotOf = (v) => { const n = Number(v); return Number.isInteger(n) && n >= 1 && n <= SLOTS ? n : fail(400, 'bad_slot'); };

  app.put('/api/setups/:slot', active, (req, res) => {
    const slot = slotOf(req.params.slot);
    const b = req.body || {};
    const power = typeof b.power === 'number' ? Math.round(b.power) : parsePower(b.power ?? '');
    if (!Number.isFinite(power) || power < 0 || power > 1e12) fail(400, 'bad_number');
    const f = {
      name: str(b.name, 40), power, equipment: str(b.equipment, 200), fighter: str(b.fighter, 40), skin: str(b.skin, 40),
      pilot: str(b.pilot, 40), drone: str(b.drone, 40), sentinel: str(b.sentinel, 40), mecha: str(b.mecha, 40), note: str(b.note, 200),
    };
    if (!FIELDS.some((k) => f[k])) fail(400, 'empty_setup');
    upsert.run(req.user.id, slot, f.name, f.power, f.equipment, f.fighter, f.skin, f.pilot, f.drone, f.sentinel, f.mecha, f.note, now());
    broadcast('setups');
    res.json({ ok: true });
  });

  app.delete('/api/setups/:slot', active, (req, res) => {
    db.prepare('DELETE FROM setups WHERE user_id = ? AND slot = ?').run(req.user.id, slotOf(req.params.slot));
    broadcast('setups');
    res.json({ ok: true });
  });
}
