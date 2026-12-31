import * as THREE from 'three';
import { ATMO_GLSL, atmosphere } from './atmosphere.js';

// The sky as a texture. Four photographic HDRI skies (noon, low sun, sunset, overcast; Poly Haven, CC0,
// upper hemisphere only, see public/sky/README.md) are turned so that their sun sits exactly on the
// simulated sun and blended by sun height and cloud cover. Night, and the "Procedural" option, use the
// analytic model. The result is rendered into a small half-float map that the haze, the water, the
// clouds and the image-based lighting all sample, so everything agrees with the sky dome.

const FILES = {
  // sunU: longitude of the sun in the file; sunEl: its height above the horizon in degrees;
  // gain: brings the median-normalised file to scene brightness.
  noon: { sunU: 0.6003, sunEl: 49.8, gain: 0.2 },
  golden: { sunU: 0.5999, sunEl: 6.1, gain: 0.17 },
  dusk: { sunU: 0.6047, sunEl: 2.0, gain: 0.2 },
  overcast: { sunU: 0.467, sunEl: 34.7, gain: 0.42 },
};
const NAMES = Object.keys(FILES);

/** GLSL: skyRadiance(d), the full sky without sun disc and stars. Needs ATMO_GLSL first. */
export const SKY_GLSL = /* glsl */ `
uniform sampler2D uHdr0; uniform sampler2D uHdr1; uniform sampler2D uHdr2; uniform sampler2D uHdr3;
uniform vec4 uHdrWeight;  // blend weights, already multiplied by the gains
uniform vec4 uHdrTurn;    // longitude offset per file
uniform vec4 uHdrWarp;    // elevation exponent per file (moves the file's sun to the real height)
uniform float uHdrMix;    // 0 analytic sky .. 1 photographic sky
vec3 hdrDecode(vec3 s) { vec3 v = min(s * s, vec3(0.82)); return 2.0 * v / (1.0 - v); }
vec3 hdrTap(sampler2D t, float lon, float el, float turn, float warp) {
  float e = pow(el, warp);
  vec3 c = hdrDecode(textureLod(t, vec2(lon + turn, 0.002 + 0.996 * e), 0.0).rgb);
  // Next to the sun red reaches the top of the file's range before green does, which left yellow-green and pink bands in the haze.
  c.g = min(c.g, (c.r + c.b) * 0.53);
  return c;
}
vec3 skyRadiance(vec3 d) {
  vec3 col = atmoModel(d);
  if (uHdrMix > 0.001) {
    float lon = atan(d.x, -d.z + 1e-6) / 6.2831853;
    float el = clamp(asin(clamp(d.y, 0.0, 1.0)) / 1.5707963, 0.0005, 1.0);
    vec3 h = vec3(0.0);
    if (uHdrWeight.x > 0.0005) h += uHdrWeight.x * hdrTap(uHdr0, lon, el, uHdrTurn.x, uHdrWarp.x);
    if (uHdrWeight.y > 0.0005) h += uHdrWeight.y * hdrTap(uHdr1, lon, el, uHdrTurn.y, uHdrWarp.y);
    if (uHdrWeight.z > 0.0005) h += uHdrWeight.z * hdrTap(uHdr2, lon, el, uHdrTurn.z, uHdrWarp.z);
    if (uHdrWeight.w > 0.0005) h += uHdrWeight.w * hdrTap(uHdr3, lon, el, uHdrTurn.w, uHdrWarp.w);
    h = max(mix(vec3(dot(h, vec3(0.2126, 0.7152, 0.0722))), h, 1.28), 0.0); // a little deeper than the raw photos
    col = mix(col, h, uHdrMix);
  }
  return col;
}`;

