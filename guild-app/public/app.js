import { t, setLang, errorText, LANGS, uiLang, BRIEFS, brief } from './i18n.js';
import { portrait, avatar, meter, pips, ring, donut, bars, stat, glyph, titled, gemIcon, planetIcon, slug } from './visuals.js';
import { CHANGES, VERSION, itemText } from './changelog.js';
import { GEMS, GEM_CABINS, FIGHTERS, SKINS, PILOTS, DRONES, SENTINELS, MECHA_SOULS, COMBOS, RARITIES, ENGINES, rarityOf } from './catalog.js';

const TABS = ['home', 'help', 'events', 'builds', 'chat', 'guild'];
// The Events tab holds the three guild events of the game, one sub-tab each.
const EVENT_VIEWS = ['war', 'field', 'planets'];

// ---------- tiny helpers ----------
const $app = document.getElementById('app');
const state = { config: null, me: null, vapidKey: null, translate: false, channels: [], tab: 'home', eventsView: 'war', channel: 'general', members: [], pushOn: false };

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
  return el;
}

async function api(method, url, body) {
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: body instanceof Blob ? { 'Content-Type': body.type } : body ? { 'Content-Type': 'application/json' } : {},
      body: body instanceof Blob ? body : body ? JSON.stringify(body) : undefined,
    });
  } catch { throw Object.assign(new Error('network'), { code: 'network' }); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && state.me) { state.me = null; render(); }
    throw Object.assign(new Error(data.error), { code: data.error || String(res.status) });
  }
  return data;
}

let toastTimer;
function toast(text, bad = false) {
  const el = document.getElementById('toast');
  el.textContent = text;
  el.className = bad ? 'show bad' : 'show';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.className = ''), 3500);
}
// Runs an action and shows the server's reason if it fails.
const act = (fn) => async (ev) => {
  ev?.preventDefault?.();
  const btn = ev?.submitter || (ev?.currentTarget instanceof HTMLButtonElement ? ev.currentTarget : null);
  if (btn) btn.disabled = true;
  try { await fn(ev); } catch (e) { toast(errorText(e.code || 'generic'), true); } finally { if (btn) btn.disabled = false; }
};

const isOfficer = () => state.me.role === 'leader' || state.me.role === 'officer';
// Powers ticked by the leader on the Roles & powers screen (recruit, departures, roster, war, battle, chat, reminders).
const can = (power) => state.me.role === 'leader' || (state.me.powers || []).includes(power);
const fmtPower = (n) => (n >= 1e9 ? (n / 1e9).toFixed(2) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'K' : n ? String(n) : '?');
const fmtTime = (ms) => new Date(ms).toLocaleTimeString(uiLang, { hour: '2-digit', minute: '2-digit' });
const fmtDate = (ms) => new Date(ms).toLocaleString(uiLang, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const fmtLeft = (ms) => { const m = Math.max(1, Math.round((ms - Date.now()) / 60000)); return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`; };

// ---------- who is online ----------
// The server sends the ids of members who have the app open. Dots and labels update in place, without redrawing.
state.online = new Set();
state.seen = {}; // userId -> when we saw them go offline in this session
const isOnline = (uid) => state.online.has(uid);
const fmtAgo = (ms) => {
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) return t('ago_now');
  if (m < 60) return t('ago_min', { n: m });
  const hrs = Math.round(m / 60);
  return hrs < 48 ? t('ago_h', { n: hrs }) : t('ago_d', { n: Math.round(hrs / 24) });
};
const presenceText = (uid) => {
  if (isOnline(uid)) return t('online');
  const last = state.seen[uid] || state.members.find((m) => m.id === uid)?.last_online;
  return last ? t('seen_ago', { t: fmtAgo(last) }) : '';
};
// Avatar with a green dot while the member has the app open. uid may be missing (no account yet).
function liveAvatar(uid, name, opts) {
  const a = avatar(name, opts);
  if (uid) a.append(h('i', { class: `presence${isOnline(uid) ? ' on' : ''}`, 'data-presence': uid }));
  return a;
}
const presenceLabel = (uid) => h('small', { class: `presence-text${isOnline(uid) ? ' on' : ''}`, 'data-presence-text': uid }, presenceText(uid));
const onlineCount = () => h('span', { class: 'presence-count', 'data-online-count': '' }, t('n_online', { n: state.online.size }));
// Returns true when someone came online or went offline.
function setOnline(ids) {
  const next = new Set(ids);
  const changed = next.size !== state.online.size || [...next].some((id) => !state.online.has(id));
  for (const uid of state.online) if (!next.has(uid)) state.seen[uid] = Date.now();
  state.online = next;
  for (const el of document.querySelectorAll('[data-presence]')) el.classList.toggle('on', next.has(Number(el.dataset.presence)));
  for (const el of document.querySelectorAll('[data-presence-text]')) {
    const uid = Number(el.dataset.presenceText);
    el.textContent = presenceText(uid);
    el.classList.toggle('on', next.has(uid));
  }
  for (const el of document.querySelectorAll('[data-online-count]')) el.textContent = t('n_online', { n: next.size });
  return changed;
}
// Time left in a ring: "45m", "2h", "3h12".
const fmtShort = (ms) => { const m = Math.max(0, Math.round((ms - Date.now()) / 60000)); return m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? String(m % 60).padStart(2, '0') : ''}` : `${m}m`; };
const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();

function sheet(title, build) {
  const dlg = h('dialog', { class: 'sheet' });
  const close = () => { dlg.close(); dlg.remove(); };
  dlg.append(h('h2', {}, title), ...[build(close)].flat());
  // On phones the tap that opened the sheet can land a moment later on the backdrop: ignore that one.
  const openedAt = Date.now();
  dlg.addEventListener('click', (e) => { if (e.target === dlg && Date.now() - openedAt > 500) close(); });
  dlg.addEventListener('cancel', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
  return close;
}
const field = (label, input, hint) => h('label', { class: 'field' }, h('span', {}, label), input, hint && h('small', {}, hint));
const chips = (name, options, selected) =>
  h('div', { class: 'chips' }, options.map(([value, label]) =>
    h('label', { class: 'chip' }, h('input', { type: 'radio', name, value: String(value), checked: value === selected }), h('span', {}, label))));

// ---------- boot ----------
async function boot() {
  state.config = await api('GET', '/api/config');
  document.title = state.config.appName || 'Wing Fighter Guild';
  try { await loadMe(); } catch { state.me = null; }
  const [tab, sub] = parseHash();
  if (TABS.includes(tab)) state.tab = tab;
  routeSub(tab, sub);
  render();
  checkVersion(state.config.version);
  // Opened from the "new version" notification.
  if (location.hash === '#whatsnew') { if (state.me?.status === 'active') openWhatsNew(CHANGES.slice(0, 3)); history.replaceState(null, '', '#home'); }
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
    navigator.serviceWorker.addEventListener('message', (e) => { if (e.data?.go) { location.hash = e.data.go.replace(/^\/?#?/, ''); } });
  }
}
// War and Battle now live under Events; old links (#war, #battle, #battle/planets, saved notifications) still land there.
function parseHash() {
  const [tab, sub] = location.hash.slice(1).split('/');
  if (tab === 'war') return ['events', 'war'];
  if (tab === 'battle') return ['events', sub === 'planets' ? 'planets' : 'field'];
  return [tab, sub];
}
// #chat/war opens a channel, #events/planets opens the Planet War board.
function routeSub(tab, sub) {
  if (!sub) return;
  if (tab === 'events') state.eventsView = EVENT_VIEWS.includes(sub) ? sub : 'war';
  else if (tab === 'guild') state.guildView = sub === 'roles' ? 'roles' : 'main';
  else state.channel = sub;
}
async function loadMe() {
  const d = await api('GET', '/api/me');
  Object.assign(state, { me: d.user, vapidKey: d.vapidKey, translate: d.translate, channels: d.channels, reactions: d.reactions || [] });
  setLang(state.me.lang);
  // Times in notifications follow the member's phone time zone.
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (tz && state.me.status === 'active') api('PATCH', '/api/me', { tz }).catch(() => {});
}
window.addEventListener('hashchange', () => {
  if (location.hash === '#whatsnew') { if (state.me?.status === 'active') openWhatsNew(CHANGES.slice(0, 3)); history.replaceState(null, '', `#${state.tab}`); return; }
  const [tab, sub] = parseHash();
  if (!TABS.includes(tab)) return;
  routeSub(tab, sub);
  if (tab !== state.tab || sub) { state.tab = tab; if (state.me?.status === 'active') renderTab(); }
});

function render() {
  if (!state.me) { setLang((navigator.language || 'en').slice(0, 2)); return renderAuth(); }
  if (state.me.status !== 'active') return renderPending();
  renderShell();
  connectEvents();
  syncPush();
  showNewsOnce();
}

// ---------- sign in / join ----------
function renderAuth(mode, invite) {
  const linkCode = new URLSearchParams(location.search).get('invite') || '';
  const setup = state.config.needsSetup;
  mode = mode || (setup ? 'join' : 'code');
  const screen = (...kids) => $app.replaceChildren(h('main', { class: 'auth' },
    h('img', { class: 'crest', src: '/icons/icon-192.png', alt: '', width: 84, height: 84 }),
    h('h1', {}, state.config.guildName), ...kids));

  // The player's language, guessed from the phone and changeable here: the whole join flow,
  // the app and chat translation follow it.
  state.joinLang ||= LANGS[(navigator.language || 'en').slice(0, 2)] ? (navigator.language || 'en').slice(0, 2) : 'en';
  const langField = () => field(t('my_language'), h('select', { name: 'lang', onchange: (e) => { state.joinLang = e.target.value; setLang(state.joinLang); renderAuth(mode, invite); } },
    Object.entries(LANGS).map(([c, n]) => h('option', { value: c, selected: c === state.joinLang }, n))), t('join_lang_hint'));

  // Step 1 for a recruit: only the code an officer gave in the game chat.
  if (mode === 'code') {
    const input = h('input', { name: 'code', required: true, value: linkCode, autocomplete: 'one-time-code', inputMode: 'numeric', class: 'code-input', maxLength: 24, autocapitalize: 'characters' });
    screen(
      h('form', { class: 'auth-form', onsubmit: act(async () => {
        const code = input.value.trim();
        const { name } = await api('POST', '/api/invite/check', { code });
        renderAuth('join', { code, name });
      }) },
        langField(),
        field(t('join_code_label'), input, t('join_code_hint')),
        h('button', { class: 'btn primary', type: 'submit' }, t('next'))),
      h('button', { class: 'link', onclick: () => renderAuth('login') }, t('have_account')));
    if (!linkCode) setTimeout(() => input.focus(), 50);
    return;
  }
  // Step 2: with a code made for one recruit, the name is already known, only a password is left.
  const joining = mode === 'join';
  const named = joining && invite?.name;
  const form = h('form', { class: 'auth-form', onsubmit: act(async (e) => {
    const f = new FormData(e.target);
    const body = { username: named ? invite.name : f.get('username'), password: f.get('password'), code: invite?.code || f.get('code'), ...(joining && { lang: state.joinLang }) };
    await api('POST', joining ? '/api/register' : '/api/login', body);
    history.replaceState(null, '', '/');
    state.config = await api('GET', '/api/config');
    await loadMe();
    render();
  }) },
    joining && !invite && langField(),
    joining && !invite && field(setup ? t('setup_code') : t('invite_code'), h('input', { name: 'code', required: true, autocomplete: 'off', autocapitalize: 'characters' }), setup && t('setup_hint')),
    named ? h('p', { class: 'welcome' }, h('b', {}, t(invite.reset ? 'welcome_back' : 'welcome_name', { name: invite.name })), h('br'), h('small', { class: 'muted' }, t(invite.reset ? 'welcome_back_hint' : 'welcome_hint')))
      : field(t('username'), h('input', { name: 'username', required: true, maxLength: 32, autocomplete: 'username' }), joining && t('username_hint')),
    field(t('password'), h('input', { name: 'password', type: 'password', required: true, minLength: joining ? 8 : 1, autocomplete: joining ? 'new-password' : 'current-password' }), joining && t('password_hint')),
    h('button', { class: 'btn primary', type: 'submit' }, joining ? (setup ? t('create_guild') : named ? t('join_enter') : t('join')) : t('sign_in')),
  );
  screen(form, !setup && h('button', { class: 'link', onclick: () => renderAuth(joining ? 'login' : 'code') }, joining ? t('have_account') : t('have_invite')));
}

function renderPending() {
  $app.replaceChildren(h('main', { class: 'auth' },
    h('img', { class: 'crest', src: '/icons/icon-192.png', alt: '', width: 84, height: 84 }),
    h('h1', {}, t('pending_title')),
    h('p', { class: 'muted' }, t('pending_body')),
    h('button', { class: 'btn primary', onclick: act(async () => { await loadMe(); render(); }) }, t('check_again')),
    h('button', { class: 'link', onclick: signOut }, t('sign_out')),
  ));
}
const signOut = act(async () => {
  const sub = await currentSub();
  await api('POST', '/api/logout', { endpoint: sub?.endpoint });
  events?.close(); events = null;
  state.me = null;
  render();
});

// ---------- shell ----------
const ICONS = {
  home: 'M4 4h7v7H4V4Zm9 0h7v7h-7V4Zm-9 9h7v7H4v-7Zm9 0h7v7h-7v-7Z',
  help: 'M12 3 2 20h20L12 3Zm0 6v5m0 3v.5',
  war: 'm4 4 11 11m-3 3 4-4m1 1 3 3M20 4 9 15m3 3-4-4m-1 1-3 3',
  chat: 'M4 5h16v11H9l-5 4V5Z',
  battle: 'M5 21V4m0 0h11l-2 4 2 4H5',
  events: 'm4 4 11 11m-3 3 4-4m1 1 3 3M20 4 9 15m3 3-4-4m-1 1-3 3',
  builds: 'M12 2.5 10 9l-7 4.5V16l7-2 .6 4.5L8.5 20v1.5h7V20l-2.1-1.5.6-4.5 7 2v-2.5L14 9l-2-6.5Z',
  guild: 'M12 3 4 6v6c0 4.5 3.2 8 8 9 4.8-1 8-4.500 8-9V6l-8-3Z',
};
const icon = (name) => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', ICONS[name]);
  svg.append(p);
  return svg;
};
let $view;
const show = (...nodes) => $view.replaceChildren(...nodes.flat().filter(Boolean));
function renderShell() {
  $view = h('main', { class: 'view' });
  const nav = h('nav', { class: 'tabs' }, TABS.map((tab) =>
    h('a', { href: `#${tab}`, 'data-tab': tab, onclick: () => { state.tab = tab; renderTab(); } }, icon(tab), h('span', {}, t(`tab_${tab}`)), h('i', { class: 'dot' }))));
  $app.replaceChildren($view, nav);
  renderTab();
}
const badges = { home: false, help: false, events: false, builds: false, chat: false, guild: false };
function setBadge(tab, on) {
  badges[tab] = on && state.tab !== tab;
  document.querySelectorAll('.tabs a').forEach((a) => a.classList.toggle('has-news', badges[a.dataset.tab]));
}
function renderTab() {
  document.querySelectorAll('.tabs a').forEach((a) => a.classList.toggle('on', a.dataset.tab === state.tab));
  setBadge(state.tab, false);
  // Each event keeps its own artwork: war art for the guild war, battle art for the other two.
  $view.className = `view view-${state.tab}` + (state.tab === 'events' ? ` view-${state.eventsView === 'war' ? 'war' : 'battle'}` : '');
  ({ home: viewHome, help: viewHelp, events: viewEvents, builds: viewBuilds, chat: viewChat, guild: viewGuild })[state.tab]().catch((e) => toast(errorText(e.code || 'generic'), true));
}

// ---------- new versions ----------
// The server says which version it runs (on each live-updates connection and in /api/config). When it is newer
// than the code loaded in this phone, a banner offers to reload. After the reload, "What's new" sums up the changes.
function checkVersion(v) {
  if (!(v > VERSION) || document.querySelector('.update-bar')) return;
  const bar = h('div', { class: 'update-bar', role: 'status' },
    glyph('star', 'upd-ico'),
    h('span', { class: 'grow' }, h('b', {}, t('upd_ready', { v })), h('small', {}, t('upd_hint'))),
    h('button', { class: 'btn primary', onclick: async (e) => {
      e.currentTarget.disabled = true;
      try { await (await navigator.serviceWorker?.getRegistration())?.update(); } catch {}
      location.reload();
    } }, t('upd_now')));
  document.body.append(bar);
}
// A phone left in the background loses the live connection: ask again when the app comes back to the screen.
let versionAsked = 0;
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || Date.now() - versionAsked < 60000) return;
  versionAsked = Date.now();
  fetch('/api/config', { cache: 'no-store' }).then((r) => r.json()).then((c) => checkVersion(c.version)).catch(() => {});
});
// Shown once per version and per phone. A phone that never saw it gets the last versions (at most 3).
function showNewsOnce() {
  const seen = Number(localStorage.getItem('seenVersion')) || 0;
  if (seen >= VERSION) return;
  const news = CHANGES.filter((c) => c.v > seen).slice(0, 3);
  localStorage.setItem('seenVersion', String(VERSION));
  if (location.hash !== '#whatsnew' && news.length) openWhatsNew(news);
}
function openWhatsNew(entries) {
  localStorage.setItem('seenVersion', String(VERSION));
  sheet(t('wn_title'), (close) => [
    ...entries.map((c) => h('section', { class: 'wn-version' },
      h('h3', {}, t('wn_version', { v: c.v }), ' ', h('small', { class: 'muted' }, new Date(c.date + 'T12:00:00').toLocaleDateString(uiLang, { day: 'numeric', month: 'long', year: 'numeric' }))),
      h('ul', { class: 'wn-list' }, c.items.map((it) => h('li', {}, glyph(it.icon || 'star', 'wn-ico'), h('span', {}, itemText(it, uiLang))))))),
    h('button', { class: 'btn primary wide', onclick: close }, t('wn_ok')),
  ]);
}

// ---------- live updates ----------
let events;
function connectEvents() {
  if (events) return;
  events = new EventSource('/api/events');
  // The home screen sums up every tab, so any change redraws it (at most every 1.5 s).
  let homeTimer;
  const refreshHome = () => { if (state.tab !== 'home' || homeTimer) return; homeTimer = setTimeout(() => { homeTimer = null; if (state.tab === 'home' && !document.querySelector('dialog[open]')) renderTab(); }, 1500); };
  const refresh = (tab) => () => { if (state.tab === tab) renderTab(); else { setBadge(tab, true); refreshHome(); } };
  events.addEventListener('version', (e) => checkVersion(JSON.parse(e.data).v));
  events.addEventListener('help', refresh('help'));
  events.addEventListener('war', (e) => {
    const d = JSON.parse(e.data);
    if (d.reset) toast(t('board_reset', { n: d.round }));
    refresh('events')();
  });
  events.addEventListener('bf', (e) => {
    const d = JSON.parse(e.data);
    if (d.alert) toast(t('bf_alert_toast', { name: d.alert }), true);
    refresh('events')();
  });
  events.addEventListener('pw', (e) => {
    const d = JSON.parse(e.data);
    if (d.lost) toast(t('pw_lost_toast', { name: d.lost, level: d.level }), true);
    if (state.tab === 'events' && document.querySelector('dialog[open]')) return;
    refresh('events')();
  });
  events.addEventListener('setups', () => { if (state.tab === 'builds' && state.buildsView !== 'catalog' && !document.querySelector('dialog[open]')) renderTab(); });
  events.addEventListener('presence', (e) => { if (setOnline(JSON.parse(e.data).online)) refreshHome(); });
  events.addEventListener('members', () => { if (state.tab === 'guild') renderTab(); refreshHome(); });
  events.addEventListener('powers', async () => { await loadMe(); renderTab(); });
  events.addEventListener('reminders', () => { if (state.tab === 'guild') renderTab(); refreshHome(); });
  events.addEventListener('message', (e) => { onMessage(JSON.parse(e.data)); refreshHome(); });
  events.addEventListener('message_deleted', (e) => document.querySelector(`[data-msg="${JSON.parse(e.data).id}"]`)?.remove());
  events.addEventListener('reaction', (e) => { const d = JSON.parse(e.data); document.querySelector(`[data-msg="${d.id}"]`)?.setReactions?.(d.reactions); });
  events.addEventListener('pins', (e) => { if (state.tab === 'chat' && JSON.parse(e.data).channel_id === chan().id) refreshPins?.(); });
  events.addEventListener('chat_rules', () => { if (state.tab === 'chat') renderTab(); });
  // If the stream drops for good (removed from the guild, session ended), fall back to the sign-in screen.
  events.onerror = async () => { try { await api('GET', '/api/me'); } catch { /* handled by api() */ } };
  document.addEventListener('visibilitychange', () => { if (!document.hidden && state.me?.status === 'active') renderTab(); });
}

// ---------- home ----------
// One screen to see where the guild stands: what needs you now, then one tile per part of the app.
// Every tile opens its tab. Tones: gold = something for you to do, bad = alarm, cyan = going on, idle = nothing.
const chatSeen = () => { try { return JSON.parse(localStorage.chatSeen || '{}'); } catch { return {}; } };
function markSeen(chId, msgId) {
  if (!msgId) return;
  const s = chatSeen();
  if ((s[chId] || 0) >= msgId) return;
  s[chId] = msgId;
  localStorage.chatSeen = JSON.stringify(s);
}
const fmtIn = (ms) => (ms > Date.now() ? t('hm_in', { t: fmtLeft(ms) }) : t('hm_now'));

function homeTile({ href, art, ico, title, tone = 'idle', big, label, lines = [], side }) {
  return h('a', { class: `hm-tile hm-${tone}${art ? ` hm-art hm-art-${art}` : ''}`, href },
    h('div', { class: 'hm-head' }, glyph(ico, 'hm-ico'), h('span', {}, title), h('i', { class: 'hm-go', 'aria-hidden': 'true' }, '›')),
    h('div', { class: 'hm-body' },
      h('div', { class: 'hm-main' },
        big != null ? h('b', { class: 'hm-big' }, String(big)) : null,
        label ? h('small', { class: 'hm-label' }, label) : null),
      side || null),
    lines.filter(Boolean).map((l) => h('p', { class: 'hm-line' }, l)));
}

async function viewHome() {
  const get = (url) => api('GET', url).catch(() => null);
  const seenQ = Object.entries(chatSeen()).map(([c, m]) => `${c}:${m}`).join(',');
  const [help, warR, bfR, pwR, chat, members, rem, setups] = await Promise.all([
    get('/api/help'), get('/api/war'), get('/api/bf'), get('/api/pw'), get(`/api/chat/summary?seen=${seenQ}`),
    loadMembers().catch(() => null), get('/api/reminders'), get('/api/setups')]);
  if (state.tab !== 'home') return;
  const me = state.me.id;
  const todo = [];   // [text, href, tone]
  const tiles = [];

  // Help calls
  if (help) {
    const { requests, max } = help;
    const others = requests.filter((r) => r.user_id !== me);
    const canJoin = others.filter((r) => r.helpers.length < max && !r.helpers.some((x) => x.id === me));
    const going = others.filter((r) => r.helpers.some((x) => x.id === me));
    const mine = requests.find((r) => r.user_id === me);
    const soon = [...requests].sort((a, b) => a.expires_at - b.expires_at)[0];
    if (canJoin.length) todo.push([t('hm_todo_help', { n: canJoin.length }), '#help', 'gold']);
    tiles.push(homeTile({
      href: '#help', art: 'hunt', ico: 'alarm', title: t('tab_help'),
      tone: canJoin.length ? 'gold' : requests.length ? 'cyan' : 'idle',
      big: requests.length, label: t('vs_open_calls'),
      side: soon ? ring(soon.created_at, soon.expires_at, fmtShort(soon.expires_at), { size: 48 }) : null,
      lines: [
        requests.length && t('hm_free', { n: requests.reduce((n, r) => n + max - r.helpers.length, 0) }),
        mine && t('hm_my_call', { n: mine.helpers.length, max }),
        going.length && t('hm_going', { n: going.length }),
        !requests.length && t('no_calls'),
      ],
    }));
  }

  // Guild war
  if (warR) {
    const war = warR.war;
    if (!war) tiles.push(homeTile({ href: '#events/war', art: 'war', ico: 'sword', title: t('tab_war'), lines: [t('hm_no_war')] }));
    else {
      const total = war.enemies.length, down = war.enemies.filter((e) => e.state === 'defeated').length;
      const plan = war.plan;
      const mineF = plan?.fighters.find((f) => f.user_id === me);
      const myAtt = mineF ? plan.attacks.filter((a) => a.roster_id === mineF.id) : [];
      const planned = myAtt.filter((a) => a.status === 'planned').length;
      if (planned) todo.push([t('hm_todo_attacks', { n: planned }), '#events/war', 'bad']);
      tiles.push(homeTile({
        href: '#events/war', art: 'war', ico: 'sword', title: t('tab_war'), tone: planned ? 'bad' : 'cyan',
        big: `${down}/${total}`, label: t('hm_enemies_down'),
        side: total ? meter(down, total, { tone: 'ok', label: t('hm_enemies_down') }) : null,
        lines: [
          t('hm_vs', { name: war.opponent }),
          mineF && t('hm_my_attacks', { done: myAtt.length - planned, n: myAtt.length, max: plan.per_day }),
          plan?.next_reset && t('hm_reset', { t: fmtLeft(plan.next_reset) }),
        ],
      }));
    }
  }

  // Hyper Battlefield
  if (bfR) {
    const b = bfR.battle;
    if (!b) tiles.push(homeTile({ href: '#events/field', art: 'battle', ico: 'flag', title: t('hm_t_field'), lines: [t('hm_no_battle')] }));
    else {
      const attacked = b.objectives.filter((o) => o.alert_live);
      const answer = b.rsvp.mine;
      const n = b.rsvp.yes.length + b.rsvp.no.length + b.rsvp.none.length;
      if (attacked.length) todo.push([t('hm_todo_attacked', { name: attacked[0].name }), '#events/field', 'bad']);
      if (!answer) todo.push([t('hm_todo_rsvp'), '#events/field', 'gold']);
      const post = b.objectives.find((o) => o.id === b.my_post);
      tiles.push(homeTile({
        href: '#events/field', art: 'battle', ico: 'flag', title: t('hm_t_field'),
        tone: attacked.length ? 'bad' : !answer ? 'gold' : 'cyan',
        big: b.rsvp.yes.length, label: t('hm_in_battle', { n }),
        side: meter(b.rsvp.yes.length, n || 1, { tone: 'ok' }),
        lines: [
          b.title,
          b.starts_at && fmtIn(b.starts_at),
          answer ? t(answer === 'yes' ? 'hm_rsvp_yes' : 'hm_rsvp_no') : null,
          post && t('hm_post', { name: post.name }),
        ],
      }));
    }
  }

  // Planet War
  if (pwR) {
    const e = pwR.event;
    if (!e) tiles.push(homeTile({ href: '#events/planets', art: 'planet', ico: 'planet', title: t('hm_t_planets'), lines: [t('hm_no_pw')] }));
    else {
      const open = e.losses.filter((l) => !l.retake_by);
      const rank = e.scores.findIndex((s) => s.ours) + 1;
      if (open.length) todo.push([t('hm_todo_retake', { n: open.length }), '#events/planets', 'bad']);
      if (!e.mine) todo.push([t('hm_todo_occupy'), '#events/planets', 'gold']);
      tiles.push(homeTile({
        href: '#events/planets', art: 'planet', ico: 'planet', title: t('hm_t_planets'),
        tone: open.length ? 'bad' : !e.mine ? 'gold' : 'cyan',
        big: e.holding.length, label: t('hm_holding'),
        side: e.mine ? ring(e.mine.started_at, e.mine.ends_at, fmtShort(e.mine.ends_at), { size: 48 }) : planetIcon(1, 42),
        lines: [
          e.mine ? t('hm_my_planet', { level: e.mine.level }) : t('hm_no_planet'),
          rank ? t('hm_rank', { n: rank, total: e.scores.length }) : null,
          open.length ? t('hm_losses', { n: open.length }) : null,
        ],
      }));
    }
  }

  // Chat
  if (chat) {
    for (const c of chat.channels) if (c.last && !(c.id in chatSeen())) markSeen(c.id, c.last.id);
    const unread = chat.channels.reduce((s, c) => s + c.unread, 0);
    const latest = chat.channels.filter((c) => c.last).sort((a, b) => b.last.id - a.last.id)[0];
    const target = chat.channels.find((c) => c.unread) || latest;
    tiles.push(homeTile({
      href: target ? `#chat/${target.slug}` : '#chat', ico: 'chat', title: t('tab_chat'),
      tone: unread ? 'cyan' : 'idle', big: unread, label: t('hm_unread'),
      lines: [
        latest && h('span', { class: 'hm-quote' }, avatar(latest.last.username, { size: 's' }),
          h('span', {}, h('b', {}, latest.last.username), ` · ${t(`ch_${latest.slug}`)}`, h('br'), latest.last.body || (latest.last.image ? '📷' : ''))),
        latest && h('small', { class: 'muted' }, fmtDate(latest.last.created_at)),
        !latest && t('hm_no_msg'),
      ],
    }));
  }

  // Guild
  if (members) {
    const active = members.filter((m) => m.status === 'active');
    const pending = members.filter((m) => m.status === 'pending');
    const others = active.filter((m) => m.id !== me && isOnline(m.id));
    const next = rem?.reminders?.[0];
    if (pending.length && can('recruit')) todo.push([t('hm_todo_pending', { n: pending.length }), '#guild', 'gold']);
    tiles.push(homeTile({
      href: '#guild', ico: 'users', title: t('tab_guild'), tone: pending.length && can('recruit') ? 'gold' : 'idle',
      big: active.length, label: t('hm_members'),
      side: meter(active.filter((m) => m.has_push).length, active.length || 1, { tone: 'cyan', label: t('hm_push') }),
      lines: [
        others.length
          ? h('span', { class: 'hm-online' }, h('span', { class: 'avatar-row' }, others.slice(0, 6).map((m) => liveAvatar(m.id, m.username, { size: 's' }))), onlineCount())
          : h('span', { class: 'muted' }, t('hm_online_none')),
        pending.length && can('recruit') ? t('hm_pending', { n: pending.length }) : null,
        next ? t('hm_next_reminder', { title: next.title, when: fmtDate(next.fire_at) }) : null,
      ],
    }));
  }

  // Builds
  if (setups) {
    const mine = setups.members.find((m) => m.id === me);
    const n = mine?.setups.length || 0;
    const best = Math.max(0, ...(mine?.setups || []).map((s) => s.power || 0));
    tiles.push(homeTile({
      href: '#builds', ico: 'star', title: t('tab_builds'), tone: n ? 'idle' : 'gold',
      big: `${n}/${setups.slots}`, label: t('hm_formations'),
      side: pips(n, setups.slots, 'ok'),
      lines: [best ? t('hm_best', { p: fmtPower(best) }) : t('hm_no_setup')],
    }));
  }

  const order = { bad: 0, gold: 1 };
  todo.sort((a, b) => (order[a[2]] ?? 2) - (order[b[2]] ?? 2));
  show(
    h('header', { class: 'hm-hello' },
      avatar(state.me.username, { role: state.me.role }),
      h('div', {}, h('h1', {}, t('hm_hello', { name: state.me.username })), h('small', { class: 'muted' }, state.config.guildName))),
    h('section', { class: 'hm-todo' },
      h('h2', {}, titled('bolt', t('hm_for_you'))),
      todo.length
        ? h('ul', {}, todo.map(([text, href, tone]) => h('li', {}, h('a', { href, class: `hm-todo-${tone}` }, glyph(tone === 'bad' ? 'alarm' : 'bolt'), h('span', {}, text), h('i', { 'aria-hidden': 'true' }, '›')))))
        : h('p', { class: 'muted' }, glyph('check', 'hm-ok'), t('hm_all_clear'))),
    h('div', { class: 'hm-grid' }, tiles),
  );
}

// ---------- help ----------
async function viewHelp() {
  const { requests, max } = await api('GET', '/api/help');
  if (state.tab !== 'help') return;
  // A real game button (raised, pressable), with what it does written under it.
  const callBtn = h('div', { class: 'call-wrap' },
    h('button', { class: 'call', onclick: openCallSheet, 'aria-describedby': 'call-hint' },
      h('span', { class: 'call-ico' }, glyph('alarm')), h('span', { class: 'call-label' }, t('call_help')), glyph('chevron', 'call-go')),
    h('p', { class: 'call-hint', id: 'call-hint' }, t('call_help_sub')));
  const list = requests.length
    ? requests.map((r) => {
      const mine = r.user_id === state.me.id;
      const joined = r.helpers.some((x) => x.id === state.me.id);
      const full = r.helpers.length >= max;
      return h('article', { class: `card request${mine ? ' mine' : ''}` },
        h('div', { class: 'request-head' },
          lootIcon(r.kind, r.level),
          h('div', { class: 'grow' },
            h('h3', {}, mine ? t('your_call') : r.username),
            h('p', { class: 'loot-line' }, `${t(`loot_${r.kind}`)} · ${t('level_n', { n: r.level })}`),
            h('p', { class: 'muted' }, [r.note, t('expires_in', { t: fmtLeft(r.expires_at) })].filter(Boolean).join(', '))),
          ring(r.created_at, r.expires_at, fmtShort(r.expires_at), { size: 52 }),
        ),
        h('div', { class: 'slots' }, Array.from({ length: max }, (_, i) =>
          h('span', { class: r.helpers[i] ? 'slot filled' : 'slot' }, r.helpers[i] ? [avatar(r.helpers[i].username, { size: 's' }), r.helpers[i].username] : glyph('users')))),
        h('div', { class: 'row' },
          h('span', { class: 'muted grow' }, t('helpers', { n: r.helpers.length, max })),
          mine || isOfficer() ? h('button', { class: 'btn quiet', onclick: act(() => api('POST', `/api/help/${r.id}/close`)) }, t('close_call')) : null,
          !mine && (joined
            ? h('button', { class: 'btn', onclick: act(() => api('POST', `/api/help/${r.id}/leave`)) }, t('cancel_coming'))
            : h('button', { class: 'btn primary', disabled: full, onclick: act(() => api('POST', `/api/help/${r.id}/join`)) }, full ? t('full') : t('im_coming'))),
        ));
    })
    : h('p', { class: 'empty' }, t('no_calls'));
  const helping = requests.reduce((n, r) => n + r.helpers.length, 0);
  const summary = requests.length ? h('div', { class: 'stats' },
    stat(requests.length, t('vs_open_calls'), 'alarm', 'gold'),
    stat(helping, t('vs_helpers_on_way'), 'users', 'ok'),
    stat(requests.length * max - helping, t('vs_free_slots'), 'target', 'cyan')) : null;
  show(callBtn, summary, h('h2', {}, titled('flag', t('open_calls'))), list);
}
// What a loot container can hold in the pillage screen. Keep in sync with LOOT_KINDS in server/index.js.
const LOOT_KINDS = ['nano', 'stars', 'alloy', 'pilot', 'exp', 'badge', 'manual', 'fighter', 'module', 'diamond', 'other'];
const lootIcon = (kind, level) => h('span', { class: `loot loot-${kind}` },
  kind === 'other' ? h('span', { class: 'loot-q' }, '?') : h('img', { src: `/icons/loot/${kind}.webp`, alt: '' }),
  level ? h('span', { class: 'loot-level' }, String(level)) : null);
const lootPicker = (selected) =>
  h('div', { class: 'loot-picker' }, LOOT_KINDS.map((kind) =>
    h('label', { class: 'loot-choice' },
      h('input', { type: 'radio', name: 'kind', value: kind, checked: kind === selected, required: true }),
      h('span', {}, lootIcon(kind), h('small', {}, t(`loot_${kind}`))))));

function openCallSheet() {
  sheet(t('call_help'), (close) => h('form', { onsubmit: act(async (e) => {
    const f = new FormData(e.target);
    await api('POST', '/api/help', { kind: f.get('kind'), level: Number(f.get('level')), minutes: Number(f.get('minutes')), note: f.get('note') });
    close();
  }) },
    h('div', { class: 'field' }, h('span', {}, t('loot_kind')), lootPicker(LOOT_KINDS.includes(localStorage.lastKind) ? localStorage.lastKind : null)),
    h('div', { class: 'field' }, h('span', {}, t('resource_level')), chips('level', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => [n, String(n)]), Number(localStorage.lastLevel) || 4)),
    h('div', { class: 'field' }, h('span', {}, t('keep_open')), chips('minutes', [15, 30, 60, 120].map((n) => [n, t('minutes', { n })]), 30)),
    field(t('note_optional'), h('input', { name: 'note', maxLength: 80, placeholder: t('note_ph') })),
    h('button', { class: 'btn primary wide', type: 'submit', onclick: (e) => { const f = new FormData(e.target.form); localStorage.lastLevel = f.get('level'); if (f.get('kind')) localStorage.lastKind = f.get('kind'); } }, t('send_call')),
  ));
}

