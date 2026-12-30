import { forEachHedgePoint, fieldAt, CROP, rnd2 as hash2 } from './fields.js';
import { heightIn } from './tileGrid.js';

// Tree placement per terrain tile. Woodland comes from the same forest mask the terrain shader
// paints, hedgerows and orchards from the same field lattice, so what you see from afar is where the
// trees appear up close. The result is one packed array per tile (see TreeBatch.pack); trees.js draws it.

export const TREE_KINDS = ['oak', 'poplar', 'spruce', 'pine', 'birch', 'palm', 'acacia', 'shrub']; // same order as SPECIES
export const TREE_STRIDE = 8;
const KIND_INDEX = Object.fromEntries(TREE_KINDS.map((k, i) => [k, i]));

/** Collects the trees of one tile. */
export class TreeBatch {
  constructor(tile, cap = 45000) {
    this.tile = tile;
    this.cap = cap;
    this.list = [];
    this.count = 0;
    this.maxRank = 1;
    this.seed = tile.ix * 7349 + tile.iz * 1931 + tile.level;
  }

  add(kind, x, z, s = 1, rot = 0, tint = 1, y = null) {
    if (this.count >= this.cap) return false;
    const t = this.tile;
    if (x < t.x0 - 1 || x >= t.x0 + t.size + 1 || z < t.z0 - 1 || z >= t.z0 + t.size + 1) return false;
    this.list.push(x, z, s, rot, tint, y ?? NaN, KIND_INDEX[kind]);
    this.count++;
    return true;
  }

  /** Float32Array of x, y, z, size, rotation, tint, kind, rank; x and z relative to the tile centre. Shuffled: rank rises with the index, so drawing the first part thins the wood evenly. */
  pack() {
    const n = this.count;
    if (!n) return null;
    const order = new Uint32Array(n);
    for (let i = 0; i < n; i++) order[i] = i;
    for (let i = n - 1; i > 0; i--) { const j = Math.floor(hash2(i, this.seed, 41) * (i + 1)); const q = order[i]; order[i] = order[j]; order[j] = q; }
    const out = new Float32Array(n * TREE_STRIDE);
    const L = this.list;
    for (let k = 0; k < n; k++) {
      const o = order[k] * 7;
      const y = Number.isNaN(L[o + 5]) ? heightIn(this.tile, L[o], L[o + 1]) : L[o + 5];
      out.set([L[o] - this.tile.cx, y - 0.2, L[o + 1] - this.tile.cz, L[o + 2], L[o + 3], L[o + 4], L[o + 6], (this.maxRank * k) / n], k * TREE_STRIDE);
    }
    return out;
  }
}

const hashNoise = (x, z, cell, seed) => {
  // Smooth-ish 2D value noise from hashes (0..1), used for clumping in woodland.
  const gx = x / cell; const gz = z / cell;
  const ix = Math.floor(gx); const iz = Math.floor(gz);
  const fx = gx - ix; const fz = gz - iz;
  const a = hash2(ix, iz, seed); const b = hash2(ix + 1, iz, seed); const c = hash2(ix, iz + 1, seed); const d = hash2(ix + 1, iz + 1, seed);
  const ux = fx * fx * (3 - 2 * fx); const uz = fz * fz * (3 - 2 * fz);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
};

const mask = {};

/**
 * Add the woodland, scrub, hedgerow and orchard trees of a tile to `batch`.
 * `treeSpacing` is the distance between woodland trees in metres, `density` thins scrub and hedges.
 */
