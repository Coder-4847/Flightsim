import * as THREE from 'three';
import { ATMO_GLSL, atmosphere } from './atmosphere.js';

// The HDR image pipeline. The world is drawn into a half-float target with a depth texture (optionally
// multisampled); then ambient occlusion, screen-space reflections, volumetric clouds and sun shafts are
// combined in linear light, followed by motion blur, bloom, lens effects, tone mapping, grading and
// edge anti-aliasing. Every stage can be switched off on its own; with all of it off the scene is
// drawn straight to the canvas and none of these targets exist.

const QUAD_VERT = 'out vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

const DEPTH_GLSL = /* glsl */ `
uniform sampler2D uDepth; uniform float uLogFar; uniform vec2 uTan; uniform mat3 uCamRot; uniform vec3 uCam;
// The scene uses a logarithmic depth buffer: this returns the view distance along the camera axis.
float viewDist(vec2 uv) { return exp2(textureLod(uDepth, uv, 0.0).r * uLogFar) - 1.0; }
bool isSky(vec2 uv) { return textureLod(uDepth, uv, 0.0).r >= 0.99999; }
vec3 viewRay(vec2 uv) { return vec3((uv * 2.0 - 1.0) * uTan, -1.0); }
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
`;

const HEAD = 'precision highp float; in vec2 vUv; out vec4 o;\n';

const AO_FRAG = `${HEAD}${DEPTH_GLSL}
uniform vec2 uTexel; uniform float uProj;
vec3 vp(vec2 uv) { return viewRay(uv) * viewDist(uv); }
void main() {
  float w = viewDist(vUv);
  if (w > 1400.0) { o = vec4(1.0, min(w, 6e4), 0.0, 1.0); return; }
  vec3 p = viewRay(vUv) * w;
  vec3 l = p - vp(vUv - vec2(uTexel.x, 0.0)); vec3 r = vp(vUv + vec2(uTexel.x, 0.0)) - p;
  vec3 b = p - vp(vUv - vec2(0.0, uTexel.y)); vec3 t = vp(vUv + vec2(0.0, uTexel.y)) - p;
  vec3 n = normalize(cross(abs(l.z) < abs(r.z) ? l : r, abs(b.z) < abs(t.z) ? b : t));
  float radius = clamp(w * 0.035, 0.5, 9.0);          // metres: contact shade up close, whole buildings from the air
  float ruv = min(radius * uProj / w, 0.12);
  float a = ign(gl_FragCoord.xy) * 6.2831853; float occ = 0.0;
  for (int i = 0; i < AO_SAMPLES; i++) {
    float f = (float(i) + 0.5) / float(AO_SAMPLES);
    float th = a + float(i) * 2.399963;
    vec2 q = vUv + vec2(cos(th) * uTan.y / uTan.x, sin(th)) * ruv * sqrt(f);
    vec3 v = vp(q) - p;
    float d2 = dot(v, v);
    occ += max(dot(v, n) / sqrt(d2 + 1e-4) - 0.12, 0.0) * smoothstep(radius * radius * 2.0, 0.0, d2);
  }
  float ao = clamp(1.0 - occ * 2.1 / float(AO_SAMPLES), 0.0, 1.0);
  o = vec4(mix(ao, 1.0, smoothstep(700.0, 1400.0, w)), w, 0.0, 1.0);
}`;

const AO_BLUR_FRAG = `${HEAD}uniform sampler2D uSrc; uniform vec2 uTexel;
void main() {
  vec2 c = textureLod(uSrc, vUv, 0.0).rg; float s = c.r * 0.01; float k = 0.01; // never empty, even where no neighbour is at this depth
  if (c.g > 1400.0) { o = vec4(1.0, c.g, 0.0, 1.0); return; }
  for (int y = -2; y < 2; y++) for (int x = -2; x < 2; x++) {
    vec2 t = textureLod(uSrc, vUv + (vec2(x, y) + 0.5) * uTexel, 0.0).rg;
    float g = exp(-abs(t.g - c.g) / (0.02 * c.g + 0.05)); s += t.r * g; k += g;
  }
  o = vec4(s / k, c.g, 0.0, 1.0);
}`;

// Light shafts: how much open sky lies between each pixel and the sun.
const RAYS_FRAG = `${HEAD}${DEPTH_GLSL}
uniform sampler2D uClouds; uniform float uHasClouds; uniform vec2 uSunUv;
void main() {
  vec2 d = (uSunUv - vUv) / float(RAY_STEPS); float j = ign(gl_FragCoord.xy); vec2 p = vUv + d * j; float s = 0.0; float k = 0.0; float w = 1.0;
  for (int i = 0; i < RAY_STEPS; i++) {
    vec2 q = clamp(p, 0.001, 0.999);
    float open = isSky(q) ? 1.0 : 0.0;
    if (uHasClouds > 0.5) open *= textureLod(uClouds, q, 0.0).a;
    s += open * w; k += w; w *= 0.965; p += d;
  }
  o = vec4(s / k, 0.0, 0.0, 1.0);
}`;

