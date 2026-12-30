// Smooth-union blending of finished meshes. Every component keeps its own accurate mesh; where two components
// meet, the vertices of both slide onto the same blended surface, so a wing grows out of the body through a real
// fillet and no seam or intersection line is left. Also: plan-view cutting of doors and bays.
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { Geo, V } from './geo.js';

const DIRS = [V(0.31, 0.87, 0.38), V(-0.52, -0.41, 0.75), V(0.77, -0.36, -0.53)].map((d) => d.normalize());

/** Signed distance to a closed mesh (negative inside). */
export class Solid {
  constructor(geo) { this.b = geo.buffer(); this.bvh = new MeshBVH(this.b, { maxLeafSize: 6 }); this.box = new THREE.Box3().setFromBufferAttribute(this.b.attributes.position); this.t = { point: V(), distance: 0, faceIndex: 0 }; this.ray = new THREE.Ray(); }
  inside(p) {
    if (!this.box.containsPoint(p)) return false; let v = 0;
    for (const d of DIRS) { this.ray.origin.copy(p); this.ray.direction.copy(d); const hits = this.bvh.raycast(this.ray, THREE.DoubleSide); const u = hits.map((h) => h.distance).sort((a, b) => a - b).filter((x, k, l) => !k || x - l[k - 1] > 1e-6); if (u.length % 2) v++; if (v === 2) return true; }
    return v >= 2;
  }
  /** Distance limited to `max`; g receives the gradient direction. */
  dist(p, max, g) {
    if (this.box.distanceToPoint(p) > max) return max;
    const h = this.bvh.closestPointToPoint(p, this.t, 0, max); if (!h) return max; const s = this.inside(p) ? -1 : 1;
    if (g) { if (h.distance > 2e-4) g.copy(p).sub(h.point).multiplyScalar(s / h.distance); else { const i = this.b.index; const f = h.faceIndex * 3; const pos = this.b.attributes.position; const a = V().fromBufferAttribute(pos, i.getX(f)); const b = V().fromBufferAttribute(pos, i.getX(f + 1)); const c = V().fromBufferAttribute(pos, i.getX(f + 2)); g.copy(b.sub(a).cross(c.sub(a)).normalize()); } }
    return s * h.distance;
  }
}

/**
 * Blend mesh `geo` (belonging to solid `self`) with others: [{ solid, k }]. k = fillet size in metres (0: plain cut).
 * Mutates and returns geo; hidden triangles are removed.
 */
