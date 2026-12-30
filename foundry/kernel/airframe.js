// Collects the components of one aircraft, blends them, cuts bays and doors, splits the structure where it can
// break, then bakes light occlusion and heating exposure and writes the finished levels of detail.
import * as THREE from 'three';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { Geo, V, block, clamp, merge, pipe } from './geo.js';
import { Solid, blend, borders, compact, cutOut, thicken, weld } from './field.js';
import { loft } from './loft.js';
import { wing } from './surf.js';

// Hard-part finishes: colour, roughness, metalness (e: lights up at night, x: glows with the engine).
export const PAL = {
  steel: ['#8d9196', 0.42, 0.85], darksteel: ['#54585d', 0.5, 0.8], titanium: ['#8a8078', 0.45, 0.85], burnt: ['#5b5048', 0.55, 0.8], chrome: ['#dfe3e6', 0.12, 1], alu: ['#b4b8bb', 0.35, 0.9],
  black: ['#141517', 0.6, 0.1], rubber: ['#1a1a1b', 0.92, 0], cove: ['#6d7271', 0.7, 0.2], primer: ['#7d8a58', 0.75, 0.05], white: ['#dcdedd', 0.45, 0.05], bay: ['#d3d6d2', 0.6, 0.05], duct: ['#c9ccca', 0.55, 0.05], darkduct: ['#2c2e30', 0.75, 0.2],
  fan: ['#777b80', 0.32, 0.9], fandark: ['#2f3338', 0.4, 0.6], brake: ['#3b3632', 0.75, 0.5], gold: ['#b08a3c', 0.3, 0.9], red: ['#a3201c', 0.45, 0.05], orange: ['#d2601c', 0.5, 0.05], yellow: ['#d9a514', 0.5, 0.05], green: ['#38553a', 0.6, 0.05], blue: ['#1d3f7a', 0.4, 0.1],
  flesh: ['#a9765a', 0.7, 0], seat: ['#33362f', 0.85, 0], fabric: ['#4c5040', 0.95, 0], panel: ['#26292c', 0.7, 0.1], screen: ['#1f5f4a', 0.25, 0, 0.7], helmet: ['#c9cbc8', 0.3, 0.05], visor: ['#15181c', 0.08, 0.7], suit: ['#4d5a3f', 0.9, 0], skin: ['#b98e72', 0.7, 0],
  window: ['#10161d', 0.08, 0.5, 1], frame: ['#3f4447', 0.7, 0.4], hot: ['#4a403a', 0.6, 0.7, 0, 1], liner: ['#6b6058', 0.7, 0.3, 0, 1], ceramic: ['#bdb8ad', 0.8, 0, 0, 0.8], carbon: ['#26282a', 0.55, 0.25], hose: ['#202224', 0.6, 0.1], lampglass: ['#cfe0ea', 0.08, 0.4, 0.5], reflector: ['#f2f5f7', 0.1, 1, 0.6],
  lensred: ['#c01818', 0.15, 0.1, 1], lensgreen: ['#0f8a3c', 0.15, 0.1, 1], lenswhite: ['#e8edf0', 0.12, 0.1, 1], tile: ['#1c1d1f', 0.85, 0], exhaustdark: ['#1b1917', 0.8, 0.3, 0, 0.4], glass: ['#9fb4bf', 0.04, 0], goldglass: ['#b99a5a', 0.04, 0.35], darkglass: ['#2a333b', 0.04, 0.2], wood: ['#5f4027', 0.5, 0], propblack: ['#1b1c1e', 0.5, 0.15], propgrey: ['#5a5d60', 0.45, 0.4],
};
const GLASS = new Set(['glass', 'goldglass', 'darkglass']);
const lin = (h) => new THREE.Color(h); // three converts hex to linear

export class Airframe {
  constructor(id, o = {}) { this.id = id; this.o = o; this.comps = []; this.nodes = new Map(); this.parts = []; this.bays = []; this.outlines = []; this.spots = {}; this.lights = []; this.pal = { ...PAL, ...o.palette }; this.node('core', {}); this.log = []; }

  /** Named pivot. Per-side nodes are declared once for the right side; the left one is mirrored. */
  node(name, { pivot = [0, 0, 0], axis = null, parent = 'core', kind = 'static', pair = false, single, data = {} } = {}) { void single; this.nodes.set(name, { name, pivot: [...pivot], axis: axis ? [...axis] : null, parent, kind, pair, data }); return name; }
  /** Add hard geometry. A pair node or `pair: true` is mirrored to the left. `lod`: last level that still shows it. */
  put(node, mat, geo, { pair = this.nodes.get(node)?.pair ?? false, lod = 1, morph = null, chart = null, twin = false } = {}) { if (!this.nodes.has(node)) throw new Error(`${this.id}: no node ${node}`); if (!this.pal[mat] && mat !== 'skin') throw new Error(`no finish ${mat}`); for (const g of [geo].flat()) if (g) this.parts.push({ node, mat, geo: g, pair: pair || twin, lod, morph, chart }); return this; }

