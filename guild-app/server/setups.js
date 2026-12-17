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
// The whole formation as the game shows it (see cleanData). The text columns above are kept in sync from it,
// for older clients and for counting who uses what.
if (!db.prepare('PRAGMA table_info(setups)').all().some((c) => c.name === 'data')) db.exec("ALTER TABLE setups ADD COLUMN data TEXT NOT NULL DEFAULT '{}'");

export const SLOTS = 3;

// Fred's (XFRESS) three formations from his screenshots of 17/12/2026, given to his account once it exists.
const EQUIP = 'Set Conquérant 5/5 (345 / 345 / 345 / 315), gems 12/12';
const SEED = {
  xfress: [
    { slot: 1, name: 'Pour PvP', power: 53954932, equipment: `${EQUIP}, no Ultimate`, fighter: 'Conquérant', skin: 'Corgi', pilot: 'Héphaïstos', drone: 'Lyre', sentinel: 'Bombardier', mecha: 'Esprit Aqueux', note: 'Drone Lv 131, sentinel Lv 118, mecha soul Lv 11' },
    { slot: 2, name: 'PvP critique', power: 54348478, equipment: `${EQUIP}, no Ultimate`, fighter: 'Conquérant', skin: 'Corgi', pilot: 'Héphaïstos', drone: 'Lyre', sentinel: 'Bombardier', mecha: 'Esprit Aqueux', note: 'Selected in game. Drone Lv 131, sentinel Lv 118, mecha soul Lv 11' },
    { slot: 3, name: 'boss', power: 51443245, equipment: `${EQUIP}, Ultimate Lv 360`, fighter: 'Conquérant', skin: 'Corgi', pilot: 'Héphaïstos', drone: 'Lyre', sentinel: 'Plume Rapide', mecha: '', note: 'Drone Lv 131, sentinel Lv 96. Mecha soul Lv 11 (not in the catalog screenshots yet)' },
  ],
};

// Formation panel data, like the game's Formation screen: fighter block (4 gear levels, Ultimate, gems,
// 3 drones, engine) and Base block (pilot, module, sentinel, 3 mecha souls), plus the attributes listed under it.
export const GEAR = ['main', 'aux', 'missile', 'armor'];
export const STATS = ['hp', 'main_atk', 'aux_atk', 'missile_atk', 'phys_def', 'energy_def', 'phys_pen', 'energy_pen'];
const ENGINE_SEED = { name: 'Moteur de réfraction prismatique', rank: 14, level: 75 };
const XF = {
  fighter: 'Conquérant', skin: 'Corgi', set: 'Conquérant', set_count: 5, gear: { main: 345, aux: 345, missile: 345, armor: 315 }, gems: 12,
  drones: [{ name: 'Sagittaire', level: 130 }, { name: 'Fourneau', level: 129 }, { name: 'Lyre', level: 131 }], engine: ENGINE_SEED, pilot: 'Héphaïstos',
};
const XF_DEF = { phys_def: 2585, energy_def: 2520, phys_pen: 2810, energy_pen: 2727 };
// Fred's formations as on his screenshots of 17/12/2026. Formation 3 shows only its first mecha soul
// (Empereur Dragon); the names of the other two are not on the screenshots.
const SEED_DATA = {
  xfress: {
    1: { ...XF, ultimate: 0, sentinel: { name: 'Bombardier', level: 118 }, mecha: [{ name: 'Esprit Aqueux', level: 11 }, { name: 'Dragon Frénétique', level: 15 }, { name: 'Coccinelle', level: 35 }],
      stats: { hp: 1032672, main_atk: 277012, aux_atk: 331898, missile_atk: 323893, ...XF_DEF } },
    2: { ...XF, ultimate: 0, sentinel: { name: 'Bombardier', level: 118 }, mecha: [{ name: 'Esprit Aqueux', level: 11 }, { name: 'Dragon Frénétique', level: 15 }, { name: 'Coccinelle', level: 35 }],
      stats: { hp: 1038400, main_atk: 278585, aux_atk: 332271, missile_atk: 322553, ...XF_DEF } },
    3: { ...XF, ultimate: 360, sentinel: { name: 'Plume Rapide', level: 96 }, mecha: [{ name: 'Empereur Dragon', level: 11 }, { name: '', level: 0 }, { name: '', level: 0 }],
      stats: { hp: 1026694, main_atk: 276894, aux_atk: 330580, missile_atk: 320862, ...XF_DEF } },
  },
};

