import * as THREE from 'three';
import { isa } from '../flight/atmosphere.js';

// Everything an aircraft leaves in the air: contrails, wing-tip vapour, the transonic vapour cone, tyre smoke, display
// smoke, rocket trails, flares, hover dust, parachutes and dropped parts.
// All smoke-like effects are one ring buffer of camera-facing quads. A particle is written once when it is born and the
// GPU moves, grows and fades it, so the cost per frame does not depend on how many are alive.

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const k = clamp((x - a) / (b - a), 0, 1); return k * k * (3 - 2 * k); };
const _p = new THREE.Vector3();
const _v = new THREE.Vector3();
const _d = new THREE.Vector3();
const _q = new THREE.Quaternion();
const X = new THREE.Vector3(1, 0, 0);
const BUDGET = { low: 500, medium: 1200, high: 2200, ultra: 3600 };

const vert = `
attribute vec4 aPos; attribute vec4 aVel; attribute vec4 aColor; attribute vec4 aSize;
uniform float uTime; uniform vec3 uWind;
varying vec2 vUv; varying vec4 vColor; varying float vGlow;
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  float age = uTime - aPos.w; float k = age / max(aVel.w, 0.001);
  vUv = position.xy;
  if (k < 0.0 || k >= 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vColor = vec4(0.0); vGlow = 0.0; return; }
  float drag = (1.0 - exp(-age * 1.6)) / 1.6;
  vec3 c = aPos.xyz + aVel.xyz * drag + uWind * age;
  float size = mix(aSize.x, aSize.y, sqrt(k));
  float a = aSize.w + age * 0.25; float cs = cos(a), sn = sin(a);
  vec4 mv = viewMatrix * vec4(c, 1.0);
  mv.xy += mat2(cs, sn, -sn, cs) * position.xy * size;
  float fade = smoothstep(0.0, min(0.06 * aVel.w, 0.05), age) * pow(1.0 - k, 1.3);
  float near = smoothstep(1.0, 9.0, -mv.z); // never fill the screen when flying through a puff
  float haze = exp(mv.z / 45000.0);
  vColor = vec4(aColor.rgb, aColor.a * fade * near * haze); vGlow = aSize.z;
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}`;
const frag = `
uniform vec3 uLight;
varying vec2 vUv; varying vec4 vColor; varying float vGlow;
#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
  #include <logdepthbuf_fragment>
  float r = length(vUv) * 2.0;
  if (r > 1.0) discard;
  float s = pow(1.0 - r, mix(1.1, 2.4, vGlow));
  vec3 col = mix(vColor.rgb * uLight, vColor.rgb * 3.0, vGlow);
  float a = vColor.a * s;
  gl_FragColor = vec4(col * a, a * (1.0 - vGlow));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

class Puffs {
  constructor(max) {
    this.max = max; this.n = 0; this.time = 0; this.dirty = false;
    const quad = new THREE.PlaneGeometry(1, 1);
    const g = this.geo = new THREE.InstancedBufferGeometry();
    g.index = quad.index; g.setAttribute('position', quad.attributes.position);
    this.a = ['aPos', 'aVel', 'aColor', 'aSize'].map((name) => {
      const at = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(name, at); return at;
    });
    for (let i = 0; i < max; i++) this.a[0].array[i * 4 + 3] = -1e6;
    g.instanceCount = max;
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uWind: { value: new THREE.Vector3() }, uLight: { value: new THREE.Color(1, 1, 1) } },
      vertexShader: vert, fragmentShader: frag, transparent: true, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    });
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 4; this.mesh.visible = false;
    this.last = -1e6;
  }

  add(p, v, life, s0, s1, r, g, b, alpha, glow = 0, age = 0) {
    const i = this.n * 4; this.n = (this.n + 1) % this.max;
    const [P, V, C, S] = this.a.map((x) => x.array);
    P[i] = p.x; P[i + 1] = p.y; P[i + 2] = p.z; P[i + 3] = this.time - age;
    V[i] = v.x; V[i + 1] = v.y; V[i + 2] = v.z; V[i + 3] = life;
    C[i] = r; C[i + 1] = g; C[i + 2] = b; C[i + 3] = alpha;
    S[i] = s0; S[i + 1] = s1; S[i + 2] = glow; S[i + 3] = Math.random() * 6.28;
    this.dirty = true; this.last = Math.max(this.last, this.time + life);
  }

  step(dt) {
    this.time += dt;
    this.mat.uniforms.uTime.value = this.time;
    this.mesh.visible = this.time < this.last;
    if (this.dirty) { for (const x of this.a) x.needsUpdate = true; this.dirty = false; }
  }

  clear() { for (let i = 0; i < this.max; i++) this.a[0].array[i * 4 + 3] = -1e6; this.a[0].needsUpdate = true; this.last = -1e6; }
}

const ribVert = `
attribute vec3 aTan; attribute vec4 aInfo;
varying vec2 vUv; varying float vA; varying float vS;
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  vec3 side = normalize(cross(aTan, cameraPosition - position) + vec3(1e-6));
  vec3 w = position + side * aInfo.x * aInfo.y;
  vec4 mv = viewMatrix * vec4(w, 1.0);
  vUv = vec2(aInfo.w, aInfo.x); vA = aInfo.z * exp(mv.z / 45000.0) * smoothstep(0.5, 6.0, -mv.z); vS = aInfo.y;
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}`;
const ribFrag = `
uniform vec3 uLight; varying vec2 vUv; varying float vA; varying float vS;
#include <common>
#include <logdepthbuf_pars_fragment>
float h(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float n(vec2 p) { vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1.0, 0.0)), f.x), mix(h(i + vec2(0.0, 1.0)), h(i + vec2(1.0, 1.0)), f.x), f.y); }
void main() {
  #include <logdepthbuf_fragment>
  float e = max(0.0, 1.0 - vUv.y * vUv.y); float s = max(vS, 0.4);
  float puff = 0.55 + 0.45 * n(vec2(vUv.x / s * 0.55, vUv.y * 1.6 + 3.0)) + 0.3 * n(vec2(vUv.x / s * 1.7, vUv.y * 3.0)) - 0.15;
  float a = vA * e * sqrt(e) * mix(1.0, puff, 0.85);
  gl_FragColor = vec4(uLight * a, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** Continuous trails behind fixed points of the aircraft (contrails, wing-tip vapour, smoke), all in one mesh. */
class Ribbons {
  constructor(count, len, uLight) {
    this.len = len; this.list = Array.from({ length: count }, () => ({ pts: [], used: 0 })); this.time = 0;
    const v = count * len * 2; const idx = [];
    for (let r = 0; r < count; r++) for (let i = 0; i < len - 1; i++) { const a = (r * len + i) * 2; idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); }
    const g = this.geo = new THREE.BufferGeometry();
    for (const [name, n] of [['position', 3], ['aTan', 3], ['aInfo', 4]]) g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(v * n), n).setUsage(THREE.DynamicDrawUsage));
    g.setIndex(idx);
    this.mat = new THREE.ShaderMaterial({ uniforms: { uLight }, vertexShader: ribVert, fragmentShader: ribFrag, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor });
    this.mesh = new THREE.Mesh(g, this.mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = 4; this.mesh.visible = false;
  }

  /** Extend trail `i` to world point p. alpha 0 leaves a gap; the trail lives `life` seconds, widening from w0 to w1. */
  feed(i, p, alpha, life, w0, w1, speed) {
    const r = this.list[i]; r.life = life; r.w0 = w0; r.w1 = w1;
    const last = r.pts.at(-1); const gap = Math.max(1.5, (speed * life) / (this.len - 4));
    if (!last && alpha < 0.01) return;
    const jump = last && Math.hypot(last.x - p.x, last.y - p.y, last.z - p.z) > 2500;
    if (jump) r.pts.length = 0;
    const prev = r.pts.at(-2);
    if (!last || jump || !prev || Math.hypot(prev.x - p.x, prev.y - p.y, prev.z - p.z) >= gap) {
      const s = last && !jump ? last.s : 0; r.pts.push({ x: p.x, y: p.y, z: p.z, t: this.time, a: alpha, s });
      if (r.pts.length > this.len) r.pts.shift();
    }
    const head = r.pts.at(-1); const q = r.pts.at(-2); head.x = p.x; head.y = p.y; head.z = p.z; head.t = this.time; head.a = alpha; if (q) head.s = q.s + Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z);
  }

  step(dt, wind) {
    this.time += dt;
    const P = this.geo.attributes.position.array; const T = this.geo.attributes.aTan.array; const I = this.geo.attributes.aInfo.array; let any = false;
    this.list.forEach((r, k) => {
      while (r.pts.length && this.time - r.pts[0].t > r.life) r.pts.shift();
      const base = k * this.len;
      for (let i = 0; i < this.len; i++) {
        const j = Math.min(i, r.pts.length - 1); const o = (base + i) * 2;
        if (j < 0 || i > j) { const src = Math.max(0, j); const q = r.pts[src]; for (let s = 0; s < 2; s++) { const v = o + s; P[v * 3] = q?.x ?? 0; P[v * 3 + 1] = q?.y ?? 0; P[v * 3 + 2] = q?.z ?? 0; I[v * 4 + 1] = 0; I[v * 4 + 2] = 0; } continue; }
        const q = r.pts[j]; const a = r.pts[Math.max(0, j - 1)]; const b = r.pts[Math.min(r.pts.length - 1, j + 1)];
        if (j < r.pts.length - 1) { q.x += wind.x * dt; q.y += wind.y * dt; q.z += wind.z * dt; }
        let tx = b.x - a.x; let ty = b.y - a.y; let tz = b.z - a.z; const l = Math.hypot(tx, ty, tz) || 1; tx /= l; ty /= l; tz /= l;
        const age = clamp((this.time - q.t) / r.life, 0, 1); const w = r.w0 + (r.w1 - r.w0) * Math.sqrt(age); const al = q.a * (1 - age) ** 1.2 * Math.min(1, j / 3);
        if (al > 0.004) any = true;
        for (let s = 0; s < 2; s++) { const v = o + s; P[v * 3] = q.x; P[v * 3 + 1] = q.y; P[v * 3 + 2] = q.z; T[v * 3] = tx; T[v * 3 + 1] = ty; T[v * 3 + 2] = tz; I[v * 4] = s ? 1 : -1; I[v * 4 + 1] = w; I[v * 4 + 2] = al; I[v * 4 + 3] = q.s; }
      }
    });
    this.mesh.visible = any;
    if (any) for (const n of ['position', 'aTan', 'aInfo']) this.geo.attributes[n].needsUpdate = true;
  }

  clear() { for (const r of this.list) r.pts.length = 0; this.mesh.visible = false; }
}

