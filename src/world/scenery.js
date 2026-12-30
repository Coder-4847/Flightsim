import * as THREE from 'three';
import { buildSkyline, buildingMaterial, meshesFromPacks } from './buildings.js';
import { buildInfrastructure, setWireLight } from './infraBuilder.js';
import { roadMeshes } from './roads.js';
import { Forest } from './trees.js';
import { buildWater } from './water.js';
import { WorldLife } from './life.js';
import { buildSeaside } from './seaside.js';
import { enableShadows } from '../scene/shadows.js';

// Owns everything placed on the terrain: per-tile decoration (trees, buildings, roads) built on
// demand as tiles come into view, plus static map-wide objects (water, skyline, landmarks, navaids).

const DECOR_MAX_LEVEL = 1; // tiles up to 4 km get trees, buildings and roads

export class Scenery {
  constructor(scene, map, zones, terrain, env, opts = {}) {
    this.weather = opts.weather ?? null;
    this.pool = opts.pool;
    this.range = 9000; // buildings and roads
    this.busy = 0;
    this.scene = scene;
    this.map = map;
    this.zones = zones;
    this.terrain = terrain;
    this.env = env;
    this.queue = [];
    this.time = 0;
    this.frame = 0;
    this.group = new THREE.Group();
    scene.add(this.group);

    this.forest = new Forest(opts.renderer, this.group, opts.trees ?? {});
    this.water = buildWater(map, opts.ground);
    this.group.add(this.water.group);
    this.landmarks = buildInfrastructure(map);
    this.group.add(this.landmarks.group);
    this.skylines = [];
    for (const city of map.cities.filter((c) => c.kind !== 'village')) {
      const sky = buildSkyline(map, zones, city);
      if (sky) { this.group.add(sky); this.skylines.push(sky); }
    }
    this.masts = this.landmarks.masts;
    this.seaside = buildSeaside(map);
    if (this.seaside) this.group.add(this.seaside.group);
    this.life = new WorldLife(this.group, map, zones, terrain, opts.life);
    this.renderer = opts.renderer;
    this.view = new THREE.Vector2();

    terrain.onTileShown = (tile) => this.#shown(tile);
    terrain.onTileHidden = (tile) => this.#hidden(tile);
    terrain.onTileDisposed = (tile) => this.#disposed(tile);
  }

