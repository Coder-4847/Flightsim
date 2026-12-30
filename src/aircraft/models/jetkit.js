import * as THREE from 'three';
import {
  HIGH, LOW, MEDIUM, Parts, T, TAU, cylX, loftBody, revolve, roundedBox, std, tubeBetween, vec, extrudeShape, sphereG,
} from './kit.js';

// Jet-specific assemblies: exhaust nozzles with afterburner flames, missiles, canopy bows, seats, pylons.

/** Convergent-divergent nozzle shell with overlapping petals, a dark liner and a flame-holder, opening aft along -X. */
export function nozzleParts(parts, { x, y = 0, z = 0, r0, r1, len, petals = 16, detail = HIGH, liner = true }) {
  const m = T(x, y, z);
  // Petal skin: alternate petals sit slightly proud so the pleats read as overlapping plates.
  const rings = detail === HIGH ? 7 : 3;
  const seg = petals * 2;
  const pos = []; const idx = [];
  for (let i = 0; i <= rings; i++) {
    const t = i / rings;
    const r = r0 + (r1 - r0) * (t < 0.55 ? t / 0.55 * 0.7 : 0.7 + (t - 0.55) / 0.45 * 0.3);
    for (let s = 0; s <= seg; s++) {
      const a = (s / seg) * TAU;
      const pleat = detail === HIGH ? (s % 2 ? 1 : 0) * 0.012 * r : 0;
      pos.push(-len * t, Math.sin(a) * (r + pleat), Math.cos(a) * (r + pleat));
    }
  }
  const cols = seg + 1;
  for (let i = 0; i < rings; i++) for (let s = 0; s < seg; s++) { const a = i * cols + s; idx.push(a, a + cols, a + 1, a + 1, a + cols, a + cols + 1); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  // Face outward.
  const n = g.attributes.normal; const p = g.attributes.position;
  const mid = (Math.floor(rings / 2) * cols + 2);
  if (n.getY(mid) * p.getY(mid) + n.getZ(mid) * p.getZ(mid) < 0) { const a = g.index.array; for (let i = 0; i < a.length; i += 3) { const t = a[i + 1]; a[i + 1] = a[i + 2]; a[i + 2] = t; } g.computeVertexNormals(); }
  parts.add('exhaust', std(g), m);
  // Inner liner (visible inside the exit) and the afterburner ring/flame-holder.
  if (liner) {
    // Double-sided dark liner plus a turbine face deep inside, so nothing can be seen through the exit from behind.
    parts.add('intake', revolve([[-len * 0.98, r1 * 0.97], [-len * 0.4, r0 * 0.95], [0, r0 * 0.9]], 20), m);
    parts.add('intake', std(new THREE.CircleGeometry(r0 * 0.92, 20)), T(x - len * 0.12, y, z, 0, -Math.PI / 2, 0));
    parts.add('steel', std(new THREE.ConeGeometry(r0 * 0.34, len * 0.34, 16).rotateZ(Math.PI / 2)), T(x - len * 0.2, y, z));
    if (detail > LOW) {
      parts.add('steel', revolve([[-len * 0.35, r0 * 0.78], [-len * 0.35, r0 * 0.62], [-len * 0.4, r0 * 0.62], [-len * 0.4, r0 * 0.78]], 16), m);
      parts.add('exhaust', std(new THREE.TorusGeometry(r1 * 0.92, r1 * 0.035, 6, 24).rotateY(Math.PI / 2)), T(x - len * 0.995, y, z));
    }
  }
}

/** Afterburner flame group for the rig: origin at the nozzle exit, flame along -X. Returns { group, mat }. */
const FLAME = {
  // [outer, inner, shock diamond count, strength]
  jet: [0xff7a2a, 0x9fb4ff, 6, 1],
  rocket: [0xffa648, 0xfff0cc, 3, 1.35],
  scram: [0x6a7bff, 0xd8c8ff, 8, 1],
};
const flameVert = `
varying vec3 vN; varying vec3 vV; varying float vS; varying float vA;
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  vS = uv.y; vA = uv.x;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}`;
const flameFrag = `
uniform vec3 uOuter; uniform vec3 uInner; uniform float uTime; uniform float uK; uniform float uN; uniform float uCore; uniform float uGain;
varying vec3 vN; varying vec3 vV; varying float vS; varying float vA;
#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
  #include <logdepthbuf_fragment>
  float s = 1.0 - vS; // 0 at the nozzle, 1 at the tip
  float body = pow(abs(dot(normalize(vN), normalize(vV))), mix(2.2, 1.3, uCore)); // soft edges: thin at the rim, dense through the middle
  float flick = 0.88 + 0.12 * sin(uTime * 47.0 + s * 23.0) * sin(uTime * 31.0 - s * 11.0 + vA * 12.0);
  float d = fract(s * uN + 0.35);
  float shock = pow(1.0 - abs(d * 2.0 - 1.0), 5.0) * smoothstep(0.02, 0.08, s) * (1.0 - s);
  float fade = pow(1.0 - s, 1.4) * smoothstep(0.0, 0.015, s);
  vec3 c = mix(uInner, uOuter, smoothstep(0.0, 0.45, s) * (1.0 - uCore * 0.7));
  c = mix(c, vec3(1.0, 0.95, 0.85), shock * 0.8);
  float a = body * (fade * 0.75 + shock * uCore * 1.3) * flick * uK * uGain;
  gl_FragColor = vec4(c * a * 1.5, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** Afterburner, rocket or scramjet flame along -X from the group's origin. style: jet | rocket | scram. */
export function burnerFlame(radius, length, style = 'jet') {
  const [outerC, innerC, n, gain] = FLAME[style];
  const group = new THREE.Group();
  const uTime = { value: 0 }; const uK = { value: 1 };
  const layer = (r0, r1, len, core) => {
    const geo = new THREE.CylinderGeometry(r0, r1, len, 24, 10, true); // +Y end becomes the nozzle end
    geo.rotateZ(-Math.PI / 2); geo.translate(-len / 2, 0, 0);
    const mat = new THREE.ShaderMaterial({
      uniforms: { uOuter: { value: new THREE.Color(outerC) }, uInner: { value: new THREE.Color(innerC) }, uTime, uK, uN: { value: n }, uCore: { value: core }, uGain: { value: gain } },
      vertexShader: flameVert, fragmentShader: flameFrag, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    });
    const m = new THREE.Mesh(geo, mat);
    m.renderOrder = 3;
    group.add(m);
    return mat;
  };
  const mat = layer(radius * 0.97, radius * (style === 'rocket' ? 1.5 : 0.35), length, 0);
  layer(radius * 0.55, radius * 0.12, length * 0.72, 1);
  const hot = new THREE.Mesh(new THREE.CircleGeometry(radius * 0.92, 24).rotateY(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: style === 'scram' ? 0xb8b0ff : 0xffd9a0, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }));
  hot.position.x = 0.12;
  group.add(hot);
  group.visible = false;
  return { group, mat, tick(time, k) { uTime.value = time; uK.value = Math.min(1, 0.35 + k * 0.75); hot.material.opacity = 0.3 + 0.55 * Math.min(1, k); } };
}

/** Short-range missile along +X (nose forward): body, seeker, four fins and canard fins. Origin at the middle of the body. */
export function missileParts(parts, { x, y, z, len = 2.9, r = 0.063, detail = HIGH, paint = 'radome' }) {
  const m = T(x, y, z);
  parts.add(paint, revolve([[-len * 0.5, r * 0.85], [-len * 0.45, r], [len * 0.35, r], [len * 0.4, r * 0.92], [len * 0.47, r * 0.55], [len * 0.5, 0.002]], 14), m);
  parts.add('dark', revolve([[len * 0.38, r * 0.96], [len * 0.4, r * 0.92], [len * 0.47, r * 0.55], [len * 0.5, 0.002]], 14), m);
  if (detail > LOW) {
    const fin = (px, span, chord, rot) => parts.add('steel', std(new THREE.BoxGeometry(chord, span, 0.006)), T(x + px, y, z, rot, 0, 0).multiply(new THREE.Matrix4().makeTranslation(0, r + span / 2 - 0.005, 0)));
    for (let i = 0; i < 4; i++) { fin(-len * 0.4, 0.17, 0.32, (i * Math.PI) / 2); fin(len * 0.2, 0.09, 0.18, (i * Math.PI) / 2 + Math.PI / 4); }
    parts.add('black', std(new THREE.CylinderGeometry(r * 1.0, r * 1.0, 0.02, 12)).rotateZ(Math.PI / 2), T(x + len * 0.12, y, z));
  }
}

/** Launcher rail with a pylon stub. */
export function railParts(parts, { x, y, z, len = 2.2 }) {
  parts.add('steel', roundedBox(len, 0.045, 0.08, 0.01), T(x, y, z));
  parts.add('steel', roundedBox(len * 0.5, 0.08, 0.05, 0.01), T(x, y + 0.04, z));
}

/** Bow of a canopy frame: an arch around the X axis at station x, from angle a0 to a1 (radians about +X from +Z). */
export function canopyBow(parts, body, x, a0, a1, lift = 0.012, width = 0.04) {
  const pts = [];
  const n = 18;
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    pts.push(body.at(x, a, lift).p);
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  parts.add('dark', std(new THREE.TubeGeometry(curve, n * 2, width, 6, false)));
}

/** Ejection seat silhouette with a head, headrest and parachute box, origin at the seat base. */
export function seatParts(parts, { x, y, z = 0, scale = 1 }) {
  const s = scale;
  parts.add('trim', roundedBox(0.34 * s, 0.1 * s, 0.38 * s, 0.03), T(x, y, z));
  parts.add('trim', roundedBox(0.1 * s, 0.62 * s, 0.4 * s, 0.04), T(x - 0.2 * s, y + 0.32 * s, z, 0, 0, 0.12));
  parts.add('dark', roundedBox(0.14 * s, 0.14 * s, 0.34 * s, 0.04), T(x - 0.22 * s, y + 0.72 * s, z));
  parts.add('metal', sphereG(0.115 * s, 12, 8), T(x - 0.05 * s, y + 0.62 * s, z)); // helmet
  parts.add('dark', roundedBox(0.12 * s, 0.3 * s, 0.34 * s, 0.04), T(x - 0.02 * s, y + 0.28 * s, z)); // torso
}

/** Instrument coaming and glare-shield blocks seen through the canopy. */
export function coamingParts(parts, { x, y, w = 0.9, d = 0.5 }) {
  parts.add('dark', roundedBox(d, 0.22, w, 0.03), T(x, y, 0));
  parts.add('black', roundedBox(0.12, 0.04, w * 0.96, 0.01), T(x + d * 0.3, y + 0.13, 0));
}

export { HIGH, LOW, MEDIUM, cylX, loftBody, tubeBetween, vec, extrudeShape };
