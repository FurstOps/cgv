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
    [[1, 'Pour PvP', 53954932, 'Bombardier', 'Esprit Aqueux'], [2, 'PvP critique', 54348478, 'Bombardier', 'Esprit Aqueux'], [3, 'boss', 51443245, 'Plume Rapide', '']]);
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

  // chat, translation, screenshots
  const ch = (await mem.ok('GET', '/api/me')).channels;
  assert.deepEqual(ch.map((x) => x.slug), ['general', 'war', 'builds']);
  await mem.refused(400, 'POST', `/api/channels/${ch[2].id}/messages`, { body: '   ' });
  const { message } = await mem.ok('POST', `/api/channels/${ch[2].id}/messages`, { body: 'Which wingman for @Trainer build?' });
  await lead.ok('PATCH', '/api/me', { lang: 'fr' });
  assert.equal((await lead.ok('POST', `/api/messages/${message.id}/translate`)).text, '[fr] Which wingman for @Trainer build?');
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

  console.log('All checks passed.');
}

let failed = false;
try { await run(); } catch (e) { failed = true; console.error(e); }
server.kill(); lt.close();
rmSync(dir, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
