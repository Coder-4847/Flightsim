import * as THREE from 'three';
import { applyAtmosphere, atmosphere } from '../scene/atmosphere.js';
import { SPECIES, leafAtlas, treeModel } from './treeModels.js';
import { TREE_STRIDE } from './vegetation.js';

// Draws the packed tree lists. Close to the camera every tree is its full model (one instanced mesh
// per species, refilled as the camera moves); beyond that each is a single quad showing a picture of
// the same model, photographed at start-up from four heights together with its surface normals, so it
// is lit like the model. With distance the trees thin out while the remaining ones grow a little,
// which keeps woods closed at a constant cost.

const CELL = 256;
const FRAMES = 4; // seen from 0, 30, 60 and 90 degrees above
const NEAR_CAP = 1600; // models per species
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

const TINT = /* glsl */ `vec3 treeTint(float t) { return vec3(0.82 + 0.38 * t, 0.85 + 0.3 * fract(t * 5.7), 0.8 + 0.25 * fract(t * 2.3)); }`;

const shared = {
  uTreeA: { value: null }, uTreeN: { value: null },
  uTreeBox: { value: SPECIES.map(() => new THREE.Vector2(1, 1)) },
  uTreeEye: { value: new THREE.Vector3() },
  uNearCam: { value: new THREE.Vector4(0, 0, 0, 0) }, // where the models were last placed, and their range
  uTreeRange: { value: new THREE.Vector2(900, 6000) }, // full density within x, gone at y
  uTreeTime: { value: 0 }, uTreeWind: { value: 0.2 }, uTreeSnow: { value: 0 },
};

let baked = null;
/** Photograph every species into the impostor atlases (once per renderer). */
function bake(renderer) {
  if (baked) return;
  const w = CELL * SPECIES.length; const h = CELL * FRAMES;
  const opt = { minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true, depthBuffer: true, anisotropy: 2 };
  const A = new THREE.WebGLRenderTarget(w, h, opt);
  const N = new THREE.WebGLRenderTarget(w, h, opt);
  const mat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide, uniforms: { map: { value: leafAtlas() }, uMode: { value: 0 } }, vertexColors: true, blending: THREE.NoBlending,
    vertexShader: 'varying vec2 vU; varying vec3 vN; varying vec3 vC; void main(){ vU = uv; vN = normal; vC = color; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    // Colours are stored as square roots, which spends the 8 bits where the eye needs them.
    fragmentShader: 'uniform sampler2D map; uniform int uMode; varying vec2 vU; varying vec3 vN; varying vec3 vC; void main(){ vec4 t = texture2D(map, vU); if (t.a < 0.4) discard; gl_FragColor = uMode == 0 ? vec4(sqrt(vC * t.rgb * t.rgb), 1.0) : vec4(normalize(vN) * 0.5 + 0.5, 1.0); }',
  });
  const scene = new THREE.Scene();
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat);
  mesh.frustumCulled = false;
  scene.add(mesh);
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 200);
  const prev = { rt: renderer.getRenderTarget(), alpha: renderer.getClearAlpha(), color: renderer.getClearColor(new THREE.Color()), auto: renderer.autoClear, tm: renderer.toneMapping, sh: renderer.shadowMap.autoUpdate };
  renderer.shadowMap.autoUpdate = false;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.setClearColor(0x000000, 0);
  for (const [i, rt] of [A, N].entries()) {
    mat.uniforms.uMode.value = i;
    rt.scissorTest = false;
    rt.viewport.set(0, 0, w, h);
    renderer.setRenderTarget(rt);
    renderer.clear();
    renderer.autoClear = false;
    SPECIES.forEach((kind, k) => {
      const g = treeModel(kind);
      const [r, cy] = g.userData.box;
      shared.uTreeBox.value[k].set(r, cy);
      mesh.geometry = g;
      cam.left = cam.bottom = -r; cam.right = cam.top = r; cam.updateProjectionMatrix();
      for (let f = 0; f < FRAMES; f++) {
        const e = (f / (FRAMES - 1)) * Math.PI / 2;
        cam.up.set(0, Math.cos(e), -Math.sin(e));
        cam.position.set(0, cy + Math.sin(e) * 60, Math.cos(e) * 60);
        cam.lookAt(0, cy, 0);
        rt.viewport.set(k * CELL, f * CELL, CELL, CELL);
        renderer.setRenderTarget(rt);
        renderer.render(scene, cam);
      }
    });
    renderer.autoClear = true;
    rt.viewport.set(0, 0, w, h);
  }
  renderer.setRenderTarget(prev.rt);
  renderer.setClearColor(prev.color, prev.alpha);
  renderer.autoClear = prev.auto;
  renderer.toneMapping = prev.tm;
  renderer.shadowMap.autoUpdate = prev.sh;
  mat.dispose();
  baked = { A, N };
  shared.uTreeA.value = A.texture;
  shared.uTreeN.value = N.texture;
}

