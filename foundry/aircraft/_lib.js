// What every aircraft file imports, plus assemblies several of them share.
import { Airframe, inset } from '../kernel/airframe.js';
import { DEG, Geo, V, ball, block, clamp, grid, lerp, merge, pipe, plate, ring, rod, smooth, turned } from '../kernel/geo.js';
import { flatKeel, loft, shrink } from '../kernel/loft.js';
import { blade, duct, fan, gearLeg, missile, nozzle, office, pilot, pitot, pod, probe, prop, tailpipe, two, vane, wheel, wick } from '../kernel/fit.js';
import { wing } from '../kernel/surf.js';

export { Airframe, inset, DEG, Geo, V, ball, block, clamp, grid, lerp, merge, pipe, plate, ring, rod, smooth, turned, flatKeel, loft, shrink, blade, duct, fan, gearLeg, missile, nozzle, office, pilot, pitot, pod, probe, prop, tailpipe, two, vane, wheel, wick, wing };

/** All-moving tail surface or canard on a pivot. */
export function flyer(A, name, o, { px, kind = 'stab', chart = name, single = false, node = name, data = {}, parent = 'core', mode, stub, lr } = {}) {
  const W = wing({ capRoot: true, ...o }); const s = W.wing.a; const xf = clamp((W.wing.f.x(s) - px) / W.wing.f.c(s), 0.1, 0.9); const p0 = W.wing.mid(s, xf); const e = W.wing.up(s + 0.05); const ax = V(0, -e[1], e[0]); if (W.wing.vertical && ax.y < 0) ax.negate(); if (!W.wing.vertical && ax.z < 0) ax.negate(); if (o.hingeAxis) ax.set(...o.hingeAxis).normalize(); const v = W.wing.vertical;
  A.node(node, { pivot: p0.toArray(), axis: ax.toArray(), kind, pair: !single, parent, data }); const ch = { set: chart, mode: mode ?? (v ? 'side' : 'wing'), lr }; A.parts.push({ node, mat: 'skin', geo: W.skin, pair: !single, lod: 2, chart: ch }); A.put(node, 'cove', W.inner, { lod: 2 });
  const m0 = (A.o.meta ??= {}); m0.wings ??= {}; const w = W.wing; m0.wings[chart] ??= { v: v ? 1 : 0, st: w.s.map((q) => [q, w.f.x(q), w.f.c(q), v ? w.f.y(q) : Math.abs(w.f.z(q))].map((x) => +x.toFixed(4))) };
  if (stub !== 0) { const r = stub ?? w.f.c(s) * 0.045; A.put(node, 'darksteel', rod(p0.clone().addScaledVector(ax, -r * 2.2), p0.clone().addScaledVector(ax, r * 0.6), r, r, 18), { lod: 1 }); }
  for (const m of W.movers) { const q0 = m.p0; const q = `${name}.${m.kind}`; A.node(q, { pivot: q0.toArray(), axis: m.p1.clone().sub(q0).normalize().toArray(), kind: m.kind, pair: !single, parent: node, data: m.data ?? {} }); A.parts.push({ node: q, mat: 'skin', geo: m.skin, pair: !single, lod: 2, chart: ch }); A.put(q, 'cove', m.inner, { lod: 2 }); }
  return W.wing;
}