  /** Painted component. blend: { other: filletRadius }. single: exists once (centreline fin); otherwise the right half, mirrored. */
  comp(name, { skin, solid, inner, chart = name, mode = 'auto', node = 'core', single = false, half = false, blend: b = {}, mat = 'skin', innerMat = 'cove', lr = false, cut }) {
    if (!half && !single && !solid.twin) { solid = new Geo().add(solid); }
    this.comps.push({ name, geo: skin, solidGeo: solid, solid: null, chart, mode, node, single, half, blend: b, mat, lr, cut }); if (inner) { inner.fin = mode === 'side'; this.put(node, innerMat, inner, { pair: !single }); } return this.comps[this.comps.length - 1];
  }
  body(name, o, c = {}) { const L = loft(o); const k = this.comp(name, { skin: L.skin, solid: L.solid, half: !o.closed, ...c }); k.loft = L; return L; }
  /** Lifting surface; its movables become nodes named kind + number. */
  wing(name, o, c = {}) {
    const W = wing(o); const single = c.single ?? false; const m0 = (this.o.meta ??= {}); m0.wings ??= {}; if (!m0.wings[c.chart ?? name]) m0.wings[c.chart ?? name] = { v: W.wing.vertical ? 1 : 0, st: W.wing.s.map((s) => [s, W.wing.f.x(s), W.wing.f.c(s), W.wing.vertical ? W.wing.f.y(s) : Math.abs(W.wing.f.z(s))].map(r5)) }; const k = this.comp(name, { skin: W.skin, solid: W.solid, inner: W.inner, mode: W.wing.vertical ? 'side' : 'wing', chart: name, ...c }); k.wing = W.wing; const count = {};
    for (const m of W.movers) {
      count[m.kind] = (count[m.kind] ?? 0) + 1; const nm = m.name ?? `${name}.${m.kind}${count[m.kind]}`; const p0 = m.p0; const axis = m.p1.clone().sub(p0).normalize();
      this.node(nm, { pivot: p0.toArray(), axis: axis.toArray(), kind: m.kind, pair: !single, parent: m.parent ?? c.node ?? 'core', data: { chord: m.chord, ...(m.data ?? {}) } });
      this.parts.push({ node: nm, mat: 'skin', geo: m.skin, pair: !single, lod: 2, chart: { set: c.chart ?? name, mode: W.wing.vertical ? 'side' : 'wing', lr: c.lr } }); this.put(nm, c.innerMat ?? 'cove', m.inner, { lod: 2 });
      const e = 0.004; const w = W.wing; const xa = m.x0 ?? (['slat', 'lef'].includes(m.kind) ? 0 : m.xf); const xb = m.x1 ?? (['slat', 'lef'].includes(m.kind) ? m.xf : 1); const f = (v, s) => (Array.isArray(v) ? v[s] : v);
      this.outline(c.chart ?? name, W.wing.vertical ? 's' : m.kind === 'spoiler' ? 't' : 'tb', [[m.a + e, f(xa, 0)], [m.b - e, f(xa, 1)], [m.b - e, f(xb, 1)], [m.a + e, f(xb, 0)]].map(([s, x]) => { const p = w.mid(s, x); return W.wing.vertical ? [p.x, p.y] : [p.x, Math.abs(p.z)]; }), m.kind);
    }
    return W.wing;
  }
  /** Opening in a painted body: outline in x, y (side) or x, z (top). */
  hole(comp, poly, { view = 'side', filter } = {}) { (this.holes ??= []).push({ comp, poly, axes: view === 'side' ? [0, 1] : [0, 2], filter: filter ?? (view === 'side' ? (nx, ny, nz) => nz > 0.02 : (nx, ny) => ny > 0) }); }
  lining(comp, x0, x1, mat = 'fabric', t = 0.018) { (this.linings ??= []).push({ comp, x0, x1, mat, t }); }
  outline(set, proj, pts, kind = 'panel') { this.outlines.push({ set, proj, kind, pts: pts.map((q) => q.map((x) => +x.toFixed(3))) }); }

  /**
   * Cut an opening with doors. view 'bottom' | 'top' (outline in x, z) or 'side' (x, y). Half openings that touch the
   * centreline are mirrored into whole ones. doors: [{ name, poly, hinge: [i, j] corner indices, open: deg, ...data }]
   */
  bay(name, o) { this.bays.push({ name, ...o }); }

  light(kind, pos, o = {}) { this.lights.push({ kind, pos, node: o.node ?? 'core', ...o }); }

