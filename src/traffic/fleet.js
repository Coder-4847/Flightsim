import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { acquireSheet, airframeMaterial, assemble, glassMaterial, glowSprite, loadAirframe } from '../aircraft/airframe.js';
import { getAircraft } from '../aircraft/index.js';

// Shared AI aircraft models. Each type (and livery variant) is built once; instances are clones
// that share geometry and materials, so a crowded apron costs draw calls but not memory.

const VARIANTS = {
  narrowbody: [{}, { stripe: '#d94a2a', stripe2: '#f0b429' }, { stripe: '#14805a', stripe2: '#bfe3d4' }],
  regional: [{}, { stripe: '#2b6fb8', stripe2: '#e8eef5' }, { stripe: '#7a3fa0', stripe2: '#e5d4f0' }],
  widebody: [{}, { stripe: '#1c4d8a', stripe2: '#9cc3e8' }],
  jumbo: [{}, { stripe: '#b3262e', stripe2: '#f4d8a0' }],
  bizjet: [{}, { stripe: '#1d6e6a', stripe2: '#d6b25e' }, { stripe: '#222a35', stripe2: '#c9ccd1' }],
  turboprop72: [{}, { stripe: '#c25b1a', stripe2: '#f6dfa8' }],
  cessna172: [{}, { stripe: '#b02a2a', stripe2: '#e9e9e9' }, { stripe: '#1c7a4f', stripe2: '#e9e9e9' }],
  caravan: [{}, { stripe: '#2b5fa8', stripe2: '#f0f0f0' }],
  kingair: [{}, { stripe: '#7a1f2f', stripe2: '#d9c27a' }],
  citation: [{}, { stripe: '#b8561c', stripe2: '#2b3a4a' }],
};

const cache = new Map(); // key -> { spec, lod (null while loading), waiting: [root] }
const materials = new Set(); let night = 0;

/** Cabin windows of every traffic aircraft glow after dark (0 = day .. 1 = night). */
export function setFleetNight(level) { night = level; for (const m of materials) m.userData.uniforms.uNight.value = 0.95 * level; }

const _axis = new THREE.Vector3();
/** Put the moving parts of one level where they belong on a parked (gear down) or flying (gear up) aircraft. */
function pose(level, gearUp) {
  for (const o of level.nodes.values()) {
    const d = o.userData.def;
    if (d.kind === 'gearCover') o.visible = gearUp;
    if (gearUp && ['gear', 'strut', 'wheel'].includes(d.kind)) o.visible = false;
    if (d.kind === 'ventral' || d.kind === 'booster') o.visible = false;
    if (d.kind === 'gearDoor' && !gearUp && d.data?.stay) o.quaternion.setFromAxisAngle(_axis.set(...d.axis), d.data.open * Math.PI / 180);
  }
}

/** Traffic aircraft never animate, so one level of detail becomes two meshes (skin and glass) plus its lights. */
function flatten(level, head, mats) {
  const lists = { main: [], glass: [] }; const lamps = []; level.group.updateMatrixWorld(true);
  const shown = (o) => { for (let n = o; n; n = n.parent) if (!n.visible) return false; return true; };
  level.group.traverse((o) => {
    if (!o.isMesh || !shown(o)) return; const src = o.geometry; const g = new THREE.BufferGeometry();
    for (const n of ['position', 'normal', 'uv', 'aTint', 'aFin']) g.setAttribute(n, n === 'position' || n === 'normal' ? src.attributes[n].clone() : src.attributes[n]);
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(src.index.array), 1)); g.applyMatrix4(o.matrixWorld); lists[o.material === mats.glass ? 'glass' : 'main'].push(g);
  });
  const out = new THREE.Group();
  for (const [k, list] of Object.entries(lists)) { if (!list.length) continue; const g = mergeGeometries(list); g.computeBoundingSphere(); const mesh = new THREE.Mesh(g, mats[k]); if (k === 'glass') mesh.renderOrder = 2; out.add(mesh); }
  for (const l of head.lights) if (['nav', 'tail'].includes(l.kind)) for (const side of Math.abs(l.pos[2]) < 0.01 ? [1] : [1, -1]) lamps.push([l.pos[0], l.pos[1], l.pos[2] * side, l.kind === 'tail' ? 0xffffff : side > 0 ? 0x30ff66 : 0xff2a2a]);
  if (lamps.length) {
    const c = new THREE.Color(); const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(lamps.flatMap((l) => l.slice(0, 3)), 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(lamps.flatMap((l) => c.set(l[3]).toArray()), 3));
    const pts = new THREE.Points(g, lampMaterial()); pts.frustumCulled = false; out.add(pts);
  }
  return out;
}
let lampMat = null;
function lampMaterial() { lampMat ??= new THREE.PointsMaterial({ size: 1.9, sizeAttenuation: true, vertexColors: true, map: glowSprite(0xffffff, 1).material.map, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }); return lampMat; }

