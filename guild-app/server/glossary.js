// Game slang for the chat translation. Officers keep a small glossary:
//   abbr — an abbreviation written out before translating (gg → good game, tkt → t'inquiète);
//   term — a game word kept as it is (GvG, boss, buff), or replaced by the wording given for a language.
// Player names (in-game list and app accounts) and the names of the game's catalog are always kept.
// Kept words travel through the translator as [1], [2]… and are put back afterwards; if the translator
// loses one, the message is translated again without protection rather than shown broken.
import { db, now, getSetting, setSetting } from './db.js';
import { FIGHTERS, SKINS, PILOTS, DRONES, SENTINELS, MECHA_SOULS, COMBOS, GEMS, ENGINES } from '../public/catalog.js';

db.exec(`
CREATE TABLE IF NOT EXISTS glossary (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,                       -- abbr | term
  term TEXT NOT NULL UNIQUE COLLATE NOCASE,
  meaning TEXT NOT NULL DEFAULT '',         -- abbr: what it stands for
  fixed TEXT NOT NULL DEFAULT '{}',         -- term: {"en": "Guild war", ...} wording forced per language
  updated_by TEXT,
  updated_at INTEGER NOT NULL
);
`);

// A first list, editable from the chat. Abbreviations are written out in their own language.
const SEED = [
  ['abbr', 'gg', 'good game'], ['abbr', 'gj', 'good job'], ['abbr', 'wp', 'well played'], ['abbr', 'brb', 'be right back'],
  ['abbr', 'afk', 'away from keyboard'], ['abbr', 'thx', 'thanks'], ['abbr', 'ty', 'thank you'], ['abbr', 'np', 'no problem'],
  ['abbr', 'pls', 'please'], ['abbr', 'plz', 'please'], ['abbr', 'idk', "I don't know"], ['abbr', 'imo', 'in my opinion'],
  ['abbr', 'asap', 'as soon as possible'], ['abbr', 'tkt', "t'inquiète"], ['abbr', 'stp', "s'il te plaît"],
  ['abbr', 'svp', "s'il vous plaît"], ['abbr', 'dsl', 'désolé'], ['abbr', 'jsp', 'je sais pas'], ['abbr', 'bjr', 'bonjour'],
  ['abbr', 'slt', 'salut'], ['abbr', 'bcp', 'beaucoup'], ['abbr', 'pk', 'pourquoi'], ['abbr', 'pq', 'pourquoi'],
  ['abbr', 'mdr', 'lol'], ['abbr', 'jpp', 'lol'], ['abbr', 'ptdr', 'lol'],
  ['term', 'GvG'], ['term', 'PvP'], ['term', 'PvE'], ['term', 'boss'], ['term', 'buff'], ['term', 'debuff'], ['term', 'nerf'],
  ['term', 'farm'], ['term', 'rush'], ['term', 'DPS'], ['term', 'XP'], ['term', 'SSR'], ['term', 'SR'], ['term', 'lol'],
  ['term', 'WFG'], ['term', 'MPE'],
];
if (!getSetting('glossary_seeded')) {
  const ins = db.prepare('INSERT OR IGNORE INTO glossary (kind, term, meaning, updated_at) VALUES (?, ?, ?, ?)');
  for (const [kind, term, meaning = ''] of SEED) ins.run(kind, term, meaning, now());
  setSetting('glossary_seeded', '1');
}

const CATALOG = [...new Set([FIGHTERS, SKINS, PILOTS, DRONES, SENTINELS, MECHA_SOULS, COMBOS, GEMS, ENGINES]
  .flatMap((l) => l.map((x) => x.name)).filter((n) => n && n.length >= 3))];

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Whole words only, letters of any alphabet, case ignored.
const wordRe = (words) => new RegExp(`(?<![\\p{L}\\p{N}_])(${words.map(esc).join('|')})(?![\\p{L}\\p{N}_])`, 'giu');
const byLength = (a, b) => b.length - a.length;

export const glossaryRows = () => db.prepare('SELECT id, kind, term, meaning, fixed, updated_by, updated_at FROM glossary ORDER BY kind, term COLLATE NOCASE')
  .all().map((r) => ({ ...r, fixed: JSON.parse(r.fixed || '{}') }));

