import * as THREE from 'three';
import { rnd2 } from './fields.js';

// Tree models: a bark-textured trunk with branches and a crown of leaf cards. All species share one
// texture atlas (broadleaf cluster, conifer spray, palm frond, bark). Vertex colours carry the hue and
// darken the inside of the crown; normals point away from the crown centre so it shades as one volume.

export const SPECIES = ['oak', 'poplar', 'spruce', 'pine', 'birch', 'palm', 'acacia', 'shrub'];

const CELL = { leaf: [0, 0], needle: [1, 0], frond: [0, 1], bark: [1, 1] };
const rgb = (hex) => new THREE.Color(hex);

let atlasTex = null;
export function leafAtlas() {
  if (atlasTex) return atlasTex;
  const S = 1024; const H = S / 2;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  let seed = 11;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const cell = (id, fn) => { g.save(); g.translate(CELL[id][0] * H, CELL[id][1] * H); g.beginPath(); g.rect(0, 0, H, H); g.clip(); fn(); g.restore(); };
  const shade = (v, a = 1) => `rgba(${Math.round(v * 250)},${Math.round(v * 255)},${Math.round(v * 236)},${a})`;
  // Broadleaf cluster: twigs, then leaves from dark (behind) to light (front).
  cell('leaf', () => {
    g.strokeStyle = 'rgb(110,96,78)'; g.lineWidth = 4;
    for (let i = 0; i < 9; i++) { const a = rnd() * 6.28; g.beginPath(); g.moveTo(H / 2, H / 2); g.quadraticCurveTo(H / 2 + Math.cos(a + 0.4) * 90, H / 2 + Math.sin(a + 0.4) * 90, H / 2 + Math.cos(a) * 190, H / 2 + Math.sin(a) * 190); g.stroke(); }
    for (let i = 0; i < 620; i++) {
      const t = i / 620;
      const a = rnd() * 6.283; const r = Math.sqrt(rnd()) * 218 * (0.78 + 0.22 * Math.sin(a * 5 + 1));
      g.save(); g.translate(H / 2 + Math.cos(a) * r, H / 2 + Math.sin(a) * r); g.rotate(rnd() * 6.283);
      const L = 15 + rnd() * 12; const W = L * (0.42 + rnd() * 0.18);
      const v = 0.5 + 0.42 * t + rnd() * 0.08;
      g.fillStyle = shade(v); g.beginPath(); g.moveTo(-L, 0); g.quadraticCurveTo(0, -W, L, 0); g.quadraticCurveTo(0, W, -L, 0); g.fill();
      g.strokeStyle = shade(v * 0.8); g.lineWidth = 1.2; g.beginPath(); g.moveTo(-L, 0); g.lineTo(L, 0); g.stroke();
      g.restore();
    }
  });
  // Conifer spray: a stem from left to right with side twigs full of needles.
  cell('needle', () => {
    const twig = (x, y, a, len, w) => {
      g.strokeStyle = 'rgb(105,88,70)'; g.lineWidth = w; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len); g.stroke();
      for (let s = 0; s < len; s += 2.6) for (const side of [-1, 1]) {
        const px = x + Math.cos(a) * s; const py = y + Math.sin(a) * s; const n = (15 + rnd() * 9) * (1 - 0.45 * s / len);
        g.strokeStyle = shade(0.55 + rnd() * 0.42); g.lineWidth = 2.3; g.beginPath(); g.moveTo(px, py); g.lineTo(px + Math.cos(a + side * 0.85) * n, py + Math.sin(a + side * 0.85) * n); g.stroke();
      }
    };
    for (let x = 30; x < 470; x += 21) for (const s of [-1, 1]) twig(x, H / 2, s * (0.75 + rnd() * 0.25), Math.min(225, 60 + (490 - x) * 0.46) * (0.85 + rnd() * 0.2), 3);
    twig(6, H / 2, 0, 490, 7);
  });
  // Palm frond: a midrib from left to right with long drooping leaflets.
  cell('frond', () => {
    for (let x = 14; x < 500; x += 5.2) for (const s of [-1, 1]) {
      const t = x / 500; const L = 215 * Math.sin(Math.min(1, t * 2.6 + 0.12) * 1.57) * (1 - t * 0.55) * (0.9 + rnd() * 0.12);
      const a = s * (1.15 - 0.55 * t); const ex = x + Math.cos(a) * L; const ey = H / 2 + Math.sin(a) * L;
      g.strokeStyle = shade(0.55 + rnd() * 0.42); g.lineWidth = 6.2 - 2.4 * t; g.beginPath(); g.moveTo(x, H / 2); g.quadraticCurveTo((x + ex) / 2 + 14, (H / 2 + ey) / 2 - 3, ex, ey); g.stroke();
    }
    g.strokeStyle = 'rgb(205,200,140)'; g.lineWidth = 8; g.beginPath(); g.moveTo(0, H / 2); g.lineTo(500, H / 2); g.stroke();
  });
  cell('bark', () => {
    g.fillStyle = 'rgb(190,186,180)'; g.fillRect(0, 0, H, H);
    for (let i = 0; i < 1500; i++) { const v = 90 + rnd() * 165; g.fillStyle = `rgba(${v},${v},${v * 0.96},0.4)`; g.fillRect(rnd() * H, rnd() * H, 2 + rnd() * 5, 20 + rnd() * 80); }
  });
  // Bleed the leaf colour into the transparent texels so mip levels do not get dark edges.
  const img = g.getImageData(0, 0, S, S);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] < 8) { d[i] = 176; d[i + 1] = 180; d[i + 2] = 166; }
  atlasTex = new THREE.DataTexture(new Uint8Array(d.buffer), S, S, THREE.RGBAFormat);
  atlasTex.colorSpace = THREE.NoColorSpace;
  atlasTex.minFilter = THREE.LinearMipmapLinearFilter;
  atlasTex.magFilter = THREE.LinearFilter;
  atlasTex.generateMipmaps = true;
  atlasTex.anisotropy = 4;
  atlasTex.needsUpdate = true;
  return atlasTex;
}