// ---------- war ----------
async function loadMembers() {
  state.members = (await api('GET', '/api/members')).members;
  return state.members;
}
async function viewWar(nav) {
  const [{ war }] = await Promise.all([api('GET', '/api/war'), loadMembers()]);
  if (state.tab !== 'events' || state.eventsView !== 'war') return;
  if (!war) {
    return show(nav,
      h('p', { class: 'empty' }, t('no_war'), can('war') ? ' ' + t('no_war_officer') : ''),
      can('war') && h('form', { class: 'card', onsubmit: act((e) => api('POST', '/api/war', { opponent: new FormData(e.target).get('opponent') })) },
        field(t('opponent'), h('input', { name: 'opponent', required: true, maxLength: 60 })),
        h('button', { class: 'btn primary wide', type: 'submit' }, t('start_war'))),
    );
  }
  const me = state.me.id;
  const patch = (id, body) => act(() => api('PATCH', `/api/enemies/${id}`, body));
  const up = war.enemies.filter((e) => e.state === 'alive');

  const todo = [];
  for (const e of up) {
    if (e.breaker_id === me && e.item !== 'down' && e.item !== 'none') todo.push([e, t('do_drop', { name: e.name }), 'mark_item_down', { item: 'down' }, false]);
    if (e.finisher_id === me) {
      const ready = e.item === 'down' || e.item === 'none';
      const text = ready ? t(e.item === 'down' ? 'do_finish_go' : 'do_finish', { name: e.name }) : t('do_finish_wait', { name: e.name });
      todo.push([e, text, 'mark_defeated', { state: 'defeated' }, ready]);
    }
  }

  // Attacks an officer drew for me on the war plan.
  const plan = war.plan;
  const myFighter = plan.fighters.find((f) => f.user_id === me);
  for (const a of plan.attacks) {
    if (!myFighter || a.roster_id !== myFighter.id || a.status !== 'planned') continue;
    const ix = [...war.enemies].sort(byPos).findIndex((e) => e.id === a.enemy_id);
    todo.push([{ power: war.enemies.find((e) => e.id === a.enemy_id)?.power || 0 }, t('do_attack', { name: ix >= 0 ? foeLabel([...war.enemies].sort(byPos)[ix], ix) : '?' }), 'attack_done', null, true, a.id]);
  }

  const slot = (e, key, label) => {
    const uid = e[`${key}_id`];
    const name = e[key];
    const done = key === 'breaker' ? e.item === 'down' || e.item === 'none' : e.state === 'defeated';
    return h('div', { class: `slot-box${done ? ' done' : ''}${uid === me ? ' me' : ''}` },
      h('span', { class: 'slot-label' }, glyph(done ? 'check' : key === 'breaker' ? 'target' : 'skull'), label, key === 'breaker' ? h('em', {}, ' ' + t(`item_${e.item}`)) : null),
      h('span', { class: uid ? 'slot-name' : 'slot-name free' }, uid ? avatar(name, { size: 's' }) : null, name || t('free')),
      e.state === 'alive' && !uid && h('button', { class: 'link', onclick: patch(e.id, { [`${key}_id`]: me }) }, t('take')),
      e.state === 'alive' && uid === me && h('button', { class: 'link', onclick: patch(e.id, { [`${key}_id`]: null }) }, t('give_back')),
    );
  };
  const maxPower = Math.max(1, ...war.enemies.map((e) => e.power || 0));
  const row = (e) => h('article', { class: `card enemy ${e.state}` },
    h('div', { class: 'enemy-head' },
      avatar(e.name || '?', { tone: e.state === 'defeated' ? 'dead' : 'enemy' }),
      h('div', { class: 'grow' },
        h('h3', {}, e.name || fmtPower(e.power)),
        meter(e.power || 0, maxPower, { tone: e.state === 'defeated' ? 'muted' : 'bad', label: t('power') })),
      e.state === 'defeated' && h('span', { class: 'tag' }, glyph('skull'), t('defeated')),
      h('span', { class: 'power' }, fmtPower(e.power))),
    e.note && h('p', { class: 'muted' }, e.note),
    h('div', { class: 'track' }, slot(e, 'breaker', t('item')), slot(e, 'finisher', t('kill'))),
    h('div', { class: 'row' },
      e.state === 'alive' && e.item !== 'down' && h('button', { class: 'btn', onclick: patch(e.id, { item: 'down' }) }, t('mark_item_down')),
      e.state === 'alive' && h('button', { class: 'btn danger', onclick: patch(e.id, { state: 'defeated' }) }, t('mark_defeated')),
      e.state === 'defeated' && h('button', { class: 'btn', onclick: patch(e.id, { state: 'alive', item: 'unknown' }) }, t('mark_alive')),
      h('span', { class: 'grow' }),
      can('war') && h('button', { class: 'btn quiet', onclick: () => openEnemySheet(e) }, t('edit'))),
  );

  show(nav,
    h('header', { class: 'war-head' },
      h('p', { class: 'muted' }, t('round_n', { n: war.round })),
      h('h1', {}, t('versus', { name: war.opponent })),
      war.enemies.length ? h('div', { class: 'war-progress' },
        h('div', { class: 'row' }, h('span', { class: 'grow' }, t('vs_war_progress', { n: war.enemies.length - up.length, total: war.enemies.length })),
          h('b', {}, `${Math.round(((war.enemies.length - up.length) / war.enemies.length) * 100)}%`)),
        pips(war.enemies.length - up.length, war.enemies.length, 'ok'),
        h('div', { class: 'stats' },
          stat(up.length, t('vs_still_up'), 'target', 'bad'),
          stat(up.filter((e) => e.item === 'down' || e.item === 'none').length, t('vs_items_down'), 'bolt', 'gold'),
          stat(up.filter((e) => !e.breaker_id || !e.finisher_id).length, t('vs_need_players'), 'users', 'cyan'))) : null),
    h('section', { class: 'brief' },
      h('h2', {}, titled('flag', t('brief'))),
      h('p', { class: war.brief ? 'brief-text' : 'muted' }, war.brief || t('brief_empty')),
      can('war') && h('button', { class: 'link', onclick: () => openBriefSheet(war) }, t('edit_brief'))),
    todo.length ? h('section', { class: 'todo' }, h('h2', {}, titled('target', t('my_targets'))), todo.map(([e, text, label, body, ready, attackId]) =>
      h('div', { class: `todo-item${ready ? ' ready' : ''}` }, h('span', { class: 'grow' }, text, h('small', {}, ' ' + fmtPower(e.power))),
        h('button', { class: 'btn', onclick: attackId ? act(() => api('PATCH', `/api/attacks/${attackId}`, { status: 'done' })) : patch(e.id, body) }, t(label))))) : null,
    warBoard(war),
    war.enemies.length ? h('details', { class: 'enemy-details' },
      h('summary', {}, titled('sword', t('enemies')), ' ', h('span', { class: 'muted' }, t('enemies_left', { n: up.length, total: war.enemies.length }))),
      [...war.enemies].sort(byPos).map(row)) : null,
    can('war') && h('div', { class: 'officer-tools' },
      h('button', { class: 'btn wide', onclick: () => openAddEnemies(war) }, t('add_enemies')),
      h('button', { class: 'btn wide', onclick: act(async () => { if (confirm(t('reset_confirm'))) await api('POST', `/api/war/${war.id}/reset`); }) }, t('reset_board')),
      h('button', { class: 'btn quiet wide', onclick: act(async () => { if (confirm(t('end_confirm'))) await api('POST', `/api/war/${war.id}/end`); }) }, t('end_war'))),
  );
}
// ---------- war grid: the two formations face to face ----------
// Rows of 5, like the game's war screen; a short last row is centred, so it sits offset from the rows above.
// Officers work in two modes, chosen with one tap:
//   Place:   drag a fighter onto another square to swap them (so the grid matches the game), tap an enemy to type its power.
//   Targets: slide from one of our fighters to an enemy to plan an attack (8 a day each).
const ROW = 5;
const rowsOf = (list) => Array.from({ length: Math.ceil(list.length / ROW) }, (_, i) => list.slice(i * ROW, i * ROW + ROW));
const SVGNS = 'http://www.w3.org/2000/svg';
const svgEl = (tag, attrs) => { const el = document.createElementNS(SVGNS, tag); for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v); return el; };
const shortName = (s) => (s.length > 11 ? s.slice(0, 10) + '…' : s);
const byPos = (a, b) => (a.pos ?? 1e9) - (b.pos ?? 1e9) || a.id - b.id;
// What identifies an enemy: its power, its name only if someone typed one.
const foeLabel = (e, i) => e.name || `#${i + 1} ${e.power ? fmtPower(e.power) : '?'}`;

