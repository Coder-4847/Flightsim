// Lifting surfaces with real aerofoil sections and real movables. The outer contour is one continuous surface;
// slats, flaps, ailerons, rudders and spoilers are cut out of it, with rounded noses sitting in coves, so a
// retracted flap shows only a gap and an extended one leaves an open slot with structure behind it.
import * as THREE from 'three';
import { Geo, V, clamp, lerp, merge, pchip } from './geo.js';

// ---- aerofoils: half thickness and camber line for chord fraction 0..1 -----------------------------------------
const FOILS = {
  naca: { th: (x) => 5 * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4), cam: (x) => (x < 0.4 ? (0.8 * x - x * x) / 0.16 : (0.2 + 0.8 * x - x * x) / 0.36) },
  // NACA 6-series look: finer nose, thickest at 40 %.
  six: { th: (x) => 4.4 * (0.215 * Math.sqrt(x) + 0.06 * x - 0.24 * x * x - 0.17 * x ** 3 + 0.135 * x ** 4), cam: (x) => 4 * x * (1 - x) },
  // Supercritical: blunt nose, flat top, cusped underside at the back.
  super: { th: (x) => 5 * (0.29 * Math.sqrt(x) - 0.155 * x - 0.19 * x * x + 0.055 * x ** 3), cam: (x) => 0.35 * Math.sin(Math.PI * x) - 0.55 * Math.sin(Math.PI * Math.min(1, x * 1.1)) * (1 - x) + 1.5 * (x > 0.45 ? ((x - 0.45) / 0.55) ** 1.4 * (1 - x) * 2.4 : 0) },
  // Supersonic: sharp edges.
  sharp: { th: (x) => 2 * x * (1 - x) + 0.012 * Math.min(1, x * 60), cam: () => 0 },
  wedge: { th: (x) => 0.5 * Math.min(1, x / 0.62) + 0.01, cam: () => 0 },
  slab: { th: (x) => 0.5 * Math.min(1, x / 0.08) ** 0.55 * Math.min(1, (1 - x) / 0.4 + 0.02), cam: () => 0 },
};

/**
 * st: [{ p: [x, y, z] leading edge, c: chord, t: thickness ratio, tw: twist deg, cam: camber ratio }] root to tip.
 * Span coordinate s starts at the first station's |z| (or y for fins) and runs along the panel.
 */