/** Points of a half (or closed) body section at station x as [x, y, z], scaled about nothing, pushed out by `lift`. */
export function sectionAt(L, x, lift = 0) { const s = L.at(x); return s.map(([y, z], k) => { const a = s[Math.max(0, k - 1)]; const b = s[Math.min(s.length - 1, k + 1)]; let ny = -(b[1] - a[1]); let nz = b[0] - a[0]; const l = Math.hypot(ny, nz) || 1; ny /= l; nz /= l; if (nz * z + ny * (y - s[Math.floor(s.length / 2)][0]) < 0) { ny = -ny; nz = -nz; } return [x, y + ny * lift, z + nz * lift]; }); }
/** Frame over a canopy: a raised band between two stations, from the top down to height yMin. slant moves the foot forward. */
export function bow(A, L, x, w, { mat = 'frame', lift = 0.012, yMin = -9, node = 'core', slant = 0, lod = 1, inside = true } = {}) {
  const shift = (r) => { const t = r[0][1]; return r.filter((q) => q[1] >= yMin).map((q) => q); void t; }; const at = (dx, l) => { const s = sectionAt(L, x + dx, l); if (!slant) return shift(s); const top = s[0][1]; const low = Math.max(yMin, s[s.length - 1][1]); const out = []; const base = L.at(x + dx).length; for (let k = 0; k < base; k++) { const y = s[k][1]; const xx = x + dx + slant * clamp((top - y) / (top - low || 1)); const q = sectionAt(L, xx, l)[k]; if (q[1] >= yMin) out.push(q); } return out; };
  const rows = [at(-w / 2, 0.001), at(-w / 2, lift), at(w / 2, lift), at(w / 2, 0.001)]; if (inside) rows.push(at(w / 2 - 0.004, -0.03), at(-w / 2 + 0.004, -0.03), at(-w / 2, 0.001)); const n = Math.min(...rows.map((r) => r.length)); if (n < 2) return; const g = grid(rows.map((r) => r.slice(0, n))); g.creased(35); let s = 0; for (let v = 0; v < Math.min(g.count, n * 3); v++) s += g.n[v * 3 + 1] * 1; const mid = g.n[1]; if ((mid || s) < 0) g.invert(); A.put(node, mat, g, { pair: true, lod });
}
/** Strip along a body at the height where the canopy meets it (sill). from L between x0 and x1, at height y(x). */
export function sill(A, L, x0, x1, y, w = 0.05, { mat = 'frame', lift = 0.014, node = 'core' } = {}) { const rows = []; for (let k = 0; k <= 24; k++) { const x = lerp(x0, x1, k / 24); const s = sectionAt(L, x, lift); const s0 = sectionAt(L, x, -0.004); const yy = typeof y === 'function' ? y(x) : y; const pick = (S, h) => { for (let j = 0; j < S.length - 1; j++) if (S[j][1] >= h && S[j + 1][1] < h) { const t = (S[j][1] - h) / (S[j][1] - S[j + 1][1]); return S[j].map((v, q) => v + (S[j + 1][q] - v) * t); } return S[S.length - 1]; }; rows.push([pick(s0, yy + w), pick(s, yy + w), pick(s, yy), pick(s0, yy)]); } const g = grid(rows); g.creased(35); let q = 0; for (let v = 0; v < g.count; v++) q += g.n[v * 3 + 2]; if (q < 0) g.invert(); A.put(node, mat, g, { pair: true, lod: 1 }); }
export const navLight = (A, x, y, z, o = {}) => { A.light('nav', [x, y, z], o); A.put('core', 'lensgreen', ball(o.r ?? 0.035, [x, y, z], [1.8, 0.8, 0.8], 10), { lod: 1 }); A.put('core', 'lensred', ball(o.r ?? 0.035, [x, y, -z], [1.8, 0.8, 0.8], 10), { lod: 1 }); };
export const beacon = (A, x, y, up = 1, r = 0.05) => { A.light('beacon', [x, y + up * 0.03, 0]); A.put('core', 'lensred', ball(r, [x, y, 0], [1.3, 1.1, 1], 12), { lod: 1 }); };
/** Small scoop or fairing standing on a body. */
export const blister = (x, y, z, l, h, w) => ball(1, [x, y, z], [l / 2, h, w / 2], 18);