function warBoard(war) {
  const { plan } = war;
  const officer = can('war');
  const me = state.me.id;
  const mine = plan.fighters.find((f) => f.user_id === me);
  const enemies = [...war.enemies].sort(byPos);
  const fighters = plan.fighters; // already in grid order
  const missing = enemies.filter((e) => !e.power).length;
  if (officer && !state.wbMode) state.wbMode = missing || !enemies.length ? 'place' : 'target';
  const mode = officer ? state.wbMode : 'view';
  if (state.wbSel && !fighters.some((f) => f.id === state.wbSel)) state.wbSel = null;
  const sel = mode === 'place' ? null : state.wbSel ?? (officer ? null : mine?.id ?? null);
  const used = new Map(), incoming = new Map();
  for (const a of plan.attacks) {
    used.set(a.roster_id, (used.get(a.roster_id) || 0) + 1);
    if (a.status === 'planned') incoming.set(a.enemy_id, (incoming.get(a.enemy_id) || 0) + 1);
  }
  const grab = mode === 'place' || (mode === 'target' && fighters.length && enemies.length);

  const enemyCell = (e, i) => h('div', { class: `wb-cell wb-enemy ${e.state}${e.power ? '' : ' empty'}${grab ? ' grab' : ''}`, 'data-enemy': e.id },
    h('span', { class: 'wb-slot' }, String(i + 1)),
    h('strong', { class: 'wb-power' }, e.power ? fmtPower(e.power) : mode === 'place' ? '+' : '?'),
    h('b', {}, e.name ? shortName(e.name) : mode === 'place' && !e.power ? t('wb_type_power') : '\u00a0'),
    incoming.get(e.id) && mode !== 'place' ? h('i', { class: 'wb-count' }, `×${incoming.get(e.id)}`) : null);
  const fighterCell = (f) => {
    const n = used.get(f.id) || 0;
    return h('div', {
      class: `wb-cell wb-ours${f.id === sel ? ' sel' : ''}${f.id === mine?.id ? ' me' : ''}${n >= plan.per_day ? ' full' : ''}${grab ? ' grab' : ''}`,
      'data-fighter': f.id,
    },
      avatar(f.name, { role: f.game_role }),
      h('b', {}, shortName(f.name)),
      h('small', {}, fmtPower(f.power)),
      mode !== 'place' && h('span', { class: 'wb-ammo', title: t('wb_attacks_used', { n, max: plan.per_day }) },
        Array.from({ length: plan.per_day }, (_, i) => h('i', { class: i < n ? 'on' : '' }))));
  };
  const addCell = mode === 'place' && enemies.length < plan.max_fighters
    && h('button', { class: 'wb-cell wb-add', type: 'button', 'aria-label': t('wb_add_slot'), onclick: act(() => api('POST', `/api/war/${war.id}/slots`, { count: enemies.length + 1 })) }, h('strong', {}, '+'), h('b', {}, t('wb_add_slot')));
  const side = (cls, cells) => h('div', { class: `wb-side ${cls}` }, rowsOf(cells).map((r) => h('div', { class: 'wb-row' }, r)));

  const svg = svgEl('svg', { class: 'wb-lines', 'aria-hidden': 'true' });
  const board = h('div', { class: `wb wb-${mode}` },
    side('theirs', [...enemies.map(enemyCell), addCell].filter(Boolean)),
    h('div', { class: 'wb-space' }, h('span', {}, t('versus', { name: war.opponent }))),
    side('ours', fighters.map(fighterCell)),
    svg);

  // Lines, drawn once the cells are laid out and again when the screen turns. Hidden while placing.
  const centre = (el, edge) => {
    const b = board.getBoundingClientRect(), r = el.getBoundingClientRect();
    return [r.left - b.left + r.width / 2, edge === 'top' ? r.top - b.top + 6 : r.bottom - b.top - 6];
  };
  const drawLines = () => {
    if (!board.isConnected) return window.removeEventListener('resize', drawLines);
    svg.replaceChildren();
    if (mode === 'place') return;
    const pairs = new Map();
    for (const a of plan.attacks) {
      const k = `${a.roster_id}:${a.enemy_id}`;
      const p = pairs.get(k) || { ...a, n: 0, done: 0 };
      p.n++; if (a.status === 'done') p.done++;
      pairs.set(k, p);
    }
    for (const p of pairs.values()) {
      const from = board.querySelector(`[data-fighter="${p.roster_id}"]`), to = board.querySelector(`[data-enemy="${p.enemy_id}"]`);
      if (!from || !to) continue;
      const [x1, y1] = centre(from, 'top'), [x2, y2] = centre(to, 'bottom');
      const dim = sel && p.roster_id !== sel;
      const cls = `wb-line${p.done === p.n ? ' done' : ''}${dim ? ' dim' : ''}`;
      svg.append(svgEl('line', { x1, y1, x2, y2, class: cls }), svgEl('circle', { cx: x2, cy: y2, r: 4, class: cls }));
      if (p.n > 1 && !dim) {
        const g = svgEl('text', { x: (x1 + x2) / 2, y: (y1 + y2) / 2, class: 'wb-times' });
        g.textContent = `×${p.n}`;
        svg.append(g);
      }
    }
  };
  requestAnimationFrame(drawLines);
  window.addEventListener('resize', drawLines);

  const select = (id) => { state.wbSel = state.wbSel === id ? null : id; renderTab(); };
  const cellAt = (x, y, sel) => { const c = document.elementFromPoint(x, y)?.closest(sel); return c && board.contains(c) ? c : null; };
  const clearHover = () => board.querySelectorAll('.wb-cell.hover').forEach((c) => c.classList.remove('hover'));
  let drag = null;

  board.addEventListener('pointerdown', (ev) => {
    const cell = ev.target.closest('[data-fighter],[data-enemy]');
    if (!cell) return;
    if (!grab) { if (cell.dataset.fighter) select(Number(cell.dataset.fighter)); return; }
    ev.preventDefault();
    board.setPointerCapture(ev.pointerId);
    drag = { cell, x0: ev.clientX, y0: ev.clientY, moved: false };
    if (mode === 'target') {
      const [x, y] = centre(cell, cell.dataset.fighter ? 'top' : 'bottom');
      drag.line = svgEl('line', { x1: x, y1: y, x2: x, y2: y, class: 'wb-line drawing' });
      svg.append(drag.line);
    }
  });
  board.addEventListener('pointermove', (ev) => {
    if (!drag) return;
    if (!drag.moved && Math.hypot(ev.clientX - drag.x0, ev.clientY - drag.y0) < 14) return; // a finger always wobbles a little
    drag.moved = true;
    clearHover();
    if (mode === 'target') {
      const b = board.getBoundingClientRect();
      drag.line.setAttribute('x2', ev.clientX - b.left);
      drag.line.setAttribute('y2', ev.clientY - b.top);
      cellAt(ev.clientX, ev.clientY, drag.cell.dataset.fighter ? '[data-enemy]' : '[data-fighter]')?.classList.add('hover');
    } else {
      // Placing: the square follows the finger; the square under it lights up.
      if (!drag.ghost) {
        const r = drag.cell.getBoundingClientRect();
        drag.ghost = drag.cell.cloneNode(true);
        drag.ghost.className += ' wb-ghost';
        Object.assign(drag.ghost.style, { width: r.width + 'px', left: r.left + 'px', top: r.top + 'px' });
        drag.dx = ev.clientX - r.left; drag.dy = ev.clientY - r.top;
        document.body.append(drag.ghost);
        drag.cell.classList.add('lifted');
      }
      drag.ghost.style.left = ev.clientX - drag.dx + 'px';
      drag.ghost.style.top = ev.clientY - drag.dy + 'px';
      const over = cellAt(ev.clientX, ev.clientY, drag.cell.dataset.fighter ? '[data-fighter]' : '[data-enemy]');
      if (over && over !== drag.cell) over.classList.add('hover');
    }
  });
  const finish = async (ev) => {
    if (!drag) return;
    const d = drag;
    drag = null;
    d.line?.remove(); d.ghost?.remove(); d.cell.classList.remove('lifted');
    clearHover();
    if (ev.type === 'pointercancel') return;
    const ours = !!d.cell.dataset.fighter;
    // Released on the square it started from: that was a tap, even if the finger slid a bit.
    const back = cellAt(ev.clientX, ev.clientY, '[data-fighter],[data-enemy]') === d.cell;
    if (!d.moved || back) {
      // A tap: select a fighter, or type an enemy's power while placing.
      if (ours) { if (mode === 'target') select(Number(d.cell.dataset.fighter)); }
      else if (mode === 'place') openPowerSheet(war, enemies, enemies.findIndex((e) => e.id === Number(d.cell.dataset.enemy)));
      return;
    }
    if (mode === 'place') {
      const over = cellAt(ev.clientX, ev.clientY, ours ? '[data-fighter]' : '[data-enemy]');
      if (!over || over === d.cell) return;
      const ids = (ours ? fighters : enemies).map((x) => x.id);
      const a = Number(ours ? d.cell.dataset.fighter : d.cell.dataset.enemy), b = Number(ours ? over.dataset.fighter : over.dataset.enemy);
      const ia = ids.indexOf(a), ib = ids.indexOf(b);
      [ids[ia], ids[ib]] = [ids[ib], ids[ia]];
      // Swap on screen at once, then save.
      const pa = d.cell.parentNode, na = d.cell.nextSibling;
      over.replaceWith(d.cell); pa.insertBefore(over, na);
      navigator.vibrate?.(10);
      try { await api('POST', `/api/war/${war.id}/order`, { side: ours ? 'ours' : 'theirs', ids }); } catch (e) { toast(errorText(e.code || 'generic'), true); renderTab(); }
      return;
    }
    const over = cellAt(ev.clientX, ev.clientY, '[data-fighter],[data-enemy]');
    if (!over || over === d.cell) return;
    const fighter = d.cell.dataset.fighter || over.dataset.fighter, enemy = d.cell.dataset.enemy || over.dataset.enemy;
    if (!fighter || !enemy) return;
    try {
      const r = await api('POST', `/api/war/${war.id}/attacks`, { roster_id: Number(fighter), enemy_id: Number(enemy) });
      navigator.vibrate?.(15);
      toast(t('wb_added', { name: fighters.find((x) => x.id === Number(fighter))?.name || '', left: r.left }));
    } catch (e) { toast(errorText(e.code || 'generic'), true); }
  };
  board.addEventListener('pointerup', finish);
  board.addEventListener('pointercancel', finish);

  // The selected fighter's attacks, to tick off or remove.
  const selF = fighters.find((f) => f.id === sel);
  const list = selF && h('div', { class: 'wb-list' },
    h('div', { class: 'row' }, avatar(selF.name, { role: selF.game_role, size: 's' }), h('b', { class: 'grow' }, selF.name),
      h('span', { class: 'muted' }, t('wb_attacks_used', { n: used.get(selF.id) || 0, max: plan.per_day }))),
    plan.attacks.filter((a) => a.roster_id === selF.id).map((a, i) => {
      const ix = enemies.findIndex((e) => e.id === a.enemy_id), e = enemies[ix];
      const canTick = officer || selF.id === mine?.id;
      return h('div', { class: `wb-attack ${a.status}` },
        h('span', { class: 'wb-n' }, String(i + 1)),
        h('span', { class: 'grow' }, e ? foeLabel(e, ix) : '?', e?.name ? h('small', { class: 'muted' }, ' ' + fmtPower(e.power)) : null),
        canTick && h('button', { class: 'btn', onclick: act(() => api('PATCH', `/api/attacks/${a.id}`, { status: a.status === 'done' ? 'planned' : 'done' })) },
          a.status === 'done' ? glyph('check') : null, t(a.status === 'done' ? 'wb_done' : 'attack_done')),
        officer && h('button', { class: 'btn quiet', 'aria-label': t('delete'), onclick: act(() => api('DELETE', `/api/attacks/${a.id}`)) }, glyph('cross')));
    }),
    !plan.attacks.some((a) => a.roster_id === selF.id) && h('p', { class: 'muted' }, t(officer ? 'wb_none_officer' : 'wb_none')));

  const total = plan.attacks.length, done = plan.attacks.filter((a) => a.status === 'done').length;
  const setMode = (m) => { state.wbMode = m; state.wbSel = null; renderTab(); };
  return h('section', { class: 'wb-wrap' },
    h('h2', {}, titled('target', t('wb_title'))),
    h('p', { class: 'muted wb-reset' }, glyph('clock'), t('wb_reset', { time: fmtTime(plan.next_reset), left: fmtLeft(plan.next_reset) })),
    officer && h('div', { class: 'wb-modes', role: 'tablist' },
      h('button', { type: 'button', role: 'tab', class: mode === 'place' ? 'on' : '', onclick: () => setMode('place') }, glyph('users'), t('wb_mode_place'),
        missing ? h('i', { class: 'wb-badge' }, String(missing)) : null),
      h('button', { type: 'button', role: 'tab', class: mode === 'target' ? 'on' : '', onclick: () => setMode('target') }, glyph('target'), t('wb_mode_target'))),
    fighters.length ? null : h('p', { class: 'muted' }, t('wb_no_roster')),
    h('p', { class: 'muted wb-help' }, mode === 'place' ? t('wb_help_place') : t(officer ? 'wb_help_officer' : 'wb_help', { max: plan.per_day })),
    mode !== 'place' && total ? h('div', { class: 'stats' },
      stat(`${total}/${fighters.length * plan.per_day}`, t('wb_planned'), 'target', 'gold'),
      stat(done, t('wb_done_n'), 'check', 'ok')) : null,
    board,
    mode === 'place' && missing ? h('button', { class: 'btn primary wide', onclick: () => openPowerSheet(war, enemies, enemies.findIndex((e) => !e.power)) }, t('wb_type_powers')) : null,
    mode === 'place' && missing === 0 && enemies.length ? h('button', { class: 'btn primary wide', onclick: () => setMode('target') }, t('wb_go_targets')) : null,
    list,
    mode === 'target' && total > done && h('button', { class: 'btn quiet wide', onclick: act(async () => { if (confirm(t('wb_clear_confirm'))) await api('POST', `/api/war/${war.id}/attacks/clear`); }) }, t('wb_clear')));
}

