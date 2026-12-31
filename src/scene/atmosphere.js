import * as THREE from 'three';

// Shared atmosphere model: one set of uniforms drives the sky dome, the aerial-perspective fog of
// every standard material (patched in through Material.prototype.onBeforeCompile), the water
// reflections and the PMREM environment. The fog is exponential with a height falloff and its
// colour is the sky colour in the view direction (including the sun's forward-scattering glow), so
// distant terrain melts into the sky instead of into a flat colour band.

export const atmosphere = {
  uniforms: {
    uAtmoSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uAtmoZenith: { value: new THREE.Color('#2a5ca8') },
    uAtmoHorizon: { value: new THREE.Color('#bfd6e8') },
    uAtmoSunCol: { value: new THREE.Color('#fff4de') },
    // x: extinction per metre at the reference altitude, y: scale height, z: reference altitude (MSL), w: sun glow gain
    uAtmoFog: { value: new THREE.Vector4(2.2 / 60000, 2800, 0, 1) },
    // The rendered sky (skyMap.js): without clouds for the haze, with clouds for reflections.
    uSkyLut: { value: null },
    uSkyRefl: { value: null },
    // Cloud shadows (clouds.js): map centre x/z, half size, strength; cloud base altitude, thickness.
    uCloudShadow: { value: null },
    uCloudBox: { value: new THREE.Vector4(0, 0, 1, 0) },
    uCloudAlt: { value: new THREE.Vector2(1500, 600) },
    // Land outside the modelled map: two colours and how much of it is water (environment.js setBiome).
    uFarA: { value: new THREE.Color('#3d4f2a') }, uFarB: { value: new THREE.Color('#5d6237') }, uFarSea: { value: 0.35 },
  },
};

/** GLSL: colour of the land at world position p far from the map (`fade` 1 near .. 0 far away); w = share of water. */
export const FAR_GLSL = /* glsl */ `
uniform vec3 uFarA; uniform vec3 uFarB; uniform float uFarSea;
float farH(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float farN(vec2 p) { vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(farH(i), farH(i + vec2(1.0, 0.0)), f.x), mix(farH(i + vec2(0.0, 1.0)), farH(i + vec2(1.0, 1.0)), f.x), f.y); }
vec4 farLand(vec2 p, float fade) {
  float big = farN(p / 61000.0 + 3.7) * 0.6 + farN(p / 23000.0 + 9.1) * 0.3 + farN(p / 9000.0) * 0.1 + (farN(p / 3100.0) - 0.5) * 0.05 * fade;
  float hue = farN(p / 14000.0 + 40.0) * 0.6 + farN(p / 4200.0 + 5.0) * 0.4 * fade;
  vec3 land = mix(uFarA, uFarB, hue) * (0.75 + 0.5 * mix(0.5, farN(p / 1700.0), fade));
  return vec4(land, smoothstep(uFarSea + 0.015, uFarSea - 0.015, big));
}
// Beyond the map: a round Earth with plains, hills, water and scattered cloud, softened by the air in between.
// p: place on the ground, d: view direction, t: distance, alt: height of the eye, limb: colour of the haze at the horizon.
vec3 farGround(vec2 p, vec3 d, float t, float alt, vec3 limb) {
  float fade = 1.0 - smoothstep(40000.0, 500000.0, t);
  vec4 fl = farLand(p, fade); float sea = fl.w;
  float sun = max(uAtmoSunDir.y, 0.0);
  vec3 g = fl.rgb * (0.12 + 0.95 * sun);
  vec3 r = reflect(d, vec3(0.0, 1.0, 0.0));
  vec3 water = vec3(0.012, 0.035, 0.06) * (0.2 + sun) + limb * 0.12 + uAtmoSunCol * pow(max(dot(r, uAtmoSunDir), 0.0), 60.0) * 0.5 * uAtmoFog.w;
  g = mix(g, water, sea);
  float cl = smoothstep(0.56, 0.8, farN(p / 17000.0 + 70.0) * 0.55 + farN(p / 5200.0 + 20.0) * 0.3 + farN(p / 1500.0) * 0.15 * fade + 0.05);
  g = mix(g, vec3(0.75) * (0.05 + sun), cl * 0.75 * smoothstep(6000.0, 16000.0, alt));
  float H = uAtmoFog.y; float k = max(-d.y, 0.02);
  float haze = 1.0 - exp(-uAtmoFog.x * min(H / k, t) - t * 1.6e-6);
  return mix(g, limb, haze);
}`;

