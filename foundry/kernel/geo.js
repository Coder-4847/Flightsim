// Triangle geometry for the airframe foundry: indexed meshes with normals, plus the hard-surface primitives
// (tubes, turned parts, rounded blocks) that landing gear, nozzles and fittings are made of.
// Body frame: +X nose, +Y up, +Z right wing, metres.
import * as THREE from 'three';

export const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const DEG = Math.PI / 180;
export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };

export class Geo {
  constructor(p = [], n = [], i = []) { this.p = p; this.n = n; this.i = i; }
  get count() { return this.p.length / 3; }
  clone() { return new Geo(this.p.slice(), this.n.slice(), this.i.slice()); }
  vert(x, y, z, nx = 0, ny = 0, nz = 0) { this.p.push(x, y, z); this.n.push(nx, ny, nz); return this.count - 1; }
  tri(a, b, c) { this.i.push(a, b, c); }
  add(g) { const o = this.count; for (const x of g.p) this.p.push(x); for (const x of g.n) this.n.push(x); for (const x of g.i) this.i.push(x + o); return this; }
  apply(m) {
    const nm = new THREE.Matrix3().getNormalMatrix(m); const v = V();
    for (let k = 0; k < this.p.length; k += 3) {
      v.set(this.p[k], this.p[k + 1], this.p[k + 2]).applyMatrix4(m); this.p[k] = v.x; this.p[k + 1] = v.y; this.p[k + 2] = v.z;
      v.set(this.n[k], this.n[k + 1], this.n[k + 2]).applyMatrix3(nm).normalize(); this.n[k] = v.x; this.n[k + 1] = v.y; this.n[k + 2] = v.z;
    }
    if (m.determinant() < 0) this.flipIndex();
    return this;
  }
  move(x, y, z) { for (let k = 0; k < this.p.length; k += 3) { this.p[k] += x; this.p[k + 1] += y; this.p[k + 2] += z; } return this; }
  rot(rx = 0, ry = 0, rz = 0) { return this.apply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ'))); }
  scale(x, y = x, z = x) { return this.apply(new THREE.Matrix4().makeScale(x, y, z)); }
  mirror() { return this.scale(1, 1, -1); }
  flipIndex() { const a = this.i; for (let k = 0; k < a.length; k += 3) { const t = a[k + 1]; a[k + 1] = a[k + 2]; a[k + 2] = t; } return this; }
  /** Turn inside out. */
  invert() { this.flipIndex(); for (let k = 0; k < this.n.length; k++) this.n[k] = -this.n[k]; return this; }
  bbox() { const b = new THREE.Box3(); const v = V(); for (let k = 0; k < this.p.length; k += 3) b.expandByPoint(v.set(this.p[k], this.p[k + 1], this.p[k + 2])); return b; }

  /** Recompute normals: smooth where the faces meet at less than `angle` degrees, sharp elsewhere (vertices are split). */
  creased(angle = 32) {
    const cos = Math.cos(angle * DEG); const { p, i } = this; const nt = i.length / 3;
    const fn = new Float64Array(nt * 3); const area = new Float64Array(nt);
    const ids = new Map(); const pid = new Int32Array(this.count);
    for (let k = 0; k < this.count; k++) {
      const key = `${Math.round(p[k * 3] * 2e4)},${Math.round(p[k * 3 + 1] * 2e4)},${Math.round(p[k * 3 + 2] * 2e4)}`;
      let id = ids.get(key); if (id === undefined) ids.set(key, id = ids.size); pid[k] = id;
    }
    const at = Array.from({ length: ids.size }, () => []);
    const a = V(); const b = V(); const c = V();
    const out = new Geo();
    for (let t = 0; t < nt; t++) {
      a.fromArray(p, i[t * 3] * 3); b.fromArray(p, i[t * 3 + 1] * 3); c.fromArray(p, i[t * 3 + 2] * 3);
      b.sub(a); c.sub(a); b.cross(c); const l = b.length(); area[t] = l;
      if (l > 1e-12) { b.divideScalar(l); fn[t * 3] = b.x; fn[t * 3 + 1] = b.y; fn[t * 3 + 2] = b.z; for (let q = 0; q < 3; q++) at[pid[i[t * 3 + q]]].push(t); }
    }
    const made = new Map();
    for (let t = 0; t < nt; t++) {
      if (area[t] <= 1e-12) continue;
      const tri = [];
      for (let q = 0; q < 3; q++) {
        const v = i[t * 3 + q]; let x = 0; let y = 0; let z = 0;
        for (const o of at[pid[v]]) {
          const d = fn[o * 3] * fn[t * 3] + fn[o * 3 + 1] * fn[t * 3 + 1] + fn[o * 3 + 2] * fn[t * 3 + 2];
          if (d >= cos) { x += fn[o * 3] * area[o]; y += fn[o * 3 + 1] * area[o]; z += fn[o * 3 + 2] * area[o]; }
        }
        const l = Math.hypot(x, y, z) || 1; x /= l; y /= l; z /= l;
        const key = `${pid[v]}:${Math.round(x * 200)},${Math.round(y * 200)},${Math.round(z * 200)}`;
        let id = made.get(key);
        if (id === undefined) made.set(key, id = out.vert(p[v * 3], p[v * 3 + 1], p[v * 3 + 2], x, y, z));
        tri.push(id);
      }
      if (tri[0] !== tri[1] && tri[1] !== tri[2] && tri[0] !== tri[2]) out.tri(...tri);
    }
    this.p = out.p; this.n = out.n; this.i = out.i;
    return this;
  }
  buffer() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.p), 3)); g.setIndex(new THREE.BufferAttribute(new Uint32Array(this.i), 1));
    return g;
  }
}