export class Wing {
  constructor(o) {
    this.o = o; this.st = o.st; const st = o.st; const f = FOILS[o.foil ?? 'naca']; this.foil = f;
    const vertical = Math.abs(st[1].p[1] - st[0].p[1]) > Math.abs(st[1].p[2] - st[0].p[2]);
    this.vertical = vertical; const s = [o.s0 ?? (vertical ? st[0].p[1] : Math.abs(st[0].p[2]))];
    for (let k = 1; k < st.length; k++) s.push(s[k - 1] + Math.hypot(st[k].p[1] - st[k - 1].p[1], st[k].p[2] - st[k - 1].p[2]));
    this.s = s; this.a = s[0]; this.b = s[s.length - 1];
    const mk = (get) => { const v = st.map(get); if (o.smooth) return pchip(s, v); return (q) => { let k = 0; while (k < s.length - 2 && q > s[k + 1]) k++; const t = (q - s[k]) / (s[k + 1] - s[k] || 1e-9); return v[k] + (v[k + 1] - v[k]) * clamp(t, k === 0 ? -9 : 0, k === s.length - 2 ? 9 : 1); }; };
    this.f = { x: mk((q) => q.p[0]), y: mk((q) => q.p[1]), z: mk((q) => q.p[2]), c: mk((q) => q.c), t: mk((q) => q.t), tw: mk((q) => (q.tw ?? 0) * Math.PI / 180), cam: mk((q) => q.cam ?? o.cam ?? 0) };
    this.tipR = o.tipR ?? 0.04 * (this.b - this.a); this.teT = o.teT ?? 0.004; this.tipX = o.tipX ?? 0;
  }
  /** Thickness fades to zero over the rounded tip. */
  tipK(s) { const r = this.tipR; if (!r || s < this.b - r) return 1; const u = clamp((s - this.b + r) / r); return Math.sqrt(Math.max(0, 1 - u * u)); }
  up(s) { const e = 0.02; const a = Math.max(this.a, s - e); const b = Math.min(this.b, s + e); const dy = this.f.y(b) - this.f.y(a); const dz = this.f.z(b) - this.f.z(a); const l = Math.hypot(dy, dz) || 1; return [dz / l, -dy / l]; } // y, z of the thickness direction
  height(s, xf, side) { const c = this.f.c(s); const t = this.f.t(s); const k = this.tipK(s); const te = Math.max(this.teT / c / 2, 0.0006); return this.foil.cam(xf) * this.f.cam(s) + side * Math.max(this.foil.th(xf) * t, te * Math.min(1, xf * 8)) * k; }
  /** Point at chord fraction xf and height h (in chords). */
  pos(s, xf, h) {
    const c = this.f.c(s); const tw = this.f.tw(s); let x = -xf * c; let y = h * c; const u = this.tipX * (1 - this.tipK(s)); x = lerp(x, -0.55 * c, u);
    const px = 0.3 * c; const x2 = (x + px) * Math.cos(tw) + y * Math.sin(tw) - px; y = -(x + px) * Math.sin(tw) * -1 + y * Math.cos(tw); // twist about 30 % chord, nose up positive
    const [uy, uz] = this.up(s); return V(this.f.x(s) + x2, this.f.y(s) + y * uy, this.f.z(s) + y * uz);
  }
  skin(s, xf, side) { return this.pos(s, xf, this.height(s, xf, side)); }
  normal(s, xf, side) {
    // Differentiate along the wrapped contour so the leading edge stays smooth.
    const r = Math.sqrt(xf) * side; const e = 0.004; const P = (q, v) => { const x = Math.min(1, v * v); return this.skin(q, x, v >= 0 ? 1 : -1); };
    let r0 = r - e; let r1 = r + e; if (r > 1 - e) { r1 = r; } if (r < -1 + e) { r0 = r; } const ds = Math.min(0.02, (this.b - this.a) * 0.01); const s0 = Math.max(this.a, s - ds); const s1 = Math.min(this.b - this.tipR * 0.02, s + ds);
    const a = P(s, r1).sub(P(s, r0)); const b = P(s1, r).sub(P(s0, r)); const n = a.cross(b).normalize(); // contour direction x span
    const ref = this.up(s); const outward = side * (n.y * ref[0] + n.z * ref[1]); if (xf > 0.02 && outward < 0) n.negate(); else if (xf <= 0.02 && n.x < 0) n.negate();
    return n;
  }
  mid(s, xf) { return this.pos(s, xf, (this.height(s, xf, 1) + this.height(s, xf, -1)) / 2); }
}

const chordSamples = (n) => Array.from({ length: n + 1 }, (_, k) => { const t = k / n; return t * t * (1 - t * 0.0) * 0.55 + 0.45 * (1 - Math.cos(t * Math.PI)) / 2; });
const val = (v, s, a, b) => (Array.isArray(v) ? lerp(v[0], v[1], (s - a) / (b - a || 1)) : v);

/**
 * Build a wing with its movables. o.te: [{ kind, a, b, xf, slot, ... }], o.le: [{ kind, a, b, xf }], o.sp: [{ a, b, x0, x1, kind }]
 * Returns { skin, inner, solid, movers: [{ kind, name, skin, inner, p0, p1, chord, spec }], wing }.
 */
