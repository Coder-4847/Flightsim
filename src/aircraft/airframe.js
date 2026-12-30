import * as THREE from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { applyAtmosphere } from '../scene/atmosphere.js';
import { paintSheet } from './paint/index.js';

// Loads the airframes made by the foundry (foundry/bake.mjs) and turns them into Three.js objects. Each level of
// detail is one file: a JSON header (node tree, painted charts, lights) and compressed meshes. One material draws
// all opaque parts of an aircraft; finish, light occlusion and heating exposure travel in vertex attributes.

const base = `${import.meta.env?.BASE_URL ?? './'}airframes/`;
const files = new Map(); // "id.level" -> { promise, data }

export function loadAirframe(id, level = 0) {
  const key = `${id}.${level}`; let f = files.get(key);
  if (!f) {
    f = { data: null, promise: null }; files.set(key, f);
    f.promise = (async () => {
      await MeshoptDecoder.ready; let res; for (let k = 0; ; k++) { try { res = await fetch(`${base}${key}.bin?v=${__APP_VERSION__.replace(/\W+/g, '').slice(0, 14)}`); if (!res.ok) throw new Error(`${key}: ${res.status}`); break; } catch (e) { if (k > 1) throw e; await new Promise((r) => { setTimeout(r, 400 * (k + 1)); }); } }
      f.data = decode(await res.arrayBuffer()); return f.data;
    })().catch((e) => { files.delete(key); throw e; });
  }
  return f.promise;
}
export const airframeNow = (id, level) => files.get(`${id}.${level}`)?.data ?? null;
export const preload = (ids, levels) => Promise.all(ids.flatMap((id) => levels.map((l) => loadAirframe(id, l))));

function decode(buf) {
  const dv = new DataView(buf); if (dv.getUint32(0, true) !== 0x46495241) throw new Error('not an airframe'); const n = dv.getUint32(4, true); const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, n))); const at = 8 + n; const bytes = (r) => new Uint8Array(buf, at + r[0], r[1]);
  head.geos = head.meshes.map((m) => {
    const raw = new Uint8Array(m.vc * 24); MeshoptDecoder.decodeGltfBuffer(raw, m.vc, 24, bytes(m.v), 'ATTRIBUTES'); const w = m.vc > 65535 ? 4 : 2; const ib = new Uint8Array(m.ic * w); MeshoptDecoder.decodeGltfBuffer(ib, m.ic, w, bytes(m.i), 'TRIANGLES');
    const v = new DataView(raw.buffer); const p = new Float32Array(m.vc * 3); for (let k = 0; k < m.vc; k++) for (let q = 0; q < 3; q++) p[k * 3 + q] = m.lo[q] + (v.getUint16(k * 24 + q * 2, true) / 65535) * m.sc;
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setIndex(new THREE.BufferAttribute(w === 4 ? new Uint32Array(ib.buffer) : new Uint16Array(ib.buffer), 1));
    const pick = (off, size, T, norm) => { const o = new T(m.vc * size); const s = new T(raw.buffer); const st = 24 / T.BYTES_PER_ELEMENT; const of = off / T.BYTES_PER_ELEMENT; for (let k = 0; k < m.vc; k++) for (let q = 0; q < size; q++) o[k * size + q] = s[k * st + of + q]; return new THREE.BufferAttribute(o, size, norm); };
    g.setAttribute('normal', pick(8, 4, Int8Array, true)); g.setAttribute('uv', pick(12, 2, Uint16Array, true)); g.setAttribute('aTint', pick(16, 4, Uint8Array, true)); g.setAttribute('aFin', pick(20, 4, Uint8Array, true));
    if (m.d) { const q = new Uint8Array(m.vc * 8); MeshoptDecoder.decodeGltfBuffer(q, m.vc, 8, bytes(m.d), 'ATTRIBUTES'); const s = new Int16Array(q.buffer); const d = new Float32Array(m.vc * 3); for (let k = 0; k < m.vc; k++) for (let e = 0; e < 3; e++) d[k * 3 + e] = (s[k * 4 + e] / 32767) * m.ds; g.morphAttributes.position = [new THREE.BufferAttribute(d, 3)]; g.morphTargetsRelative = true; }
    g.computeBoundingSphere(); g.userData.shared = true; return g;
  });
  return head;
}