// Typing enemy powers one after another: numbers only, unit in one tap, name optional, "Next" goes on to the next square.
function openPowerSheet(war, enemies, start) {
  if (start < 0) return;
  let i = start;
  const unitOf = (p) => (p >= 1e9 ? 'B' : p >= 1e6 || !p ? 'M' : 'K');
  const numOf = (p) => { const u = unitOf(p); return p ? String(+(p / { B: 1e9, M: 1e6, K: 1e3 }[u]).toFixed(2)) : ''; };
  sheet(t('wb_enemy_n', { n: i + 1 }), (close) => {
    const num = h('input', { name: 'power', inputMode: 'decimal', autocomplete: 'off', class: 'wb-power-input', placeholder: '8.16', enterKeyHint: 'next' });
    const name = h('input', { name: 'name', maxLength: 40, autocomplete: 'off', placeholder: t('wb_name_ph') });
    const units = h('div', { class: 'wb-units' }, ['K', 'M', 'B'].map((u) => h('label', { class: 'chip' }, h('input', { type: 'radio', name: 'unit', value: u }), h('span', {}, u))));
    const dots = h('div', { class: 'wb-dots' });
    const load = () => {
      const e = enemies[i];
      const title = form.closest('dialog')?.querySelector('h2');
      if (title) title.textContent = t('wb_enemy_n', { n: i + 1 });
      num.value = numOf(e.power); name.value = e.name || '';
      units.querySelector(`input[value="${unitOf(e.power)}"]`).checked = true;
      dots.replaceChildren(...enemies.map((x, k) => h('i', { class: `${x.power ? 'on' : ''}${k === i ? ' cur' : ''}` })));
      setTimeout(() => { num.focus(); num.select(); }, 30);
    };
    const save = async () => {
      const e = enemies[i];
      const v = num.value.trim().replace(',', '.');
      const unit = units.querySelector('input:checked').value;
      const power = v ? v + unit : '0';
      const body = { power, name: name.value.trim() };
      await api('PATCH', `/api/enemies/${e.id}`, body);
      e.power = v ? Math.round(parseFloat(v) * { K: 1e3, M: 1e6, B: 1e9 }[unit]) || 0 : 0; e.name = body.name;
    };
    const next = act(async () => {
      await save();
      if (i + 1 >= enemies.length) return close();
      i++; load();
    });
    const form = h('form', { class: 'wb-power-form', onsubmit: next },
      dots,
      h('div', { class: 'wb-power-row' }, num, units),
      field(t('wb_name_optional'), name),
      h('div', { class: 'row' },
        h('button', { class: 'btn', type: 'button', disabled: false, onclick: () => { if (i > 0) { i--; load(); } } }, '‹ ' + t('wb_prev')),
        h('button', { class: 'btn primary grow', type: 'submit' }, t('wb_next') + ' ›')),
      h('div', { class: 'row' },
        h('button', { class: 'btn quiet grow', type: 'button', onclick: act(async () => { await save(); close(); }) }, t('save')),
        h('button', { class: 'btn quiet', type: 'button', onclick: act(async () => { await api('DELETE', `/api/enemies/${enemies[i].id}`); close(); }) }, glyph('cross'), t('wb_remove_slot'))));
    queueMicrotask(load);
    return form;
  });
}
function openBriefSheet(war) {
  sheet(t('edit_brief'), (close) => h('form', { onsubmit: act(async (e) => { await api('PATCH', `/api/war/${war.id}`, { brief: new FormData(e.target).get('brief') }); close(); }) },
    h('textarea', { name: 'brief', rows: 9, maxLength: 4000, placeholder: t('brief_ph'), value: war.brief }),
    h('button', { class: 'btn primary wide', type: 'submit' }, t('save'))));
}
function openAddEnemies(war) {
  sheet(t('add_enemies'), (close) => h('form', { onsubmit: act(async (e) => { await api('POST', `/api/war/${war.id}/enemies`, { text: new FormData(e.target).get('text') }); close(); }) },
    h('p', { class: 'muted' }, t('add_enemies_hint')),
    h('textarea', { name: 'text', rows: 9, required: true }),
    h('button', { class: 'btn primary wide', type: 'submit' }, t('add_enemies'))));
}
function openEnemySheet(e) {
  const members = state.members.filter((m) => m.status === 'active');
  const pick = (name, current) => h('select', { name }, h('option', { value: '' }, t('nobody')),
    members.map((m) => h('option', { value: String(m.id), selected: m.id === current }, m.username)));
  sheet(t('edit_enemy'), (close) => h('form', { onsubmit: act(async (ev) => {
    const f = new FormData(ev.target);
    await api('PATCH', `/api/enemies/${e.id}`, {
      name: f.get('name'), power: f.get('power'), item: f.get('item'), note: f.get('note'),
      breaker_id: f.get('breaker') ? Number(f.get('breaker')) : null, finisher_id: f.get('finisher') ? Number(f.get('finisher')) : null,
    });
    close();
  }) },
    field(t('name'), h('input', { name: 'name', value: e.name, required: true, maxLength: 40 })),
    field(t('power'), h('input', { name: 'power', value: e.power ? fmtPower(e.power) : '', placeholder: '7.88M', inputMode: 'decimal' })),
    field(t('item_state'), h('select', { name: 'item' }, ['unknown', 'up', 'down', 'none'].map((v) => h('option', { value: v, selected: e.item === v }, t(`item_${v}`))))),
    field(t('breaker'), pick('breaker', e.breaker_id)),
    field(t('finisher'), pick('finisher', e.finisher_id)),
    field(t('note'), h('input', { name: 'note', value: e.note, maxLength: 120 })),
    h('button', { class: 'btn primary wide', type: 'submit' }, t('save')),
    h('button', { class: 'btn quiet wide', type: 'button', onclick: act(async () => { await api('DELETE', `/api/enemies/${e.id}`); close(); }) }, t('delete'))));
}

// ---------- hyper battlefield ----------
const toLocalInput = (ms) => { const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60000); return d.toISOString().slice(0, 16); };
// Next Saturday 13:00 UTC (14:00 in Paris in winter) as a starting suggestion; shown in each phone's own time.
function nextSaturday() {
  const d = new Date(); d.setUTCHours(13, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() + ((6 - d.getUTCDay() + 7) % 7 || (d < new Date() ? 7 : 0)));
  return d.getTime();
}
// ---------- events: guild war, hyper battlefield, planet war ----------
async function viewEvents() {
  const nav = subtabs(EVENT_VIEWS.map((v) => [v, t(`ev_sub_${v}`)]), state.eventsView, (v) => {
    state.eventsView = v; history.replaceState(null, '', `#events/${v}`); renderTab();
  });
  return ({ war: viewWar, field: viewField, planets: viewPlanets })[state.eventsView](nav);
}
async function viewField(nav) {
  const [{ battle: b }] = await Promise.all([api('GET', '/api/bf'), can('battle') ? loadMembers() : null]);
  if (state.tab !== 'events' || state.eventsView !== 'field') return;
  if (!b) {
    return show(nav,
      h('p', { class: 'empty' }, t('bf_none'), can('battle') ? ' ' + t('bf_none_officer') : ''),
      can('battle') && openBattleForm(),
    );
  }
  const me = state.me.id;
  const officer = can('battle');
  const post = (o, uid) => act(() => api('POST', `/api/objectives/${o.id}/post`, uid ? { user_id: uid } : {}));
  const unpost = (uid) => act(() => api('POST', `/api/bf/${b.id}/unpost`, uid ? { user_id: uid } : {}));
  const patch = (o, body, ask) => act(async () => { if (!ask || confirm(ask)) await api('PATCH', `/api/objectives/${o.id}`, body); });
  const alarm = (o) => act(async () => {
    const r = await api('POST', `/api/objectives/${o.id}/alert`, {});
    toast(r.notified ? t('bf_alert_sent') : t('bf_alert_already'));
  });
  const attack = b.objectives.filter((o) => o.side === 'attack');
  const defend = b.objectives.filter((o) => o.side === 'defend');
  const mine = b.objectives.find((o) => o.id === b.my_post);
  const alerts = defend.filter((o) => o.alert_live);

  const card = (o) => {
    const here = o.id === b.my_post;
    return h('article', { class: `card objective ${o.side}${o.focus ? ' focus' : ''}${o.alert_live ? ' alert' : ''}${here ? ' mine' : ''}` },
      h('div', { class: 'enemy-head' },
        h('span', { class: `obj-ico ${o.side}` }, glyph(o.side === 'attack' ? 'sword' : 'shield')),
        h('h3', { class: 'grow' }, o.name),
        o.focus ? h('span', { class: 'tag focus' }, t('bf_focus_tag')) : null,
        o.alert_live ? h('span', { class: 'tag alert' }, t('bf_under_attack')) : null,
        h('span', { class: 'muted' }, t(o.side === 'attack' ? 'bf_n_attackers' : 'bf_n_defenders', { n: o.members.length }))),
      o.note && h('p', { class: 'muted' }, o.note),
      o.alert_live && o.alert_by_name ? h('p', { class: 'muted' }, t('bf_alert_by', { name: o.alert_by_name, time: fmtTime(o.alert_at) })) : null,
      h('div', { class: 'post-list' }, o.members.length
        ? o.members.map((m) => h('span', { class: `who${m.id === me ? ' me' : ''}` }, avatar(m.username, { size: 's' }), m.username,
          officer && m.id !== me ? h('button', { class: 'x', title: t('bf_unpost'), 'aria-label': t('bf_unpost'), onclick: unpost(m.id) }, '×') : null))
        : h('span', { class: 'muted' }, t('bf_nobody'))),
      h('div', { class: 'row wrap' },
        here ? h('button', { class: 'btn quiet', onclick: unpost() }, t('bf_leave_post'))
          : h('button', { class: 'btn primary', onclick: post(o) }, t(o.side === 'attack' ? 'bf_join_attack' : 'bf_join_defend')),
        o.side === 'defend' && h('button', { class: 'btn danger', onclick: alarm(o) }, t('bf_sound_alarm')),
        h('span', { class: 'grow' }),
        officer && o.side === 'attack' && h('button', { class: 'btn', onclick: patch(o, { focus: !o.focus }) }, t(o.focus ? 'bf_unfocus' : 'bf_set_focus')),
        officer && o.side === 'attack' && h('button', { class: 'btn', onclick: patch(o, { side: 'defend' }) }, t('bf_taken')),
        officer && o.side === 'defend' && o.alert_live && h('button', { class: 'btn', onclick: patch(o, { clear_alert: true }) }, t('bf_all_clear')),
        officer && o.side === 'defend' && h('button', { class: 'btn', onclick: patch(o, { side: 'attack' }) }, t('bf_lost')),
        officer && h('button', { class: 'btn quiet', onclick: () => openObjectiveSheet(o) }, t('edit'))),
    );
  };

  show(nav,
    h('header', { class: 'war-head bf-head' },
      h('div', { class: 'grow' },
        b.starts_at ? h('p', { class: 'muted' }, t('bf_starts', { when: fmtDate(b.starts_at) }), b.remind_min ? ' · ' + t('bf_remind_info', { n: b.remind_min }) : '') : null,
        h('h1', {}, b.title)),
      b.starts_at && b.starts_at > Date.now()
        ? ring(b.starts_at - 864e5, b.starts_at, fmtShort(b.starts_at), { size: 74, tone: b.starts_at - Date.now() < 3600e3 ? 'warn' : 'cyan' })
        : b.starts_at ? h('span', { class: 'live-badge' }, glyph('bolt'), t('vs_live')) : null),
    alerts.length ? h('section', { class: 'todo alarm' }, alerts.map((o) =>
      h('div', { class: 'todo-item ready' }, h('span', { class: 'grow' }, t('bf_alert_banner', { name: o.name, n: o.members.length })),
        o.id !== b.my_post && h('button', { class: 'btn primary', onclick: post(o) }, t('bf_go_defend'))))) : null,
    rsvpSection(b, officer),
    h('section', { class: 'todo' }, h('h2', {}, titled('target', t('bf_my_post'))),
      mine
        ? h('div', { class: 'todo-item ready' }, h('span', { class: 'grow' }, t(mine.side === 'attack' ? 'bf_you_attack' : 'bf_you_defend', { name: mine.name })),
          mine.side === 'defend' && h('button', { class: 'btn danger', onclick: alarm(mine) }, t('bf_sound_alarm')))
        : h('p', { class: 'muted' }, t('bf_no_post'))),
    h('section', { class: 'brief' },
      h('h2', {}, titled('flag', t('bf_plan'))),
      h('p', { class: b.brief ? 'brief-text' : 'muted' }, b.brief || t('brief_empty')),
      officer && h('button', { class: 'link', onclick: () => openBattleBrief(b) }, t('edit_brief'))),
    h('div', { class: 'row section-head' }, h('h2', { class: 'grow' }, titled('sword', t('bf_targets'))), h('span', { class: 'muted' }, String(attack.length))),
    attack.length ? attack.map(card) : h('p', { class: 'muted' }, t('bf_no_targets')),
    h('div', { class: 'row section-head' }, h('h2', { class: 'grow' }, titled('shield', t('bf_hold'))), h('span', { class: 'muted' }, String(defend.length))),
    defend.length ? defend.map(card) : h('p', { class: 'muted' }, t('bf_no_hold')),
    officer && b.free.length ? h('section', {}, h('h2', {}, t('bf_free', { n: b.free.length })),
      h('div', { class: 'card list' }, b.free.map((m) => h('div', { class: 'row' },
        avatar(m.username, { size: 's' }), h('span', { class: 'grow' }, m.username),
        b.objectives.length ? h('select', { 'aria-label': t('bf_place', { name: m.username }), onchange: (e) => { if (e.target.value) post({ id: e.target.value }, m.id)(); } },
          h('option', { value: '' }, t('bf_place_ph')),
          b.objectives.map((o) => h('option', { value: String(o.id) }, `${o.side === 'attack' ? '⚔' : '🛡'} ${o.name}`))) : null)))) : null,
    officer && h('div', { class: 'officer-tools' },
      h('button', { class: 'btn wide', onclick: () => openAddObjectives(b, 'attack') }, t('bf_add_targets')),
      h('button', { class: 'btn wide', onclick: () => openAddObjectives(b, 'defend') }, t('bf_add_hold')),
      h('button', { class: 'btn quiet wide', onclick: () => sheet(t('bf_edit_time'), (close) => openBattleForm(close, b)) }, t('bf_edit_time')),
      h('button', { class: 'btn quiet wide', onclick: () => sheet(t('bf_new'), (close) => openBattleForm(close)) }, t('bf_next')),
      h('button', { class: 'btn quiet wide', onclick: act(async () => { if (confirm(t('bf_end_confirm'))) await api('POST', `/api/bf/${b.id}/end`); }) }, t('bf_end'))),
  );
}
const REMIND = [0, 10, 15, 30, 60, 120];
function openBattleForm(close, b) {
  return h('form', { class: close ? '' : 'card', onsubmit: act(async (e) => {
    const f = new FormData(e.target);
    const when = f.get('starts_at') ? new Date(f.get('starts_at')).getTime() : null;
    const body = { title: f.get('title'), starts_at: when, remind_min: Number(f.get('remind')) };
    if (b) await api('PATCH', `/api/bf/${b.id}`, body); else await api('POST', '/api/bf', body);
    close?.();
  }) },
    field(t('title'), h('input', { name: 'title', required: true, maxLength: 60, value: b ? b.title : t('bf_default_title') })),
    field(t('when'), h('input', { name: 'starts_at', type: 'datetime-local', required: true, value: toLocalInput(b?.starts_at || nextSaturday()) }), t('bf_when_hint')),
    h('div', { class: 'field' }, h('span', {}, t('bf_remind')),
      chips('remind', REMIND.map((n) => [n, n ? t('bf_remind_n', { n }) : t('bf_remind_off')]), b ? b.remind_min : 30)),
    h('button', { class: 'btn primary wide', type: 'submit' }, b ? t('save') : t('bf_open')));
}
function rsvpSection(b, officer) {
  const r = b.rsvp;
  const answer = (a) => act(() => api('POST', `/api/bf/${b.id}/rsvp`, { answer: r.mine === a ? null : a }));
  const names = (list) => list.length ? list.map((m) => m.username).join(', ') : '–';
  return h('section', { class: `card rsvp${r.mine ? '' : ' attention'}` },
    h('h2', {}, t('bf_rsvp_q')),
    h('div', { class: 'row' },
      h('button', { class: `btn grow${r.mine === 'yes' ? ' primary' : ''}`, 'aria-pressed': r.mine === 'yes', onclick: answer('yes') }, t('bf_yes')),
      h('button', { class: `btn grow${r.mine === 'no' ? ' primary' : ''}`, 'aria-pressed': r.mine === 'no', onclick: answer('no') }, t('bf_no'))),
    donut([
      { n: r.yes.length, tone: 'ok', label: t('vs_rsvp_in') },
      { n: r.no.length, tone: 'bad', label: t('vs_rsvp_out') },
      { n: r.none.length, tone: 'muted', label: t('vs_rsvp_none') },
    ], r.yes.length, t('vs_rsvp_in')),
    r.yes.length ? h('div', { class: 'avatar-row' }, r.yes.map((m) => avatar(m.username, { size: 's' }))) : null,
    h('details', {}, h('summary', {}, t('bf_rsvp_who')),
      h('p', {}, h('b', {}, t('bf_yes_list') + ' '), names(r.yes)),
      h('p', {}, h('b', {}, t('bf_no_list') + ' '), names(r.no)),
      h('p', { class: 'muted' }, h('b', {}, t('bf_none_list') + ' '), names(r.none))),
    officer && r.none.length ? h('button', { class: 'btn wide', onclick: act(async () => {
      const { count } = await api('POST', `/api/bf/${b.id}/nudge`);
      toast(t('bf_nudged', { n: count }));
    }) }, t('bf_nudge', { n: r.none.length })) : null);
}
function openBattleBrief(b) {
  sheet(t('edit_brief'), (close) => h('form', { onsubmit: act(async (e) => { await api('PATCH', `/api/bf/${b.id}`, { brief: new FormData(e.target).get('brief') }); close(); }) },
    h('textarea', { name: 'brief', rows: 9, maxLength: 4000, placeholder: t('bf_plan_ph'), value: b.brief }),
    h('button', { class: 'btn primary wide', type: 'submit' }, t('save'))));
}
function openAddObjectives(b, side) {
  sheet(t(side === 'attack' ? 'bf_add_targets' : 'bf_add_hold'), (close) => h('form', { onsubmit: act(async (e) => { await api('POST', `/api/bf/${b.id}/objectives`, { side, text: new FormData(e.target).get('text') }); close(); }) },
    h('p', { class: 'muted' }, t('bf_add_hint')),
    h('textarea', { name: 'text', rows: 7, required: true, placeholder: t(side === 'attack' ? 'bf_add_ph_attack' : 'bf_add_ph_defend') }),
    h('button', { class: 'btn primary wide', type: 'submit' }, t('save'))));
}
function openObjectiveSheet(o) {
  sheet(t('edit'), (close) => h('form', { onsubmit: act(async (e) => {
    const f = new FormData(e.target);
    await api('PATCH', `/api/objectives/${o.id}`, { name: f.get('name'), note: f.get('note'), side: f.get('side') });
    close();
  }) },
    field(t('name'), h('input', { name: 'name', value: o.name, required: true, maxLength: 40 })),
    h('div', { class: 'field' }, h('span', {}, t('bf_side')), chips('side', [['attack', t('bf_side_attack')], ['defend', t('bf_side_defend')]], o.side)),
    field(t('note'), h('input', { name: 'note', value: o.note, maxLength: 120, placeholder: t('bf_note_ph') })),
    h('button', { class: 'btn primary wide', type: 'submit' }, t('save')),
    h('button', { class: 'btn quiet wide', type: 'button', onclick: act(async () => { if (confirm(t('bf_delete_confirm', { name: o.name }))) { await api('DELETE', `/api/objectives/${o.id}`); close(); } }) }, t('delete'))));
}

// ---------- planet war ----------
const PW_TIERS = ['bronze', 'silver', 'gold', 'platinum', 'diamond', 'master', 'legend'];
const pwProtected = (tier, level) => (tier === 'master' || tier === 'legend' ? level <= 1 : level <= 3);
const levelChips = (selected) => chips('level', [1, 2, 3, 4, 5].map((n) => [n, t('pw_lvl', { n })]), selected);
const enemyLabel = (o) => [o.enemy_name, o.enemy_guild && `[${o.enemy_guild}]`].filter(Boolean).join(' ') || t('pw_unknown_enemy');

