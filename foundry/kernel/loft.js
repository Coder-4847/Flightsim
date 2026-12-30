// Lofted bodies: fuselages, nacelles, canopies, fairings. A body is a list of stations from nose to tail; each
// station is a real cross-section, either an oval (half-width, top, bottom, height of the widest point, corner
// exponents) or a list of control points down the right half (or all the way round for `closed` bodies).
import { Geo, clamp, grid, outward, pchip } from './geo.js';

const sp = (x, e) => Math.sign(x) * Math.abs(x) ** e;

/** Oval stations: [x, halfWidth, yTop, yBottom, yWide?, nTop?, nBottom?] */
function ovalSection(v, m, closedN) {
  const [w, top, bot, yc, nt, nb] = v; const out = [];
  for (let k = 0; k <= m; k++) {
    const a = Math.PI / 2 - (k / m) * Math.PI * (closedN ? 2 : 1); const c = Math.cos(a); const s = Math.sin(a); const n = s >= 0 ? nt : nb;
    out.push([yc + (s >= 0 ? top - yc : yc - bot) * sp(s, 2 / n), w * sp(c, 2 / n)]); // [y, z]
  }
  return out;
}

/** Smooth curve through section points, straight and sharp at the creased ones. */
function curveSection(pts, per, crease, closed) {
  const n = pts.length; const seg = closed ? n : n - 1; const out = [];
  const at = (k) => (closed ? pts[(k + n) % n] : k < 0 ? [-pts[1][0], pts[1][1]] : k >= n ? [-pts[n - 2][0], pts[n - 2][1]] : pts[k]); // mirrored across the centreline
  const len = (a, b) => Math.sqrt(Math.hypot(a[0] - b[0], a[1] - b[1])) || 1e-4; // centripetal
  const isC = (k) => crease.has(closed ? (k + n) % n : k);
  for (let k = 0; k < seg; k++) {
    const p0 = at(k - 1); const p1 = at(k); const p2 = at(k + 1); const p3 = at(k + 2);
    const d0 = len(p0, p1); const d1 = len(p1, p2); const d2 = len(p2, p3); const m = per[k % per.length];
    const tan = (c) => {
      const chord = p2[c] - p1[c];
      const m1 = isC(k) ? chord : d1 * ((p1[c] - p0[c]) / d0 - (p2[c] - p0[c]) / (d0 + d1) + chord / d1);
      const m2 = isC(k + 1) ? chord : d1 * (chord / d1 - (p3[c] - p1[c]) / (d1 + d2) + (p3[c] - p2[c]) / d2);
      return [m1, m2];
    };
    const [z1, z2] = tan(0); const [y1, y2] = tan(1);
    for (let j = 0; j < m; j++) {
      const t = j / m; const t2 = t * t; const t3 = t2 * t; const a = 2 * t3 - 3 * t2 + 1; const b = t3 - 2 * t2 + t; const c = 3 * t2 - 2 * t3; const d = t3 - t2;
      out.push([a * p1[1] + b * y1 + c * p2[1] + d * y2, a * p1[0] + b * z1 + c * p2[0] + d * z2]);
    }
  }
  if (!closed) out.push([pts[n - 1][1], pts[n - 1][0]]);
  return out;
}

/**
 * @param o.oval   stations [x, w, top, bot, yWide, nTop, nBottom], or
 * @param o.sec    stations [x, [z, y], [z, y], ...] from the top centreline round to the bottom
 * @param o.crease indices of sharp section points
 * @param o.kink   station indices where the lengthwise lines have a corner
 * @param o.round  [nose, tail] blunt ends
 * @param o.closed the section goes all the way round (off-centre bodies)
 * Returns { skin: Geo (open), solid: Geo (closed, for distance queries), at(x) -> section, x0, x1 }
 */