/** What goes to the translator, and how to put the kept words back. */
export function prepare(text, lang) {
  const rows = glossaryRows();
  const abbr = new Map(rows.filter((r) => r.kind === 'abbr' && r.meaning).map((r) => [r.term.toLowerCase(), r.meaning]));
  const expanded = abbr.size ? text.replace(wordRe([...abbr.keys()].sort(byLength)), (w) => abbr.get(w.toLowerCase()) ?? w) : text;
  let out = expanded;

  const terms = new Map(rows.filter((r) => r.kind === 'term').map((r) => [r.term.toLowerCase(), r]));
  const names = [
    ...db.prepare('SELECT name FROM roster').all().map((r) => r.name),
    ...db.prepare("SELECT username FROM users WHERE status IN ('active','pending')").all().map((u) => u.username),
    ...CATALOG,
  ];
  const keep = [...new Set([...terms.values()].map((r) => r.term).concat(names).filter((w) => w.length >= 2))].sort(byLength);
  const kept = [];
  const put = (w) => { kept.push(w); return `[${kept.length}]`; };
  // Links and @mentions first, then names and game words.
  out = out.replace(/https?:\/\/\S+|@[\p{L}\p{N}_.-]+/gu, put);
  if (keep.length) out = out.replace(wordRe(keep), put);
  const restore = (translated) => {
    let missing = false;
    const back = translated.replace(/\[\s*(\d+)\s*\]/g, (m, n) => {
      const w = kept[Number(n) - 1];
      if (w === undefined) return m;
      const term = terms.get(w.toLowerCase());
      return term?.fixed?.[lang] || w;
    });
    for (let i = 1; i <= kept.length; i++) if (!new RegExp(`\\[\\s*${i}\\s*\\]`).test(translated)) missing = true;
    return missing ? null : back;
  };
  return { text: out, kept: kept.length, restore, expanded };
}

/** Translate with the glossary around a provider call: (text, lang) => Promise<{text, detected}>. */
export async function translateWithGlossary(translate, text, lang) {
  const p = prepare(text, lang);
  if (!p.kept) return translate(p.text, lang);
  const r = await translate(p.text, lang);
  const back = p.restore(r.text);
  if (back !== null) return { ...r, text: back };
  return translate(p.expanded, lang); // the translator dropped a kept word: plain translation instead
}

export function mountGlossary(app, { active, can, audit, broadcast, str, fail }) {
  const officer = (req) => { if (!can(req.user, 'chat')) fail(403, 'officers_only'); };
  const fields = (b, row = {}) => {
    const kind = b.kind !== undefined ? b.kind : row.kind || 'term';
    if (!['abbr', 'term'].includes(kind)) fail(400, 'bad_request');
    const term = b.term !== undefined ? str(b.term, 40).replace(/[\u0000-\u001f\u007f]/g, '').trim() : row.term;
    if (!term || term.length < 2) fail(400, 'name_too_short');
    const meaning = b.meaning !== undefined ? str(b.meaning, 120).trim() : row.meaning || '';
    if (kind === 'abbr' && !meaning) fail(400, 'glossary_meaning');
    let fixed = row.fixed ? (typeof row.fixed === 'string' ? JSON.parse(row.fixed) : row.fixed) : {};
    if (b.fixed !== undefined) {
      fixed = {};
      for (const [k, v] of Object.entries(b.fixed || {}).slice(0, 24)) {
        const val = typeof v === 'string' ? v.trim().slice(0, 60) : '';
        if (/^[a-z]{2,3}$/.test(k) && val) fixed[k] = val;
      }
    }
    return { kind, term, meaning: kind === 'abbr' ? meaning : '', fixed: kind === 'term' ? fixed : {} };
  };
  // A changed glossary changes translations: forget the saved ones so they are made again.
  const changed = (req, action, term) => {
    db.prepare('DELETE FROM translations').run();
    audit(req.user.username, action, term);
    broadcast('glossary', {});
  };
  const save = (fn) => { try { return fn(); } catch (e) { if (/UNIQUE/.test(e.message)) fail(409, 'glossary_exists'); throw e; } };

  app.get('/api/glossary', active, (req, res) => res.json({ entries: glossaryRows() }));
  app.post('/api/glossary', active, (req, res) => {
    officer(req);
    const f = fields(req.body || {});
    const id = save(() => db.prepare('INSERT INTO glossary (kind, term, meaning, fixed, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(f.kind, f.term, f.meaning, JSON.stringify(f.fixed), req.user.username, now()).lastInsertRowid);
    changed(req, 'glossary_added', f.term);
    res.json({ ok: true, id: Number(id) });
  });
  app.patch('/api/glossary/:id', active, (req, res) => {
    officer(req);
    const row = db.prepare('SELECT * FROM glossary WHERE id = ?').get(Number(req.params.id)) || fail(404, 'not_found');
    const f = fields(req.body || {}, row);
    save(() => db.prepare('UPDATE glossary SET kind = ?, term = ?, meaning = ?, fixed = ?, updated_by = ?, updated_at = ? WHERE id = ?')
      .run(f.kind, f.term, f.meaning, JSON.stringify(f.fixed), req.user.username, now(), row.id));
    changed(req, 'glossary_changed', f.term);
    res.json({ ok: true });
  });
  app.delete('/api/glossary/:id', active, (req, res) => {
    officer(req);
    const row = db.prepare('SELECT * FROM glossary WHERE id = ?').get(Number(req.params.id)) || fail(404, 'not_found');
    db.prepare('DELETE FROM glossary WHERE id = ?').run(row.id);
    changed(req, 'glossary_removed', row.term);
    res.json({ ok: true });
  });
}
