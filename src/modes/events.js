import { loadJSON, saveJSON } from '../storage/store.js';
import { RACES } from './courses.js';

// The events: races, landing challenges, speed runs and flight school. This file holds what they share (medals, records,
// prizes) and the lists the menus show. Records live in the pilot's save; without a pilot they stay on this computer.

export const MEDALS = ['none', 'bronze', 'silver', 'gold', 'ace'];
export const MEDAL_NAMES = ['No medal', 'Bronze', 'Silver', 'Gold', 'Ace'];
const SHARE = [0, 0.25, 0.5, 0.75, 1];
const GUEST = 'guestEvents';

/** `better`: 'low' (times) or 'high' (scores, speeds, heights). `limits`: bronze, silver, gold, ace. */
export function medalFor(value, limits, better = 'low') {
  if (value == null) return 0;
  let m = 0; limits.forEach((l, i) => { if (better === 'low' ? value <= l : value >= l) m = i + 1; });
  return m;
}
export const prizeFor = (reward, medal, before = 0) => Math.max(0, Math.round((reward * (SHARE[medal] - SHARE[Math.min(before, 4)])) / 50) * 50);

export function timeText(s) {
  if (s == null) return '--:--.--';
  const m = Math.floor(s / 60); return `${m}:${(s - m * 60).toFixed(2).padStart(5, '0')}`;
}
export const deltaText = (d) => `${d < 0 ? '−' : '+'}${Math.abs(d).toFixed(2)}`;

/** All records: { race: { id: { value, medal, plays } }, landing: …, speed: …, school: … }. */
export function eventBook(saves) {
  if (saves.active) return (saves.active.events ??= {});
  return loadJSON(GUEST, {}) ?? {};
}
export const recordOf = (saves, kind, id) => eventBook(saves)[kind]?.[id] ?? null;
export const medalCount = (saves, least = 1) => Object.values(eventBook(saves)).reduce((n, k) => n + Object.values(k).filter((r) => r.medal >= least).length, 0);

/** Store a result. Returns { before, best, medal, newBest, newMedal, prize }. */
export function record(saves, def, value, medal, better = 'low', extra = {}) {
  const book = eventBook(saves); const list = (book[def.kind] ??= {}); const old = list[def.id] ?? null;
  const newBest = value != null && (old?.value == null || (better === 'low' ? value < old.value : value > old.value));
  const had = old?.medal ?? 0; const prize = medal > had ? prizeFor(def.reward ?? 0, medal, had) : 0;
  list[def.id] = { value: newBest ? value : old?.value ?? null, medal: Math.max(had, medal), plays: (old?.plays ?? 0) + 1, ...(newBest ? extra : old?.splits ? { splits: old.splits } : {}) };
  if (saves.active) saves.autosave('event'); else saveJSON(GUEST, book);
  return { before: old?.value ?? null, best: list[def.id].value, medal: list[def.id].medal, newBest, newMedal: medal > had, prize };
}

// ---- ghosts: the flight of the best run, five positions a second ----------------------------------------------------------
const ghostKey = (saves, id) => `ghost:${saves.active ? saves.activeSlot ?? 'p' : 'guest'}:${id}`;
export const loadGhost = (saves, id) => { const g = loadJSON(ghostKey(saves, id)); return Array.isArray(g?.p) && g.p.length % 7 === 0 && g.p.length >= 14 ? g : null; };
export const saveGhost = (saves, id, ghost) => saveJSON(ghostKey(saves, id), ghost);

export const EVENT_KINDS = {};
/** Register the list of a kind: { title, list, better, unit(value) }. */
export function defineKind(kind, info) { EVENT_KINDS[kind] = info; }
defineKind('race', { title: 'Races', list: RACES, better: 'low', text: timeText, label: 'Best time' });
export const eventById = (kind, id) => EVENT_KINDS[kind]?.list.find((e) => e.id === id) ?? null;