export function wing(o) {
  const w = new Wing(o); const N = o.n ?? 26; const ds = o.ds ?? Math.max(0.12, (w.b - w.a) / 26);
  const te = (o.te ?? []).map((q) => ({ ...q })); const le = (o.le ?? []).map((q) => ({ ...q })); const sp = (o.sp ?? []).map((q) => ({ ...q }));
  const gap = o.gap ?? 0.006; const base = chordSamples(N);
  const cuts = new Set([w.a, w.b, ...w.s]); for (const q of [...te, ...le, ...sp]) { cuts.add(q.a); cuts.add(q.b); if (q.kind !== 'spoiler') { cuts.add(q.a - gap); cuts.add(q.b + gap); } }
  if (w.tipR) for (const u of [1, 0.8, 0.6, 0.42, 0.27, 0.15, 0.06, 0.015]) cuts.add(w.b - w.tipR * u);
  const S = [...cuts].filter((q) => q >= w.a - 1e-9 && q <= w.b + 1e-9).sort((a, b) => a - b).filter((q, k, l) => !k || q - l[k - 1] > 1e-4);
  const spans = (a, b) => { const n = Math.max(1, Math.ceil((b - a) / ds)); return Array.from({ length: n + 1 }, (_, k) => lerp(a, b, k / n)); };
  const G = { skin: new Geo(), inner: new Geo(), solid: new Geo() }; const movers = [];

  // Emit a strip whose section is a list of segments; a segment is { skin?: side, pts: [(s) => [xf, h]] }.
  const strip = (segs, rows, out, capA, capB) => {
    let turn = null; // the loop runs one way round: whichever way the skin needs, the inner faces need too
    for (const g of [...segs].sort((a, b) => (b.skin ? 1 : 0) - (a.skin ? 1 : 0))) {
      const geo = new Geo(); const nc = g.pts.length;
      for (const s of rows) for (const f of g.pts) { const [xf, h] = f(s); const p = w.pos(s, xf, h); const n = g.skin ? w.normal(s, clamp(xf), g.skin) : V(); geo.vert(p.x, p.y, p.z, n.x, n.y, n.z); }
      for (let r = 0; r < rows.length - 1; r++) for (let c = 0; c < nc - 1; c++) { const a = r * nc + c; geo.tri(a, a + nc, a + 1); geo.tri(a + 1, a + nc, a + nc + 1); }
      if (g.skin) { const f = fixWinding(geo); turn ??= f; out.skin.add(geo); } else { if (turn) geo.flipIndex(); out.inner.add(geo.creased(40)); }
    }
    for (const [on, s, dir] of [[capA, rows[0], -1], [capB, rows[rows.length - 1], 1]]) {
      if (!on) continue; const loop = []; for (const g of segs) for (const f of g.pts) { const q = f(s); const l = loop[loop.length - 1]; if (!l || Math.hypot(q[0] - l[0], q[1] - l[1]) > 1e-5) loop.push(q); }
      if (loop.length > 2 && Math.hypot(loop[0][0] - loop[loop.length - 1][0], loop[0][1] - loop[loop.length - 1][1]) < 1e-5) loop.pop(); if (loop.length < 3) continue;
      const tris = THREE.ShapeUtils.triangulateShape(loop.map(([x, y]) => new THREE.Vector2(x, y * 4)), []); const geo = new Geo(); for (const [x, h] of loop) { const p = w.pos(s, x, h); geo.vert(p.x, p.y, p.z); } for (const t of tris) geo.tri(...t);
      const e = 0.01; const sd = w.mid(Math.min(w.b, s + e), 0.5).sub(w.mid(Math.max(w.a, s - e), 0.5)).multiplyScalar(dir); geo.creased(20); if (geo.n.length && geo.n[0] * sd.x + geo.n[1] * sd.y + geo.n[2] * sd.z < 0) geo.invert(); out.inner.add(geo);
    }
  };
  // Winding follows the stored normals.
  const fixWinding = (g) => { const a = V(); const b = V(); const c = V(); let f = 0; for (let t = 0; t < g.i.length; t += 3) { const [i, j, k] = g.i.slice(t, t + 3); a.fromArray(g.p, i * 3); b.fromArray(g.p, j * 3).sub(a); c.fromArray(g.p, k * 3).sub(a); b.cross(c); if (b.x * (g.n[i * 3] + g.n[j * 3]) + b.y * (g.n[i * 3 + 1] + g.n[j * 3 + 1]) + b.z * (g.n[i * 3 + 2] + g.n[j * 3 + 2]) < 0) { f++; g.i[t + 1] = k; g.i[t + 2] = j; } } return f > g.i.length / 6; };
  const skinPts = (side, x0, x1, extra = []) => { // from x0 to x1 (functions of s)
    const s0 = (w.a + w.b) / 2; const lo = Math.min(x0(s0), x1(s0)); const hi = Math.max(x0(s0), x1(s0)); const inside = [...base, ...extra].filter((x) => x > lo + 0.004 && x < hi - 0.004).sort((a, b) => a - b); const span = hi - lo;
    const list = [0, ...inside.map((x) => (x - lo) / span), 1]; if (x0(s0) > x1(s0)) list.reverse().forEach((_, k, l) => { l[k] = 1 - l[k]; });
    return list.map((k) => (s) => { const x = lerp(x0(s), x1(s), k); return [x, w.height(s, clamp(x), side)]; });
  };
  const K = (v) => () => v; const hU = (s, x) => w.height(s, clamp(x), 1); const hL = (s, x) => w.height(s, clamp(x), -1); const lipOf = (s) => (o.lip ?? 0.006) / w.f.c(s);

  for (let k = 0; k < S.length - 1; k++) {
    const a = S[k]; const b = S[k + 1]; const m = (a + b) / 2; const rows = spans(a, b);
    const T = te.find((q) => m > q.a - gap && m < q.b + gap); const L = le.find((q) => m > q.a - gap && m < q.b + gap); const P = sp.filter((q) => m > q.a && m < q.b).sort((p, q) => q.x0 - p.x0);
    const segs = []; let xu; let xl;
    if (T) {
      const h = (s) => val(T.xf, s, T.a, T.b);
      if (T.slot) { // Fowler flap: the upper skin runs on over the flap as a shroud
        const hu = (s) => h(s) + (1 - h(s)) * (T.shroud ?? 0.28); xu = hu; xl = h;
        segs.push({ pts: [(s) => [h(s), hL(s, h(s))], (s) => [h(s) - 0.004, lerp(hL(s, h(s)), hU(s, h(s)), 0.3)], (s) => [h(s) + 0.012, lerp(hL(s, h(s)), hU(s, h(s)), 0.72)], (s) => [lerp(h(s), hu(s), 0.5), hU(s, lerp(h(s), hu(s), 0.5)) - lipOf(s) * 1.6], (s) => [hu(s), hU(s, hu(s)) - lipOf(s)], (s) => [hu(s), hU(s, hu(s))]], pre: true });
      } else { // plain hinge: concave cove around the rounded nose
        const g = (s) => gap / w.f.c(s); xu = (s) => h(s) - g(s); xl = xu;
        const R = (s) => (hU(s, h(s)) - hL(s, h(s))) / 2; const cy = (s) => (hU(s, h(s)) + hL(s, h(s))) / 2;
        segs.push({ pts: [0, 1, 2, 3, 4, 5, 6, 7, 8].map((j) => (s) => { if (j === 0) return [xl(s), hL(s, xl(s))]; if (j === 8) return [xu(s), hU(s, xu(s))]; const q = -Math.PI / 2 + (j / 8) * Math.PI; return [h(s) - g(s) - (R(s) + g(s)) * Math.cos(q), cy(s) + R(s) * 0.97 * Math.sin(q)]; }), pre: true });
      }
    } else { xu = K(1); xl = K(1); segs.push({ pts: [(s) => [1, hL(s, 1)], (s) => [1, hU(s, 1)]], te: true }); }
    let lu = null; let ll = null; let nose = null;
    if (L) {
      const q = (s) => val(L.xf, s, L.a, L.b);
      if (L.kind === 'slat') { lu = (s) => q(s) + 0.004; ll = (s) => q(s) * 0.42; nose = [0, 0.16, 0.36, 0.56, 0.76, 0.9, 1].map((t) => (s) => { const Q = q(s); const u = [Q + 0.004, hU(s, Q) - (t > 0 ? lipOf(s) : 0)]; const l = [Q * 0.42, hL(s, Q * 0.42)]; const f = [Q * 0.4, lerp(hL(s, Q * 0.4), hU(s, Q * 0.4), 0.42)]; if (t === 0) return [Q + 0.004, hU(s, Q + 0.004)]; if (t === 1) return l; const A = (1 - t) ** 2; const B = 2 * t * (1 - t); return [A * u[0] + B * (f[0] - 0.02) + t * t * l[0], A * u[1] + B * f[1] * 1.0 + t * t * l[1]]; }); }
      else { const g = (s) => gap / w.f.c(s); lu = (s) => q(s) + g(s); ll = lu; const R = (s) => (hU(s, q(s)) - hL(s, q(s))) / 2; const cy = (s) => (hU(s, q(s)) + hL(s, q(s))) / 2; nose = [0, 1, 2, 3, 4, 5, 6].map((j) => (s) => { if (j === 0) return [lu(s), hU(s, lu(s))]; if (j === 6) return [ll(s), hL(s, ll(s))]; const t = Math.PI / 2 - (j / 6) * Math.PI; return [q(s) + g(s) + (R(s) + g(s)) * Math.cos(t), cy(s) + R(s) * 0.97 * Math.sin(t)]; }); }
    }
    // Upper skin from the back to the front, stepping down into spoiler wells.
    let from = xu; for (const p of P) {
      segs.push({ skin: 1, pts: skinPts(1, from, K(p.x1)) }); const dep = (s) => (p.depth ?? 0.035) / w.f.c(s);
      segs.push({ pts: [(s) => [p.x1, hU(s, p.x1)], (s) => [p.x1, hU(s, p.x1) - dep(s)], (s) => [p.x0, hU(s, p.x0) - dep(s)], (s) => [p.x0, hU(s, p.x0)]] }); from = K(p.x0);
    }
    segs.push({ skin: 1, pts: skinPts(1, from, lu ?? K(0)) });
    if (nose) segs.push({ pts: nose });
    segs.push({ skin: -1, pts: skinPts(-1, ll ?? K(0), xl) });
    const change = (n) => { const m2 = n < 0 ? (S[k - 1] + a) / 2 : (b + S[k + 2]) / 2; if (Number.isNaN(m2)) return n > 0 || o.capRoot; const same = (list, f) => list.find((q) => f(q, m)) === list.find((q) => f(q, m2)); return !(same(te, (q, v) => v > q.a - gap && v < q.b + gap) && same(le, (q, v) => v > q.a - gap && v < q.b + gap) && sp.every((q) => (m > q.a && m < q.b) === (m2 > q.a && m2 < q.b))); };
    strip(segs, rows, G, change(-1), change(1) && k < S.length - 2);
  }
  // The uncut solid, for blending and collisions.
  { const rows = S.flatMap((q, k) => (k < S.length - 1 ? spans(q, S[k + 1]).slice(0, -1) : [q])); const out = { skin: G.solid, inner: G.solid }; strip([{ pts: [(s) => [1, hL(s, 1)], (s) => [1, hU(s, 1)]] }, { skin: 1, pts: skinPts(1, K(1), K(0)) }, { skin: -1, pts: skinPts(-1, K(0), K(1)) }], rows, out, true, true); }

  // ---- movables ----
  const piece = (q, segs) => { const out = { skin: new Geo(), inner: new Geo() }; const stops = [q.a, ...S.filter((x) => x > q.a + 1e-3 && x < q.b - 1e-3), q.b]; const rows = stops.flatMap((x, k) => (k < stops.length - 1 ? spans(x, stops[k + 1]).slice(0, -1) : [x])); strip(segs, rows, out, true, true); return out; };
  for (const q of te) {
    const h = (s) => val(q.xf, s, q.a, q.b); let segs; const tab = { pts: [(s) => [1, hL(s, 1)], (s) => [1, hU(s, 1)]] };
    if (q.slot) {
      const hu = (s) => h(s) + (1 - h(s)) * (q.shroud ?? 0.28);
      const nosePts = [0, 0.12, 0.28, 0.45, 0.62, 0.8, 1].map((t) => (s) => { const x0 = hu(s); const x1 = h(s) + 0.006; const u = [x0, hU(s, x0) - lipOf(s) * 1.3]; const l = [x1 + 0.02, hL(s, x1 + 0.02)]; const f = [x1 - 0.012, lerp(hL(s, x1), hU(s, x1), 0.62)]; const A = (1 - t) ** 2; const B = 2 * t * (1 - t); return [A * u[0] + B * f[0] + t * t * l[0], A * u[1] + B * f[1] + t * t * l[1]]; });
      segs = [tab, { skin: 1, pts: skinPts(1, K(1), hu) }, { pts: [(s) => [hu(s), hU(s, hu(s))], ...nosePts] , noseSkin: true }, { skin: -1, pts: skinPts(-1, (s) => h(s) + 0.026, K(1)) }];
    } else {
      const R = (s) => (hU(s, h(s)) - hL(s, h(s))) / 2; const cy = (s) => (hU(s, h(s)) + hL(s, h(s))) / 2;
      segs = [tab, { skin: 1, pts: skinPts(1, K(1), h) }, { pts: [0, 1, 2, 3, 4, 5, 6, 7, 8].map((j) => (s) => { const t = Math.PI / 2 - (j / 8) * Math.PI; return [h(s) - R(s) * Math.cos(t), cy(s) + R(s) * Math.sin(t)]; }) }, { skin: -1, pts: skinPts(-1, h, K(1)) }];
    }
    const g = piece(q, segs); movers.push({ ...q, ...g, p0: w.mid(q.a, h(q.a)), p1: w.mid(q.b, h(q.b)), chord: w.f.c((q.a + q.b) / 2) });
  }
  for (const q of le) {
    const h = (s) => val(q.xf, s, q.a, q.b); let segs;
    if (q.kind === 'slat') segs = [{ skin: 1, pts: skinPts(1, h, K(0)) }, { skin: -1, pts: skinPts(-1, K(0), (s) => h(s) * 0.4) }, { pts: [0, 0.2, 0.4, 0.6, 0.8, 1].map((t) => (s) => { const Q = h(s); const l = [Q * 0.4, hL(s, Q * 0.4)]; const u = [Q, hU(s, Q) - lipOf(s) * 0.7]; const f = [Q * 0.3, lerp(hL(s, Q * 0.3), hU(s, Q * 0.3), 0.55)]; const A = (1 - t) ** 2; const B = 2 * t * (1 - t); return [A * l[0] + B * f[0] + t * t * u[0], A * l[1] + B * f[1] + t * t * u[1]]; }).concat([(s) => [h(s), hU(s, h(s))]]) }];
    else { const R = (s) => (hU(s, h(s)) - hL(s, h(s))) / 2; const cy = (s) => (hU(s, h(s)) + hL(s, h(s))) / 2; segs = [{ skin: 1, pts: skinPts(1, h, K(0)) }, { skin: -1, pts: skinPts(-1, K(0), h) }, { pts: [0, 1, 2, 3, 4, 5, 6].map((j) => (s) => { const t = -Math.PI / 2 + (j / 6) * Math.PI; return [h(s) + R(s) * Math.cos(t), cy(s) + R(s) * Math.sin(t)]; }) }]; }
    const g = piece(q, segs); movers.push({ ...q, ...g, p0: w.mid(q.a, h(q.a)), p1: w.mid(q.b, h(q.b)), chord: w.f.c((q.a + q.b) / 2) });
  }
  for (const q of sp) {
    const th = (s) => 0.012 / w.f.c(s); const e = 0.004 / w.f.c((q.a + q.b) / 2);
    const segs = [{ skin: 1, pts: skinPts(1, K(q.x1 - e), K(q.x0 + e)) }, { pts: [(s) => [q.x0 + e, hU(s, q.x0)], (s) => [q.x0 + e, hU(s, q.x0) - th(s)], (s) => [q.x1 - e, hU(s, q.x1) - th(s) * 0.4], (s) => [q.x1 - e, hU(s, q.x1)]] }];
    const g = piece({ ...q, a: q.a + 0.005, b: q.b - 0.005 }, segs); const at = (s) => w.skin(s, q.x0, 1); movers.push({ ...q, ...g, p0: at(q.a), p1: at(q.b), chord: w.f.c((q.a + q.b) / 2) });
  }
  return { ...G, movers, wing: w };
}
void merge;
