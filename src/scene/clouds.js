import * as THREE from 'three';
import { ATMO_GLSL, atmosphere } from './atmosphere.js';
import { SKY_DIR_GLSL } from './skyMap.js';

// Ray-marched volumetric clouds. One layer between a base and a top altitude, shaped by a tiling
// 2D coverage map, a 3D Perlin-Worley shape volume and a finer Worley erosion volume (all drawn once on
// the GPU). They are lit by a short march towards the sun with a multiple-scattering approximation and
// by the sky map from above and below, rendered at reduced resolution against the scene depth, and
// accumulated over frames. The same density function draws the ground shadow map and the clouds seen
// in reflections.

export const CLOUD_QUALITY = {
  low: { scale: 0.34, steps: 34, light: 3, detail: 0, far: 38000 },
  medium: { scale: 0.42, steps: 48, light: 4, detail: 1, far: 50000 },
  high: { scale: 0.5, steps: 68, light: 5, detail: 1, far: 62000 },
  ultra: { scale: 0.75, steps: 100, light: 6, detail: 1, far: 75000 },
};

/** Volume shape per weather preset: how much of the sky is covered, optical density, 0 cumulus .. 1 flat layer. */
const SHAPES = {
  clear: { cover: 0.2, density: 0.036, flat: 0, thick: 900 },
  scattered: { cover: 0.41, density: 0.04, flat: 0, thick: 1500 },
  overcast: { cover: 0.95, density: 0.03, flat: 0.75, thick: 1100 },
  rain: { cover: 1.1, density: 0.034, flat: 0.85, thick: 1700 },
  storm: { cover: 1.05, density: 0.045, flat: 0.55, thick: 3600 },
  fog: { cover: 0.25, density: 0.02, flat: 0.4, thick: 500 },
  snow: { cover: 1.05, density: 0.026, flat: 0.85, thick: 1300 },
};

const QUAD_VERT = 'out vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

const NOISE_GLSL = /* glsl */ `
vec3 h33(vec3 p) { uvec3 q = uvec3(ivec3(p)) * uvec3(1597334673u, 3812015801u, 2798796415u); uvec3 n = (q.x ^ q.y ^ q.z) * uvec3(1597334673u, 3812015801u, 2798796415u); return vec3(n) / 4294967295.0; }
float worley(vec3 p, float f) { // tiling, 1 at the feature points
  p *= f; vec3 i = floor(p); vec3 w = p - i; float m = 1.0;
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++) {
    vec3 o = vec3(x, y, z); vec3 r = o + h33(mod(i + o, f) + f * 3.0) - w; m = min(m, dot(r, r));
  }
  return 1.0 - sqrt(m);
}
float grad3(vec3 c, vec3 w, float f) { vec3 g = h33(mod(c, f) + f * 7.0) * 2.0 - 1.0; return dot(g, w); }
float perlin(vec3 p, float f) {
  p *= f; vec3 i = floor(p); vec3 w = p - i; vec3 u = w * w * w * (w * (w * 6.0 - 15.0) + 10.0);
  #define G(a) grad3(i + a, w - a, f)
  return mix(mix(mix(G(vec3(0)), G(vec3(1,0,0)), u.x), mix(G(vec3(0,1,0)), G(vec3(1,1,0)), u.x), u.y),
             mix(mix(G(vec3(0,0,1)), G(vec3(1,0,1)), u.x), mix(G(vec3(0,1,1)), G(vec3(1,1,1)), u.x), u.y), u.z);
}
float perlinFbm(vec3 p, float f, int n) { float a = 1.0; float s = 0.0; float t = 0.0; for (int i = 0; i < n; i++) { s += a * perlin(p, f); t += a; a *= 0.55; f *= 2.0; } return s / t; }
float worleyFbm(vec3 p, float f) { return worley(p, f) * 0.625 + worley(p, f * 2.0) * 0.25 + worley(p, f * 4.0) * 0.125; }
float remap(float v, float a, float b, float c, float d) { return c + (v - a) / (b - a) * (d - c); }
`;

