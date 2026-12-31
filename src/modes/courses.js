import { buildMap } from '../world/mapBuilder.js';

// Race courses: a row of gates laid along a river gorge or through a list of points. The gates are worked out from the
// real terrain, so they sit at a sensible height over whatever is below them.
//
// river   { line, from, to }  part of a river of the map (point numbers, may run backwards)
// points  [[x, z, height?]]   corners in metres; the course is a smooth curve through them (closed: laps)
// agl     height over the ground, m; `step` distance between gates; `gate` radius of a gate
// medals  seconds for bronze, silver, gold and ace (set by flying them with scripts/eventtest.mjs)

const R = (id, title, blurb, aircraft, map, o) => ({ id, title, blurb, aircraft, map, kind: 'race', hour: 11, sky: 'clear', weather: 'calm', ...o });

export const RACES = [
  R('r1', 'Meadow Rings', 'A gentle first race over open farmland. Wide rings, long straights: learn to look one gate ahead.', 'trainer', 'grasslands', {
    level: 1, kt: 260, points: [[4300, 5600], [8600, 1800], [14600, 700], [19000, 5000], [16600, 9800], [11600, 12600], [9200, 17200]], agl: 230, step: 1300, gate: 85, hour: 10, sky: 'scattered', medals: [304, 244, 209, 184], reward: 4000 }),
  R('r2', 'River Bends', 'Stay over the water. The river turns before you expect it to.', 'trainer', 'grasslands', {
    level: 1, kt: 240, river: { line: 1, from: 118, to: 46 }, agl: 110, step: 1100, gate: 70, hour: 17.6, medals: [299, 239, 205, 181], reward: 5000 }),
  R('r3', 'Harbour Sprint', 'Past the skyline of Port Azure, out over the bay and round the northern isle.', 'fighter', 'coast', {
    level: 2, kt: 340, points: [[-15600, -21000, 320], [-10200, -19000, 480], [-7600, -13000, 220], [-3200, -9200, 90], [2300, -11800, 90], [6300, -17800, 110], [7900, -22000, 150]], agl: 70, step: 1500, gate: 75, hour: 18.3, medals: [233, 186, 160, 141], reward: 7000 }),
  R('r4', 'Frostline Gorge', 'Thirty kilometres of canyon between vertical walls. There is no room to turn back.', 'fighter', 'snow', {
    level: 2, kt: 300, river: { line: 0, from: 158, to: 236 }, agl: 95, step: 1000, gate: 60, hour: 9.5, medals: [242, 193, 166, 146], reward: 9000 }),
  R('r5', 'Reef Chain', 'Thread the small islands at wave height, then pull up over the sea cliffs.', 'hornet', 'coast', {
    level: 2, kt: 330, points: [[-6200, -13000, 90], [600, -10400, 70], [4300, -8900, 80], [7700, -5800, 80], [8200, -1900, 110], [4600, 700, 150], [-600, 2300, 80], [-3800, 7000, 80], [-2600, 12600, 130], [2900, 15200, 90]], agl: 60, step: 1200, gate: 65, hour: 15, medals: [320, 256, 220, 194], reward: 9000 }),
  R('r6', 'Mesa Slalom', 'Left, right, left between the table mountains of the basin, never more than a wing span above the sand.', 'tomcat', 'desert', {
    level: 3, kt: 380, points: [[-14500, 9500], [-14200, 3800], [-17800, -2600], [-15600, -9000], [-9800, -12200], [-4200, -10600], [900, -13600], [1600, -20000]], agl: 95, step: 1400, gate: 65, hour: 7.2, medals: [256, 204, 175, 155], reward: 11000 }),
  R('r7', 'Ring of Fire', 'Once round the volcano, climbing all the way, then over the crater and straight down to the sea.', 'lightning', 'coast', {
    level: 3, kt: 330, points: [[9500, 700, 260], [18800, 3500, 430], [21900, 9800, 640], [18600, 15800, 860], [12000, 16200, 1080], [8000, 10800, 1300], [10200, 7000, 1560], [13600, 7600, 1700], [18200, 10700, 900], [23500, 13400, 220]], agl: 120, step: 1300, gate: 75, hour: 18.8, sky: 'scattered', medals: [374, 300, 257, 227], reward: 12000 }),
  R('r8', 'The Narrows', 'The tightest gorge on the plains, flown against the stream. Bring your best hands.', 'raptor', 'grasslands', {
    level: 3, kt: 310, river: { line: 0, from: 254, to: 186 }, agl: 110, step: 900, gate: 55, hour: 6.8, medals: [229, 183, 157, 139], reward: 14000 }),
  R('r9', 'Capital Circuit', 'Two laps around the towers of Meridian by night. Hold the turn and never let the speed bleed away.', 'fighter', 'grasslands', {
    level: 3, kt: 360, closed: true, laps: 2, points: [[-900, 5900, 760], [2600, 7100, 700], [3700, 10400, 700], [1900, 13600, 760], [-2000, 14700, 800], [-5200, 12700, 740], [-5900, 9200, 700], [-4000, 6600, 720]], agl: 260, step: 1700, gate: 80, hour: 20.6, medals: [352, 281, 241, 213], reward: 14000 }),
];