const uvIn = (cell, u, v) => { const [a, b] = CELL[cell]; return [(a + 0.01 + 0.98 * u) / 2, (b + 0.01 + 0.98 * v) / 2]; };

/** Collects quads and tubes into one geometry with position, normal, uv and colour. */
class Build {
  constructor(seed) { this.p = []; this.n = []; this.t = []; this.c = []; this.i = []; this.seed = seed; this.k = 0; }
  r() { return rnd2(this.k++, this.seed, 91); }
  vert(p, n, uv, c) { this.p.push(p.x, p.y, p.z); this.n.push(n.x, n.y, n.z); this.t.push(uv[0], uv[1]); this.c.push(c.r, c.g, c.b); return this.p.length / 3 - 1; }

  tube(pts, radii, sides, color) {
    let prev = -1;
    const dir = new THREE.Vector3(); const a = new THREE.Vector3(); const b = new THREE.Vector3(); const q = new THREE.Vector3(); const nn = new THREE.Vector3();
    pts.forEach((p, i) => {
      dir.copy(pts[Math.min(pts.length - 1, i + 1)]).sub(pts[Math.max(0, i - 1)]).normalize();
      a.set(1, 0, 0.01).cross(dir).normalize(); b.crossVectors(dir, a);
      const start = this.p.length / 3;
      for (let s = 0; s <= sides; s++) {
        const th = (s / sides) * Math.PI * 2;
        nn.copy(a).multiplyScalar(Math.cos(th)).addScaledVector(b, Math.sin(th));
        q.copy(p).addScaledVector(nn, radii[i]);
        this.vert(q, nn, uvIn('bark', s / sides, i / (pts.length - 1)), color);
      }
      if (prev >= 0) for (let s = 0; s < sides; s++) this.i.push(prev + s, start + s, prev + s + 1, prev + s + 1, start + s, start + s + 1);
      prev = start;
    });
  }

  /** A square leaf card at `c` facing `face`, `size` across. `centre` is the crown centre for the normals. */
  card(cell, c, face, size, roll, centre, colour) {
    const f = face.clone().normalize();
    const u = new THREE.Vector3(0, 1, 0.001).cross(f).normalize().applyAxisAngle(f, roll);
    const v = new THREE.Vector3().crossVectors(f, u);
    const ids = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => {
      const p = c.clone().addScaledVector(u, a * size / 2).addScaledVector(v, b * size / 2);
      const n = p.clone().sub(centre).normalize(); n.y += 0.25; n.normalize();
      return this.vert(p, n, uvIn(cell, (a + 1) / 2, (b + 1) / 2), colour(p));
    });
    this.i.push(ids[0], ids[1], ids[2], ids[0], ids[2], ids[3]);
  }

  /** A bent strip along `dir` (conifer branch, palm frond). */
  strip(cell, from, dir, len, width, lift, droop, segs, centre, colour) {
    const side = new THREE.Vector3(-dir.z, 0, dir.x).normalize();
    let prev = null;
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const p = from.clone().addScaledVector(dir, len * t);
      p.y += lift * len * t - droop * len * t * t;
      const n = p.clone().sub(centre).normalize(); n.y += 0.7; n.normalize();
      const a = this.vert(p.clone().addScaledVector(side, -width / 2), n, uvIn(cell, t, 0), colour(p));
      const b = this.vert(p.clone().addScaledVector(side, width / 2), n, uvIn(cell, t, 1), colour(p));
      if (prev) this.i.push(prev[0], a, prev[1], prev[1], a, b);
      prev = [a, b];
    }
  }

  done() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.t, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setIndex(this.i);
    g.computeBoundingBox();
    return g;
  }
}

