import * as THREE from 'three';
import { applyAtmosphere } from '../scene/atmosphere.js';
import { rnd2 } from './fields.js';
import { lifeMaterial, lifeModel } from './lifeModels.js';

// The built edge of the sea map: a container port with cranes and moored ships, marinas full of
// boats, long resort piers and lighthouses with a turning beam at night.

const M = new THREE.Matrix4(); const Q = new THREE.Quaternion(); const P = new THREE.Vector3(); const S = new THREE.Vector3(); const C = new THREE.Color();
const UP = new THREE.Vector3(0, 1, 0);

/** Boxes and cylinders of many colours collected into two instanced meshes. */
class Kit {
  constructor() { this.items = { box: [], cyl: [] }; }
  /** A local frame: x to the right along the shore, z out to sea. */
  frame(o) { this.o = o; this.yaw = Math.atan2(o.nx, o.nz); return this; }
  at(x, z) { const { x: ox, z: oz, nx, nz } = this.o; return { x: ox + nz * x + nx * z, z: oz - nx * x + nz * z }; }
  put(type, x, y, z, w, h, d, color, yaw = 0, tilt = 0) { this.items[type].push({ ...this.at(x, z), y, w, h, d, color, yaw: this.yaw + yaw, tilt }); return this; }
  box(...a) { return this.put('box', ...a); }
  cyl(...a) { return this.put('cyl', ...a); }

  build(group) {
    const geo = { box: new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 14).translate(0, 0.5, 0) };
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.75, metalness: 0.05 });
    mat.onBeforeCompile = applyAtmosphere;
    for (const [type, list] of Object.entries(this.items)) {
      if (!list.length) continue;
      const m = new THREE.InstancedMesh(geo[type], mat, list.length);
      const e = new THREE.Euler();
      list.forEach((b, i) => { m.setMatrixAt(i, M.compose(P.set(b.x, b.y, b.z), Q.setFromEuler(e.set(b.tilt, b.yaw, 0, 'YXZ')), S.set(b.w, b.h, b.d))); m.setColorAt(i, C.set(b.color)); });
      m.computeBoundingSphere();
      m.castShadow = m.receiveShadow = true; m.userData.shadowSet = true;
      group.add(m);
    }
  }
}

const BOXES = ['#b8402f', '#2f6ea8', '#c9c6bd', '#3c8a5a', '#d08a2c', '#6b7680', '#1f4f7a', '#a33a55'];
const HULL = ['#ffffff', '#ffffff', '#f3efe4', '#20344e', '#ffffff', '#7a2a26'];

function cargoPort(k, moored) {
  // Quay from 260 m inland to 190 m out, 760 m long.
  k.box(0, -14, 20, 760, 18.2, 420, '#8d8e8a');
  k.box(0, 4.2, 20, 756, 0.12, 414, '#6f7274');
  for (let i = -3; i <= 3; i++) {
    for (let r = 0; r < 8; r++) for (let c = 0; c < 6; c++) {
      const h = 1 + Math.floor(rnd2(i * 7 + c, r * 3, 55) * 4.6);
      for (let y = 0; y < h; y++) k.box(i * 104 - 32 + c * 13, 4.3 + y * 2.65, -130 + r * 36 + (y % 2) * 0.1, 12.2, 2.6, 2.5 * 4, BOXES[Math.floor(rnd2(i * 13 + c * 5 + y, r * 11 + y, 56) * 8)]);
    }
  }
  // Ship-to-shore cranes along the edge.
  for (const cx of [-250, -130, 40, 160, 285]) {
    const col = cx % 20 ? '#2c6fb3' : '#c9402c';
    for (const sx of [-9, 9]) for (const z of [192, 222]) k.box(cx + sx, 4, z, 1.6, 44, 1.6, col);
    for (const z of [192, 222]) k.box(cx, 14, z, 18, 1.8, 1.8, col);
    for (const sx of [-9, 9]) { k.box(cx + sx, 46, 207, 1.6, 1.8, 32, col); k.box(cx + sx * 0.35, 50, 232, 1.3, 2.4, 128, col); }
    k.box(cx, 48, 180, 8, 6, 14, '#e2e4e5'); k.box(cx, 47, 246, 5, 3, 4, '#e2e4e5');
    k.box(cx, 50, 205, 1.6, 24, 1.6, col); k.box(cx, 61, 238, 0.7, 0.7, 70, col, 0, 0.32);
  }
  for (const x of [-300, -180]) k.box(x, 4.2, -168, 90, 13, 38, '#a9b1b5').box(x, 17.2, -168, 92, 0.8, 40, '#5d6b75');
  k.box(250, 4.2, -168, 46, 22, 24, '#c7c2b6');
  for (let i = 0; i < 5; i++) k.cyl(60 + i * 26, 4.2, -170, 21, 15, 21, '#e3e4e1');
  for (let x = -340; x <= 340; x += 85) k.box(x, 4.2, 60, 0.5, 26, 0.5, '#9a9fa3');
  moored.push({ kind: 'cargo', ...k.at(-110, 249), yaw: k.yaw + Math.PI / 2, color: '#1d3550' }, { kind: 'cargo', ...k.at(190, 249), yaw: k.yaw - Math.PI / 2, color: '#7a2a24' });
}