export const merge = (...gs) => { const o = new Geo(); for (const g of gs.flat()) if (g) o.add(g); return o; };

/** Grid of points rows[r][c] = Vector3 or [x,y,z]; `closed` joins the last column to the first. */
export function grid(rows, { closed = false, flip = false } = {}) {
  const g = new Geo(); const nc = rows[0].length;
  for (const r of rows) for (const q of r) g.vert(q.x ?? q[0], q.y ?? q[1], q.z ?? q[2]);
  const cols = closed ? nc : nc - 1;
  for (let r = 0; r < rows.length - 1; r++) for (let c = 0; c < cols; c++) {
    const a = r * nc + c; const b = r * nc + ((c + 1) % nc); const d = a + nc; const e = b + nc;
    if (flip) { g.tri(a, d, b); g.tri(b, d, e); } else { g.tri(a, b, d); g.tri(b, e, d); }
  }
  return g;
}

/** Frame with X along (b - a). */
function basis(dir, hint) {
  const x = dir.clone().normalize(); let up = hint ?? (Math.abs(x.y) < 0.9 ? V(0, 1, 0) : V(1, 0, 0));
  const z = V().crossVectors(x, up).normalize(); const y = V().crossVectors(z, x);
  return new THREE.Matrix4().makeBasis(x, y, z);
}
const vec = (q) => (q.isVector3 ? q : V(...q));