export function mountSetups(app, { active, broadcast, str, fail, nameKey, parsePower }) {
  const num = (v, max) => { const n = Number(v); return Number.isFinite(n) && n >= 0 && n <= max ? Math.round(n) : 0; };
  const pair = (x) => ({ name: str(x?.name, 40), level: num(x?.level, 999) });
  const three = (a) => Array.from({ length: 3 }, (_, i) => pair(Array.isArray(a) ? a[i] : null));
  function cleanData(d = {}) {
    return {
      fighter: str(d.fighter, 40), skin: str(d.skin, 40), set: str(d.set, 40), set_count: num(d.set_count, 5),
      gear: Object.fromEntries(GEAR.map((k) => [k, num(d.gear?.[k], 999)])), ultimate: num(d.ultimate, 999), gems: num(d.gems, 12),
      drones: three(d.drones), engine: { name: str(d.engine?.name, 60), rank: num(d.engine?.rank, 99), level: num(d.engine?.level, 999) },
      pilot: str(d.pilot, 40), module: str(d.module, 40), sentinel: pair(d.sentinel), mecha: three(d.mecha),
      stats: Object.fromEntries(STATS.map((k) => [k, num(d.stats?.[k], 1e10)])),
    };
  }
  // Rows saved before the panel existed only have the text columns.
  const fromLegacy = (r) => ({ fighter: r.fighter, skin: r.skin, pilot: r.pilot, drones: [{ name: r.drone }], sentinel: { name: r.sentinel }, mecha: [{ name: r.mecha }] });
  const dataOf = (r) => { let d = {}; try { d = JSON.parse(r.data || '{}'); } catch { /* bad JSON: rebuild */ } return cleanData(Object.keys(d).length ? d : fromLegacy(r)); };
  const firstName = (a) => a.find((x) => x.name)?.name || '';
  const hasContent = (d) => !!(d.fighter || d.skin || d.set || d.pilot || d.module || d.sentinel.name || d.engine.name || d.ultimate || d.gems
    || d.drones.some((x) => x.name) || d.mecha.some((x) => x.name) || Object.values(d.gear).some(Boolean) || Object.values(d.stats).some(Boolean));
  const equipmentText = (d) => [d.set && `Set ${d.set} ${d.set_count}/5`, Object.values(d.gear).some(Boolean) && `(${GEAR.map((k) => d.gear[k]).join(' / ')})`,
    d.gems && `gems ${d.gems}/12`, d.ultimate && `Ultimate Lv ${d.ultimate}`, d.engine.name && `${d.engine.name} R${d.engine.rank} Lv ${d.engine.level}`].filter(Boolean).join(', ');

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
    // v2: fill the formation panel of seeded rows that never got one (left alone once edited).
    for (const u of db.prepare("SELECT id, username FROM users WHERE status = 'active'").all()) {
      const key = nameKey(u.username);
      if (!SEED_DATA[key] || getSetting(`setups_panel_seeded:${key}`)) continue;
      for (const [slot, d] of Object.entries(SEED_DATA[key])) {
        // The levels the old seed put in the note are now on the panel; drop that note if it was never edited.
        const oldNote = SEED[key].find((x) => x.slot === Number(slot))?.note;
        db.prepare("UPDATE setups SET data = ?, mecha = ?, drone = ?, note = CASE WHEN note = ? THEN ? ELSE note END WHERE user_id = ? AND slot = ? AND data = '{}'")
          .run(JSON.stringify(cleanData(d)), firstName(d.mecha), firstName(d.drones), oldNote ?? '', oldNote?.startsWith('Selected in game') ? 'Selected in game.' : '', u.id, Number(slot));
      }
      setSetting(`setups_panel_seeded:${key}`, '1');
    }
    // v3 (18/12/2026): XFRESS's formations on the NAS came out with formations 2-3 missing and set, gems and
    // attacks at 0. Put back what is missing from his screenshots, once, keeping everything he did fill in.
    for (const u of db.prepare("SELECT id, username FROM users WHERE status = 'active'").all()) {
      const key = nameKey(u.username);
      if (!SEED_DATA[key] || getSetting(`setups_panel_filled:${key}`)) continue;
      for (const [slot, seed] of Object.entries(SEED_DATA[key])) {
        const base = SEED[key].find((x) => x.slot === Number(slot));
        const row = db.prepare('SELECT * FROM setups WHERE user_id = ? AND slot = ?').get(u.id, Number(slot));
        const d = fillMissing(row ? dataOf(row) : cleanData({}), cleanData(seed));
        const name = row?.name || base.name, power = row?.power || base.power;
        const note = row ? row.note : (base.note.startsWith('Selected in game') ? 'Selected in game.' : '');
        upsert.run(u.id, Number(slot), name, power, equipmentText(d), d.fighter, d.skin, d.pilot, firstName(d.drones), d.sentinel.name, firstName(d.mecha), note, now());
        db.prepare('UPDATE setups SET data = ? WHERE user_id = ? AND slot = ?').run(JSON.stringify(d), u.id, Number(slot));
      }
      setSetting(`setups_panel_filled:${key}`, '1');
    }
  }
  // Keeps every value already set; takes the seed's where the value is empty or 0.
  function fillMissing(have, seed) {
    if (Array.isArray(seed)) return seed.map((x, i) => fillMissing(have?.[i], x));
    if (seed && typeof seed === 'object') return Object.fromEntries(Object.keys(seed).map((k) => [k, fillMissing(have?.[k], seed[k])]));
    return have || seed;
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
      const { user_id, username, role, data, ...setup } = r;
      byUser.get(r.user_id).setups.push({ ...setup, data: dataOf(r) });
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
    // Older clients send flat fields; newer ones send the whole panel in data.
    const d = cleanData(b.data && typeof b.data === 'object' ? b.data
      : { ...fromLegacy({ fighter: b.fighter, skin: b.skin, pilot: b.pilot, drone: b.drone, sentinel: b.sentinel, mecha: b.mecha }) });
    const name = str(b.name, 40), note = str(b.note, 200);
    const equipment = b.data ? equipmentText(d) : str(b.equipment, 200);
    if (!name && !power && !note && !equipment && !hasContent(d)) fail(400, 'empty_setup');
    upsert.run(req.user.id, slot, name, power, equipment, d.fighter, d.skin, d.pilot, firstName(d.drones), d.sentinel.name, firstName(d.mecha), note, now());
    db.prepare('UPDATE setups SET data = ? WHERE user_id = ? AND slot = ?').run(JSON.stringify(d), req.user.id, slot);
    broadcast('setups');
    res.json({ ok: true });
  });

  app.delete('/api/setups/:slot', active, (req, res) => {
    db.prepare('DELETE FROM setups WHERE user_id = ? AND slot = ?').run(req.user.id, slotOf(req.params.slot));
    broadcast('setups');
    res.json({ ok: true });
  });
}