/** A parachute canopy opening along -X (the drag direction), lines meeting at the origin. */
function chuteMesh(radius, colors, lines, ringSlot = true) {
  const g = new THREE.Group();
  const gores = 20; const rows = 8; const pos = []; const col = []; const idx = [];
  const c = new THREE.Color();
  for (let i = 0; i < gores; i++) {
    const base = pos.length / 3;
    c.set(colors[i % colors.length]);
    for (let r = 0; r <= rows; r++) {
      const k = 0.08 + 0.92 * (r / rows); const a = k * Math.PI * 0.52;
      for (let s = 0; s <= 2; s++) {
        const th = ((i + s / 2) / gores) * Math.PI * 2; const puff = 1 + (s === 1 ? 0.06 : 0);
        pos.push(-lines - Math.cos(a) * radius * 0.7 * puff, Math.sin(a) * radius * Math.cos(th) * puff, Math.sin(a) * radius * Math.sin(th) * puff);
        const dim = ringSlot && r === 5 ? 0.35 : 1; col.push(c.r * dim, c.g * dim, c.b * dim);
      }
      if (r) for (let s = 0; s < 2; s++) { const o = base + r * 3 + s; idx.push(o - 3, o, o + 1, o - 3, o + 1, o - 2); }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); geo.setIndex(idx); geo.computeVertexNormals();
  const cloth = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, side: THREE.DoubleSide, emissive: 0x222222 }));
  const lp = [];
  for (let i = 0; i < gores; i += 1) { const th = (i / gores) * Math.PI * 2; lp.push(0, 0, 0, -lines + radius * 0.04, Math.cos(th) * radius, Math.sin(th) * radius); }
  const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(lp, 3));
  g.add(cloth, new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0xd8d8d0, transparent: true, opacity: 0.7 })));
  return g;
}