async function viewPlanets(nav) {
  const [{ event: e }] = await Promise.all([api('GET', '/api/pw'), can('battle') ? loadMembers() : null]);
  if (state.tab !== 'events' || state.eventsView !== 'planets') return;
  const officer = can('battle');
  if (!e) {
    return show(nav,
      h('p', { class: 'empty' }, t('pw_none'), officer ? ' ' + t('pw_none_officer') : ''),
      officer && planetEventForm(),
      pwRules());
  }
  const me = state.me.id;
  const mine = e.mine;
  const retake = (o, uid) => act(() => api('POST', `/api/pw/occupations/${o.id}/retake`, uid ? { user_id: Number(uid) } : {}));
  const clear = (o) => act(() => api('POST', `/api/pw/occupations/${o.id}/clear`));

  // Ranking: our place and the gap to the guild just above.
  const ours = e.scores.findIndex((s) => s.ours);
  const above = ours > 0 ? e.scores[ours - 1] : null;
  const gap = above ? above.score - e.scores[ours].score + 1 : 0;

  const lossItem = (o) => h('div', { class: 'pw-loss' },
    h('p', {}, o.user_id === me ? t('pw_loss_line_me', { level: o.level, enemy: enemyLabel(o) }) : t('pw_loss_line', { name: o.username, level: o.level, enemy: enemyLabel(o) }),
      h('small', {}, ' · ', fmtTime(o.lost_at))),
    o.retake_name ? h('p', { class: 'pw-retaker' }, t('pw_retake_by', { name: o.retake_by === me ? t('you') : o.retake_name })) : null,
    h('div', { class: 'row wrap' },
      o.retake_by !== me && o.user_id !== me && h('button', { class: 'btn primary', onclick: retake(o) }, t('pw_i_go')),
      officer && h('select', { 'aria-label': t('pw_send'), onchange: (ev) => { if (ev.target.value) retake(o, ev.target.value)(); } },
        h('option', { value: '' }, t('pw_send')),
        state.members.filter((m) => m.status === 'active' && m.id !== o.user_id).map((m) => h('option', { value: String(m.id) }, m.username))),
      (officer || o.user_id === me || o.retake_by === me) && h('button', { class: 'btn quiet', onclick: clear(o) }, t('pw_retaken'))));

  const myBlock = mine
    ? h('div', {},
      h('div', { class: 'todo-item pw-mine' },
        planetIcon(mine.level, 46),
        h('span', { class: 'grow' },
          h('strong', {}, t('pw_my_planet', { level: mine.level })),
          h('small', {}, ' · ', t('pw_ends', { time: fmtTime(mine.ends_at), left: fmtLeft(mine.ends_at) }))),
        ring(mine.started_at, mine.ends_at, fmtShort(mine.ends_at), { size: 64 }),
      ),
      h('p', { class: 'muted' }, mine.protect_until && mine.protect_until > Date.now()
        ? t('pw_protected_until', { time: fmtTime(mine.protect_until) })
        : t(mine.protect_until ? 'pw_protection_over' : 'pw_no_protection')),
      h('div', { class: 'row wrap' },
        h('button', { class: 'btn danger', onclick: () => openLostSheet(e) }, t('pw_beaten')),
        h('button', { class: 'btn quiet', onclick: act(() => api('POST', `/api/pw/occupations/${mine.id}/done`)) }, t('pw_done')),
        h('button', { class: 'btn quiet', onclick: () => openOccupySheet(e) }, t('pw_new_planet'))))
    : h('div', {},
      h('p', { class: 'muted' }, t('pw_no_planet')),
      h('div', { class: 'row wrap' },
        h('button', { class: 'btn primary', onclick: () => openOccupySheet(e) }, t('pw_occupy')),
        h('button', { class: 'btn quiet', onclick: () => openLostSheet(e) }, t('pw_beaten'))));

  show(nav,
    h('header', { class: 'war-head pw-head' },
      h('span', { class: `tier-badge tier-${e.tier}` }, glyph('trophy'), t(`pw_tier_${e.tier}`)),
      e.ends_at ? h('p', { class: 'muted' }, t('pw_event_ends', { when: fmtDate(e.ends_at), left: fmtLeft(e.ends_at) })) : null,
      h('h1', {}, t('pw_title'))),
    e.losses.length ? h('section', { class: 'todo alarm' }, h('h2', {}, titled('alarm', t('pw_losses'))), e.losses.map(lossItem)) : null,
    h('section', { class: 'todo' }, h('h2', {}, titled('planet', t('pw_mine'))), myBlock,
      e.stats?.n ? h('p', { class: 'muted' }, t('pw_my_stats', { n: e.stats.n, lost: e.stats.lost || 0 })) : null),

    h('div', { class: 'row section-head' }, h('h2', { class: 'grow' }, titled('trophy', t('pw_ranking'))),
      officer && h('button', { class: 'link', onclick: () => openScoresSheet(e) }, t('pw_update_ranking'))),
    e.scores.length
      ? h('div', { class: 'card list' },
        above ? h('p', { class: 'pw-gap' }, t('pw_gap', { n: gap.toLocaleString(uiLang), guild: above.guild })) : ours === 0 ? h('p', { class: 'pw-gap' }, t('pw_first')) : null,
        bars(e.scores.map((s) => ({ label: s.guild, value: s.score, text: s.score.toLocaleString(uiLang), highlight: s.ours })), { medals: true }))
      : h('p', { class: 'muted' }, t('pw_no_ranking')),

    h('div', { class: 'row section-head' }, h('h2', { class: 'grow' }, titled('planet', t('pw_holding'))), h('span', { class: 'muted' }, String(e.holding.length))),
    e.holding.length
      ? h('div', { class: 'card list' }, e.holding.map((o) => h('div', { class: `row pw-hold${o.user_id === me ? ' me' : ''}` },
        planetIcon(o.level, 34),
        avatar(o.username, { size: 's' }),
        h('span', { class: 'grow' }, o.username, h('small', { class: 'muted' }, t('pw_lvl', { n: o.level }))),
        o.protect_until && o.protect_until > Date.now() ? h('span', { class: 'tag muted' }, t('pw_shield')) : null,
        ring(o.started_at, o.ends_at, fmtShort(o.ends_at), { size: 40 }),
        officer && o.user_id !== me && h('button', { class: 'x', title: t('pw_done'), 'aria-label': t('pw_done'), onclick: act(() => api('POST', `/api/pw/occupations/${o.id}/done`)) }, '×'))))
      : h('p', { class: 'muted' }, t('pw_nobody_holding')),
    e.idle.length ? h('div', { class: 'idle' }, h('p', { class: 'muted' }, t('pw_idle', { n: e.idle.length, names: e.idle.map((u) => u.username).join(', ') })),
      h('div', { class: 'avatar-row' }, e.idle.map((u) => avatar(u.username, { size: 's', tone: 'idle' })))) : null,

    e.rivals.length ? [
      h('h2', {}, titled('skull', t('pw_rivals'))),
      h('div', { class: 'card list rivals' }, bars(e.rivals.map((r) => ({
        label: [r.guild, r.players.length ? ` · ${r.players.join(', ')}` : ''].join(''), value: r.wins, text: t('pw_wins', { n: r.wins }),
        lead: avatar(r.guild, { tone: 'enemy', size: 's' }) })))),
    ] : null,

    pwRules(e.tier),
    officer && h('div', { class: 'officer-tools' },
      h('button', { class: 'btn wide', onclick: () => sheet(t('pw_settings'), (close) => planetEventForm(close, e)) }, t('pw_settings')),
      h('button', { class: 'btn quiet wide', onclick: act(async () => { if (confirm(t('pw_end_confirm'))) await api('POST', `/api/pw/${e.id}/end`); }) }, t('pw_end'))),
  );
}

function pwRules(tier = 'diamond') {
  const high = tier === 'master' || tier === 'legend';
  return h('details', { class: 'card pw-rules' }, h('summary', {}, t('pw_rules')),
    h('ul', {}, ['pw_r_score', 'pw_r_occupy', 'pw_r_one', high ? 'pw_r_protect_high' : 'pw_r_protect', 'pw_r_leave', 'pw_r_fight', 'pw_r_40s', 'pw_r_skills', 'pw_r_counters', 'pw_r_quit']
      .map((k) => h('li', {}, t(k)))));
}

function planetEventForm(close, e) {
  const def = e?.ends_at || Date.now() + 72 * 3600e3;
  return h('form', { class: close ? '' : 'card', onsubmit: act(async (ev) => {
    const f = new FormData(ev.target);
    const body = { tier: f.get('tier'), ends_at: f.get('ends_at') ? new Date(f.get('ends_at')).getTime() : null };
    if (e) await api('PATCH', `/api/pw/${e.id}`, body); else await api('POST', '/api/pw', body);
    close?.();
  }) },
    field(t('pw_tier'), h('select', { name: 'tier' }, PW_TIERS.map((k) => h('option', { value: k, selected: k === (e?.tier || 'diamond') }, t(`pw_tier_${k}`))))),
    field(t('pw_ends_at'), h('input', { name: 'ends_at', type: 'datetime-local', value: toLocalInput(def) }), t('pw_ends_hint')),
    h('button', { class: 'btn primary wide', type: 'submit' }, t(e ? 'save' : 'pw_open')));
}

function openOccupySheet(e) {
  sheet(t('pw_occupy'), (close) => h('form', { onsubmit: act(async (ev) => {
    const f = new FormData(ev.target);
    await api('POST', `/api/pw/${e.id}/occupy`, { level: Number(f.get('level')), started_min_ago: Number(f.get('ago')) || 0 });
    close();
  }) },
    h('div', { class: 'field' }, h('span', {}, t('pw_level')), levelChips(3)),
    field(t('pw_started_ago'), h('input', { name: 'ago', type: 'number', min: 0, max: 479, inputMode: 'numeric', placeholder: '0' }), t('pw_started_hint')),
    h('p', { class: 'muted' }, t(pwProtected(e.tier, 1) && !pwProtected(e.tier, 2) ? 'pw_protect_note_high' : 'pw_protect_note')),
    h('button', { class: 'btn primary wide', type: 'submit' }, t('pw_occupy_go'))));
}

function openLostSheet(e) {
  const guilds = [...new Set([...e.rivals.map((r) => r.guild), ...e.scores.filter((s) => !s.ours).map((s) => s.guild)])];
  sheet(t('pw_beaten'), (close) => h('form', { onsubmit: act(async (ev) => {
    const f = new FormData(ev.target);
    await api('POST', `/api/pw/${e.id}/lost`, { name: f.get('name'), guild: f.get('guild'), level: Number(f.get('level')) || undefined });
    toast(t('pw_lost_sent'));
    close();
  }) },
    h('p', { class: 'muted' }, t('pw_lost_hint')),
    !e.mine && h('div', { class: 'field' }, h('span', {}, t('pw_level')), levelChips(3)),
    field(t('pw_enemy_name'), h('input', { name: 'name', maxLength: 40, placeholder: 'Kibaghami' })),
    field(t('pw_enemy_guild'), h('input', { name: 'guild', maxLength: 40, list: 'pw-guilds', placeholder: 'Any one can join' })),
    h('datalist', { id: 'pw-guilds' }, guilds.map((g) => h('option', { value: g }))),
    h('button', { class: 'btn danger wide', type: 'submit' }, t('pw_lost_go'))));
}

function openScoresSheet(e) {
  const text = e.scores.map((s) => `${s.guild} ${s.score}`).join('\n');
  sheet(t('pw_update_ranking'), (close) => h('form', { onsubmit: act(async (ev) => {
    await api('PUT', `/api/pw/${e.id}/scores`, { text: new FormData(ev.target).get('text') });
    close();
  }) },
    h('p', { class: 'muted' }, t('pw_ranking_hint', { guild: state.config.guildName })),
    h('textarea', { name: 'text', rows: 8, required: true, value: text, placeholder: `17칼퇴비행단 8,95K\nNightWalker 7,35K\n…\n${state.config.guildName} 2,35K` }),
    h('button', { class: 'btn primary wide', type: 'submit' }, t('save'))));
}

// ---------- builds: formations + game catalog ----------
const CATALOG_KINDS = ['fighters', 'skins', 'pilots', 'drones', 'sentinels', 'mecha', 'gems', 'combos'];
const KIND_OF = { fighters: 'fighter', skins: 'skin', pilots: 'pilot', drones: 'drone', sentinels: 'sentinel', mecha: 'mecha' };
const CATALOG = { fighter: FIGHTERS, skin: SKINS, pilot: PILOTS, drone: DRONES, sentinel: SENTINELS, mecha: MECHA_SOULS };
const subtabs = (items, current, pick) => h('div', { class: 'subtabs', role: 'tablist' }, items.map(([key, label]) =>
  h('button', { type: 'button', role: 'tab', class: key === current ? 'on' : null, 'aria-selected': String(key === current), onclick: () => pick(key) }, label)));

async function viewBuilds() {
  const { members, slots } = await api('GET', '/api/setups');
  if (state.tab !== 'builds') return;
  state.buildsView ||= 'setups';
  state.catalogKind ||= 'fighters';
  const nav = subtabs([['setups', t('formations')], ['catalog', t('catalog')]], state.buildsView, (v) => { state.buildsView = v; renderTab(); });
  show(nav, state.buildsView === 'catalog' ? catalogView(members) : setupsView(members, slots));
}

function setupsView(members, slots) {
  const mine = members.find((m) => m.id === state.me.id)?.setups || [];
  const others = members.filter((m) => m.id !== state.me.id);
  const best = (m) => Math.max(0, ...m.setups.map((s) => s.power));
  return [
    h('section', {}, h('h2', {}, t('my_formations')),
      h('div', { class: 'card list' }, Array.from({ length: slots }, (_, i) => {
        const s = mine.find((x) => x.slot === i + 1);
        return h('div', { class: 'row setup-row' },
          s ? h('div', { class: 'grow' }, setupPanel(s, h('button', { class: 'btn', onclick: () => openSetupSheet(i + 1, s) }, t('edit'))))
            : [h('span', { class: 'grow muted' }, t('formation_empty', { n: i + 1 })), h('button', { class: 'btn', onclick: () => openSetupSheet(i + 1, s) }, t('add'))]);
      })),
      h('p', { class: 'muted' }, t('formations_hint'))),
    h('section', {}, h('h2', {}, t('guild_formations', { n: others.length })),
      others.length ? h('div', { class: 'card list' }, (() => {
        const top = Math.max(1, ...others.map(best));
        return others.map((m) => {
          const main = [...m.setups].sort((a, b) => b.power - a.power)[0];
          return h('details', { class: 'member' },
            h('summary', {},
              main?.pilot ? portrait('pilot', main.pilot, rarityOf('pilot', main.pilot), { size: 'xs' }) : avatar(m.username, { role: m.role }),
              h('span', { class: 'grow' }, h('span', { class: `role-${m.role}` }, m.username), meter(best(m), top, { tone: 'gold', label: t('power') })),
              h('span', { class: 'power' }, fmtPower(best(m)))),
            m.setups.map(setupPanel));
        });
      })())
        : h('p', { class: 'empty' }, t('guild_formations_empty'))),
  ];
}

// A formation drawn like the game's Formation screen: Fighter block (4 gear pieces around the fighter, then
// Ultimate, gems, the 3 drones and the engine), Base block (pilot, module, sentinel, 3 mecha souls), attributes.
const GEAR_POS = [['main', 'missile'], ['aux', 'armor']];
const STAT_ORDER = ['hp', 'phys_pen', 'main_atk', 'phys_def', 'aux_atk', 'energy_pen', 'missile_atk', 'energy_def'];
const nfmt = (n) => Number(n || 0).toLocaleString(uiLang);
const lvBadge = (n) => (n ? h('span', { class: 'fp-lv' }, String(n)) : null);
const fpTile = (content, { lv, caption, cls = '', title } = {}) => h('div', { class: `fp-tile ${cls}`, title },
  h('div', { class: 'fp-box' }, content, lvBadge(lv)), caption != null ? h('small', { class: 'fp-cap' }, caption) : null);
const fpPic = (kind, name, opts = {}) => (name ? portrait(kind, name, rarityOf(kind, name), { size: 's', label: `${t(kind)} · ${name}`, ...opts }) : h('span', { class: 'fp-empty' }, '—'));
const ribbon = (text) => h('div', { class: 'fp-ribbon' }, h('span', { 'aria-hidden': 'true' }, '◈'), ' ', text);

function setupPanel(s, action) {
  const d = s.data || {};
  const gear = d.gear || {};
  const drones = (d.drones || []).filter((x) => x.name);
  const mecha = (d.mecha || []).filter((x) => x.name || x.level);
  const ship = d.skin || d.fighter;
  const gearTile = (k) => fpTile(gearPic(d.set, k), { lv: gear[k], cls: 'fp-gear-tile', title: `${t(`gear_${k}`)}${gear[k] ? ` · ${t('lv', { n: gear[k] })}` : ''}` });
  const stats = d.stats || {};
  const hasStats = STAT_ORDER.some((k) => stats[k]);
  return h('div', { class: 'fp' },
    h('div', { class: 'fp-head' },
      d.pilot ? portrait('pilot', d.pilot, rarityOf('pilot', d.pilot), { size: 's' }) : null,
      h('div', { class: 'grow' }, h('b', { class: 'fp-name' }, s.name || t('formation_n', { n: s.slot })),
        s.power ? h('div', { class: 'fp-power' }, h('span', { 'aria-hidden': 'true' }, '⚔ '), nfmt(s.power)) : null),
      action || null),
    ribbon(t('formation_section_fighter')),
    h('div', { class: 'fp-ship' },
      h('div', { class: 'fp-col' }, GEAR_POS[0].map(gearTile)),
      h('div', { class: 'fp-center' },
        ship ? portrait(d.skin ? 'skin' : 'fighter', ship, rarityOf(d.skin ? 'skin' : 'fighter', ship), { size: 'l', label: [d.fighter, d.skin].filter(Boolean).join(' · ') }) : h('span', { class: 'fp-empty big' }, '?'),
        d.fighter ? h('small', {}, d.fighter, d.skin ? ` · ${d.skin}` : '') : null,
        d.set ? h('span', { class: 'fp-set' }, t('set_label', { name: d.set, n: d.set_count || 0 })) : null),
      h('div', { class: 'fp-col' }, GEAR_POS[1].map(gearTile))),
    h('div', { class: 'fp-row' },
      fpTile(d.ultimate ? artImg('/art/gear/ultimate.webp') : h('span', { class: 'fp-word' }, t('ultimate')), { lv: d.ultimate, caption: d.ultimate ? t('lv', { n: d.ultimate }) : '', title: t('ultimate') }),
      fpTile(artImg('/art/gear/gems.webp'), { caption: `${d.gems || 0}/12`, title: t('gems') }),
      fpTile(h('div', { class: 'fp-trio' }, drones.length ? drones.map((x) => h('span', { class: 'fp-mini' }, fpPic('drone', x.name, { size: 'xs' }), lvBadge(x.level))) : h('span', { class: 'fp-empty' }, '—')),
        { caption: `${drones.length}/3`, cls: 'fp-wide', title: drones.map((x, i) => `${t(`drone_${i + 1}`)}: ${x.name}${x.level ? ` (${t('lv', { n: x.level })})` : ''}`).join('\n') || t('drones') }),
      fpTile(enginePic(d.engine?.name), {
        caption: d.engine?.rank || d.engine?.level ? t('rank_lv', { r: d.engine.rank || '?', l: d.engine.level || '?' }) : t('engine'),
        title: [t('engine'), d.engine?.name].filter(Boolean).join(' · ') })),
    ribbon(t('base')),
    h('div', { class: 'fp-row' },
      fpTile(fpPic('pilot', d.pilot), { caption: d.pilot || t('pilot'), title: t('pilot') }),
      fpTile(d.module ? artImg('/art/gear/module.webp') : h('span', { class: 'fp-empty' }, '—'), { caption: d.module || t('module'), title: t('module') }),
      fpTile(fpPic('sentinel', d.sentinel?.name), { lv: d.sentinel?.level, caption: d.sentinel?.name || t('sentinel'), title: t('sentinel') }),
      fpTile(h('div', { class: 'fp-trio hex' }, mecha.length ? mecha.map((x) => h('span', { class: 'fp-mini' }, x.name ? fpPic('mecha', x.name, { size: 'xs' }) : h('span', { class: 'fp-empty' }, '?'), lvBadge(x.level))) : h('span', { class: 'fp-empty' }, '—')),
        { caption: `${mecha.length}/3`, cls: 'fp-wide', title: mecha.map((x) => `${x.name || '?'}${x.level ? ` (${t('lv', { n: x.level })})` : ''}`).join('\n') || t('mecha_souls') })),
    hasStats ? [ribbon(t('attributes')), h('dl', { class: 'fp-stats' }, STAT_ORDER.map((k) => h('div', { class: ['hp', 'phys_def', 'energy_def', 'missile_atk'].includes(k) ? 'big' : null }, h('dt', {}, t(`stat_${k}`)), h('dd', {}, nfmt(stats[k])))))] : null,
    s.note ? h('p', { class: 'muted' }, s.note) : null);
}
// Gear, engine, gems and module pictures cropped from Fred's Formation screenshot (17/12/2026); emoji otherwise.
const GEAR_SETS = new Set(['conquerant']);
const ENGINE_ART = new Set(['moteur-de-refraction-prismatique']);
const GEAR_GLYPH = { main: '🔫', aux: '🗡', missile: '🚀', armor: '🛡' };
const artImg = (src) => h('img', { src, alt: '', loading: 'lazy', decoding: 'async', class: 'fp-img' });
const gearPic = (set, k) => (GEAR_SETS.has(slug(set || '')) ? artImg(`/art/gear/${slug(set)}-${k}.webp`) : h('span', { class: 'fp-glyph' }, GEAR_GLYPH[k]));
const enginePic = (name) => (ENGINE_ART.has(slug(name || '')) ? artImg(`/art/gear/${slug(name)}.webp`) : h('span', { class: 'fp-glyph' }, '🔥'));

