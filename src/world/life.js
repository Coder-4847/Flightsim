import * as THREE from 'three';
import { ATMO_GLSL, atmosphere, depthBias } from '../scene/atmosphere.js';
import { Fleet, palette } from './lifeModels.js';
import { rnd2 } from './fields.js';
import { lakeD, lakeFactor } from './lakeShape.js';
import { MAP_HALF } from './maps.js';
import { makeClearance } from './placement.js';
import { roadHeight } from './roads.js';

// Everything that moves around in the world for its own sake: cars and lorries on the roads and
// city streets, trains, ships and sailing boats with their wakes, flocks of birds, hot-air balloons.
// Positions are pure functions of time (nothing is simulated), and only what is near the camera is
// worked out, so the whole map is alive at a small fixed cost.

const CAR_COLORS = palette(['#f2f3f4', '#e6e7e8', '#16181b', '#3a3e44', '#8b9196', '#b3b8bc', '#9d1b1f', '#1d3f78', '#2a5c8c', '#5c6b54', '#c9b48a', '#d9a21f']);
const TRUCK_COLORS = palette(['#e8e9ea', '#b3261e', '#1f5a9a', '#2f6b3f', '#e0a020', '#303438']);
const BUS_COLORS = palette(['#c8372d', '#e8e9ea', '#1f6aa8', '#3b8f5a']);
const TRAIN_COLORS = palette(['#c62f2a', '#e9ebec', '#1f5f9e', '#2f7d58']);
const HULLS = palette(['#1d2f45', '#7d2420', '#22262a', '#2a5b46', '#f4f5f6']);
const BALLOONS = palette(['#d8332a', '#e8862a', '#2a72c0', '#7a3fa0', '#2f9a62']);
const WHITE = [1, 1, 1];
const BLOCK = 88;
const ROAD = { highway: { speed: 29, gap: 85, lane: [2, 5.3], big: 0.24 }, road: { speed: 21, gap: 190, lane: [2.1], big: 0.13 }, minor: { speed: 14, gap: 430, lane: [1.5], big: 0.06 } };

/** A polyline with distances, for "where is the point s metres along". */
class Track {
  constructor(points) {
    this.p = points;
    this.s = new Float64Array(points.length);
    for (let i = 1; i < points.length; i++) this.s[i] = this.s[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z);
    this.length = this.s[points.length - 1];
  }

  at(s, out) {
    let a = 0; let b = this.p.length - 1;
    while (b - a > 1) { const m = (a + b) >> 1; if (this.s[m] <= s) a = m; else b = m; }
    const t = Math.max(0, Math.min(1, (s - this.s[a]) / (this.s[b] - this.s[a] || 1)));
    const p = this.p[a]; const q = this.p[b];
    out.x = p.x + (q.x - p.x) * t; out.z = p.z + (q.z - p.z) * t;
    // Turn smoothly from one segment to the next.
    const dir = (u, v) => { const l = Math.hypot(v.x - u.x, v.z - u.z) || 1; return [(v.x - u.x) / l, (v.z - u.z) / l]; };
    const d0 = dir(this.p[Math.max(0, a - 1)], q); const d1 = dir(p, this.p[Math.min(this.p.length - 1, b + 1)]);
    const dx = d0[0] + (d1[0] - d0[0]) * t; const dz = d0[1] + (d1[1] - d0[1]) * t; const l = Math.hypot(dx, dz) || 1;
    out.dx = dx / l; out.dz = dz / l;
    return out;
  }

  /** Stretches [from, to] of the track within `r` metres of (x, z). */
  near(x, z, r, out) {
    out.length = 0;
    for (let i = 0; i < this.p.length - 1; i++) {
      const a = this.p[i]; const b = this.p[i + 1];
      const len = this.s[i + 1] - this.s[i] || 1;
      const t = Math.max(0, Math.min(1, ((x - a.x) * (b.x - a.x) + (z - a.z) * (b.z - a.z)) / (len * len)));
      if (Math.hypot(a.x + (b.x - a.x) * t - x, a.z + (b.z - a.z) * t - z) > r) continue;
      const last = out[out.length - 1];
      if (last && last[1] === this.s[i]) last[1] = this.s[i + 1]; else out.push([this.s[i], this.s[i + 1]]);
    }
    return out;
  }
}

