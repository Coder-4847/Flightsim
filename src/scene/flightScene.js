import * as THREE from 'three';
import { AirportManager } from '../world/airportBuilder.js';
import { buildMap } from '../world/mapBuilder.js';
import { createMapWorld } from '../world/mapWorld.js';
import { Scenery } from '../world/scenery.js';
import { Terrain } from '../world/terrainTiles.js';
import { createTerrainMaterial, setGroundScans } from '../world/terrainMaterial.js';
import { ZONE_TEXTURE_SIZE, buildZoneTexture, createZones } from '../world/zones.js';
import { WorldPool } from '../world/workerPool.js';
import { loadGroundTextures } from '../world/groundTextures.js';
import { Environment } from './environment.js';
import { AirTraffic } from '../traffic/airTraffic.js';
import { Weather } from './weather.js';
import { installAtmosphere } from './atmosphere.js';
import { setAircraftQuality } from '../aircraft/aircraftView.js';
import { ShadowRig, enableShadows } from './shadows.js';
import { SkyEnvironment } from './skyEnv.js';
import { SkyMap } from './skyMap.js';
import { VolumetricClouds } from './clouds.js';
import { PostPipeline } from './postfx.js';
import { wetness } from '../world/airport/materials.js';

// The 3D world: renderer, camera, environment, and the currently loaded map (terrain and
// everything placed on it). The flight session owns the aircraft and cameras.

const DENSITY = { low: 0.5, medium: 0.75, high: 1, ultra: 1.35 };
const TREE_SPACING = { low: 17, medium: 13, high: 10.5, ultra: 9 };
const TREE_RANGE = { low: { near: 110, full: 450 }, medium: { near: 200, full: 800 }, high: { near: 300, full: 1200 }, ultra: { near: 420, full: 1800 } };
const TERRAIN = { low: { split: 1.5, seg: 32, segNear: 32 }, medium: { split: 2.1, seg: 32, segNear: 32 }, high: { split: 2.4, seg: 32, segNear: 64 }, ultra: { split: 3, seg: 48, segNear: 96 } };
const ZERO_WIND = new THREE.Vector3();
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

export class FlightScene {
  constructor(canvas) {
    this.canvas = canvas;
    // A logarithmic depth buffer keeps runway markings and distant terrain free of z-fighting
    // across a 100+ km view distance.
    // Anti-aliasing happens in the post pipeline, so the canvas itself needs none.
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', logarithmicDepthBuffer: true });
    installAtmosphere(this.renderer);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.95;
    // Texture filtering: every texture asks for its own level, capped here by the setting.
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.anisotropy = maxAniso;
    this.renderer.capabilities.getMaxAnisotropy = () => Math.min(maxAniso, this.anisotropy);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(60, 1, 0.5, 160000);
    this.camera.position.set(0, 60, 400);
    this.env = new Environment(this.scene);
    this.skyMap = new SkyMap(this.renderer, this.env);
    this.env.attachSky(this.skyMap);
    this.clouds = new VolumetricClouds(this.renderer, this.env);
    this.weather = new Weather(this.scene, this.env, this.clouds);
    this.post = new PostPipeline(this.renderer);
    this.postOn = false;
    this.shadows = new ShadowRig(this.renderer, this.env);
    this.skyEnv = new SkyEnvironment(this.renderer, this.scene, this.env);
    this.frameCount = 0;
    this.clock = 0;
    this.qualityScale = 0.85;
    this.map = null;
    this.mapId = null;
    this.terrain = null;
    this.built = false;
    this.renderScale = 1;
    this.gfx = { renderScale: 1 };
    this.qualityScale = 1;
    this.resize();
  }

