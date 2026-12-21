// Small picture and chart helpers: portraits cut from the game, avatars, gauges, countdown rings and bar charts.
// Everything is plain DOM/SVG, no library.
import { ART } from './art-index.js';

const SVG = 'http://www.w3.org/2000/svg';
function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v; else if (k === 'style') e.style.cssText = v; else e.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k);
  return e;
}
function svg(tag, attrs = {}, ...kids) {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, v);
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k);
  return e;
}

export const slug = (s) => String(s).replace(/Œ/g, 'Oe').replace(/œ/g, 'oe').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/[^\x00-\x7f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// kind is the setup field name (fighter, skin, pilot, drone, sentinel, mecha).
const FOLDER = { fighter: 'fighters', skin: 'skins', pilot: 'pilots', drone: 'drones', sentinel: 'sentinels', mecha: 'mecha' };
const HAVE = Object.fromEntries(Object.entries(ART).map(([k, v]) => [k, new Set(v)]));
export function artUrl(kind, name) {
  const folder = FOLDER[kind];
  if (!folder || !name) return null;
  const s = slug(name);
  return HAVE[folder]?.has(s) ? `/art/${folder}/${s}.webp` : null;
}

// Grade shown on the frame, the same for every kind (Fred, 17/12/2026); kept in step with GRADES in catalog.js.
const GRADE = { red: 'SSR', orange: 'SR', purple: 'R', blue: 'N', green: 'G' };
// Framed picture of a catalog entry, in the rarity colour. Falls back to the initials when there is no picture.
export function portrait(kind, name, rarity, { size = 'm', label } = {}) {
  const url = artUrl(kind, name);
  return el('span', { class: `pic pic-${kind} pic-${size} rar-${rarity || 'none'}`, title: label || name },
    url ? el('img', { src: url, alt: '', loading: 'lazy', decoding: 'async' }) : el('span', { class: 'pic-mono' }, initials(name)),
    GRADE[rarity] && size !== 'xs' ? el('span', { class: 'pic-grade' }, GRADE[rarity]) : null);
}

// ---------- people ----------
export const initials = (name) => {
  const clean = String(name || '?').replace(/[^\p{L}\p{N} ]/gu, ' ').trim();
  const parts = clean.split(/\s+/).filter(Boolean);
  const s = parts.length > 1 ? parts[0][0] + parts[1][0] : (parts[0] || String(name || '?')).slice(0, 2);
  return s.toUpperCase();
};
const hue = (name) => { let x = 0; for (const c of String(name)) x = (x * 31 + c.codePointAt(0)) % 360; return x; };
// Round badge with the initials, a colour of its own per name, and a ring for the guild role.
export function avatar(name, { role, size = 'm', tone } = {}) {
  const h = hue(name);
  return el('span', {
    class: `avatar av-${size}${role ? ` av-${role}` : ''}${tone ? ` av-${tone}` : ''}`,
    style: tone ? null : `--h:${h}`,
    'aria-hidden': 'true',
  }, initials(name), role === 'leader' || role === 'officer' ? el('i', { class: 'av-star' }) : null);
}

// ---------- gauges ----------
// Horizontal bar: value out of max. tone: ok | warn | bad | gold | cyan.
export const meter = (value, max, { tone = 'cyan', label } = {}) => {
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return el('span', { class: `meter meter-${tone}`, role: 'meter', 'aria-valuenow': String(value), 'aria-valuemin': '0', 'aria-valuemax': String(max), 'aria-label': label || null },
    el('span', { class: 'meter-fill', style: `width:${pct.toFixed(1)}%` }));
};

// Row of blocks, one per item: filled ones are done. Good for "3 of 5 enemies down".
export const pips = (done, total, tone = 'ok') => el('span', { class: `pips pips-${tone}`, 'aria-hidden': 'true' },
  Array.from({ length: total }, (_, i) => el('i', { class: i < done ? 'on' : null })));

// Countdown ring: how much of [from, to] is left. Shows the text in the middle.
export function ring(from, to, text, { size = 56, tone } = {}) {
  const total = Math.max(1, to - from);
  const left = Math.max(0, Math.min(1, (to - Date.now()) / total));
  const r = 15.5, c = 2 * Math.PI * r;
  const t = tone || (left < 0.1 ? 'bad' : left < 0.3 ? 'warn' : 'ok');
  return el('span', { class: `ring ring-${t}`, style: `width:${size}px;height:${size}px` },
    svg('svg', { viewBox: '0 0 36 36', 'aria-hidden': 'true' },
      svg('circle', { cx: 18, cy: 18, r, class: 'ring-track' }),
      svg('circle', { cx: 18, cy: 18, r, class: 'ring-fill', 'stroke-dasharray': `${(c * left).toFixed(2)} ${c.toFixed(2)}`, transform: 'rotate(-90 18 18)' })),
    el('span', { class: 'ring-text' }, text));
}

// Donut of parts [{ n, tone, label }], with a big number in the middle.
export function donut(parts, center, sub) {
  const total = parts.reduce((s, p) => s + p.n, 0) || 1;
  const r = 15.9, c = 2 * Math.PI * r;
  let off = 0;
  const arcs = parts.filter((p) => p.n > 0).map((p) => {
    const len = (p.n / total) * c;
    const a = svg('circle', { cx: 18, cy: 18, r, class: `donut-${p.tone}`, 'stroke-dasharray': `${Math.max(0, len - 0.6).toFixed(2)} ${c.toFixed(2)}`, 'stroke-dashoffset': (-off).toFixed(2), transform: 'rotate(-90 18 18)' });
    off += len;
    return a;
  });
  return el('div', { class: 'donut-wrap' },
    el('span', { class: 'donut' },
      svg('svg', { viewBox: '0 0 36 36', 'aria-hidden': 'true' }, svg('circle', { cx: 18, cy: 18, r, class: 'donut-track' }), arcs),
      el('span', { class: 'donut-center' }, el('b', {}, String(center)), sub ? el('small', {}, sub) : null)),
    el('ul', { class: 'donut-legend' }, parts.map((p) => el('li', {}, el('i', { class: `dot-${p.tone}` }), el('b', {}, String(p.n)), ' ', p.label))));
}

// Horizontal bar chart: rows [{ label, value, text, highlight, lead }]. Bars scale to the biggest value.
export function bars(rows, { medals = false } = {}) {
  const max = Math.max(1, ...rows.map((r) => r.value || 0));
  return el('div', { class: 'bars' }, rows.map((r, i) => el('div', { class: `bar-row${r.highlight ? ' hl' : ''}` },
    medals ? el('span', { class: `medal m${i + 1}` }, String(i + 1)) : null,
    r.lead || null,
    el('div', { class: 'bar-body' },
      el('div', { class: 'bar-top' }, el('span', { class: 'bar-label' }, r.label), el('b', { class: 'bar-val' }, r.text ?? String(r.value))),
      el('span', { class: 'bar-track' }, el('span', { class: 'bar-fill', style: `width:${(((r.value || 0) / max) * 100).toFixed(1)}%` }))))));
}

// Big stat tile: value, label, optional icon name.
export const stat = (value, label, iconName, tone = 'cyan') =>
  el('div', { class: `stat stat-${tone}` }, iconName ? glyph(iconName) : null, el('b', {}, String(value)), el('small', {}, label));

// ---------- glyphs ----------
const GLYPHS = {
  sword: 'm4 4 11 11m-3 3 4-4m1 1 3 3M20 4 9 15m3 3-4-4m-1 1-3 3',
  shield: 'M12 2.5 4 5.5V11c0 5 3.4 9 8 10.5 4.6-1.5 8-5.5 8-10.5V5.5l-8-3Z',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 4v5l3.5 2.5',
  users: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm-6 9c0-3.3 2.7-6 6-6s6 2.7 6 6M16 4.3a3.5 3.5 0 0 1 0 6.4M18 14.4c1.8.9 3 2.9 3 5.6',
  bolt: 'M13 2 4 14h7l-1 8 9-12h-7l1-8Z',
  trophy: 'M7 4h10v4a5 5 0 0 1-10 0V4Zm0 2H4c0 3 1.5 4.5 3.5 4.8M17 6h3c0 3-1.5 4.5-3.5 4.8M12 13v4m-4 3h8l-1-3H9l-1 3Z',
  planet: 'M12 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm-9.5 10.5C1 17.5 4.5 18 9 16.5s9-4.5 11.5-7.5 1-4-3-3',
  skull: 'M12 3c-4.4 0-8 3.1-8 7.2 0 2.4 1.2 4.2 3 5.3V19h2.5v-2h2v2h1v-2h2v2H17v-3.5c1.8-1.1 3-2.9 3-5.3C20 6.1 16.4 3 12 3Zm-3 10.5a1.8 1.8 0 1 1 0-3.6 1.8 1.8 0 0 1 0 3.6Zm6 0a1.8 1.8 0 1 1 0-3.6 1.8 1.8 0 0 1 0 3.6Z',
  target: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 4a5 5 0 1 0 0 10 5 5 0 0 0 0-10Zm0 4a1 1 0 1 0 0 2 1 1 0 0 0 0-2Z',
  crown: 'M3 8l4.5 4L12 5l4.5 7L21 8l-2 10H5L3 8Z',
  check: 'M4 12.5 9.5 18 20 6.5',
  cross: 'M6 6l12 12M18 6 6 18',
  question: 'M9 9a3 3 0 1 1 4.5 2.6c-1 .6-1.5 1.2-1.5 2.4M12 17.5v.5',
  alarm: 'M12 4a7 7 0 0 0-7 7v4l-2 3h18l-2-3v-4a7 7 0 0 0-7-7Zm-2 15a2 2 0 0 0 4 0',
  flag: 'M5 21V4m0 0h11l-2 4 2 4H5',
  chat: 'M4 5h16v11H9l-5 4V5Z',
  gem: 'M6 3h12l4 6-10 12L2 9l4-6Zm-4 6h20M9 3 7 9l5 12 5-12-2-6',
  star: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9L12 3Z',
  hash: 'M5 9h15M4 15h15M10 3 8 21M16 3l-2 18',
  megaphone: 'M3 10v4h3l8 5V5L6 10H3Zm14-1.5a4 4 0 0 1 0 7M6 14l1.5 5h2.5L9 14.5',
  pin: 'M9 3h6l-1 5 3.5 4h-11L10 8 9 3Zm3 9v9',
  chevron: 'M9 5l7 7-7 7',
};
export function glyph(name, cls = '') {
  return svg('svg', { viewBox: '0 0 24 24', class: `glyph g-${name} ${cls}`.trim(), 'aria-hidden': 'true' }, svg('path', { d: GLYPHS[name] || '' }));
}
// Section title with an icon in front.
export const titled = (iconName, text) => [glyph(iconName, 'h-ico'), text];

// Faceted gem in the colour of its cabin (red attack, blue defense, green support).
export function gemIcon(color) {
  const fill = { red: ['#ff6a6a', '#c0182b', '#7a0c1c'], blue: ['#7fd2ff', '#1f7be0', '#0d3f8c'], green: ['#8df58a', '#1fb44a', '#0c6a2a'] }[color] || ['#ccc', '#888', '#444'];
  return svg('svg', { viewBox: '0 0 40 40', class: 'gem-ico', 'aria-hidden': 'true' },
    svg('polygon', { points: '20,3 35,14 29,36 11,36 5,14', fill: fill[1] }),
    svg('polygon', { points: '20,3 35,14 20,17 5,14', fill: fill[0] }),
    svg('polygon', { points: '20,17 29,36 11,36', fill: fill[2] }),
    svg('polygon', { points: '20,3 26,10 20,17 14,10', fill: '#fff', opacity: '.35' }));
}

// Planet sphere, its colour going up with the level (1 grey-blue … 5 gold).
export function planetIcon(level, size = 34) {
  const cols = ['#6f8fb0', '#4fb4ff', '#56e08f', '#c07bff', '#ffc94a'];
  const c = cols[Math.max(1, Math.min(5, level)) - 1];
  const id = `pl${level}`;
  return el('span', { class: 'planet-ico', style: `width:${size}px;height:${size}px` },
    svg('svg', { viewBox: '0 0 40 40', 'aria-hidden': 'true' },
      svg('defs', {}, svg('radialGradient', { id, cx: '35%', cy: '30%', r: '75%' },
        svg('stop', { offset: '0', 'stop-color': '#fff', 'stop-opacity': '.85' }),
        svg('stop', { offset: '.35', 'stop-color': c }),
        svg('stop', { offset: '1', 'stop-color': '#061226' }))),
      svg('circle', { cx: 20, cy: 20, r: 13, fill: `url(#${id})` }),
      svg('ellipse', { cx: 20, cy: 21, rx: 19, ry: 5, fill: 'none', stroke: c, 'stroke-width': 1.6, opacity: '.8', transform: 'rotate(-18 20 20)' })),
    el('b', {}, String(level)));
}