const LIGHT_VERT = /* glsl */ `
attribute vec4 aL; varying vec3 vL; varying float vF; uniform float uPx;
#include <common>
#include <logdepthbuf_pars_vertex>
void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); vL = aL.rgb; gl_Position = projectionMatrix * mv; float d = -mv.z; float s = aL.a * uPx / d; gl_PointSize = clamp(s, 1.8, 40.0); vF = min(1.0, s / 1.8);
#include <logdepthbuf_vertex>
}`;
const LIGHT_FRAG = /* glsl */ `
varying vec3 vL; varying float vF; uniform float uGain;
#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
#include <logdepthbuf_fragment>
float r = length(gl_PointCoord - 0.5) * 2.0; float a = exp(-r * r * 5.0) - 0.006; if (a <= 0.0) discard; gl_FragColor = vec4(vL * a * uGain * max(vF, 0.12), 1.0); }`;

/** Glowing points refilled every frame (vehicle and ship lights). */
class Lights {
  constructor(cap, parent) {
    this.cap = cap;
    const g = new THREE.BufferGeometry();
    this.pos = new THREE.BufferAttribute(new Float32Array(cap * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.col = new THREE.BufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.pos); g.setAttribute('aL', this.col);
    this.mat = new THREE.ShaderMaterial({ uniforms: { uPx: { value: 900 }, uGain: { value: 1 } }, vertexShader: LIGHT_VERT, fragmentShader: LIGHT_FRAG, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
    this.points.userData.noShadow = true;
    parent.add(this.points);
    this.n = 0;
  }

  add(x, y, z, r, g, b, size) {
    if (this.n >= this.cap) return;
    this.pos.array.set([x, y, z], this.n * 3); this.col.array.set([r, g, b, size], this.n * 4); this.n++;
  }

  end(gain) {
    this.points.visible = gain > 0.02 && this.n > 0;
    this.points.geometry.setDrawRange(0, this.n);
    this.mat.uniforms.uGain.value = gain;
    if (this.points.visible) { this.pos.needsUpdate = true; this.col.needsUpdate = true; }
    this.n = 0;
  }
}

const WAKE_VERT = /* glsl */ `
attribute vec4 iW; attribute vec3 iV; varying vec2 vQ; varying float vA; varying vec3 vP; varying float vLen;
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  // iW: x, z, heading, length of the wake; iV: water level, half width at the stern, strength
  float c = cos(iW.z); float s = sin(iW.z);
  float w = iV.y * (1.0 + position.y * 5.0);
  vec2 f = vec2(s, -c); vec2 r = vec2(c, s);
  vec2 q = iW.xy - f * position.y * iW.w + r * position.x * w;
  vQ = position.xy; vA = iV.z; vLen = iW.w;
  vP = vec3(q.x, iV.x + 0.05, q.y);
  gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
  #include <logdepthbuf_vertex>
}`;
const WAKE_FRAG = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
${ATMO_GLSL}
varying vec2 vQ; varying float vA; varying vec3 vP; varying float vLen; uniform float uLight; uniform float uTime;
float h(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float n(vec2 p){ vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
void main() {
  #include <logdepthbuf_fragment>
  float t = vQ.y; float x = abs(vQ.x);
  float churn = smoothstep(0.32, 0.0, x * (1.0 + 2.5 * t)) * exp(-t * 3.2);         // white water behind the stern
  float arm = smoothstep(0.2, 0.0, abs(x - 0.86)) * exp(-t * 2.4) * 0.6;             // the two bow waves
  float f = n(vP.xz * 0.55 + uTime * 0.3) * 0.65 + n(vP.xz * 1.9) * 0.35;
  float a = (churn * (0.45 + 0.75 * f) + arm * smoothstep(0.3, 0.7, f)) * vA * smoothstep(1.0, 0.75, t);
  vec3 off = vP - cameraPosition; float d = length(off);
  gl_FragColor = vec4(atmoApply(vec3(0.86, 0.9, 0.92) * (0.18 + 0.85 * uLight), d, off / d, cameraPosition.y, vP.y), clamp(a, 0.0, 0.9));
}`;

class Wakes {
  constructor(cap, parent) {
    this.cap = cap; this.n = 0;
    const g = new THREE.InstancedBufferGeometry();
    const p = []; const idx = [];
    for (let j = 0; j <= 6; j++) for (let i = 0; i <= 2; i++) p.push(i - 1, (j / 6) ** 1.5, 0);
    for (let j = 0; j < 6; j++) for (let i = 0; i < 2; i++) { const a = j * 3 + i; idx.push(a, a + 1, a + 3, a + 1, a + 4, a + 3); }
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setIndex(idx);
    this.a = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.b = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iW', this.a); g.setAttribute('iV', this.b);
    const frag = { fragmentShader: WAKE_FRAG };
    depthBias(frag, 0.004);
    this.mat = new THREE.ShaderMaterial({ uniforms: { ...atmosphere.uniforms, uLight: { value: 1 }, uTime: { value: 0 } }, vertexShader: WAKE_VERT, fragmentShader: frag.fragmentShader, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    // Keep the water's reflectivity, which the renderer stores in the alpha channel.
    Object.assign(this.mat, { blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor });
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 2; this.mesh.userData.noShadow = true;
    parent.add(this.mesh);
  }

  add(x, y, z, yaw, len, half, power) { if (this.n < this.cap) { this.a.array.set([x, z, yaw, len], this.n * 4); this.b.array.set([y, half, power], this.n * 3); this.n++; } }
  end(t, light) {
    this.mesh.geometry.instanceCount = this.n; this.mesh.visible = this.n > 0;
    this.a.needsUpdate = this.b.needsUpdate = true; this.mat.uniforms.uTime.value = t; this.mat.uniforms.uLight.value = light; this.n = 0;
  }
}

/** Flapping birds: one instanced mesh, animated in the vertex shader. */
function birdMesh(cap) {
  const g = new THREE.InstancedBufferGeometry();
  // body (4) + two wings of two panels; w: how much the wing beat moves the vertex
  const v = [[0, 0, -0.55, 0], [0.09, 0, 0.1, 0], [-0.09, 0, 0.1, 0], [0, 0, 0.6, 0], [0.62, 0.05, -0.12, 1], [0.58, 0.05, 0.16, 1], [1.25, 0, 0.18, 2], [-0.62, 0.05, -0.12, 1], [-0.58, 0.05, 0.16, 1], [-1.25, 0, 0.18, 2], [0.05, 0, -0.25, 0], [-0.05, 0, -0.25, 0]];
  g.setAttribute('position', new THREE.Float32BufferAttribute(v.flatMap((p) => p.slice(0, 3)), 3));
  g.setAttribute('aF', new THREE.Float32BufferAttribute(v.map((p) => p[3]), 1));
  g.setIndex([0, 2, 1, 1, 2, 3, 10, 1, 4, 1, 5, 4, 4, 5, 6, 11, 7, 2, 2, 7, 8, 7, 9, 8]);
  const at = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
  const yw = new THREE.InstancedBufferAttribute(new Float32Array(cap * 2), 2).setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('iP', at); g.setAttribute('iY', yw);
  const mat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide, uniforms: { ...atmosphere.uniforms, uTime: { value: 0 }, uLight: { value: 1 }, uTint: { value: new THREE.Color('#2a2826') } },
    vertexShader: /* glsl */ `attribute float aF; attribute vec4 iP; attribute vec2 iY; uniform float uTime; varying vec3 vP; varying float vS;
#include <common>
#include <logdepthbuf_pars_vertex>
void main() { vec3 p = position; float glide = smoothstep(0.2, 0.5, sin(uTime * 0.6 + iP.w * 9.0)); p.y += sin(uTime * 8.5 + iP.w * 40.0) * 0.32 * aF * (1.0 - glide * 0.85) + 0.1 * aF * glide; p.xy = mat2(cos(iY.y), sin(iY.y), -sin(iY.y), cos(iY.y)) * p.xy;
float c = cos(iY.x); float s = sin(iY.x); vP = iP.xyz + vec3(c * p.x - s * p.z, p.y, s * p.x + c * p.z); vS = aF; gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
#include <logdepthbuf_vertex>
}`,
    fragmentShader: /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
${ATMO_GLSL}
varying vec3 vP; varying float vS; uniform float uLight; uniform vec3 uTint;
void main() {
#include <logdepthbuf_fragment>
vec3 o = vP - cameraPosition; float d = length(o); vec3 c = mix(uTint, uTint * 0.35, smoothstep(1.4, 2.0, vS)) * (0.12 + 0.9 * uLight); gl_FragColor = vec4(atmoApply(c, d, o / d, cameraPosition.y, vP.y), 1.0); }`,
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.frustumCulled = false; mesh.userData.noShadow = true;
  return { mesh, at, yw, mat };
}

export class WorldLife {
  constructor(scene, map, zones, terrain, opts = {}) {
    this.map = map; this.zones = zones; this.terrain = terrain;
    this.clear = makeClearance(map);
    this.opts = { traffic: 1, boats: 1, wildlife: true, ...opts };
    this.group = new THREE.Group();
    scene.add(this.group);
    this.t = 1000;
    this.roads = map.roads.map((r, i) => ({ track: new Track(r.points), type: ROAD[r.type] ?? ROAD.road, seed: i * 7 + 3, spans: [], profile: new Map() }));
    this.rails = (map.rails ?? []).map((r) => ({ track: new Track(r.points), spans: [], profile: new Map() }));
    this.fleets = {
      car: new Fleet('car', 900, this.group), van: new Fleet('van', 260, this.group), truck: new Fleet('truck', 200, this.group), bus: new Fleet('bus', 80, this.group),
      loco: new Fleet('loco', 24, this.group), coach: new Fleet('coach', 90, this.group),
      cargo: new Fleet('cargo', 10, this.group), ferry: new Fleet('ferry', 10, this.group), yacht: new Fleet('yacht', 60, this.group), fishing: new Fleet('fishing', 40, this.group), sail: new Fleet('sail', 90, this.group),
      balloon: new Fleet('balloon', 12, this.group),
    };
    this.lights = new Lights(3200, this.group);
    this.wakes = new Wakes(160, this.group);
    this.birds = birdMesh(8 * 16);
    if (map.cfg.biome === 'coast') this.birds.mat.uniforms.uTint.value.set('#d9dcdd'); // gulls
    this.group.add(this.birds.mesh);
    this.flocks = Array.from({ length: 8 }, (_, i) => ({ i, x: 1e9, z: 0, y: 0 }));
    this.blocks = new Map();
    this.scan = { x: 1e9, z: 1e9 };
    this.info = {};
    this.boats = this.#planBoats();
    this.balloons = this.#planBalloons();
  }

  setOptions(o) { Object.assign(this.opts, o); this.scan.x = 1e9; }

  #rnd(i, k) { return rnd2(i, k, this.map.cfg.seed + 640); }

  // ---- plans made once ----------------------------------------------------------------------------

  #planBoats() {
    const { map } = this;
    const list = [];
    const loop = (pts) => { const c = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(p.x, 0, p.z)), true); const n = Math.max(24, Math.round(c.getLength() / 120)); return new Track(c.getSpacedPoints(n).map((v) => ({ x: v.x, z: v.z }))); };
    if (map.cfg.biome !== 'snow') map.lakes.forEach((l, li) => {
      if (l.radius < 260) return;
      const n = Math.min(12, Math.round(l.radius / 130));
      for (let i = 0; i < n; i++) {
        const k = 0.25 + 0.5 * this.#rnd(li * 31 + i, 1); const pts = [];
        for (let a = 0; a < 10; a++) { const th = (a / 10) * 6.2832; const r = l.radius * lakeFactor(l, th) * Math.min(0.82, k * (0.75 + 0.5 * this.#rnd(li * 97 + i * 13 + a, 2))); pts.push({ x: l.x + Math.cos(th) * r, z: l.z + Math.sin(th) * r }); }
        const kind = this.#rnd(li + i * 5, 3) < 0.62 ? 'sail' : this.#rnd(li + i, 4) < 0.6 ? 'yacht' : 'fishing';
        list.push({ kind, y: l.level, track: loop(pts), dir: i % 2 ? 1 : -1, off: this.#rnd(li, i + 9), rank: i / n });
      }
    });
    const shore = map.hf.shore;
    if (shore) {
      const H = MAP_HALF * 0.92;
      const want = { cargo: [7, 900, 2600, 5200], ferry: [5, 500, 1500, 3800], yacht: [34, 170, 260, 1100], fishing: [24, 200, 250, 900], sail: [60, 140, 220, 800] };
      const homes = map.infra.ports;
      let id = 0;
      for (const [kind, [n, clearance, r0, r1]] of Object.entries(want)) {
        for (let tries = 0, got = 0; tries < n * 60 && got < n; tries++) {
          id++;
          // Small boats gather around the harbours and towns.
          const home = clearance < 400 && homes.length && this.#rnd(id, 11) < 0.75 ? homes[Math.floor(this.#rnd(id, 12) * homes.length)] : null;
          const cx = home ? home.x + (this.#rnd(id, 13) - 0.5) * 5000 : (this.#rnd(id, 13) * 2 - 1) * H;
          const cz = home ? home.z + (this.#rnd(id, 14) - 0.5) * 5000 : (this.#rnd(id, 14) * 2 - 1) * H;
          if (shore(cx, cz) > -clearance) continue;
          const pts = [];
          for (let a = 0; a < 9; a++) {
            const th = (a / 9) * 6.2832; let r = r0 + (r1 - r0) * this.#rnd(id * 9 + a, 15);
            while (r > r0 * 0.25 && !clearLine(shore, cx, cz, th, r, clearance)) r *= 0.8;
            pts.push({ x: cx + Math.cos(th) * r, z: cz + Math.sin(th) * r });
          }
          const track = loop(pts);
          if (track.p.some((p) => shore(p.x, p.z) > -clearance * 0.45)) continue;
          list.push({ kind, y: map.cfg.sea, track, dir: id % 2 ? 1 : -1, off: this.#rnd(id, 16), rank: got / n });
          got++;
        }
      }
    }
    const SPEED = { cargo: 8, ferry: 10, yacht: 9, fishing: 5, sail: 3.6 };
    list.forEach((b, i) => { b.speed = SPEED[b.kind] * (0.8 + 0.4 * this.#rnd(i, 17)); b.color = b.kind === 'sail' || b.kind === 'yacht' ? (this.#rnd(i, 18) < 0.75 ? WHITE : HULLS[i % 5]) : b.kind === 'ferry' ? WHITE : HULLS[Math.floor(this.#rnd(i, 19) * 4)]; });
    return list;
  }

  #planBalloons() {
    const { map } = this;
    if (map.cfg.biome === 'snow') return [];
    const out = [];
    for (let i = 0; i < 60 && out.length < 9; i++) {
      const c = map.cities[Math.floor(this.#rnd(i, 30) * map.cities.length)];
      const a = this.#rnd(i, 31) * 6.28; const r = c.radius + 900 + 2200 * this.#rnd(i, 32);
      const x = c.x + Math.cos(a) * r; const z = c.z + Math.sin(a) * r;
      if (Math.abs(x) > MAP_HALF * 0.85 || Math.abs(z) > MAP_HALF * 0.85 || map.airports.some((p) => Math.hypot(p.x - x, p.z - z) < 3800)) continue;
      if ((map.hf.shore?.(x, z) ?? 1e9) < 200) continue;
      out.push({ x, z, g: map.hf.height(x, z), h: 180 + 420 * this.#rnd(i, 33), color: BALLOONS[i % BALLOONS.length], ph: i * 1.7 });
    }
    return out;
  }

  // ---- per frame ----------------------------------------------------------------------------------

  /** Can vehicles use the city street block at (bx, bz)? */
  #urban(bx, bz) {
    const key = bx * 100003 + bz;
    let v = this.blocks.get(key);
    if (v === undefined) {
      const x = (bx + 0.5) * BLOCK; const z = (bz + 0.5) * BLOCK;
      const o = {};
      this.zones.sample(x, z, this.map.hf.height(x, z), 0.02, o);
      v = o.urban > 0.16 && !this.clear.airport(x, z, 90) && this.clear.waterDist(x, z) > 90 ? o.urban : 0;
      this.blocks.set(key, v);
    }
    return v;
  }

  /** Height of the road at distance s: exact near the camera, from a remembered profile farther away. */
  #roadY(r, s, x, z, near) {
    if (near) return roadHeight(this.map, x, z, this.terrain.groundAt(x, z), this.info);
    const k = Math.floor(s / 30); const f = s / 30 - k;
    const get = (i) => { let y = r.profile.get(i); if (y === undefined) { const p = r.track.at(Math.min(r.track.length, i * 30), _b); y = roadHeight(this.map, p.x, p.z, this.map.hf.height(p.x, p.z), this.info); r.profile.set(i, y); } return y; };
    const a = get(k); return a + (get(k + 1) - a) * f;
  }

  #vehicle(x, y, z, dx, dz, pitch, h, big, d, night, lightsOn) {
    const yaw = Math.atan2(dx, -dz);
    const F = this.fleets;
    const c = CAR_COLORS[Math.floor(h * 997) % CAR_COLORS.length];
    let half = 2.2;
    if (h < big * 0.75) { F.truck.add(x, y, z, yaw, TRUCK_COLORS[Math.floor(h * 991) % TRUCK_COLORS.length], pitch); half = 7.4; }
    else if (h < big) { F.bus.add(x, y, z, yaw, BUS_COLORS[Math.floor(h * 991) % BUS_COLORS.length], pitch); half = 5.9; }
    else if (h < big + 0.15) { F.van.add(x, y, z, yaw, c, pitch); half = 2.8; } else F.car.add(x, y, z, yaw, c, pitch);
    if (!lightsOn) return;
    // Head lights are seen from ahead, tail lights from behind.
    const cx = (this.cam.x - x) * dx + (this.cam.z - z) * dz;
    const front = cx > 0; const f = front ? half : -half;
    const px = x + dx * f; const pz = z + dz * f; const k = Math.min(1, Math.abs(cx) / (d + 1) * 1.6 + 0.15);
    const sep = d < 500 ? 0.65 : 0;
    for (const s of sep ? [-sep, sep] : [0]) {
      if (front) this.lights.add(px - dz * s, y + 0.75, pz + dx * s, 1.9 * k, 1.7 * k, 1.35 * k, d < 500 ? 1.1 : 1.9);
      else this.lights.add(px - dz * s, y + 0.8, pz + dx * s, 1.1 * k, 0.05, 0.03, d < 500 ? 0.7 : 1.4);
    }
  }

  #traffic(cam, night, lightsOn) {
    const q = this.opts.traffic;
    if (q <= 0) return;
    const R = 2200 + 500 * Math.min(2, q);
    const high = cam.y - this.ground;
    if (high > R) return;
    if (Math.hypot(cam.x - this.scan.x, cam.z - this.scan.z) > 160) {
      this.scan.x = cam.x; this.scan.z = cam.z;
      for (const r of this.roads) r.track.near(cam.x, cam.z, R + 200, r.spans);
    }
    const out = _a;
    const busy = night > 0.6 ? 0.55 : 1;
    for (const r of this.roads) {
      if (!r.spans.length) continue;
      const T = r.type;
      const gap = T.gap / q / busy;
      for (const dir of [1, -1]) T.lane.forEach((lane, li) => {
        const v = T.speed * (li ? 0.82 : 1);
        const shift = (dir * v * this.t) % (gap * 65536);
        for (const [a, b] of r.spans) {
          for (let k = Math.ceil((a - shift) / gap); k * gap + shift <= b; k++) {
            const h = rnd2(k & 65535, r.seed + li * 5 + dir, 5);
            if (h > 0.8) continue; // gaps in the stream
            const s = k * gap + shift + (h * 7.3 % 1 - 0.5) * gap * 0.7;
            if (s < 14 || s > r.track.length - 14) continue;
            r.track.at(s, out);
            const d = Math.hypot(out.x - cam.x, out.z - cam.z, high);
            if (d > R) continue;
            if (this.lakes.some((l) => lakeD(l, out.x - l.x, out.z - l.z) < 1.1)) continue;
            const near = d < 420;
            const y = this.#roadY(r, s, out.x, out.z, near) + 0.04;
            let pitch = 0;
            if (d < 900) { const p = r.track.at(Math.min(r.track.length, s + 9), _c); pitch = Math.atan2(this.#roadY(r, s + 9, p.x, p.z, near) + 0.04 - y, 9) * dir; }
            const dx = out.dx * dir; const dz = out.dz * dir;
            const off = lane;
            this.#vehicle(out.x - dz * off, y, out.z + dx * off, dx, dz, pitch, (h / 0.8), T.big, d, night, lightsOn);
          }
        }
      });
    }
    // City streets: the same idea on the 88 m street grid.
    const Rc = Math.min(R, 1500);
    if (high > Rc || !this.map.cities.some((c) => Math.hypot(c.x - cam.x, c.z - cam.z) < c.radius + Rc)) return;
    for (const axis of [0, 1]) {
      const u0 = axis ? cam.x : cam.z; const w0 = axis ? cam.z : cam.x; // u: across the street, w: along it
      for (let n = Math.ceil((u0 - Rc) / BLOCK); n * BLOCK <= u0 + Rc; n++) {
        const main = ((n % 4) + 4) % 4 === 0;
        const gap = (main ? 75 : 190) / q / busy; const v = main ? 13 : 8.5;
        const span = Math.sqrt(Math.max(0, Rc * Rc - (n * BLOCK - u0) ** 2));
        for (const dir of [1, -1]) {
          const shift = (dir * v * this.t) % (gap * 65536);
          for (let k = Math.ceil((w0 - span - shift) / gap); k * gap + shift <= w0 + span; k++) {
            const h = rnd2(k & 65535, n * 3 + dir + axis * 7919, 6);
            if (h > 0.75) continue;
            const w = k * gap + shift + (h * 9.1 % 1 - 0.5) * gap * 0.6;
            const b = Math.floor(w / BLOCK);
            const dens = axis ? Math.min(this.#urban(n, b), this.#urban(n - 1, b)) : Math.min(this.#urban(b, n), this.#urban(b, n - 1));
            if (dens <= 0 || h / 0.75 > dens * 1.6) continue;
            const dx = axis ? 0 : dir; const dz = axis ? dir : 0;
            const off = main ? 2.6 : 1.9;
            const x = (axis ? n * BLOCK : w) - dz * off; const z = (axis ? w : n * BLOCK) + dx * off;
            const d = Math.hypot(x - cam.x, z - cam.z, high);
            if (d > Rc) continue;
            const y = this.terrain.groundAt(x, z);
            const pitch = d < 500 ? Math.atan2(this.terrain.groundAt(x + dx * 8, z + dz * 8) - y, 8) : 0;
            this.#vehicle(x, y + 0.03, z, dx, dz, pitch, (h * 3.7) % 1, main ? 0.09 : 0.03, d, night, lightsOn);
          }
        }
      }
    }
  }

  #trains(cam, night) {
    if (this.opts.traffic <= 0) return;
    this.rails.forEach((r, ri) => {
      const L = r.track.length;
      if (L < 1500) return;
      const cars = 7; const pitchLen = 24.2; const run = L - cars * pitchLen - 60;
      const n = Math.max(1, Math.round((L / 14000) * Math.min(1.5, this.opts.traffic)));
      for (let i = 0; i < n; i++) {
        // There and back again, slowing into the end stations.
        const T = run / 38; const ph = ((this.t / T + this.#rnd(ri, i + 60) * 2) % 2 + 2) % 2;
        const dir = ph < 1 ? 1 : -1; const u = ph < 1 ? ph : 2 - ph;
        const lo = 30 + run * (u - Math.sin(u * 6.2832) / 6.2832 * 0.55);
        const mid = r.track.at(lo + cars * 12, _a);
        const d = Math.hypot(mid.x - cam.x, mid.z - cam.z);
        if (d > 7000) continue;
        const color = TRAIN_COLORS[(ri + i) % TRAIN_COLORS.length];
        for (let c = 0; c < cars; c++) {
          const s = lo + c * pitchLen;
          const p = r.track.at(s, _a);
          const px = p.x; const pz = p.z; const yaw = Math.atan2(p.dx, -p.dz);
          const y0 = this.#roadY(r, s, px, pz, false); const q = r.track.at(s + 10, _c); const y1 = this.#roadY(r, s + 10, q.x, q.z, false);
          const pitch = Math.atan2(y1 - y0, 10);
          const y = Math.max(y0, this.terrain.groundAt(px, pz) + 0.1);
          if (c === 0) this.fleets.loco.add(px, y, pz, yaw + Math.PI, color, -pitch);
          else if (c === cars - 1) this.fleets.loco.add(px, y, pz, yaw, color, pitch);
          else this.fleets.coach.add(px, y, pz, yaw, color, pitch);
          if (night > 0.05) { const e = c === (dir > 0 ? cars - 1 : 0); if (e) this.lights.add(px + p.dx * dir * 12, y + 1.8, pz + p.dz * dir * 12, 2.4, 2.2, 1.8, 2.2); if (d < 2500) for (const o of [-7, 0, 7]) this.lights.add(px + p.dx * o, y + 2.7, pz + p.dz * o, 0.5, 0.4, 0.25, 2.6); }
        }
      }
    });
  }

  #sail(cam, night, wind) {
    const q = this.opts.boats;
    if (q <= 0) return;
    const chop = Math.min(1, 0.25 + Math.hypot(wind.x, wind.z) / 14);
    this.boats.forEach((b, i) => {
      if (b.rank >= q * 0.5) return; // 200% shows them all
      const big = b.kind === 'cargo' || b.kind === 'ferry';
      const L = b.track.length;
      const s = (((b.off * L + b.dir * b.speed * this.t) % L) + L) % L;
      const p = b.track.at(s, _a);
      const d = Math.hypot(p.x - cam.x, p.z - cam.z);
      if (d > (big ? 20000 : 6500)) return;
      const yaw = Math.atan2(p.dx * b.dir, -p.dz * b.dir);
      const ph = this.t * (big ? 0.35 : 1.1) + i * 2.1;
      const rock = (big ? 0.006 : 0.045) * chop;
      const heel = b.kind === 'sail' ? 0.16 * chop : 0;
      this.fleets[b.kind].add(p.x, b.y + (big ? 0 : Math.sin(ph) * 0.12 * chop), p.z, yaw, b.color, Math.sin(ph * 0.8) * rock, Math.sin(ph) * rock + heel);
      const len = { cargo: 95, ferry: 55, yacht: 10, fishing: 7, sail: 5.5 }[b.kind];
      const wake = { cargo: [620, 17, 0.6], ferry: [480, 13, 0.95], yacht: [130, 3.6, 1], fishing: [70, 2.8, 0.7], sail: [40, 1.8, 0.45] }[b.kind];
      if (d < (big ? 12000 : 3500)) this.wakes.add(p.x - Math.sin(yaw) * len * 0.7, b.y, p.z + Math.cos(yaw) * len * 0.7, yaw, ...wake);
      if (night > 0.05) { this.lights.add(p.x, b.y + (big ? 38 : b.kind === 'sail' ? 16 : 6), p.z, 1.6, 1.6, 1.5, big ? 5 : 1.4); if (big) for (let k = -2; k <= 2; k++) this.lights.add(p.x + p.dx * k * len * 0.3, b.y + 13, p.z + p.dz * k * len * 0.3, 0.9, 0.7, 0.4, 5); }
    });
  }

  #wildlife(cam, light, wind) {
    const on = this.opts.wildlife;
    this.birds.mesh.visible = on && light > 0.12;
    const speed = Math.hypot(wind.x, wind.z);
    if (on && light > 0.2 && speed < 8) for (const b of this.balloons) {
      const x = b.x + Math.sin(this.t * 0.0021 + b.ph) * 700; const z = b.z + Math.cos(this.t * 0.0017 + b.ph) * 700;
      if (Math.hypot(x - cam.x, z - cam.z) < 14000) this.fleets.balloon.add(x, b.g + b.h + Math.sin(this.t * 0.03 + b.ph) * 40, z, b.ph + this.t * 0.01, b.color);
    }
    if (!this.birds.mesh.visible) return;
    let n = 0;
    for (const f of this.flocks) {
      if (Math.hypot(f.x - cam.x, f.z - cam.z) > 2600) {
        // Resettle somewhere ahead, away from runways.
        f.i += 8;
        const a = this.#rnd(f.i, 71) * 6.28; const r = 900 + 1500 * this.#rnd(f.i, 72);
        f.x = cam.x + Math.cos(a) * r; f.z = cam.z + Math.sin(a) * r;
        f.y = Math.max(this.map.hf.height(f.x, f.z), this.map.cfg.sea ?? -1e9) + 35 + 110 * this.#rnd(f.i, 73);
        f.hide = this.map.airports.some((p) => Math.hypot(p.x - f.x, p.z - f.z) < 1800);
      }
      if (f.hide || cam.y - f.y > 1500) continue;
      const count = 7 + Math.floor(9 * this.#rnd(f.i, 74)); const rad = 70 + 90 * this.#rnd(f.i, 75); const w = 11 / rad;
      const a = this.t * w + f.i;
      for (let k = 0; k < count; k++) {
        // A loose V that follows the leader round.
        const row = Math.ceil(k / 2); const side = k % 2 ? 1 : -1;
        const ang = a - (row * 2.6) / rad; const rr = rad + side * row * 1.7 + Math.sin(this.t * 0.7 + k * 1.9) * 0.8;
        this.birds.at.array.set([f.x + Math.cos(ang) * rr, f.y + Math.sin(this.t * 0.23 + f.i) * 9 + Math.sin(this.t * 0.9 + k) * 0.6, f.z + Math.sin(ang) * rr, ((k * 0.37 + f.i * 0.13) % 1)], n * 4);
        this.birds.yw.array.set([ang + Math.PI, 0.25], n * 2);
        n++;
      }
    }
    this.birds.mesh.geometry.instanceCount = n;
    this.birds.at.needsUpdate = this.birds.yw.needsUpdate = true;
    this.birds.mat.uniforms.uTime.value = this.t; this.birds.mat.uniforms.uLight.value = light;
  }

  /** `light`: daylight 0..1, `night`: 0 day .. 1 night, `px`: pixels per radian of the view. */
  update(dt, cam, wind, light, night, px, dim = 0) {
    this.t += dt;
    this.cam = cam;
    this.ground = Math.max(this.map.hf.height(cam.x, cam.z), this.map.cfg.sea ?? -1e9);
    this.lakes = this.map.lakes.filter((l) => Math.hypot(l.x - cam.x, l.z - cam.z) < l.radius * 1.4 + 3500);
    for (const f of Object.values(this.fleets)) f.begin();
    const lamps = Math.max(night, dim);
    this.#traffic(cam, night, lamps > 0.05);
    this.#trains(cam, lamps);
    this.#sail(cam, lamps, wind);
    this.#wildlife(cam, light, wind);
    for (const f of Object.values(this.fleets)) f.end();
    this.lights.mat.uniforms.uPx.value = px;
    this.lights.end(lamps);
    this.wakes.end(this.t, light);
  }

  dispose() {
    this.group.removeFromParent();
    Object.values(this.fleets).forEach((f) => f.dispose());
    for (const o of [this.lights.points, this.wakes.mesh, this.birds.mesh]) { o.geometry.dispose(); o.material.dispose(); }
  }
}

const _a = {}; const _b = {}; const _c = {};

function clearLine(shore, x, z, th, r, clearance) {
  const n = Math.max(2, Math.ceil(r / 150));
  for (let i = 1; i <= n; i++) if (shore(x + Math.cos(th) * r * (i / n), z + Math.sin(th) * r * (i / n)) > -clearance) return false;
  return true;
}