const COMBINE_FRAG = `${HEAD}${ATMO_GLSL}${DEPTH_GLSL}
uniform sampler2D uScene; uniform sampler2D uAO; uniform sampler2D uClouds; uniform sampler2D uRays;
uniform float uHasAO; uniform float uHasClouds; uniform float uHasRays; uniform vec2 uCloudRes; uniform vec2 uSunUv; uniform mat4 uVP; uniform float uTime;
vec2 toUv(vec3 p, out float w) { vec4 c = uVP * vec4(p, 1.0); w = c.w; return c.xy / c.w * 0.5 + 0.5; }
#if SSR_STEPS > 0
// Reflection of the scene in water and wet pavement (the alpha channel holds the reflectivity).
vec3 reflections(vec3 col, float refl, vec3 pos, vec3 rd, float w) {
  float far = smoothstep(4000.0, 300.0, w);
  vec2 rip = vec2(sin(pos.x * 0.9 + uTime * 1.3) + sin(pos.z * 0.37 - uTime), sin(pos.z * 0.8 - uTime * 1.1) + sin(pos.x * 0.41 + uTime * 0.8)) * 0.004 * far;
  vec3 R = reflect(rd, normalize(vec3(rip.x, 1.0, rip.y)));
  R.y = abs(R.y);
  float stepLen = max(w * 0.02, 0.6); float t = stepLen * (0.4 + ign(gl_FragCoord.xy)); float prev = 0.0;
  for (int i = 0; i < SSR_STEPS; i++) {
    vec3 q = pos + R * t; float qw; vec2 uv = toUv(q, qw);
    if (qw <= 0.0 || any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) break;
    float sw = viewDist(uv);
    float gap = qw - sw;
    if (gap > 0.0 && gap < max((t - prev) * 1.3, 2.0) && sw < 5e4) {
      float a = prev; float b = t;
      for (int k = 0; k < 5; k++) { float m = 0.5 * (a + b); vec2 mu = toUv(pos + R * m, qw); if (qw > viewDist(mu)) { b = m; uv = mu; } else a = m; }
      vec4 hit = textureLod(uScene, uv, 0.0);
      vec2 e = min(uv, 1.0 - uv); float conf = smoothstep(0.0, 0.1, min(e.x, e.y)) * smoothstep(0.75, 0.95, hit.a);
      return col + refl * conf * (min(hit.rgb, vec3(4.0)) - atmoReflect(R));
    }
    prev = t; t *= 1.0 + 9.0 / float(SSR_STEPS); 
  }
  return col;
}
#endif
void main() {
  vec4 src = textureLod(uScene, vUv, 0.0);
  vec3 col = max(src.rgb, 0.0);
  float raw = textureLod(uDepth, vUv, 0.0).r; float w = exp2(raw * uLogFar) - 1.0; bool sky = raw >= 0.99999;
  vec3 vr = viewRay(vUv); vec3 rd = normalize(uCamRot * vr); float dist = w * length(vr);
  if (!sky) {
#if SSR_STEPS > 0
    float refl = clamp(1.0 - src.a, 0.0, 1.0);
    refl *= smoothstep(1500.0, 600.0, w); // farther away the march is too coarse for trees and houses
    if (refl > 0.02) col = reflections(col, refl, uCam + rd * dist, rd, w);
#endif
    if (uHasAO > 0.5) col *= mix(1.0, textureLod(uAO, vUv, 0.0).r, 0.85);
  }
  if (uHasClouds > 0.5) {
    // Depth-aware upsampling, so distant clouds do not bleed over the aircraft's outline.
    vec2 g = vUv * uCloudRes - 0.5; vec2 f = fract(g); vec2 base = (floor(g) + 0.5) / uCloudRes; vec2 px = 1.0 / uCloudRes;
    vec4 c = vec4(0.0); float k = 0.0; float mw = min(w, 60000.0);
    for (int i = 0; i < 4; i++) {
      vec2 off = vec2(i & 1, i >> 1); vec2 q = base + off * px;
      float bw = mix(1.0 - f.x, f.x, off.x) * mix(1.0 - f.y, f.y, off.y);
      float dw = min(viewDist(q), 60000.0);
      float g2 = bw * (1e-3 + exp(-abs(dw - mw) / (0.06 * mw + 1.0) * 1.5)); c += textureLod(uClouds, q, 0.0) * g2; k += g2;
    }
    c /= k;
    col = col * c.a + c.rgb;
  }
  if (uHasRays > 0.001) {
    float shaft = textureLod(uRays, vUv, 0.0).r;
    vec2 dv = (vUv - uSunUv) * vec2(uTan.x / uTan.y, 1.0);
    float glow = exp(-dot(dv, dv) * 2.2);
    col += uAtmoSunCol * shaft * shaft * glow * uHasRays;
  }
  o = vec4(min(col, vec3(200.0)), 1.0);
}`;