export function addVegetation(batch, tile, map, zones, clear, { density = 1, treeSpacing = 12 } = {}) {
  const biome = map.cfg.biome;
  const seed = map.cfg.seed;
  const farmland = biome === 'grass' || biome === 'coast';
  const lvl0 = tile.level === 0;
  // Farther tiles only ever show the few trees that survive distance thinning, so fewer are made.
  const spacing = lvl0 ? treeSpacing : 30;
  if (!lvl0) batch.maxRank = Math.min(1, (treeSpacing / spacing) ** 2);
  const grow = 1;
  const n = Math.floor(tile.size / spacing);
  const gstep = Math.max(1, Math.round(66 / spacing));
  const gn = Math.ceil(n / gstep) + 1;
  const gridF = new Float32Array(gn * gn);
  const gridS = new Float32Array(gn * gn); // scrub (desert) / secondary mask
  const gridA = new Float32Array(gn * gn); // wadi
  let any = false;
  for (let gj = 0; gj < gn; gj++) {
    for (let gi = 0; gi < gn; gi++) {
      const x = tile.x0 + gi * gstep * spacing;
      const z = tile.z0 + gj * gstep * spacing;
      const h = heightIn(tile, x, z);
      const e = 20;
      const slope = Math.hypot(heightIn(tile, x + e, z) - heightIn(tile, x - e, z), heightIn(tile, x, z + e) - heightIn(tile, x, z - e)) / (2 * e);
      zones.sample(x, z, h, slope, mask);
      gridF[gj * gn + gi] = mask.forest;
      gridS[gj * gn + gi] = biome === 'desert' ? mask.a3 : biome === 'snow' ? mask.urban : mask.farm;
      gridA[gj * gn + gi] = mask.a1;
      if (mask.forest > 0.02 || (biome === 'desert' && mask.a3 > 0.08) || (farmland && mask.farm > 0.3)) any = true;
    }
  }
  if (!any) return;
  const bil = (grid, i, j) => {
    const gx = i / gstep; const gz = j / gstep;
    const gi = Math.min(gn - 2, Math.floor(gx)); const gj = Math.min(gn - 2, Math.floor(gz));
    const fx = gx - gi; const fz = gz - gj;
    return grid[gj * gn + gi] * (1 - fx) * (1 - fz) + grid[gj * gn + gi + 1] * fx * (1 - fz) + grid[(gj + 1) * gn + gi] * (1 - fx) * fz + grid[(gj + 1) * gn + gi + 1] * fx * fz;
  };
  const pickWood = (x, z, h, r, f) => {
    if (biome === 'snow') return h > 1250 ? (r < 0.55 ? 'spruce' : 'pine') : h < 1000 && r > 0.7 ? 'birch' : r < 0.7 ? 'spruce' : 'pine';
    if (biome === 'desert') return r < 0.8 ? 'palm' : 'acacia';
    if (biome === 'coast') return h < 26 ? (r < 0.8 ? 'palm' : 'shrub') : h > 620 ? (r < 0.6 ? 'pine' : 'oak') : r < 0.13 ? 'palm' : r < 0.17 ? 'poplar' : r < 0.24 ? 'acacia' : 'oak';
    const hill = h > 380 ? 0.6 : 0.12;
    return r < hill ? 'spruce' : r < hill + 0.04 ? 'poplar' : 'oak';
  };
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const wi = Math.floor(tile.x0 / spacing) + i;
      const wj = Math.floor(tile.z0 / spacing) + j;
      const x = (wi + hash2(wi, wj, seed + 1)) * spacing;
      const z = (wj + hash2(wi, wj, seed + 2)) * spacing;
      const f = bil(gridF, i, j);
      if (f > 0.12) {
        const clump = hashNoise(x, z, 46, seed + 9);
        const fs = Math.min(1, Math.max(0, (f - 0.12) / 0.5));
        const p = (fs * fs * (3 - 2 * fs)) * (0.62 + 0.75 * clump);
        if (hash2(wi, wj, seed) < p && clear.free(x, z, 6)) {
          const h = heightIn(tile, x, z);
          const kind = pickWood(x, z, h, hash2(wi, wj, seed + 6), f);
          batch.add(kind, x, z, (0.72 + hash2(wi, wj, seed + 3) * 0.6) * grow * (kind === 'palm' ? 0.95 : 1), hash2(wi, wj, seed + 4) * 6.28, hash2(wi, wj, seed + 5));
        }
      }
      if (biome === 'desert') {
        const sc = bil(gridS, i, j);
        if (sc > 0.08 && hash2(wi, wj, seed + 21) < sc * 0.5 * density * Math.min(1, (spacing / 22) ** 2) && clear.free(x, z, 5)) {
          const wad = bil(gridA, i, j);
          const kind = wad > 0.2 && hash2(wi, wj, seed + 22) < 0.12 ? 'acacia' : 'shrub';
          batch.add(kind, x, z, (kind === 'shrub' ? 0.6 + hash2(wi, wj, seed + 23) * 0.9 : 0.8 + hash2(wi, wj, seed + 23) * 0.5) * grow, hash2(wi, wj, seed + 24) * 6.28, hash2(wi, wj, seed + 25));
        }
      }
    }
  }
  if (farmland && lvl0) addFarmTrees(batch, tile, map, zones, clear, density);
}