const HEAT = `
vec3 incandescence(float T) { // colour and brightness of hot metal (kelvin): dull red at 800, orange at 1200, yellow-white above 1700
  float k = clamp((T - 780.0) / 1150.0, 0.0, 1.3); vec3 c = mix(vec3(1.0, 0.055, 0.008), vec3(1.0, 0.36, 0.06), smoothstep(0.08, 0.5, k)); c = mix(c, vec3(1.0, 0.78, 0.42), smoothstep(0.45, 1.05, k)); return c * pow(k, 1.9) * 4.2;
}`;

/** The opaque material of one aircraft. uniforms: uNight, uBurn (engine glow), uHeat (air, wall and stagnation temperature, K), uChar (soot 0..1). */
export function airframeMaterial(maps, wear = 0.1, length = 20) {
  const u = { uNight: { value: 0 }, uBurn: { value: 0 }, uHeat: { value: new THREE.Vector3(250, 250, 250) }, uChar: { value: 0 }, uWear: { value: wear }, uLen: { value: length } };
  const mat = new THREE.MeshStandardMaterial({ map: maps.color, roughnessMap: maps.finish, metalnessMap: maps.finish, bumpMap: maps.finish, bumpScale: 1.1, roughness: 1, metalness: 1 }); mat.userData.uniforms = u;
  mat.customProgramCacheKey = () => 'airframe';
  mat.onBeforeCompile = (shader, renderer) => {
    Object.assign(shader.uniforms, u);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aTint; attribute vec4 aFin; varying vec4 vTint; varying vec4 vFin; varying vec3 vBodyP;').replace('#include <begin_vertex>', '#include <begin_vertex>\n vTint = aTint; vFin = aFin; vBodyP = position;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec4 vTint; varying vec4 vFin; varying vec3 vBodyP; uniform float uNight; uniform float uBurn; uniform vec3 uHeat; uniform float uChar; uniform float uWear; uniform float uLen; ${HEAT}
float h31(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float n31(vec3 p) { vec3 i = floor(p); vec3 f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(mix(h31(i), h31(i + vec3(1,0,0)), f.x), mix(h31(i + vec3(0,1,0)), h31(i + vec3(1,1,0)), f.x), f.y), mix(mix(h31(i + vec3(0,0,1)), h31(i + vec3(1,0,1)), f.x), mix(h31(i + vec3(0,1,1)), h31(i + vec3(1,1,1)), f.x), f.y), f.z); }`)
      .replace('#include <map_fragment>', '#include <map_fragment>\n diffuseColor.rgb *= vTint.rgb * vTint.rgb; float tone = n31(vBodyP * vec3(0.55, 1.1, 0.9)) * 0.5 + n31(vBodyP * vec3(2.3, 4.0, 3.1)) * 0.32 + n31(vBodyP * vec3(9.0, 17.0, 13.0)) * 0.18 - 0.5; diffuseColor.rgb *= 1.0 + tone * uWear * 2.0; float soot = 0.0; if (uChar > 0.0) { soot = smoothstep(1.0 - uChar * 1.15, 1.25 - uChar, n31(vBodyP * 1.7) * 0.65 + n31(vBodyP * 7.0) * 0.35); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.012, 0.011, 0.010), soot * 0.96); }')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = clamp(roughnessFactor * vFin.x * (1.0 + tone * uWear * 1.6) + soot * 0.5, 0.04, 1.0);').replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n metalnessFactor *= vFin.y * (1.0 - soot);')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
 float lamp = vFin.z > 0.502 ? (vFin.z - 0.5) * 2.0 : 0.0; float glow = vFin.z > 0.502 ? 0.0 : vFin.z * 2.0;
 totalEmissiveRadiance += lamp * uNight * vec3(1.0, 0.82, 0.55) * (dot(vTint.rgb, vec3(0.6)) + 0.35) + glow * uBurn * vec3(1.6, 0.42, 0.09) * (0.35 + 0.65 * vTint.a);
 if (uHeat.z > 780.0) { float fore = smoothstep(-0.1, 0.5, vBodyP.x / uLen); float lines = n31(vec3(vBodyP.x * 0.35, vBodyP.y * 5.0, vBodyP.z * 5.0)); float wall = mix(uHeat.y * (0.80 + 0.13 * fore + 0.07 * lines), uHeat.z * (0.93 + 0.07 * fore), pow(vFin.w, 1.25)); totalEmissiveRadiance += incandescence(wall) * (0.55 + 0.45 * vTint.a); }`)
      .replace('#include <aomap_fragment>', ` float ao = vTint.a; reflectedLight.indirectDiffuse *= ao; reflectedLight.directDiffuse *= mix(1.0, ao, 0.45); reflectedLight.directSpecular *= mix(1.0, ao, 0.7);
 #if defined( USE_ENVMAP ) && defined( STANDARD )
 float nv = saturate(dot(geometryNormal, geometryViewDir)); reflectedLight.indirectSpecular *= saturate(pow(nv + ao, exp2(-16.0 * material.roughness - 1.0)) - 1.0 + ao);
 #endif`);
    applyAtmosphere(shader, renderer);
  };
  return mat;
}