/** Fake registrations so parked aircraft are not all the same airframe. */
function registration(spec, n) {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  return `N${100 + ((n * 37) % 800)}${letters[(n * 7) % letters.length]}${letters[(n * 11 + 3) % letters.length]}`;
}

// Models are prepared one after the other with a pause in between, so a full apron never stops the game.
let queue = Promise.resolve();
const pause = () => new Promise((r) => { setTimeout(r, 12); });
async function prepare(entry, id, gearUp) {
  const { spec } = entry; const heads = await Promise.all([loadAirframe(id, 1), loadAirframe(id, 2)]);
  await pause(); const base = `${id}:${entry.vi}`; let mats = paints.get(base);
  if (!mats) { const sheet = acquireSheet(spec, heads[0], 1024); const main = airframeMaterial(sheet, heads[0].meta.wear ?? 0.1, spec.geometry.length); mats = { main, glass: glassMaterial(heads[0].meta.glass) }; main.userData.uniforms.uNight.value = 0.95 * night; materials.add(main); paints.set(base, mats); await pause(); }
  const L = spec.geometry.length; const lod = new THREE.LOD();
  for (const [k, head] of heads.entries()) { const level = assemble(head, mats); pose(level, gearUp); lod.addLevel(flatten(level, head, mats), k ? L * 11 : 0); await pause(); }
  lod.addLevel(new THREE.Group(), L * 160); // beyond this the aircraft is not drawn at all
  entry.lod = lod; for (const root of entry.waiting.splice(0)) fill(root, lod);
}
const paints = new Map();
function fill(root, lod) { const c = lod.clone(); for (const l of c.levels) l.object.traverse((o) => { if (o.isMesh && o.renderOrder === 0) o.castShadow = true; }); root.add(c); }

/** Resolves when all requested traffic models are ready (or after `limit` ms). */
export const fleetReady = (limit = 5000) => Promise.race([queue, new Promise((r) => { setTimeout(r, limit); })]);

/** A parked/flying model for `id`, variant `n` (wraps). Returns { root, spec }; the model appears in `root` once loaded. */
export function createTrafficModel(id, n = 0, { gearUp = false } = {}) {
  const base = getAircraft(id); const variants = VARIANTS[id] ?? [{}]; const vi = ((n % variants.length) + variants.length) % variants.length; const key = `${id}:${vi}:${gearUp ? 'u' : 'd'}`;
  let entry = cache.get(key);
  if (!entry) {
    entry = { spec: { ...base, registration: registration(base, vi + 1), livery: { ...base.livery, ...variants[vi] } }, vi, lod: null, waiting: [] }; cache.set(key, entry);
    queue = queue.then(() => prepare(entry, id, gearUp)).catch((e) => { console.warn('traffic model', key, e); cache.delete(key); });
  }
  const root = new THREE.Group(); if (entry.lod) fill(root, entry.lod); else entry.waiting.push(root);
  return { root, spec: entry.spec };
}

/** Orient a model so its nose points along `heading` degrees (0 = north). */
export function setHeading(object, headingDeg) {
  object.rotation.set(0, Math.PI / 2 - (headingDeg * Math.PI) / 180, 0, 'YXZ');
}

export const _v = new THREE.Vector3();
