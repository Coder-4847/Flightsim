import * as THREE from 'three';

// A painted sheet: the true-scale side, top and bottom views of every part of an aircraft, drawn in metres. Two
// canvases are painted together: colour, and finish (R relief, G roughness, B metalness).
// Views: 's' both sides, 'r' right side only, 'l' left side only, 't' top, 'b' bottom, 'tb' both.

const rnd = (seed) => { let a = seed | 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
let grain = null;
function grains() { // tileable cloudy noise, shared by every sheet
  if (grain) return grain; const n = 256; const R = rnd(7); const oct = [4, 8, 16, 32, 64].map((c) => ({ c, v: Float32Array.from({ length: c * c }, R) })); const c = document.createElement('canvas'); c.width = c.height = n; const g = c.getContext('2d'); const im = g.createImageData(n, n); const sm = (t) => t * t * (3 - 2 * t);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { let s = 0; let w = 0; for (const { c: k, v } of oct) { const fx = (x / n) * k; const fy = (y / n) * k; const ix = Math.floor(fx); const iy = Math.floor(fy); const tx = sm(fx - ix); const ty = sm(fy - iy); const at = (a, b) => v[((b + k) % k) * k + ((a + k) % k)]; const a = 1 / Math.sqrt(k); s += a * ((at(ix, iy) * (1 - tx) + at(ix + 1, iy) * tx) * (1 - ty) + (at(ix, iy + 1) * (1 - tx) + at(ix + 1, iy + 1) * tx) * ty); w += a; } const q = Math.max(0, Math.min(1, (s / w - 0.5) * 2.4 + 0.5)); const o = (y * n + x) * 4; im.data[o] = im.data[o + 1] = im.data[o + 2] = 0; im.data[o + 3] = q * 255; }
  g.putImageData(im, 0, 0); grain = c; return c;
}
const hex2 = (c) => { const n = parseInt(c.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
export const mix = (a, b, t) => { const x = hex2(a); const y = hex2(b); return `#${x.map((v, k) => Math.round(v + (y[k] - v) * t).toString(16).padStart(2, '0')).join('')}`; };
export const shade = (c, t) => mix(c, t < 0 ? '#000000' : '#ffffff', Math.abs(t));
export const toHex = (c) => (typeof c === 'number' ? `#${c.toString(16).padStart(6, '0')}` : c);

export class Sheet {
  constructor(head, size) {
    this.head = head; this.size = size; this.charts = head.charts; this.rand = rnd(head.id.length * 977 + head.id.charCodeAt(0));
    const mk = () => { const c = document.createElement('canvas'); c.width = c.height = size; return c.getContext('2d', { alpha: false, willReadFrequently: false }); };
    this.C = mk(); this.F = mk(); this.C.fillStyle = '#ffffff'; this.C.fillRect(0, 0, size, size); this.F.fillStyle = 'rgb(128,255,255)'; this.F.fillRect(0, 0, size, size); this.rough = 0.45; this.metal = 0;
  }
  fin(r = this.rough, m = this.metal, b = 0.5) { return `rgb(${Math.round(b * 255)},${Math.round(r * 255)},${Math.round(m * 255)})`; }
  has(set) { return Object.keys(this.charts).some((k) => k.startsWith(`${set}.`)); }
  sets() { return [...new Set(Object.keys(this.charts).map((k) => k.split('.')[0]))]; }
  /** Run fn(ctx, isFinish, scale, view) in metres for each matching chart; x forward to the right, y up. */
  on(set, view, fn) {
    const S = this.size; for (const one of Array.isArray(set) ? set : [set]) for (const [id, c] of Object.entries(this.charts)) {
      const [nm, v] = id.split('.'); if (nm !== one && one !== '*') continue; const ok = view === '*' || (view === 's' && (v === 's' || v === 'l')) || (view === 'r' && v === 's') || (view === 'l' && v === 'l') || (view === 'tb' && (v === 't' || v === 'b')) || view === v; if (!ok) continue; const k = c.k * S;
      for (const [g, f] of [[this.C, false], [this.F, true]]) { g.save(); const e = 0.0008 * S; g.beginPath(); g.rect(c.u * S - e, c.v * S - e, (c.x1 - c.x0) * k + 2 * e, (c.y1 - c.y0) * k + 2 * e); g.clip(); g.translate(c.u * S - c.x0 * k, c.v * S + c.y1 * k); g.scale(k, -k); fn(g, f, k, v, c); g.restore(); }
    } return this;
  }
  /** Fill whole charts. */
  base(set, view, color, o = {}) { const r = o.r ?? this.rough; const m = o.m ?? this.metal; return this.on(set, view, (g, f, k, v, c) => { g.fillStyle = f ? this.fin(r, m) : color; g.fillRect(c.x0 - 1, c.y0 - 1, c.x1 - c.x0 + 2, c.y1 - c.y0 + 2); }); }
  path(g, pts, close = true, curve = false) { g.beginPath(); if (curve) { g.moveTo(...pts[0]); for (let i = 0; i < pts.length - 1; i++) { const a = pts[Math.max(0, i - 1)]; const b = pts[i]; const c = pts[i + 1]; const d = pts[Math.min(pts.length - 1, i + 2)]; g.bezierCurveTo(b[0] + (c[0] - a[0]) / 6, b[1] + (c[1] - a[1]) / 6, c[0] - (d[0] - b[0]) / 6, c[1] - (d[1] - b[1]) / 6, c[0], c[1]); } } else pts.forEach((q, i) => (i ? g.lineTo(...q) : g.moveTo(...q))); if (close) g.closePath(); }
  /** Painted area. o: r, m (finish), a (alpha), curve, soft (metres of blended edge) */
  poly(set, view, pts, color, o = {}) { return this.on(set, view, (g, f, k) => { g.globalAlpha = o.a ?? 1; if (f && o.keep) return; if (o.soft) g.filter = `blur(${Math.max(0.5, o.soft * k)}px)`; g.fillStyle = f ? this.fin(o.r, o.m, o.b) : color; this.path(g, pts, true, o.curve); g.fill(o.rule ?? 'nonzero'); }); }
  /** Stripe or line of real width w (metres). */
  stroke(set, view, pts, w, color, o = {}) { return this.on(set, view, (g, f, k) => { if (f && o.keep) return; g.globalAlpha = o.a ?? 1; g.lineWidth = Math.max(w, (o.min ?? 0.5) / k); g.lineJoin = o.join ?? 'round'; g.lineCap = o.cap ?? 'butt'; g.strokeStyle = f ? this.fin(o.r, o.m, o.b) : color; this.path(g, pts, !!o.close, o.curve); g.stroke(); }); }
  /** Skin joint: a dark groove with rivet rows on both sides. */
  seam(set, view, pts, o = {}) {
    const w = o.w ?? 0.006; return this.on(set, view, (g, f, k) => {
      g.lineJoin = 'round'; const lw = Math.max(w, 1.05 / k); this.path(g, pts, !!o.close, o.curve); if (f) { g.strokeStyle = `rgba(20,190,0,${(o.d ?? 0.8) * 0.9})`; g.lineWidth = lw; g.stroke(); } else { g.strokeStyle = `rgba(${o.c ?? '0,0,0'},${(o.d ?? 0.8) * 0.12})`; g.lineWidth = lw * 3.2; g.stroke(); g.strokeStyle = `rgba(${o.c ?? '0,0,0'},${(o.d ?? 0.8) * 0.62})`; g.lineWidth = lw; g.stroke(); }
      if (o.rivets === false || k < (o.minK ?? 95)) return; const pitch = o.pitch ?? 0.035; const off = o.off ?? 0.018; const r = Math.max(0.0032, 0.42 / k); g.fillStyle = f ? 'rgba(70,170,0,0.5)' : `rgba(0,0,0,${0.2 * (o.d ?? 0.8)})`; const P = o.close ? [...pts, pts[0]] : pts; g.beginPath();
      for (let i = 0; i < P.length - 1; i++) { const dx = P[i + 1][0] - P[i][0]; const dy = P[i + 1][1] - P[i][1]; const L = Math.hypot(dx, dy); if (L < pitch) continue; const nx = -dy / L; const ny = dx / L; for (let s = pitch / 2; s < L; s += pitch) for (const q of o.single ? [1] : [1, -1]) { const x = P[i][0] + (dx * s) / L + nx * off * q; const y = P[i][1] + (dy * s) / L + ny * off * q; g.rect(x - r, y - r, 2 * r, 2 * r); } } g.fill();
    });
  }
  /** Access panel with rounded corners and screws. */
  hatch(set, view, x, y, w, h, o = {}) { const r = Math.min(w, h) * (o.round ?? 0.18); const p = []; for (const [cx, cy, a0] of [[x + w / 2 - r, y + h / 2 - r, 0], [x - w / 2 + r, y + h / 2 - r, 90], [x - w / 2 + r, y - h / 2 + r, 180], [x + w / 2 - r, y - h / 2 + r, 270]]) for (let k = 0; k <= 4; k++) { const a = ((a0 + k * 22.5) * Math.PI) / 180; p.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]); } if (o.fill) this.poly(set, view, p, o.fill, o); return this.seam(set, view, p, { close: true, single: true, off: 0.016, pitch: 0.045, d: 0.6, ...o }); }
  disc(set, view, x, y, r, color, o = {}) { return this.poly(set, view, Array.from({ length: 28 }, (_, k) => [x + Math.cos(k / 28 * 6.2832) * r, y + Math.sin(k / 28 * 6.2832) * r]), color, o); }
  /** Lettering. On the left side the sheet is mirrored, so text is flipped back. o: align, font, rot, a, sx */
  text(set, view, str, x, y, h, color, o = {}) { return this.on(set, view, (g, f, k, v) => { if (f) return; g.save(); g.translate(x, y); if (o.rot) g.rotate(o.rot); const flip = v === 'l' ? -1 : 1; const q = 100; g.scale((flip * h * (o.sx ?? 1)) / q, -h / q); g.globalAlpha = o.a ?? 1; g.font = `${o.font ?? '700'} ${q * 1.38}px ${o.face ?? '"Arial Narrow", Arial, Helvetica, sans-serif'}`; g.textAlign = v === 'l' && o.align !== 'center' ? (o.align === 'right' ? 'left' : 'right') : o.align ?? 'left'; g.textBaseline = 'alphabetic'; if (o.stroke) { g.strokeStyle = o.stroke; g.lineWidth = o.sw ?? 5; g.lineJoin = 'round'; g.strokeText(str, 0, 0); } g.fillStyle = color; g.fillText(str, 0, 0); g.restore(); }); }
  /** Cloudy variation of tone (a) and gloss; scale in metres. */
  mottle(set, view, { a = 0.1, scale = 3, color = '0,0,0', gloss = 0.12, sx = 1.6 } = {}) { const n = grains(); return this.on(set, view, (g, f, k, v, c) => { if (f && !gloss) return; g.imageSmoothingQuality = 'high'; g.globalAlpha = f ? gloss : a; const w = scale * sx; const src = f ? this.#tint(n, '128,255,0') : this.#tint(n, color); const ox = -this.rand() * w; const oy = -this.rand() * scale; for (let x = c.x0 + ox; x < c.x1; x += w) for (let y = c.y0 + oy; y < c.y1; y += scale) g.drawImage(src, x, y, w * 1.002, scale * 1.002); }); }
  #tint(n, color) { this.tints ??= {}; if (this.tints[color]) return this.tints[color]; const c = document.createElement('canvas'); c.width = c.height = n.width; const g = c.getContext('2d'); g.drawImage(n, 0, 0); g.globalCompositeOperation = 'source-in'; g.fillStyle = `rgb(${color})`; g.fillRect(0, 0, n.width, n.width); return (this.tints[color] = c); }
  /** Dirt running aft (-x) from a point or line; dy lets it trail down. */
  streaks(set, view, { x, y0, y1 = y0, len = 0.8, n = 20, a = 0.12, w = 0.03, color = '30,26,20', dir = [-1, 0] }) { return this.on(set, view, (g, f, k) => { if (f) return; for (let i = 0; i < n; i++) { const y = y0 + (y1 - y0) * this.rand(); const L = len * (0.35 + 0.65 * this.rand()); const ww = Math.max(w * (0.3 + this.rand()), 0.8 / k); const xx = Array.isArray(x) ? x[0] + (x[1] - x[0]) * this.rand() : x; const gr = g.createLinearGradient(xx, y, xx + dir[0] * L, y + dir[1] * L); const al = a * (0.4 + 0.6 * this.rand()); gr.addColorStop(0, `rgba(${color},${al})`); gr.addColorStop(1, `rgba(${color},0)`); g.strokeStyle = gr; g.lineWidth = ww; g.beginPath(); g.moveTo(xx, y); g.lineTo(xx + dir[0] * L, y + dir[1] * L); g.stroke(); } }); }
  /** Soft stain: radial, in metres. */
  stain(set, view, x, y, rx, ry, a, color = '15,13,11', o = {}) { return this.on(set, view, (g, f) => { if (f && !o.r) return; g.save(); g.translate(x, y); g.scale(rx, ry); const r = g.createRadialGradient(0, 0, 0, 0, 0, 1); if (f) { r.addColorStop(0, `rgba(128,${Math.round(o.r * 255)},0,${a})`); r.addColorStop(1, `rgba(128,${Math.round(o.r * 255)},0,0)`); } else { r.addColorStop(0, `rgba(${color},${a})`); r.addColorStop(0.5, `rgba(${color},${a * 0.45})`); r.addColorStop(1, `rgba(${color},0)`); } g.fillStyle = r; g.fillRect(-1, -1, 2, 2); g.restore(); }); }

  // ---- whole-aircraft helpers ------------------------------------------------------------------------------------
  /** Frames (x positions) and lengthwise joints (polylines) on a body. */
  body(set, { frames = [], lines = [], tops = [], bellies = [], d = 0.7, ...o } = {}) { for (const x of frames) { this.seam(set, '*', [[x, -20], [x, 20]], { d, ...o }); } for (const l of lines) this.seam(set, 's', l, { d, curve: true, ...o }); for (const l of tops) this.seam(set, 't', l, { d, ...o }); for (const l of bellies) this.seam(set, 'b', l, { d, ...o }); return this; }
  /** Planform joints of a wing or fin from its stations: ribs at span positions, spars at chord fractions. */
  wing(set, { ribs = [], spars = [0.15, 0.62], from, to, view, le, d = 0.6, ...o } = {}) {
    const W = this.head.meta.wings?.[set]; if (!W) return this; const v = view ?? (W.v ? 's' : 'tb'); const at = (s, x) => { let k = 0; while (k < W.st.length - 2 && s > W.st[k + 1][0]) k++; const [a, b] = [W.st[k], W.st[k + 1]]; const t = (s - a[0]) / (b[0] - a[0] || 1); const g = (q) => a[q] + (b[q] - a[q]) * t; return [g(1) - x * g(2), g(3)]; }; const s0 = from ?? W.st[0][0]; const s1 = to ?? W.st[W.st.length - 1][0]; const span = (x) => { const q = [s0, ...W.st.map((r) => r[0]).filter((s) => s > s0 && s < s1), s1]; return q.map((s) => at(s, x)); };
    if (le) this.poly(set, v, [...span(-0.05), ...span(le.w ?? 0.05).reverse()], le.color, le); for (const x of spars) this.seam(set, v, span(x), { d, ...o }); for (const s of ribs) this.seam(set, v, [at(s, 0), at(s, 1)], { d: d * 0.85, ...o }); return this;
  }
  wingAt(set, s, x) { const W = this.head.meta.wings[set]; let k = 0; while (k < W.st.length - 2 && s > W.st[k + 1][0]) k++; const [a, b] = [W.st[k], W.st[k + 1]]; const t = (s - a[0]) / (b[0] - a[0] || 1); const g = (q) => a[q] + (b[q] - a[q]) * t; return [g(1) - x * g(2), g(3)]; }
  /** Joints of everything the foundry cut: doors, flaps, hatches. */
  outlines(o = {}) { for (const l of this.head.outlines) for (const v of l.proj === 's' ? ['s'] : l.proj.split('')) this.seam(l.set, v, l.pts, { close: true, rivets: l.kind === 'door', d: 0.75, ...o }); return this; }
  done() { const tex = (g, srgb) => { const t = new THREE.CanvasTexture(g.canvas); t.flipY = false; if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; return t; }; return { color: tex(this.C, true), finish: tex(this.F, false) }; }
}
