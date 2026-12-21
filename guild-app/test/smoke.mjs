// End-to-end check of the API against a throwaway database: node test/smoke.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const PORT = 3399, LT_PORT = 3398;
const base = `http://localhost:${PORT}`;
const dir = mkdtempSync(path.join(tmpdir(), 'guild-test-'));

// Stand-in for LibreTranslate.
const lt = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const { q, target } = JSON.parse(body);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ translatedText: `[${target}] ${q}`, detectedLanguage: { language: 'en' } }));
  });
}).listen(LT_PORT);

const server = spawn(process.execPath, ['--no-warnings', 'server/index.js'], {
  env: { ...process.env, PORT, DATA_DIR: dir, SETUP_CODE: 'setup-code', TRANSLATE_PROVIDER: 'libretranslate', LIBRETRANSLATE_URL: `http://localhost:${LT_PORT}` },
  stdio: ['ignore', 'inherit', 'inherit'],
});

class Client {
  cookie = '';
  async call(method, url, body, headers = {}) {
    const raw = body instanceof Uint8Array;
    const res = await fetch(base + url, {
      method,
      headers: { ...(this.cookie && { Cookie: this.cookie }), ...(body && !raw && { 'Content-Type': 'application/json' }), ...headers },
      body: raw ? body : body ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    return { status: res.status, data: await res.json().catch(() => ({})) };
  }
  async ok(method, url, body, headers) {
    const r = await this.call(method, url, body, headers);
    assert.equal(r.status, 200, `${method} ${url} -> ${r.status} ${JSON.stringify(r.data)}`);
    return r.data;
  }
  async refused(status, method, url, body, headers) {
    const r = await this.call(method, url, body, headers);
    assert.equal(r.status, status, `${method} ${url} should be ${status}, got ${r.status}`);
    return r.data;
  }
}

async function run() {
  for (let i = 0; i < 50; i++) { try { await fetch(base + '/api/config'); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
  const lead = new Client(), mem = new Client(), anon = new Client();

  // accounts
  assert.equal((await anon.ok('GET', '/api/config')).needsSetup, true);
  const { VERSION } = await import('../public/changelog.js');
  assert.equal((await anon.ok('GET', '/api/config')).version, VERSION);
  await anon.refused(401, 'GET', '/api/me');
  await lead.refused(403, 'POST', '/api/register', { username: 'Trainer', password: 'password1', code: 'wrong' });
  await lead.refused(400, 'POST', '/api/register', { username: 'Trainer', password: 'short', code: 'setup-code' });
  assert.equal((await lead.ok('POST', '/api/register', { username: 'Trainer', password: 'password1', code: 'setup-code' })).user.role, 'leader');
  await mem.refused(403, 'POST', '/api/register', { username: 'Zinc80', password: 'password2', code: 'setup-code' });
  const { code } = await lead.ok('POST', '/api/invites', { hours: 24, max_uses: 1 });
  assert.equal((await mem.ok('POST', '/api/register', { username: 'Zinc80', password: 'password2', code: code.toLowerCase() })).user.status, 'pending');
  await anon.refused(403, 'POST', '/api/register', { username: 'Other', password: 'password3', code }); // single use
  await anon.refused(409, 'POST', '/api/register', { username: 'zinc80', password: 'password3', code: (await lead.ok('POST', '/api/invites', {})).code });
  await mem.refused(403, 'GET', '/api/help'); // not approved yet
  const pendingId = (await lead.ok('GET', '/api/members')).members.find((m) => m.status === 'pending').id;
  await lead.ok('POST', `/api/members/${pendingId}/approve`);
  await mem.ok('GET', '/api/help');
  await mem.refused(403, 'POST', '/api/invites', {});
  await mem.refused(403, 'POST', `/api/members/${pendingId}/role`, { role: 'officer' });
  await anon.refused(401, 'POST', '/api/login', { username: 'Zinc80', password: 'nope' });
  await lead.refused(403, 'POST', '/api/help', { level: 4 }, { Origin: 'https://evil.example' }); // cross-site request

  // game slang: seeded once, read by everyone, kept by officers
  let { entries: gl } = await mem.ok('GET', '/api/glossary');
  assert.ok(gl.find((e) => e.term === 'gg' && e.meaning === 'good game'));
  await mem.refused(403, 'POST', '/api/glossary', { kind: 'term', term: 'Raid' });
  await lead.refused(400, 'POST', '/api/glossary', { kind: 'abbr', term: 'gw' });
  await lead.refused(409, 'POST', '/api/glossary', { kind: 'abbr', term: 'GG', meaning: 'x' });
  const { id: gid } = await lead.ok('POST', '/api/glossary', { kind: 'term', term: 'Raid', fixed: { fr: 'Raid de guilde', xx1: 'no' } });
  await lead.ok('PATCH', `/api/glossary/${gid}`, { fixed: { en: 'Guild raid' } });
  assert.deepEqual((await mem.ok('GET', '/api/glossary')).entries.find((e) => e.id === gid).fixed, { en: 'Guild raid' });
  await lead.ok('DELETE', `/api/glossary/${gid}`);
  {
    process.env.DATA_DIR = dir; // same database as the server under test
    const { prepare } = await import('../server/glossary.js');
    const p = prepare('gg @Zinc80, GvG ce soir avec Conquérant tkt', 'en');
    assert.equal(p.text, "good game [1], [2] ce soir avec [3] t'inquiète");
    assert.equal(p.restore('good game [1], [ 2 ] tonight with [3] dont worry'), 'good game @Zinc80, GvG tonight with Conquérant dont worry');
    assert.equal(p.restore('good game, tonight'), null); // a lost placeholder falls back to a plain translation
  }

  // in-game roster: seeded once, matched to accounts by name, kept by officers
  let { roster } = await mem.ok('GET', '/api/roster');
  assert.equal(roster.length, 10);
  assert.equal(roster[0].name, 'Trainer');
  assert.equal(roster.find((r) => r.name === 'Zinc80').account.status, 'active');
  assert.equal(roster.find((r) => r.name === 'JVD').account, null);
  await mem.refused(403, 'POST', '/api/roster', { name: 'Newbie' });
  await lead.refused(409, 'POST', '/api/roster', { name: 'zinc80' });
  const { id: rid } = await lead.ok('POST', '/api/roster', { name: 'Newbie', level: 40, power: 900000 });
  await lead.ok('PATCH', `/api/roster/${rid}`, { game_role: 'officer', power: 1200000 });
  assert.equal((await lead.ok('GET', '/api/roster')).roster.find((r) => r.id === rid).game_role, 'officer');
  await lead.ok('DELETE', `/api/roster/${rid}`);
  assert.equal((await lead.ok('GET', '/api/roster')).roster.length, 10);
  // a game name that differs from the app name is tied by hand (XFRESS in game, Xfresss in the app)
  const jvdRow = (await lead.ok('GET', '/api/roster')).roster.find((r) => r.name === 'JVD');
  const zincId = roster.find((r) => r.name === 'Zinc80').account.id;
  await mem.refused(403, 'PATCH', `/api/roster/${jvdRow.id}`, { user_id: zincId });
  await lead.refused(400, 'PATCH', `/api/roster/${jvdRow.id}`, { user_id: 9999 });
  await lead.ok('PATCH', `/api/roster/${jvdRow.id}`, { user_id: zincId });
  ({ roster } = await lead.ok('GET', '/api/roster'));
  assert.equal(roster.find((r) => r.name === 'JVD').account.id, zincId);
  assert.equal(roster.find((r) => r.name === 'Zinc80').account, null); // the account is no longer found by name
  await lead.refused(409, 'POST', '/api/roster', { name: 'Other', user_id: zincId });
  await lead.ok('PATCH', `/api/roster/${jvdRow.id}`, { user_id: null });
  ({ roster } = await lead.ok('GET', '/api/roster'));
  assert.equal(roster.find((r) => r.name === 'Zinc80').account.id, zincId);
  assert.equal(roster.find((r) => r.name === 'JVD').account, null);
  const deco = new Client();
  await deco.ok('POST', '/api/register', { username: '⁓XFRΞSS⁓', password: 'password4', code: (await lead.ok('POST', '/api/invites', {})).code });
  ({ roster } = await lead.ok('GET', '/api/roster'));
  assert.equal(roster.find((r) => r.name === 'XFRESS').account.status, 'pending'); // decorated name still matches

  // formations: XFRESS gets his 3 once approved; everyone edits only their own
  let { members: sm } = await mem.ok('GET', '/api/setups');
  assert.equal(sm.length, 0); // XFRESS still pending: nothing seeded yet
  await lead.ok('POST', `/api/members/${(await lead.ok('GET', '/api/members')).members.find((m) => m.username === '⁓XFRΞSS⁓').id}/approve`);
  ({ members: sm } = await mem.ok('GET', '/api/setups'));
  assert.equal(sm[0].username, '⁓XFRΞSS⁓');
  assert.deepEqual(sm[0].setups.map((s) => [s.slot, s.name, s.power, s.sentinel, s.mecha]),
    [[1, 'Pour PvP', 53954932, 'Bombardier', 'Esprit Aqueux'], [2, 'PvP critique', 54348478, 'Bombardier', 'Esprit Aqueux'], [3, 'boss', 51443245, 'Plume Rapide', 'Empereur Dragon']]);
  await deco.ok('DELETE', '/api/setups/3');
  assert.equal((await deco.ok('GET', '/api/setups')).members[0].setups.length, 2); // not seeded again
  await mem.refused(400, 'PUT', '/api/setups/4', { name: 'x' });
  await mem.refused(400, 'PUT', '/api/setups/1', {});
  await mem.ok('PUT', '/api/setups/1', { name: 'Main', power: '3,1M', pilot: 'Axel', drone: 'Ninja', sentinel: 'Roc', mecha: 'Libellule', fighter: 'Thor' });
  ({ members: sm } = await lead.ok('GET', '/api/setups'));
  assert.equal(sm.find((m) => m.username === 'Zinc80').setups[0].power, 3100000);
  assert.equal(sm.find((m) => m.username === 'Zinc80').setups[0].mecha, 'Libellule');
  assert.equal(sm.find((m) => m.username === '⁓XFRΞSS⁓').setups[0].fighter, 'Conquérant');
  assert.equal(sm.find((m) => m.username === '⁓XFRΞSS⁓').setups[0].skin, 'Corgi');
  // Formation panel: 3 drones, 3 mecha souls, engine rank, like the game.
  const xf1 = sm.find((m) => m.username === '⁓XFRΞSS⁓').setups[0].data;
  assert.deepEqual(xf1.drones.map((x) => x.name), ['Sagittaire', 'Fourneau', 'Lyre']);
  assert.deepEqual([xf1.engine.rank, xf1.engine.level, xf1.gear.armor, xf1.stats.hp], [14, 75, 315, 1032672]);
  assert.equal(xf1.mecha.length, 3);
  assert.equal(sm.find((m) => m.username === 'Zinc80').setups[0].data.drones[0].name, 'Ninja'); // flat fields still work
  await mem.ok('PUT', '/api/setups/2', { name: 'PvP', power: 5e7, data: {
    fighter: 'Thor', gear: { main: 300, aux: 1e6 }, drones: [{ name: 'Lyre', level: '120' }, { name: 'Ninja', level: 90 }],
    engine: { name: 'Moteur de réfraction prismatique', rank: '12', level: 70 }, mecha: [{ name: 'Fée', level: 9 }, {}, { name: 'Pieuvre', level: 3 }, { name: 'extra' }],
    sentinel: { name: 'Roc', level: 50 } } });
  const z2 = (await mem.ok('GET', '/api/setups')).members.find((m) => m.username === 'Zinc80').setups.find((s) => s.slot === 2);
  assert.deepEqual([z2.data.gear.main, z2.data.gear.aux, z2.data.drones[0].level, z2.data.engine.rank, z2.data.mecha.length, z2.drone, z2.mecha, z2.sentinel],
    [300, 0, 120, 12, 3, 'Lyre', 'Fée', 'Roc']);
  await mem.refused(400, 'PUT', '/api/setups/3', { data: { drones: [{}, {}, {}] } });
  assert.equal(sm[0].username, '⁓XFRΞSS⁓'); // sorted by best power
  await lead.ok('POST', `/api/members/${sm[0].id}/remove`); // keep the member counts below unchanged
  assert.equal((await lead.ok('GET', '/api/setups')).members.length, 1);

  // help calls
  await mem.refused(400, 'POST', '/api/help', { level: 6 }); // the loot kind is required
  await mem.refused(400, 'POST', '/api/help', { kind: 'gold', level: 6 });
  const { id: helpId } = await mem.ok('POST', '/api/help', { kind: 'diamond', level: 6, minutes: 30, note: 'enemy 45M' });
  await mem.refused(400, 'POST', `/api/help/${helpId}/join`);
  await lead.ok('POST', `/api/help/${helpId}/join`);
  let help = await lead.ok('GET', '/api/help');
  assert.deepEqual(help.requests[0].helpers.map((h) => h.username), ['Trainer']);
  assert.equal(help.requests[0].kind, 'diamond');
  await mem.ok('POST', `/api/help/${helpId}/close`);
  assert.equal((await lead.ok('GET', '/api/help')).requests.length, 0);

  // war board
  await mem.refused(403, 'POST', '/api/war', { opponent: 'Legend' });
  await lead.ok('POST', '/api/war', { opponent: 'Legend' });
  let { war } = await lead.ok('GET', '/api/war');
  // an empty enemy grid as big as ours is opened; powers are typed in, names are optional
  const { roster: ours } = await lead.ok('GET', '/api/roster');
  assert.equal(war.enemies.length, ours.length);
  assert.deepEqual(war.enemies.map((e) => [e.name, e.power, e.pos]).slice(0, 2), [['', 0, 0], ['', 0, 1]]);
  await lead.ok('PATCH', `/api/enemies/${war.enemies[1].id}`, { power: '12,5M' });
  await mem.refused(403, 'POST', `/api/war/${war.id}/slots`, { count: 12 });
  await lead.ok('POST', `/api/war/${war.id}/slots`, { count: ours.length + 1 });
  await lead.refused(400, 'POST', `/api/war/${war.id}/slots`, { count: 3 });
  ({ war } = await lead.ok('GET', '/api/war'));
  assert.equal(war.enemies.length, ours.length + 1);
  assert.equal(war.enemies[0].power, 12500000);
  // officers drag fighters around to match the game grid
  const order = war.enemies.map((e) => e.id).sort((x, y) => y - x);
  await mem.refused(403, 'POST', `/api/war/${war.id}/order`, { side: 'theirs', ids: order });
  await lead.refused(400, 'POST', `/api/war/${war.id}/order`, { side: 'theirs', ids: order.slice(1) });
  await lead.ok('POST', `/api/war/${war.id}/order`, { side: 'theirs', ids: order });
  ({ war } = await lead.ok('GET', '/api/war'));
  assert.equal(war.enemies.find((e) => e.id === order[0]).pos, 0);
  const ourOrder = war.plan.fighters.map((f) => f.id).reverse();
  await lead.ok('POST', `/api/war/${war.id}/order`, { side: 'ours', ids: ourOrder });
  ({ war } = await lead.ok('GET', '/api/war'));
  assert.deepEqual(war.plan.fighters.map((f) => f.id), ourOrder);
  for (const e of war.enemies) await lead.ok('DELETE', `/api/enemies/${e.id}`);
  await lead.ok('PATCH', `/api/war/${war.id}`, { brief: 'Weak players drop items first.' });
  await lead.ok('POST', `/api/war/${war.id}/enemies`, { text: 'BoyPhố 7,88M\nNhuan Tam 735.41K\nphao91106 1470000\nNoPower' });
  ({ war } = await mem.ok('GET', '/api/war'));
  assert.deepEqual(war.enemies.map((e) => [e.name, e.power]), [['BoyPhố', 7880000], ['phao91106', 1470000], ['Nhuan Tam', 735410], ['NoPower', 0]]);
  const [a, b, c, d] = war.enemies;
  await mem.refused(403, 'PATCH', `/api/enemies/${a.id}`, { finisher_id: 1 }); // members cannot assign others
  await mem.ok('PATCH', `/api/enemies/${a.id}`, { breaker_id: pendingId });   // but can take a free slot
  await lead.ok('PATCH', `/api/enemies/${a.id}`, { finisher_id: 1, note: 'shield item' });
  await mem.ok('PATCH', `/api/enemies/${a.id}`, { item: 'down' });
  for (const e of [a, b, c]) assert.equal((await lead.ok('PATCH', `/api/enemies/${e.id}`, { state: 'defeated' })).reset, false);
  assert.equal((await mem.ok('PATCH', `/api/enemies/${d.id}`, { state: 'defeated' })).reset, true); // last one down
  ({ war } = await mem.ok('GET', '/api/war'));
  assert.equal(war.round, 2);
  assert.ok(war.enemies.every((e) => e.state === 'alive' && e.item === 'unknown'));
  assert.equal(war.enemies[0].breaker, 'Zinc80'); // assignments survive a reset

  // war plan: officers draw fighter -> enemy lines, 8 a day per fighter
  assert.equal(war.plan.per_day, 8);
  assert.ok(war.plan.next_reset > Date.now() && war.plan.next_reset - Date.now() <= 864e5);
  assert.equal(new Date(war.plan.next_reset).getUTCHours(), 4); // 8 attacks back at 04:00 UTC (5:00 in Paris)
  await mem.ok('PATCH', '/api/me', { tz: 'America/Montreal' });
  await mem.refused(400, 'PATCH', '/api/me', { tz: 'Mars/Olympus' });
  const zinc = war.plan.fighters.find((f) => f.name === 'Zinc80');
  const jvd = war.plan.fighters.find((f) => f.name === 'JVD');
  assert.equal(zinc.user_id, pendingId);
  await mem.refused(403, 'POST', `/api/war/${war.id}/attacks`, { roster_id: zinc.id, enemy_id: a.id });
  for (let i = 0; i < 8; i++) await lead.ok('POST', `/api/war/${war.id}/attacks`, { roster_id: zinc.id, enemy_id: i < 5 ? a.id : b.id });
  await lead.refused(409, 'POST', `/api/war/${war.id}/attacks`, { roster_id: zinc.id, enemy_id: c.id }); // 9th of the day
  const { id: jvdAttack } = await lead.ok('POST', `/api/war/${war.id}/attacks`, { roster_id: jvd.id, enemy_id: c.id });
  await lead.refused(400, 'POST', `/api/war/${war.id}/attacks`, { roster_id: jvd.id, enemy_id: 99999 });
  ({ war } = await mem.ok('GET', '/api/war'));
  assert.equal(war.plan.attacks.length, 9);
  const zincAttack = war.plan.attacks.find((x) => x.roster_id === zinc.id);
  await mem.ok('PATCH', `/api/attacks/${zincAttack.id}`, { status: 'done' });        // own attack
  await mem.refused(403, 'PATCH', `/api/attacks/${jvdAttack}`, { status: 'done' });  // someone else's
  await mem.refused(403, 'DELETE', `/api/attacks/${jvdAttack}`);
  await lead.ok('DELETE', `/api/attacks/${jvdAttack}`);
  await lead.ok('POST', `/api/war/${war.id}/attacks/clear`);
  ({ war } = await mem.ok('GET', '/api/war'));
  assert.deepEqual(war.plan.attacks.map((x) => x.status), ['done']); // done attacks still count for the day
  await lead.refused(400, 'POST', `/api/war/${war.id}/enemies`, { text: Array.from({ length: 17 }, (_, i) => `E${i}`).join('\n') }); // 4 + 17 > 20


  // hyper battlefield
  await mem.refused(403, 'POST', '/api/bf', { title: 'Hyper' });
  await lead.ok('POST', '/api/bf', { title: 'Hyper', starts_at: Date.now() + 864e5 });
  let { battle } = await mem.ok('GET', '/api/bf');
  assert.equal(battle.free.length, 2);
  await mem.refused(403, 'POST', `/api/bf/${battle.id}/objectives`, { text: 'X' });
  await lead.ok('POST', `/api/bf/${battle.id}/objectives`, { side: 'attack', text: 'North fortress\nEnemy base 3' });
  await lead.ok('POST', `/api/bf/${battle.id}/objectives`, { side: 'defend', text: 'Home base' });
  ({ battle } = await mem.ok('GET', '/api/bf'));
  const [north, enemy3] = battle.objectives.filter((o) => o.side === 'attack');
  const home = battle.objectives.find((o) => o.side === 'defend');
  await mem.ok('POST', `/api/objectives/${home.id}/post`);
  await mem.refused(403, 'POST', `/api/objectives/${north.id}/post`, { user_id: 1 }); // members place only themselves
  await lead.ok('POST', `/api/objectives/${north.id}/post`);
  await mem.refused(400, 'POST', `/api/objectives/${north.id}/alert`); // only a held position raises the alarm
  assert.equal((await lead.ok('POST', `/api/objectives/${home.id}/alert`)).notified, true);
  assert.equal((await mem.ok('POST', `/api/objectives/${home.id}/alert`)).notified, false); // cooldown
  await mem.refused(403, 'PATCH', `/api/objectives/${enemy3.id}`, { focus: true });
  await lead.ok('PATCH', `/api/objectives/${north.id}`, { focus: true });
  await lead.ok('PATCH', `/api/objectives/${enemy3.id}`, { focus: true }); // one focus at a time
  ({ battle } = await mem.ok('GET', '/api/bf'));
  assert.deepEqual(battle.objectives.filter((o) => o.focus).map((o) => o.name), ['Enemy base 3']);
  assert.equal(battle.objectives.find((o) => o.id === home.id).alert_live, true);
  assert.equal(battle.my_post, home.id);
  assert.equal(battle.free.length, 0);
  await lead.ok('PATCH', `/api/objectives/${north.id}`, { side: 'defend' }); // taken: now ours to hold
  await lead.ok('POST', `/api/objectives/${north.id}/post`, { user_id: pendingId }); // officer moves a member
  ({ battle } = await mem.ok('GET', '/api/bf'));
  assert.equal(battle.my_post, north.id);
  assert.deepEqual(battle.objectives.find((o) => o.id === north.id).members.map((m) => m.username).sort(), ['Trainer', 'Zinc80']);
  await mem.ok('POST', `/api/bf/${battle.id}/unpost`);
  await lead.ok('POST', '/api/bf', { title: 'Hyper week 2', starts_at: Date.now() + 3 * 3600e3, remind_min: 30 });
  ({ battle } = await mem.ok('GET', '/api/bf'));
  assert.equal(battle.objectives.length, 0); // the in-game map resets every match
  assert.equal(battle.free.length, 2);
  assert.equal(battle.rsvp.none.length, 2);
  await mem.ok('POST', `/api/bf/${battle.id}/rsvp`, { answer: 'no' });
  await mem.refused(400, 'POST', `/api/bf/${battle.id}/rsvp`, { answer: 'maybe' });
  await mem.refused(403, 'POST', `/api/bf/${battle.id}/nudge`);
  assert.equal((await lead.ok('POST', `/api/bf/${battle.id}/nudge`)).count, 0); // the only one left without an answer is the asker
  await lead.ok('POST', `/api/bf/${battle.id}/rsvp`, { answer: 'yes' });
  ({ battle } = await mem.ok('GET', '/api/bf'));
  assert.deepEqual([battle.rsvp.yes.map((m) => m.username), battle.rsvp.no.map((m) => m.username), battle.rsvp.none.length, battle.rsvp.mine], [['Trainer'], ['Zinc80'], 0, 'no']);
  assert.equal(battle.free.length, 1); // members who are out are not listed to place
  assert.equal(battle.reminded_at, null);
  await lead.ok('PATCH', `/api/bf/${battle.id}`, { starts_at: Date.now() + 20 * 60e3 }); // now inside the 30 min window
  ({ battle } = await mem.ok('GET', '/api/bf'));
  assert.ok(battle.reminded_at > 0);

  // planet war: occupations with an 8 h timer, losses and retakes, the guild ranking
  assert.equal((await mem.ok('GET', '/api/pw')).event, null);
  await mem.refused(403, 'POST', '/api/pw', { tier: 'diamond' });
  await lead.ok('POST', '/api/pw', { tier: 'diamond', ends_at: Date.now() + 54 * 3600e3 });
  let { event: pw } = await mem.ok('GET', '/api/pw');
  await mem.refused(400, 'POST', `/api/pw/${pw.id}/occupy`, { level: 7 });
  await mem.ok('POST', `/api/pw/${pw.id}/occupy`, { level: 3, started_min_ago: 60 });
  ({ event: pw } = await mem.ok('GET', '/api/pw'));
  assert.equal(pw.mine.level, 3);
  assert.ok(Math.abs(pw.mine.ends_at - (Date.now() + 7 * 3600e3)) < 60e3); // 8 h from the real start
  assert.ok(pw.mine.protect_until <= Date.now() + 1000); // 1 h of protection, already over
  await lead.ok('POST', `/api/pw/${pw.id}/occupy`, { level: 5 });
  ({ event: pw } = await lead.ok('GET', '/api/pw'));
  assert.equal(pw.mine.protect_until, null); // no protection on level 4-5
  assert.equal(pw.holding.length, 2);
  await mem.refused(403, 'POST', `/api/pw/occupations/${pw.mine.id}/done`);
  await mem.ok('POST', `/api/pw/${pw.id}/lost`, { name: 'Kibaghami', guild: 'Any one can join' });
  ({ event: pw } = await mem.ok('GET', '/api/pw'));
  assert.equal(pw.mine, null);
  assert.equal(pw.losses.length, 1);
  assert.deepEqual(pw.rivals, [{ guild: 'Any one can join', wins: 1, players: ['Kibaghami'] }]);
  await mem.ok('POST', `/api/pw/${pw.id}/lost`, { level: 2, name: 'sudoku', guild: 'РусскийZ' }); // undeclared planet
  const loss = (await mem.ok('GET', '/api/pw')).event.losses.find((o) => o.enemy_name === 'Kibaghami');
  await lead.ok('POST', `/api/pw/occupations/${loss.id}/retake`);
  ({ event: pw } = await mem.ok('GET', '/api/pw'));
  assert.equal(pw.losses.find((o) => o.id === loss.id).retake_name, 'Trainer');
  await lead.ok('POST', `/api/pw/${pw.id}/occupy`, { level: 3 }); // the retaker lands: the loss leaves the board
  ({ event: pw } = await mem.ok('GET', '/api/pw'));
  assert.equal(pw.losses.length, 1);
  assert.equal(pw.holding.length, 1); // one planet at a time
  await mem.refused(403, 'PUT', `/api/pw/${pw.id}/scores`, { text: 'X 1' });
  await lead.ok('PUT', `/api/pw/${pw.id}/scores`, { text: '17칼퇴비행단 8,95K\nfanRose 2,74K\nMors Principium Est 2,35K\nNightWalker 7350' });
  ({ event: pw } = await mem.ok('GET', '/api/pw'));
  assert.deepEqual(pw.scores.map((x) => [x.guild, x.score, x.ours]), [['17칼퇴비행단', 8950, 0], ['NightWalker', 7350, 0], ['fanRose', 2740, 0], ['Mors Principium Est', 2350, 1]]);
  await lead.ok('POST', `/api/pw/${pw.id}/end`);
  assert.equal((await mem.ok('GET', '/api/pw')).event, null);

  // chat, translation, screenshots
  const all = (await mem.ok('GET', '/api/me')).channels;
  assert.deepEqual(all.map((x) => x.slug), ['general', 'announcements', 'war', 'builds']); // no officers room for members
  assert.deepEqual(all.map((x) => x.can_write), [true, false, true, true]);
  const leadCh = (await lead.ok('GET', '/api/me')).channels;
  assert.deepEqual(leadCh.map((x) => x.slug), ['general', 'announcements', 'war', 'builds', 'officers']);
  const ch = [all[0], all[2], all[3]];
  const ann = all[1], offc = leadCh[4];
  await mem.refused(403, 'POST', `/api/channels/${ann.id}/messages`, { body: 'hi' });
  await mem.refused(403, 'GET', `/api/channels/${offc.id}/messages`);
  await mem.refused(403, 'POST', `/api/channels/${offc.id}/messages`, { body: 'hi' });
  const news = (await lead.ok('POST', `/api/channels/${ann.id}/messages`, { body: 'Bataille samedi 20h @all' })).message;
  const secret = (await lead.ok('POST', `/api/channels/${offc.id}/messages`, { body: 'Plan secret' })).message;
  await mem.refused(403, 'POST', `/api/messages/${secret.id}/react`, { emoji: '👍' });
  // home screen chat summary: last message per readable channel, unread counted after the ids the phone saw
  let sum = (await mem.ok('GET', `/api/chat/summary?seen=${ann.id}:0`)).channels;
  assert.ok(!sum.some((c) => c.id === offc.id), 'officers room hidden from members');
  assert.equal(sum.find((c) => c.id === ann.id).last.body, 'Bataille samedi 20h @all');
  assert.equal(sum.find((c) => c.id === ann.id).unread, 1);
  sum = (await mem.ok('GET', `/api/chat/summary?seen=${ann.id}:${news.id},junk`)).channels;
  assert.equal(sum.find((c) => c.id === ann.id).unread, 0);
  assert.equal((await lead.ok('GET', `/api/chat/summary?seen=${offc.id}:0`)).channels.find((c) => c.id === offc.id).unread, 0, 'own messages are not unread');
  // reactions toggle, only from the short list
  await mem.refused(400, 'POST', `/api/messages/${news.id}/react`, { emoji: '🐍' });
  assert.equal((await mem.ok('POST', `/api/messages/${news.id}/react`, { emoji: '👍' })).reactions.length, 1);
  assert.equal((await lead.ok('POST', `/api/messages/${news.id}/react`, { emoji: '👍' })).reactions.length, 2);
  assert.equal((await mem.ok('POST', `/api/messages/${news.id}/react`, { emoji: '👍' })).reactions.length, 1);
  // pins: officers only, shown with the channel
  await mem.refused(403, 'POST', `/api/messages/${news.id}/pin`, {});
  assert.equal((await lead.ok('POST', `/api/messages/${news.id}/pin`, {})).pins[0].id, news.id);
  const annMsgs = await mem.ok('GET', `/api/channels/${ann.id}/messages`);
  assert.equal(annMsgs.pins.length, 1);
  assert.equal(annMsgs.messages[0].reactions[0].username, 'Trainer');
  assert.equal((await lead.ok('POST', `/api/messages/${news.id}/pin`, { pinned: false })).pins.length, 0);
  // charter: everyone reads it, officers edit it
  assert.equal((await mem.ok('GET', '/api/chat-rules')).rules, '');
  await mem.refused(403, 'PUT', '/api/chat-rules', { rules: 'x' });
  await lead.ok('PUT', '/api/chat-rules', { rules: 'Respect.' });
  assert.equal((await mem.ok('GET', '/api/chat-rules')).rules, 'Respect.');
  await mem.refused(400, 'POST', `/api/channels/${ch[2].id}/messages`, { body: '   ' });
  const { message } = await mem.ok('POST', `/api/channels/${ch[2].id}/messages`, { body: 'Which wingman for @Trainer build?' });
  await lead.ok('PATCH', '/api/me', { lang: 'fr' });
  assert.equal((await lead.ok('POST', `/api/messages/${message.id}/translate`)).text, '[fr] Which wingman for @Trainer build?');
  // long, multi-line messages with emoji; the cut at 4000 never splits an emoji in half
  const long = 'Ligne 1 ⚔️\n'.repeat(300) + 'A' + '🔥'.repeat(1000);
  const lm = (await mem.ok('POST', `/api/channels/${ch[0].id}/messages`, { body: long })).message;
  assert.equal(lm.body.length, 3999);
  assert.ok(lm.body.startsWith('Ligne 1 ⚔️\nLigne 1') && !/[\uD800-\uDBFF]$/.test(lm.body));
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0]);
  const { image } = await mem.ok('POST', '/api/upload', png, { 'Content-Type': 'image/png' });
  await mem.refused(400, 'POST', '/api/upload', new TextEncoder().encode('<script>alert(1)</script>'), { 'Content-Type': 'image/png' });
  await mem.ok('POST', `/api/channels/${ch[2].id}/messages`, { body: '', image });
  assert.equal((await fetch(`${base}/uploads/${image}`)).status, 401); // screenshots need a session
  assert.equal((await lead.ok('GET', `/api/channels/${ch[2].id}/messages`)).messages.length, 2);
  await lead.ok('DELETE', `/api/messages/${message.id}`);
  assert.equal((await lead.ok('GET', `/api/channels/${ch[2].id}/messages`)).messages.length, 1);

  // reminders
  await mem.refused(403, 'POST', '/api/reminders', { title: 'x', fire_at: Date.now() + 1000 });
  await lead.ok('POST', '/api/reminders', { title: 'Set your defence', fire_at: Date.now() + 3600e3, repeat: 'daily' });
  assert.equal((await mem.ok('GET', '/api/reminders')).reminders.length, 1);

  // leaving and removal
  await lead.refused(400, 'POST', '/api/me/leave'); // the leader must hand over first
  await lead.ok('POST', `/api/members/${pendingId}/remove`);
  await mem.refused(401, 'GET', '/api/me'); // access is cut at once
  await anon.refused(401, 'POST', '/api/login', { username: 'Zinc80', password: 'password2' });
  ({ war } = await lead.ok('GET', '/api/war'));
  assert.equal(war.enemies[0].breaker, null);
  const back = new Client();
  const again = await back.ok('POST', '/api/register', { username: 'Zinc80', password: 'password9', code: (await lead.ok('POST', '/api/invites', {})).code });
  assert.equal(again.user.status, 'pending'); // a returning member is approved again
  const log = (await lead.ok('GET', '/api/audit')).entries.map((e) => e.action);
  assert.ok(log.includes('removed') && log.includes('approved'));

  // recruiting by name: a 6-digit code typed from the game chat, no approval, one tap when they leave
  const rec = await lead.ok('POST', '/api/invites', { name: 'Ngọcminh' });
  assert.match(rec.code, /^\d{6}$/);
  await lead.refused(409, 'POST', '/api/invites', { name: 'trainer' }); // already has an account
  assert.ok((await lead.ok('GET', '/api/roster')).roster.some((r) => r.name === 'Ngọcminh')); // joins the roster
  await anon.refused(403, 'POST', '/api/invite/check', { code: '000000' });
  const spaced = `${rec.code.slice(0, 3)} ${rec.code.slice(3)}`;
  assert.equal((await anon.ok('POST', '/api/invite/check', { code: spaced })).name, 'Ngọcminh');
  const ngoc = new Client();
  const joined = await ngoc.ok('POST', '/api/register', { username: 'ignored', password: 'password7', code: spaced, lang: 'vi' });
  assert.equal(joined.user.lang, 'vi'); // the language picked on the join screen
  assert.equal(joined.user.auto_translate, true);
  assert.equal((await lead.ok('GET', '/api/members')).members.find((m) => m.username === 'Ngọcminh').lang, 'vi');
  assert.equal(joined.user.username, 'Ngọcminh');
  assert.equal(joined.user.status, 'active'); // no waiting for an officer
  assert.deepEqual(joined.user.powers, []);
  await ngoc.ok('GET', '/api/help');
  await anon.refused(403, 'POST', '/api/invite/check', { code: rec.code }); // used

  // reset access: a new 24-hour code ends every session and sets a new password
  assert.ok(Math.abs(rec.expires_at - Date.now() - 24 * 3600e3) < 60e3); // named codes last 24 hours by default
  const rst = await lead.ok('POST', `/api/members/${(await lead.ok('GET', '/api/members')).members.find((m) => m.username === 'Ngọcminh').id}/reset-access`);
  assert.match(rst.code, /^\d{6}$/);
  await ngoc.refused(401, 'GET', '/api/me'); // signed out at once
  assert.deepEqual(await anon.ok('POST', '/api/invite/check', { code: rst.code }), { name: 'Ngọcminh', reset: true });
  await ngoc.refused(401, 'POST', '/api/login', { username: 'Ngọcminh', password: 'password7' }); // the old password is gone
  assert.equal((await ngoc.ok('POST', '/api/register', { username: 'x', password: 'password8', code: rst.code }, { 'X-Forwarded-For': '10.0.0.9' })).user.username, 'Ngọcminh');
  await ngoc.ok('GET', '/api/help');
  await anon.refused(403, 'POST', '/api/invite/check', { code: rst.code }); // used
  assert.ok(Math.abs(rst.expires_at - Date.now() - 24 * 3600e3) < 60e3);

  // one tap from the in-game list: a first code for a player with no account, a reset code for someone with one
  const rows = (await lead.ok('GET', '/api/roster')).roster;
  const trainerRow = rows.find((r) => !r.account);
  const tc = await lead.ok('POST', `/api/roster/${trainerRow.id}/code`);
  assert.match(tc.code, /^\d{6}$/);
  assert.equal(tc.name, trainerRow.name);
  assert.ok(!tc.reset);
  assert.deepEqual(await anon.ok('POST', '/api/invite/check', { code: tc.code }), { name: trainerRow.name, reset: false });
  const tc2 = await lead.ok('POST', `/api/roster/${trainerRow.id}/code`); // a second tap replaces the first code
  await anon.refused(403, 'POST', '/api/invite/check', { code: tc.code });
  await lead.ok('DELETE', `/api/invites/${(await lead.ok('GET', '/api/invites')).invites.find((i) => i.code === tc2.code).id}`);
  const ngocRow = rows.find((r) => r.name === 'Ngọcminh');
  const nc = await lead.ok('POST', `/api/roster/${ngocRow.id}/code`);
  assert.equal(nc.reset, true);
  await ngoc.refused(401, 'GET', '/api/me');
  await ngoc.ok('POST', '/api/register', { username: 'x', password: 'password9', code: nc.code }, { 'X-Forwarded-For': '10.0.0.10' });

  // roles & powers: the leader ticks what members may do
  await ngoc.refused(403, 'POST', '/api/invites', { name: 'Bob' });
  await ngoc.refused(403, 'PUT', '/api/powers', { table: { member: { recruit: true } } });
  const pt = await lead.ok('PUT', '/api/powers', { table: { member: { recruit: true } } });
  assert.equal(pt.table.member.recruit, true);
  assert.equal(pt.table.officer.war, true);
  assert.ok((await ngoc.ok('GET', '/api/me')).user.powers.includes('recruit'));
  const bob = await ngoc.ok('POST', '/api/invites', { name: 'Bob' });
  await ngoc.refused(403, 'POST', '/api/war', { opponent: 'X' }); // still no war power
  await lead.ok('PUT', '/api/powers', { table: { member: { recruit: false } } });
  await ngoc.refused(403, 'GET', '/api/invites');
  await lead.ok('PUT', '/api/powers', { table: { officer: { war: false } } });
  const ngocId = (await lead.ok('GET', '/api/members')).members.find((m) => m.username === 'Ngọcminh').id;
  await lead.ok('POST', `/api/members/${ngocId}/role`, { role: 'officer' });
  assert.ok(!(await ngoc.ok('GET', '/api/me')).user.powers.includes('war'));
  assert.ok((await ngoc.ok('GET', '/api/me')).user.powers.includes('departures'));
  await lead.ok('PUT', '/api/powers', { table: { officer: { war: true } } });

  // who is online: a member with the app open (live stream connected) shows as online to everyone
  const ctl = new AbortController();
  const stream = await fetch(`${base}/api/events`, { headers: { Cookie: ngoc.cookie }, signal: ctl.signal });
  const reader = stream.body.getReader();
  let sse = '';
  while (!sse.includes('event: presence')) sse += new TextDecoder().decode((await reader.read()).value);
  assert.ok(JSON.parse(sse.split('event: presence\ndata: ')[1].split('\n')[0]).online.includes(ngocId));
  const ngocMember = async () => (await lead.ok('GET', '/api/members')).members.find((m) => m.id === ngocId);
  assert.equal((await ngocMember()).online, true);
  ctl.abort();
  await new Promise((r) => setTimeout(r, 300));
  const gone = await ngocMember();
  assert.equal(gone.online, false);
  assert.ok(gone.last_online > Date.now() - 10e3); // "seen just now"

  // departures: off the roster, out of the app and their codes stop working, in one call
  ({ roster } = await ngoc.ok('GET', '/api/roster'));
  const rowOf = (n) => roster.find((r) => r.name === n).id;
  await ngoc.ok('POST', `/api/roster/${rowOf('Bob')}/left`);
  await anon.refused(403, 'POST', '/api/invite/check', { code: bob.code }); // Bob's code is revoked
  await ngoc.refused(403, 'POST', `/api/roster/${rowOf('Ngọcminh')}/left`); // an officer is removed by the leader only
  await ngoc.refused(403, 'POST', `/api/roster/${rowOf('Trainer')}/left`); // nor the leader
  const left = await lead.ok('POST', `/api/roster/${rowOf('Ngọcminh')}/left`);
  assert.equal(left.had_account, true);
  await ngoc.refused(401, 'GET', '/api/me');
  assert.ok(!(await lead.ok('GET', '/api/roster')).roster.some((r) => r.name === 'Ngọcminh'));
  assert.ok((await lead.ok('GET', '/api/audit')).entries.some((e) => e.action === 'left_guild'));

  console.log('All checks passed.');
}

let failed = false;
try { await run(); } catch (e) { failed = true; console.error(e); }
server.kill(); lt.close();
rmSync(dir, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