function marina(k, moored, seed) {
  // Breakwater arms, a promenade and pontoons with berths.
  k.box(0, -8, -14, 330, 10.4, 34, '#b9b2a4');
  for (let i = 0; i < 26; i++) { const a = -1.35 + (i / 25) * 2.05; k.box(Math.sin(a) * 215 , -9, 20 + Math.cos(a) * 215, 19, 11.8 + 1.4 * rnd2(i, seed, 60), 13, i % 3 ? '#8b8780' : '#9c978e', a + 0.2 * rnd2(i, seed, 61)); }
  k.box(-120, 2.4, -20, 60, 6, 14, '#efe9dc').box(-120, 8.4, -20, 62, 0.7, 16, '#a9553b');
  k.box(40, 2.4, -20, 90, 4.2, 12, '#e6dfd0').box(40, 6.6, -20, 92, 0.6, 14, '#6d7a80');
  for (let p = -2; p <= 2; p++) {
    const x = p * 56;
    k.box(x, 0.25, 72, 3, 0.55, 140, '#a08a68');
    for (let b = 0; b < 9; b++) for (const s of [-1, 1]) {
      const z = 16 + b * 14.5;
      k.box(x + s * 8, 0.25, z - 5, 13, 0.4, 0.9, '#a08a68');
      const r = rnd2(p * 41 + b * 3 + s, seed, 62);
      if (r > 0.86) continue;
      moored.push({ kind: r < 0.52 ? 'sail' : 'yacht', ...k.at(x + s * 11.5, z), yaw: k.yaw + (s > 0 ? Math.PI / 2 : -Math.PI / 2), color: HULL[Math.floor(r * 97) % HULL.length], s: 0.72 });
    }
  }
}

function pier(k) {
  const len = 330;
  k.box(0, 4.2, len / 2 - 30, 11, 0.7, len + 60, '#a58c69');
  for (const s of [-1, 1]) k.box(s * 5.3, 5.7, len / 2 - 30, 0.16, 0.16, len + 60, '#e9e6de');
  for (let z = -20; z < len; z += 14) for (const s of [-1, 1]) { k.cyl(s * 4.3, -14, z, 0.8, 18.3, 0.8, '#6d5c47'); k.box(s * 5.3, 4.9, z, 0.18, 0.95, 0.18, '#e9e6de'); if (z % 28 === 8) k.box(s * 5, 4.9, z, 0.16, 4.6, 0.16, '#3f4a4d'); }
  k.box(0, 4.1, len, 46, 0.9, 46, '#a58c69');
  for (const x of [-18, 0, 18]) for (const z of [-18, 0, 18]) k.cyl(x, -16, len + z, 1.1, 20.2, 1.1, '#6d5c47');
  k.cyl(0, 5, len, 24, 6, 24, '#f2eee4').cyl(0, 11, len, 27, 0.8, 27, '#2f7f8c').cyl(0, 11.8, len, 15, 3.4, 15, '#f2eee4').cyl(0, 15.2, len, 17, 0.8, 17, '#2f7f8c').cyl(0, 16, len, 0.5, 7, 0.5, '#e9e6de');
  for (const x of [-15, 15]) k.box(x, 5, len - 150, 8, 3.4, 12, '#f2eee4').box(x, 8.4, len - 150, 9, 0.5, 13, '#c9573f').box(x * 0.5, 4.2, len - 150, 16, 0.7, 14, '#a58c69');
  // Umbrellas on the beach either side.
  for (let i = 0; i < 54; i++) { const s = i % 2 ? 1 : -1; const x = s * (16 + Math.floor(i / 6) * 12); const z = -14 - (i % 6) * 4.6; k.umbrellas.push({ ...k.at(x, z), c: ['#d8453a', '#f1ede2', '#2d7fb8', '#e9b23a'][i % 4] }); }
}