/** Shared density function and its uniforms. */
const CLOUD_GLSL = /* glsl */ `
uniform highp sampler3D uShape; uniform highp sampler3D uErode; uniform sampler2D uWeatherMap;
uniform vec3 uLayer;     // base altitude, thickness, 1 / thickness
uniform vec4 uCloudForm; // cover, density per metre, flatness, erosion amount
uniform vec3 uDrift;     // accumulated wind offset
float cloudDensity(vec3 p, bool fine) {
  float h = (p.y - uLayer.x) * uLayer.z;
  if (h <= 0.0 || h >= 1.0) return 0.0;
  vec4 w = textureLod(uWeatherMap, (p.xz + uDrift.xz) / 46000.0, 0.0);
  float cr = clamp((w.r - 0.27) / 0.42, 0.0, 1.0);
  float cov = smoothstep(0.72 - uCloudForm.x, 1.18 - uCloudForm.x, cr);
  if (cov < 0.03) return 0.0;
  float tall = clamp((w.g - 0.1) / 0.8, 0.0, 1.0);
  float top = mix(0.22 + 0.78 * tall * (0.3 + 0.7 * cov), 0.72 + 0.28 * tall, uCloudForm.z);
  float profile = smoothstep(0.0, 0.06, h) * (1.0 - smoothstep(top * 0.4, top, h));
  if (profile < 0.01) return 0.0;
  vec3 sp = p + uDrift;
  float s = clamp((textureLod(uShape, sp / vec3(6100.0, 5200.0, 6100.0), 0.0).r - 0.40) / 0.36, 0.0, 1.0);
  s = mix(s, 0.35 + 0.65 * s, uCloudForm.z); // a flat layer has thin spots, not holes
  float d = clamp((s * profile - (1.0 - cov) * 0.9 - 0.06) * 2.6, 0.0, 1.0);
  if (fine && d > 0.0 && d < 0.98) {
    vec3 q = (sp + vec3(0.0, uDrift.x * 0.25, 0.0)) / 1050.0;
    float e = textureLod(uErode, q, 0.0).r * 0.62 + textureLod(uErode, q * 2.9 + 0.31, 0.0).r * 0.38;
    e = clamp((e - 0.3) / 0.33, 0.0, 1.0);
    e = mix(e, 1.0 - e, clamp(h * 6.0, 0.0, 1.0)); // wispy below, billowing above
    d = clamp((d - e * uCloudForm.w * (1.0 - d * 0.6)) / (1.0 - e * uCloudForm.w), 0.0, 1.0);
  }
  return d * uCloudForm.y;
}`;