// Form names like "drones.1.level" become nested objects/arrays.
function nest(entries) {
  const out = {};
  for (const [path, raw] of entries) {
    const keys = path.split('.');
    let o = out;
    keys.forEach((k, i) => {
      if (i === keys.length - 1) { o[k] = raw; return; }
      o[k] ??= /^\d+$/.test(keys[i + 1]) ? [] : {};
      o = o[k];
    });
  }
  return out;
}

function openSetupSheet(slot, s = {}) {
  const d = s.data || {};
  const lists = Object.entries(CATALOG).map(([kind, items]) =>
    h('datalist', { id: `dl-${kind}` }, items.map((x) => h('option', { value: x.name }))));
  const num = (name, value, max, label) => h('label', { class: 'field mini' }, h('span', {}, label),
    h('input', { name, type: 'number', min: 0, max, inputMode: 'numeric', value: value || '' }));
  const pick = (kind, name, value, label = t(kind)) => {
    const pic = h('span', { class: 'pick-pic' }, portrait(kind, value || '?', rarityOf(kind, value), { size: 'xs' }));
    const input = h('input', { name, list: `dl-${kind}`, maxLength: 40, value: value || '', autocomplete: 'off',
      oninput: (e) => pic.replaceChildren(portrait(kind, e.target.value || '?', rarityOf(kind, e.target.value), { size: 'xs' })) });
    return field(label, h('div', { class: 'pick-row' }, pic, input));
  };
  const withLevel = (kind, base, x = {}, label) => h('div', { class: 'fp-pair' }, pick(kind, `${base}.name`, x.name, label), num(`${base}.level`, x.level, 999, t('level')));
  const group = (title, ...kids) => h('fieldset', { class: 'fp-fs' }, h('legend', {}, title), ...kids);
  sheet(t('formation_n', { n: slot }), (close) => h('form', { onsubmit: act(async (e) => {
    const { name, power, note, ...rest } = Object.fromEntries(new FormData(e.target));
    await api('PUT', `/api/setups/${slot}`, { name, note, power: parsePower(power), data: nest(Object.entries(rest)) });
    close(); renderTab();
  }) },
    lists,
    h('datalist', { id: 'dl-engine' }, ENGINES.map((x) => h('option', { value: x.name }))),
    field(t('formation_name'), h('input', { name: 'name', maxLength: 40, value: s.name || '', placeholder: t('formation_name_ph') })),
    field(t('power'), h('input', { name: 'power', value: s.power || '', placeholder: '54348478', inputMode: 'decimal' })),
    group(t('formation_section_fighter'),
      pick('fighter', 'fighter', d.fighter), pick('skin', 'skin', d.skin),
      h('div', { class: 'fp-pair' }, field(t('set_name'), h('input', { name: 'set', maxLength: 40, value: d.set || '', placeholder: 'Conquérant' })), num('set_count', d.set_count, 5, t('set_count'))),
      h('div', { class: 'fp-grid4' }, GEAR.map((k) => num(`gear.${k}`, d.gear?.[k], 999, t(`gear_${k}`)))),
      h('div', { class: 'fp-pair' }, num('ultimate', d.ultimate, 999, t('ultimate')), num('gems', d.gems, 12, `${t('gems')} (/12)`))),
    group(t('drones'), [0, 1, 2].map((i) => withLevel('drone', `drones.${i}`, d.drones?.[i], t(`drone_${i + 1}`)))),
    group(t('engine'),
      field(t('engine'), h('input', { name: 'engine.name', list: 'dl-engine', maxLength: 60, value: d.engine?.name || '', autocomplete: 'off' })),
      h('div', { class: 'fp-pair' }, num('engine.rank', d.engine?.rank, 99, t('engine_rank')), num('engine.level', d.engine?.level, 999, t('level'))),
      h('small', { class: 'muted' }, t('engine_hint'))),
    group(t('base'),
      pick('pilot', 'pilot', d.pilot),
      field(t('module'), h('input', { name: 'module', maxLength: 40, value: d.module || '' })),
      withLevel('sentinel', 'sentinel', d.sentinel)),
    group(t('mecha_souls'), [0, 1, 2].map((i) => withLevel('mecha', `mecha.${i}`, d.mecha?.[i], t('mecha_n', { n: i + 1 })))),
    h('details', { class: 'fp-fs', open: STATS.some((k) => d.stats?.[k]) }, h('summary', {}, t('attributes')),
      h('div', { class: 'fp-grid2' }, STATS.map((k) => h('label', { class: 'field mini' }, h('span', {}, t(`stat_${k}`)),
        h('input', { name: `stats.${k}`, type: 'number', min: 0, inputMode: 'numeric', value: d.stats?.[k] || '' }))))),
    field(t('note'), h('textarea', { name: 'note', rows: 2, maxLength: 200, value: s.note || '' })),
    h('button', { class: 'btn primary wide', type: 'submit' }, t('save')),
    s.slot && h('button', { class: 'btn danger wide', type: 'button', onclick: act(async () => {
      if (!confirm(t('formation_clear_confirm', { n: slot }))) return;
      await api('DELETE', `/api/setups/${slot}`); close(); renderTab();
    }) }, t('formation_clear'))));
}
const GEAR = ['main', 'aux', 'missile', 'armor'];
const STATS = ['hp', 'main_atk', 'aux_atk', 'missile_atk', 'phys_def', 'energy_def', 'phys_pen', 'energy_pen'];

function catalogView(members) {
  // How many members run each pilot / drone / sentinel in at least one formation.
  const used = { fighter: new Map(), skin: new Map(), pilot: new Map(), drone: new Map(), sentinel: new Map(), mecha: new Map() };
  for (const m of members) for (const kind of Object.keys(used)) {
    const names = m.setups.flatMap((s) => {
      const d = s.data || {};
      if (kind === 'drone') return (d.drones || []).map((x) => x.name);
      if (kind === 'mecha') return (d.mecha || []).map((x) => x.name);
      if (kind === 'sentinel') return [d.sentinel?.name];
      return [d[kind] ?? s[kind]];
    });
    for (const name of new Set(names.filter(Boolean))) used[kind].set(name, (used[kind].get(name) || 0) + 1);
  }
  const kind = state.catalogKind;
  const nav = subtabs(CATALOG_KINDS.map((k) => [k, t(`cat_${k}`)]), kind, (k) => { state.catalogKind = k; state.catalogQuery = ''; renderTab(); });
  const $list = h('div', {});
  const norm = (s) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const fill = () => {
    const q = norm(state.catalogQuery || '');
    if (kind === 'gems') {
      $list.replaceChildren(h('p', { class: 'muted' }, t('gems_hint')), ...Object.entries(GEM_CABINS).map(([cabin, r]) => {
        const group = GEMS.filter((g) => g.cabin === cabin && (!q || norm(`${g.name || ''} ${g.effect.en} ${g.effect.fr}`).includes(q)));
        return group.length ? h('section', {},
          h('h3', { class: `rar-head rar-${r}` }, t(`cabin_${cabin}`)),
          h('div', { class: 'cat-grid' }, group.map((g) => h('div', { class: `cat-item with-pic rar-${r}` },
            gemIcon(r),
            h('b', {}, g.name || g.effect[uiLang] || g.effect.en),
            g.name && h('small', {}, g.effect[uiLang] || g.effect.en),
            h('small', {}, g.seen))))) : '';
      }));
      return;
    }
    if (kind === 'combos') {
      const combos = COMBOS.filter((c) => !q || norm(c.name).includes(q) || c.sentinels.some((x) => norm(x).includes(q)));
      $list.replaceChildren(
        h('p', { class: 'muted' }, t('combos_hint')),
        ...(combos.length ? combos.map((c) => h('article', { class: 'card combo' },
          h('div', { class: 'row' }, h('h3', { class: 'grow' }, c.name), h('span', { class: 'combo-value' }, c.value)),
          h('p', { class: 'combo-bonus' }, t(`stat_${c.stat}`)),
          h('div', { class: 'combo-pics' }, c.sentinels.flatMap((x, i) => [i ? h('span', { class: 'plus' }, '+') : null,
            h('figure', {}, portrait('sentinel', x, rarityOf('sentinel', x), { size: 'm' }), h('figcaption', {}, x))]))))
          : [h('p', { class: 'empty' }, t('catalog_none'))]));
      return;
    }
    const k = KIND_OF[kind];
    if (k === 'mecha') {
      const souls = MECHA_SOULS.filter((x) => !q || norm(x.name).includes(q) || norm(x.skill).includes(q));
      $list.replaceChildren(
        h('p', { class: 'muted' }, t('mecha_hint')),
        ...(souls.length ? souls.map((x) => {
          const n = used.mecha.get(x.name);
          return h('article', { class: `card soul rar-${x.rarity}` },
            portrait('mecha', x.name, x.rarity, { size: 'l' }),
            h('div', { class: 'grow' },
              h('div', { class: 'row' }, h('h3', { class: 'grow' }, x.name), n ? h('small', { class: 'used' }, t('used_by', { n })) : null, h('span', { class: 'rar' }, t(`rarity_${x.rarity}`))),
              h('p', { class: 'combo-bonus' }, x.skill),
              h('p', {}, x.desc[uiLang] || x.desc.en),
              h('div', { class: 'setup-parts' }, x.stats.map((st) => h('span', { class: 'tag' }, t(`stat_${st}`))))));
        }) : [h('p', { class: 'empty' }, t('catalog_none'))]));
      return;
    }
    const items = CATALOG[k].filter((x) => !q || norm(x.name).includes(q));
    $list.replaceChildren(k === 'fighter' || k === 'skin' ? h('p', { class: 'muted' }, t(`${k}s_hint`)) : '', ...(items.length ? RARITIES.map((r) => {
      const group = items.filter((x) => x.rarity === r);
      return group.length && h('section', {},
        h('h3', { class: `rar-head rar-${r}` }, `${t(`rarity_${r}`)} (${group.length})`),
        h('div', { class: 'cat-grid' }, group.map((x) => {
          const n = used[k].get(x.name);
          return h('div', { class: `cat-item with-pic cat-${k} rar-${r}` },
            portrait(k, x.name, r, { size: k === 'fighter' || k === 'skin' ? 'wide' : 'm' }),
            h('b', {}, x.name),
            x.combo && h('small', {}, x.grade ? `${x.grade} · ${x.combo}` : x.combo),
            x.damage && h('small', {}, `${x.grade} · ${t(`dmg_${x.damage}`)}`),
            x.kind && h('small', {}, `${x.grade} · ${t(`skin_${x.kind}`)}`),
            x.kind && h('small', {}, x.bonus ? x.bonus[uiLang] || x.bonus.en : t('skin_bonus_unknown')),
            n ? h('small', { class: 'used' }, t('used_by', { n })) : null);
        })));
    }).filter(Boolean) : [h('p', { class: 'empty' }, t('catalog_none'))]));
  };
  const search = h('input', { type: 'search', class: 'cat-search', placeholder: t('catalog_search'), value: state.catalogQuery || '',
    oninput: (e) => { state.catalogQuery = e.target.value; fill(); } });
  fill();
  return [nav, search, $list];
}