export function blend(geo, self, others, { fine = 5, min = 0.012, passes = 5 } = {}) {
  others = others.filter((o) => o.solid); if (!others.length) return geo;
  // 1. refine near the joints (edge splits decided per edge, so neighbours always agree)
  const cache = new Map(); const mid = V();
  const near = (x, y, z) => { const key = `${Math.round(x * 5e3)},${Math.round(y * 5e3)},${Math.round(z * 5e3)}`; let v = cache.get(key); if (v === undefined) { v = 0; mid.set(x, y, z); for (const o of others) { const r = Math.max(o.k * 1.25, 0.03); const d = o.solid.dist(mid, r); if (Math.abs(d) < r) v = v ? Math.min(v, Math.max(o.k / fine, min)) : Math.max(o.k / fine, min); } cache.set(key, v); } return v; };
  for (let pass = 0; pass < passes; pass++) {
    const split = new Map(); const out = []; const { p, n } = geo; const ii = geo.i;
    const cut = (a, b) => {
      const A = a * 3; const B = b * 3; const L = Math.hypot(p[A] - p[B], p[A + 1] - p[B + 1], p[A + 2] - p[B + 2]); if (L < min * 2) return -1;
      const key = a < b ? `${a},${b}` : `${b},${a}`; const had = split.get(key); if (had !== undefined) return had;
      const x = (p[A] + p[B]) / 2; const y = (p[A + 1] + p[B + 1]) / 2; const z = (p[A + 2] + p[B + 2]) / 2; let t = near(x, y, z);
      if (!t && L > 0.12) t = near((p[A] * 3 + p[B]) / 4, (p[A + 1] * 3 + p[B + 1]) / 4, (p[A + 2] * 3 + p[B + 2]) / 4) || near((p[A] + 3 * p[B]) / 4, (p[A + 1] + 3 * p[B + 1]) / 4, (p[A + 2] + 3 * p[B + 2]) / 4);
      let id = -1; if (t && L > t * 1.4) { const nx = n[A] + n[B]; const ny = n[A + 1] + n[B + 1]; const nz = n[A + 2] + n[B + 2]; const l = Math.hypot(nx, ny, nz) || 1; id = geo.vert(x, y, z, nx / l, ny / l, nz / l); } split.set(key, id); return id;
    };
    let any = false;
    for (let t = 0; t < ii.length; t += 3) {
      const [a, b, c] = [ii[t], ii[t + 1], ii[t + 2]]; const e = [cut(a, b), cut(b, c), cut(c, a)]; const k = e.filter((x) => x >= 0).length; if (k) any = true;
      if (k === 0) out.push(a, b, c);
      else if (k === 3) out.push(a, e[0], e[2], e[0], b, e[1], e[2], e[1], c, e[0], e[1], e[2]);
      else if (k === 1) { if (e[0] >= 0) out.push(a, e[0], c, e[0], b, c); else if (e[1] >= 0) out.push(b, e[1], a, e[1], c, a); else out.push(c, e[2], b, e[2], a, b); }
      else if (e[0] < 0) out.push(c, e[2], e[1], e[2], a, e[1], a, b, e[1]); else if (e[1] < 0) out.push(a, e[0], e[2], e[0], b, e[2], b, c, e[2]); else out.push(b, e[1], e[0], e[1], c, e[0], c, a, e[0]);
    }
    geo.i = out; if (!any) break;
  }
  // 2. classify, 3. slide onto the blended surface
  const nV = geo.count; const hide = new Uint8Array(nV); const P = V(); const g0 = V(); const g1 = V(); const memo = new Map(); const kMax = Math.max(...others.map((o) => o.k)); const dirOf = new Map();
  const keyOf = (v) => `${Math.round(geo.p[v * 3] * 1e4)},${Math.round(geo.p[v * 3 + 1] * 1e4)},${Math.round(geo.p[v * 3 + 2] * 1e4)}`;
  for (let v = 0; v < nV; v++) { const k = keyOf(v); const d = dirOf.get(k) ?? [0, 0, 0]; d[0] += geo.n[v * 3]; d[1] += geo.n[v * 3 + 1]; d[2] += geo.n[v * 3 + 2]; dirOf.set(k, d); }
  for (let v = 0; v < nV; v++) {
    const key = keyOf(v); let r = memo.get(key);
    if (!r) {
      P.set(geo.p[v * 3], geo.p[v * 3 + 1], geo.p[v * 3 + 2]); r = { hide: 0, p: null, n: null }; let touch = false;
      for (const o of others) { const d = o.solid.dist(P, Math.max(o.k, 0.05)); if (d < -(o.cut ?? Math.max(0.25 * o.k, 0.012))) r.hide = 1; if (o.k > 0 && Math.abs(d) < o.k) touch = true; }
      if (touch && !r.hide) {
        const q = P.clone(); const d = dirOf.get(key); g0.set(...d).normalize(); let hw = 0; const flat = Math.abs(q.z) < 1e-6;
        for (let it = 0; it < 7; it++) {
          let f = self.dist(q, kMax * 2, g1); const g = it === 0 ? g0.clone() : g1.clone(); hw = 0;
          for (const o of others) { if (!(o.k > 0)) continue; const db = o.solid.dist(q, o.k * 1.5, g1); const h = Math.max(o.k - Math.abs(f - db), 0) / o.k; const wb = db < f ? 1 - h / 2 : h / 2; if (wb > 0) g.multiplyScalar(1 - wb).addScaledVector(g1, wb); hw = Math.max(hw, h); f = Math.min(f, db) - h * h * o.k / 4; }
          if (g.lengthSq() < 1e-6) g.copy(g0); g.normalize(); if (flat) { g.z = 0; g.normalize(); } r.n = g; if (Math.abs(f) < 2e-4 || it === 6) break; q.addScaledVector(g, -f * 1.0);
        }
        if (hw > 0 && q.distanceTo(P) < kMax * 0.6) r.p = q; else r.n = null;
      }
      memo.set(key, r);
    }
    hide[v] = r.hide; if (r.p) { geo.p[v * 3] = r.p.x; geo.p[v * 3 + 1] = r.p.y; geo.p[v * 3 + 2] = r.p.z; geo.n[v * 3] = r.n.x; geo.n[v * 3 + 1] = r.n.y; geo.n[v * 3 + 2] = r.n.z; }
  }
  const keep = []; for (let t = 0; t < geo.i.length; t += 3) { const [a, b, c] = [geo.i[t], geo.i[t + 1], geo.i[t + 2]]; if (!(hide[a] && hide[b] && hide[c])) keep.push(a, b, c); }
  geo.i = keep; return compact(geo);
}

