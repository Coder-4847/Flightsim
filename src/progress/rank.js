// The pilot's rank, worked out from what is already in the save: flights, distance, missions, escorts, emergencies, medals.

export const RANKS = [
  [0, 'Student Pilot'], [120, 'Private Pilot'], [350, 'Commercial Pilot'], [800, 'First Officer'], [1500, 'Captain'], [2600, 'Senior Captain'], [4200, 'Test Pilot'], [6500, 'Ace'], [10000, 'Living Legend'],
];
const stars = (book) => Object.values(book ?? {}).reduce((n, m) => n + (m.stars ?? 0), 0);

export function experience(save) {
  if (!save) return 0; const s = save.stats; const em = Object.values(save.emergency.best).filter((b) => b.score >= 60).length; const medals = Object.values(save.events ?? {}).reduce((n, k) => n + Object.values(k).reduce((a, r) => a + (r.medal ?? 0), 0), 0);
  return Math.round(s.landings * 8 + Math.min(s.distanceKm, 40000) * 0.12 + stars(save.career.completed) * 25 + stars(save.vip.completed) * 30 + (save.career.jobs ?? 0) * 20 + em * 35 + medals * 20);
}
/** { name, xp, level, next, progress 0..1 } */
export function rankOf(save) {
  const xp = experience(save); let i = 0; while (i + 1 < RANKS.length && xp >= RANKS[i + 1][0]) i++; const next = RANKS[i + 1];
  return { name: RANKS[i][1], level: i + 1, xp, next: next ? { name: next[1], at: next[0] } : null, progress: next ? (xp - RANKS[i][0]) / (next[0] - RANKS[i][0]) : 1 };
}
/** How many medals of each colour: [none, bronze, silver, gold, ace]. */
export function eventMedals(save) { const n = [0, 0, 0, 0, 0]; for (const [kind, list] of Object.entries(save.events ?? {})) if (kind !== 'school') for (const r of Object.values(list)) n[r.medal ?? 0]++; return n; }
