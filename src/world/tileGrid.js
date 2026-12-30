// Height samples and normals of one terrain tile. Pure data, so it runs in the world workers as well as on the page.

export const BASE_SIZE = 1536; // level 0 tile edge, metres
export const NORMAL_EPS = 48; // normals are always taken over this distance, so tiles of different detail shade alike

/** Sample tile {level, ix, iz} with `seg` cells per edge. The height grid has a one-cell border. */
export function sampleGrid(hf, n, seg) {
  const size = BASE_SIZE * 2 ** n.level;
  const x0 = n.ix * size;
  const z0 = n.iz * size;
  const row = seg + 1;
  const step = size / seg;
  const border = row + 2;
  const heights = new Float32Array(border * border);
  for (let j = -1; j <= row; j++) for (let i = -1; i <= row; i++) heights[(j + 1) * border + (i + 1)] = hf.height(x0 + i * step, z0 + j * step);
  const normals = new Float32Array(row * row * 3);
  const off = Math.round(NORMAL_EPS / step); // whole cells that make up the baseline (0: finer than a cell)
  let minY = Infinity;
  let maxY = -Infinity;
  for (let j = 0; j <= seg; j++) {
    for (let i = 0; i <= seg; i++) {
      const h = heights[(j + 1) * border + (i + 1)];
      const k = (j * row + i) * 3;
      const hx = (off >= 1 && i + 1 + off < border ? heights[(j + 1) * border + (i + 1 + off)] : hf.height(x0 + i * step + NORMAL_EPS, z0 + j * step)) - h;
      const hz = (off >= 1 && j + 1 + off < border ? heights[(j + 1 + off) * border + (i + 1)] : hf.height(x0 + i * step, z0 + j * step + NORMAL_EPS)) - h;
      const inv = 1 / Math.hypot(hx, NORMAL_EPS, hz);
      normals[k] = -hx * inv; normals[k + 1] = NORMAL_EPS * inv; normals[k + 2] = -hz * inv;
      if (h < minY) minY = h;
      if (h > maxY) maxY = h;
    }
  }
  return { level: n.level, ix: n.ix, iz: n.iz, seg, size, x0, z0, cx: x0 + size / 2, cz: z0 + size / 2, step, border, heights, normals, minY, maxY };
}

/** Height at (x, z) from a tile's own sample grid: the same two triangles per cell the mesh draws. */
export function heightIn(tile, x, z) {
  const fx = (x - tile.x0) / tile.step + 1;
  const fz = (z - tile.z0) / tile.step + 1;
  const b = tile.border;
  const i = Math.max(0, Math.min(b - 2, Math.floor(fx)));
  const j = Math.max(0, Math.min(b - 2, Math.floor(fz)));
  const tx = Math.max(0, Math.min(1, fx - i));
  const tz = Math.max(0, Math.min(1, fz - j));
  const h00 = tile.heights[j * b + i];
  const h10 = tile.heights[j * b + i + 1];
  const h01 = tile.heights[(j + 1) * b + i];
  const h11 = tile.heights[(j + 1) * b + i + 1];
  return tx + tz <= 1 ? h00 + (h10 - h00) * tx + (h01 - h00) * tz : h11 + (h01 - h11) * (1 - tx) + (h10 - h11) * (1 - tz);
}