const BLUR_FRAG = `${HEAD}${DEPTH_GLSL}
uniform sampler2D uSrc; uniform mat4 uPrevVP; uniform float uAmount; uniform vec2 uNear;
void main() {
  vec3 c = textureLod(uSrc, vUv, 0.0).rgb;
  float w = min(viewDist(vUv), 60000.0);
  vec4 pc = uPrevVP * vec4(uCam + uCamRot * viewRay(vUv) * w, 1.0);
  vec2 v = (vUv - (pc.xy / pc.w * 0.5 + 0.5)) * uAmount;
  // The followed aircraft moves with the camera: keep it sharp.
  v *= smoothstep(uNear.x, uNear.y, w);
  float len = length(v); if (len > 0.035) v *= 0.035 / len;
  if (len < 0.0006 || pc.w <= 0.0) { o = vec4(c, 1.0); return; }
  float j = ign(gl_FragCoord.xy) - 0.5; vec3 s = c; float k = 1.0;
  for (int i = 0; i < BLUR_TAPS; i++) {
    vec2 q = vUv + v * ((float(i) + 0.5 + j) / float(BLUR_TAPS) - 0.5);
    float sw = viewDist(q); float g = sw < uNear.x && w > uNear.x ? 0.0 : 1.0;
    s += min(textureLod(uSrc, q, 0.0).rgb, vec3(12.0)) * g; k += g;
  }
  o = vec4(s / k, 1.0);
}`;

const DOWN_FRAG = `${HEAD}uniform sampler2D uSrc; uniform vec2 uTexel; uniform float uFirst;
vec3 t(float x, float y) { vec3 c = textureLod(uSrc, vUv + vec2(x, y) * uTexel, 0.0).rgb; return c; }
vec3 k(vec3 c) { return c / (1.0 + max(c.r, max(c.g, c.b)) * 0.25); }
void main() {
  vec3 a = t(-2., 2.), b = t(0., 2.), c = t(2., 2.), d = t(-2., 0.), e = t(0., 0.), f = t(2., 0.), g = t(-2., -2.), h = t(0., -2.), i = t(2., -2.);
  vec3 j = t(-1., 1.), l = t(1., 1.), m = t(-1., -1.), n = t(1., -1.);
  if (uFirst > 0.5) { a = k(a); b = k(b); c = k(c); d = k(d); e = k(e); f = k(f); g = k(g); h = k(h); i = k(i); j = k(j); l = k(l); m = k(m); n = k(n); }
  vec3 s = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + l + m + n) * 0.125;
  if (uFirst > 0.5) { float y = max(s.r, max(s.g, s.b)); float q = clamp(y - 0.75, 0.0, 0.7); q = q * q / 1.4; s *= max(q, y - 1.1) / max(y, 1e-4); }
  o = vec4(max(s, 0.0), 1.0);
}`;
const UP_FRAG = `${HEAD}uniform sampler2D uSrc; uniform vec2 uTexel; uniform float uGain;
void main() {
  vec3 s = vec3(0.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) s += textureLod(uSrc, vUv + vec2(x, y) * uTexel, 0.0).rgb * float((2 - abs(x)) * (2 - abs(y)));
  o = vec4(s / 16.0 * uGain, 1.0);
}`;