  build() {
    const t0 = Date.now();
    for (const c of this.comps) c.solid = new Solid(c.solidGeo);
    const twins = new Map(); const byName = Object.fromEntries(this.comps.map((c) => [c.name, c]));
    for (const c of this.comps) {
      const others = Object.entries(c.blend).filter(([n]) => byName[n.replace(/\*$/, '')]).map(([n, k]) => { const q = byName[n.replace(/\*$/, '')]; if (!q) throw new Error(`${this.id}: ${c.name} blends with missing ${n}`); if (n.endsWith('*')) { if (!twins.has(n)) twins.set(n, new Solid(q.solidGeo.clone().mirror())); return { solid: twins.get(n), k }; } return { solid: q.solid, k, cut: q.cut }; });
      blend(c.geo, c.solid, others, { min: (this.o.fineness ?? 0.012) * (process.env.QUICK ? 1.6 : 1), fine: process.env.QUICK ? 3.5 : 5 });
    }
    // Windows: real openings, with a lining so the cabin has an inside.
    for (const h of this.holes ?? []) { const c = byName[h.comp]; cutOut(c.geo, h.poly, h.axes, h.filter); }
    for (const l of this.linings ?? []) { const g = byName[l.comp].geo.clone(); const out = []; for (let t = 0; t < g.i.length; t += 3) { const x = (g.p[g.i[t] * 3] + g.p[g.i[t + 1] * 3] + g.p[g.i[t + 2] * 3]) / 3; if (x < l.x0 && x > l.x1) out.push(g.i[t], g.i[t + 1], g.i[t + 2]); } g.i = out; for (let v = 0; v < g.count; v++) for (let k = 0; k < 3; k++) g.p[v * 3 + k] -= g.n[v * 3 + k] * l.t; this.put('core', l.mat, compact(g.invert()), { pair: true, lod: 1 }); }
    // Bays: cut the skin, line the hole, hang the doors.
    for (const b of this.bays) {
      const side = b.view === 'side'; const axes = side ? [0, 1] : [0, 2]; const dir = b.view === 'top' ? -1 : 1;
      const filter = b.filter ?? (side ? (nx, ny, nz) => nz > 0.05 : (nx, ny) => ny * dir < -0.02); const within = b.within ?? (() => true);
      const inn = new Geo(); const first = [];
      for (const c of this.comps) { if (!b.comps.includes(c.name)) continue; const g = cutOut(c.geo, b.outline, axes, (nx, ny, nz, x, y, z) => filter(nx, ny, nz) && within(x, y, z)); if (g.i.length) { first.push(c); inn.add(g); } }
      if (!inn.i.length) { this.log.push(`bay ${b.name}: nothing cut`); continue; } weld(inn);
      const chart = { set: first[0].chart, mode: first[0].mode, lr: first[0].lr }; const pr = side ? 's' : b.view === 'top' ? 't' : 'b'; const node = b.node ?? first[0].node; const pair = !first[0].single;
      if (b.depth) {
        const d = b.depth; const flat = b.roof ?? (side ? Math.max(0, Math.min(...sel(inn, 2)) - d) : b.view === 'top' ? Math.min(...sel(inn, 1)) - d : Math.max(...sel(inn, 1)) + d); const ax = side ? 2 : 1; const to = (q) => { const r = [...q]; r[ax] = flat; if (b.taper) { r[0] = b.mid[0] + (r[0] - b.mid[0]) * b.taper; const o2 = side ? 1 : 2; r[o2] = (b.mid[1] ?? 0) + (r[o2] - (b.mid[1] ?? 0)) * b.taper; } return r; };
        const wall = new Geo(); const edges = borders(inn).filter(([p, q]) => !(Math.abs(p[2]) < 2e-3 && Math.abs(q[2]) < 2e-3)); for (const [p, q] of edges) { const v = [p, q, to(p), to(q)].map((r) => wall.vert(...r)); wall.tri(v[0], v[1], v[2]); wall.tri(v[1], v[3], v[2]); } wall.creased(25); this.put(node, b.mat ?? 'bay', wall, { pair, lod: 2 });
        const roof = inn.clone(); for (let v = 0; v < roof.count; v++) { const r = to([roof.p[v * 3], roof.p[v * 3 + 1], roof.p[v * 3 + 2]]); roof.p[v * 3] = r[0]; roof.p[v * 3 + 1] = r[1]; roof.p[v * 3 + 2] = r[2]; } roof.creased(25); this.put(node, b.mat ?? 'bay', roof, { pair, lod: 2 });
        // Frames across the bay, stringers and plumbing along it.
        const xs = b.outline.map((q) => q[0]); const zs = b.outline.map((q) => q[1]); const x0 = Math.min(...xs); const x1 = Math.max(...xs); const z0 = Math.min(...zs); const z1 = Math.max(...zs); const nR = Math.max(2, Math.round((x1 - x0) / (b.pitch ?? 0.42)));
        const put = (g, m = b.mat ?? 'bay') => this.put(node, m, g, { pair, lod: 0 }); const zc = (z0 + z1) / 2; const w = (z1 - z0) * 0.94; const h = Math.min(0.09, d * 0.3);
        for (let k = 1; k < nR; k++) { const x = x0 + ((x1 - x0) * k) / nR; const g = side ? block(0.03, w, h, 0.004, [x, zc, flat + h / 2]) : block(0.03, h, w, 0.004, [x, flat - (dir * h) / 2, zc]); put(clipTo(g, b.outline, axes)); }
        const lay = (t, off, r, m) => { const z = z0 + (z1 - z0) * t; const pts = []; for (let k = 0; k <= 6; k++) { const x = x0 + ((x1 - x0) * (0.06 + 0.88 * k / 6)); const wob = Math.sin(k * 2.1 + t * 9) * 0.02; pts.push(side ? [x, z + wob, flat + off] : [x, flat - dir * off, z + wob]); } put(clipTo(pipe(pts, r, 6), b.outline, axes), m); };
        if (d > 0.18 && !b.plain) { lay(0.2, h + 0.02, 0.014, 'steel'); lay(0.27, h + 0.025, 0.009, 'hose'); lay(0.72, h + 0.03, 0.018, 'alu'); lay(0.8, h + 0.02, 0.008, 'orange'); }
      }
      this.outline(chart.set, pr, b.outline, 'door');
      for (const D of b.doors ?? []) {
        const g = cutOut(inn, inset(D.poly, D.gap ?? 0.006), axes, () => true); if (!g.i.length) { this.log.push(`door ${D.name}: empty`); continue; }
        const near = (q) => { let best = null; let bd = 1e9; for (let v = 0; v < g.count; v++) { const e = Math.hypot(g.p[v * 3 + axes[0]] - q[0], g.p[v * 3 + axes[1]] - q[1]); if (e < bd) { bd = e; best = [g.p[v * 3], g.p[v * 3 + 1], g.p[v * 3 + 2]]; } } return V(...best); };
        const h0 = near(D.poly[D.hinge[0]]); const h1 = near(D.poly[D.hinge[1]]); const ax = h1.clone().sub(h0).normalize(); if ((D.pair ?? pair) && !side && D.poly[D.hinge[0]][0] === D.poly[D.hinge[1]][0]) ax.set(0, 0, Math.sign(ax.z) || 1); // halves of one door share a level hinge
        const mid = V(); for (let v = 0; v < g.count; v++) mid.add(V(g.p[v * 3], g.p[v * 3 + 1], g.p[v * 3 + 2])); mid.divideScalar(g.count).sub(h0); const move = ax.clone().cross(mid); const open = (D.inward ? -1 : 1) * Math.abs(D.open) * Math.sign(side ? move.z : -move.y * dir || 1); // doors always swing outwards
        const nm = this.node(D.name ?? `${b.name}.door`, { pivot: h0.toArray(), axis: ax.toArray(), kind: D.kind ?? 'door', parent: D.parent ?? node, pair: D.pair ?? pair, data: { open, group: b.group ?? b.name, ...(D.data ?? {}) } });
        const { rim, back } = thicken(g, D.t ?? 0.018); this.parts.push({ node: nm, mat: 'skin', geo: g, pair: D.pair ?? pair, lod: 2, chart }); this.put(nm, b.mat ?? 'bay', merge(rim, back), { lod: 2 }); this.outline(chart.set, pr, D.poly, 'door');
      }
      // Skin the doors leave open is closed by panels on the legs: shown once the gear is stowed.
      if (b.group === 'gear' || (b.doors ?? []).some((D) => D.kind === 'gearDoor')) {
        const rest = inn.clone(); for (const D of b.doors ?? []) cutOut(rest, D.poly, axes, () => true); let area = 0; for (let t = 0; t < rest.i.length; t += 3) { const [p, q, r] = [0, 1, 2].map((k) => V(rest.p[rest.i[t + k] * 3], rest.p[rest.i[t + k] * 3 + 1], rest.p[rest.i[t + k] * 3 + 2])); area += q.sub(p).cross(r.sub(p)).length() / 2; }
        if (area > 2e-3) { const nm = this.node(`${b.name}.cover`, { kind: 'gearCover', parent: node, pair, data: {} }); this.parts.push({ node: nm, mat: 'skin', geo: compact(rest), pair, lod: 2, chart }); }
      }
    }
    for (const c of this.comps) this.parts.push({ node: c.node, mat: c.mat, geo: c.geo, pair: !c.single, lod: 2, chart: { set: c.chart, mode: c.mode, lr: c.lr }, static: true });
    this.#zones(); this.#bake(); this.log.push(`built in ${((Date.now() - t0) / 1000).toFixed(1)} s`); return this;
  }