const V = (x, y, z) => new THREE.Vector3(x, y, z);

/** A broadleaf tree: blobs [x, y, z, radius] filled with leaf cards. */
function broadleaf({ seed, trunk, bark, lo, hi, blobs, cards, size, flat = 1 }) {
  const b = new Build(seed);
  const barkC = rgb(bark); const L = rgb(lo); const HI = rgb(hi);
  const [h, r0, r1, lean = 0] = trunk;
  if (h) b.tube([V(0, -0.4, 0), V(lean * 0.3, h * 0.5, 0), V(lean, h, 0)], [r0, (r0 + r1) / 2, r1], 6, barkC);
  let y0 = Infinity; let y1 = -Infinity;
  const centre = V(0, 0, 0); let w = 0;
  for (const [x, y, z, r] of blobs) { y0 = Math.min(y0, y - r * flat); y1 = Math.max(y1, y + r * flat); centre.addScaledVector(V(x, y, z), r); w += r; }
  centre.multiplyScalar(1 / w);
  const total = blobs.reduce((s, q) => s + q[3] ** 2, 0);
  for (const [x, y, z, r] of blobs) {
    if (h) b.tube([V(lean * 0.8, h * 0.72, 0), V(x * 0.8, y * 0.92, z * 0.8)], [r1 * 0.8, r1 * 0.3], 4, barkC);
    const n = Math.max(3, Math.round((cards * r * r) / total));
    for (let i = 0; i < n; i++) {
      // Golden-spiral points on the blob, pulled in a little at random.
      const t = (i + 0.5) / n; const ph = i * 2.39996; const cy = 1 - 2 * t; const sr = Math.sqrt(1 - cy * cy);
      const dir = V(Math.cos(ph) * sr, cy, Math.sin(ph) * sr);
      const k = 0.62 + 0.3 * b.r();
      const p = V(x + dir.x * r * k, y + dir.y * r * k * flat, z + dir.z * r * k);
      const face = dir.clone().add(V((b.r() - 0.5) * 0.9, 0.35 + (b.r() - 0.5) * 0.7, (b.r() - 0.5) * 0.9));
      b.card('leaf', p, face, size * (0.8 + 0.45 * b.r()), b.r() * 6.28, centre, (q) => {
        const up = Math.min(1, Math.max(0, (q.y - y0) / (y1 - y0)));
        const out = Math.min(1, q.distanceTo(V(x, y, z)) / r);
        return L.clone().lerp(HI, 0.1 + 0.9 * up * (0.45 + 0.55 * out));
      });
    }
  }
  return b.done();
}

function conifer({ seed, height, base, radius, tiers, per, bark, lo, hi, droop = 0.34, lift = 0.05 }) {
  const b = new Build(seed);
  const L = rgb(lo); const HI = rgb(hi);
  b.tube([V(0, -0.4, 0), V(0, height * 0.5, 0), V(0, height * 0.97, 0)], [height * 0.022, height * 0.013, 0.04], 5, rgb(bark));
  const centre = V(0, height * 0.38, 0);
  for (let t = 0; t < tiers; t++) {
    const f = t / (tiers - 1);
    const y = base + (height * 0.96 - base) * f;
    const len = radius * (1 - f) ** 0.85 + 0.35;
    const n = Math.max(3, Math.round(per * (1 - 0.5 * f)));
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 6.283 + t * 1.3 + b.r() * 0.5;
      const l = len * (0.85 + 0.3 * b.r());
      b.strip('needle', V(0, y, 0), V(Math.cos(a), 0, Math.sin(a)), l, l * 0.95, lift + 0.25 * f, droop, 2, centre, (q) => L.clone().lerp(HI, 0.12 + 0.88 * Math.min(1, Math.hypot(q.x, q.z) / len) * (0.55 + 0.45 * f)));
    }
  }
  const top = (a) => b.card('needle', V(0, height * 0.97, 0), V(Math.cos(a), 0, Math.sin(a)), 1.5, 1.57, centre, () => HI);
  top(0); top(1.57);
  return b.done();
}

