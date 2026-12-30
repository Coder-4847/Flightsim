import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { applyAtmosphere } from '../scene/atmosphere.js';

// Small low-poly models for road traffic, trains, boats, birds and balloons. Each is one geometry
// with vertex colours; pure white parts take the instance colour, darker parts stay as painted.
// All models face -Z and stand on y = 0.

const col = new THREE.Color();
function paint(g, hex, x = 0, y = 0, z = 0) {
  const q = (g.index ? g.toNonIndexed() : g).translate(x, y, z);
  for (const k of Object.keys(q.attributes)) if (k !== 'position' && k !== 'normal') q.deleteAttribute(k);
  col.set(hex);
  const c = new Float32Array(q.attributes.position.count * 3);
  for (let i = 0; i < c.length; i += 3) { c[i] = col.r; c[i + 1] = col.g; c[i + 2] = col.b; }
  q.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return q;
}
const box = (w, h, d, hex, x = 0, y = 0, z = 0) => paint(new THREE.BoxGeometry(w, h, d), hex, x, y + h / 2, z);
/** A box whose top is smaller than its base (car cabins, hulls). `top`: scale of the top in x and z, `shift`: top offset in z. */
function taper(w, h, d, hex, y, z, tx, tz, shift = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) if (p.getY(i) > 0) { p.setX(i, p.getX(i) * tx); p.setZ(i, p.getZ(i) * tz + shift); }
  const q = g.toNonIndexed(); q.computeVertexNormals();
  return paint(q, hex, 0, y + h / 2, z);
}
/** A pointed hull: deck outline narrows to the bow (-Z), keel narrower than the deck. */
function hull(w, h, len, hex, y0 = -0.6) {
  const deck = [[-0.42, 0.5], [0.42, 0.5], [0.5, 0.1], [0.44, -0.25], [0, -0.5], [-0.44, -0.25], [-0.5, 0.1]];
  const p = [];
  const top = deck.map(([x, z]) => [x * w, y0 + h, z * len]);
  const low = deck.map(([x, z]) => [x * w * 0.78, y0, z * len * 0.9]);
  for (let i = 0; i < deck.length; i++) {
    const j = (i + 1) % deck.length;
    p.push(...top[i], ...top[j], ...low[i], ...top[j], ...low[j], ...low[i]);
    if (i > 0 && i < deck.length - 1) p.push(...top[0], ...top[j], ...top[i]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  // Outward faces whatever the winding of the outline.
  const a = g.attributes.position; const n = new Float32Array(p.length);
  const A = new THREE.Vector3(); const B = new THREE.Vector3(); const C = new THREE.Vector3();
  for (let i = 0; i < a.count; i += 3) {
    A.fromBufferAttribute(a, i); B.fromBufferAttribute(a, i + 1); C.fromBufferAttribute(a, i + 2);
    const mid = A.clone().add(B).add(C).multiplyScalar(1 / 3); mid.y -= y0;
    const nn = B.clone().sub(A).cross(C.clone().sub(A)).normalize();
    if (nn.dot(mid) < 0) { nn.negate(); a.setXYZ(i + 1, C.x, C.y, C.z); a.setXYZ(i + 2, B.x, B.y, B.z); }
    for (let k = 0; k < 3; k++) n.set([nn.x, nn.y, nn.z], (i + k) * 3);
  }
  g.setAttribute('normal', new THREE.BufferAttribute(n, 3));
  return paint(g, hex);
}
const join = (parts) => { const g = mergeGeometries(parts); g.computeBoundingSphere(); return g; };
const wheels = (w, zs, r) => zs.flatMap((z) => [-1, 1].map((s) => paint(new THREE.CylinderGeometry(r, r, 0.24, 8).rotateZ(Math.PI / 2), '#101113', s * w, r, z)));

const GLASS = '#1a242c';
export const MODELS = {
  car: () => join([taper(1.8, 0.62, 4.4, '#ffffff', 0.35, 0, 0.96, 0.98), taper(1.62, 0.56, 2.5, GLASS, 0.97, 0.25, 0.8, 0.62), taper(1.34, 0.05, 1.55, '#ffffff', 1.52, 0.25, 1, 1), ...wheels(0.82, [-1.35, 1.35], 0.34), box(1.3, 0.16, 0.06, '#e9edf0', 0, 0.62, -2.21), box(1.4, 0.14, 0.06, '#8a1512', 0, 0.68, 2.2)]),
  van: () => join([taper(2.0, 1.9, 5.4, '#ffffff', 0.4, 0.15, 0.94, 0.95), taper(1.86, 0.7, 0.9, GLASS, 1.2, -2.35, 0.95, 0.6, 0.12), ...wheels(0.92, [-1.7, 1.7], 0.38), box(1.5, 0.18, 0.06, '#8a1512', 0, 0.9, 2.86)]),
  truck: () => join([box(2.4, 2.5, 2.3, '#ffffff', 0, 0.55, -6.2), box(2.2, 0.85, 0.06, GLASS, 0, 1.75, -7.37), box(2.5, 2.75, 12.2, '#dfe2e4', 0, 1.05, 1.4), box(1.1, 0.4, 13.5, '#24272a', 0, 0.6, 0.6), ...wheels(1.05, [-6.3, -3.6, 4.2, 5.5, 6.8], 0.5), box(2.1, 0.16, 0.06, '#8a1512', 0, 0.8, 7.52)]),
  bus: () => join([box(2.5, 2.7, 11.6, '#ffffff', 0, 0.4), box(2.54, 0.95, 10.6, GLASS, 0, 1.55), ...wheels(1.05, [-3.8, 3.4], 0.48)]),
  coach: () => join([box(2.9, 2.9, 23.4, '#ffffff', 0, 0.95), box(2.94, 0.85, 21.4, GLASS, 0, 2.25), box(2.5, 0.4, 23, '#8d9296', 0, 3.85), box(2.2, 0.8, 19, '#202326', 0, 0.25)]),
  loco: () => join([box(2.9, 2.9, 14.5, '#ffffff', 0, 0.95, 4.4), taper(2.9, 2.9, 9.5, '#ffffff', 0.95, -7, 0.86, 0.45, 2.1), taper(2.3, 0.9, 3.2, GLASS, 2.6, -6.4, 0.85, 0.6, 0.9), box(2.94, 0.8, 11, GLASS, 0, 2.3, 4.4), box(2.2, 0.8, 19, '#202326', 0, 0.25)]),
  cargo: () => {
    const p = [hull(30, 15, 190, '#ffffff', -3), box(27, 1, 176, '#7a4030', 0, 12, 4), box(26, 22, 12, '#eceff0', 0, 12, 70), box(30, 4, 9, '#eceff0', 0, 32, 70), box(27, 1.6, 9.2, GLASS, 0, 33.4, 69.8), box(7, 12, 7, '#c8462e', 0, 24, 82)];
    const hues = ['#b8402f', '#2f6ea8', '#d8d5cc', '#3c8a5a', '#d08a2c', '#6b7680', '#1f4f7a', '#a33a55'];
    for (let r = 0; r < 9; r++) for (let c = 0; c < 9; c++) {
      const h = 1 + ((r * 7 + c * 5 + r * c) % 5);
      for (let k = 0; k < h; k++) p.push(box(2.7, 2.6, 12.4, hues[(r * 3 + c * 5 + k * 7 + r * k) % 8], (c - 4) * 2.9, 13 + k * 2.7, -66 + r * 14));
    }
    return join(p);
  },
  ferry: () => join([hull(22, 8, 110, '#ffffff', -2), box(20.5, 8, 84, '#f2f4f5', 0, 6, 6), box(20.8, 1.4, 80, GLASS, 0, 8, 6), box(20.8, 1.4, 80, GLASS, 0, 11.2, 6), box(17, 3.4, 52, '#f2f4f5', 0, 14, 8), box(17.4, 1.2, 50, GLASS, 0, 15, 8), box(19, 3.2, 9, '#f2f4f5', 0, 14, -28), box(19.2, 1.5, 9.2, GLASS, 0, 15, -28.2), box(6, 8, 8, '#26508a', 0, 17, 26)]),
  yacht: () => join([hull(5.6, 3, 21, '#ffffff', -0.8), taper(4.5, 1.9, 11, '#ffffff', 2.1, 1.5, 0.88, 0.82), taper(4.55, 0.8, 10, GLASS, 2.7, 1.2, 0.95, 0.94), taper(3.5, 1.3, 5.4, '#ffffff', 4, 2, 0.8, 0.75), taper(3.55, 0.55, 5, GLASS, 4.4, 1.8, 0.9, 0.9)]),
  fishing: () => join([hull(5, 3, 15, '#ffffff', -0.8), box(3.2, 2.7, 3.6, '#eef0ec', 0, 1.8, 2.6), box(3.24, 0.8, 3.64, GLASS, 0, 3.2, 2.6), box(0.2, 6.5, 0.2, '#c9c4b4', 0, 2, -1), box(0.16, 0.16, 6.5, '#c9c4b4', 0, 6.5, 1.5)]),
  sail: () => {
    const tri = (pts, hex) => { const g = new THREE.BufferGeometry(); const a = pts.flat(); g.setAttribute('position', new THREE.Float32BufferAttribute([...a, ...pts[0], ...pts[2], ...pts[1]], 3)); g.computeVertexNormals(); return paint(g, hex); };
    return join([hull(3.5, 1.9, 12, '#ffffff', -0.6), box(2, 0.6, 4.2, '#e4ddd0', 0, 1.2, 0.6), box(0.16, 15, 0.16, '#d8dadb', 0, 1, -0.8), tri([[0.1, 2.4, -0.6], [1.7, 2.4, 4.8], [0.1, 15.6, -0.6]], '#fbfbf8'), tri([[0, 1.7, -5.6], [1.1, 2, -0.9], [0, 14, -0.9]], '#f4f2ea')]);
  },
  balloon: () => {
    const pts = []; for (let i = 0; i <= 18; i++) { const t = i / 18; const r = t < 0.3 ? 1.6 + 7.6 * Math.sin((t / 0.3) * 1.2) / Math.sin(1.2) * 0.9 : 8.44 * Math.sqrt(Math.max(0, 1 - ((t - 0.3) / 0.7) ** 2.3)) + 0.02; pts.push(new THREE.Vector2(r, 5 + t * 19)); }
    const env = paint(new THREE.LatheGeometry(pts, 24), '#ffffff');
    const p = env.attributes.position; const c = env.attributes.color;
    for (let i = 0; i < p.count; i += 3) { const x = (p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3; const z = (p.getZ(i) + p.getZ(i + 1) + p.getZ(i + 2)) / 3; if (Math.floor((Math.atan2(z, x) / 6.2832 + 1) * 12 + 1e-4) % 2) for (let k = 0; k < 3; k++) c.setXYZ(i + k, 0.9, 0.87, 0.78); }
    return join([env, box(1.5, 1.2, 1.5, '#7a5532', 0, 0), ...[[-0.7, -0.7], [0.7, -0.7], [0.7, 0.7], [-0.7, 0.7]].map(([x, z]) => box(0.06, 4.2, 0.06, '#3a3a3a', x, 1.1, z))]);
  },
};

const cache = {};
export const lifeModel = (id) => (cache[id] ??= MODELS[id]());

let mat = null;
export function lifeMaterial() {
  if (!mat) {
    mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.15 });
    mat.onBeforeCompile = (s) => {
      // The instance colour only tints white parts.
      s.vertexShader = s.vertexShader.replace('#include <color_vertex>', `
        vColor *= 0.0; vColor += 1.0;
        #ifdef USE_INSTANCING_COLOR
          vColor.rgb = color.g > 0.99 ? instanceColor.rgb : color.rgb;
        #else
          vColor.rgb = color.rgb;
        #endif`);
      applyAtmosphere(s);
    };
  }
  return mat;
}

/** An instanced model refilled every frame: begin(), add(...), end(). */
export class Fleet {
  constructor(id, cap, parent, shadow = true) {
    this.cap = cap;
    this.mesh = new THREE.InstancedMesh(lifeModel(id), lifeMaterial(), cap);
    this.mesh.setColorAt(0, col.set('#fff'));
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = this.mesh.receiveShadow = shadow;
    this.mesh.userData.shadowSet = true;
    this.mesh.count = 0;
    parent.add(this.mesh);
    this.n = 0;
  }

  begin() { this.n = 0; }

  /** yaw: heading of travel (0 = -Z, clockwise), pitch and roll in radians. */
  add(x, y, z, yaw, color, pitch = 0, roll = 0, s = 1) {
    if (this.n >= this.cap) return false;
    M.compose(P.set(x, y, z), Q.setFromEuler(E.set(pitch, -yaw, roll, 'YXZ')), S.set(s, s, s)).toArray(this.mesh.instanceMatrix.array, this.n * 16);
    this.mesh.instanceColor.array.set(color, this.n * 3);
    this.n++;
    return true;
  }

  end() {
    this.mesh.count = this.n;
    this.mesh.visible = this.n > 0;
    if (this.n) { this.mesh.instanceMatrix.needsUpdate = true; this.mesh.instanceColor.needsUpdate = true; }
  }

  dispose() { this.mesh.removeFromParent(); this.mesh.dispose(); }
}
const M = new THREE.Matrix4(); const P = new THREE.Vector3(); const Q = new THREE.Quaternion(); const E = new THREE.Euler(); const S = new THREE.Vector3();

export const palette = (list) => list.map((h) => { const c = new THREE.Color(h); return [c.r, c.g, c.b]; });