const MARCH_GLSL = /* glsl */ `
uniform vec3 uSunRad; uniform vec3 uLightDir2; uniform float uFlash; uniform vec3 uAmbTop; uniform vec3 uAmbBottom;
float hg(float c, float g) { float g2 = g * g; return (1.0 - g2) / pow(max(1.0 + g2 - 2.0 * g * c, 1e-3), 1.5); }
float sunDepth(vec3 p) {
  float ds = uLayer.y * 0.055; float od = 0.0; vec3 q = p;
  for (int i = 0; i < LIGHT_STEPS; i++) { q += uLightDir2 * ds; od += cloudDensity(q, false) * ds; ds *= 1.75; }
  return od;
}
// Marches the layer along ro + rd * t. Returns premultiplied radiance and transmittance; depth = mean distance.
vec4 marchClouds(vec3 ro, vec3 rd, float maxT, float jitter, out float depth) {
  depth = maxT;
  float y0 = uLayer.x; float y1 = uLayer.x + uLayer.y;
  float t0 = 0.0; float t1 = maxT;
  if (abs(rd.y) < 1e-4) rd.y = rd.y < 0.0 ? -1e-4 : 1e-4;
  float a = (y0 - ro.y) / rd.y; float b = (y1 - ro.y) / rd.y;
  t0 = max(min(a, b), 0.0); t1 = min(max(a, b), maxT);
  if (t1 <= t0) return vec4(0.0, 0.0, 0.0, 1.0);
  float c = dot(rd, uLightDir2);
  // Three scattering octaves: sharp forward lobe, then ever softer ones.
  vec3 ph = vec3(mix(hg(c, 0.8), hg(c, -0.25), 0.55), mix(hg(c, 0.45), hg(c, -0.15), 0.5), 1.0);
  ph.x = min(ph.x, 7.0);
  float base = max((t1 - t0) / float(MARCH_STEPS) * 1.4, uLayer.y * 0.028);
  float T = 1.0; vec3 L = vec3(0.0); float wsum = 0.0; float dsum = 0.0;
  float t = t0; float dt = min(base, uLayer.y * 0.09 + t0 * 0.02);
  t += dt * jitter; int empty = 4;
  for (int i = 0; i < MARCH_STEPS; i++) {
    float big = min(base * 2.2, uLayer.y * 0.09 + t * 0.022);
    dt = empty > 2 ? big : big * 0.45;
    if (t > t1 || T < 0.015) break;
    vec3 p = ro + rd * t;
    float d = cloudDensity(p, FINE && t < 26000.0) * smoothstep(-40.0, 420.0, t); // thin around the camera, so your own aircraft stays visible in cloud
    if (d > 0.0) {
      if (empty > 2) { empty = 0; t -= dt * 0.55; continue; } // entered a cloud: go back and refine
      empty = 0;
      float h = (p.y - y0) * uLayer.z;
      float od = sunDepth(p);
      vec3 sun = uSunRad * (0.62 * exp(-od) * ph.x + 0.42 * exp(-od * 0.32) * ph.y + 0.3 * exp(-od * 0.09) * ph.z);
      sun *= 1.0 - 0.45 * exp(-d * 180.0) * (1.0 - h); // powder: thin edges at the base are darker
      vec3 amb = mix(uAmbBottom, uAmbTop, 0.25 + 0.75 * h) + uFlash * vec3(0.7, 0.8, 1.0) * 1.6;
      vec3 S = sun + amb;
      float tr = exp(-d * dt);
      float w = T * (1.0 - tr);
      L += S * w; wsum += w; dsum += w * t;
      T *= tr;
    } else empty++;
    t += dt;
  }
  T = clamp((T - 0.015) / 0.985, 0.0, 1.0);
  if (wsum > 0.001) depth = dsum / wsum;
  // Haze in front of the clouds, and a soft end to the layer.
  float fade = 1.0 - smoothstep(0.62, 0.98, depth / uFar);
  L *= fade; T = mix(1.0, T, fade);
  vec3 hazed = atmoApply(L / max(1.0 - T, 1e-3), depth, rd, ro.y, ro.y + rd.y * depth);
  return vec4(hazed * (1.0 - T), T);
}`;

const quality = (q) => ({ MARCH_STEPS: String(q.steps), LIGHT_STEPS: String(q.light), FINE: q.detail ? 'true' : 'false' });
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Pull a colour towards its own grey (light bounced around inside a cloud loses its tint). */
const grey = (c, k) => { const y = c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722; c.r += (y - c.r) * k; c.g += (y - c.g) * k; c.b += (y - c.b) * k; return c; };

export class VolumetricClouds {
  constructor(renderer, env) {
    this.renderer = renderer;
    this.env = env;
    this.enabled = false;
    this.shadowsOn = true;
    this.level = null;
    this.frame = 0;
    this.time = 0;
    this.shape = SHAPES.clear;
    this.cur = { ...SHAPES.clear };
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.quad.frustumCulled = false;
    this.scene = new THREE.Scene();
    this.scene.add(this.quad);
    this.prevVP = new THREE.Matrix4();
    this.vp = new THREE.Matrix4();
    this.historyValid = false;
    this.shared = {
      uShape: { value: null }, uErode: { value: null }, uWeatherMap: { value: null },
      uLayer: { value: new THREE.Vector3(1500, 900, 1 / 900) }, uCloudForm: { value: new THREE.Vector4(0.4, 0.04, 0, 0.35) }, uDrift: { value: new THREE.Vector3() },
      uSunRad: { value: new THREE.Color() }, uLightDir2: { value: env.lightDir }, uFlash: { value: 0 },
      uAmbTop: { value: new THREE.Color() }, uAmbBottom: { value: new THREE.Color() }, uFar: { value: 60000 },
    };
  }