export function loft(o) {
  const st = o.oval ?? o.sec; const n = st.length; const closed = !!o.closed; const per = Array.isArray(o.per) ? o.per : [o.per ?? 8]; const crease = new Set(o.crease ?? []);
  let vals;
  if (o.oval) vals = st.map(([, w, top, bot, yc, nt, nb]) => [w, top, bot, yc ?? (top + bot) / 2, nt ?? 2, nb ?? nt ?? 2]);
  else vals = st.map((s) => s.slice(1).flat());
  // Arc parameter, so that blunt noses get a vertical tangent instead of a point.
  const s = [0]; for (let k = 1; k < n; k++) { let d = 0; const m = o.oval ? 3 : vals[0].length; for (let j = 0; j < m; j++) d = Math.max(d, Math.abs(vals[k][j] - vals[k - 1][j])); s.push(s[k - 1] + Math.hypot(st[k][0] - st[k - 1][0], d)); }
  const [r0, r1] = o.round ?? [0, 0]; const kinks = [0, ...(o.kink ?? []), n - 1];
  const curves = (get, isX) => { const f = []; for (let q = 0; q < kinks.length - 1; q++) { const a = kinks[q]; const b = kinks[q + 1]; f.push([s[b], pchip(s.slice(a, b + 1), st.slice(a, b + 1).map((_, k) => get(k + a)), isX ? [a === 0 && r0 ? 0 : undefined, b === n - 1 && r1 ? 0 : undefined] : [])]); } return (u) => (f.find(([e]) => u <= e + 1e-9) ?? f[f.length - 1])[1](u); };
  const fx = curves((k) => st[k][0], true); const fv = vals[0].map((_, j) => curves((k) => vals[k][j]));
  const m = o.m ?? 20;
  const section = (u) => { const v = fv.map((f) => f(u)); if (o.oval) return ovalSection(v, closed ? 2 * m : m, closed).slice(0, closed ? 2 * m : undefined); const p = []; for (let j = 0; j < v.length; j += 2) p.push([v[j], v[j + 1]]); return curveSection(p, per, crease, closed); };
  const us = []; const step = o.step ?? 0.25;
  for (let k = 0; k < n - 1; k++) {
    const c = Math.max(o.min ?? 2, Math.ceil((s[k + 1] - s[k]) / step)); const blunt = k === 0 && r0; const bluntEnd = k === n - 2 && r1;
    for (let j = 0; j < c; j++) { let t = j / c; if (blunt) t = t ** 1.6; if (bluntEnd) t = 1 - (1 - t) ** 1.6; us.push(s[k] + (s[k + 1] - s[k]) * t); }
  }
  us.push(s[n - 1]);
  const rows = us.map((u) => { const x = fx(u); return section(u).map(([y, z]) => [x, y, z]); });
  if (o.warp) for (const r of rows) for (const q of r) o.warp(q);
  const skin = grid(rows, { closed });
  // Closing caps for the solid.
  const solidHalf = skin.clone();
  for (const r of [0, rows.length - 1]) { const nc = rows[0].length; let cx = 0; let cy = 0; let cz = 0; rows[r].forEach((q) => { cx += q[0]; cy += q[1]; cz += q[2]; }); const c = solidHalf.vert(cx / nc, cy / nc, closed ? cz / nc : 0); for (let k = 0; k < (closed ? nc : nc - 1); k++) { const a = r * nc + k; const b = r * nc + ((k + 1) % nc); if (r === 0) solidHalf.tri(c, b, a); else solidHalf.tri(c, a, b); } }
  if (o.cap) for (const [r, on] of [[0, o.cap[0]], [rows.length - 1, o.cap[1]]]) if (on) { const nc = rows[0].length; const m0 = rows[r].reduce((q, v) => q.map((x, k) => x + v[k] / nc), [0, 0, 0]); if (!closed) m0[2] = 0; const ids = rows[r].map((q) => skin.vert(...q)); const c = skin.vert(...m0); for (let k = 0; k < (closed ? nc : nc - 1); k++) { const a = ids[k]; const b = ids[(k + 1) % nc]; if (r === 0) skin.tri(c, b, a); else skin.tri(c, a, b); } }
  const vol = signedVolume(solidHalf); if (vol < 0) { solidHalf.flipIndex(); skin.flipIndex(); }
  const solid = closed ? solidHalf : new Geo().add(solidHalf).add(solidHalf.clone().mirror());
  skin.creased(o.angle ?? 34);
  if (!closed && !o.keel) flatKeel(skin);
  return { skin, solid, rows, closed, inward: vol < 0, at: (x) => { let lo = 0; let hi = s[n - 1]; const down = fx(hi) < fx(lo); for (let k = 0; k < 40; k++) { const mid = (lo + hi) / 2; if ((fx(mid) > x) === down) lo = mid; else hi = mid; } return section((lo + hi) / 2); } };
}
export function signedVolume(g) {
  let c = [0, 0, 0]; const n = g.count; for (let k = 0; k < g.p.length; k++) c[k % 3] += g.p[k] / n; if (Math.abs(c[2]) < 0) c = [0, 0, 0];
  let vol = 0; const { p, i } = g;
  for (let t = 0; t < i.length; t += 3) { const q = [0, 1, 2].map((e) => [0, 1, 2].map((d) => p[i[t + e] * 3 + d] - (d === 2 && !g.offCentre ? 0 : c[d]))); vol += q[0][0] * (q[1][1] * q[2][2] - q[1][2] * q[2][1]) - q[0][1] * (q[1][0] * q[2][2] - q[1][2] * q[2][0]) + q[0][2] * (q[1][0] * q[2][1] - q[1][1] * q[2][0]); }
  return vol;
}
/** Half bodies are mirrored later: their normals on the centreline must lie in the plane of symmetry. */
export function flatKeel(g) { for (let k = 0; k < g.count; k++) if (Math.abs(g.p[k * 3 + 2]) < 1e-5) { g.p[k * 3 + 2] = 0; const l = Math.hypot(g.n[k * 3], g.n[k * 3 + 1]); if (l > 0.25) { g.n[k * 3] /= l; g.n[k * 3 + 1] /= l; g.n[k * 3 + 2] = 0; } } return g; }
/** Smaller, shifted copy of a section row (for ducts and lips). */
export function shrink(row, k, t = [0, 0, 0]) { let c = [0, 0, 0]; row.forEach((q) => { c = c.map((x, j) => x + q[j] / row.length); }); return row.map((q) => q.map((x, j) => c[j] + (x - c[j]) * (j ? k : 1) + t[j])); }
void clamp; void outward;