  /** Load (or switch to) a map. Reports progress 0..1 with a label. */
  async loadMap(mapId, spawn, onProgress = () => {}) {
    if (this.mapId === mapId && this.built) {
      onProgress(1, 'Ready');
      return;
    }
    this.unloadMap();
    onProgress(0.02, 'Generating terrain');
    await nextFrame();
    const map = buildMap(mapId);
    this.map = map;
    this.mapId = mapId;

    const g = this.gfx;
    const pool = new WorldPool(map, { density: this.qualityScale, treeSpacing: TREE_SPACING[g.density] ?? 13 });
    this.pool = pool;
    const [texture] = await Promise.all([
      buildZoneTexture(pool, ZONE_TEXTURE_SIZE, (f) => onProgress(0.05 + f * 0.3, 'Surveying land use')),
      this.#loadGround(map.cfg.biome),
    ]);
    this.skyEnv.setBiome(map.cfg.biome);
    this.env.setBiome(map.cfg.biome);
    this.zoneTextures = texture;
    this.terrainMaterial = createTerrainMaterial(texture, map.cfg.biome, map.cfg.snowLine);
    setGroundScans(this.terrainMaterial, this.groundSet);
    this.terrain = new Terrain(map, this.terrainMaterial, this.scene, { pool, ...(TERRAIN[g.terrain] ?? TERRAIN.medium) });
    this.airports = new AirportManager(this.scene, map, this.env, this.terrainMaterial);
    this.scenery = new Scenery(this.scene, map, createZones(map), this.terrain, this.env, { weather: this.weather, pool, renderer: this.renderer, ground: texture.ground, trees: this.#treeRange(), life: this.#lifeOptions() });
    this.airTraffic = new AirTraffic(this.scene, map, g.airTraffic ?? 8, { built: (code) => this.airports?.built.get(code) });
    this.#applyWorld();
    const cam = spawn ?? { x: 0, y: 500, z: 0 };
    await this.terrain.prepare(cam, (f) => onProgress(0.35 + f * 0.3, 'Building terrain'));
    // Trees, roads and buildings around the start point.
    const total = Math.max(1, this.scenery.flush(cam, pool.size * 2));
    for (let left = total; left > 0; left = this.scenery.flush(cam, pool.size * 2)) {
      onProgress(0.65 + (1 - left / total) * 0.3, 'Placing towns and forests');
      await new Promise((r) => setTimeout(r, 8));
    }
    this.airports.update(new THREE.Vector3(cam.x, cam.y, cam.z), new THREE.Vector3());
    this.env.setHour(this.env.hour);
    onProgress(1, 'Ready');
    this.built = true;
    this.mapFrames = 0;
  }

  unloadMap() {
    if (!this.terrain) return;
    this.airports?.dispose();
    this.airports = null;
    this.scenery?.dispose();
    this.scenery = null;
    this.airTraffic?.dispose();
    this.airTraffic = null;
    this.terrain.dispose();
    this.pool?.dispose();
    this.pool = null;
    this.terrainMaterial.userData.dispose?.();
    this.terrainMaterial.dispose();
    this.zoneTextures?.zone.dispose();
    this.zoneTextures?.zone2.dispose();
    this.zoneTextures?.ground.dispose();
    this.zoneTextures = null;
    this.terrain = null;
    this.map = null;
    this.mapId = null;
    this.built = false;
  }

  #lifeOptions() { const g = this.gfx; return { traffic: g.traffic ?? 1, boats: g.boats ?? 1, wildlife: g.wildlife ?? true }; }

  #treeRange() {
    const g = this.gfx;
    return { ...(TREE_RANGE[g.density] ?? TREE_RANGE.medium), far: (g.treeDistance ?? 6) * 1000 };
  }

  /** Scanned ground textures for a biome at the chosen quality (kept between flights). */
  async #loadGround(biome) {
    const want = { simple: 0, medium: 512, high: 1024 }[this.gfx.ground] ?? 512;
    const key = want ? `${biome}-${want}` : '';
    if (this.groundKey === key) return;
    this.groundKey = key;
    const set = want ? await loadGroundTextures(biome, want) : null;
    if (this.groundKey !== key) { set?.dispose(); return; } // the setting changed again while loading
    this.groundSet?.dispose();
    this.groundSet = set;
    if (this.terrainMaterial) setGroundScans(this.terrainMaterial, set);
  }

  /** World-detail settings that can change while a map is loaded. */
  #applyWorld() {
    if (!this.scenery) return;
    const g = this.gfx;
    this.scenery.forest.setRange(this.#treeRange());
    this.scenery.life.setOptions(this.#lifeOptions());
    this.scenery.range = (g.buildingDistance ?? 9) * 1000;
    const t = TERRAIN[g.terrain] ?? TERRAIN.medium;
    if (this.terrain.split !== t.split) { this.terrain.split = t.split; this.terrain.pendingBuilds = 1; }
    this.#loadGround(this.map.cfg.biome);
  }

  /** Apply the `gfx_*` settings (keys without the prefix, see scene/graphics.js). */
  setGraphics(g) {
    this.gfx = g;
    this.shadows.setQuality(g.shadows);
    setAircraftQuality(g.density);
    this.skyMap.setPhoto(g.sky === 'photo');
    this.qualityScale = DENSITY[g.density] ?? 1;
    this.anisotropy = Number(g.filtering) || 1;
    this.postOn = !!g.post && this.post.supported;
    const vol = this.postOn && g.clouds !== 'simple';
    this.clouds.setQuality(vol ? g.clouds : 'off');
    this.clouds.setShadows(g.cloudShadows);
    this.weather.setVolumetric(vol);
    Object.assign(this.post.opts, {
      samples: { msaa2: 2, msaa4: 4 }[g.aa] ?? 0, fxaa: g.aa !== 'off', ao: g.ao, ssr: g.reflections, rays: g.godRays, flare: g.lensFlare, haze: g.heatHaze,
      bloom: g.bloom ? g.bloomAmount : 0, motionBlur: g.motionBlur ? g.motionBlurAmount : 0,
      vignette: g.vignette, grain: g.grain, fringe: g.fringe, look: g.look, brightness: g.brightness, sharpen: g.sharpen,
    });
    this.renderer.toneMappingExposure = 0.95 * g.brightness;
    if (!this.postOn) this.post.free();
    this.#applyRatio();
    this.#applyWorld();
  }

  /** Dynamic resolution: scales the render resolution between about 0.55 and 1 of the chosen one. */
  setRenderScale(scale) {
    if (Math.abs(scale - this.renderScale) < 0.001) return;
    this.renderScale = scale;
    this.#applyRatio();
  }

  #applyRatio() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const scale = (this.gfx.renderScale ?? 1) * (this.renderScale ?? 1);
    // With the pipeline the canvas stays at full resolution and only the world is scaled.
    const ratio = this.postOn ? dpr : Math.max(0.35, dpr * scale);
    this.post.opts.scale = scale;
    if (Math.abs(this.renderer.getPixelRatio() - ratio) > 0.001) { this.renderer.setPixelRatio(ratio); this.resize(); }
  }