/** The disc of cloud that forms around an aircraft close to the speed of sound. */
function vapourCone(length, span) {
  const r = Math.min(span * 0.5, length * 0.3); const pts = [];
  for (let i = 0; i <= 12; i++) { const k = i / 12; pts.push(new THREE.Vector2(r * (0.16 + 0.95 * k ** 0.7), -length * 0.2 * k)); }
  const geo = new THREE.LatheGeometry(pts, 40).rotateZ(-Math.PI / 2);
  const mat = new THREE.ShaderMaterial({
    uniforms: { uK: { value: 0 }, uTime: { value: 0 }, uLight: { value: new THREE.Color(1, 1, 1) } },
    vertexShader: `varying vec2 vUv; varying vec3 vN; varying vec3 vV;
#include <common>
#include <logdepthbuf_pars_vertex>
void main(){ vUv = uv; vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv;
#include <logdepthbuf_vertex>
}`,
    fragmentShader: `uniform float uK; uniform float uTime; uniform vec3 uLight; varying vec2 vUv; varying vec3 vN; varying vec3 vV;
#include <common>
#include <logdepthbuf_pars_fragment>
void main(){
#include <logdepthbuf_fragment>
 float rim = 1.0 - abs(dot(normalize(vN), normalize(vV)));
 float n = 0.75 + 0.25 * sin(vUv.x * 60.0 + uTime * 40.0) * sin(vUv.x * 23.0 - uTime * 17.0);
 float a = uK * smoothstep(0.0, 0.7, vUv.y) * smoothstep(1.0, 0.82, vUv.y) * (0.25 + 0.75 * rim) * n;
 gl_FragColor = vec4(uLight * a, a);
#include <tonemapping_fragment>
#include <colorspace_fragment>
}`,
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
  });
  const m = new THREE.Mesh(geo, mat); m.position.x = length * 0.06; m.visible = false; m.renderOrder = 4; m.frustumCulled = false;
  return m;
}