function palmTree(seed, height, fronds) {
  const b = new Build(seed);
  const L = rgb('#2f5a1e'); const HI = rgb('#8dbb48');
  const top = V(height * 0.12, height, height * 0.03);
  b.tube([V(0, -0.4, 0), V(height * 0.02, height * 0.35, 0), V(height * 0.06, height * 0.7, height * 0.01), top], [0.34, 0.24, 0.2, 0.22], 6, rgb('#9a8262'));
  for (let i = 0; i < fronds; i++) {
    const a = (i / fronds) * 6.283 * 1.02 + b.r() * 0.3;
    const ring = i % 3;
    b.strip('frond', top, V(Math.cos(a), 0, Math.sin(a)), 4.4 + 0.9 * b.r(), 2.7, [0.9, 0.45, 0.05][ring], [0.95, 0.85, 0.75][ring], 4, top.clone().setY(height - 1.5), (q) => L.clone().lerp(HI, Math.min(1, 0.25 + 0.2 * Math.max(0, q.y - height + 2.5))));
  }
  return b.done();
}

const BUILDERS = {
  oak: () => broadleaf({ seed: 3, trunk: [5.2, 0.5, 0.3], bark: '#6b5a48', lo: '#1f3a12', hi: '#7ba33f', cards: 84, size: 3.1, blobs: [[0, 8.2, 0, 3.3], [2.4, 6.6, 0.8, 2.5], [-2.1, 6.9, -1.3, 2.5], [0.4, 6.2, -2.4, 2.1], [-0.8, 6.0, 2.4, 2.2]] }),
  poplar: () => broadleaf({ seed: 5, trunk: [4, 0.32, 0.2], bark: '#7d705c', lo: '#274a18', hi: '#8cb34a', cards: 66, size: 2.3, blobs: [[0, 5, 0, 1.7], [0.2, 8, 0, 1.9], [-0.1, 11, 0.1, 1.7], [0, 14, 0, 1.3], [0, 16.4, 0, 0.8]] }),
  spruce: () => conifer({ seed: 7, height: 17, base: 1.6, radius: 3.7, tiers: 11, per: 8, bark: '#5a4838', lo: '#0c2415', hi: '#4a8246' }),
  pine: () => conifer({ seed: 9, height: 16, base: 6.5, radius: 3.6, tiers: 7, per: 7, bark: '#8a5f3e', lo: '#1c3a1a', hi: '#6b9a48', droop: 0.12, lift: 0.22 }),
  birch: () => broadleaf({ seed: 11, trunk: [6, 0.22, 0.13], bark: '#f0ece2', lo: '#476222', hi: '#b3c456', cards: 60, size: 2.2, blobs: [[0, 8.6, 0, 2.2], [1.2, 6.6, 0.5, 1.8], [-1.1, 6.8, -0.6, 1.8], [0, 10.4, 0, 1.4]] }),
  palm: () => palmTree(13, 10.5, 17),
  acacia: () => broadleaf({ seed: 15, trunk: [4.6, 0.34, 0.2, 0.5], bark: '#6e5845', lo: '#3f4f1c', hi: '#9fab4a', cards: 58, size: 2.4, flat: 0.34, blobs: [[0.4, 6, 0, 3], [3, 5.6, 0.8, 2.3], [-2.3, 5.7, -1, 2.4], [0.2, 5.5, 2.4, 2]] }),
  shrub: () => broadleaf({ seed: 17, trunk: [0, 0, 0], bark: '#6e5845', lo: '#36441c', hi: '#8c9a44', cards: 20, size: 1.4, flat: 0.75, blobs: [[0, 0.9, 0, 1.1], [0.8, 0.6, 0.4, 0.8], [-0.7, 0.6, -0.4, 0.8]] }),
};

const cache = {};
/** Geometry of a species, with `userData.box = [radius, centre height]` of its bounding sphere. */
export function treeModel(kind) {
  if (!cache[kind]) {
    const g = BUILDERS[kind]();
    const bb = g.boundingBox;
    const cy = (Math.max(0, bb.min.y) + bb.max.y) / 2;
    const p = g.attributes.position;
    let r = 0;
    for (let i = 0; i < p.count; i++) r = Math.max(r, Math.hypot(p.getX(i), p.getY(i) - cy, p.getZ(i)));
    g.userData.box = [r * 0.98, cy];
    g.computeBoundingSphere();
    cache[kind] = g;
  }
  return cache[kind];
}