const cache = new Map();

/** Centripetal-ish Catmull-Rom through the corners, as a dense list of points about `d` metres apart. */
function curve(pts, closed, d) {
  const out = []; const n = pts.length; const at = (i) => (closed ? pts[(i + n) % n] : pts[Math.max(0, Math.min(n - 1, i))]);
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const [a, b, c, e] = [at(i - 1), at(i), at(i + 1), at(i + 2)]; const k = Math.max(2, Math.round(Math.hypot(c.x - b.x, c.z - b.z) / d));
    for (let j = 0; j < k; j++) {
      const t = j / k; const f = (p) => 0.5 * (2 * b[p] + (c[p] - a[p]) * t + (2 * a[p] - 5 * b[p] + 4 * c[p] - e[p]) * t * t + (3 * b[p] - a[p] - 3 * c[p] + e[p]) * t * t * t);
      out.push({ x: f('x'), z: f('z'), y: b.y == null || c.y == null ? null : f('y') });
    }
  }
  if (!closed) out.push({ ...pts.at(-1) });
  return out;
}

function smooth(list, key, span, closed) {
  const n = list.length; const src = list.map((p) => p[key]);
  list.forEach((p, i) => { let s = 0; let w = 0; for (let k = -span; k <= span; k++) { const j = closed ? (i + k + n) % n : i + k; if (j < 0 || j >= n) continue; const g = span + 1 - Math.abs(k); s += src[j] * g; w += g; } p[key] = s / w; });
}

/**
 * The gates of a course: [{ x, y, z, dir: {x, z} unit direction of flight, r }], the start position before the first
 * gate and the flown line for the map picture.
 */
export function buildCourse(def) {
  if (cache.has(def.id)) return cache.get(def.id);
  const map = buildMap(def.map); const D = 60; let line;
  if (def.river) {
    const src = map.riverLines[def.river.line].points; const { from, to } = def.river; const step = from < to ? 1 : -1; const raw = [];
    for (let i = from; i !== to + step; i += step) if (src[i]) raw.push({ x: src[i].x, z: src[i].z, y: null });
    line = curve(raw, false, D); for (let k = 0; k < 2; k++) { smooth(line, 'x', 5, false); smooth(line, 'z', 5, false); }
  } else line = curve(def.points.map(([x, z, y]) => ({ x, z, y: y ?? null })), !!def.closed, D);
  // Height: over the highest ground nearby, evened out, never below what was asked for.
  for (const p of line) {
    const h = map.hf.height(p.x, p.z); const low = Math.max(h, map.cfg.sea ?? -1e9) + def.agl; p.y = p.y == null ? low : Math.max(p.y, low);
  }
  const floor = line.map((p) => p.y); smooth(line, 'y', def.river ? 8 : 14, !!def.closed);
  let lift = 0; line.forEach((p, i) => { lift = Math.max(lift, floor[i] - def.agl * 0.45 - p.y); }); if (lift > 0) line.forEach((p) => { p.y += lift; });
  // Gates at even distances along the line.
  const gates = []; const n = line.length; const laps = def.laps ?? 1; let run = 0; let next = 0; let length = 0; const total = def.closed ? n * laps : n;
  const dirAt = (i) => { const a = def.closed ? line[(i - 3 + n) % n] : line[Math.max(0, i - 3)]; const b = def.closed ? line[(i + 3) % n] : line[Math.min(n - 1, i + 3)]; const l = Math.hypot(b.x - a.x, b.z - a.z) || 1; return { x: (b.x - a.x) / l, z: (b.z - a.z) / l }; };
  for (let k = 0; k < total; k++) {
    const i = k % n; const p = line[i]; if (k) { const q = line[(k - 1) % n]; const d = Math.hypot(p.x - q.x, p.z - q.z); run += d; length += d; }
    if (run >= next) { gates.push({ x: p.x, y: p.y, z: p.z, dir: dirAt(i), r: def.gate }); next = run + def.step; }
  }
  if (def.closed) { const p = line[0]; gates.push({ x: p.x, y: p.y, z: p.z, dir: dirAt(0), r: def.gate }); }
  const g = gates[0]; const back = def.kt * 0.514444 * 9; const x = g.x - g.dir.x * back; const z = g.z - g.dir.z * back; let top = g.y;
  for (let k = 0; k <= 20; k++) top = Math.max(top, map.hf.height(g.x - g.dir.x * back * k / 20, g.z - g.dir.z * back * k / 20) + 60);
  const spawn = { x, z, altitude: top, heading: ((Math.atan2(g.dir.x, -g.dir.z) * 180) / Math.PI + 360) % 360, speed: def.kt * 0.514444 };
  const out = { gates, line, spawn, length, map }; cache.set(def.id, out); return out;
}