export class AircraftFx {
  /** `view` the AircraftView of the player, `spec` its data, `ground(x, z)` terrain height, `water(x, z)` true over water. */
  constructor(scene, view, spec, { ground, water = () => false, quality = 'medium' }) {
    this.scene = scene; this.view = view; this.spec = spec; this.ground = ground; this.water = water;
    this.k = (BUDGET[quality] ?? 1200) / 2200;
    this.puffs = new Puffs(BUDGET[quality] ?? 1200);
    this.group = new THREE.Group();
    this.ribbons = new Ribbons(6, { low: 60, medium: 110, high: 170, ultra: 240 }[quality] ?? 110, this.puffs.mat.uniforms.uLight);
    this.group.add(this.puffs.mesh, this.ribbons.mesh);
    scene.add(this.group);
    const L = spec.geometry.length; const b = spec.wing.span;
    this.cone = vapourCone(L, b);
    view.root.add(this.cone);
    const nav = view.rigs[0].lights.nav[0];
    this.tip = nav && !view.rigs[0].swing ? new THREE.Vector3(nav.position.x, nav.position.y, Math.abs(nav.position.z)) : new THREE.Vector3(-L * 0.1, spec.geometry.wingHeight ?? 0, b / 2);
    const eng = spec.engines.positions;
    const tail = (s) => { const list = eng.filter((e) => Math.sign(e.z || s) === s); return new THREE.Vector3(-L * 0.42, list.reduce((a, e) => a + e.y, 0) / list.length, list.reduce((a, e) => a + e.z, 0) / list.length); };
    this.exits = eng.length === 1 ? [new THREE.Vector3(-L * 0.45, eng[0].y, 0)] : [tail(-1), tail(1)];
    const lights = view.rigs[0].lights.nav; this.tips = [1, -1].map((s) => lights.find((l) => Math.sign(l.position.z) === s && Math.abs(l.position.z) > b * 0.15) ?? null);
    this.jet = !['piston', 'turboprop'].includes(spec.engines.spec.type);
    this.trails = new Map(); // emitter id -> last world position
    this.flares = []; this.drops = []; this.wheels = [0, 0, 0];
    this.dust = 0;
  }

