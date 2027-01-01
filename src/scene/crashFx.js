import * as THREE from 'three';
import { Fire } from './fire.js';

// Everything that happens to an aircraft that is breaking: sparks and dust while it scrapes along, parts that come off,
// fire, and the end itself. The end depends on how it came: a break-up in the air (the parts fall burning for as
// long as it takes), a burn-up at extreme speed (the same, white hot), an impact, or a splash.

const G = 9.81; const clamp = (x, a, b) => Math.min(b, Math.max(a, x)); const rnd = (k = 1) => (Math.random() - 0.5) * 2 * k;
const _p = new THREE.Vector3(); const _v = new THREE.Vector3(); const _d = new THREE.Vector3(); const _q = new THREE.Quaternion(); const _q2 = new THREE.Quaternion(); const _box = new THREE.Box3(); const _m = new THREE.Matrix4(); const UP = new THREE.Vector3(0, 1, 0);
const ZONES = ['nose', 'tail', 'eng.L', 'eng.R', 'enga.L', 'enga.R', 'engb.L', 'engb.R', 'wing.L', 'wing.R', 'core'];

export class CrashFx {
  constructor(scene, { ground, water, quality = 'high' }) {
    this.scene = scene; this.ground = ground; this.water = water; this.root = new THREE.Group(); this.root.userData.shadowScan = true; scene.add(this.root); this.fire = new Fire(quality); this.fire.ground = ground; this.root.add(this.fire.mesh);
    this.pieces = []; this.active = false; this.time = 0; this.focus = new THREE.Vector3(); this.focusVel = new THREE.Vector3(); this.size = 20; this.mode = ''; this.landed = false; this.burn = 0; this.panelMat = new THREE.MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.5, metalness: 0.6, side: THREE.DoubleSide }); this.panelGeo = new THREE.BoxGeometry(1, 0.03, 0.7);
  }

  // ---- parts that come off -------------------------------------------------------------------------------------------
  /** Take a part off the aircraft and let it fly. `o`: v (extra velocity), spin, burn (seconds it keeps burning), hot */
  #free(view, name, vel, o = {}) {
    const mesh = view.detach(name); if (!mesh) return null; mesh.updateMatrixWorld(true); _box.makeEmpty(); const inv = _m.copy(mesh.matrixWorld).invert().clone(); const b = new THREE.Box3();
    mesh.traverse((c) => { if (!c.isMesh || !visible(c, mesh)) return; c.geometry.boundingBox ?? c.geometry.computeBoundingBox(); b.copy(c.geometry.boundingBox).applyMatrix4(_m.multiplyMatrices(inv, c.matrixWorld)); _box.union(b); c.castShadow = c.renderOrder === 0; });
    if (_box.isEmpty()) return null; const c = _box.getCenter(new THREE.Vector3()); const e = _box.getSize(new THREE.Vector3()).multiplyScalar(0.5); const g = new THREE.Group(); g.position.copy(c).applyMatrix4(mesh.matrixWorld); g.quaternion.copy(mesh.quaternion); mesh.position.copy(c).negate(); mesh.quaternion.identity(); g.add(mesh); this.root.add(g);
    const r = e.length(); const p = { g, e, r, name, v: vel.clone().add(o.v ?? _d.set(0, 0, 0)), w: o.spin ?? new THREE.Vector3(rnd(1.5), rnd(1), rnd(2)), burn: o.burn ?? 0, hot: o.hot ?? 0, vt: o.vt ?? 75, rest: false, hits: 0, emit: 0, t: 0 }; this.pieces.push(p); return p;
  }

  /** A 'damage' event from the damage model. */
  damage(e, view, model) {
    if (this.active || !view.loaded) return; this.view = view; const vel = model.vel; const root = view.root;
    if (e.shed || e.part === 'gear') { for (let i = 0; i < 7; i++) { const g = new THREE.Mesh(this.panelGeo, this.panelMat); g.scale.setScalar(0.4 + Math.random() * 0.9); g.position.set(rnd(this.spec(view) * 0.3), -0.4, rnd(2.5)).applyQuaternion(root.quaternion).add(root.position); this.root.add(g); this.pieces.push({ g, e: new THREE.Vector3(0.5, 0.1, 0.4), r: 0.6, name: 'panel', v: vel.clone().multiplyScalar(0.9).add(new THREE.Vector3(rnd(6), rnd(6), rnd(6))), w: new THREE.Vector3(rnd(12), rnd(12), rnd(12)), burn: 0, hot: 0, vt: 22, rest: false, hits: 0, emit: 0, t: 0 }); } return; }
    if (e.part?.startsWith('tyre')) { this.#at(view, model.gear.wheels[Number(e.part[4])].pos); for (let i = 0; i < 8; i++) this.fire.add(_p, _v.set(vel.x * 0.5 + rnd(5), 1 + Math.random() * 3, vel.z * 0.5 + rnd(5)), { life: 1.6, s0: 0.6, s1: 4, dark: 0.7, alpha: 0.7 }); return; }
    if (!/^(gear|eng|enga|engb|wing|flap|tail|nose)\./.test(`${e.part}.`) || /^engine/.test(e.part)) return;
    const p = this.#free(view, e.part, vel, { v: _d.set(rnd(3), 2 + Math.random() * 4, rnd(5)).clone(), burn: /^(wing|eng)/.test(e.part) && model.airframe.burning ? 12 : 0, vt: /flap/.test(e.part) ? 28 : 70 }); if (!p) return;
    p.v.multiplyScalar(0.92); for (let i = 0; i < 10 * this.fire.k; i++) this.fire.add(p.g.position, _v.set(vel.x * 0.5 + rnd(7), 1 + Math.random() * 5, vel.z * 0.5 + rnd(7)), { life: 1.4 + Math.random(), s0: 1, s1: 5, dark: 0.45, alpha: 0.6 });
  }
  spec(view) { return view.spec.geometry.length; }
  #at(view, local) { return _p.copy(local).applyQuaternion(view.root.quaternion).add(view.root.position); }

  /** While the aircraft is still one aircraft: scraping, burning. */
  live(dt, view, model) {
    const a = model.airframe; const V = model.vel.length(); const vel = model.vel; const wet = this.water(model.pos.x, model.pos.z);
    const scrape = (pos, k) => {
      this.#at(view, pos); const n = Math.min(6, dt * V * 1.6 * k * this.fire.k + Math.random()) | 0; _p.y = Math.max(_p.y, this.ground(_p.x, _p.z) + 0.05);
      for (let i = 0; i < n && !wet; i++) { const s = 0.55 + Math.random() * 0.4; this.fire.add(_p, _v.set(vel.x * s + rnd(4), 1 + Math.random() * 6, vel.z * s + rnd(4)), { life: 0.35 + Math.random() * 0.6, s0: 0.34, s1: 0.12, heat: 1.6, burn: 0.99, drag: 0, rise: -G, alpha: 1 }); }
      if (Math.random() < dt * V * 1.1 * this.fire.k) this.fire.add(_p, _v.set(vel.x * 0.25 + rnd(2), wet ? 5 : 1.5, vel.z * 0.25 + rnd(2)), { life: 2.6, s0: 0.8, s1: 4 + V * 0.05, dark: wet ? 0 : 0.35, alpha: 0.32, rise: 0.4 });
    };
    if (V > 4 && !model.crashed) { for (const s of model.gear.strikes) if (s.load > 0) scrape(s.pos, 1); for (const w of model.gear.wheels) if (w.burst && !w.gone && w.onGround) scrape(w.pos, 0.35); }
    if (V > 3 && model.crashed?.water) { // ploughing through the sea: sheets of spray off the nose and both wings
      this.spray = (this.spray ?? 0) + dt * V * 1.5 * this.fire.k; const n = Math.min(16, this.spray | 0); this.spray -= n; const L = view.spec.geometry.length; const half = view.spec.wing.span / 2; const B = clamp(L / 18, 0.5, 2.4);
      for (let i = 0; i < n; i++) { const side = Math.random() < 0.5 ? 1 : -1; this.#at(view, _d.set(L * (0.3 - Math.random() * 0.45), 0, side * Math.random() * half * 0.35)); _p.y = this.ground(_p.x, _p.z) + 0.2; const out = _v.set(0, 0, side).applyQuaternion(view.root.quaternion).multiplyScalar(V * (0.1 + Math.random() * 0.16)); out.y = 2 + V * (0.05 + Math.random() * 0.1); out.x += vel.x * 0.45; out.z += vel.z * 0.45; this.fire.add(_p, out, { life: 1.4 + Math.random() * 1.2, s0: 0.7 * B, s1: 3.2 * B, dark: 0, alpha: 0.5, rise: -7, drag: 0.5 }); }
    }
    // Glowing air streams back from the nose and the leading edges of a hypersonic aircraft.
    const T = model.special.edgeT ?? 0; const plasma = model.crashed || model.telemetry.mach < 3 ? 0 : clamp((T - 1000) / 900, 0, 1) * clamp(model.pos.y > 78000 ? 0 : 1, 0, 1);
    if (plasma > 0.02) {
      this.sheath = (this.sheath ?? 0) + dt * (90 + 200 * plasma) * this.fire.k; const n = Math.min(24, this.sheath | 0); this.sheath -= n; const L = view.spec.geometry.length; const half = view.spec.wing.span / 2;
      for (let i = 0; i < n; i++) { const u = Math.random(); const side = Math.random() < 0.5 ? 1 : -1; const front = Math.random() < 0.35; const age = Math.random() * dt; this.#at(view, front ? _d.set(L * 0.44 - u * L * 0.06, -0.15, 0) : _d.set(L * 0.36 - u * L * 0.72, -0.3, side * (0.4 + u * (half - 0.4)))); _p.addScaledVector(vel, -age); _v.set(-1, 0, 0).applyQuaternion(view.root.quaternion).multiplyScalar(60 + Math.random() * 70).add(vel); this.fire.add(_p, _v, { life: 0.35 + Math.random() * 0.3, s0: 1.1 + plasma, s1: 3.5 + 3 * plasma, heat: 0.6 + 0.5 * plasma, burn: 0.99, dark: 0.1, drag: 0.02, alpha: 0.05 + 0.13 * plasma, age }); }
      if (plasma > 0.6 && Math.random() < dt * 14 * plasma) { this.#at(view, _d.set(rnd(L * 0.4), 0, rnd(half * 0.6))); this.#ember(_p.clone(), vel, 8); }
    }
    if (a.burning) {
      this.emit = (this.emit ?? 0) + dt * (14 + 26 * a.fire) * this.fire.k; const L = view.spec.geometry.length; const exits = view.exits(); const n = Math.min(12, this.emit | 0); this.emit -= n;
      for (let i = 0; i < n; i++) { const x = exits[i % exits.length]; this.#at(view, _d.set(V > 30 ? x.x * 0.8 : -L * 0.05 + rnd(L * 0.13), x.y * 0.4 + 0.4, x.z + rnd(1))); const back = Math.random() * dt; _p.addScaledVector(vel, -back); const big = 1.6 + a.fire * 3; this.fire.add(_p, _v.copy(vel).multiplyScalar(0.55).add(_d.set(rnd(1.5), 1, rnd(1.5))), { life: 2.6 + Math.random() * 2.4, s0: big, s1: big * 4.5, heat: 0.95, burn: 0.3, dark: 0.95, rise: 5, alpha: 0.9, drag: V > 30 ? 2.4 : 1 }); }
    }
  }

  // ---- the end -------------------------------------------------------------------------------------------------------
  /** Break the aircraft up. Returns the point the camera should watch. */
  start(view, model) {
    this.view = view; this.active = true; this.time = 0; this.landed = false; this.uniforms = view.uniforms; const root = view.root; root.updateMatrixWorld(true); const c = model.crashed; const ground = this.ground(root.position.x, root.position.z); const agl = root.position.y - ground; const L = this.size = Math.max(view.spec.geometry.length, view.spec.wing.span); this.focus.copy(root.position); this.focusVel.copy(model.vel);
    const air = agl > 25 + L * 0.3; const wet = !air && this.water(root.position.x, root.position.z); const sp = model.special; const hot = Math.max(sp.edgeT ?? 0, sp.skinT ?? 0) > 1050 || (model.telemetry.mach > 4.5); this.mode = air ? (hot ? 'burnup' : 'air') : wet ? 'water' : 'ground'; this.big = clamp(L / 18, 0.55, 3); this.fuelled = model.fuel > 1 || air;
    if (view.flex) view.flex.uniforms.uFlex.value.x = 0; if (!view.loaded) { root.visible = false; return this.focus; }
    if (hot) this.uniforms.uHeat.value.set(1500, 1750, 2150);
    const vel = model.vel; const V = vel.length(); const along = air ? 1 : wet ? 0.35 : 0.55; const base = _v.copy(vel).multiplyScalar(along).clone(); if (!air) base.y = Math.max(0, -vel.y * 0.08); const kick = air ? clamp(V * 0.05, 5, 26) : clamp(4 + V * 0.09, 5, 20);
    for (const z of ZONES) {
      const local = z === 'nose' ? [1, 0.2, 0] : z === 'tail' ? [-0.7, 0.7, 0] : z === 'core' ? [0, 0.15, 0] : [rnd(0.4), 0.5, z.endsWith('R') ? 1 : -1]; const o = new THREE.Vector3(...local).applyQuaternion(root.quaternion); if (!air) o.y = Math.abs(o.y) * 0.8 + 0.15; const core = z === 'core'; const k = kick * (core ? 0.3 : 0.6 + Math.random() * 0.7); const spin = (core ? 0.5 : 1.6) * (air ? 1.5 : 1) * clamp(18 / L, 0.4, 1.4);
      const p = this.#free(view, z, base, { v: o.multiplyScalar(k), spin: new THREE.Vector3(rnd(spin), rnd(spin * 0.7), rnd(spin * 1.4)), burn: wet ? 0 : this.fuelled ? (core ? 60 : 14 + Math.random() * 30) : 0, hot: hot ? 1 : 0, vt: core ? 105 : /wing/.test(z) ? 55 : 80 }); if (core && p) this.core = p;
    }
    root.visible = false; this.core ??= this.pieces.at(-1); const f = this.fire; const B = this.big;
    if (wet) this.#splash(this.focus, B * clamp(V / 45, 0.6, 1.8)); else if (air) { this.#blast(this.focus, B * (hot ? 0.75 : 0.6), vel, hot); this.uniforms.uChar.value = 0.35; } else { const g = _p.set(root.position.x, ground + 1, root.position.z).clone(); this.#impact(g, B, vel, V); }
    if (hot) for (let i = 0; i < 40 * f.k; i++) this.#ember(this.focus, vel, 40);
    return this.focus;
  }

  #ember(p, vel, k) { this.fire.add(p, _v.copy(vel).multiplyScalar(vel.length() > 700 ? 0.96 : 0.8).add(_d.set(rnd(k), rnd(k) + k * 0.3, rnd(k))), { life: 1.5 + Math.random() * 2.5, s0: 0.4 + Math.random() * 0.5, s1: 0.15, heat: 1.6, burn: 0.98, drag: 0, rise: -G }); }
  /** A rolling ball of burning fuel. */
  #blast(at, B, vel, hot = false) {
    const f = this.fire; f.add(at, _v.copy(vel).multiplyScalar(0.9), { life: 0.35, s0: 34 * B, s1: 60 * B, heat: 1.2, burn: 0.99, dark: 0.2, alpha: 0.9 });
    const n = 90 * f.k * clamp(B, 0.7, 1.5); for (let i = 0; i < n; i++) { const a = Math.random() * 6.283; const u = Math.random(); const s = (6 + Math.random() * 20) * B; _p.copy(at).add(_d.set(Math.cos(a) * u * 3 * B, Math.random() * 2 * B, Math.sin(a) * u * 3 * B)); this.fire.add(_p, _v.copy(vel).multiplyScalar(0.55 + Math.random() * 0.4).add(_d.set(Math.cos(a) * s, (0.1 + Math.random()) * s * 0.9, Math.sin(a) * s)), { life: 3 + Math.random() * 5, s0: (2 + Math.random() * 3) * B, s1: (11 + Math.random() * 12) * B, heat: 0.95 + Math.random() * 0.2, burn: (hot ? 0.45 : 0.28) + Math.random() * 0.14, dark: 0.9, drag: 1.7, rise: 3 + Math.random() * 4 }); }
    for (let i = 0; i < 36 * f.k; i++) this.#ember(at, vel, 22 * B);
  }
  #impact(at, B, vel, V) {
    const f = this.fire; this.landed = true; this.burn = 1; if (this.fuelled) this.#blast(at, B, _v.copy(vel).multiplyScalar(0.35).setY(0).clone());
    const n = 34 * f.k; for (let i = 0; i < n; i++) { const a = (i / n) * 6.283 + rnd(0.1); const s = (14 + Math.random() * 16) * B * clamp(V / 70, 0.5, 1.4); f.add(_p.set(at.x + Math.cos(a) * 3 * B, at.y, at.z + Math.sin(a) * 3 * B), _v.set(Math.cos(a) * s + vel.x * 0.25, 1.5 + Math.random() * 3, Math.sin(a) * s + vel.z * 0.25), { life: 4 + Math.random() * 3, s0: 3 * B, s1: 14 * B, dark: 0.3, alpha: 0.55, drag: 1.9, rise: 0.5 }); }
    if (this.uniforms) this.uniforms.uChar.value = Math.max(this.uniforms.uChar.value, 0.45); this.#scorch(at, B);
  }
  #splash(at, B) {
    const f = this.fire; const y = this.ground(at.x, at.z); this.landed = true; for (let i = 0; i < 90 * f.k; i++) { const a = Math.random() * 6.283; const col = Math.random() < 0.45; const s = col ? 3 + Math.random() * 6 : 9 + Math.random() * 14; f.add(_p.set(at.x + Math.cos(a) * Math.random() * 6 * B, y + 0.5, at.z + Math.sin(a) * Math.random() * 6 * B), _v.set(Math.cos(a) * s * B + this.focusVel.x * 0.3, (col ? 20 + Math.random() * 16 : 7 + Math.random() * 9) * Math.sqrt(B), Math.sin(a) * s * B + this.focusVel.z * 0.3), { life: 2.2 + Math.random() * 2, s0: 1.5 * B, s1: (6 + Math.random() * 6) * B, dark: 0, alpha: 0.75, drag: 0.5, rise: -11 }); }
  }
  /** Burnt ground that follows the terrain. */
  #scorch(at, B) {
    this.mark?.removeFromParent(); this.mark?.geometry.dispose(); const R = 15 * B; const g = new THREE.PlaneGeometry(R * 2, R * 2, 14, 14).rotateX(-Math.PI / 2); const P = g.attributes.position; for (let i = 0; i < P.count; i++) P.setY(i, this.ground(at.x + P.getX(i), at.z + P.getZ(i)) - at.y + 0.14); this.markMat ??= new THREE.MeshBasicMaterial({ map: scorchTexture(), transparent: true, depthWrite: false, color: 0x0a0908, opacity: 0.88, blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor }); this.mark = new THREE.Mesh(g, this.markMat); this.mark.position.copy(at); this.mark.userData.noShadow = true; this.root.add(this.mark);
  }

  update(dt, env, wind) {
    dt = Math.min(dt, 0.1); const f = this.fire; f.step(dt, env, wind); for (let left = dt; left > 0.0001; left -= 0.02) this.#move(Math.min(left, 0.02));
    if (this.active) {
      this.time += dt; const u = this.uniforms; if (u) { if (this.landed && this.mode !== 'water') u.uChar.value = Math.min(0.95, u.uChar.value + dt * 0.12); const h = u.uHeat.value; const cool = Math.exp(-dt * (this.landed ? 0.12 : 0.03)); if (h.z > 300) h.set(250 + (h.x - 250) * cool, 250 + (h.y - 250) * cool, 250 + (h.z - 250) * cool); }
      const c = this.core; if (c) { this.focus.copy(c.g.position); this.focusVel.copy(c.v); }
      if (this.landed && this.mode !== 'water' && this.fuelled) { // the wreck burns: a tall flame and a leaning column of smoke
        this.emit = (this.emit ?? 0) + dt * 34 * f.k * clamp(1.4 - this.time / 90, 0.35, 1); const n = Math.min(10, this.emit | 0); this.emit -= n; const B = this.big;
        for (let i = 0; i < n; i++) { const src = this.pieces[(Math.random() ** 2 * this.pieces.length) | 0]; const p = Math.random() < 0.6 || !src ? this.focus : src.g.position; const q = 2.2 * B; _p.set(p.x + rnd(q), p.y - 0.2, p.z + rnd(q)); f.add(_p, _v.set(rnd(1), 3 + Math.random() * 3, rnd(1)), { life: 6 + Math.random() * 6, s0: (1.8 + Math.random() * 2) * Math.sqrt(B), s1: (9 + Math.random() * 9) * Math.sqrt(B), heat: 1, burn: 0.1 + Math.random() * 0.12, dark: 0.97, drag: 0.8, rise: 6.5 + Math.random() * 2, alpha: 0.95 }); }
        if (Math.random() < dt * 5) this.#ember(this.focus, _d.set(0, 10, 0).clone(), 5);
      }
    }
  }

  #move(dt) {
    for (let i = this.pieces.length - 1; i >= 0; i--) {
      const p = this.pieces[i]; p.t += dt; const { g, v, w } = p;
      if (p.rest) { if (!this.active && p.t > 90) { g.removeFromParent(); this.pieces.splice(i, 1); } continue; }
      if (!this.active && p.t > 60) { g.removeFromParent(); this.pieces.splice(i, 1); continue; }
      const sig = Math.exp(-Math.max(0, g.position.y) / 8400); const s = v.length(); v.y -= G * dt; v.multiplyScalar(1 / (1 + (G / (p.vt * p.vt)) * sig * s * dt)); g.position.addScaledVector(v, dt); const spin = w.length(); if (spin > 1e-3) g.quaternion.premultiply(_q.setFromAxisAngle(_d.copy(w).divideScalar(spin), spin * dt));
      const gy = this.ground(g.position.x, g.position.z); if (g.position.y - p.r > gy) { this.#trail(p, dt, s); continue; }
      _m.makeRotationFromQuaternion(g.quaternion); const E = _m.elements; const h = Math.abs(E[1]) * p.e.x + Math.abs(E[5]) * p.e.y + Math.abs(E[9]) * p.e.z; const low = g.position.y - h;
      if (this.mode === 'water' || this.water(g.position.x, g.position.z)) { if (g.position.y < gy + h * 0.4) { v.multiplyScalar(Math.exp(-dt * 2.6)); v.y += (G - 1.1) * dt; w.multiplyScalar(Math.exp(-dt * 1.5)); if (p.hits === 0 && s > 18 && p.t > 0.3) this.#splash(g.position, clamp(p.r / 9, 0.3, 1.4)); p.hits = 1; p.burn = 0; if (g.position.y < gy - p.r - 12) p.rest = true; } continue; }
      if (low < gy) {
        g.position.y = gy + h; const fall = -v.y; if (fall > 0) v.y = fall > 4 ? fall * 0.18 : 0;
        if (fall > 14 && p.t > 0.4) { if (p === this.core && !this.landed) this.#impact(_p.set(g.position.x, gy + 1, g.position.z).clone(), this.big * 1.05, v, s); else for (let k = 0; k < 9 * this.fire.k; k++) this.fire.add(g.position, _v.set(rnd(9), 2 + Math.random() * 6, rnd(9)), { life: 2.5, s0: 1.5, s1: 4 + p.r * 0.7, dark: 0.4, alpha: 0.7, heat: p.burn > 0 ? 0.8 : 0, burn: 0.2 }); }
        const hs = Math.hypot(v.x, v.z); const drop = Math.min(hs, 0.62 * G * dt + Math.max(0, fall) * 0.25); if (hs > 0.01) { v.x -= (v.x / hs) * drop; v.z -= (v.z / hs) * drop; } // friction, and a turn towards rolling along
        const roll = Math.exp(-dt * 3.2); w.multiplyScalar(roll); if (hs > 3 && !p.flat) w.addScaledVector(_d.set(v.z, 0, -v.x), dt * 0.5 / Math.max(1, p.r));
        // Lie down on the flattest side.
        const e = p.e; const ax = e.x < e.y && e.x < e.z ? 0 : e.y <= e.z ? 4 : 8; _d.set(E[ax], E[ax + 1], E[ax + 2]); if (_d.y < 0) _d.negate(); _q2.setFromUnitVectors(_d, UP); _q.identity().slerp(_q2, Math.min(1, dt * 2.2)); g.quaternion.premultiply(_q);
        if (hs > 5 && Math.random() < dt * 22 * this.fire.k) this.fire.add(_p.set(g.position.x, gy + 0.3, g.position.z), _v.set(v.x * 0.3 + rnd(2), 1.5, v.z * 0.3 + rnd(2)), { life: 2.4, s0: 1, s1: 3 + p.r * 0.5, dark: 0.35, alpha: 0.5 });
        if (hs < 0.4 && Math.abs(v.y) < 0.6 && w.length() < 0.05 && _d.y > 0.995) p.rest = true;
      }
      this.#trail(p, dt, s);
    }
  }
  /** Burning parts leave a trail. */
  #trail(p, dt, s) {
    if (p.burn <= 0) return; p.burn -= dt; const f = this.fire; p.emit += dt * Math.min(46, 12 + s * 0.34) * f.k * clamp(7 / Math.max(3, this.pieces.length), 0.5, 1.2) * (p === this.core ? 2 : 1); const n = Math.min(6, p.emit | 0); p.emit -= n; const r = clamp(p.r * 0.3, 0.7, 4.5);
    for (let i = 0; i < n; i++) { _p.copy(p.g.position).addScaledVector(p.v, -Math.random() * dt * (p.hot ? 1 : 2)).add(_d.set(rnd(r * 0.5), rnd(r * 0.5), rnd(r * 0.5))); f.add(_p, _v.copy(p.v).multiplyScalar(p.hot ? 0.95 : 0.5), { life: (p.hot ? 2.4 : 4.5) + Math.random() * 3, s0: r * (0.9 + Math.random() * 0.7), s1: r * (p.hot ? 4 : 5.5), heat: p.hot ? 1.2 : 0.95 + Math.random() * 0.2, burn: p.hot ? 0.5 : 0.13, dark: 0.93, drag: p.hot ? 0.12 : 2.6, rise: 1.5, alpha: 0.9 }); } if (p.hot && Math.random() < dt * 9) this.#ember(p.g.position, p.v, 9);
  }

  clear() { for (const p of this.pieces) p.g.removeFromParent(); this.pieces.length = 0; this.fire.clear(); this.mark?.removeFromParent(); this.mark?.geometry.dispose(); this.mark = null; this.core = null; if (this.active && this.view) this.view.root.visible = true; this.view?.restore(); this.active = false; this.landed = false; this.uniforms = null; }
  dispose() { this.clear(); this.fire.dispose(); this.panelMat.dispose(); this.panelGeo.dispose(); this.markMat?.map.dispose(); this.markMat?.dispose(); this.scene.remove(this.root); }
}

function visible(o, top) { for (let n = o; n && n !== top; n = n.parent) if (!n.visible) return false; return true; }
function scorchTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d'); for (let i = 0; i < 260; i++) { const a = Math.random() * 6.283; const r = Math.random() ** 0.8 * 88; const s = 12 + Math.random() * 34 * (1 - r / 130); const x = 128 + Math.cos(a) * r; const y = 128 + Math.sin(a) * r; const q = g.createRadialGradient(x, y, 0, x, y, s); q.addColorStop(0, `rgba(255,255,255,${0.05 + 0.2 * (1 - r / 90)})`); q.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = q; g.fillRect(x - s, y - s, s * 2, s * 2); } const t = new THREE.CanvasTexture(c); return t;
}