/** Bubble canopy with glass, frame bows, sill, cockpit tub cut into the body, panel and crew. */
export function cockpit(A, body, { oval, pit, floor, sill: sy, bows = [], crew = [], panel, scale = 0.92, lod = 1, glass = 'glass', suit, round = [1, 0], chart = 'canopy', frame = 'paint', sillW = 0.05, hud = true, screens = 3, m = 26, seat, mask, dash = true } = {}) {
  const C = A.body('canopy', { oval, step: 0.1, m, round }, { mat: glass, chart, blend: { [body]: 0 } }); const x0 = oval[0][0]; const x1 = oval[oval.length - 1][0];
  for (const b of bows) bow(A, C, b[0], b[1], { yMin: sy(b[0]) - 0.02, mat: frame, slant: b[2] ?? 0 }); sill(A, C, x0 - 0.22, x1 + 0.12, sy, sillW, { mat: frame });
  A.bay('pit', { comps: [body], view: 'top', outline: pit, roof: floor, depth: 0.7, mat: 'panel', plain: true, filter: (x, y) => y > 0.05 });
  if (dash) office(A, { x: panel[0], y: panel[1], w: panel[2] ?? 0.6, h: 0.4, screens, hud }); for (const c of crew) pilot(A, c, { scale, lod, suit, seat, mask }); return C;
}
/** Fighter-style nose leg with its cut bay and two doors. o: x0..x1 bay, w half width, y roof depth. */
export function noseGear(A, comps, { bay: [x0, x1, w, depth], within, doors = 1, open = 95, split, ...leg }) {
  const mid = split ?? null; const D = mid ? [['a', x0, mid], ['b', mid, x1]] : [['', x0, x1]]; if (bayOn(doors)) A.bay('nosebay', { comps, view: 'bottom', outline: [[x0, 0], [x0, w], [x1, w], [x1, 0]], depth, within, doors: D.map(([k, a, b]) => ({ name: `nosedoor${k}`, poly: [[a, 0], [a, w], [b, w], [b, 0]], hinge: [1, 2], open: -open, kind: 'gearDoor', data: { stay: k !== 'a' || !mid } })) }); gearLeg(A, 'gear.nose', { fork: false, steer: true, tow: true, pair: false, ...leg });
}
const bayOn = (d) => d !== 0;
/** Main leg with a bay cut into the belly. outline in x, z; hinge edge indices. */
export function mainGear(A, comps, { outline, depth, within, hinge = [0, 3], open = 85, stay = true, doors, taper, mid, filter, view = 'bottom', roof, mat, ...leg }) {
  if (outline) A.bay('mainbay', { comps, view, outline, depth, within, taper, mid, filter, roof, mat, doors: doors ?? [{ name: 'maindoor', poly: outline, hinge, open, kind: 'gearDoor', data: { stay } }] }); if (leg.at) gearLeg(A, 'gear.main', leg);
}
/** Wing hardpoint with a missile or tank. */
export function pylon(A, x, z, y, { l = 2.2, h = 0.3, store = null, node = 'core', cant = 0 } = {}) { void cant; A.put(node, 'paint', plate([[x + l * 0.45, y], [x + l * 0.5, y - h * 0.5], [x + l * 0.36, y - h], [x - l * 0.5, y - h], [x - l * 0.42, y]], 0.1, 'xy', 0.02).move(0, 0, z), { pair: true, lod: 2 }); if (store === 'tank') { A.put(node, 'paint', pod(x + l * 1.35, x - l * 1.1, 0.33, { y: y - h - 0.3, z, nose: 0.35, tail: 0.4, end: 0.08, tip: 0.01 }), { pair: true, lod: 2 }); A.put(node, 'paint', [0.8, -0.8, 3.94].map((a) => plate([[0, 0], [-0.5, 0], [-0.6, 0.34], [-0.35, 0.34]], 0.014, 'xy').rot(a, 0, 0).move(x - l * 0.75, y - h - 0.3, z)), { pair: true, lod: 1 }); } else if (store) missile(A, node, [x, y - h - 0.1, z], store === 'amraam' ? { l: 3.6, r: 0.089, type: 'amraam' } : { l: 2.95 }); }

