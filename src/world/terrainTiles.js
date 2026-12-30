import * as THREE from 'three';
import { MAP_HALF } from './maps.js';
import { BASE_SIZE, heightIn, sampleGrid } from './tileGrid.js';

// Quadtree level-of-detail terrain. Every tile is a (N+1)x(N+1) grid with skirts: LOD level L covers
// 2^L times the area at 2^L times the vertex spacing. The height samples come from the world workers
// (tileGrid.js); this file picks the tiles, builds the meshes and caches them.

const MAX_LEVEL = 5; // 64 km tiles at the top
const LIMIT = 90000; // no tiles beyond this distance from the map centre

function buildIndex(n) {
  // Grid quads, then four skirt strips (edges are indexed after the grid vertices).
  const idx = [];
  const row = n + 1;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const a = j * row + i;
      idx.push(a, a + row, a + 1, a + 1, a + row, a + row + 1);
    }
  }
  const gridCount = row * row;
  // Skirt vertices: bottom edge (j=0), top edge (j=n), left (i=0), right (i=n), in that order.
  const skirt = (edge, flip) => {
    for (let k = 0; k < n; k++) {
      const top0 = edge.top[k];
      const top1 = edge.top[k + 1];
      const b0 = gridCount + edge.base + k;
      const b1 = b0 + 1;
      if (flip) idx.push(top0, top1, b0, top1, b1, b0);
      else idx.push(top0, b0, top1, top1, b0, b1);
    }
  };
  skirt({ top: Array.from({ length: row }, (_, i) => i), base: 0 }, false);
  skirt({ top: Array.from({ length: row }, (_, i) => n * row + i), base: row }, true);
  skirt({ top: Array.from({ length: row }, (_, j) => j * row), base: 2 * row }, true);
  skirt({ top: Array.from({ length: row }, (_, j) => j * row + n), base: 3 * row }, false);
  return new Uint32Array(idx);
}

export class Terrain {
  /** opts: `pool` (WorldPool), `split` (tiles split when closer than size * split), `seg` / `segNear` (cells per tile edge, far and level 0). */
  constructor(map, material, scene, opts = {}) {
    this.pool = opts.pool ?? null;
    this.split = opts.split ?? 2.2;
    this.seg = opts.seg ?? 32;
    this.segNear = opts.segNear ?? 32;
    this.waiting = new Set();
    this.map = map;
    this.hf = map.hf;
    this.material = material;
    this.scene = scene;
    this.group = new THREE.Group();
    scene.add(this.group);
    this.tiles = new Map();
    this.index = new Map();
    this.frame = 0;
    this.pendingBuilds = 1;
    this.visible = new Set();
    this.queue = [];
    this.listeners = []; // called with (tile) when a tile is built, and (tile) when disposed
    this.onTileBuilt = null;
    this.onTileDisposed = null;
    this.buildsPerFrame = 2;
    this.nodeHeightCache = new Map();
    // Root tiles: a grid of top-level tiles covering the map and a margin.
    this.rootSize = BASE_SIZE * 2 ** MAX_LEVEL;
    this.roots = [];
    const r = Math.ceil(LIMIT / this.rootSize);
    for (let ix = -r; ix < r; ix++) for (let iz = -r; iz < r; iz++) this.roots.push({ level: MAX_LEVEL, ix, iz });
  }

  static key(level, ix, iz) { return `${level}:${ix}:${iz}`; }

  nodeCenter(n) {
    const size = BASE_SIZE * 2 ** n.level;
    return { x: (n.ix + 0.5) * size, z: (n.iz + 0.5) * size, size };
  }

