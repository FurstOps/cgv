// Who may do what. The leader can do everything; the leader ticks what officers and members may do
// on the Roles & powers screen. The defaults are what the app always did: officers everything, members nothing.
import { getSetting, setSetting } from './db.js';

export const POWERS = ['recruit', 'departures', 'roster', 'war', 'battle', 'chat', 'reminders'];
export const EDITABLE_ROLES = ['officer', 'member'];
const DEFAULTS = { officer: Object.fromEntries(POWERS.map((p) => [p, true])), member: Object.fromEntries(POWERS.map((p) => [p, false])) };

export function powerTable() {
  let saved = {};
  try { saved = JSON.parse(getSetting('powers') || '{}'); } catch { /* keep defaults */ }
  const table = {};
  for (const role of EDITABLE_ROLES) {
    table[role] = {};
    for (const p of POWERS) table[role][p] = typeof saved[role]?.[p] === 'boolean' ? saved[role][p] : DEFAULTS[role][p];
  }
  return table;
}
export function savePowerTable(input) {
  const cur = powerTable();
  for (const role of EDITABLE_ROLES) for (const p of POWERS) if (typeof input?.[role]?.[p] === 'boolean') cur[role][p] = input[role][p];
  setSetting('powers', JSON.stringify(cur));
  return cur;
}
export const can = (u, power) => !!u && u.status === 'active' && (u.role === 'leader' || powerTable()[u.role]?.[power] === true);
export const powersOf = (u) => POWERS.filter((p) => can(u, p));
