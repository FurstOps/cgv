import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

export const DATA_DIR = path.resolve(process.env.DATA_DIR || './data');
export const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
mkdirSync(UPLOAD_DIR, { recursive: true });

export const db = new DatabaseSync(path.join(DATA_DIR, 'guild.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

db.exec(`
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pass_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member',      -- leader | officer | member
  status TEXT NOT NULL DEFAULT 'pending',   -- pending | active | removed
  lang TEXT NOT NULL DEFAULT 'en',
  auto_translate INTEGER NOT NULL DEFAULT 0,
  notify TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS invites (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  max_uses INTEGER NOT NULL DEFAULT 1,
  uses INTEGER NOT NULL DEFAULT 0,
  revoked INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS push_subs (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS channels (
  id INTEGER PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  sort INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY,
  channel_id INTEGER NOT NULL REFERENCES channels(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  body TEXT NOT NULL DEFAULT '',
  image TEXT,
  created_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS messages_channel ON messages(channel_id, id);

CREATE TABLE IF NOT EXISTS translations (
  message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  lang TEXT NOT NULL,
  text TEXT NOT NULL,
  detected TEXT,
  PRIMARY KEY (message_id, lang)
);

CREATE TABLE IF NOT EXISTS help_requests (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  level INTEGER NOT NULL,
  kind TEXT NOT NULL DEFAULT 'other',       -- what the loot container holds (see LOOT_KINDS)
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  closed INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS help_responders (
  request_id INTEGER NOT NULL REFERENCES help_requests(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (request_id, user_id)
);

CREATE TABLE IF NOT EXISTS wars (
  id INTEGER PRIMARY KEY,
  opponent TEXT NOT NULL,
  brief TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',    -- active | ended
  round INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS enemies (
  id INTEGER PRIMARY KEY,
  war_id INTEGER NOT NULL REFERENCES wars(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  power REAL NOT NULL DEFAULT 0,
  item TEXT NOT NULL DEFAULT 'unknown',     -- unknown | up | down | none
  state TEXT NOT NULL DEFAULT 'alive',      -- alive | defeated
  breaker_id INTEGER REFERENCES users(id),
  finisher_id INTEGER REFERENCES users(id),
  note TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS reminders (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  fire_at INTEGER NOT NULL,
  repeat TEXT NOT NULL DEFAULT 'none',      -- none | daily | weekly
  created_by INTEGER NOT NULL REFERENCES users(id),
  sent_at INTEGER
);

-- The guild as it is in the game, kept by officers. App accounts are matched to it by name.
CREATE TABLE IF NOT EXISTS roster (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  game_role TEXT NOT NULL DEFAULT 'member', -- leader | officer | member
  level INTEGER NOT NULL DEFAULT 0,
  power INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
`);

// Channels and who may use them: announcements are written by officers only, the officers room is hidden from members.
export const CHANNELS = [
  { slug: 'general' },
  { slug: 'announcements', write: 'officers' },
  { slug: 'war' },
  { slug: 'builds' },
  { slug: 'officers', read: 'officers', write: 'officers' },
];
for (const [i, { slug }] of CHANNELS.entries()) {
  db.prepare('INSERT INTO channels (slug, sort) VALUES (?, ?) ON CONFLICT(slug) DO UPDATE SET sort = excluded.sort').run(slug, i);
}
db.exec(`CREATE TABLE IF NOT EXISTS reactions (
  message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  emoji TEXT NOT NULL,
  PRIMARY KEY (message_id, user_id, emoji)
)`);

// Migrations for databases created before a column existed.
const hasColumn = (table, col) => db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col);
if (!hasColumn('messages', 'pinned_at')) db.exec('ALTER TABLE messages ADD COLUMN pinned_at INTEGER');
// The phone's time zone (IANA name), so notifications give times as the member reads them.
if (!hasColumn('users', 'tz')) db.exec('ALTER TABLE users ADD COLUMN tz TEXT');
// An invite made for one recruit by name: the code alone lets them in, no approval step.
if (!hasColumn('invites', 'name')) db.exec('ALTER TABLE invites ADD COLUMN name TEXT');
// A code that gives an existing member a new password (account taken by someone else, password forgotten).
if (!hasColumn('invites', 'reset_user_id')) db.exec('ALTER TABLE invites ADD COLUMN reset_user_id INTEGER');
// An officer can tie a roster line to an app account by hand when the names differ (XFRESS in game, Xfresss in the app).
if (!hasColumn('roster', 'user_id')) db.exec('ALTER TABLE roster ADD COLUMN user_id INTEGER');
// When the member last closed the app, for "seen 2 h ago" next to their name.
if (!hasColumn('users', 'last_online')) db.exec('ALTER TABLE users ADD COLUMN last_online INTEGER');
if (!hasColumn('help_requests', 'kind')) db.exec("ALTER TABLE help_requests ADD COLUMN kind TEXT NOT NULL DEFAULT 'other'");

export const now = () => Date.now();

// The in-game roster of Mors Principium Est on 17/12/2026, loaded once. Officers keep it current from the Guild tab.
const ROSTER_SEED = [
  ['Trainer', 'leader', 100, 42523142], ['XFRESS', 'officer', 100, 54248277], ['JVD', 'officer', 100, 46354210],
  ['jj73', 'officer', 100, 41385907], ['ssaulabi197', 'member', 100, 25217103], ['azerty13640', 'member', 100, 14775472],
  ['player3783335', 'member', 100, 13178217], ['Zinc80', 'member', 81, 3130042], ['Ngọcminh', 'member', 70, 1937569],
  ['player1595230', 'member', 84, 502505],
];
if (!db.prepare("SELECT 1 FROM settings WHERE key = 'roster_seeded'").get()) {
  if (process.env.ROSTER_SEED !== 'off') {
    const ins = db.prepare('INSERT OR IGNORE INTO roster (name, game_role, level, power, updated_at) VALUES (?, ?, ?, ?, ?)');
    for (const [name, role, level, power] of ROSTER_SEED) ins.run(name, role, level, power, Date.now());
  }
  db.prepare("INSERT INTO settings (key, value) VALUES ('roster_seeded', '1')").run();
}

export function getSetting(key) {
  return db.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value;
}
export function setSetting(key, value) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
}
export function audit(actor, action, target = '') {
  db.prepare('INSERT INTO audit (actor, action, target, created_at) VALUES (?, ?, ?, ?)').run(actor, action, target, now());
}
export function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