  #nodeGround(c, key) {
    let h = this.nodeHeightCache.get(key);
    if (h === undefined) {
      h = this.hf.height(c.x, c.z);
      this.nodeHeightCache.set(key, h);
    }
    return h;
  }

  /** Choose the leaf tiles for the camera position (recursive split). */
  select(cam) {
    const leaves = [];
    const visit = (n) => {
      const c = this.nodeCenter(n);
      if (Math.abs(c.x) - c.size / 2 > LIMIT || Math.abs(c.z) - c.size / 2 > LIMIT) return;
      const key = Terrain.key(n.level, n.ix, n.iz);
      const ground = this.#nodeGround(c, key);
      // Distance to the node's footprint (not its centre) plus the height above its ground.
      const dx = Math.max(Math.abs(cam.x - c.x) - c.size / 2, 0);
      const dz = Math.max(Math.abs(cam.z - c.z) - c.size / 2, 0);
      const dy = Math.max(cam.y - ground - 250, 0);
      const dist = Math.hypot(dx, dz, dy);
      if (n.level > 0 && dist < c.size * this.split) {
        const l = n.level - 1;
        for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) visit({ level: l, ix: n.ix * 2 + a, iz: n.iz * 2 + b });
      } else leaves.push(n);
    };
    this.roots.forEach(visit);
    return leaves;
  }

  static heightIn(tile, x, z) { return heightIn(tile, x, z); }

  /** Height of the drawn ground at (x, z): the finest built tile there, or the exact height function. */
  groundAt(x, z) {
    for (let l = 0; l <= 2; l++) {
      const size = BASE_SIZE * 2 ** l;
      const t = this.tiles.get(Terrain.key(l, Math.floor(x / size), Math.floor(z / size)));
      if (t && this.visible.has(t)) return heightIn(t, x, z);
    }
    return this.hf.height(x, z);
  }

  #indexFor(seg) {
    if (!this.index.has(seg)) this.index.set(seg, new THREE.BufferAttribute(buildIndex(seg), 1));
    return this.index.get(seg);
  }

  segments(n) { return n.level === 0 ? this.segNear : this.seg; }

  /** Build a tile on the spot (used where nothing covers the ground yet). */
  build(n) { return this.#adopt(sampleGrid(this.hf, n, this.segments(n))); }

  /** Turn height samples into a tile mesh and register it. */
  #adopt(grid) {
    const { seg, size, step, border, heights, x0, z0, cx, cz, minY, maxY } = grid;
    const row = seg + 1;
    const gridCount = row * row;
    const skirtCount = 4 * row;
    const positions = new Float32Array((gridCount + skirtCount) * 3);
    const normals = new Float32Array((gridCount + skirtCount) * 3);
    normals.set(grid.normals);
    const skirtDepth = Math.max(40, step * 1.6);
    for (let j = 0; j <= seg; j++) {
      for (let i = 0; i <= seg; i++) {
        const k = (j * row + i) * 3;
        positions[k] = x0 + i * step - cx;
        positions[k + 1] = heights[(j + 1) * border + (i + 1)];
        positions[k + 2] = z0 + j * step - cz;
      }
    }
    // Skirts duplicate the edge vertices, dropped down, with the same normal.
    const copyDown = (dst, src) => {
      const d = (gridCount + dst) * 3;
      positions[d] = positions[src * 3];
      positions[d + 1] = positions[src * 3 + 1] - skirtDepth;
      positions[d + 2] = positions[src * 3 + 2];
      normals[d] = normals[src * 3]; normals[d + 1] = normals[src * 3 + 1]; normals[d + 2] = normals[src * 3 + 2];
    };
    for (let i = 0; i <= seg; i++) {
      copyDown(i, i);
      copyDown(row + i, seg * row + i);
      copyDown(2 * row + i, i * row);
      copyDown(3 * row + i, i * row + seg);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geo.setIndex(this.#indexFor(seg));
    geo.boundingBox = new THREE.Box3(new THREE.Vector3(-size / 2, minY - skirtDepth, -size / 2), new THREE.Vector3(size / 2, maxY, size / 2));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, (minY + maxY) / 2, 0), Math.hypot(size / 2, size / 2, (maxY - minY) / 2 + skirtDepth));
    const mesh = new THREE.Mesh(geo, this.material);
    mesh.position.set(cx, 0, cz);
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    mesh.receiveShadow = true;
    mesh.castShadow = grid.level <= 1;
    const tile = { ...grid, normals: null, key: Terrain.key(grid.level, grid.ix, grid.iz), mesh, lastUsed: this.frame, decor: null, built: true };
    this.tiles.set(tile.key, tile);
    this.onTileBuilt?.(tile);
    return tile;
  }

  /**
   * Update the visible set. Builds up to `buildsPerFrame` missing tiles (nearest first); a missing
   * leaf is covered by its nearest built ancestor until ready. Returns the number of pending builds.
   */
  update(cam, budget = this.buildsPerFrame) {
    this.frame++;
    // Nothing is waiting to be built and the camera has barely moved: the selection cannot change.
    const last = this.lastSelectCam;
    if (this.pendingBuilds === 0 && last && Math.abs(cam.x - last.x) < 20 && Math.abs(cam.z - last.z) < 20 && Math.abs(cam.y - last.y) < 12) return 0;
    this.lastSelectCam = { x: cam.x, y: cam.y, z: cam.z };
    const leaves = this.select(cam);
    const need = [];
    const show = new Set();
    for (const n of leaves) {
      const key = Terrain.key(n.level, n.ix, n.iz);
      const tile = this.tiles.get(key);
      if (tile) { show.add(tile); continue; }
      // Fallback: show the nearest built ancestor until this tile exists.
      let cover = null;
      let a = n;
      while (!cover && a.level < MAX_LEVEL) {
        a = { level: a.level + 1, ix: Math.floor(a.ix / 2), iz: Math.floor(a.iz / 2) };
        cover = this.tiles.get(Terrain.key(a.level, a.ix, a.iz));
      }
      need.push({ n, dist: Math.hypot(this.nodeCenter(n).x - cam.x, this.nodeCenter(n).z - cam.z), covered: !!cover });
      if (cover) show.add(cover);
      else {
        // Nothing to show: build the ancestors first (coarse tiles are quick to need but top priority).
        need.push({ n: { level: MAX_LEVEL, ix: Math.floor(n.ix / 2 ** (MAX_LEVEL - n.level)), iz: Math.floor(n.iz / 2 ** (MAX_LEVEL - n.level)) }, dist: -1, covered: false });
      }
    }
    need.sort((p, q) => p.dist - q.dist);
    let built = 0;
    const cap = this.pool ? this.pool.size * (this.loading ? 4 : 2) : 0;
    for (const item of need) {
      const key = Terrain.key(item.n.level, item.n.ix, item.n.iz);
      if (this.tiles.has(key) || this.waiting.has(key)) continue;
      if (this.pool && (item.covered || this.loading)) {
        if (this.waiting.size >= cap) break;
        this.waiting.add(key);
        this.pool.run({ type: 'grid', node: item.n, seg: this.segments(item.n) }).then((g) => { this.waiting.delete(key); if (!this.disposed && !this.tiles.has(key)) this.#adopt(g); }, () => this.waiting.delete(key));
      } else {
        if (built >= budget) break;
        this.build(item.n);
        built++;
      }
    }
    // A built tile is dropped while any of its ancestors is also being shown as a fallback.
    for (const tile of [...show]) {
      let a = tile;
      while (a.level < MAX_LEVEL) {
        a = { level: a.level + 1, ix: Math.floor(a.ix / 2), iz: Math.floor(a.iz / 2) };
        const anc = this.tiles.get(Terrain.key(a.level, a.ix, a.iz));
        if (anc && show.has(anc)) { show.delete(tile); break; }
      }
    }
    // Apply visibility.
    for (const tile of this.visible) if (!show.has(tile)) { tile.mesh.removeFromParent(); this.onTileHidden?.(tile); }
    for (const tile of show) {
      if (!this.visible.has(tile)) { this.group.add(tile.mesh); this.onTileShown?.(tile); }
      tile.lastUsed = this.frame;
    }
    this.visible = show;
    this.#trim();
    this.pendingBuilds = need.filter((x) => !this.tiles.has(Terrain.key(x.n.level, x.n.ix, x.n.iz))).length;
    return this.pendingBuilds;
  }

  #trim() {
    if (this.tiles.size < 460) return;
    for (const [key, tile] of this.tiles) {
      // Coarse tiles (level 2 and up) stay cached: they are the stand-ins that cover a hole while a finer tile is built.
      if (tile.level < 2 && this.frame - tile.lastUsed > 900 && !this.visible.has(tile)) {
        this.onTileDisposed?.(tile);
        tile.mesh.geometry.dispose();
        this.tiles.delete(key);
      }
    }
  }

  /** Build everything near the camera up front (loading screen). */
  async prepare(cam, onProgress = () => {}) {
    let pending = 1;
    let first = 0;
    this.loading = true;
    while (pending > 0) {
      pending = this.update(cam, 6);
      if (!first) first = pending + 1;
      onProgress(1 - pending / first);
      await new Promise((r) => setTimeout(r, this.pool ? 4 : 0));
    }
    this.loading = false;
    this.lastSelectCam = null;
    this.pendingBuilds = 1;
    this.update(cam, 6);
  }

  dispose() {
    this.disposed = true;
    this.group.removeFromParent();
    this.tiles.forEach((t) => t.mesh.geometry.dispose());
  }
}

export { MAP_HALF };