const QUAD_VERT = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
/** GLSL: direction for a sky-map texel (inverse of skyUv). */
export const SKY_DIR_GLSL = 'vec3 skyDir(vec2 uv) { float y = uv.y * uv.y; float a = (uv.x - 0.5) * 6.2831853; float r = sqrt(max(0.0, 1.0 - y * y)); return vec3(sin(a) * r, y, -cos(a) * r); }';

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export class SkyMap {
  constructor(renderer, env) {
    this.renderer = renderer;
    this.env = env;
    this.photo = false;
    this.ready = false;
    this.fade = 0;
    this.key = '';
    const blank = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);
    blank.needsUpdate = true;
    this.uniforms = {
      uHdr0: { value: blank }, uHdr1: { value: blank }, uHdr2: { value: blank }, uHdr3: { value: blank },
      uHdrWeight: { value: new THREE.Vector4() }, uHdrTurn: { value: new THREE.Vector4() },
      uHdrWarp: { value: new THREE.Vector4(1, 1, 1, 1) }, uHdrMix: { value: 0 },
    };
    this.target = new THREE.WebGLRenderTarget(512, 128, {
      type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.ClampToEdgeWrapping,
    });
    // The map must not sample itself while it is being drawn, so it gets its own uniform set.
    const own = { ...atmosphere.uniforms, uSkyLut: { value: blank }, uSkyRefl: { value: blank }, uCloudShadow: { value: blank } };
    this.scene = new THREE.Scene();
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      uniforms: { ...own, ...this.uniforms }, vertexShader: QUAD_VERT, depthTest: false, depthWrite: false, fog: false,
      fragmentShader: `${ATMO_GLSL}\n${SKY_GLSL}\n${SKY_DIR_GLSL}\nvarying vec2 vUv;\nvoid main() { gl_FragColor = vec4(skyRadiance(skyDir(vUv)), 1.0); }`,
    }));
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    atmosphere.uniforms.uSkyLut.value = this.target.texture;
    atmosphere.uniforms.uSkyRefl.value = this.target.texture;
    atmosphere.uniforms.uCloudShadow.value = blank;
  }

  /** Photographic (HDRI) or analytic sky. The files load the first time they are wanted. */
  setPhoto(on) {
    this.photo = on;
    this.key = '';
    if (!on || this.loading) return;
    const loader = new THREE.TextureLoader();
    this.loading = Promise.all(NAMES.map((n, i) => loader.loadAsync(`${import.meta.env?.BASE_URL ?? './'}sky/${n}.webp`).then((t) => {
      t.wrapS = THREE.RepeatWrapping;
      t.minFilter = t.magFilter = THREE.LinearFilter;
      t.generateMipmaps = false;
      t.colorSpace = THREE.NoColorSpace;
      this.uniforms[`uHdr${i}`].value = t;
    }))).then(() => { this.ready = true; this.key = ''; }).catch((err) => { console.warn('Sky images unavailable, using the procedural sky', err); });
  }

  #blend() {
    const env = this.env;
    const u = this.uniforms;
    const el = env.sunElevation * (180 / Math.PI);
    const over = smooth(0.25, 0.6, env.cloudDim);
    const noon = smooth(9, 24, el);
    const dusk = 1 - smooth(-1, 5, el);
    const golden = Math.max(0, 1 - noon - dusk);
    // Below the horizon the sunset photo dims into the analytic night.
    const dim = 0.12 + 0.88 * smooth(-9, 1, el);
    const w = { noon: noon * (1 - over), golden: golden * (1 - over), dusk: dusk * (1 - over) * dim, overcast: over * Math.max(0.03, env.dayAmt) * (1 - 0.45 * env.cloudDim) };
    const sunLon = Math.atan2(env.sunDir.x, -env.sunDir.z) / (2 * Math.PI);
    NAMES.forEach((n, i) => {
      const f = FILES[n];
      u.uHdrWeight.value.setComponent(i, w[n] * f.gain);
      u.uHdrTurn.value.setComponent(i, f.sunU - sunLon);
      const s = Math.min(0.97, Math.max(0.012, el / 90));
      const warp = n === 'overcast' ? 1 : Math.log(f.sunEl / 90) / Math.log(s);
      u.uHdrWarp.value.setComponent(i, Math.min(1.9, Math.max(0.45, warp)));
    });
    u.uHdrMix.value = this.fade * smooth(-11, -3, el);
  }

  /** Call every frame before the world is drawn. Redraws the map only when the sky changed. */
  update(dt) {
    const want = this.photo && this.ready ? 1 : 0;
    if (this.fade !== want) this.fade = want ? Math.min(1, this.fade + dt * 1.5 + 0.02) : 0;
    const e = this.env;
    const key = `${e.sunDir.x.toFixed(4)},${e.sunDir.y.toFixed(4)},${e.cloudDim.toFixed(2)},${this.fade.toFixed(2)},${atmosphere.uniforms.uAtmoFog.value.w.toFixed(2)}`;
    if (key === this.key) return false;
    this.key = key;
    this.#blend();
    const prev = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(this.target);
    this.renderer.render(this.scene, this.camera);
    this.renderer.setRenderTarget(prev);
    return true;
  }
}