  resize() {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** Night-vision picture on or off. */
  /** What g does to the eyes: 0..1 grey-out and red-out. */
  setPilotVision(grey, red) {
    this.post.pilot.set(grey, red);
    if (this.postOn) return;
    const css = grey > 0.02 || red > 0.02 ? `grayscale(${Math.min(1, grey * 1.6).toFixed(2)}) brightness(${(1 - grey * 0.75).toFixed(2)})${red > 0.02 ? ` sepia(${red.toFixed(2)}) hue-rotate(-40deg) saturate(${(1 + red * 3).toFixed(2)})` : ''}` : '';
    if (css !== this.pilotCss && !this.nvg) { this.pilotCss = css; this.canvas.style.filter = css; }
  }

  setNightVision(on) {
    if (this.nvg === on) return;
    this.nvg = on; this.post.nvg = on;
    this.canvas.style.filter = on && !this.postOn ? 'grayscale(1) brightness(3.4) sepia(1) hue-rotate(62deg) saturate(3)' : '';
  }

  /** Physics world for the loaded map. */
  createPhysicsWorld(weather = 'calm') {
    return createMapWorld(this.map, weather);
  }

  /** Per-frame world update: terrain streaming, environment clock. */
  update(dt, cameraPosition, wind = null, velocity = null) {
    this.clock += dt;
    this.frameCount++;
    this.env.update(dt, cameraPosition);
    this.dt = dt;
    this.skyMap.update(dt);
    this.clouds.prepare(dt, this.camera, wind ?? ZERO_WIND);
    this.weather.update(dt, this.camera, velocity ?? ZERO_WIND, wind ?? ZERO_WIND);
    this.terrain?.update(cameraPosition);
    this.airports?.update(cameraPosition, wind ?? ZERO_WIND, dt);
    this.scenery?.update(dt, cameraPosition, wind ?? ZERO_WIND);
    this.airTraffic?.update(dt, wind ?? ZERO_WIND);
    if (this.terrainMaterial) {
      const u = this.terrainMaterial.userData.uniforms;
      u.uNight.value = this.env.night;
      const pr = this.weather.preset;
      const wetT = pr.precip === 'rain' ? 0.5 + 0.5 * pr.rate : this.weather.presetId === 'fog' ? 0.25 : 0;
      const snowT = pr.precip === 'snow' ? 0.8 : 0;
      const snap = this.mapFrames++ < 40;
      const k = snap ? 1 : 1 - Math.exp(-dt * (wetT > u.uWet.value ? 0.05 : 0.01));
      u.uWet.value += (wetT - u.uWet.value) * k;
      wetness.value = u.uWet.value;
      u.uSnowCover.value += (snowT - u.uSnowCover.value) * (snap ? 1 : 1 - Math.exp(-dt * 0.02));
    }
    if (this.map && (this.frameCount & 15) === 1) this.#shadowScan();
    if (this.map) this.shadows.update(this.camera, this.map.hf.height(cameraPosition.x, cameraPosition.z));
    this.skyEnv.update(this.clock, this.clouds.enabled ? this.clouds.reflVersion : 0);
  }

  /** Flag the meshes of newly built airports, traffic and the aircraft as shadow casters/receivers. */
  #shadowScan() {
    if (this.shadows.size === 0) return;
    const known = new Set([this.terrain?.group, this.scenery?.group, this.airTraffic?.group]);
    for (const g of this.airports?.built.values() ?? []) {
      if (g.userData.shadowScan) continue;
      g.userData.shadowScan = true;
      enableShadows(g, { cast: true, receive: true });
    }
    if (this.airTraffic?.group && !this.airTraffic.group.userData.shadowScan) { this.airTraffic.group.userData.shadowScan = true; enableShadows(this.airTraffic.group, { cast: true, receive: false }); }
    for (const c of this.scene.children) {
      if (!c.isGroup || known.has(c) || c.userData.shadowScan || c.userData.airport) continue;
      c.userData.shadowScan = true;
      enableShadows(c, { cast: true, receive: false });
    }
  }

  render() {
    if (!this.postOn) { this.renderer.setRenderTarget(null); this.renderer.render(this.scene, this.camera); return; }
    const c = this.canvas;
    this.post.render(this.scene, this.camera, this.clouds, this.env, this.dt ?? 0, c.width, c.height);
  }
}