const FINAL_VERT = /* glsl */ `out vec2 vUv; flat out float vSun;
uniform sampler2D uDepth; uniform sampler2D uClouds; uniform float uHasClouds; uniform vec2 uSunUv; uniform float uFlare;
void main() {
  vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); vSun = 0.0;
  if (uFlare > 0.001) { // how much of the sun disc is visible
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      vec2 q = uSunUv + vec2(x, y) * 0.006;
      float s = textureLod(uDepth, q, 0.0).r >= 0.99999 ? 1.0 : 0.0;
      if (uHasClouds > 0.5) s *= textureLod(uClouds, q, 0.0).a;
      vSun += s / 9.0;
    }
    vec2 e = min(uSunUv, 1.0 - uSunUv); vSun *= smoothstep(-0.02, 0.04, min(e.x, e.y)) * uFlare;
  }
}`;
const FINAL_FRAG = `precision highp float; in vec2 vUv; flat in float vSun; out vec4 o;
uniform sampler2D uSrc; uniform sampler2D uBloom; uniform float uBloomAmt; uniform float uAspect; uniform float uTime; uniform vec2 uSunUv; uniform vec3 uSunCol;
uniform float uExposure; uniform vec4 uGrade; uniform vec3 uTint; uniform float uVignette; uniform float uGrain; uniform float uFringe; uniform float uNvg; uniform vec2 uPilot;
uniform vec4 uHaze[2]; uniform vec4 uHazeDir[2];
float h2(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float n2(vec2 p) { vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + vec2(1, 1)), f.x), f.y); }
vec3 aces(vec3 c) { // Stephen Hill's fit of the ACES RRT + ODT
  c *= uExposure / 0.6;
  c = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777) * c;
  c = (c * (c + 0.0245786) - 0.000090537) / (c * (0.983729 * c + 0.4329510) + 0.238081);
  return clamp(mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602) * c, 0.0, 1.0);
}
vec3 flare() {
  if (vSun < 0.004) return vec3(0.0);
  vec2 a = vec2(uAspect, 1.0); vec2 s = (uSunUv - 0.5) * a; vec2 p = (vUv - 0.5) * a; vec3 f = vec3(0.0);
  float r = length(p - s); float ang = atan(p.y - s.y, p.x - s.x);
  f += uSunCol * (0.028 / (r * 9.0 + 0.12)) * (0.95 + 0.05 * cos(ang * 6.0 + 0.6)) * smoothstep(0.9, 0.0, r); // glare with faint blades
  for (int i = 0; i < 5; i++) {
    float k = float(i); float at = -0.35 - k * 0.36; float sz = 0.035 + 0.05 * h2(vec2(k, 2.0));
    float d = length(p - s * at); vec3 c = 0.5 + 0.5 * cos(vec3(0.0, 2.1, 4.2) + k * 1.7);
    f += c * uSunCol * 0.014 * (smoothstep(sz, sz * 0.86, d) * 0.5 + smoothstep(sz * 0.12, 0.0, abs(d - sz * 0.9)));
  }
  float ring = abs(length(p + s * 0.9) - 0.52); f += (0.5 + 0.5 * cos(vec3(0.0, 2.1, 4.2) + ring * 90.0)) * smoothstep(0.02, 0.0, ring) * 0.004;
  return f * vSun;
}
void main() {
  vec2 uv = vUv; vec2 as = vec2(uAspect, 1.0);
  for (int i = 0; i < 2; i++) if (uHaze[i].w > 0.0) { // hot air behind the engines bends the view
    vec2 d = (vUv - uHaze[i].xy) * as; float along = dot(d, uHazeDir[i].xy); float len = uHazeDir[i].z; float wide = uHaze[i].z * (1.0 + along / len * 1.4);
    float side = dot(d, vec2(-uHazeDir[i].y, uHazeDir[i].x));
    float m = smoothstep(-0.1 * len, 0.05 * len, along) * smoothstep(len, 0.0, along) * smoothstep(wide, 0.0, abs(side));
    vec2 q = d / max(uHaze[i].z, 0.002); float tt = uTime * 9.0;
    uv += (vec2(n2(q * 1.6 - uHazeDir[i].xy * tt), n2(q * 1.6 + 31.0 - uHazeDir[i].xy * tt)) - 0.5) * m * uHaze[i].w * uHaze[i].z * 0.55;
  }
  vec3 c = textureLod(uSrc, uv, 0.0).rgb;
  if (uFringe > 0.0001) { vec2 e = (uv - 0.5) * dot(uv - 0.5, uv - 0.5) * uFringe; c.r = textureLod(uSrc, uv + e, 0.0).r; c.b = textureLod(uSrc, uv - e, 0.0).b; }
  if (uBloomAmt > 0.001) c += textureLod(uBloom, uv, 0.0).rgb * uBloomAmt;
  c += flare();
  vec2 vv = (vUv - 0.5) * vec2(mix(1.0, uAspect, 0.5), 1.0);
  c *= 1.0 - uVignette * smoothstep(0.25, 0.95, length(vv));
  if (uNvg > 0.5) c = vec3(dot(c, vec3(0.45, 0.45, 0.1))); // the tube only sees brightness
  c = aces(c * uTint);
  // Grade in display space: contrast, saturation, shadow lift.
  c = mix(c * 12.92, 1.055 * pow(max(c, 1e-5), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
  c = mix(vec3(0.5), c, uGrade.x); float y = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(y), c, uGrade.y) + uGrade.z * (1.0 - y);
  if (uPilot.x + uPilot.y > 0.002) { // too much g: the colours fade and the sight closes in from the edges
    float rim = length((vUv - vec2(0.5, 0.48)) * vec2(mix(1.0, uAspect, 0.7), 1.0)); float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c = mix(c, vec3(l), clamp(uPilot.x * 1.7, 0.0, 1.0)); float open = mix(1.7, 0.06, smoothstep(0.2, 1.0, uPilot.x));
    c *= 1.0 - smoothstep(open * 0.55, open, rim) * clamp(uPilot.x * 2.2, 0.0, 0.97);
    c = mix(c, vec3(l * 0.9 + 0.12, l * 0.16, l * 0.12), uPilot.y * (0.35 + 0.5 * smoothstep(0.1, 0.9, rim)));
  }
  float g = h2(gl_FragCoord.xy + fract(uTime) * 61.0) - 0.5;
  if (uNvg > 0.5) { float l = c.g + g * 0.16; l *= 0.94 + 0.06 * sin(gl_FragCoord.y * 1.6); c = vec3(0.16, 1.0, 0.34) * l + vec3(0.6, 0.0, 0.45) * smoothstep(0.75, 1.0, l); c *= 1.0 - 0.75 * smoothstep(0.5, 0.95, length(vv)); }
  c += g * (uGrain * 0.07 + 1.0 / 255.0);
  o = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

// Edge anti-aliasing (FXAA-style, after Timothy Lottes' public description) and contrast-adaptive sharpening.
const AA_FRAG = `${HEAD}uniform sampler2D uSrc; uniform vec2 uTexel; uniform float uEdge; uniform float uSharp;
float L(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
vec3 T(vec2 u) { return textureLod(uSrc, u, 0.0).rgb; }
void main() {
  vec3 m = T(vUv); vec3 c = m;
  vec3 n = T(vUv + vec2(0.0, uTexel.y)); vec3 s = T(vUv - vec2(0.0, uTexel.y)); vec3 e = T(vUv + vec2(uTexel.x, 0.0)); vec3 w = T(vUv - vec2(uTexel.x, 0.0));
  float lm = L(m), ln = L(n), ls = L(s), le = L(e), lw = L(w); float lo = min(lm, min(min(ln, ls), min(le, lw))); float hi = max(lm, max(max(ln, ls), max(le, lw)));
  float range = hi - lo;
  if (uEdge > 0.5 && range > max(0.04, hi * 0.11)) {
    float nw = L(T(vUv + vec2(-1, 1) * uTexel)), ne = L(T(vUv + uTexel)), sw = L(T(vUv - uTexel)), se = L(T(vUv + vec2(1, -1) * uTexel));
    vec2 dir = vec2(-((nw + ne) - (sw + se)), (ne + se) - (nw + sw));
    float red = max((nw + ne + sw + se) * 0.03125, 0.0078); dir = clamp(dir / (min(abs(dir.x), abs(dir.y)) + red), -8.0, 8.0) * uTexel;
    vec3 a = 0.5 * (T(vUv - dir / 6.0) + T(vUv + dir / 6.0)); vec3 b = a * 0.5 + 0.25 * (T(vUv - dir * 0.5) + T(vUv + dir * 0.5));
    float lb = L(b); float dl = min(lo, min(min(nw, ne), min(sw, se))); float dh = max(hi, max(max(nw, ne), max(sw, se)));
    c = lb < dl || lb > dh ? a : b;
  }
  if (uSharp > 0.001) {
    vec3 mn = min(m, min(min(n, s), min(e, w))); vec3 mx = max(m, max(max(n, s), max(e, w)));
    vec3 amp = sqrt(clamp(min(mn, 1.0 - mx) / max(mx, 1e-3), 0.0, 1.0)); vec3 k = -amp * mix(0.0, 0.19, uSharp);
    c = clamp((c + (n + s + e + w) * k) / (1.0 + 4.0 * k), 0.0, 1.0);
  }
  o = vec4(c, 1.0);
}`;

const LOOKS = {
  // contrast, saturation, shadow lift, unused; tint
  natural: { grade: [1.0, 1.04, 0], tint: [1, 1, 1] },
  filmic: { grade: [1.06, 1.08, 0.006], tint: [1.03, 1.0, 0.965] },
  vivid: { grade: [1.07, 1.26, 0], tint: [1.0, 1.0, 1.0] },
  cool: { grade: [1.05, 0.96, 0.006], tint: [0.95, 1.0, 1.06] },
};
const BLOOM_LEVELS = 6;
const _v = new THREE.Vector3();
const _p = new THREE.Vector3();

export class PostPipeline {
  constructor(renderer) {
    this.renderer = renderer;
    this.supported = !!renderer.extensions.get('EXT_color_buffer_float') || !!renderer.extensions.get('EXT_color_buffer_half_float');
    this.pilot = new THREE.Vector2(); // grey-out, red-out
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.quad.frustumCulled = false;
    this.quadScene = new THREE.Scene();
    this.quadScene.add(this.quad);
    this.opts = { samples: 0, ao: 'off', ssr: 'off', bloom: 0.5, motionBlur: 0, rays: true, flare: true, haze: true, look: 'filmic', brightness: 1, vignette: 0.3, grain: 0, fringe: 0, fxaa: true, sharpen: 0.3, scale: 1 };
    this.view = { rot: new THREE.Matrix3(), tan: new THREE.Vector2(), vp: new THREE.Matrix4(), prevVP: new THREE.Matrix4(), logFar: 1, cut: true };
    this.lastPos = new THREE.Vector3();
    this.near = new THREE.Vector2(0, 0.001);
    this.haze = [];
    this.time = 0;
    this.mats = {};
    this.size = '';
  }

  #mat(key, frag, uniforms, defines, extra = {}) {
    const id = `${key}|${JSON.stringify(defines ?? {})}`;
    const old = this.mats[key];
    if (old?.userData.id === id) return old;
    old?.dispose();
    const depth = { uDepth: { value: null }, uLogFar: { value: 1 }, uTan: { value: this.view.tan }, uCamRot: { value: this.view.rot }, uCam: { value: new THREE.Vector3() } };
    const m = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: QUAD_VERT, fragmentShader: frag, depthTest: false, depthWrite: false, defines: defines ?? {},
      uniforms: { ...depth, ...uniforms }, ...extra,
    });
    m.userData.id = id;
    this.mats[key] = m;
    return m;
  }

  #draw(mat, target) {
    this.quad.material = mat;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.quadScene, this.camera);
  }

  #resize(w, h) {
    const o = this.opts;
    const key = `${w}x${h}x${o.samples}`;
    if (key === this.size) return;
    this.size = key;
    this.free();
    this.size = key;
    this.w = w; this.h = h;
    const hdr = { type: THREE.HalfFloatType, depthBuffer: false };
    this.sceneRT = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: o.samples, depthTexture: new THREE.DepthTexture(w, h, THREE.UnsignedIntType) });
    this.hdrA = new THREE.WebGLRenderTarget(w, h, hdr);
    this.hdrB = new THREE.WebGLRenderTarget(w, h, hdr);
    const hw = Math.max(1, w >> 1); const hh = Math.max(1, h >> 1);
    this.aoA = new THREE.WebGLRenderTarget(hw, hh, { ...hdr, format: THREE.RGFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.aoB = new THREE.WebGLRenderTarget(hw, hh, { ...hdr, format: THREE.RGFormat });
    this.raysRT = new THREE.WebGLRenderTarget(Math.max(1, w >> 2), Math.max(1, h >> 2), { depthBuffer: false });
    this.bloom = [];
    for (let i = 0; i < BLOOM_LEVELS; i++) this.bloom.push(new THREE.WebGLRenderTarget(Math.max(1, w >> (i + 1)), Math.max(1, h >> (i + 1)), hdr));
    this.ldr = new THREE.WebGLRenderTarget(w, h, { depthBuffer: false });
  }

  free() {
    this.sceneRT?.depthTexture?.dispose();
    [this.sceneRT, this.hdrA, this.hdrB, this.aoA, this.aoB, this.raysRT, this.ldr, ...(this.bloom ?? [])].forEach((t) => t?.dispose());
    this.sceneRT = null;
    this.size = '';
  }

  #updateView(camera) {
    const v = this.view;
    camera.updateMatrixWorld();
    v.rot.setFromMatrix4(camera.matrixWorld);
    const t = Math.tan((camera.fov * Math.PI) / 360) / camera.zoom;
    v.tan.set(t * camera.aspect, t);
    v.logFar = Math.log2(camera.far + 1);
    v.prevVP.copy(v.vp);
    v.vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    v.cut = this.first !== false || camera.position.distanceToSquared(this.lastPos) > 160000;
    this.first = false;
    this.lastPos.copy(camera.position);
    if (v.cut) v.prevVP.copy(v.vp);
  }

  #bind(m, camera) {
    const u = m.uniforms;
    u.uDepth.value = this.sceneRT.depthTexture; u.uLogFar.value = this.view.logFar; u.uCam.value.copy(camera.position);
    return u;
  }

  /** `width`/`height` are the canvas pixels; the world renders at `opts.scale` of that. */
  render(scene, camera, clouds, env, dt, width, height) {
    const o = this.opts; const r = this.renderer;
    this.time += dt;
    this.#resize(Math.max(16, Math.round(width * o.scale)), Math.max(16, Math.round(height * o.scale)));
    this.#updateView(camera);
    const { w, h } = this;
    const texel = (t) => new THREE.Vector2(1 / t.width, 1 / t.height);
    const autoClear = r.autoClear;
    r.setRenderTarget(this.sceneRT);
    r.render(scene, camera);

    const useClouds = clouds?.enabled;
    const cloudTex = useClouds ? clouds.render(this.sceneRT.depthTexture, camera, this.view, w, h) : null;

    if (o.ao !== 'off') {
      const m = this.#mat('ao', AO_FRAG, { uTexel: { value: new THREE.Vector2() }, uProj: { value: 1 } }, { AO_SAMPLES: o.ao === 'high' ? 16 : 8 });
      const u = this.#bind(m, camera);
      u.uTexel.value.copy(texel(this.sceneRT)); u.uProj.value = 0.5 / this.view.tan.y;
      this.#draw(m, this.aoA);
      const b = this.#mat('aoBlur', AO_BLUR_FRAG, { uSrc: { value: null }, uTexel: { value: new THREE.Vector2() } });
      b.uniforms.uSrc.value = this.aoA.texture; b.uniforms.uTexel.value.copy(texel(this.aoA));
      this.#draw(b, this.aoB);
    }

    // Where the sun is on screen.
    _v.copy(camera.position).addScaledVector(env.sunDir, 50000).project(camera);
    const facing = camera.getWorldDirection(_p).dot(env.sunDir);
    const sunUv = new THREE.Vector2(_v.x * 0.5 + 0.5, _v.y * 0.5 + 0.5);
    const sunUp = THREE.MathUtils.smoothstep(env.sunDir.y, -0.03, 0.03) * (1 - env.cloudDim);
    const edge = 1 - THREE.MathUtils.smoothstep(Math.max(Math.abs(_v.x), Math.abs(_v.y)), 1.0, 1.7);
    const rays = o.rays && facing > 0.1 ? 0.13 * sunUp * edge * (1.35 - Math.min(1, env.sunDir.y * 1.3)) : 0;
    if (rays > 0.003) {
      const m = this.#mat('rays', RAYS_FRAG, { uClouds: { value: null }, uHasClouds: { value: 0 }, uSunUv: { value: new THREE.Vector2() } }, { RAY_STEPS: 26 });
      const u = this.#bind(m, camera);
      u.uClouds.value = cloudTex; u.uHasClouds.value = cloudTex ? 1 : 0; u.uSunUv.value.copy(sunUv);
      this.#draw(m, this.raysRT);
    }
    {
      const m = this.#mat('combine', COMBINE_FRAG, {
        ...atmosphere.uniforms, uScene: { value: null }, uAO: { value: null }, uClouds: { value: null }, uRays: { value: null }, uHasAO: { value: 0 }, uHasClouds: { value: 0 }, uHasRays: { value: 0 },
        uCloudRes: { value: new THREE.Vector2(1, 1) }, uSunUv: { value: new THREE.Vector2() }, uVP: { value: this.view.vp }, uTime: { value: 0 },
      }, { SSR_STEPS: o.ssr === 'high' ? 40 : o.ssr === 'medium' ? 22 : 0 });
      const u = this.#bind(m, camera);
      u.uScene.value = this.sceneRT.texture; u.uAO.value = this.aoB.texture; u.uClouds.value = cloudTex; u.uRays.value = this.raysRT.texture;
      u.uHasAO.value = o.ao !== 'off' ? 1 : 0; u.uHasClouds.value = cloudTex ? 1 : 0; u.uHasRays.value = rays > 0.003 ? rays : 0;
      if (cloudTex) u.uCloudRes.value.set(clouds.size[0], clouds.size[1]);
      u.uSunUv.value.copy(sunUv); u.uTime.value = this.time;
      this.#draw(m, this.hdrA);
    }

    let src = this.hdrA;
    if (o.motionBlur > 0.01 && !this.view.cut && dt > 0) {
      const m = this.#mat('blur', BLUR_FRAG, { uSrc: { value: null }, uPrevVP: { value: this.view.prevVP }, uAmount: { value: 0 }, uNear: { value: this.near } }, { BLUR_TAPS: 8 });
      const u = this.#bind(m, camera);
      u.uSrc.value = src.texture;
      u.uAmount.value = o.motionBlur * Math.min(1.5, (1 / 60) / Math.max(dt, 1 / 240)); // same blur at every frame rate
      this.#draw(m, this.hdrB);
      src = this.hdrB;
    }

    if (o.bloom > 0.01) {
      const d = this.#mat('down', DOWN_FRAG, { uSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uFirst: { value: 1 } });
      let from = src;
      for (let i = 0; i < BLOOM_LEVELS; i++) {
        d.uniforms.uSrc.value = from.texture; d.uniforms.uTexel.value.copy(texel(from)); d.uniforms.uFirst.value = i === 0 ? 1 : 0;
        this.#draw(d, this.bloom[i]);
        from = this.bloom[i];
      }
      const u = this.#mat('up', UP_FRAG, { uSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uGain: { value: 0.9 } }, null, { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, transparent: true });
      r.autoClear = false;
      for (let i = BLOOM_LEVELS - 1; i > 0; i--) {
        u.uniforms.uSrc.value = this.bloom[i].texture; u.uniforms.uTexel.value.copy(texel(this.bloom[i]));
        this.#draw(u, this.bloom[i - 1]);
      }
      r.autoClear = autoClear;
    }

    const f = this.#mat('final', FINAL_FRAG, {
      uSrc: { value: null }, uBloom: { value: null }, uBloomAmt: { value: 0 }, uAspect: { value: 1 }, uTime: { value: 0 }, uSunUv: { value: new THREE.Vector2() }, uSunCol: { value: atmosphere.uniforms.uAtmoSunCol.value },
      uClouds: { value: null }, uHasClouds: { value: 0 }, uFlare: { value: 0 }, uExposure: { value: 1 }, uGrade: { value: new THREE.Vector4() }, uTint: { value: new THREE.Vector3() },
      uVignette: { value: 0 }, uGrain: { value: 0 }, uFringe: { value: 0 }, uNvg: { value: 0 }, uPilot: { value: this.pilot }, uHaze: { value: [new THREE.Vector4(), new THREE.Vector4()] }, uHazeDir: { value: [new THREE.Vector4(), new THREE.Vector4()] },
    }, null, { vertexShader: FINAL_VERT });
    const u = this.#bind(f, camera);
    const look = LOOKS[o.look] ?? LOOKS.natural;
    u.uSrc.value = src.texture; u.uBloom.value = this.bloom[0].texture; u.uBloomAmt.value = o.bloom * 0.34; u.uAspect.value = w / h; u.uTime.value = this.time % 1000;
    u.uSunUv.value.copy(sunUv); u.uClouds.value = cloudTex; u.uHasClouds.value = cloudTex ? 1 : 0; u.uFlare.value = o.flare && facing > 0.1 ? sunUp : 0;
    // The eye opens up as the sun gets low.
    const low = THREE.MathUtils.smoothstep(env.sunDir.y, -0.12, 0.05) * (1 - THREE.MathUtils.smoothstep(env.sunDir.y, 0.08, 0.35));
    u.uExposure.value = 0.95 * o.brightness * (1 + 0.45 * low + 0.35 * env.night); u.uGrade.value.set(...look.grade, 0); u.uTint.value.set(...look.tint);
    u.uNvg.value = this.nvg ? 1 : 0;
    if (this.nvg) u.uExposure.value *= 1 + 7 * env.night;
    u.uVignette.value = o.vignette; u.uGrain.value = o.grain; u.uFringe.value = o.fringe * 0.012;
    for (let i = 0; i < 2; i++) this.#haze(u, i, camera);
    this.#draw(f, this.ldr);

    const a = this.#mat('aa', AA_FRAG, { uSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uEdge: { value: 1 }, uSharp: { value: 0 } });
    a.uniforms.uSrc.value = this.ldr.texture; a.uniforms.uTexel.value.copy(texel(this.ldr)); a.uniforms.uEdge.value = o.fxaa ? 1 : 0; a.uniforms.uSharp.value = o.sharpen;
    this.#draw(a, null);
  }

  /** Project a hot exhaust plume (world position, direction, radius, length, strength) to the screen. */
  #haze(u, i, camera) {
    const hz = this.opts.haze ? this.haze[i] : null;
    const a = u.uHaze.value[i]; const b = u.uHazeDir.value[i];
    a.w = 0;
    if (!hz || hz.strength < 0.02) return;
    _v.copy(hz.pos); const dist = _v.distanceTo(camera.position); _v.project(camera);
    _p.copy(hz.pos).addScaledVector(hz.dir, hz.length).project(camera);
    if (_v.z > 1 || _p.z > 1) return;
    const asp = camera.aspect;
    const dx = (_p.x - _v.x) * 0.5 * asp; const dy = (_p.y - _v.y) * 0.5;
    const rad = (hz.radius / dist) / (2 * this.view.tan.y);
    const len = Math.max(Math.hypot(dx, dy), rad * 2.2);
    a.set(_v.x * 0.5 + 0.5, _v.y * 0.5 + 0.5, rad * 1.5, hz.strength);
    const l = Math.hypot(dx, dy) || 1;
    if (l < rad * 0.5) b.set(0, 1, len, 0); else b.set(dx / l, dy / l, len, 0);
  }

  /** Frames were skipped (pause, camera cut): do not blur or reproject across the gap. */
  reset() { this.first = true; }
}