export function glassMaterial(o = {}) {
  const m = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.03, metalness: 0, transparent: true, opacity: o.opacity ?? 0.2, depthWrite: false, side: THREE.DoubleSide, envMapIntensity: 1.3, clearcoat: 1, clearcoatRoughness: 0.02, specularIntensity: 1 });
  m.customProgramCacheKey = () => 'airglass';
  m.onBeforeCompile = (shader, renderer) => { // edge-on glass is denser and mirrors more
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aTint; varying vec4 vTint;').replace('#include <begin_vertex>', '#include <begin_vertex>\n vTint = aTint;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec4 vTint;').replace('#include <map_fragment>', '#include <map_fragment>\n diffuseColor.rgb *= vTint.rgb * vTint.rgb * 0.35;')
      .replace('#include <opaque_fragment>', ' float fr = pow(1.0 - abs(dot(normal, normalize(vViewPosition))), 3.0); diffuseColor.a = clamp(diffuseColor.a + (1.0 - vTint.r) * 0.45 + fr * 0.55 + dot(reflectedLight.directSpecular + reflectedLight.indirectSpecular, vec3(0.5)), 0.0, 0.96);\n#include <opaque_fragment>');
    applyAtmosphere(shader, renderer);
  };
  return m;
}

const sheets = new Map(); // painted sheets are shared between views of the same aircraft in the same colours
/** Painted textures for an aircraft (size in pixels). Reference counted. */
export function acquireSheet(spec, head, size) {
  const key = `${spec.id}|${spec.liveryId ?? ''}|${spec.registration}|${JSON.stringify(spec.livery)}|${size}`; let s = sheets.get(key);
  if (!s) { s = { key, refs: 0, ...paintSheet(spec, head, size) }; sheets.set(key, s); }
  s.refs++; return s;
}
export function releaseSheet(s) { if (s && --s.refs <= 0) { s.color.dispose(); s.finish.dispose(); sheets.delete(s.key); } }

/** Build the node tree of one level. Returns { group, nodes: Map(name -> Object3D with userData.def), head }. */
export function assemble(head, mats) {
  const group = new THREE.Group(); const nodes = new Map();
  for (const d of head.nodes) { const o = new THREE.Group(); o.name = d.name; o.userData.def = d; nodes.set(d.name, o); }
  for (const d of head.nodes) { const o = nodes.get(d.name); const p = d.parent ? nodes.get(d.parent) : null; const pv = p ? p.userData.def.pivot : [0, 0, 0]; o.position.set(d.pivot[0] - pv[0], d.pivot[1] - pv[1], d.pivot[2] - pv[2]); o.userData.rest = o.position.clone(); (p ?? group).add(o); }
  head.meshes.forEach((m, k) => { const mesh = new THREE.Mesh(head.geos[k], m.cls === 'glass' ? mats.glass : mats.main); mesh.userData.sharedGeometry = true; if (m.cls === 'glass') { mesh.renderOrder = 2; mesh.castShadow = false; } nodes.get(m.node).add(mesh); if (m.cls === 'morph') { mesh.userData.morph = true; mesh.updateMorphTargets(); nodes.get(m.node).userData.morphs = [...(nodes.get(m.node).userData.morphs ?? []), mesh]; } });
  return { group, nodes, head };
}

// ---- lights and flames ---------------------------------------------------------------------------------------------------
let glowTex = null;
function glow() { if (glowTex) return glowTex; const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d'); const r = g.createRadialGradient(64, 64, 0, 64, 64, 64); r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.08, 'rgba(255,255,255,0.85)'); r.addColorStop(0.25, 'rgba(255,255,255,0.22)'); r.addColorStop(0.6, 'rgba(255,255,255,0.04)'); r.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = r; g.fillRect(0, 0, 128, 128); glowTex = new THREE.CanvasTexture(c); glowTex.userData.shared = true; return glowTex; }
export function glowSprite(color, size) { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow(), color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })); s.scale.setScalar(size); s.userData.size = size; s.visible = false; return s; }