// ---------- chat ----------
const MSG_MAX = 4000;
// Long messages are folded after a few lines so one wall of text doesn't push the whole chat away.
function msgBody(text) {
  const p = richText(text, 'msg-body');
  if (text.length < 500 && text.split('\n').length <= 8) return p;
  p.classList.add('folded');
  const more = h('button', { class: 'link more', type: 'button', onclick: () => {
    const open = p.classList.toggle('folded');
    more.textContent = t(open ? 'show_more' : 'show_less');
  } }, t('show_more'));
  return [p, more];
}
// A small emoji panel: phones have their own emoji keyboard, PCs often don't.
const EMOJI = {
  recent: [],
  smileys: '😀 😁 😂 🤣 😅 😊 😉 😍 😘 😎 🤩 🥳 🤔 🤨 😐 🙄 😏 😴 😮 😱 😭 😢 😡 🤬 🤯 🥶 🥵 🤡 💀 👻 😈 🤖 👽 🙈 🙉 🙊'.split(' '),
  gestures: '👍 👎 👌 ✌️ 🤞 🤝 👏 🙌 🙏 💪 👋 🫡 👀 🫶 ✋ 👊 🤙 ☝️ 👉 👈'.split(' '),
  battle: '⚔️ 🗡️ 🛡️ 🏹 💣 💥 🔥 ⚡ 💫 ✨ 🚀 ✈️ 🛸 🎯 🏆 🥇 🥈 🥉 🎖️ 👑 💎 💰 🪙 🎁 📦 ⏰ ⏳ 🔔 📢 🚨 🆘 ✅ ❌ ⚠️ ❓ ❗ 💯 🆙'.split(' '),
  hearts: '❤️ 🧡 💛 💚 💙 💜 🖤 🤍 💔 ❣️ 💕 🎉 🎊 🍻 🍺 ☕ 🍕 🌙 ☀️ 🌍 🪐 ⭐ 🌟 🌈'.split(' '),
  flags: '🇫🇷 🇧🇪 🇨🇭 🇨🇦 🇬🇧 🇺🇸 🇩🇪 🇪🇸 🇮🇹 🇵🇹 🇧🇷 🇷🇺 🇺🇦 🇵🇱 🇹🇷 🇻🇳 🇮🇩 🇵🇭 🇹🇭 🇯🇵 🇰🇷 🇨🇳 🇹🇼 🇲🇦 🇩🇿'.split(' '),
};
function emojiPicker(onPick) {
  const recent = () => JSON.parse(localStorage.recentEmoji || '[]');
  const grid = h('div', { class: 'emoji-grid' });
  const fill = (cat) => {
    const list = cat === 'recent' ? recent() : EMOJI[cat];
    grid.replaceChildren(...(list.length ? list.map((e) => h('button', { type: 'button', class: 'emoji', onclick: () => {
      localStorage.recentEmoji = JSON.stringify([e, ...recent().filter((x) => x !== e)].slice(0, 24));
      onPick(e);
    } }, e)) : [h('p', { class: 'empty' }, t('emoji_none'))]));
    for (const b of tabs.children) b.classList.toggle('on', b.dataset.cat === cat);
  };
  const tabs = h('div', { class: 'emoji-tabs' }, Object.keys(EMOJI).map((cat) =>
    h('button', { type: 'button', 'data-cat': cat, title: t(`emoji_${cat}`), 'aria-label': t(`emoji_${cat}`), onclick: () => fill(cat) },
      { recent: '🕘', smileys: '😀', gestures: '👍', battle: '⚔️', hearts: '❤️', flags: '🏳️' }[cat])));
  fill(recent().length ? 'recent' : 'smileys');
  return h('div', { class: 'emoji-panel', hidden: true }, tabs, grid);
}
let $messages, $pins, oldestId, refreshPins;
const CH_ICON = { announcements: 'megaphone', war: 'sword', builds: 'star', officers: 'shield' };
const fold = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
// Pinned messages sit in a folding bar above the thread.
function renderPins(pins) {
  const ch = chan();
  refreshPins = async () => renderPins((await api('GET', `/api/channels/${ch.id}/pins`)).pins);
  for (const el of $messages.querySelectorAll('.msg')) {
    const on = pins.some((p) => String(p.id) === el.dataset.msg);
    el.classList.toggle('pinned', on);
    const btn = el.querySelector('.pin-btn'); if (btn) btn.textContent = t(on ? 'unpin' : 'pin');
  }
  if (!pins.length) { $pins.replaceChildren(); $pins.hidden = true; return; }
  $pins.hidden = false;
  const open = $pins.open;
  $pins.replaceChildren(
    h('summary', {}, glyph('pin'), t('pinned_n', { n: pins.length }), h('span', { class: 'pin-first' }, pins[0].body ? Array.from(pins[0].body).slice(0, 80).join('') : '📷')),
    ...pins.map((p) => h('div', { class: 'pin' },
      h('div', { class: 'pin-head' }, h('b', { class: `role-${p.role}` }, p.username), h('time', {}, fmtDate(p.created_at)),
        can('chat') && h('button', { class: 'link', onclick: act(async () => renderPins((await api('POST', `/api/messages/${p.id}/pin`, { pinned: false })).pins)) }, t('unpin'))),
      p.body && richText(p.body, 'pin-body'),
      p.image && h('img', { class: 'msg-img', src: `/uploads/${p.image}`, alt: '', loading: 'lazy' }))));
  $pins.open = open;
}
// The chat charter: open until the member has read the current version, editable by officers.
function rulesCard({ rules, updated_at }) {
  const text = rules || t('chat_rules_default');
  const seen = Number(localStorage.chatRulesSeen || 0) >= (updated_at || 1);
  const body = h('div', { class: 'rules-body' }, richText(text, 'rules-text'));
  const card = h('details', { class: 'rules', open: !seen },
    h('summary', {}, glyph('flag'), t('chat_rules')), body,
    h('div', { class: 'row' },
      !seen && h('button', { class: 'btn primary', onclick: () => { localStorage.chatRulesSeen = String(updated_at || 1); card.open = false; card.querySelector('.btn.primary')?.remove(); } }, t('rules_read')),
      can('chat') && h('button', { class: 'btn quiet', onclick: () => {
        const ta = h('textarea', { rows: 8, maxLength: 3000, value: text });
        body.replaceChildren(ta, h('div', { class: 'row' },
          h('button', { class: 'btn primary', onclick: act(async () => { const r = await api('PUT', '/api/chat-rules', { rules: ta.value }); localStorage.chatRulesSeen = String(r.updated_at); renderTab(); }) }, t('save')),
          h('button', { class: 'btn quiet', onclick: () => renderTab() }, t('cancel'))));
      } }, t('edit'))));
  return card;
}
// Game slang for the translation: abbreviations written out, game words kept or worded per language.
async function openGlossarySheet() {
  const { entries } = await api('GET', '/api/glossary');
  const edit = can('chat');
  const line = (e) => h(edit ? 'button' : 'div', { class: 'row glossary-row', type: edit ? 'button' : null, onclick: edit ? () => { closeList(); openGlossaryEntry(e); } : null },
    h('b', {}, e.term),
    h('span', { class: 'grow muted' }, e.kind === 'abbr' ? `→ ${e.meaning}`
      : Object.keys(e.fixed).length ? Object.entries(e.fixed).map(([k, v]) => `${k}: ${v}`).join(' · ') : t('glossary_kept')));
  const abbr = entries.filter((e) => e.kind === 'abbr'), terms = entries.filter((e) => e.kind === 'term');
  const closeList = sheet(t('glossary'), () => [
    h('p', { class: 'muted' }, t('glossary_intro')),
    edit && h('button', { class: 'btn primary wide', type: 'button', onclick: () => { closeList(); openGlossaryEntry(); } }, t('glossary_add')),
    h('h3', {}, t('glossary_abbr')), h('div', { class: 'glossary-list' }, abbr.length ? abbr.map(line) : h('p', { class: 'muted' }, '—')),
    h('h3', {}, t('glossary_terms')), h('div', { class: 'glossary-list' }, terms.length ? terms.map(line) : h('p', { class: 'muted' }, '—')),
  ]);
}
function openGlossaryEntry(e) {
  const langs = Object.keys(LANGS);
  sheet(e ? e.term : t('glossary_add'), (close) => h('form', { onsubmit: act(async (ev) => {
    const f = new FormData(ev.target);
    const kind = f.get('kind');
    const fixed = {};
    for (const l of langs) { const v = String(f.get(`fixed_${l}`) || '').trim(); if (v) fixed[l] = v; }
    const body = { kind, term: f.get('term'), meaning: f.get('meaning') || '', fixed };
    await api(e ? 'PATCH' : 'POST', e ? `/api/glossary/${e.id}` : '/api/glossary', body);
    close(); openGlossarySheet();
  }) },
    h('div', { class: 'field' }, h('span', {}, t('glossary_kind')), chips('kind', [['abbr', t('glossary_abbr_one')], ['term', t('glossary_term_one')]], e?.kind || 'abbr')),
    field(t('glossary_term'), h('input', { name: 'term', required: true, maxLength: 40, value: e?.term || '', placeholder: 'gg' })),
    field(t('glossary_meaning'), h('input', { name: 'meaning', maxLength: 120, value: e?.meaning || '', placeholder: 'good game' }), t('glossary_meaning_hint')),
    h('details', { class: 'field', open: !!(e && Object.keys(e.fixed).length) }, h('summary', {}, t('glossary_fixed')),
      h('small', { class: 'muted' }, t('glossary_fixed_hint')),
      langs.map((l) => field(LANGS[l], h('input', { name: `fixed_${l}`, maxLength: 60, value: e?.fixed?.[l] || '' })))),
    h('button', { class: 'btn primary wide', type: 'submit' }, t('save')),
    e && h('button', { class: 'btn quiet wide', type: 'button', onclick: act(async () => {
      if (!confirm(t('glossary_remove_confirm', { name: e.term }))) return;
      await api('DELETE', `/api/glossary/${e.id}`); close(); openGlossarySheet();
    }) }, t('glossary_remove'))));
}
// Message text with @mentions picked out; a mention of me is highlighted.
function richText(text, cls) {
  const me = fold(state.me.username);
  const parts = text.split(/(@[\p{L}\p{N}_.-]+)/u);
  return h('p', { class: cls }, parts.map((part, i) => {
    if (i % 2 === 0) return part;
    const n = fold(part.slice(1));
    const mine = n === me || n === 'all' || n === 'tous' || ((n === 'officers' || n === 'officiers') && isOfficer());
    return h('span', { class: `mention${mine ? ' me' : ''}` }, part);
  }));
}
const mentionsMe = (body) => { const b = fold(body || ''); return b.includes('@' + fold(state.me.username)) || /(^|\s)@(all|tous)\b/.test(b) || (isOfficer() && /(^|\s)@(officers|officiers)\b/.test(b)); };
const chan = () => state.channels.find((c) => c.slug === state.channel) || state.channels[0];
async function viewChat() {
  const ch = chan();
  const [{ messages, pins }, rules] = await Promise.all([
    api('GET', `/api/channels/${ch.id}/messages`), api('GET', '/api/chat-rules'), state.members.length ? null : loadMembers()]);
  if (state.tab !== 'chat') return;
  oldestId = messages[0]?.id;
  markSeen(ch.id, messages.at(-1)?.id);
  $messages = h('div', { class: 'messages' });
  $pins = h('details', { class: 'pins', hidden: true });
  const draftKey = `draft:${ch.slug}`;
  const input = h('textarea', { rows: 2, maxLength: MSG_MAX, placeholder: t('message_ph', { name: t(`ch_${ch.slug}`) }), 'aria-label': t('message_ph', { name: t(`ch_${ch.slug}`) }) });
  input.value = localStorage[draftKey] || '';
  let pendingImage = null;
  const preview = h('div', { class: 'preview' });
  const counter = h('span', { class: 'counter', 'aria-live': 'polite' });
  const composer = h('div', { class: 'composer' });
  const grow = () => {
    input.style.height = '';
    if (!composer.classList.contains('big')) input.style.height = Math.min(input.scrollHeight + 2, innerHeight * .4) + 'px';
    const left = MSG_MAX - input.value.length;
    counter.textContent = left < 500 ? String(left) : '';
    counter.classList.toggle('low', left < 100);
  };
  const send = act(async () => {
    const body = input.value.trim();
    if (!body && !pendingImage) return;
    let image = null;
    if (pendingImage) image = (await api('POST', '/api/upload', pendingImage)).image;
    await api('POST', `/api/channels/${ch.id}/messages`, { body, image });
    input.value = ''; pendingImage = null; preview.replaceChildren(); delete localStorage[draftKey];
    composer.classList.remove('big'); grow(); picker.hidden = true;
  });
  // Desktop: Enter sends, Shift+Enter makes a new line. Phones: Enter is a new line, the button sends.
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing) return;
    if (e.ctrlKey || e.metaKey || (!e.shiftKey && !matchMedia('(pointer: coarse)').matches)) send(e);
  });
  input.addEventListener('input', () => { grow(); suggest(); if (input.value) localStorage[draftKey] = input.value; else delete localStorage[draftKey]; });
  // @mention suggestions: type @ and the first letters of a name.
  const sugg = h('div', { class: 'mention-sugg', hidden: true });
  const suggest = () => {
    const m = /(^|\s)@([\p{L}\p{N}_.-]*)$/u.exec(input.value.slice(0, input.selectionStart));
    if (!m) { sugg.hidden = true; return; }
    const q = fold(m[2]);
    const names = [...(can('chat') ? ['all'] : []), 'officers', ...state.members.filter((u) => u.status === 'active' && u.id !== state.me.id).map((u) => u.username)]
      .filter((n) => fold(n).startsWith(q)).slice(0, 6);
    sugg.hidden = !names.length;
    sugg.replaceChildren(...names.map((n) => h('button', { type: 'button', onmousedown: (e) => e.preventDefault(), onclick: () => {
      const end = input.selectionStart, start = end - m[2].length;
      input.value = input.value.slice(0, start) + n + ' ' + input.value.slice(end);
      input.selectionStart = input.selectionEnd = start + n.length + 1;
      sugg.hidden = true; input.focus(); input.dispatchEvent(new Event('input'));
    } }, n === 'all' || n === 'officers' ? [glyph(n === 'all' ? 'users' : 'shield'), '@' + n, h('small', {}, t(`mention_${n}`))] : [avatar(n, { size: 's' }), '@' + n])));
  };
  const file = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true, onchange: () => {
    pendingImage = file.files[0] || null;
    preview.replaceChildren(pendingImage ? h('img', { src: URL.createObjectURL(pendingImage), alt: '' }) : '',
      pendingImage ? h('button', { class: 'link', onclick: () => { pendingImage = null; file.value = ''; preview.replaceChildren(); } }, t('cancel')) : '');
  } });
  const picker = emojiPicker((emo) => {
    const { selectionStart: a, selectionEnd: b, value } = input;
    input.value = value.slice(0, a) + emo + value.slice(b);
    input.selectionStart = input.selectionEnd = a + emo.length;
    input.dispatchEvent(new Event('input'));
    if (!matchMedia('(pointer: coarse)').matches) input.focus();
  });
  const iconBtn = (label, glyph, onclick) => h('button', { class: 'btn quiet icon-btn', type: 'button', title: label, 'aria-label': label, onclick }, glyph);
  composer.append(preview, picker, sugg,
    h('div', { class: 'row' },
      h('div', { class: 'tools' },
        iconBtn(t('add_image'), '+', () => file.click()), file,
        iconBtn(t('emoji'), '☺', () => { picker.hidden = !picker.hidden; }),
        iconBtn(t('expand'), '⤢', () => { composer.classList.toggle('big'); grow(); input.focus(); })),
      input,
      h('div', { class: 'tools' }, h('button', { class: 'btn primary', onclick: send }, t('send')), counter)),
    h('p', { class: 'composer-hint' }, t('composer_hint')));

  show(
    h('div', { class: 'channels', role: 'tablist' }, state.channels.map((c) =>
      h('a', { href: `#chat/${c.slug}`, class: c.slug === ch.slug ? 'on' : '', role: 'tab' }, glyph(CH_ICON[c.slug] || 'hash'), t(`ch_${c.slug}`)))),
    rulesCard(rules),
    (state.translate || can('chat')) && h('button', { class: 'link glossary-link', onclick: act(openGlossarySheet) }, glyph('chat'), t('glossary')),
    $pins,
    $messages,
    ch.can_write ? composer : h('p', { class: 'read-only' }, glyph('megaphone'), t(ch.slug === 'announcements' ? 'announce_only' : 'officers_only_write')),
  );
  renderPins(pins);
  document.querySelector('.channels a.on')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  requestAnimationFrame(grow);
  if (messages.length === 50) $messages.append(h('button', { class: 'link older', onclick: act(loadOlder) }, t('older')));
  if (!messages.length) $messages.append(h('p', { class: 'empty' }, t('no_messages'), ' ', t('mention_tip')));
  let prev = null;
  for (const m of messages) { $messages.append(messageEl(m, prev)); prev = m; }
  lastShown = prev;
  $messages.scrollTop = $messages.scrollHeight;
}
async function loadOlder() {
  const { messages } = await api('GET', `/api/channels/${chan().id}/messages?before=${oldestId}`);
  const btn = $messages.querySelector('.older');
  const before = $messages.scrollHeight;
  let prev = null;
  const nodes = messages.map((m) => { const el = messageEl(m, prev); prev = m; return el; });
  btn.after(...nodes);
  if (messages.length < 50) btn.remove();
  oldestId = messages[0]?.id ?? oldestId;
  $messages.scrollTop += $messages.scrollHeight - before;
}
function messageEl(m, prev) {
  const mine = m.user_id === state.me.id;
  const grouped = prev && prev.user_id === m.user_id && m.created_at - prev.created_at < 300000;
  const tr = h('p', { class: 'translation', hidden: true });
  const rx = h('div', { class: 'reactions' });
  const quick = h('div', { class: 'react-quick', hidden: true }, state.reactions.map((e) =>
    h('button', { type: 'button', onclick: act(async () => { quick.hidden = true; el.setReactions((await api('POST', `/api/messages/${m.id}/react`, { emoji: e })).reactions); }) }, e)));
  const el = h('div', { class: `msg${mine ? ' mine' : ''}${grouped ? ' grouped' : ''}${m.pinned_at ? ' pinned' : ''}${!mine && mentionsMe(m.body) ? ' for-me' : ''}`, 'data-msg': m.id },
    prev && !sameDay(prev.created_at, m.created_at) || !prev ? h('div', { class: 'day' }, new Date(m.created_at).toLocaleDateString(uiLang, { weekday: 'long', day: 'numeric', month: 'long' })) : null,
    !grouped && liveAvatar(m.user_id, m.username, { role: m.role, size: 'm' }),
    !grouped && h('div', { class: 'msg-head' }, h('b', { class: `role-${m.role}` }, m.username), h('time', {}, fmtTime(m.created_at))),
    m.body && msgBody(m.body),
    m.image && h('a', { href: `/uploads/${m.image}`, target: '_blank', rel: 'noopener' }, h('img', { class: 'msg-img', src: `/uploads/${m.image}`, alt: '', loading: 'lazy' })),
    tr,
    rx, quick,
    h('div', { class: 'msg-actions' },
      h('button', { class: 'link', title: t('react'), onclick: () => { quick.hidden = !quick.hidden; } }, '☺+'),
      state.translate && m.body && !mine && h('button', { class: 'link', onclick: act(async (e) => {
        if (!tr.hidden) { tr.hidden = true; e.target.textContent = t('translate'); return; }
        const r = await api('POST', `/api/messages/${m.id}/translate`);
        tr.textContent = r.text; tr.hidden = false; e.target.textContent = t('hide_translation');
      }) }, t('translate')),
      can('chat') && h('button', { class: 'link pin-btn', onclick: act(async () => {
        const pinned = el.classList.contains('pinned');
        renderPins((await api('POST', `/api/messages/${m.id}/pin`, { pinned: !pinned })).pins);
      }) }, t(m.pinned_at ? 'unpin' : 'pin')),
      (mine || can('chat')) && h('button', { class: 'link', onclick: act(async () => { if (confirm(t(mine ? 'delete_message' : 'remove_message', { name: m.username }))) await api('DELETE', `/api/messages/${m.id}`); }) }, t('delete'))),
  );
  // Reactions grouped by emoji, mine highlighted, names on hover.
  el.setReactions = (list) => {
    const by = new Map();
    for (const r of list) by.set(r.emoji, [...(by.get(r.emoji) || []), r]);
    rx.replaceChildren(...[...by].map(([e, rs]) => h('button', {
      type: 'button', class: `rx${rs.some((r) => r.user_id === state.me.id) ? ' on' : ''}`, title: rs.map((r) => r.username).join(', '),
      onclick: act(async () => el.setReactions((await api('POST', `/api/messages/${m.id}/react`, { emoji: e })).reactions)),
    }, e, h('b', {}, String(rs.length)))));
  };
  el.setReactions(m.reactions || []);
  if (state.translate && state.me.auto_translate && m.body && !mine) {
    api('POST', `/api/messages/${m.id}/translate`).then((r) => { if (!r.same) { tr.textContent = r.text; tr.hidden = false; } }).catch(() => {});
  }
  return el;
}
let lastShown = null;
function onMessage(m) {
  const ch = chan();
  if (state.tab !== 'chat' || m.channel_id !== ch.id || !$messages?.isConnected) { if (m.user_id !== state.me.id) setBadge('chat', true); return; }
  const nearBottom = $messages.scrollHeight - $messages.scrollTop - $messages.clientHeight < 120;
  $messages.querySelector('.empty')?.remove();
  $messages.append(messageEl(m, lastShown));
  lastShown = m;
  markSeen(ch.id, m.id);
  if (nearBottom || m.user_id === state.me.id) $messages.scrollTop = $messages.scrollHeight;
}

// ---------- guild ----------
async function viewGuild() {
  state.guildView ||= 'main';
  const nav = subtabs([['main', t('sub_guild')], ['roles', t('sub_roles')]], state.guildView, (v) => {
    state.guildView = v; history.replaceState(null, '', v === 'roles' ? '#guild/roles' : '#guild'); renderTab();
  });
  return state.guildView === 'roles' ? viewRoles(nav) : viewGuildMain(nav);
}

async function viewGuildMain(nav) {
  const officer = isOfficer();
  const recruiter = can('recruit');
  const [members, { roster }, rem, inv, log] = await Promise.all([
    loadMembers(), api('GET', '/api/roster'), api('GET', '/api/reminders'),
    recruiter ? api('GET', '/api/invites') : { invites: [] }, officer ? api('GET', '/api/audit') : { entries: [] },
  ]);
  if (state.tab !== 'guild' || state.guildView !== 'main') return;
  const pending = members.filter((m) => m.status === 'pending');
  const actives = members.filter((m) => m.status === 'active');
  const post = (url, body, ask) => act(async () => { if (!ask || confirm(ask)) await api('POST', url, body); });
  // Removing an officer stays with the leader, whatever the powers say.
  const canDrop = (role) => role !== 'leader' && (role === 'member' ? can('departures') : state.me.role === 'leader');

  // Someone took a member's account with their code, or they forgot their password: a new 24-hour code.
  const canReset = (m) => can('recruit') && (m.id === state.me.id || m.role === 'member' || (m.role === 'officer' && state.me.role === 'leader'));
  const resetAccess = (m) => act(async () => {
    if (!confirm(t('reset_confirm', { name: m.username }))) return;
    openRecruitSheet(await api('POST', `/api/members/${m.id}/reset-access`));
    renderTab();
  });
  const memberRow = (m) => {
    const canRemove = m.id !== state.me.id && canDrop(m.role);
    return h('details', { class: 'member' },
      h('summary', {},
        liveAvatar(m.id, m.username, { role: m.role }),
        h('span', { class: `grow role-${m.role}` }, m.username, presenceLabel(m.id)),
        officer && !m.has_push && h('span', { class: 'tag warn' }, t('no_push')),
        h('span', { class: 'muted' }, t(`role_${m.role}`))),
      canRemove || canReset(m) ? h('div', { class: 'row wrap' },
        canReset(m) && h('button', { class: 'btn', onclick: resetAccess(m) }, t('reset_access')),
        canRemove && h('button', { class: 'btn danger', onclick: post(`/api/members/${m.id}/remove`, null, t('remove_confirm', { name: m.username })) }, t('remove'))) : null);
  };

  const inRoster = new Set(roster.filter((r) => r.account).map((r) => r.account.id));
  const topPower = Math.max(1, ...roster.map((r) => r.power || 0));
  const editRow = can('roster') || can('departures');
  // One tap gives a player on the in-game list their code: a first code, or a new one if they already have an account.
  const codeFor = (r) => {
    if (!can('recruit')) return false;
    if (!r.account) return true;
    const m = members.find((x) => x.id === r.account.id);
    return !!m && m.status === 'active' && canReset(m);
  };
  const rosterCode = (r) => act(async () => {
    if (r.account && !confirm(t('reset_confirm', { name: r.account.username }))) return;
    openRecruitSheet(await api('POST', `/api/roster/${r.id}/code`));
    renderTab();
  });
  const rosterRow = (r) => codeFor(r)
    ? h('div', { class: 'row' }, h('div', { class: 'grow' }, rosterLine(r)),
      h('button', { class: 'btn', type: 'button', onclick: rosterCode(r) }, t('code_btn')))
    : rosterLine(r);
  const rosterLine = (r) => h(editRow ? 'button' : 'div', { class: 'row roster-row', type: editRow ? 'button' : null, onclick: editRow ? () => openRosterSheet(r, canDrop(r.account ? (members.find((m) => m.id === r.account.id)?.role || 'member') : 'member'), members, roster) : null },
    liveAvatar(r.account?.status === 'active' && r.account.id, r.name, { role: r.game_role }),
    h('span', { class: `grow role-${r.game_role}` }, r.name, h('small', { class: 'muted' }, `${t(`role_${r.game_role}`)} · ${t('lv', { n: r.level || '?' })}`),
      meter(r.power || 0, topPower, { tone: 'gold', label: t('power') })),
    h('span', { class: 'power' }, fmtPower(r.power)),
    r.account?.status === 'active' ? h('span', { class: 'tag' }, t('in_app'))
      : r.account ? h('span', { class: 'tag warn' }, t('waiting_short')) : h('span', { class: 'tag muted' }, t('not_in_app')));

  const named = inv.invites.filter((i) => i.name);
  const generic = inv.invites.filter((i) => !i.name);
  const inApp = roster.filter((r) => r.account?.status === 'active').length;
  const totalPower = roster.reduce((n, r) => n + (r.power || 0), 0);
  show(
    nav,
    h('h1', {}, state.config.guildName),
    roster.length ? h('div', { class: 'stats' },
      stat(`${roster.length}/20`, t('vs_in_guild'), 'users', 'cyan'),
      stat(fmtPower(totalPower), t('vs_total_power'), 'bolt', 'gold'),
      stat(`${inApp}/${roster.length}`, t('vs_in_app'), 'check', 'ok')) : null,
    roster.length ? h('div', { class: 'card gauge-card' },
      h('div', { class: 'row' }, h('span', { class: 'grow' }, t('vs_app_coverage')), h('b', {}, `${Math.round((inApp / roster.length) * 100)}%`)),
      meter(inApp, roster.length, { tone: 'ok' })) : null,

    recruiter && h('section', {},
      h('button', { class: 'btn primary wide', onclick: () => openRecruitSheet() }, t('recruit')),
      named.length ? h('div', { class: 'card list' }, named.map((i) => h('div', { class: 'row' },
        h('span', { class: 'grow' }, h('b', { class: 'code' }, i.code), ' ', h('span', { class: 'muted' }, t(i.reset ? 'reset_for' : 'invite_for', { name: i.name })), ' ', h('small', { class: 'muted' }, t('expires_in', { t: fmtLeft(i.expires_at) }))),
        h('button', { class: 'btn', onclick: () => openRecruitSheet(i) }, t('show_message')),
        h('button', { class: 'btn quiet', onclick: act(() => api('DELETE', `/api/invites/${i.id}`).then(renderTab)) }, t('revoke'))))) : null),

    recruiter && pending.length ? h('section', { class: 'card attention' }, h('h2', {}, t('waiting')), pending.map((m) =>
      h('div', { class: 'row' }, h('span', { class: 'grow' }, m.username, ' ',
          inRoster.has(m.id) ? h('span', { class: 'tag' }, t('in_roster')) : h('span', { class: 'tag warn' }, t('not_in_roster'))),
        h('button', { class: 'btn quiet', onclick: post(`/api/members/${m.id}/remove`) }, t('reject')),
        h('button', { class: 'btn primary', onclick: post(`/api/members/${m.id}/approve`) }, t('approve'))))) : null,

    h('section', {}, h('h2', {}, titled('users', t('roster_title', { n: roster.length }))),
      h('div', { class: 'card list' }, roster.length ? roster.map(rosterRow) : h('p', { class: 'muted' }, t('roster_empty'))),
      can('roster') && h('button', { class: 'btn wide', onclick: () => openRosterSheet(null, false, members, roster) }, t('roster_add'))),

    h('section', {}, h('h2', {}, `${t('members')} (${actives.length}) · `, onlineCount()),
      h('div', { class: 'card list' }, [...actives].sort((a, b) => isOnline(b.id) - isOnline(a.id)).map(memberRow))),
    officer && guildLanguages(actives),

    recruiter && generic.length ? h('details', { class: 'history' }, h('summary', {}, t('recruit_others')),
      h('div', { class: 'card list' }, generic.map((i) => h('div', { class: 'row' },
        h('code', { class: 'grow' }, i.code),
        h('span', { class: 'muted' }, t('invite_uses', { n: i.uses, max: i.max_uses })),
        h('button', { class: 'btn', onclick: () => copyInvite(i.code) }, t('copy_link')),
        h('button', { class: 'btn quiet', onclick: act(() => api('DELETE', `/api/invites/${i.id}`).then(renderTab)) }, t('revoke')))))) : null,

    h('section', {}, h('h2', {}, t('reminders')),
      h('div', { class: 'card list' },
        rem.reminders.length ? rem.reminders.map((r) => h('div', { class: 'row' },
          h('div', { class: 'grow' }, h('b', {}, r.title), h('p', { class: 'muted' }, [fmtDate(r.fire_at), r.repeat !== 'none' && t(`repeat_${r.repeat}`).toLowerCase(), r.body].filter(Boolean).join(', '))),
          can('reminders') && h('button', { class: 'btn quiet', onclick: act(() => api('DELETE', `/api/reminders/${r.id}`)) }, t('delete')))) : h('p', { class: 'muted' }, t('no_reminders'))),
      can('reminders') && h('button', { class: 'btn wide', onclick: openReminderSheet }, t('new_reminder'))),

    settingsSection(),

    officer && h('details', { class: 'history' }, h('summary', {}, t('history')),
      log.entries.map((a) => h('p', {}, h('time', { class: 'muted' }, fmtDate(a.created_at) + ' '), t(`a_${a.action}`, a)))),
  );
}

