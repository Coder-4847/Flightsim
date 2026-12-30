import * as THREE from 'three';
import { airframeMaterial, acquireSheet, airframeNow, assemble, glassMaterial, glowSprite, loadAirframe, releaseSheet } from './airframe.js';
import { burnerFlame } from './flames.js';
import { CHANNELS } from './mechanisms.js';
import { clamp, DEG, smoothstep } from '../flight/units.js';

// The visible aircraft: up to three levels of detail of a foundry airframe, one painted sheet, and the motion of every
// moving part. The models load in the background: `view.ready` resolves once the aircraft is complete, and until
// then the view is simply empty.

export const HIGH = 2; export const MEDIUM = 1; export const LOW = 0;
const _q = new THREE.Quaternion(); const _q2 = new THREE.Quaternion(); const _v = new THREE.Vector3(); const _one = new THREE.Vector3(1, 1, 1); const Y = new THREE.Vector3(0, 1, 0);

/** How far the wing tips rise in level flight, as a share of the half span. */
const FLEX = { citation: 0.018, bizjet: 0.03, regional: 0.035, narrowbody: 0.04, widebody: 0.065, jumbo: 0.05, turboprop72: 0.02, spirit: 0.02 };

/** Bend the wings (and whatever hangs on them) upwards in the vertex shader: every vertex rises with the square of its distance from the body. */
function flexMaterial(mat, uniforms) {
  const compile = mat.onBeforeCompile; const key = mat.customProgramCacheKey;
  mat.customProgramCacheKey = function flexKey() { return `${key.call(this)}|flex`; };
  mat.onBeforeCompile = function flexCompile(shader, renderer) {
    compile.call(this, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nuniform mat4 uBodyInv; uniform vec3 uBodyUp; uniform vec3 uFlex;')
      .replace('#include <project_vertex>', `if (uFlex.x > 0.0) {
    float fz = (uBodyInv * (modelMatrix * vec4(transformed, 1.0))).z;
    float fk = max(0.0, abs(fz) - uFlex.y) * uFlex.z; fk *= step(fk, 1.2); // pieces that broke off do not bend
    transformed += (uBodyUp * mat3(modelMatrix)) * (uFlex.x * fk * fk);
  }
#include <project_vertex>`);
  };
}

const TEXTURE = { low: 1024, medium: 2048, high: 4096, ultra: 4096 };
let textureLevel = 'high'; let modelLevel = 0;
/** Set by the graphics preset: painted sheet size and the finest level of detail used. */
export function setAircraftQuality(level) { textureLevel = level in TEXTURE ? level : 'high'; modelLevel = level === 'low' ? 1 : 0; }

export class AircraftView {
  /** opts.detail (HIGH, MEDIUM or LOW) loads just that one level instead of all three; opts.sheet overrides the texture size. */
  constructor(spec, opts = {}) {
    this.spec = spec; this.opts = opts; this.root = new THREE.Group(); this.lod = new THREE.LOD(); this.root.add(this.lod); this.levels = []; this.flames = []; this.lights = []; this.tips = [null, null]; this.gone = new Set();
    const length = spec.geometry.length; this.chaseDistance = length * 1.9 + 4; this.spin = 0; this.ch = {}; this.disposed = false; this.loaded = false;
    const all = opts.detail !== undefined ? [[2 - opts.detail, 0]] : [[0, 0], [1, length * 7], [2, length * 26]].slice(modelLevel).map(([l, d], k) => [l, k ? d : 0]);
    const now = all.map(([l]) => airframeNow(spec.id, l)); const build = (heads) => { if (!this.disposed) this.#build(heads, all); };
    if (now.every(Boolean)) { build(now); this.ready = Promise.resolve(this); } else this.ready = Promise.all(all.map(([l]) => loadAirframe(spec.id, l))).then((h) => { build(h); this.onReady?.(this); return this; });
    this.ready.catch(() => {});
  }

  #build(heads, all) {
    const { spec } = this; const head = this.head = heads[0]; this.sheet = acquireSheet(spec, head, this.opts.sheet ?? TEXTURE[textureLevel]);
    const main = airframeMaterial(this.sheet, head.meta.wear ?? 0.1, spec.geometry.length); const glass = glassMaterial(head.meta.glass); this.mats = { main, glass, plain: main }; this.uniforms = main.userData.uniforms;
    const flex = FLEX[spec.id]; if (flex) { const half = spec.wing.span / 2; this.flex = { max: flex * half, x: 0, v: 0, uniforms: { uBodyInv: { value: new THREE.Matrix4() }, uBodyUp: { value: new THREE.Vector3(0, 1, 0) }, uFlex: { value: new THREE.Vector3(0, half * 0.12, 1 / (half * 0.88)) } } }; flexMaterial(main, this.flex.uniforms); }
    heads.forEach((h, k) => {
      const L = assemble(h, this.mats); L.moving = [...L.nodes.values()].filter((o) => !['static', 'zone', 'pod'].includes(o.userData.def.kind)).map((o) => { const d = o.userData.def; return { o, d, kind: d.kind, data: d.data ?? {}, side: d.side || 1, axis: d.axis ? new THREE.Vector3(...d.axis) : null, rest: o.userData.rest }; });
      this.lod.addLevel(L.group, all[k][1]); this.levels.push(L); this.#lamps(L, h);
      for (const m of L.moving) if (m.kind === 'prop') this.#disc(m);
    });
    // Flames sit at the nozzles.
    for (const [name, s] of Object.entries(head.spots)) if (s.flame) for (const side of s.pair ? [1, -1] : [1]) { const f = burnerFlame(s.flame[0], s.flame[1], s.style ?? 'jet'); f.at = new THREE.Vector3(s.at[0] + (s.dir?.[0] ?? -1) * s.len, s.at[1], s.at[2] * side); f.spot = s; f.name = name; f.engine = (s.engine ?? 0) + (side < 0 ? 0 : s.pair ? s.right ?? 1 : 0); f.group.position.copy(f.at); if (s.squash) f.group.scale.set(1, s.squash[0], s.squash[1]); f.group.userData.base = f.group.scale.clone(); this.root.add(f.group); this.flames.push(f); }
    this.loaded = true; if (this.night !== undefined) this.setNight(this.night);
  }

  #disc(m) { // blur disc for a fast propeller
    const r = m.data.r; const g = new THREE.RingGeometry(r * 0.14, r, 48, 1).rotateY(Math.PI / 2); const mat = discMaterial(); const d = new THREE.Mesh(g, mat); d.renderOrder = 3; d.visible = false; d.userData.noShadow = true; m.o.parent.add(d); d.position.copy(m.o.position).add(_v.set(0.02, 0, 0)); m.disc = d; m.blades = m.o;
  }

  #lamps(L, h) {
    const size = this.spec.geometry.length; const k = Math.min(1.6, 0.6 + size / 45); const color = { beacon: 0xff2a2a, strobe: 0xffffff, tail: 0xffffff, landing: 0xfff3d8 };
    for (const l of h.lights) for (const side of l.pair === false || Math.abs(l.pos[2]) < 0.01 ? [1] : [1, -1]) {
      const n = L.nodes.get(`${l.node}.${side > 0 ? 'R' : 'L'}`) ?? L.nodes.get(l.node) ?? L.group; const pv = n.userData.def?.pivot ?? [0, 0, 0]; const s = glowSprite(l.kind === 'nav' ? (side > 0 ? 0x30ff66 : 0xff2a2a) : color[l.kind] ?? 0xffffff, (l.kind === 'landing' ? 2.6 : l.kind === 'strobe' ? 2.4 : 1.1) * k * (l.scale ?? 1)); s.position.set(l.pos[0] - pv[0], l.pos[1] - pv[1], l.pos[2] * side - pv[2]); n.add(s); const e = { kind: l.kind, s, y0: s.position.y, z: Math.abs(l.pos[2]) }; this.lights.push(e); if (l.kind === 'nav' && L === this.levels[0]) this.tips[side > 0 ? 0 : 1] = s;
    }
  }

  /** Cabin windows glow warm after dark (0 = day .. 1 = night). */
  setNight(night) { const level = Math.round(night * 20) / 20; this.night = level; if (this.uniforms) this.uniforms.uNight.value = 0.95 * level; }

  /** Nodes with this name in every level (sides as "wing.R"). */
  parts(name) { return this.levels.map((l) => l.nodes.get(name)).filter(Boolean); }
  /** Break a part off: it disappears here; the caller gets a free copy in world space to throw around. */
  detach(name) {
    if (this.gone.has(name)) return null; const al = this.head?.meta.alias?.[name.split('.')[0]]; if (al) return this.detach(name.replace(/^[^.]+/, al)); const list = this.parts(name); if (!list.length) return null; this.gone.add(name); const src = list[0]; src.updateWorldMatrix(true, true); const copy = src.clone(true); src.matrixWorld.decompose(copy.position, copy.quaternion, copy.scale); copy.traverse((o) => { if (o.isSprite) o.visible = false; }); for (const o of list) o.visible = false; return copy;
  }
  restore() { for (const n of this.gone) for (const o of this.parts(n)) o.visible = true; this.gone.clear(); if (this.uniforms) this.uniforms.uChar.value = 0; }

  update(model, alpha, dt, time) {
    model.samplePose(alpha, this.root.position, this.root.quaternion); if (!this.loaded) return;
    const t = model.telemetry; const surf = model.surfaces; const { spec } = this; const ctl = spec.controls; const sp = model.special; const eng = model.engines; const c = this.ch; const flapMax = Math.max(1, ...spec.flaps.stages.map((s) => s.deg)); const ext = model.gear.extension; const ease = (k, v, r) => (c[k] = c[k] === undefined ? v : c[k] + (v - c[k]) * Math.min(1, dt * r));
    if (this.flex) this.#bendWings(model, t, dt);
    const elev = clamp(surf.elevator, -ctl.elevatorDown * DEG, ctl.elevatorUp * DEG); const ail = surf.aileron; const rud = surf.rudder; const flap = surf.flap; const fk = flap / flapMax; const air = !model.gear.weightOnWheels;
    c.slat = Math.min(1, fk * 2.2); ease('lef', air ? clamp(Math.max(fk * 0.9, (t.alpha - 3) / 16) * smoothstep(0.98, 0.8, t.mach), 0, 1) : fk * 0.7, 4); c.sb = surf.speedbrake; c.ext = ext; c.transit = ext > 0.02 && ext < 0.98 ? Math.min(1, Math.min(ext, 1 - ext) * 6) : 0; c.gearOpen = Math.min(1, ext * 5); c.ab = Math.max(0, ...eng.map((e) => e.afterburner)); c.thr = Math.max(0, ...eng.map((e) => e.spool)); c.mach = t.mach;
    Object.assign(c, sp.pos); c.reverse = sp.pos.reverse ?? 0; ease('noz', c.ab > 0.02 ? 0.3 + 0.7 * c.ab : c.thr < 0.45 ? 0.4 : 0, 3); c.vecp = sp.on.vector ? clamp(-surf.elevator * 2.6, -1, 1) : 0; CHANNELS[spec.id]?.(c, model, dt, ease); const wheels = model.gear.wheels;
    for (const L of this.levels) {
      if (!L.group.visible && this.levels.length > 1) continue;
      for (const m of L.moving) {
        const { o, data, side, axis } = m; let a = null;
        switch (m.kind) {
          case 'flap': a = flap * DEG * (data.k ?? 1) + (data.aileron ? -ail * side * data.aileron : 0); if (data.travel) o.position.set(m.rest.x + data.travel[0] * fk, m.rest.y + data.travel[1] * fk, m.rest.z); break;
          case 'flaperon': a = flap * DEG - ail * side - elev * (data.pitch ?? 0); break;
          case 'aileron': a = -ail * side + flap * DEG * (data.droop ?? 0); break;
          case 'elevator': a = -elev; break;
          case 'stab': a = -elev * (data.k ?? 1) - ail * side * (data.roll ?? 0); break;
          case 'canard': a = elev * (data.k ?? 1); break;
          case 'elevon': a = clamp(-elev * (data.pitch ?? 0.7) - ail * side * (data.roll ?? 0.7) + flap * DEG * (data.flap ?? 0), -0.5, 0.5); break;
          case 'rudder': a = -rud * (data.k ?? 1) * side + (data.brake ? c.sb * data.brake * DEG * side : 0); break;
          case 'slat': case 'lef': { const v = m.kind === 'slat' ? c.slat : c.lef; a = -(data.deg ?? 22) * DEG * v; if (data.travel) o.position.set(m.rest.x + data.travel[0] * v, m.rest.y + data.travel[1] * v, m.rest.z); break; }
          case 'spoiler': a = -(data.deg ?? 50) * DEG * Math.max(data.brake === 0 ? 0 : c.sb, data.roll ? clamp(ail * side * 3 * data.roll, 0, 0.5) : 0, data.yaw ? clamp(rud * side * data.yaw, 0, 1) : 0); break;
          case 'gear': a = (1 - ext) * data.deg * DEG; o.visible = !this.gone.has(o.name) && (ext > 0.01 || !spec.gear.retractable || !!data.always); break;
          case 'gearCover': o.visible = ext <= 0.01 && !this.gone.has(o.name); continue;
          case 'strut': { const w = wheels[side < 0 ? 1 : data.wheel === 0 ? 0 : 2]; o.position.y = m.rest.y + clamp(w.compression, 0, 0.6) * (data.k ?? 1); if (data.steer) o.rotation.y = -model.gear.steerAngle; continue; }
          case 'wheel': o.rotation.z = -wheels[side < 0 ? 1 : data.wheel === 0 ? 0 : 2].spin; continue;
          case 'gearDoor': a = data.open * DEG * (data.stay ? c.gearOpen : c.transit); break;
          case 'door': case 'drive': { let v = c[data.by ?? data.group] ?? 0; if (data.inv) v = 1 - v; if (data.lo !== undefined) v = clamp((v - data.lo) / (data.hi - data.lo), 0, 1); a = (data.open ?? data.deg ?? 0) * DEG * v + (data.by2 ? data.deg2 * DEG * (c[data.by2] ?? 0) : 0); if (data.move) o.position.set(m.rest.x + data.move[0] * v, m.rest.y + data.move[1] * v, m.rest.z + data.move[2] * v * side); break; }
          case 'prop': case 'fan': this.#turn(m, eng[Math.min(eng.length - 1, m.d.side ? (side > 0 ? eng.length - 1 - (data.engine ?? 0) : data.engine ?? 0) : data.engine ?? 0)], dt); continue;
          case 'ventral': o.visible = sp.finOn !== false && !this.gone.has(o.name); continue;
          case 'booster': o.visible = !!sp.boost?.attached; continue;
          case 'liftfan': o.rotation.y += Math.min(1, (c.stovl ?? 0) * 2) * (0.3 + eng[0].spool) * 19 * dt; continue;
          case 'nozzle': { const e = eng[Math.min(eng.length - 1, m.d.side > 0 ? eng.length - 1 - data.engine : data.engine)]; const want = e.afterburner > 0.02 ? 0.35 + 0.65 * e.afterburner : e.spool < 0.45 ? 0.45 : 0.04; m.k = (m.k ?? 0.4) + (want - (m.k ?? 0.4)) * Math.min(1, dt * 3); for (const h of o.userData.morphs ?? []) h.morphTargetInfluences[0] = m.k; if (data.vector) { c.vec = sp.on.vector ? clamp(-surf.elevator * 0.9, -0.35, 0.35) : 0; o.rotation.z = c.vec; } continue; }
          default: continue;
        }
        if (a !== null && axis) { o.quaternion.setFromAxisAngle(axis, a); if (data.twist) o.quaternion.multiply(_q2.setFromAxisAngle(Y, (1 - ext) * data.twist * DEG * side)); }
      }
    }
    this.#burn(model, dt, time); this.#glowLights(model, time);
    // Skin temperature drives the incandescence: the flat skin is cooler than the noses and leading edges.
    const T = sp.airT ?? 250; const wall = Math.max(T, sp.skinT ?? T); this.uniforms.uHeat.value.set(T, wall, Math.max(wall, sp.edgeT ?? wall));
  }

  #turn(m, e, dt) {
    const { o } = m; const spool = e.spool;
    if (m.kind === 'fan') { o.rotation.x -= Math.min(spool * 40, 19) * dt; return; }
    if (m.data.big) { o.rotation.x += Math.min(spool * 26, 17) * dt * m.side; if (m.disc) { m.disc.visible = spool > 0.3; m.disc.material.uniforms.uK.value = smoothstep(0.3, 0.8, spool) * 0.5; } return; }
    const blur = smoothstep(0.18, 0.5, spool); if (e.running || spool > 0.03) o.rotation.x += Math.min(e.running ? 3 + spool * 60 : spool * 60, 21) * dt; o.visible = !this.gone.has(o.name); for (const c of o.children) c.visible = blur < 0.9 || c.userData.keep; if (m.disc) { m.disc.visible = blur > 0.02 && o.visible; m.disc.material.uniforms.uK.value = blur; }
  }

  #burn(model, dt, time) {
    const eng = model.engines; const type = model.spec.engines.spec.type; const sp = model.special; let hot = 0;
    for (const f of this.flames) { const e = eng[Math.min(f.engine, eng.length - 1)]; const ram = type === 'combined' && sp.mode !== 'TURB'; const want = f.spot.when ? f.spot.when === sp.mode : true; const k = !want || model.crashed ? 0 : f.spot.booster ? (sp.boost?.attached && sp.boost.burning ? 1 : 0) : type === 'rocket' || ram ? (e.thrust > 50 && (sp.pos.cowl ?? 1) > 0.5 ? clamp(0.35 + e.spool * 0.65, 0, 1) : 0) : e.afterburner; const b = f.group.userData.base; f.group.visible = k > 0.02; f.group.scale.set((0.3 + k * 0.95) * b.x, b.y, b.z); f.group.rotation.z = f.spot.vector ? this.ch.vec ?? 0 : 0; f.tick(time, k); hot = Math.max(hot, k); }
    for (const e of eng) hot = Math.max(hot, e.running === false ? 0 : e.spool * 0.16); const u = this.uniforms.uBurn; u.value += (hot - u.value) * Math.min(1, dt * 1.5);
  }

  /** Hot exhaust plumes in world space for the heat-haze effect: up to two jets, none for propeller aircraft. */
  exhausts(model) {
    if (!this.loaded || ['piston', 'turboprop'].includes(this.spec.engines.spec.type)) return []; const list = this.exits();
    this.plumes ??= list.slice(0, 2).map(() => ({ pos: new THREE.Vector3(), dir: new THREE.Vector3(), radius: 0, length: 0, strength: 0 }));
    this.plumes.forEach((p, i) => { const e = model.engines[Math.min(i, model.engines.length - 1)]; const jet = this.flames.length > 0; p.pos.copy(list[i]).applyQuaternion(this.root.quaternion).add(this.root.position); p.dir.set(-1, 0, 0).applyQuaternion(this.root.quaternion); p.radius = jet ? 0.5 : 0.8; p.length = (jet ? 9 : 7) * (0.5 + e.spool * 0.7 + (e.afterburner ?? 0)); p.strength = e.running === false ? 0 : Math.min(1, e.spool * (jet ? 0.55 : 0.35) + (e.afterburner ?? 0) * 0.6); });
    return this.plumes;
  }
  /** Where the engines blow out, in body axes: left group first. */
  exits() {
    if (this._exits) return this._exits; const L = this.spec.geometry.length; const spots = Object.values(this.head?.spots ?? {}).filter((s) => s.exhaust || s.flame); if (spots.length) return (this._exits = spots.flatMap((s) => (s.pair ? [-1, 1] : [1]).map((q) => new THREE.Vector3(s.at[0] - (s.len ?? 0), s.at[1], s.at[2] * q))));
    const eng = this.spec.engines.positions; const tail = (s) => { const l = eng.filter((e) => Math.sign(e.z || s) === s); return new THREE.Vector3(l[0].x - Math.min(4, L * 0.1), l.reduce((a, e) => a + e.y, 0) / l.length, l.reduce((a, e) => a + e.z, 0) / l.length); }; return (this._exits = eng.length === 1 ? [new THREE.Vector3(-L * 0.45, eng[0].y, 0)] : [tail(-1), tail(1)]);
  }

  /** The wings carry the aircraft: they bend with the load and swing back like a spring. */
  #bendWings(model, t, dt) {
    const f = this.flex; const u = f.uniforms; const load = model.gear.weightOnWheels ? clamp((t.iasTrue / this.spec.speeds.vr) ** 2 * 0.6, 0, 0.6) : clamp(t.nz, 0, 2.4);
    for (let left = Math.min(dt, 0.1); left > 0; left -= 0.016) { const h = Math.min(left, 0.016); f.v += ((load - f.x) * 90 - f.v * 5) * h; f.x += f.v * h; }
    u.uFlex.value.x = Math.max(0, f.x) * f.max; for (const l of this.lights) if (l.kind === 'nav' || l.kind === 'strobe') { const k = Math.max(0, l.z - u.uFlex.value.y) * u.uFlex.value.z; l.s.position.y = l.y0 + u.uFlex.value.x * k * k; }
    u.uBodyInv.value.compose(this.root.position, this.root.quaternion, _one).invert(); u.uBodyUp.value.set(0, 1, 0).applyQuaternion(this.root.quaternion);
  }

  #glowLights(model, time) {
    const on = model.controls.lights && !model.crashed && model.sys.powered !== false; const t = time % 1.3; const strobe = on && (t < 0.06 || (t > 0.16 && t < 0.22)) ? 1 : 0; const pulse = on ? Math.max(0, Math.sin(time * 5.5)) ** 3 : 0; const land = on && model.gear.extension > 0.5 ? 1 : 0;
    for (const { kind, s } of this.lights) { const v = kind === 'strobe' ? strobe : kind === 'beacon' ? pulse : kind === 'landing' ? land : on ? 1 : 0; s.visible = v > 0.02; if (s.visible) { s.material.opacity = v; s.scale.setScalar(s.userData.size * (0.7 + 0.3 * v)); } }
  }

  dispose() { if (this.disposed) return; this.disposed = true; releaseSheet(this.sheet); this.sheet = null; this.mats?.main.dispose(); this.mats?.glass.dispose(); for (const l of this.lights) l.s.material.dispose(); for (const f of this.flames) f.group.traverse((o) => { o.geometry?.dispose(); o.material?.dispose?.(); }); this.root.removeFromParent(); }
}