export function compact(geo) { const map = new Map(); const o = new Geo(); for (const v of geo.i) { let id = map.get(v); if (id === undefined) { id = o.vert(geo.p[v * 3], geo.p[v * 3 + 1], geo.p[v * 3 + 2], geo.n[v * 3], geo.n[v * 3 + 1], geo.n[v * 3 + 2]); map.set(v, id); } o.i.push(id); } geo.p = o.p; geo.n = o.n; geo.i = o.i; return geo; }

/** Cut a mesh with a convex outline seen along one axis. `axes` picks the two coordinates (0 x, 1 y, 2 z); filter(nx,ny,nz,x,y,z) selects faces. Returns the inside piece; geo keeps the rest. */
export function cutOut(geo, poly, axes, filter) {
  let area = 0; poly.forEach((q, k) => { const r = poly[(k + 1) % poly.length]; area += q[0] * r[1] - r[0] * q[1]; }); if (area < 0) poly = [...poly].reverse();
  const planes = poly.map((q, k) => { const r = poly[(k + 1) % poly.length]; const ex = r[0] - q[0]; const ey = r[1] - q[1]; const l = Math.hypot(ex, ey); return [-ey / l, ex / l, -(-ey * q[0] + ex * q[1]) / l]; }); // positive inside
  const out = new Geo(); const inn = new Geo(); const { p, n, i } = geo; const [ax, ay] = axes;
  const box = [Math.min(...poly.map((q) => q[0])), Math.max(...poly.map((q) => q[0])), Math.min(...poly.map((q) => q[1])), Math.max(...poly.map((q) => q[1]))];
  const emit = (g, vs) => { const id = vs.map((v) => g.vert(...v)); for (let k = 1; k < id.length - 1; k++) g.tri(id[0], id[k], id[k + 1]); };
  let hits = 0;
  for (let t = 0; t < i.length; t += 3) {
    const vs = [0, 1, 2].map((q) => { const v = i[t + q] * 3; return [p[v], p[v + 1], p[v + 2], n[v], n[v + 1], n[v + 2]]; }); const us = vs.map((v) => v[ax]); const ws = vs.map((v) => v[ay]);
    const c = [0, 1, 2, 3, 4, 5].map((q) => (vs[0][q] + vs[1][q] + vs[2][q]) / 3);
    if (Math.max(...us) < box[0] || Math.min(...us) > box[1] || Math.max(...ws) < box[2] || Math.min(...ws) > box[3] || !filter(c[3], c[4], c[5], c[0], c[1], c[2])) { emit(out, vs); continue; }
    let rest = vs; const outs = [];
    for (const [A, B, C] of planes) {
      const d = rest.map((v) => A * v[ax] + B * v[ay] + C); if (d.every((x) => x >= -1e-7)) continue; if (d.every((x) => x <= 1e-7)) { outs.push(rest); rest = []; break; }
      const I = []; const O = []; for (let k = 0; k < rest.length; k++) { const a = rest[k]; const b = rest[(k + 1) % rest.length]; const da = d[k]; const db = d[(k + 1) % rest.length]; if (da >= 0) I.push(a); if (da <= 0) O.push(a); if ((da > 0 && db < 0) || (da < 0 && db > 0)) { const u = da / (da - db); const m = a.map((x, q) => x + (b[q] - x) * u); const l = Math.hypot(m[3], m[4], m[5]) || 1; m[3] /= l; m[4] /= l; m[5] /= l; I.push(m); O.push(m); } }
      if (O.length > 2) outs.push(O); rest = I; if (rest.length < 3) { rest = []; break; }
    }
    if (rest.length < 3) { emit(out, vs); continue; } hits++; for (const o of outs) emit(out, o); emit(inn, rest);
  }
  weld(out); weld(inn); if (hits) { geo.p = out.p; geo.n = out.n; geo.i = out.i; } return inn;
}