  #ribbon(i, local, alpha, life, w0, w1, V) {
    this.ribbons.feed(i, _p.copy(local).applyQuaternion(this.view.root.quaternion).add(this.view.root.position), alpha, life, w0, w1, V);
  }

  /** Emit along the path an emitter has flown since the last frame, one puff every `gap` metres. */
  #trail(id, local, gap, make) {
    _p.copy(local).applyQuaternion(this.view.root.quaternion).add(this.view.root.position);
    let last = this.trails.get(id);
    if (!last || last.distanceToSquared(_p) > 4e6) { if (!last) this.trails.set(id, last = new THREE.Vector3()); last.copy(_p); return; }
    const d = last.distanceTo(_p); if (d < gap) return;
    const n = Math.min(40, Math.floor(d / gap)); const from = last.clone(); const to = _p.clone();
    for (let i = 1; i <= n; i++) { _d.lerpVectors(from, to, i / n); make(_d, (1 - i / n) * this.dt); }
    last.copy(to);
  }

  #stop(id) { this.trails.delete(id); }

  #event(e, model) {
    const root = this.view.root;
    if (e === 'flares') {
      for (let i = 0; i < 6; i++) {
        const side = i % 2 ? 1 : -1;
        _v.set(-8 - i * 2, -10 - Math.random() * 6, side * (14 + i * 3)).applyQuaternion(root.quaternion).add(model.vel);
        this.flares.push({ p: _p.set(-this.spec.geometry.length * 0.3, -0.6, side * 0.8).applyQuaternion(root.quaternion).add(root.position).clone(), v: _v.clone(), t: -i * 0.09, life: 4.2 });
      }
    } else if (e === 'separate' || e === 'ventral') {
      const src = e === 'separate' ? this.view.rigs[0].spots.booster : null;
      const mesh = src ? src.clone(true) : new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.1, 0.3), this.view.mats.plain);
      mesh.visible = true;
      mesh.traverse((o) => { if (o.isMesh && o.material.blending === THREE.AdditiveBlending) o.visible = false; });
      mesh.position.copy(src ? root.position : _p.set(-5, -1.1, 0).applyQuaternion(root.quaternion).add(root.position)); mesh.quaternion.copy(root.quaternion);
      this.group.add(mesh);
      this.drops.push({ mesh, v: model.vel.clone().add(_v.set(src ? -14 : -4, src ? -2 : -6, 0).applyQuaternion(root.quaternion)), w: new THREE.Vector3(0.1, 0.05, src ? 0.25 : 1.4), t: 0 });
      for (let i = 0; i < 10; i++) this.puffs.add(_p.set(src ? -2.6 : -5, src ? 0 : -1, (Math.random() - 0.5) * 1.5).applyQuaternion(root.quaternion).add(root.position), _v.copy(model.vel).multiplyScalar(0.7), 1.2, 0.8, 5, 1, 1, 1, 0.5);
    } else if (e === 'unstart') {
      for (let i = 0; i < 6; i++) this.puffs.add(_p.copy(this.exits[0]).applyQuaternion(root.quaternion).add(root.position), _v.copy(model.vel).multiplyScalar(0.8), 0.35, 1.2, 5, 1, 0.55, 0.2, 0.9, 1);
    }
  }

  /** @param events special-system event names since the last frame (drained here) */
  update(dt, model, env, wind, events) {
    const { view, spec, puffs } = this; const root = view.root;
    this.dt = dt;
    const day = 1 - (env.night ?? 0) * 0.93;
    const light = puffs.mat.uniforms.uLight.value.setRGB(0.95 * day + 0.012, 0.95 * day + 0.014, 0.98 * day + 0.022);
    puffs.mat.uniforms.uWind.value.copy(wind);
    this.cone.material.uniforms.uLight.value.copy(light); this.cone.material.uniforms.uTime.value += dt;
    for (const e of events) this.#event(e, model);
    events.length = 0;
    if (dt <= 0) return;
    const t = model.telemetry; const alt = model.pos.y; const V = model.vel.length(); const sp = model.special; const Z = _v.set(0, 0, 0).clone();
    const crashed = !!model.crashed;
    const air = isa(alt);
    const gap = (g) => g / this.k * Math.max(1, V * dt / 60);

    // ---- contrails: engine water freezes in air colder than about -40 °C ----
    const flow = Math.max(...model.engines.map((e) => (e.running === false ? 0 : e.fuelFlow / Math.max(0.01, spec.engines.spec.fuelFlowMax || 1))));
    const con = crashed || !this.jet ? 0 : smooth(236, 226, air.T) * smooth(0.012, 0.06, air.sigma) * clamp(flow * 1.4, 0, 1);
    this.exits.forEach((x, i) => this.#ribbon(i, x, 0.62 * con, 30, 0.8, 11, V));

    // ---- vapour from hard manoeuvres in thick, damp air ----
    const damp = smooth(6500, 2500, alt);
    const pull = crashed ? 0 : damp * Math.max(smooth(3.6, 7, Math.abs(t.nz)), smooth(11, 20, t.alpha) * smooth(70, 110, V) * 0.8);
    this.tips.forEach((l, i) => { // the navigation lights sit on the wing tips and move with swing wings
      if (l) l.getWorldPosition(_p); else _p.set(this.tip.x, this.tip.y, this.tip.z * (i ? -1 : 1)).applyQuaternion(root.quaternion).add(root.position);
      this.ribbons.feed(2 + i, _p, 0.6 * pull, 1.1, 0.07, 0.32, V);
    });
    if (pull > 0.3 && this.jet) {
      const n = Math.min(4, Math.round(dt * 150 * this.k * pull)); const b = spec.wing.span;
      for (let i = 0; i < n; i++) puffs.add(_p.set(-spec.wing.chord * (0.1 + Math.random() * 0.4), (this.tip.y ?? 0) + 0.35, (Math.random() - 0.5) * b * 0.75).applyQuaternion(root.quaternion).add(root.position), _d.copy(model.vel).multiplyScalar(0.9), 0.22, 0.9, 2.6, 1, 1, 1, 0.34 * pull);
    }
    const M = t.mach; const cone = crashed ? 0 : smooth(0.93, 0.985, M) * smooth(1.07, 1.01, M) * smooth(9000, 3500, alt);
    this.cone.visible = cone > 0.02 && !view.cockpitActive; this.cone.material.uniforms.uK.value = cone * 0.75;

    // ---- smoke system and rocket trails ----
    const smoke = sp.on.smoke && !crashed;
    if (smoke) this.#trail('smoke', this.exits[0], gap(7), (p, age) => puffs.add(p, Z, 11, 0.9, 7, 0.98, 0.98, 1, 0.4, 0, age)); else this.#stop('smoke');
    this.#ribbon(4, this.exits[0], smoke ? 0.85 : 0, 12, 0.5, 3.4, V);
    const rocket = !crashed && (sp.boost?.burning ? 1 : spec.engines.spec.type === 'rocket' && model.engines.some((e) => e.thrust > 1) ? 0.55 : 0);
    this.#ribbon(5, _v.set(sp.boost?.attached ? -15 : -spec.geometry.length * 0.7, 0, 0), rocket ? 0.9 * smooth(0.0005, 0.02, air.sigma) : 0, 22, 1.6 * (rocket || 1), 11, V);
    if (rocket) {
      const far = _p.set(sp.boost?.attached ? -14 : -spec.geometry.length * 0.62, 0, 0).clone(); const thick = smooth(0.0005, 0.02, air.sigma);
      this.#trail('rocket', far, gap(9), (p, age) => { puffs.add(p, Z, 15, 2.2 * rocket + 0.6, 20 * rocket + 2, 1, 0.99, 0.97, 0.35 * thick, 0, age); });
      this.#trail('fire', far, gap(4), (p, age) => puffs.add(p, _v.copy(model.vel).multiplyScalar(0.3), Math.max(0.12, dt * 1.8), 2.4 * rocket, 4 * rocket, 1, 0.62, 0.25, 0.8, 1, age));
    } else { this.#stop('rocket'); this.#stop('fire'); }

    // ---- wheels: a puff as each tyre spins up; skids scrape sparks and dust ----
    const w = model.gear.wheels;
    [spec.gear.nose, spec.gear.mainLeft, spec.gear.mainRight].forEach((g, i) => {
      const down = w[i].compression > 0.004 && !crashed; const was = this.wheels[i]; this.wheels[i] = down ? 0 : was + dt;
      if (!down) return;
      const wet = this.water(root.position.x, root.position.z);
      const at = () => _p.set(g.x + (Math.random() - 0.5), g.y + 0.1, g.z + (Math.random() - 0.5) * 0.6).applyQuaternion(root.quaternion).add(root.position);
      if (was > 0.35 && V > 28 && !wet) for (let n = 0; n < (i ? 12 : 5); n++) puffs.add(at(), _d.set(model.vel.x * 0.25 + (Math.random() - 0.5) * 3, 0.8 + Math.random() * 1.6, model.vel.z * 0.25 + (Math.random() - 0.5) * 3), 1.5 + Math.random(), 0.5, 3.6 + spec.gear.wheelRadius * 3, 0.8, 0.8, 0.82, 0.42);
      if (spec.gear.skids && i && V > 6 && Math.random() < dt * 50) { puffs.add(at(), _d.set(model.vel.x * 0.4, 1 + Math.random() * 2, model.vel.z * 0.4), 0.3, 0.25, 0.5, 1, 0.7, 0.3, 1, 1); puffs.add(at(), _d.set(0, 0.8, 0), 3, 0.6, 4, 0.72, 0.64, 0.5, 0.3); }
    });

    // ---- downwash ring under a hovering aircraft ----
    const agl = root.position.y - this.ground(root.position.x, root.position.z);
    const wash = crashed ? 0 : sp.hoverK * smooth(22, 4, agl) * clamp(Math.max(...model.controls.throttle) * 1.6, 0, 1);
    this.dust += wash * dt * 70 * this.k;
    while (this.dust > 1) {
      this.dust--; const a = Math.random() * 6.283; const r = 4 + Math.random() * 6; const wet = this.water(root.position.x, root.position.z);
      _p.set(root.position.x + Math.cos(a) * r, root.position.y - agl + 1.4, root.position.z + Math.sin(a) * r);
      const c = wet ? [0.9, 0.95, 1] : [0.66, 0.6, 0.5];
      puffs.add(_p, _d.set(Math.cos(a) * 17, 1.5 + Math.random() * 2, Math.sin(a) * 17), 2.2, 1.6, 6, ...c, 0.2);
    }

    // ---- flares ----
    for (let i = this.flares.length - 1; i >= 0; i--) {
      const f = this.flares[i]; f.t += dt;
      if (f.t < 0) { f.p.addScaledVector(model.vel, dt); continue; }
      if (f.t > f.life) { this.flares.splice(i, 1); continue; }
      f.v.y -= 9.81 * dt; f.v.multiplyScalar(Math.exp(-0.9 * dt)); f.p.addScaledVector(f.v, dt);
      const k = 1 - (f.t / f.life) ** 3;
      const blink = Math.max(0.09, dt * 1.8); puffs.add(f.p, f.v, blink, 3.4 * k + 0.6, 2.6, 1, 0.86, 0.6, 1, 1); puffs.add(f.p, f.v, blink, 13 * k, 13, 1, 0.5, 0.18, 0.35, 1);
      if (Math.random() < dt * 45 * this.k) puffs.add(f.p, _d.set(0, 1, 0), 4.5, 0.5, 4, 0.92, 0.92, 0.95, 0.45);
    }

    // ---- dropped parts fall and tumble ----
    for (let i = this.drops.length - 1; i >= 0; i--) {
      const d = this.drops[i]; d.t += dt; d.v.y -= 9.81 * dt; d.v.multiplyScalar(1 - Math.min(0.2, 0.02 * air.sigma * 10 * dt));
      d.mesh.position.addScaledVector(d.v, dt); d.mesh.quaternion.multiply(_q.setFromEuler(new THREE.Euler(d.w.x * dt, d.w.y * dt, d.w.z * dt)));
      if (d.t > 25 || d.mesh.position.y < this.ground(d.mesh.position.x, d.mesh.position.z)) { this.group.remove(d.mesh); this.drops.splice(i, 1); }
    }
    this.#chutes(dt, model, sp);
    this.ribbons.step(dt, wind);
    puffs.step(dt);
  }

  #chutes(dt, model, sp) {
    const root = this.view.root; const L = this.spec.geometry.length;
    const show = (key, k, make, anchor, dirUp) => {
      let c = this[key];
      if (k > 0.02 && !c) { c = this[key] = make(); this.group.add(c); c.userData.dir = new THREE.Vector3(1, 0, 0); }
      if (!c) return;
      c.visible = k > 0.02 && !model.crashed;
      if (!c.visible) return;
      c.position.copy(anchor).applyQuaternion(root.quaternion).add(root.position);
      const v = _v.copy(model.vel); if (v.length() < 3) v.set(0, dirUp ? -3 : 0, 0).addScaledVector(_d.copy(X).applyQuaternion(root.quaternion), dirUp ? 0 : 3);
      c.userData.dir.lerp(v.normalize(), Math.min(1, dt * 3)).normalize();
      c.quaternion.setFromUnitVectors(X, c.userData.dir);
      const flap = 1 + 0.03 * Math.sin(performance.now() * 0.011);
      c.scale.set(0.35 + 0.65 * k, Math.max(0.05, k ** 1.5) * flap, Math.max(0.05, k ** 1.5) / flap);
    };
    const r = Math.sqrt(this.spec.chuteArea ?? 14) * 0.62;
    show('drag', sp.pos.chute ?? 0, () => chuteMesh(r, this.spec.id === 'shuttle' ? ['#c9552d', '#f1eee6'] : ['#e2661f', '#f3f0e8'], r * 3.4), _p.set(-L * 0.45, this.spec.id === 'shuttle' ? 3.6 : 0.4, 0).clone(), false);
    show('brs', sp.pos.brs ?? 0, () => chuteMesh(7.5, ['#e04a2a', '#ffffff'], 13), _p.set(0, 1, 0).clone(), true);
  }

  reset() {
    this.puffs.clear(); this.ribbons.clear(); this.trails.clear(); this.flares.length = 0; this.wheels = [0, 0, 0];
    for (const d of this.drops) this.group.remove(d.mesh);
    this.drops.length = 0;
    for (const k of ['drag', 'brs']) if (this[k]) this[k].visible = false;
    this.cone.visible = false;
  }

  dispose() {
    this.scene.remove(this.group);
    this.ribbons.geo.dispose(); this.ribbons.mat.dispose();
    this.puffs.geo.dispose(); this.puffs.mat.dispose();
    this.cone.geometry.dispose(); this.cone.material.dispose();
    for (const k of ['drag', 'brs']) this[k]?.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
  }
}