/** Turned part: profile [[s, r], ...] along the axis from `at` in direction `dir`. Seen from outside. */
export function turned(profile, { at = [0, 0, 0], dir = [1, 0, 0], seg = 20, crease = 32, cap = false } = {}) {
  const rows = profile.map(([s, r]) => Array.from({ length: seg }, (_, k) => { const a = (k / seg) * Math.PI * 2; return [s, Math.cos(a) * r, Math.sin(a) * r]; }));
  const g = grid(rows, { closed: true, flip: false });
  if (cap) for (const [row, f] of [[0, 1], [rows.length - 1, 0]]) if (profile[row][1] > 1e-6) { const c = g.vert(profile[row][0], 0, 0); for (let k = 0; k < seg; k++) { const a = row * seg + k; const b = row * seg + ((k + 1) % seg); if (f) g.tri(c, b, a); else g.tri(c, a, b); } }
  g.creased(crease);
  const m = basis(vec(dir)); m.setPosition(...vec(at).toArray());
  return g.apply(m);
}
/** Cylinder or cone between two points, with bevelled ends. */
export function rod(a, b, ra, rb = ra, seg = 14, bevel = 0.15) {
  a = vec(a); b = vec(b); const d = b.clone().sub(a); const L = d.length(); const e = Math.min(bevel * Math.min(ra, rb), L * 0.2);
  return turned(e > 0 ? [[0, ra - e], [e, ra], [L - e, rb], [L, rb - e]] : [[0, ra], [L, rb]], { at: a, dir: d, seg, cap: true, crease: 50 });
}
/** Hose or pipe through points (smooth curve). */
export function pipe(pts, r, seg = 7, steps = 0, closed = false) {
  const c = new THREE.CatmullRomCurve3(pts.map(vec), closed, 'centripetal'); const n = steps || Math.max(3, pts.length * 5);
  const fr = c.computeFrenetFrames(n, closed); const rows = [];
  for (let k = 0; k <= n; k++) { const q = c.getPointAt(k / n); rows.push(Array.from({ length: seg }, (_, j) => { const a = (j / seg) * Math.PI * 2; return q.clone().addScaledVector(fr.normals[k], Math.cos(a) * r).addScaledVector(fr.binormals[k], Math.sin(a) * r); })); }
  const g = grid(rows, { closed: true }); g.creased(80);
  return outward(g, null);
}
/** Make sure a closed, roughly convex mesh faces outward (by signed volume). */
export function outward(g) {
  let vol = 0; const { p, i } = g;
  for (let t = 0; t < i.length; t += 3) { const [a, b, c] = [i[t] * 3, i[t + 1] * 3, i[t + 2] * 3]; vol += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]); }
  if (vol < 0) g.invert();
  return g;
}
/** Block with bevelled edges, size l (x) h (y) w (z). */
export function block(l, h, w, r = Math.min(l, h, w) * 0.18, at = [0, 0, 0]) {
  const g = new Geo(); const e = [l / 2, h / 2, w / 2]; const s = e.map((x) => x - r);
  const pts = []; for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) pts.push([sx, sy, sz]);
  // three points per corner, one on each face
  const id = {}; pts.forEach((q) => { for (let a = 0; a < 3; a++) { const c = q.map((sg, k) => sg * (k === a ? e[k] : s[k])); id[`${q}|${a}`] = g.vert(...c); } });
  const face = (l4) => { g.tri(l4[0], l4[1], l4[2]); g.tri(l4[0], l4[2], l4[3]); };
  for (let a = 0; a < 3; a++) { const b = (a + 1) % 3; const c = (a + 2) % 3; for (const sg of [-1, 1]) { const q = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => { const k = [0, 0, 0]; k[a] = sg; k[b] = u; k[c] = v; return id[`${k}|${a}`]; }); face(sg > 0 ? q : q.reverse()); } }
  for (let a = 0; a < 3; a++) { const b = (a + 1) % 3; const c = (a + 2) % 3; for (const u of [-1, 1]) for (const v of [-1, 1]) { const k0 = [0, 0, 0]; const k1 = [0, 0, 0]; k0[a] = -1; k1[a] = 1; k0[b] = k1[b] = u; k0[c] = k1[c] = v; const q = [id[`${k0}|${b}`], id[`${k1}|${b}`], id[`${k1}|${c}`], id[`${k0}|${c}`]]; face(u * v > 0 ? q.reverse() : q); } }
  for (const q of pts) { const t = [0, 1, 2].map((a) => id[`${q}|${a}`]); if (q[0] * q[1] * q[2] > 0) g.tri(...t); else g.tri(t[0], t[2], t[1]); }
  return g.creased(50).move(...at);
}
/** Ball or dome. */
export function ball(r, at = [0, 0, 0], sc = [1, 1, 1], seg = 14) {
  const rows = []; const m = Math.ceil(seg / 2); for (let k = 0; k <= m; k++) { const a = -Math.PI / 2 + (k / m) * Math.PI; rows.push(Array.from({ length: seg }, (_, j) => { const b = (j / seg) * Math.PI * 2; return [Math.cos(a) * Math.cos(b) * r * sc[0], Math.sin(a) * r * sc[1], Math.cos(a) * Math.sin(b) * r * sc[2]]; })); }
  return outward(grid(rows, { closed: true }).creased(70)).move(...at);
}
export function ring(R, r, { at = [0, 0, 0], dir = [1, 0, 0], seg = 32, sides = 8, squash = 1 } = {}) {
  const prof = Array.from({ length: sides + 1 }, (_, k) => { const a = -(k / sides) * Math.PI * 2; return [Math.cos(a) * r * squash, R + Math.sin(a) * r]; });
  return turned(prof, { at, dir, seg, crease: 70 });
}
/** Extrude a planar outline [[u, v], ...] (counter-clockwise) through `t` metres; plane: 'xy' | 'xz' | 'yz'. */
export function plate(outline, t, plane = 'xy', bevel = 0) {
  const sh = new THREE.Shape(outline.map(([u, v]) => new THREE.Vector2(u, v)));
  const e = new THREE.ExtrudeGeometry(sh, { depth: t - 2 * bevel, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 1, curveSegments: 6 });
  const g = fromBuffer(e).move(0, 0, -t / 2 + bevel); g.creased(30);
  if (plane === 'xz') g.rot(-Math.PI / 2, 0, 0).scale(1, 1, -1); else if (plane === 'yz') g.apply(new THREE.Matrix4().makeBasis(V(0, 1, 0), V(0, 0, 1), V(1, 0, 0)));
  return g;
}
export function fromBuffer(b) {
  const p = [...b.attributes.position.array]; const n = b.attributes.normal ? [...b.attributes.normal.array] : new Array(p.length).fill(0);
  return new Geo(p, n, b.index ? [...b.index.array] : p.filter((_, k) => k % 3 === 0).map((_, k) => k));
}