  /** Split the static structure where it can come apart. zones: { wing: |z|, nose: x, tail: x } */
  #zones() {
    const z = this.o.zones; if (!z) return; const big = 500; const add = [];
    const cap = (geo, axis, at) => { // one bulkhead per closed outline
      const e = borders(geo).filter(([a, b]) => Math.abs(a[axis] - at) < 2e-3 && Math.abs(b[axis] - at) < 2e-3); if (e.length < 3) return null; const g = new Geo(); const root = new Map(); const key = (q) => q.map((x) => Math.round(x * 2000)).join(); const find = (k) => { while (root.has(k) && root.get(k) !== k) k = root.get(k); return k; };
      for (const [a, b] of e) { const i = find(key(a)); const j = find(key(b)); root.set(i, i); root.set(j, i); } const loops = new Map(); for (const q of e) { const k = find(key(q[0])); (loops.get(k) ?? loops.set(k, []).get(k)).push(q); }
      for (const l of loops.values()) { if (l.length < 3) continue; const c = [0, 0, 0]; l.forEach(([a, b]) => a.forEach((x, k) => { c[k] += (x + b[k]) / 2 / l.length; })); for (const [a, b] of l) { const v = [g.vert(...a), g.vert(...b), g.vert(...c)]; g.tri(...v); const w = [g.vert(...a), g.vert(...b), g.vert(...c)]; g.tri(w[0], w[2], w[1]); } } return g.i.length ? g.creased(10) : null; };
    const split = (name, axes, poly, axis, at, pairNode) => { this.node(name, { pair: pairNode, kind: 'zone' }); const pieces = new Geo(); for (const p of this.parts) { if (p.node !== 'core' || p.morph || (name === 'wing' && (p.chart?.mode === 'side' || p.geo.fin))) continue; const inn = cutOut(p.geo, poly, axes, () => true); if (inn.i.length) { add.push({ ...p, node: name, geo: inn }); if (p.static && p.pair) pieces.add(inn.clone()); } } this.parts.push(...add.splice(0)); if (pieces.i.length) { const g = cap(weld(pieces), axis, at); if (g) { this.parts.push({ node: name, mat: 'frame', geo: g, pair: true, lod: 1 }); this.parts.push({ node: 'core', mat: 'frame', geo: g.clone(), pair: true, lod: 1 }); } } };
    // Fins break off whole, with the tail.
    if (z.tail) { this.node('tail', { kind: 'zone' }); for (const p of this.parts) if (p.node === 'core' && (p.chart?.mode === 'side' || p.geo.fin) && !p.morph) { const b = p.geo.bbox(); if ((b.min.x * 2 + b.max.x) / 3 < z.tail) p.node = 'tail'; } }
    if (z.wing) split('wing', [0, 2], z.wingPoly ?? [[-big, z.wing], [big, z.wing], [big, big], [-big, big]], 2, z.wing, true);
    if (z.nose) split('nose', [0, 1], [[z.nose, -big], [big, -big], [big, big], [z.nose, big]], 0, z.nose, false);
    if (z.tail) split('tail', [0, 1], [[-big, -big], [z.tail, -big], [z.tail, big], [-big, big]], 0, z.tail, false);
    this.parts = this.parts.filter((p) => p.geo.i.length);
    const where = (q, side) => (z.wing && q[2] > z.wing - 0.02 && !(side && q[0] < z.tail) ? 'wing' : z.nose && q[0] > z.nose ? 'nose' : z.tail && q[0] < z.tail ? 'tail' : 'core');
    for (const n of this.nodes.values()) if (n.parent === 'core' && n.kind !== 'zone' && n.name !== 'core') n.parent = where(n.pivot, n.kind === 'rudder' || n.kind === 'stab');
    for (const l of this.lights) if (l.node === 'core') l.node = where(l.pos.map((x, k) => (k === 2 ? Math.abs(x) : x)));
  }

  /** Light occlusion (hemisphere rays) and heating exposure per vertex. Right side only; the left is a mirror image. */
  #bake() {
    const stat = new Geo(); const kinds = (n) => this.nodes.get(n).kind; const isStatic = (p) => ['static', 'zone', 'pod'].includes(kinds(p.node)) && !GLASS.has(p.mat);
    for (const p of this.parts) { if (p.geo.i.length % 3) throw new Error('bad mesh'); if (!isStatic(p) || p.soft) continue; stat.add(p.geo); if (p.pair) stat.add(p.geo.clone().mirror()); }
    const S = new Solid(stat); const dirs = []; const N = process.env.QUICK ? 10 : 30; for (let k = 0; k < N; k++) { const u = (k + 0.5) / N; const r = Math.sqrt(u); const a = k * 2.399963; dirs.push([r * Math.cos(a), r * Math.sin(a), Math.sqrt(1 - u)]); }
    const reach = this.o.reach ?? 2.2; const ray = new THREE.Ray(); const n = V(); const t = V(); const b = V();
    const groups = new Map(); for (const p of this.parts) if (!isStatic(p)) { if (!groups.has(p.node)) groups.set(p.node, new Geo()); groups.get(p.node).add(p.geo); }
    const own = new Map([...groups].map(([k, g]) => [k, new Solid(g)]));
    for (const p of this.parts) {
      const g = p.geo; const c = g.count; g.ao = new Float32Array(c); g.heat = new Float32Array(c); const st = isStatic(p); const solid = st ? S : own.get(p.node); const R = st ? reach : reach * 0.4; const floor = st ? 0 : 0.25; const memo = new Map();
      for (let v = 0; v < c; v++) {
        n.set(g.n[v * 3], g.n[v * 3 + 1], g.n[v * 3 + 2]); g.heat[v] = clamp(n.x) ** 0.9 * 0.9 + clamp(-n.y) * 0.08 + 0.02;
        if (GLASS.has(p.mat)) { g.ao[v] = 1; continue; }
        const key = `${Math.round(g.p[v * 3] * 500)},${Math.round(g.p[v * 3 + 1] * 500)},${Math.round(g.p[v * 3 + 2] * 500)},${Math.round(n.x * 12)},${Math.round(n.y * 12)},${Math.round(n.z * 12)}`; const had = memo.get(key); if (had !== undefined) { g.ao[v] = had; continue; }
        t.set(Math.abs(n.y) < 0.9 ? 0 : 1, Math.abs(n.y) < 0.9 ? 1 : 0, 0).cross(n).normalize(); b.crossVectors(n, t); let hit = 0;
        ray.origin.set(g.p[v * 3], g.p[v * 3 + 1], g.p[v * 3 + 2]).addScaledVector(n, 0.004);
        for (const d of dirs) { ray.direction.set(0, 0, 0).addScaledVector(t, d[0]).addScaledVector(b, d[1]).addScaledVector(n, d[2]).normalize(); const h = solid.bvh.raycastFirst(ray, THREE.DoubleSide, 0, R); if (h) hit += 1 - (h.distance / R) ** 1.5; }
        g.ao[v] = Math.max(floor, 1 - hit / N); memo.set(key, g.ao[v]);
      }
    }
  }

  // ---- output ----------------------------------------------------------------------------------------------------
  async write() {
    await MeshoptEncoder.ready; await MeshoptSimplifier.ready;
    // Charts: metres-true projections (side, top, bottom) of every painted set, packed into one square sheet.
    const sets = new Map(); const projOf = (ch, nx, ny, nz, side) => { if (ch.mode === 'wing') return ny >= 0 ? 't' : 'b'; if (ch.mode === 'side') return ch.lr ? (side < 0 ? 'l' : 's') : 's'; const a = Math.abs(ny); if (a > 0.76 * Math.hypot(ny, nz) && a > 0.15) return ny > 0 ? 't' : 'b'; return ch.lr && side * 1 < 0 ? 'l' : 's'; };
    const out = []; // { node, mat, geo, chartIds per tri }
    for (const p of this.parts) for (const side of p.pair ? [1, -1] : [1]) {
      let g = p.geo; const ao = g.ao; const heat = g.heat; if (side < 0) { g = g.clone().mirror(); g.ao = ao; g.heat = heat; } const nd = this.nodes.get(p.node); const node = nd.pair ? `${p.node}.${side > 0 ? 'R' : 'L'}` : p.node; const rec = { node, mat: p.mat, g, lod: p.lod, morph: p.morph && side < 0 ? p.morph.clone().mirror() : p.morph };
      if (p.mat === 'skin') {
        const ch = p.chart; rec.tri = []; for (let t = 0; t < g.i.length; t += 3) { let nx = 0; let ny = 0; let nz = 0; for (let q = 0; q < 3; q++) { const v = g.i[t + q] * 3; nx += g.n[v]; ny += g.n[v + 1]; nz += g.n[v + 2]; } const single = !p.pair; const pr = projOf(ch, nx, ny, nz, single || ch.mode === 'side' ? Math.sign(nz) || 1 : side); const id = `${ch.set}.${pr}`; rec.tri.push(id); let s = sets.get(id); if (!s) sets.set(id, s = { x0: 1e9, x1: -1e9, y0: 1e9, y1: -1e9 }); for (let q = 0; q < 3; q++) { const v = g.i[t + q] * 3; const x = g.p[v]; const y = pr === 's' || pr === 'l' ? g.p[v + 1] : Math.abs(g.p[v + 2]); s.x0 = Math.min(s.x0, x); s.x1 = Math.max(s.x1, x); s.y0 = Math.min(s.y0, y); s.y1 = Math.max(s.y1, y); } }
      }
      out.push(rec);
    }
    const rects = [...sets].map(([id, s]) => ({ id, ...s, k: this.o.density?.[id] ?? this.o.density?.[id.split('.')[0]] ?? 1 })); for (const r of rects) { const e = 0.03; r.x0 -= e; r.x1 += e; r.y0 -= e; r.y1 += e; }
    const ppm = pack(rects); this.ppm = ppm; const charts = Object.fromEntries(rects.map((r) => [r.id, { x0: r.x0, x1: r.x1, y0: r.y0, y1: r.y1, u: r.u, v: r.v, k: ppm * r.k }]));
    const uvOf = (id, x, y) => { const r = charts[id]; return [r.u + (x - r.x0) * r.k, r.v + (r.y1 - y) * r.k]; };

    // Merge per node and class, expand to final vertices.
    const cls = (m) => (m === 'skin' ? 'main' : GLASS.has(m) ? 'glass' : 'main'); const levels = [new Map(), new Map(), new Map()];
    for (const r of out) for (let L = 0; L <= Math.min(2, r.lod); L++) {
      const key = `${r.node}|${r.morph ? 'morph' : cls(r.mat)}`; if (!levels[L].has(key)) levels[L].set(key, { node: r.node, cls: r.morph ? 'morph' : cls(r.mat), p: [], n: [], uv: [], c: [], b: [], i: [], d: [], map: new Map() }); const M = levels[L].get(key); const g = r.g; const pv = nodePivot(this, r.node);
      const [hex, ro, me, em = 0, ex = 0] = r.mat === 'skin' ? ['#ffffff', 1, 1, 0, 0] : this.pal[r.mat]; const col = lin(hex); const base = M.p.length / 3; const local = new Map(); void base;
      for (let t = 0; t < g.i.length; t += 3) for (let q = 0; q < 3; q++) {
        const v = g.i[t + q]; const id = r.tri ? r.tri[t / 3] : ''; const k2 = `${v}|${id}`; let w = local.get(k2);
        if (w === undefined) { w = M.p.length / 3; local.set(k2, w); const x = g.p[v * 3]; const y = g.p[v * 3 + 1]; const z = g.p[v * 3 + 2]; M.p.push(x - pv[0], y - pv[1], z - pv[2]); M.n.push(g.n[v * 3], g.n[v * 3 + 1], g.n[v * 3 + 2]); M.uv.push(...(id ? uvOf(id, x, id.endsWith('.s') || id.endsWith('.l') ? y : Math.abs(z)) : [0.004, 0.004])); M.c.push(Math.sqrt(col.r), Math.sqrt(col.g), Math.sqrt(col.b), g.ao[v]); M.b.push(ro, me, em || ex * 0.499, g.heat[v]); if (r.morph) M.d.push(r.morph.p[v * 3] - x, r.morph.p[v * 3 + 1] - y, r.morph.p[v * 3 + 2] - z); }
        M.i.push(w);
      }
    }
    const size = this.o.size; const files = [];
    for (let L = 0; L < 3; L++) {
      const blobs = []; let off = 0; const meshes = []; const push = (buf) => { const at = off; blobs.push(buf); const pad = (4 - (buf.length % 4)) % 4; if (pad) blobs.push(new Uint8Array(pad)); off += buf.length + pad; return [at, buf.length]; }; let tris = 0; let verts = 0;
      for (const M of levels[L].values()) {
        let idx = new Uint32Array(M.i); const P = new Float32Array(M.p); const nv = P.length / 3;
        if (M.cls !== 'morph') { const A = new Float32Array(nv * 7); for (let v = 0; v < nv; v++) { A.set(M.n.slice(v * 3, v * 3 + 3), v * 7); A.set([M.c[v * 4], M.c[v * 4 + 1], M.c[v * 4 + 2], M.c[v * 4 + 3]], v * 7 + 3); } const err = [size / 26000, size / 2600, size / 800][L]; const w = [0.35, 0.12, 0.05][L] * (size / 20) * 0.02; const res = MeshoptSimplifier.simplifyWithAttributes(idx, P, 3, A, 7, [w, w, w, w, w, w, w * 0.6], null, 0, err, L ? ['ErrorAbsolute', 'Prune'] : ['ErrorAbsolute']); idx = res[0]; }
        if (!idx.length) continue; const [remap, uniq] = MeshoptEncoder.reorderMesh(idx, true, false); tris += idx.length / 3; verts += uniq;
        const pick = (src, n) => { const o = new Float32Array(uniq * n); for (let v = 0; v < nv; v++) if (remap[v] !== 0xffffffff) for (let q = 0; q < n; q++) o[remap[v] * n + q] = src[v * n + q]; return o; };
        const p = pick(M.p, 3); const lo = [1e9, 1e9, 1e9]; const hi = [-1e9, -1e9, -1e9]; for (let k = 0; k < p.length; k++) { lo[k % 3] = Math.min(lo[k % 3], p[k]); hi[k % 3] = Math.max(hi[k % 3], p[k]); } const sc = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2], 1e-3);
        const stride = 24; const raw = new Uint8Array(uniq * stride); const dv = new DataView(raw.buffer); const n = pick(M.n, 3); const uv = pick(M.uv, 2); const c = pick(M.c, 4); const bb = pick(M.b, 4); const u8 = (x) => Math.round(clamp(x) * 255);
        for (let v = 0; v < uniq; v++) { const o = v * stride; for (let q = 0; q < 3; q++) dv.setUint16(o + q * 2, Math.round(((p[v * 3 + q] - lo[q]) / sc) * 65535), true); for (let q = 0; q < 3; q++) dv.setInt8(o + 8 + q, Math.round(clamp(n[v * 3 + q], -1, 1) * 127)); dv.setUint16(o + 12, Math.round(clamp(uv[v * 2]) * 65535), true); dv.setUint16(o + 14, Math.round(clamp(uv[v * 2 + 1]) * 65535), true); for (let q = 0; q < 4; q++) { raw[o + 16 + q] = u8(c[v * 4 + q]); raw[o + 20 + q] = u8(bb[v * 4 + q]); } }
        const m = { node: M.node, cls: M.cls, vc: uniq, ic: idx.length, lo: lo.map(r5), sc: r5(sc), v: push(MeshoptEncoder.encodeGltfBuffer(raw, uniq, stride, 'ATTRIBUTES')), i: push(MeshoptEncoder.encodeGltfBuffer(uniq > 65535 ? new Uint8Array(idx.buffer) : new Uint8Array(new Uint16Array(idx).buffer), idx.length, uniq > 65535 ? 4 : 2, 'TRIANGLES')) };
        if (M.cls === 'morph') { const d = pick(M.d, 3); const mx = Math.max(1e-6, ...d.map(Math.abs)); const q = new Uint8Array(uniq * 8); const w = new DataView(q.buffer); for (let v = 0; v < uniq; v++) for (let e = 0; e < 3; e++) w.setInt16(v * 8 + e * 2, Math.round((d[v * 3 + e] / mx) * 32767), true); m.ds = r5(mx); m.d = push(MeshoptEncoder.encodeGltfBuffer(q, uniq, 8, 'ATTRIBUTES')); }
        meshes.push(m);
      }
      const nodes = []; for (const n of this.nodes.values()) { const mk = (sfx, s) => { const parent = n.name === 'core' ? null : this.nodes.get(n.parent).pair ? n.parent + (sfx || '.R') : n.parent; const [px, py, pz] = n.pivot; nodes.push({ name: n.name + sfx, parent, pivot: [px, py, s * pz].map(r5), axis: n.axis ? (s > 0 ? n.axis : [-n.axis[0], -n.axis[1], n.axis[2]]).map(r5) : undefined, kind: n.kind, side: n.pair ? s : 0, ...(Object.keys(n.data).length ? { data: n.data } : {}) }); }; if (n.pair) { mk('.R', 1); mk('.L', -1); } else mk('', 1); }
      const head = Buffer.from(JSON.stringify({ id: this.id, level: L, tris, verts, nodes, meshes, ...(L < 2 || 1 ? { charts, outlines: L ? [] : this.outlines, spots: this.spots, lights: this.lights, meta: this.o.meta ?? {} } : {}) })); const pad = (4 - ((8 + head.length) % 4)) % 4; const h = Buffer.alloc(8); h.writeUInt32LE(0x46495241, 0); h.writeUInt32LE(head.length + pad, 4);
      files.push({ data: Buffer.concat([h, head, Buffer.alloc(pad, 32), ...blobs.map((x) => Buffer.from(x))]), tris, verts, draws: meshes.length });
    }
    return files;
  }
}
const r5 = (x) => +x.toFixed(5);
const sel = (g, k) => g.p.filter((_, j) => j % 3 === k);
const nodePivot = (A, name) => { const m = name.match(/^(.*)\.([RL])$/); const base = A.nodes.get(name) ?? A.nodes.get(m?.[1]); const [x, y, z] = base.pivot; return [x, y, m && !A.nodes.has(name) && m[2] === 'L' ? -z : z]; };
/** Move an outline inwards by g metres. */
export function inset(poly, g) { const c = poly.reduce((s, q) => [s[0] + q[0] / poly.length, s[1] + q[1] / poly.length], [0, 0]); return poly.map((q) => { const dx = c[0] - q[0]; const dy = c[1] - q[1]; return [q[0] + Math.sign(dx) * Math.min(g, Math.abs(dx)), Math.abs(q[1]) < 1e-6 ? q[1] + g * 0.5 : q[1] + Math.sign(dy) * Math.min(g, Math.abs(dy))]; }); }
/** Keep the part of a mesh inside an outline. */
function clipTo(g, poly, axes) { return cutOut(g, poly, axes, () => true); }

/** Shelf packing with the largest common scale that fits the unit square. The first corner stays free (plain white). */
function pack(rects) {
  const pad = 0.0025; const fit = (s) => { const list = [...rects].sort((a, b) => (b.y1 - b.y0) * b.k - (a.y1 - a.y0) * a.k); const shelves = []; let y = pad; for (const r of list) { const w = (r.x1 - r.x0) * r.k * s + pad; const h = (r.y1 - r.y0) * r.k * s + pad; let sh = shelves.find((q) => q.h >= h && q.x + w <= 1); if (!sh) { sh = { x: shelves.length ? pad : 0.014, y, h }; y += h; shelves.push(sh); if (sh.x + w > 1 || y > 1) return false; } r.u = sh.x; r.v = sh.y; sh.x += w; } return true; };
  let lo = 1e-4; let hi = 2; for (let k = 0; k < 40; k++) { const m = (lo + hi) / 2; if (fit(m)) lo = m; else hi = m; } fit(lo); return lo;
}
void compact;
