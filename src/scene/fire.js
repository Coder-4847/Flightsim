import * as THREE from 'three';

// Fire and smoke in one instanced buffer. A particle is born hot, cools through yellow, orange and dull red, and what is
// left of it drifts on as smoke. It is written once; the GPU moves, grows, erodes and cools it, so the cost per frame
// does not depend on how many are alive.

const BUDGET = { low: 600, medium: 1100, high: 1900, ultra: 3000 };

const vert = `
attribute vec4 aPos; attribute vec4 aVel; attribute vec4 aLook; attribute vec4 aMore; attribute float aGround;
uniform float uTime; uniform vec3 uWind;
varying vec2 vUv; varying vec4 vLook; varying float vK; varying float vSeed; varying float vAge; varying float vFade; varying vec2 vUpDir; varying float vLow;
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  float age = uTime - aPos.w; float k = age / max(aVel.w, 0.001); vUv = position.xy * 2.0; vK = k; vAge = age; vLook = aLook; vSeed = aMore.x;
  if (k < 0.0 || k >= 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vFade = 0.0; vUpDir = vec2(0.0); return; }
  float d = aMore.y; float run = d > 0.0 ? (1.0 - exp(-age * d)) / d : age;
  vec3 c = aPos.xyz + aVel.xyz * run + uWind * max(0.0, age - run) * step(0.01, d) + vec3(0.0, aMore.z * (d > 0.0 ? age - run : 0.5 * age * age), 0.0);
  float size = mix(aLook.x, aLook.y, d > 0.0 ? 1.0 - pow(1.0 - k, 2.2) : k);
  float a = aMore.x * 6.28 + age * (aMore.x - 0.5) * 0.5; float cs = cos(a), sn = sin(a); vUpDir = vec2(sn, cs);
  vec4 mv = viewMatrix * vec4(c, 1.0); vec2 o = mat2(cs, sn, -sn, cs) * position.xy * size; mv.xy += o;
  vLow = (c.y + viewMatrix[1][0] * o.x + viewMatrix[1][1] * o.y - aGround) / max(size * 0.3, 0.05); // fades out where it would cut into the ground
  vFade = smoothstep(size * 0.15 + 0.5, size * 0.9 + 4.0, -mv.z) * exp(mv.z / 40000.0) * aMore.w;
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}`;
const frag = `
uniform vec3 uLight; uniform vec3 uSky;
varying vec2 vUv; varying vec4 vLook; varying float vK; varying float vSeed; varying float vAge; varying float vFade; varying vec2 vUpDir; varying float vLow;
#include <common>
#include <logdepthbuf_pars_fragment>
float h(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float n(vec2 p) { vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1.0, 0.0)), f.x), mix(h(i + vec2(0.0, 1.0)), h(i + vec2(1.0, 1.0)), f.x), f.y); }
float fbm(vec2 p) { return n(p) * 0.55 + n(p * 2.1 + 7.3) * 0.29 + n(p * 4.3 + 1.7) * 0.16; }
vec3 flame(float t) { return mix(mix(vec3(0.0), vec3(0.95, 0.11, 0.012), smoothstep(0.0, 0.4, t)), mix(vec3(1.7, 0.5, 0.06), vec3(2.9, 1.75, 0.62), smoothstep(0.6, 1.0, t)), smoothstep(0.3, 0.72, t)); }
void main() {
  #include <logdepthbuf_fragment>
  float r = length(vUv); if (r > 1.0 || vLow < 0.0) discard;
  vec2 q = vUv * 1.7 + vSeed * 37.0; float f = fbm(q + vec2(0.0, vAge * 0.35) + fbm(q * 1.3 - vAge * 0.2) * 0.8);
  float body = 1.0 - r * r; float edge = mix(0.16, 0.4, vK); float den = smoothstep(edge, edge + 0.42, f * 1.25 + body * 0.5 - 0.42) * smoothstep(1.0, 0.35, r) * smoothstep(0.0, 1.0, vLow);
  float heat = clamp(vLook.z * (1.0 - vK / max(vLook.w > 1.0 ? fract(vLook.w) : 0.55, 0.05)), 0.0, 1.0); float hot = clamp(heat * (0.1 + f * 1.15) + heat * body * 0.16, 0.0, 1.1) * step(0.001, heat);
  float shade = 0.55 + 0.45 * clamp(dot(vUv, vUpDir) * 0.75 + (f - 0.45) * 1.8 + 0.35, 0.0, 1.0); float dark = vLook.w > 1.0 ? floor(vLook.w) * 0.1 - 0.1 : vLook.w;
  vec3 smoke = mix(vec3(0.62, 0.61, 0.60), vec3(0.035, 0.032, 0.03), dark) * (uLight * shade + uSky * 0.35);
  float a = den * vFade * pow(1.0 - vK, 0.8) * smoothstep(0.0, 0.03, vK); float cover = a * mix(1.0, 0.55, clamp(hot * 1.6, 0.0, 1.0));
  gl_FragColor = vec4(smoke * cover * (1.0 - clamp(hot * 2.0, 0.0, 1.0)) + flame(hot) * a * 1.25, cover);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class Fire {
  constructor(quality = 'high') {
    const max = this.max = BUDGET[quality] ?? 900; this.k = max / 900; this.n = 0; this.time = 0; this.last = -1; this.dirty = false; const quad = new THREE.PlaneGeometry(1, 1); const g = this.geo = new THREE.InstancedBufferGeometry(); g.index = quad.index; g.setAttribute('position', quad.attributes.position);
    this.a = ['aPos', 'aVel', 'aLook', 'aMore'].map((name) => { const at = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage); g.setAttribute(name, at); return at; }); this.gr = new THREE.InstancedBufferAttribute(new Float32Array(max), 1).setUsage(THREE.DynamicDrawUsage); g.setAttribute('aGround', this.gr); g.instanceCount = max;
    this.mat = new THREE.ShaderMaterial({ uniforms: { uTime: { value: 0 }, uWind: { value: new THREE.Vector3() }, uLight: { value: new THREE.Color(1, 1, 1) }, uSky: { value: new THREE.Color(0.3, 0.35, 0.42) } }, vertexShader: vert, fragmentShader: frag, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor });
    this.mesh = new THREE.Mesh(g, this.mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = 5; this.mesh.userData.noShadow = true; this.clear();
  }

  /** o: life, s0, s1 (size), heat 0..1.2, burn (share of the life it glows), dark 0..1, drag (0 = ballistic), rise (m/s upwards, or m/s² when ballistic), alpha, age */
  add(p, v, o) {
    const i = this.n * 4; this.n = (this.n + 1) % this.max; const [P, V, L, M] = this.a.map((x) => x.array); const dark = Math.round((o.dark ?? 0.8) * 10);
    P[i] = p.x; P[i + 1] = p.y; P[i + 2] = p.z; P[i + 3] = this.time - (o.age ?? 0); V[i] = v.x; V[i + 1] = v.y; V[i + 2] = v.z; V[i + 3] = o.life; L[i] = o.s0; L[i + 1] = o.s1; L[i + 2] = o.heat ?? 0; L[i + 3] = dark + 1 + Math.min(0.99, Math.max(0.05, o.burn ?? 0.5)); M[i] = Math.random(); M[i + 1] = o.drag ?? 1.4; M[i + 2] = o.rise ?? 0; M[i + 3] = o.alpha ?? 1; this.gr.array[i / 4] = this.ground ? this.ground(p.x, p.z) : -1e6; this.dirty = true; this.last = Math.max(this.last, this.time + o.life);
  }
  step(dt, env, wind) {
    this.time += dt; const u = this.mat.uniforms; u.uTime.value = this.time; if (wind) u.uWind.value.copy(wind); const day = 1 - (env?.night ?? 0) * 0.94; u.uLight.value.setRGB(0.95 * day + 0.01, 0.9 * day + 0.012, 0.84 * day + 0.018); u.uSky.value.setRGB(0.3 * day, 0.36 * day, 0.45 * day + 0.006);
    this.mesh.visible = this.time < this.last; if (this.dirty) { for (const x of this.a) x.needsUpdate = true; this.gr.needsUpdate = true; this.dirty = false; }
  }
  clear() { const P = this.a[0].array; for (let i = 0; i < this.max; i++) P[i * 4 + 3] = -1e6; this.a[0].needsUpdate = true; this.last = -1; this.mesh.visible = false; }
  dispose() { this.geo.dispose(); this.mat.dispose(); }
}