/** GLSL declared before everything else in a fragment shader that uses the atmosphere. */
export const ATMO_GLSL = /* glsl */ `
uniform vec3 uAtmoSunDir;
uniform vec3 uAtmoZenith;
uniform vec3 uAtmoHorizon;
uniform vec3 uAtmoSunCol;
uniform vec4 uAtmoFog;

uniform sampler2D uSkyLut;
uniform sampler2D uSkyRefl;
uniform sampler2D uCloudShadow;
uniform vec4 uCloudBox;
uniform vec2 uCloudAlt;

// The analytic sky model: radiance in direction d (unit, world space), without the sun disc.
vec3 atmoModel(vec3 d) {
  float h = max(d.y, 0.0);
  float s = max(dot(d, uAtmoSunDir), 0.0);
  vec3 col = mix(uAtmoHorizon, uAtmoZenith, pow(h, 0.42));
  // Thicker, brighter haze right at the horizon.
  col = mix(col, uAtmoHorizon * 1.06 + 0.012, (1.0 - smoothstep(0.0, 0.22, h)) * 0.35);
  // Aerosol forward scattering around the sun, strongest low in the sky.
  float glow = pow(s, 6.0) * 0.30 + pow(s, 40.0) * 0.9;
  col += uAtmoSunCol * glow * uAtmoFog.w * (0.35 + 0.65 * (1.0 - h));
  return col;
}

// Sky map lookup: longitude across, square root of the height up (more texels near the horizon).
vec2 skyUv(vec3 d) { return vec2(atan(d.x, -d.z + 1e-6) / 6.2831853 + 0.5, sqrt(clamp(d.y, 0.0, 1.0))); }
#ifdef ATMO_ANALYTIC
vec3 atmoSky(vec3 d) { return atmoModel(d); }
vec3 atmoReflect(vec3 d) { return atmoModel(d); }
#else
vec3 atmoSky(vec3 d) { return textureLod(uSkyLut, skyUv(d), 1.0).rgb; }
vec3 atmoReflect(vec3 d) { return textureLod(uSkyRefl, skyUv(d), 0.0).rgb; }
#endif

// Sunlight reaching point p past the clouds (1 = clear).
float atmoCloudShade(vec3 p) {
#ifdef ATMO_ANALYTIC
  return 1.0;
#else
  if (uCloudBox.w < 0.01) return 1.0;
  float k = (uCloudAlt.x - p.y) / max(uAtmoSunDir.y, 0.1);
  vec2 uv = (p.xz + uAtmoSunDir.xz * k - uCloudBox.xy) / (2.0 * uCloudBox.z) + 0.5;
  vec2 e = min(uv, 1.0 - uv);
  float edge = smoothstep(0.0, 0.06, min(e.x, e.y));
  float above = 1.0 - smoothstep(uCloudAlt.x, uCloudAlt.x + uCloudAlt.y, p.y);
  return mix(1.0, textureLod(uCloudShadow, uv, 0.0).r, uCloudBox.w * edge * above);
#endif
}

// Aerial perspective for a surface point seen from the camera.
vec3 atmoApply(vec3 col, float dist, vec3 dir, float y0, float y1) {
  float H = uAtmoFog.y;
  float ref = uAtmoFog.z;
  float a0 = exp(-max(y0 - ref, 0.0) / H);
  float a1 = exp(-max(y1 - ref, 0.0) / H);
  float dy = y1 - y0;
  float meanD = abs(dy) < 2.0 ? a0 : (a0 - a1) * H / dy;
  float tau = uAtmoFog.x * dist * max(meanD, 0.0);
  float f = 1.0 - exp(-tau);
  vec3 hd = normalize(vec3(dir.x, max(dir.y, 0.035), dir.z));
#ifdef ATMO_ANALYTIC
  vec3 haze = atmoSky(hd);
#else
  vec3 haze = textureLod(uSkyLut, skyUv(hd), mix(4.5, 1.0, f * f)).rgb; // near haze takes the broad glow only, or the photo's detail shows as upright streaks
#endif
  return mix(col, haze, f);
}
`;