/** Point on the right side of a body at (x, y), pushed out by lift. */
export function onSkin(L, x, y, lift = 0.01) { const s = sectionAt(L, x, lift); for (let k = 0; k < s.length - 1; k++) if (s[k][1] >= y && s[k + 1][1] < y) { const t = (s[k][1] - y) / (s[k][1] - s[k + 1][1]); return s[k].map((q, n) => q + (s[k + 1][n] - q) * t); } return s[s[0][1] < y ? 0 : s.length - 1]; }
const face = (g, sharp = 60) => { g.creased(sharp); let s = 0; for (let v = 0; v < g.count; v++) s += g.n[v * 3 + 2] + 0.35 * g.n[v * 3 + 1]; return s < 0 ? g.invert() : g; };
/** Glass pane (four corners in x, y: front top, front bottom ... any order round) laid on the skin. */
export function pane(A, L, q, { mat = 'darkglass', lift = 0.012, n = 7, pair = true, lod = 2, node = 'core', round = 0.12 } = {}) {
  const rows = []; for (let i = 0; i <= n; i++) { const row = []; for (let j = 0; j <= n; j++) { let u = i / n; let v = j / n; if (round) { const a = u * 2 - 1; const b = v * 2 - 1; const k = Math.max(Math.abs(a), Math.abs(b)); const l = Math.hypot(a, b) || 1; const f = 1 - round * k * (l - k) / 0.414; u = (a * f + 1) / 2; v = (b * f + 1) / 2; } const x = lerp(lerp(q[0][0], q[1][0], u), lerp(q[3][0], q[2][0], u), v); const y = lerp(lerp(q[0][1], q[1][1], u), lerp(q[3][1], q[2][1], u), v); row.push(onSkin(L, x, y, lift)); } rows.push(row); } A.put(node, mat, face(grid(rows)), { pair, lod });
}
/** Front windscreen pane by section fraction: from the centre post (gap metres) out to height yOut, between x at the sill and x at the roof. */
export function screen(A, L, { sill: [xs0, xs1], top: [xt0, xt1], post = 0.025, y: [ys, yt], mat = 'darkglass', lift = 0.012, n = 9, node = 'core' }) {
  const rows = []; for (let i = 0; i <= n; i++) { const u = i / n; const row = []; for (let j = 0; j <= n; j++) { const v = j / n; const x = lerp(lerp(xs0, xs1, v), lerp(xt0, xt1, v), u); const s = sectionAt(L, x, lift); const top = s[0][1]; if (j === 0) { row.push([x, top, post]); continue; } const p = onSkin(L, x, lerp(top, Math.min(top, lerp(ys, yt, u)), v), lift); p[2] = Math.max(p[2], post); row.push(p); } rows.push(row); } const g = grid(rows); g.creased(60); let s = 0; for (let v = 0; v < g.count; v++) s += g.n[v * 3 + 1] + g.n[v * 3]; A.put(node, mat, s < 0 ? g.invert() : g, { pair: true, lod: 2 });
}
/** Row of cabin windows: rounded panes with a rim. skip: [[x0, x1]] stretches without windows. */
export function windows(A, L, { x0, x1, pitch = 0.51, y, w = 0.23, h = 0.33, skip = [], rim = true, lift = 0.006, node = 'core' }) {
  const g = new Geo(); const fr = new Geo(); const n = Math.floor((x0 - x1) / pitch); for (let k = 0; k <= n; k++) { const x = x0 - k * pitch; if (skip.some(([a, b]) => x < Math.max(a, b) && x > Math.min(a, b))) continue; const M = 14; const ringAt = (s, l) => Array.from({ length: M }, (_, i) => { const a = (i / M) * Math.PI * 2; const c = Math.cos(a); const q = Math.sin(a); const e = 0.62; return onSkin(L, x + Math.sign(c) * Math.abs(c) ** e * w / 2 * s, y + Math.sign(q) * Math.abs(q) ** e * h / 2 * s, l); }); const a = ringAt(1, lift); const c = onSkin(L, x, y, lift); const ids = a.map((q) => g.vert(...q)); const m = g.vert(...c); for (let i = 0; i < M; i++) g.tri(m, ids[(i + 1) % M], ids[i]); if (rim) { const b = ringAt(1.28, 0.002); const q = grid([b, a.map((z) => z)], { closed: true }); fr.add(q); } }
  A.put(node, 'window', face(g), { pair: true, lod: 2 }); A.parts.at(-1).soft = true; if (rim) { A.put(node, 'alu', face(fr), { pair: true, lod: 0 }); A.parts.at(-1).soft = true; } // too close to the skin to shade it
}
/** Door outline on a fuselage side, drawn by the paint shop. */
export const door = (A, set, x, y, w, h) => { const r = Math.min(w, h) * 0.2; const p = []; for (const [sx, sy, a0] of [[1, 1, 0], [-1, 1, 90], [-1, -1, 180], [1, -1, 270]]) for (const a of [0, 30, 60, 90]) { const t = (a0 + a) * DEG; p.push([x + sx * (w / 2 - r) + Math.cos(t) * r, y + sy * (h / 2 - r) + Math.sin(t) * r]); } A.outline(set, 's', p, 'door'); };
/** Flat ribbon flap: closed profile rows swept across, capped, outward. */
export function slabs(rows) { const g = grid(rows, { closed: true }); for (const r of [0, rows.length - 1]) { const id = rows[r].map((q) => g.vert(...q)); const c = rows[r].reduce((s, q) => s.map((x, k) => x + q[k] / rows[r].length), [0, 0, 0]); const m = g.vert(...c); for (let k = 0; k < id.length; k++) { const a = id[k]; const b = id[(k + 1) % id.length]; if (r) g.tri(m, b, a); else g.tri(m, a, b); } } g.creased(30); const b = g.bbox(); const cy = (b.min.y + b.max.y) / 2; let s = 0; for (let v = 0; v < g.count; v++) s += (g.p[v * 3 + 1] - cy) * g.n[v * 3 + 1]; return s < 0 ? g.invert() : g; }