  #draw(material, target, layer = 0) {
    this.quad.material = material;
    this.renderer.setRenderTarget(target, layer);
    this.renderer.render(this.scene, this.camera);
  }

  /** Draw the noise volumes and the coverage map (once). */
  #buildNoise() {
    const r = this.renderer;
    const prev = r.getRenderTarget();
    const volume = (n, body) => {
      const rt = new THREE.WebGL3DRenderTarget(n, n, n, { depthBuffer: false, format: THREE.RGBAFormat });
      const tex = rt.texture;
      tex.wrapS = tex.wrapT = tex.wrapR = THREE.RepeatWrapping;
      tex.minFilter = tex.magFilter = THREE.LinearFilter;
      const mat = new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3, uniforms: { uZ: { value: 0 } }, vertexShader: QUAD_VERT, depthTest: false, depthWrite: false,
        fragmentShader: `precision highp float; in vec2 vUv; out vec4 o; uniform float uZ;\n${NOISE_GLSL}\nvoid main() { vec3 p = vec3(vUv, uZ); ${body} }`,
      });
      for (let z = 0; z < n; z++) { mat.uniforms.uZ.value = (z + 0.5) / n; this.#draw(mat, rt, z); }
      mat.dispose();
      return rt;
    };
    this.shapeRT = volume(96, `
      float pn = clamp(perlinFbm(p, 4.0, 5) * 0.95 + 0.5, 0.0, 1.0);
      float wf = worleyFbm(p, 4.0);
      float pw = clamp(remap(pn, wf - 1.0, 1.0, 0.0, 1.0), 0.0, 1.0); // Perlin-Worley: billows on a connected body
      float lo = worleyFbm(p, 8.0);
      o = vec4(clamp(remap(pw, (1.0 - lo) * 0.42, 1.0, 0.0, 1.0), 0.0, 1.0), pw, wf, 1.0);`);
    this.erodeRT = volume(48, 'float a = worleyFbm(p, 3.0); float b = worleyFbm(p, 7.0); o = vec4(a * 0.7 + b * 0.3, a, b, 1.0);');
    this.mapRT = new THREE.WebGLRenderTarget(512, 512, { depthBuffer: false, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping });
    const mat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: QUAD_VERT, depthTest: false, depthWrite: false,
      fragmentShader: `precision highp float; in vec2 vUv; out vec4 o;\n${NOISE_GLSL}
        void main() {
          vec3 p = vec3(vUv, 0.37);
          float big = perlinFbm(p, 3.0, 3) * 1.1 + 0.5;
          float cells = worley(vec3(vUv, 0.21), 13.0) * 0.6 + worley(vec3(vUv, 0.63), 23.0) * 0.4;
          float c = clamp(big * 0.55 + cells * 0.62 - 0.08, 0.0, 1.0);
          float tall = clamp(perlinFbm(vec3(vUv, 0.81), 9.0, 3) * 1.6 + 0.5, 0.0, 1.0);
          o = vec4(c, tall, big, 1.0);
        }`,
    });
    this.#draw(mat, this.mapRT);
    mat.dispose();
    r.setRenderTarget(prev);
    this.shared.uShape.value = this.shapeRT.texture;
    this.shared.uErode.value = this.erodeRT.texture;
    this.shared.uWeatherMap.value = this.mapRT.texture;
  }

  /** 'off' | 'low' | 'medium' | 'high' | 'ultra'. */
  setQuality(level) {
    if (level === this.level) return;
    this.level = level;
    const q = CLOUD_QUALITY[level];
    this.enabled = !!q;
    if (!q) { atmosphere.uniforms.uCloudBox.value.w = 0; return; }
    if (!this.shapeRT) this.#buildNoise();
    this.q = q;
    this.shared.uFar.value = q.far;
    this.mainMat?.dispose(); this.reflMat?.dispose();
    this.mainMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: QUAD_VERT, depthTest: false, depthWrite: false, defines: quality(q),
      uniforms: {
        ...atmosphere.uniforms, ...this.shared, uDepth: { value: null }, uLogFar: { value: 1 }, uInvVP: { value: new THREE.Matrix4() },
        uCam: { value: new THREE.Vector3() }, uTan: { value: new THREE.Vector2() }, uCamRot: { value: new THREE.Matrix3() }, uFrame: { value: 0 },
      },
      fragmentShader: `precision highp float; precision highp sampler3D;
        in vec2 vUv; layout(location = 0) out vec4 oCol; layout(location = 1) out vec4 oDepth;
        ${ATMO_GLSL}
        uniform float uFar;
        ${CLOUD_GLSL}
        ${MARCH_GLSL}
        uniform sampler2D uDepth; uniform float uLogFar; uniform vec3 uCam; uniform vec2 uTan; uniform mat3 uCamRot; uniform float uFrame;
        void main() {
          vec3 v = vec3((vUv * 2.0 - 1.0) * uTan, -1.0);
          float len = length(v);
          float d = textureLod(uDepth, vUv, 0.0).r;
          float w = d >= 0.99999 ? 1e9 : exp2(d * uLogFar) - 1.0;
          float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))) + uFrame * 0.61803399);
          float depth;
          oCol = marchClouds(uCam, normalize(uCamRot * v), min(w * len, uFar), ign, depth);
          oDepth = vec4(depth, 0.0, 0.0, 1.0);
        }`,
    });
    // Clouds in reflections: the sky map with a cheap march on top, refreshed every couple of seconds.
    this.reflMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: QUAD_VERT, depthTest: false, depthWrite: false, defines: { MARCH_STEPS: '30', LIGHT_STEPS: '3', FINE: 'false' },
      uniforms: { ...atmosphere.uniforms, uSkyRefl: { value: null }, ...this.shared, uCam: { value: new THREE.Vector3() } },
      fragmentShader: `precision highp float; precision highp sampler3D;
        in vec2 vUv; out vec4 oCol;
        ${ATMO_GLSL}
        uniform float uFar; uniform vec3 uCam;
        ${CLOUD_GLSL}
        ${MARCH_GLSL}
        ${SKY_DIR_GLSL}
        void main() {
          vec3 d = skyDir(vUv); float depth;
          vec3 sky = textureLod(uSkyLut, vUv, 0.0).rgb;
          vec4 c = marchClouds(uCam, d, uFar, 0.5, depth);
          oCol = vec4(sky * c.a + c.rgb, 1.0);
        }`,
    });
    this.resolveMat ??= new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: QUAD_VERT, depthTest: false, depthWrite: false,
      uniforms: {
        uCur: { value: null }, uCurDepth: { value: null }, uHist: { value: null }, uTexel: { value: new THREE.Vector2() }, uPrevVP: { value: new THREE.Matrix4() },
        uCam: { value: new THREE.Vector3() }, uTan: { value: new THREE.Vector2() }, uCamRot: { value: new THREE.Matrix3() }, uKeep: { value: 0.9 },
      },
      fragmentShader: `precision highp float;
        in vec2 vUv; out vec4 o;
        uniform sampler2D uCur; uniform sampler2D uCurDepth; uniform sampler2D uHist; uniform vec2 uTexel; uniform mat4 uPrevVP;
        uniform vec3 uCam; uniform vec2 uTan; uniform mat3 uCamRot; uniform float uKeep;
        void main() {
          vec4 c = textureLod(uCur, vUv, 0.0);
          vec4 lo = c; vec4 hi = c; vec4 avg = vec4(0.0);
          for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
            vec4 s = textureLod(uCur, vUv + vec2(x, y) * uTexel, 0.0); lo = min(lo, s); hi = max(hi, s); avg += s;
          }
          avg /= 9.0;
          float t = textureLod(uCurDepth, vUv, 0.0).r;
          vec3 v = normalize(uCamRot * vec3((vUv * 2.0 - 1.0) * uTan, -1.0));
          vec4 pc = uPrevVP * vec4(uCam + v * t, 1.0);
          vec2 puv = pc.xy / pc.w * 0.5 + 0.5;
          if (uKeep < 0.01 || pc.w <= 0.0 || any(lessThan(puv, vec2(0.0))) || any(greaterThan(puv, vec2(1.0)))) { o = mix(c, avg, 0.6); return; }
          vec4 pad = (hi - lo) * 0.25;
          vec4 h = clamp(textureLod(uHist, puv, 0.0), lo - pad, hi + pad);
          o = mix(c, h, uKeep);
        }`,
    });
    this.shadowMat ??= new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: QUAD_VERT, depthTest: false, depthWrite: false,
      uniforms: { ...this.shared, uBox: { value: new THREE.Vector3() }, uL: { value: new THREE.Vector3() } },
      fragmentShader: `precision highp float; precision highp sampler3D;
        in vec2 vUv; out vec4 o; uniform vec3 uBox; uniform vec3 uL;
        ${CLOUD_GLSL}
        void main() {
          vec3 p = vec3(uBox.xy + (vUv * 2.0 - 1.0) * uBox.z, uLayer.x).xzy;
          vec3 st = uL / max(uL.y, 0.1) * uLayer.y / 7.0;
          float od = 0.0;
          for (int i = 0; i < 7; i++) { p += st * (i == 0 ? 0.5 : 1.0); od += cloudDensity(p, false); }
          od *= length(st);
          o = vec4(vec3(exp(-od * 0.5) * 0.88 + 0.12), 1.0);
        }`,
    });
    this.shadowRT ??= new THREE.WebGLRenderTarget(512, 512, { depthBuffer: false });
    this.reflRT ??= new THREE.WebGLRenderTarget(512, 128, { type: THREE.HalfFloatType, depthBuffer: false, wrapS: THREE.RepeatWrapping });
    this.reflAt = -99;
    this.size = null;
  }

  setShadows(on) { this.shadowsOn = on; if (!on) atmosphere.uniforms.uCloudBox.value.w = 0; }

  /** Weather preset; `base` is the cloud base above sea level. */
  setWeather(id, base) {
    this.shape = SHAPES[id] ?? SHAPES.clear;
    this.cur = { ...this.shape };
    this.base = base;
    this.historyValid = false;
    this.reflAt = -99;
  }

  /** Altitude range of the layer, for the flight model's turbulence and the HUD. */
  get layer() { return [this.base, this.base + this.cur.thick]; }

  #resize(w, h) {
    const cw = Math.max(8, Math.round(w * this.q.scale)); const ch = Math.max(8, Math.round(h * this.q.scale));
    if (this.size && this.size[0] === cw && this.size[1] === ch) return;
    this.size = [cw, ch];
    this.rawRT?.dispose(); this.history?.forEach((t) => t.dispose());
    const opt = { type: THREE.HalfFloatType, depthBuffer: false };
    this.rawRT = new THREE.WebGLRenderTarget(cw, ch, { ...opt, count: 2, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.history = [new THREE.WebGLRenderTarget(cw, ch, opt), new THREE.WebGLRenderTarget(cw, ch, opt)];
    this.historyValid = false;
  }

  /** Per frame, before the world is drawn: wind drift, light colours, ground shadows and reflections. */
  prepare(dt, camera, wind) {
    if (!this.enabled) return;
    this.time += dt;
    const s = this.shared; const env = this.env; const c = this.cur;
    s.uDrift.value.x -= (wind.x * 1.2 + 3) * dt;
    s.uDrift.value.z -= (wind.z * 1.2 + 1.5) * dt;
    s.uLayer.value.set(this.base, c.thick, 1 / c.thick);
    s.uCloudForm.value.set(c.cover, c.density, c.flat, 0.6 - 0.25 * c.flat);
    // The scene sun is already dimmed by overcast; the cloud tops above it are not.
    const undim = 1 / (1 - 0.82 * env.cloudDim);
    s.uSunRad.value.copy(env.sun.color).multiplyScalar(env.sun.intensity * 0.36 * undim);
    const amb = 0.18 + 0.82 * env.dayAmt;
    s.uAmbTop.value.copy(env.zenith).lerp(env.horizon, 0.55); grey(s.uAmbTop.value, 0.45).multiplyScalar(0.8 * amb);
    s.uAmbBottom.value.copy(env.horizon).lerp(env.zenith, 0.25); grey(s.uAmbBottom.value, 0.4).multiplyScalar((0.38 - 0.12 * env.cloudDim) * amb);
    s.uFlash.value = env.flash;
    const prev = this.renderer.getRenderTarget();
    const cam = camera.position;
    const box = atmosphere.uniforms.uCloudBox.value;
    const day = smooth(0.03, 0.14, env.sunDir.y) * (1 - smooth(0.5, 0.75, env.cloudDim)); // under a full deck everything is shaded alike
    if (this.shadowsOn && day > 0.01) {
      if (this.frame % 6 === 0 || box.w === 0) {
        const half = 16000; const step = (2 * half) / 512 * 8;
        const L = env.sunDir; const k = this.base / Math.max(L.y, 0.1);
        box.x = Math.round((cam.x + L.x * k * 0.8) / step) * step;
        box.y = Math.round((cam.z + L.z * k * 0.8) / step) * step;
        box.z = half;
        const u = this.shadowMat.uniforms;
        u.uBox.value.set(box.x, box.y, half);
        u.uL.value.copy(L);
        this.#draw(this.shadowMat, this.shadowRT);
      }
      atmosphere.uniforms.uCloudShadow.value = this.shadowRT.texture;
      atmosphere.uniforms.uCloudAlt.value.set(this.base, c.thick);
      box.w = day * 0.85;
    } else box.w = 0;
    this.frame++;
    if (this.time - this.reflAt > 1.6 || this.reflAt < 0) {
      this.reflAt = this.time;
      this.reflMat.uniforms.uCam.value.copy(cam);
      atmosphere.uniforms.uSkyRefl.value = null;
      this.#draw(this.reflMat, this.reflRT);
      this.reflVersion = (this.reflVersion ?? 0) + 1;
    }
    atmosphere.uniforms.uSkyRefl.value = this.reflRT.texture;
    this.renderer.setRenderTarget(prev);
  }

  /** Draw the clouds against the scene depth. Returns the texture (premultiplied colour, transmittance). */
  render(depthTexture, camera, view, w, h) {
    this.#resize(w, h);
    const m = this.mainMat.uniforms;
    m.uDepth.value = depthTexture; m.uLogFar.value = view.logFar; m.uCam.value.copy(camera.position);
    m.uTan.value.copy(view.tan); m.uCamRot.value.copy(view.rot); m.uFrame.value = this.frame % 64;
    this.#draw(this.mainMat, this.rawRT);
    const r = this.resolveMat.uniforms;
    const [cur, old] = this.history;
    r.uCur.value = this.rawRT.textures[0]; r.uCurDepth.value = this.rawRT.textures[1]; r.uHist.value = old.texture;
    r.uTexel.value.set(1 / this.size[0], 1 / this.size[1]); r.uPrevVP.value.copy(view.prevVP);
    r.uCam.value.copy(camera.position); r.uTan.value.copy(view.tan); r.uCamRot.value.copy(view.rot);
    r.uKeep.value = this.historyValid && !view.cut ? 0.88 : 0;
    this.#draw(this.resolveMat, cur);
    this.history.reverse();
    this.historyValid = true;
    return cur.texture;
  }

  /** How deep a point is inside the layer's solid part (0..1), for sound and turbulence. */
  inside(y) {
    const [a, b] = this.layer;
    return this.cur.flat > 0.5 ? smooth(a, a + 80, y) * (1 - smooth(b - 160, b, y)) : 0;
  }
}