export const ATMO_FRAGMENT_PARS = `${ATMO_GLSL}\nvarying vec3 vFogWPos;`;
const VERT_PARS = 'varying vec3 vFogWPos;';
const VERT_FOG = `#include <fog_vertex>
#ifdef USE_FOG
  vFogWPos = cameraPosition + transpose(mat3(viewMatrix)) * mvPosition.xyz;
#endif`;
const FRAG_FOG = `
#ifdef USE_FOG
  {
    vec3 fogOff = vFogWPos - cameraPosition;
    float fogDist = length(fogOff);
    gl_FragColor.rgb = atmoApply(gl_FragColor.rgb, fogDist, fogOff / max(fogDist, 0.001), cameraPosition.y, vFogWPos.y);
  }
#endif
`;

// The sun is dimmed by the cloud shadow map inside the standard light loop.
const LIGHTS = THREE.ShaderChunk.lights_fragment_begin.replace(
  'getDirectionalLightInfo( directionalLight, directLight );',
  `getDirectionalLightInfo( directionalLight, directLight );
#ifdef USE_FOG
    directLight.color *= atmoCloudShade(vFogWPos);
#endif`,
);

let mainRenderer = null;

/** Patch a compiled shader (the argument of onBeforeCompile) to use the atmosphere fog and cloud shadows. */
export function applyAtmosphere(shader, renderer = mainRenderer) {
  if (!shader.fragmentShader.includes('#include <fog_fragment>') || shader.fragmentShader.includes('atmoApply')) return;
  Object.assign(shader.uniforms, atmosphere.uniforms);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>\n${VERT_PARS}`)
    .replace('#include <fog_vertex>', VERT_FOG);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\n${renderer === mainRenderer && mainRenderer ? '' : '#define ATMO_ANALYTIC\n'}${ATMO_FRAGMENT_PARS}`)
    .replace('#include <lights_fragment_begin>', LIGHTS)
    // Haze belongs in linear light, before tone mapping (three applies its own fog afterwards).
    .replace('#include <tonemapping_fragment>', `${FRAG_FOG}\n#include <tonemapping_fragment>`)
    .replace('#include <fog_fragment>', '');
}

let patched = false;
/** Install the atmosphere fog on every material that does not define its own onBeforeCompile. */
export function installAtmosphere(renderer) {
  mainRenderer = renderer; // only this renderer has the sky map; menu scenes use the analytic model
  if (patched) return;
  patched = true;
  THREE.Material.prototype.onBeforeCompile = function atmosphereCompile(shader, r) {
    applyAtmosphere(shader, r);
  };
}

/** Pull a material towards the camera by `k` of its distance (polygonOffset does nothing with a logarithmic depth buffer). */
export function depthBias(shader, k) {
  shader.fragmentShader = shader.fragmentShader.replace('#include <logdepthbuf_fragment>', `#include <logdepthbuf_fragment>
#if defined( USE_LOGDEPTHBUF ) || defined( USE_LOGARITHMIC_DEPTH_BUFFER )
  gl_FragDepth -= ${(k / Math.LN2 / 2).toFixed(7)} * logDepthBufFC;
#endif`);
}