export function weld(g) { const m = new Map(); const o = new Geo(); const id = new Int32Array(g.count); for (let v = 0; v < g.count; v++) { const a = v * 3; const k = `${Math.round(g.p[a] * 1e4)},${Math.round(g.p[a + 1] * 1e4)},${Math.round(g.p[a + 2] * 1e4)},${Math.round(g.n[a] * 60)},${Math.round(g.n[a + 1] * 60)},${Math.round(g.n[a + 2] * 60)}`; let q = m.get(k); if (q === undefined) m.set(k, q = o.vert(g.p[a], g.p[a + 1], g.p[a + 2], g.n[a], g.n[a + 1], g.n[a + 2])); id[v] = q; } for (let t = 0; t < g.i.length; t += 3) { const [a, b, c] = [id[g.i[t]], id[g.i[t + 1]], id[g.i[t + 2]]]; if (a !== b && b !== c && a !== c) o.tri(a, b, c); } g.p = o.p; g.n = o.n; g.i = o.i; return g; }

/** Give a cut-out skin panel thickness: returns { rim, back } (edge walls and inner face). */
export function thicken(g, t) {
  const back = g.clone(); for (let k = 0; k < back.p.length; k++) back.p[k] -= g.n[k] * t; back.invert();
  const pos = (v) => `${Math.round(g.p[v * 3] * 5e3)},${Math.round(g.p[v * 3 + 1] * 5e3)},${Math.round(g.p[v * 3 + 2] * 5e3)}`; const seen = new Map();
  for (let q = 0; q < g.i.length; q += 3) for (let e = 0; e < 3; e++) { const a = g.i[q + e]; const b = g.i[q + ((e + 1) % 3)]; const ka = pos(a); const kb = pos(b); const key = ka < kb ? ka + kb : kb + ka; if (seen.has(key)) seen.set(key, null); else seen.set(key, [a, b]); }
  const rim = new Geo(); for (const e of seen.values()) { if (!e) continue; const [a, b] = e; const A = [0, 1, 2].map((c) => g.p[a * 3 + c]); const B = [0, 1, 2].map((c) => g.p[b * 3 + c]); const C = [0, 1, 2].map((c) => back.p[a * 3 + c]); const D = [0, 1, 2].map((c) => back.p[b * 3 + c]); const v = [rim.vert(...A), rim.vert(...B), rim.vert(...C), rim.vert(...D)]; rim.tri(v[0], v[2], v[1]); rim.tri(v[1], v[2], v[3]); }
  rim.creased(30); return { rim, back };
}
/** Boundary edges of an open mesh as pairs of points. */
export function borders(g) { const seen = new Map(); const pos = (v) => `${Math.round(g.p[v * 3] * 2e3)},${Math.round(g.p[v * 3 + 1] * 2e3)},${Math.round(g.p[v * 3 + 2] * 2e3)}`; for (let q = 0; q < g.i.length; q += 3) for (let e = 0; e < 3; e++) { const a = g.i[q + e]; const b = g.i[q + ((e + 1) % 3)]; const ka = pos(a); const kb = pos(b); if (ka === kb) continue; const key = ka < kb ? ka + kb : kb + ka; if (seen.has(key)) seen.set(key, null); else seen.set(key, [a, b]); } return [...seen.values()].filter(Boolean).map((e) => e.map((v) => [g.p[v * 3], g.p[v * 3 + 1], g.p[v * 3 + 2]])); }