const VERT_HEAD = /* glsl */ `
attribute vec4 iA; attribute vec4 iB;
uniform vec2 uTreeBox[${SPECIES.length}];
uniform vec3 uTreeEye; uniform vec4 uNearCam; uniform vec2 uTreeRange; uniform vec3 uAtmoSunDirV;
varying vec2 vTUv; varying vec2 vTYaw; varying float vTTint;`;

// Computes the tile-local position of a quad corner.
const vertBody = (shadow) => /* glsl */ `
vec3 tBase = iA.xyz + modelMatrix[3].xyz;
int tk = int(iB.z + 0.5);
float tB = uTreeBox[tk].x; float tC = uTreeBox[tk].y;
float tD = distance(tBase, uTreeEye);
float tKeep = min(1.0, pow(uTreeRange.x / tD, 1.45));
float tSc = iA.w * pow(tKeep, -0.4) * (1.0 - smoothstep(0.8, 1.0, tD / uTreeRange.y));
if (iB.w > tKeep || distance(tBase, uNearCam.xyz) < uNearCam.w) tSc = 0.0;
vec3 tMid = tBase + vec3(0.0, tC * tSc, 0.0);
vec3 tV = ${shadow ? 'normalize(uAtmoSunDirV)' : 'normalize(uTreeEye - tMid)'};
vec3 tR = normalize(vec3(tV.z, 0.0, -tV.x) + vec3(1e-5, 0.0, 0.0));
vec3 tU = cross(tV, tR);
float tEl = asin(clamp(tV.y, 0.0, 1.0)) / 1.5707963 * ${(FRAMES - 1).toFixed(1)};
float tF = min(floor(tEl + fract(iB.y * 7.31)), ${(FRAMES - 1).toFixed(1)});
float tMir = fract(iB.x * 3.7) < 0.5 ? -1.0 : 1.0;
vTUv = vec2((iB.z + 0.5 + 0.496 * position.x * tMir) / ${SPECIES.length.toFixed(1)}, (tF + 0.5 + 0.496 * position.y) / ${FRAMES.toFixed(1)});
vec2 tH = normalize(tV.xz + vec2(1e-5));
vTYaw = tH; vTTint = iB.y * tMir;
vec3 transformed = tMid + (tR * position.x + tU * position.y) * tB * tSc - modelMatrix[3].xyz;`;

const ALPHA = /* glsl */ `
vec4 tA = texture2D(uTreeA, vTUv);
vec2 tSz = vec2(${CELL * SPECIES.length}.0, ${CELL * FRAMES}.0);
vec2 tDx = dFdx(vTUv) * tSz; vec2 tDy = dFdy(vTUv) * tSz;
float tLod = max(0.0, 0.5 * log2(max(dot(tDx, tDx), dot(tDy, tDy))));
if (tA.a * (1.0 + 0.22 * tLod) < 0.42) discard;`;