let discMat = null;
function discMaterial() {
  discMat ??= new THREE.ShaderMaterial({ uniforms: { uK: { value: 0 } }, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    vertexShader: '#include <common>\n#include <logdepthbuf_pars_vertex>\nvarying vec2 vP; varying vec3 vN; varying vec3 vV; void main(){ vP = position.yz; vec4 m = modelViewMatrix * vec4(position, 1.0); vN = normalMatrix * vec3(1.0, 0.0, 0.0); vV = -m.xyz; gl_Position = projectionMatrix * m;\n#include <logdepthbuf_vertex>\n}',
    fragmentShader: '#include <common>\n#include <logdepthbuf_pars_fragment>\nuniform float uK; varying vec2 vP; varying vec3 vN; varying vec3 vV; void main(){\n#include <logdepthbuf_fragment>\n float r = length(vP); float a = atan(vP.y, vP.x); float face = abs(dot(normalize(vN), normalize(vV))); float s = 0.5 + 0.5 * sin(a * 2.0 + 0.6) * sin(a * 2.0 + 0.6); gl_FragColor = vec4(vec3(0.06), uK * (0.10 + 0.16 * s) * (0.35 + 0.65 * face));\n#include <colorspace_fragment>\n}' });
  const m = discMat.clone(); return m;
}
void _q;