  #shown(tile) {
    if (tile.level > DECOR_MAX_LEVEL) return;
    if (tile.decor) { this.scene.add(tile.decor); return; }
    if (!tile.queued) { tile.queued = true; this.queue.push(tile); }
  }

  #hidden(tile) {
    if (tile.decor) tile.decor.removeFromParent();
  }

  #disposed(tile) {
    if (!tile.decor) return;
    tile.decor.removeFromParent();
    tile.decor.traverse((o) => { if (o.isInstancedMesh) o.dispose(); if (o.geometry && o.userData.kind !== 'trees') o.geometry.dispose(); });
    tile.trees?.geometry.dispose();
    tile.decor = null;
    tile.trees = null;
  }

  #adopt(tile, d) {
    tile.queued = false;
    if (this.disposed || !this.terrain.tiles.has(tile.key)) return;
    const g = new THREE.Group();
    if (d.trees) { tile.trees = this.forest.mesh(d.trees, tile); g.add(tile.trees); this.forest.dirty = true; }
    if (d.buildings) {
      const b = new THREE.Group();
      b.userData.kind = 'buildings';
      for (const m of meshesFromPacks(d.buildings)) { m.userData.shadowSet = true; m.castShadow = true; m.receiveShadow = true; b.add(m); }
      g.add(b);
    }
    if (d.roads) g.add(roadMeshes(d.roads));
    enableShadows(g, { cast: true, receive: true });
    tile.decor = g;
    this.gateSoon = true;
    if (this.terrain.visible.has(tile)) this.scene.add(g);
  }

  /** Hand queued tiles to the workers, nearest first. Returns how many are still unfinished. */
  flush(cam = null, cap = this.pool.size) {
    if (cam && this.queue.length > 1) this.queue.sort((a, b) => Math.hypot(a.cx - cam.x, a.cz - cam.z) - Math.hypot(b.cx - cam.x, b.cz - cam.z));
    while (this.queue.length && this.busy < cap) {
      const tile = this.queue.shift();
      if (!this.terrain.tiles.has(tile.key) || !this.terrain.visible.has(tile)) { tile.queued = false; continue; }
      this.busy++;
      const { level, ix, iz, size, x0, z0, cx, cz, step, border, heights } = tile;
      this.pool.run({ type: 'decor', tile: { level, ix, iz, size, x0, z0, cx, cz, step, border, heights } })
        .then((d) => { this.busy--; this.#adopt(tile, d); }, () => { this.busy--; tile.queued = false; });
    }
    return this.queue.length + this.busy;
  }

  /** Distance gating: trees thin out, houses, buildings and roads only draw near the camera. */
  #gate(cam) {
    for (const tile of this.terrain.visible) {
      if (!tile.decor) continue;
      const out = Math.hypot(Math.max(0, Math.abs(cam.x - tile.cx) - tile.size / 2), Math.max(0, Math.abs(cam.z - tile.cz) - tile.size / 2));
      const d = Math.hypot(out, Math.max(0, cam.y - tile.maxY));
      for (const child of tile.decor.children) {
        const kind = child.userData.kind;
        if (kind === 'trees') this.forest.gate(child, d);
        else if (kind === 'roads') child.visible = d < this.range * 1.4;
        else if (kind === 'buildings') {
          child.visible = d < this.range;
          for (const m of child.children) m.visible = m.userData.btype === 'gable' ? d < this.range * 0.55 : true;
        }
      }
    }
  }

  update(dt, cam, wind) {
    this.time += dt;
    this.flush(cam);
    if ((this.frame++ & 7) === 0 || this.gateSoon) { this.gateSoon = false; this.#gate(cam); }
    const windSpeed = Math.hypot(wind.x, wind.z);
    this.forest.update(dt, cam, windSpeed, this.terrain.visible);
    const pr = this.weather?.preset;
    this.water.update(this.time, this.env, pr?.precip === 'rain' ? pr.rate : 0, windSpeed, cam);
    const night = this.env.night;
    buildingMaterial().userData.uniforms.uNight.value = night;
    const cover = this.terrain.material.userData.uniforms?.uSnowCover.value ?? 0;
    buildingMaterial().userData.uniforms.uSnow.value = Math.max(this.map.cfg.biome === 'snow' ? 0.8 : 0, cover);
    this.forest.setSnow(Math.max(this.map.cfg.biome === 'snow' ? 0.35 : 0, cover * 0.8));
    // Landmark animation: turbines turn and face the wind, masts blink at dusk and night.
    this.landmarks.wind?.place(cam, dt, wind);
    setWireLight(0.02 + 0.98 * (1 - night));
    this.seaside?.update(this.time, night);
    const vis = this.weather?.preset?.visibility ?? 1e5;
    this.renderer.getDrawingBufferSize(this.view);
    this.life.update(dt, cam, wind, 1 - night, night, this.view.y * 0.9, vis < 6000 ? 0.7 : 0);
    const blink = Math.sin(this.time * 4) > 0.2 ? 1 : 0.15;
    for (const m of this.masts) m.userData.blink.material.color.setRGB(blink, 0.12 * blink, 0.12 * blink);
  }

  dispose() {
    this.disposed = true;
    this.forest.dispose();
    this.life.dispose();
    this.scene.remove(this.group);
    this.water.dispose();
    this.group.traverse((o) => { o.geometry?.dispose?.(); });
    for (const tile of this.terrain.tiles.values()) this.#disposed(tile);
  }
}