let billboardMat = null;
let depthMat = null;
function billboardMaterials() {
  if (billboardMat) return;
  billboardMat = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0 });
  billboardMat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared, { uAtmoSunDirV: atmosphere.uniforms.uAtmoSunDir });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERT_HEAD}`)
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0.0, 1.0, 0.0);')
      .replace('#include <begin_vertex>', vertBody(false));
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform sampler2D uTreeA; uniform sampler2D uTreeN; uniform float uTreeSnow; varying vec2 vTUv; varying vec2 vTYaw; varying float vTTint;\nvec3 tNorm;\n${TINT}`)
      .replace('#include <map_fragment>', `${ALPHA}
        vec3 tc = tA.rgb / tA.a; tc *= tc;
        vec3 tn = texture2D(uTreeN, vTUv).rgb / tA.a * 2.0 - 1.0;
        tn.x *= sign(vTTint);
        tNorm = normalize(vec3(tn.x * vTYaw.y + tn.z * vTYaw.x, tn.y, -tn.x * vTYaw.x + tn.z * vTYaw.y));
        diffuseColor.rgb = tc * treeTint(abs(vTTint)) * 1.25;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.9, 0.96), uTreeSnow * smoothstep(0.15, 0.75, tNorm.y));`)
      .replace('#include <normal_fragment_maps>', 'normal = normalize((viewMatrix * vec4(tNorm, 0.0)).xyz);');
    applyAtmosphere(shader);
  };
  depthMat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  depthMat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared, { uAtmoSunDirV: atmosphere.uniforms.uAtmoSunDir });
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>\n${VERT_HEAD}`).replace('#include <begin_vertex>', vertBody(true));
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D uTreeA; varying vec2 vTUv;').replace('#include <map_fragment>', ALPHA);
  };
}

let modelMat = null;
let modelDepth = null;
function modelMaterials() {
  if (modelMat) return;
  const sway = `#include <begin_vertex>
    {
      vec3 tw = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
      float sw = uTreeWind * transformed.y * transformed.y * 0.0016;
      transformed.x += sw * (sin(uTreeTime * 1.7 + tw.x * 0.05 + tw.z * 0.03) + 0.4);
      transformed.z += sw * cos(uTreeTime * 1.3 + tw.z * 0.06);
    }`;
  const tex = leafAtlas();
  modelMat = new THREE.MeshStandardMaterial({ map: tex, vertexColors: true, roughness: 0.9, metalness: 0, side: THREE.DoubleSide, alphaTest: 0.4 });
  modelMat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTreeTime; uniform float uTreeWind; varying vec3 vTN;')
      .replace('#include <begin_vertex>', `${sway}\nvTN = normalize(mat3(instanceMatrix) * normal);`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uTreeSnow; varying vec3 vTN;')
      .replace('#include <map_fragment>', 'vec4 tl = texture2D(map, vMapUv); diffuseColor *= vec4(tl.rgb * tl.rgb * 1.25, tl.a);')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.9, 0.96), uTreeSnow * smoothstep(0.15, 0.75, vTN.y));')
      .replace('#include <normal_fragment_maps>', 'normal = normalize(vNormal);'); // leaves are lit alike from both sides
    applyAtmosphere(shader);
  };
  modelDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: tex, alphaTest: 0.4, side: THREE.DoubleSide });
  modelDepth.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTreeTime; uniform float uTreeWind;').replace('#include <begin_vertex>', sway);
  };
}

const quad = { position: new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3), index: new THREE.Uint16BufferAttribute([0, 1, 2, 0, 2, 3], 1) };

export class Forest {
  /** opts: `near` (range of full models), `full` (range of full density), `far` (last trees), all metres. */
  constructor(renderer, group, opts) {
    bake(renderer);
    billboardMaterials();
    modelMaterials();
    this.near = SPECIES.map((kind) => {
      const m = new THREE.InstancedMesh(treeModel(kind), modelMat, NEAR_CAP);
      m.setColorAt(0, new THREE.Color(1, 1, 1));
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.instanceColor.setUsage(THREE.DynamicDrawUsage);
      m.count = 0;
      m.frustumCulled = false;
      m.castShadow = m.receiveShadow = true;
      m.customDepthMaterial = modelDepth;
      m.userData.shadowSet = true;
      group.add(m);
      return m;
    });
    this.setRange(opts);
    this.last = new THREE.Vector3(1e9, 0, 0);
    this.dirty = true;
  }

  setRange({ near = 260, full = 900, far = 6000 }) {
    this.range = near;
    this.far = far;
    this.full = full;
    shared.uTreeRange.value.set(full, far);
    this.dirty = true;
  }

  /** Billboard mesh for a packed tree list. */
  mesh(data, tile) {
    const n = data.length / TREE_STRIDE;
    const buf = new THREE.InstancedInterleavedBuffer(data, TREE_STRIDE);
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', quad.position);
    g.setIndex(quad.index);
    g.setAttribute('iA', new THREE.InterleavedBufferAttribute(buf, 4, 0));
    g.setAttribute('iB', new THREE.InterleavedBufferAttribute(buf, 4, 4));
    g.instanceCount = n;
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, (tile.minY + tile.maxY) / 2, 0), Math.hypot(tile.size * 0.71, (tile.maxY - tile.minY) / 2 + 40));
    const m = new THREE.Mesh(g, billboardMat);
    m.position.set(tile.cx, 0, tile.cz);
    m.matrixAutoUpdate = false;
    m.updateMatrix();
    m.castShadow = m.receiveShadow = true;
    m.customDepthMaterial = depthMat;
    m.userData.shadowSet = true;
    m.userData.kind = 'trees';
    m.userData.n = n;
    m.userData.maxRank = data[(n - 1) * TREE_STRIDE + 7] || 1;
    m.userData.data = data;
    return m;
  }

  /** Limit what a tile draws to the trees that can survive thinning at distance `d`. */
  gate(mesh, d) {
    mesh.visible = d < this.far;
    if (!mesh.visible) return;
    const keep = Math.min(1, (this.full / Math.max(1, d)) ** 1.45);
    mesh.geometry.instanceCount = Math.max(1, Math.min(mesh.userData.n, Math.ceil((mesh.userData.n * keep) / mesh.userData.maxRank)));
  }

  /** Per frame. `tiles`: visible terrain tiles with decoration. */
  update(dt, cam, wind, tiles) {
    shared.uTreeTime.value += dt;
    shared.uTreeWind.value += (Math.min(1.6, 0.25 + wind / 12) - shared.uTreeWind.value) * Math.min(1, dt);
    shared.uTreeEye.value.copy(cam);
    if (!this.dirty && this.last.distanceToSquared(cam) < 24 * 24) return;
    this.dirty = false;
    this.last.copy(cam);
    this.#place(cam, tiles);
  }

  #place(cam, tiles) {
    const R = this.range;
    const counts = new Array(SPECIES.length).fill(0);
    for (const tile of tiles) {
      const mesh = tile.trees;
      if (!mesh || tile.level !== 0 || R <= 0) continue;
      if (Math.abs(cam.x - tile.cx) > tile.size / 2 + R || Math.abs(cam.z - tile.cz) > tile.size / 2 + R || cam.y - tile.maxY > R + 30) continue;
      const d = mesh.userData.data;
      const cx = cam.x - tile.cx; const cz = cam.z - tile.cz;
      for (let i = 0; i < d.length; i += TREE_STRIDE) {
        const dx = d[i] - cx; if (dx > R || dx < -R) continue;
        const dz = d[i + 2] - cz; if (dz > R || dz < -R) continue;
        const dy = d[i + 1] - cam.y;
        if (dx * dx + dy * dy + dz * dz >= R * R) continue;
        const k = d[i + 6];
        if (counts[k] >= NEAR_CAP) continue;
        const inst = this.near[k];
        const s = d[i + 3];
        _m.compose(_p.set(d[i] + tile.cx, d[i + 1], d[i + 2] + tile.cz), _q.setFromAxisAngle(UP, d[i + 4]), _s.set(s, s, s)).toArray(inst.instanceMatrix.array, counts[k] * 16);
        const t = d[i + 5];
        const c = inst.instanceColor.array; const o = counts[k] * 3;
        c[o] = 0.82 + 0.38 * t; c[o + 1] = 0.85 + 0.3 * ((t * 5.7) % 1); c[o + 2] = 0.8 + 0.25 * ((t * 2.3) % 1);
        counts[k]++;
      }
    }
    this.near.forEach((m, k) => { m.count = counts[k]; m.visible = counts[k] > 0; m.instanceMatrix.needsUpdate = true; m.instanceColor.needsUpdate = true; });
    shared.uNearCam.value.set(cam.x, cam.y, cam.z, R);
  }

  setSnow(v) { shared.uTreeSnow.value = v; }

  dispose() { this.near.forEach((m) => { m.removeFromParent(); m.dispose(); }); }
}