const BEAM_VERT = 'varying float vY; varying vec3 vN; varying vec3 vV;\n#include <common>\n#include <logdepthbuf_pars_vertex>\nvoid main(){ vY = uv.y; vec4 w = modelMatrix * vec4(position, 1.0); vN = normalize(mat3(modelMatrix) * normal); vV = normalize(cameraPosition - w.xyz); gl_Position = projectionMatrix * viewMatrix * w;\n#include <logdepthbuf_vertex>\n}';
const BEAM_FRAG = 'uniform float uK; varying float vY; varying vec3 vN; varying vec3 vV;\n#include <common>\n#include <logdepthbuf_pars_fragment>\nvoid main(){\n#include <logdepthbuf_fragment>\nfloat e = pow(abs(dot(normalize(vN), normalize(vV))), 2.0); gl_FragColor = vec4(vec3(1.0, 0.95, 0.8) * uK * e * vY * vY * 0.22, 1.0); }';

export function buildSeaside(map) {
  const group = new THREE.Group();
  if (!map.hf.shore) return null;
  const kit = new Kit();
  kit.umbrellas = [];
  const moored = [];
  map.infra.ports.forEach((p, i) => { kit.frame(p); if (p.kind === 'cargo') cargoPort(kit, moored); else if (p.kind === 'marina') marina(kit, moored, i + 3); else pier(kit); });
  const beams = [];
  const beamMat = new THREE.ShaderMaterial({ uniforms: { uK: { value: 0 } }, vertexShader: BEAM_VERT, fragmentShader: BEAM_FRAG, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, side: THREE.DoubleSide });
  const beamGeo = new THREE.ConeGeometry(26, 520, 20, 1, true).translate(0, -260, 0).rotateX(-Math.PI / 2);
  for (const l of map.infra.lighthouses) {
    kit.frame({ x: l.x, z: l.z, nx: 0, nz: 1 });
    const y = map.hf.height(l.x, l.z);
    for (let i = 0; i < 6; i++) { const w = 9 - i * 0.75; kit.cyl(0, y - 1 + i * 5, 0, w, 5.05, w, i % 2 ? '#c8342b' : '#f4f3ee'); }
    kit.cyl(0, y + 29, 0, 7.4, 0.6, 7.4, '#2c3236').cyl(0, y + 29.6, 0, 3.6, 3.6, 3.6, '#fff3c4').cyl(0, y + 33.2, 0, 4.6, 1.3, 4.6, '#8f2a22');
    kit.box(13, y - 1, 5, 11, 5.2, 8, '#f1ece0').box(13, y + 4.2, 5, 12, 0.7, 9, '#a9553b');
    const b = new THREE.Group();
    b.position.set(l.x, y + 31.4, l.z);
    for (const r of [0, Math.PI]) { const m = new THREE.Mesh(beamGeo, beamMat); m.rotation.y = r; m.userData.noShadow = true; b.add(m); }
    group.add(b); beams.push(b);
  }
  kit.build(group);
  if (kit.umbrellas.length) {
    const g = new THREE.ConeGeometry(1.5, 0.6, 8).translate(0, 2.3, 0);
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.8, side: THREE.DoubleSide });
    mat.onBeforeCompile = applyAtmosphere;
    const m = new THREE.InstancedMesh(g, mat, kit.umbrellas.length);
    kit.umbrellas.forEach((u, i) => { m.setMatrixAt(i, M.makeTranslation(u.x, Math.max(0.3, map.hf.height(u.x, u.z)), u.z)); m.setColorAt(i, C.set(u.c)); });
    m.computeBoundingSphere(); m.castShadow = true; m.userData.shadowSet = true;
    group.add(m);
  }
  // Boats at their berths.
  for (const kind of ['cargo', 'yacht', 'sail']) {
    const list = moored.filter((b) => b.kind === kind);
    if (!list.length) continue;
    const m = new THREE.InstancedMesh(lifeModel(kind), lifeMaterial(), list.length);
    list.forEach((b, i) => { const s = b.s ?? 1; m.setMatrixAt(i, M.compose(P.set(b.x, map.cfg.sea, b.z), Q.setFromAxisAngle(UP, -b.yaw), S.set(s, s, s))); m.setColorAt(i, C.set(b.color)); });
    m.computeBoundingSphere(); m.castShadow = m.receiveShadow = true; m.userData.shadowSet = true;
    group.add(m);
  }
  return {
    group,
    update(t, night) { beamMat.uniforms.uK.value = night; for (const [i, b] of beams.entries()) { b.visible = night > 0.03; b.rotation.y = -t * 0.75 + i; } },
  };
}