/** Monotone cubic through [x, value] knots: no overshoot. `ends`: optional end slopes. */
export function pchip(xs, ys, ends = []) {
  const n = xs.length; if (n === 1) return () => ys[0];
  const h = []; const d = []; for (let k = 0; k < n - 1; k++) { h.push(xs[k + 1] - xs[k]); d.push((ys[k + 1] - ys[k]) / (h[k] || 1e-9)); }
  const m = new Array(n).fill(0);
  for (let k = 1; k < n - 1; k++) if (d[k - 1] * d[k] > 0) { const w1 = 2 * h[k] + h[k - 1]; const w2 = h[k] + 2 * h[k - 1]; m[k] = (w1 + w2) / (w1 / d[k - 1] + w2 / d[k]); }
  const end = (h0, h1, d0, d1) => { let s = ((2 * h0 + h1) * d0 - h0 * d1) / (h0 + h1); if (Math.sign(s) !== Math.sign(d0)) s = 0; else if (Math.sign(d0) !== Math.sign(d1) && Math.abs(s) > 3 * Math.abs(d0)) s = 3 * d0; return s; };
  m[0] = ends[0] ?? (n > 2 ? end(h[0], h[1], d[0], d[1]) : d[0]); m[n - 1] = ends[1] ?? (n > 2 ? end(h[n - 2], h[n - 3], d[n - 2], d[n - 3]) : d[n - 2]);
  return (x) => {
    let k = 0; if (x >= xs[n - 1]) k = n - 2; else while (k < n - 2 && x > xs[k + 1]) k++;
    const t = clamp((x - xs[k]) / (h[k] || 1e-9)); const t2 = t * t; const t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[k] + (t3 - 2 * t2 + t) * h[k] * m[k] + (-2 * t3 + 3 * t2) * ys[k + 1] + (t3 - t2) * h[k] * m[k + 1];
  };
}