// Which languages the members read, so the officer knows which ones chat translation needs
// (LibreTranslate on the NAS downloads them one by one: TRANSLATE_LANGS in the .env).
function guildLanguages(actives) {
  const counts = {};
  for (const m of actives) counts[m.lang || 'en'] = (counts[m.lang || 'en'] || 0) + 1;
  const langs = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  const codes = [...new Set(['en', ...langs.map(([c]) => c)])].join(',');
  return h('section', {}, h('h2', {}, t('guild_langs')),
    h('div', { class: 'card list' },
      langs.map(([c, n]) => h('div', { class: 'row' }, h('span', { class: 'grow' }, LANGS[c] || c), h('b', {}, String(n)))),
      h('p', { class: 'muted' }, t('guild_langs_hint')), h('code', {}, `TRANSLATE_LANGS=${codes}`)));
}

// Roles & powers: who is who, and what officers and members may do. Only the leader changes it.
async function viewRoles(nav) {
  const [members, { powers, table }] = await Promise.all([loadMembers(), api('GET', '/api/powers')]);
  if (state.tab !== 'guild' || state.guildView !== 'roles') return;
  const lead = state.me.role === 'leader';
  const actives = members.filter((m) => m.status === 'active');
  const post = (url, body, ask) => act(async () => { if (!ask || confirm(ask)) await api('POST', url, body); });
  const roleRow = (m) => {
    const mine = m.id === state.me.id;
    return h('div', { class: 'row wrap role-row' },
      avatar(m.username, { role: m.role }),
      h('span', { class: `grow role-${m.role}` }, m.username),
      lead && !mine && m.role !== 'leader'
        ? h('div', { class: 'seg' }, ['officer', 'member'].map((r) => h('button', {
          type: 'button', class: m.role === r ? 'on' : null, 'aria-pressed': String(m.role === r),
          onclick: m.role === r ? null : post(`/api/members/${m.id}/role`, { role: r }),
        }, t(`role_${r}`))),
        h('button', { type: 'button', class: 'quiet', title: t('make_leader'), 'aria-label': t('make_leader'), onclick: post(`/api/members/${m.id}/role`, { role: 'leader' }, t('leader_confirm', { name: m.username })) }, '👑'))
        : h('span', { class: 'tag' }, t(`role_${m.role}`)));
  };
  const box = (role, p) => h('input', {
    type: 'checkbox', checked: table[role][p], disabled: !lead, 'aria-label': `${t(`role_${role}`)}: ${t(`p_${p}`)}`,
    onchange: act(async (e) => {
      await api('PUT', '/api/powers', { table: { [role]: { [p]: e.target.checked } } });
      toast(t('powers_saved'));
    }),
  });
  show(
    nav,
    h('h1', {}, t('sub_roles')),
    h('section', {}, h('h2', {}, t('roles_who')), h('div', { class: 'card list' }, actives.map(roleRow))),
    h('section', {}, h('h2', {}, t('roles_powers')),
      h('p', { class: 'muted' }, lead ? t('roles_intro') : t('roles_readonly')),
      h('div', { class: 'card' }, h('table', { class: 'powers' },
        h('thead', {}, h('tr', {}, h('th', {}, ''), ['leader', 'officer', 'member'].map((r) => h('th', {}, t(`role_${r}`))))),
        h('tbody', {}, powers.map((p) => h('tr', {},
          h('th', { scope: 'row' }, h('b', {}, t(`p_${p}`)), h('small', { class: 'muted' }, t(`p_${p}_d`))),
          h('td', {}, h('input', { type: 'checkbox', checked: true, disabled: true, 'aria-label': `${t('role_leader')}: ${t(`p_${p}`)}` })),
          h('td', {}, box('officer', p)),
          h('td', {}, box('member', p))))))),
      h('p', { class: 'muted' }, t('roles_note'))),
  );
}

async function copyInvite(code) {
  const link = `${location.origin}/?invite=${code}`;
  try { await navigator.clipboard.writeText(link); toast(t('copied')); } catch { prompt(t('copy_link'), link); }
}
const copyText = async (text) => {
  try { await navigator.clipboard.writeText(text); toast(t('message_copied')); } catch { prompt(t('copy_message'), text); }
};

// Recruit: the officer types the player's in-game name and gets a 6-digit code plus a message
// to paste in the game chat, where links cannot be clicked. Pass an open invite to show its message again.
function openRecruitSheet(existing) {
  const addr = state.config.address || location.host;
  const spaced = addr.replace(/\./g, ' . ');
  const lang = localStorage.recruitLang || uiLang;
  const langPick = h('select', { name: 'lang' }, Object.keys(BRIEFS).map((c) => h('option', { value: c, selected: c === lang }, LANGS[c] || c)));
  const showCode = (close, inv) => {
    const hours = Math.max(1, Math.round((inv.expires_at - Date.now()) / 3600e3));
    const box = h('div');
    const fill = () => {
      const l = langPick.value; localStorage.recruitLang = l;
      const vars = { name: inv.name, guild: state.config.appShort || 'WFG', code: inv.code, h: hours };
      const msg = brief(l, { ...vars, addr }), alt = brief(l, { ...vars, addr: spaced });
      const len = [...msg].length;
      box.replaceChildren(
        h('p', { class: 'big-code' }, inv.code),
        h('p', {}, t('recruit_paste', { name: inv.name })),
        h('p', { class: 'brief' }, msg),
        // The game chat cuts messages at about 125 characters.
        len > 125 ? h('p', { class: 'tag warn' }, t('brief_too_long', { n: len })) : '',
        h('button', { class: 'btn primary wide', type: 'button', onclick: () => copyText(msg) }, t('copy_message')),
        h('p', { class: 'muted' }, t('recruit_spelled')),
        h('p', { class: 'brief' }, alt),
        h('button', { class: 'btn wide', type: 'button', onclick: () => copyText(alt) }, t('copy_message')),
        h('p', { class: 'muted' }, t(inv.reset ? 'reset_steps' : 'recruit_steps')),
        h('p', { class: 'muted' }, t('recruit_public')));
    };
    langPick.onchange = fill;
    fill();
    return [field(t('recruit_lang'), langPick), box, h('button', { class: 'btn quiet wide', type: 'button', onclick: close }, t('close_call'))];
  };
  if (existing) return sheet(t(existing.reset ? 'reset_ready' : 'recruit_ready', { name: existing.name }), (close) => showCode(close, existing));
  sheet(t('recruit'), (close) => {
    const wrap = h('div');
    const form = h('form', { onsubmit: act(async (e) => {
      const name = new FormData(e.target).get('name');
      const inv = await api('POST', '/api/invites', { name });
      wrap.replaceChildren(...showCode(close, inv));
      renderTab();
    }) },
      field(t('recruit_name'), h('input', { name: 'name', required: true, maxLength: 32, autocomplete: 'off' }), t('recruit_name_hint')),
      h('button', { class: 'btn primary wide', type: 'submit' }, t('recruit_make')));
    wrap.append(form);
    return wrap;
  });
}
// Accepts 54248277, 54 248 277, 54.2M or 54,2M.
const parsePower = (v) => {
  const m = /^([\d\s.,]+)\s*([kmb]?)$/i.exec(String(v || '').trim());
  if (!m) return 0;
  const unit = { k: 1e3, m: 1e6, b: 1e9 }[m[2].toLowerCase()] || 1;
  const num = unit === 1 ? Number(m[1].replace(/[\s.,]/g, '')) : Number(m[1].replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(num) ? Math.round(num * unit) : 0;
};
function openRosterSheet(r, canLeave = false, members = [], roster = []) {
  const edit = can('roster');
  // Accounts already tied by hand to another line are left out of the list.
  const taken = new Set(roster.filter((x) => x.linked && x.id !== r?.id).map((x) => x.user_id));
  const accounts = members.filter((m) => !taken.has(m.id)).sort((a, b) => a.username.localeCompare(b.username));
  sheet(r ? r.name : t('roster_add'), (close) => h('form', { onsubmit: act(async (e) => {
    const f = new FormData(e.target);
    const body = { name: f.get('name'), game_role: f.get('game_role'), level: Number(f.get('level')) || 0, power: parsePower(f.get('power')) };
    if (f.has('user_id')) body.user_id = f.get('user_id') ? Number(f.get('user_id')) : null;
    await api(r ? 'PATCH' : 'POST', r ? `/api/roster/${r.id}` : '/api/roster', body);
    close(); renderTab();
  }) },
    edit && [
      field(t('username'), h('input', { name: 'name', required: true, maxLength: 32, value: r?.name || '' })),
      h('div', { class: 'field' }, h('span', {}, t('game_role')), chips('game_role', ['leader', 'officer', 'member'].map((v) => [v, t(`role_${v}`)]), r?.game_role || 'member')),
      field(t('level'), h('input', { name: 'level', type: 'number', min: 0, max: 999, inputMode: 'numeric', value: r?.level || '' })),
      field(t('power'), h('input', { name: 'power', value: r?.power || '', placeholder: '54248277', inputMode: 'decimal' })),
      field(t('roster_account'), h('select', { name: 'user_id' },
        h('option', { value: '', selected: !r?.linked }, t('roster_account_auto')),
        accounts.map((m) => h('option', { value: m.id, selected: !!r?.linked && r.user_id === m.id }, m.username))), t('roster_account_hint')),
      h('button', { class: 'btn primary wide', type: 'submit' }, t('save'))],
    // Someone left the guild in the game: off the roster and out of the app in one tap.
    r && canLeave && can('departures') && h('button', { class: 'btn danger wide', type: 'button', onclick: act(async () => {
      if (!confirm(t('left_confirm', { name: r.name }))) return;
      await api('POST', `/api/roster/${r.id}/left`); close(); renderTab();
    }) }, t('left_guild')),
    r && edit && h('button', { class: 'btn quiet wide', type: 'button', onclick: act(async () => {
      if (!confirm(t('roster_remove_confirm', { name: r.name }))) return;
      await api('DELETE', `/api/roster/${r.id}`); close(); renderTab();
    }) }, t('roster_remove'))));
}
function openReminderSheet() {
  const d = new Date(Date.now() + 3600e3); d.setSeconds(0, 0);
  const local = new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  sheet(t('new_reminder'), (close) => h('form', { onsubmit: act(async (e) => {
    const f = new FormData(e.target);
    await api('POST', '/api/reminders', { title: f.get('title'), body: f.get('body'), fire_at: new Date(f.get('when')).getTime(), repeat: f.get('repeat') });
    close();
  }) },
    field(t('title'), h('input', { name: 'title', required: true, maxLength: 80, placeholder: t('title_ph') })),
    field(t('details'), h('input', { name: 'body', maxLength: 200 })),
    field(t('when'), h('input', { name: 'when', type: 'datetime-local', required: true, value: local })),
    h('div', { class: 'field' }, h('span', {}, t('repeat')), chips('repeat', ['none', 'daily', 'weekly'].map((v) => [v, t(`repeat_${v}`)]), 'none')),
    h('button', { class: 'btn primary wide', type: 'submit' }, t('new_reminder'))));
}

// ---------- settings + push ----------
const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
async function currentSub() {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return reg ? reg.pushManager.getSubscription() : null;
}
// Keeps the server's copy of this phone's subscription current each time the app opens.
async function syncPush() {
  try {
    const sub = Notification?.permission === 'granted' ? await currentSub() : null;
    state.pushOn = !!sub;
    if (sub) await api('POST', '/api/push/subscribe', sub.toJSON());
  } catch { /* not supported here */ }
}
async function enablePush() {
  if (!pushSupported()) return toast(t(isIos() ? 'notif_ios' : 'notif_unsupported'), true);
  if ((await Notification.requestPermission()) !== 'granted') return toast(t('notif_blocked'), true);
  const reg = await navigator.serviceWorker.ready;
  const key = Uint8Array.from(atob(state.vapidKey.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  await api('POST', '/api/push/subscribe', sub.toJSON());
  state.pushOn = true;
  renderTab();
}
async function disablePush() {
  const sub = await currentSub();
  if (sub) { await api('POST', '/api/push/unsubscribe', { endpoint: sub.endpoint }); await sub.unsubscribe(); }
  state.pushOn = false;
  renderTab();
}
function settingsSection() {
  const me = state.me;
  const save = (body) => act(async () => { state.me = (await api('PATCH', '/api/me', body)).user; setLang(state.me.lang); if (body.lang) renderShell(); });
  const toggle = (label, checked, onchange) => h('label', { class: 'toggle' }, h('input', { type: 'checkbox', checked, onchange }), h('span', {}, label));
  const cats = ['help', 'war', 'reminders', 'mentions', 'chat', 'updates', ...(isOfficer() ? ['admin'] : [])];
  const on = (k) => (k === 'chat' ? me.notify.chat === true : me.notify[k] !== false);
  const blocked = pushSupported() && Notification.permission === 'denied';
  return h('section', {}, h('h2', {}, t('settings')),
    h('div', { class: 'card' },
      h('h3', {}, t('notifications')),
      state.pushOn
        ? h('div', { class: 'row wrap' }, h('span', { class: 'grow ok' }, t('notif_active')),
          h('button', { class: 'btn', onclick: act(async () => { await api('POST', '/api/push/test'); toast(t('test_sent')); }) }, t('notif_test')),
          h('button', { class: 'btn quiet', onclick: act(disablePush) }, t('notif_off')))
        : h('div', {},
          h('button', { class: 'btn primary wide', onclick: act(enablePush) }, t('notif_on')),
          blocked && h('p', { class: 'muted' }, t('notif_blocked')),
          !pushSupported() && h('p', { class: 'muted' }, t(isIos() ? 'notif_ios' : 'notif_unsupported'))),
      h('h3', {}, t('notif_what')),
      cats.map((k) => toggle(t(`n_${k}`), on(k), (e) => save({ notify: { ...Object.fromEntries(cats.map((c) => [c, on(c)])), [k]: e.target.checked } })())),
    ),
    h('div', { class: 'card' },
      field(t('my_language'), h('select', { onchange: (e) => save({ lang: e.target.value })() },
        Object.entries(LANGS).map(([code, name]) => h('option', { value: code, selected: code === me.lang }, name)))),
      state.translate
        ? toggle(t('auto_translate'), me.auto_translate, (e) => save({ auto_translate: e.target.checked })())
        : h('p', { class: 'muted' }, t('translate_off'))),
    h('div', { class: 'card row' },
      h('span', { class: 'grow' }, t('wn_title'), h('small', { class: 'muted' }, t('app_version', { v: VERSION }))),
      h('button', { class: 'btn', onclick: () => openWhatsNew(CHANGES) }, t('wn_open'))),
    h('div', { class: 'row wrap' },
      h('button', { class: 'btn', onclick: openPasswordSheet }, t('change_password')),
      h('button', { class: 'btn', onclick: signOut }, t('sign_out')),
      me.role !== 'leader' && h('button', { class: 'btn quiet', onclick: act(async () => {
        if (!confirm(t('leave_confirm'))) return;
        await api('POST', '/api/me/leave'); events?.close(); events = null; state.me = null; render();
      }) }, t('leave'))),
  );
}
function openPasswordSheet() {
  sheet(t('change_password'), (close) => h('form', { onsubmit: act(async (e) => {
    const f = new FormData(e.target);
    await api('PATCH', '/api/me', { current_password: f.get('current'), new_password: f.get('next') });
    close(); toast(t('password_changed'));
  }) },
    field(t('current_password'), h('input', { name: 'current', type: 'password', required: true, autocomplete: 'current-password' })),
    field(t('new_password'), h('input', { name: 'next', type: 'password', required: true, minLength: 8, autocomplete: 'new-password' }), t('password_hint')),
    h('button', { class: 'btn primary wide', type: 'submit' }, t('save'))));
}

boot().catch(() => { $app.textContent = 'Cannot reach the server. Check your connection and reload.'; });