function addFarmTrees(batch, tile, map, zones, clear, density) {
  const seed = map.cfg.seed;
  const out = {};
  const x0 = tile.x0; const z0 = tile.z0; const x1 = x0 + tile.size; const z1 = z0 + tile.size;
  // Hedgerow trees along field boundaries.
  forEachHedgePoint(x0, z0, x1, z1, 11, (x, z, kind, k) => {
    if (kind !== 0) return;
    const r = hash2(Math.round(x), Math.round(z), seed + 31);
    if (r > 0.5 * density) return;
    const h = heightIn(tile, x, z);
    zones.sample(x, z, h, 0.03, out);
    if (out.farm < 0.45 || !clear.free(x + 0.001, z, 4)) return;
    const pick = hash2(k, Math.round(x * 3), seed + 32);
    const jx = x + (hash2(k, 1, seed + 33) - 0.5) * 2.4;
    const jz = z + (hash2(k, 2, seed + 33) - 0.5) * 2.4;
    batch.add(pick < 0.6 ? 'oak' : pick < 0.8 ? 'poplar' : 'shrub', jx, jz, pick < 0.8 ? 0.65 + hash2(k, 3, seed + 34) * 0.8 : 0.9 + hash2(k, 3, seed + 34) * 0.6, hash2(k, 4, seed + 35) * 6.28, hash2(k, 5, seed + 36));
  });
  // Orchards: the grid the shader paints as dots.
  const seen = new Set();
  for (let z = z0; z < z1; z += 36) {
    for (let x = x0; x < x1; x += 36) {
      const f = fieldAt(x, z, {});
      if (f.crop !== CROP.ORCHARD) continue;
      const key = `${f.region.mx},${f.region.mz},${f.ci},${f.cj}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const r = f.region;
      const ql = f.ci * r.sx; const qb = f.cj * r.sy;
      for (let qy = Math.ceil((qb + 3) / 5.0) * 5.0 - 2.5; qy < qb + r.sy - 3; qy += 5.0) {
        for (let qx = Math.ceil((ql + 3) / 6.5) * 6.5 - 3.25; qx < ql + r.sx - 3; qx += 6.5) {
          const wx = r.cos * qx - r.sin * qy;
          const wz = r.sin * qx + r.cos * qy;
          if (wx < x0 || wx >= x1 || wz < z0 || wz >= z1) continue;
          if (fieldAt(wx, wz, {}).crop !== CROP.ORCHARD) continue;
          const hh = heightIn(tile, wx, wz);
          zones.sample(wx, wz, hh, 0.03, out);
          if (out.farm < 0.4 || !clear.free(wx, wz, 3)) continue;
          if (hash2(Math.round(wx * 2), Math.round(wz * 2), seed + 41) > density) continue;
          batch.add('oak', wx, wz, 0.42 + hash2(Math.round(qx), Math.round(qy), seed + 42) * 0.12, hash2(Math.round(qx), 7, seed + 43) * 6.28, hash2(Math.round(qy), 9, seed + 44));
        }
      }
    }
  }
}

