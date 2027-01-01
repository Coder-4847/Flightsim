import * as THREE from 'three';
import { G, KT, clamp } from './units.js';
import { damageData } from '../aircraft/data/damage.js';

// What breaks, and what that does to the flight. The gear model reports every contact with the ground (which wheel or
// which corner of the airframe, how fast it arrived); this class compares it with what this type can take and
// decides: a burst tyre, a sheared leg, a dead engine, a broken wing, a fire, or the end.
//
// A landing that breaks things is not over when they break. The aircraft slides on what is left, and only when it
// stops do we know whether everyone got out: `model.crashed.survived` tells the difference.

const _p = new THREE.Vector3(); const _r = new THREE.Vector3(); const _w = new THREE.Vector3(); const _q = new THREE.Quaternion();
const ZERO = new THREE.Vector3(); const LEG = ['nose leg', 'left main leg', 'right main leg']; const LEG_NODE = ['gear.nose', 'gear.main.L', 'gear.main.R'];

export class DamageModel {
  constructor(spec, model) {
    this.spec = spec; this.model = model; this.data = damageData(spec.id); const half = spec.wing.span / 2; const L = spec.geometry.length;
    // Which part of the aircraft each strike point belongs to.
    this.parts = model.gear.strikes.map((s) => { const p = s.pos; const e = spec.engines.positions.findIndex((q) => Math.abs(q.z) > 0.5 && Math.abs(q.z - p.z) < 1.2 && p.y < q.y); if (e >= 0) return { kind: 'engine', i: e }; if (Math.abs(p.z) > half * 0.55) return { kind: 'wing', side: p.z > 0 ? 'R' : 'L' }; return p.x < -L * 0.22 ? { kind: 'tail' } : p.x > L * 0.16 ? { kind: 'nose' } : { kind: 'belly' }; });
    this.reset();
  }

  reset() {
    this.scrape = 0; this.lost = new Set(); this.tyres = [0, 0, 0]; this.hull = 0; this.worn = 0; this.bent = 0; this.fire = 0; this.burning = false; this.trauma = 0; this.stopped = 0; this.warned = {}; this.flap = { L: 0, R: 0 }; this.over = 0; this.sliding = 0; this.cd = 0; this.roll = 0; this.cause = null; this.rand = mulberry(this.seed ?? Math.floor(Math.random() * 1e9)); // tests set a fixed seed
    for (const w of this.model.gear.wheels) { w.gone = false; w.burst = false; w.wear = 0; w.aloft = 1; } for (const s of this.model.gear.strikes) s.was = 0;
  }

  get legsLost() { return this.model.gear.wheels.filter((w) => w.gone).length; }
  /** The aircraft will not fly again without a hangar. */
  get wrecked() { return this.legsLost > 0 || this.lost.size > 0 || this.hull > 0.5 || this.sliding > 6; }
  /** 0..1: how much of the aircraft's value the repair costs. */
  get repair() { return clamp(this.legsLost * 0.1 + this.hull * 0.35 + this.lost.size * 0.07 + Math.min(this.worn, 1) * 0.15 + (this.burning ? 0.35 : 0), 0.04, 1); }

  #event(part, text, extra = {}) { this.model.events.push({ type: 'damage', part, text, ...extra }); }
  #lose(node, text, extra) { if (this.lost.has(node)) return false; this.lost.add(node); this.#event(node, text, extra); return true; }
  #killEngine(i, text, fire = 0) {
    const m = this.model; const e = m.engines[i]; if (!e) return; if (!e.failed) { e.failed = true; m.sys.generators[i] = false; this.#event(`engine${i}`, text); }
    if (fire && this.rand() < fire) this.ignite();
  }
  ignite() { if (this.burning || this.model.fuel < 1) return; this.burning = true; this.#event('fire', 'FIRE: get it stopped and get out'); }

  /** Speed at which a point moves into the ground, measured against the slope of the terrain there. */
  #closing(point) {
    const m = this.model; const w = m.world; _r.copy(point).applyQuaternion(m.q); _p.copy(m.pos).add(_r); const v = _w.copy(m.w).applyQuaternion(m.q).cross(_r).add(m.vel); const h = Math.hypot(v.x, v.z); if (h < 1) return -v.y;
    const d = 5; const ux = v.x / h; const uz = v.z / h; const slope = (w.groundHeight(_p.x + ux * d, _p.z + uz * d) - w.groundHeight(_p.x - ux * d, _p.z - uz * d)) / (2 * d); const n = Math.hypot(1, slope); return (h * slope - v.y) / n;
  }

  /** Called after every physics step. Returns a reason when the aircraft is destroyed, else null. */
  check(dt, air) {
    const m = this.model; const d = this.data; const g = m.gear; const speed = Math.hypot(m.vel.x, m.vel.z); const soft = m.special.on.brs ? 0.45 : 1; const vul = m.damageEnabled;
    // ---- wheels ----
    for (let i = 0; i < 3; i++) {
      const w = g.wheels[i]; if (w.gone) continue; if (!w.onGround) { w.aloft += dt; continue; }
      const fresh = w.aloft > 0.12; w.aloft = 0; if (!fresh) { if (w.burst && speed > 4) this.tyres[i] = Math.min(1, this.tyres[i] + dt * speed * 0.0025); continue; }
      const s = this.#closing(w.pos) * soft; if (s < 0.5 || !vul) continue; const limit = (i ? d.legs[1] : d.legs[0]) * (0.93 + 0.14 * this.rand()) * (1 - 0.35 * this.bent) * (1 - 0.5 * w.wear); const side = Math.abs(w.slip ?? 0);
      if (s > limit || (i && side > d.side && s > 0.8)) { this.#shear(i, s, side > d.side && s <= limit); continue; }
      const k = s / limit; if (k > 0.55) { w.wear = Math.min(1, w.wear + (k - 0.55) * 0.9); m.damage.landing = Math.min(1, Math.max(m.damage.landing, k * 0.75)); if (k > 0.8 && !this.warned[`leg${i}`]) { this.warned[`leg${i}`] = 1; this.#event(`strain${i}`, `${cap(LEG[i])} strained`); } }
      if (!w.burst && (s > d.tyres[0] * (0.92 + 0.16 * this.rand()) || speed > d.tyres[1] * KT * 1.08)) this.burst(i);
    }
    // ---- airframe ----
    let slide = 0;
    for (let i = 0; i < g.strikes.length; i++) {
      const sp = g.strikes[i]; const part = this.parts[i]; const now = sp.load > 0; if (!now) { sp.was = Math.max(0, sp.was - dt * 8); continue; }
      const fresh = sp.was <= 0; sp.was = 1; const s = fresh ? this.#closing(sp.pos) * soft : 0; const load = sp.load / (m.mass * G); slide += load;
      if (fresh && s > 0.25) { const out = this.#impact(part, part.kind === 'wing' || part.kind === 'engine' ? s : s * Math.max(0.55, Math.sqrt(sp.share)), this.#closing(ZERO) * soft, speed, vul); if (out) return out; }
      if (part.kind === 'wing' && speed > 28 && load > 0.4 && vul) { this.scrape = (this.scrape ?? 0) + dt; if (this.scrape > 3.2 && this.#breakWing(part.side, speed)) return `The ${part.side === 'R' ? 'right' : 'left'} wing dug in and the aircraft cartwheeled`; }
      if (part.kind === 'engine' && vul) { this.#killEngine(part.i, `Engine ${part.i + 1} scraping the ground`, 0); if (speed > 20 && load > 0.2 && this.rand() < dt * d.fire * 0.22) this.ignite(); }
      sp.held = fresh ? 0 : (sp.held ?? 0) + dt; if (part.kind === 'nose' && speed > 5 && (s > 1.2 || sp.held > 0.15) && ['piston', 'turboprop'].includes(this.spec.engines.spec.type) && Math.abs(this.spec.engines.positions[0].z) < 0.5) this.#killEngine(0, 'Propeller strike: engine stopped');
    }
    if (slide > 0 && speed > 0.5) {
      this.sliding += speed * dt; if (vul) this.worn += (speed * dt * Math.min(slide, 2.5)) / d.slide; m.damage.scrape = Math.min(1, this.worn);
      if (vul && speed > 25 && this.rand() < dt * d.fire * 0.05 * (0.4 + this.worn)) this.ignite(); if (this.worn > 1 && !this.warned.worn && vul) { this.warned.worn = 1; this.hull = Math.max(this.hull, 0.7); this.#event('hull', 'Belly worn through'); if (this.rand() < d.fire) this.ignite(); } if (this.worn > 2.4 && vul) return 'The airframe wore away sliding along the ground';
    }
    // ---- fire on the ground or in the air ----
    if (this.burning) { this.fire = Math.min(1, this.fire + dt / (speed > 40 ? 40 : 26)); if (this.fire >= 1 && speed > 3) return 'Burnt out'; }
    if (vul) { const out = this.#airLoads(dt, air, speed); if (out) return out; }
    // ---- the end of the slide ----
    if (this.wrecked && speed < 1.2 && m.agl < 30 && (g.weightOnWheels || slide > 0)) { this.stopped += dt; if (this.stopped > 2.2) { this.finish(); return null; } } else this.stopped = 0;
    return null;
  }

  burst(i) {
    const w = this.model.gear.wheels[i]; if (w.gone || w.burst) return; w.burst = true; this.#event(`tyre${i}`, `${['Nose', 'Left', 'Right'][i]} tyre burst`); if (this.spec.id === 'concorde' && i && this.rand() < 0.35) { this.model.sys.leakRate = Math.max(this.model.sys.leakRate, 6); this.ignite(); }
  }

  #shear(i, s, sideways) {
    const m = this.model; const w = m.gear.wheels[i]; w.gone = true; w.load = 0; w.onGround = false; this.cause ??= sideways ? `The ${LEG[i]} folded in a sideways touchdown` : `The ${LEG[i]} sheared off at ${Math.round(s * 196.85)} ft/min`;
    this.#lose(LEG_NODE[i], `${cap(LEG[i])} ${sideways ? 'folded' : 'sheared off'}`, { leg: i, v: s }); if (i && this.spec.id === 'jumbo' && s > this.data.legs[1] * 1.15) this.#lose(i === 1 ? 'gear.body.L' : 'gear.body.R', 'Body gear collapsed', { v: s });
    // Breaking a leg takes a fixed amount of energy out of the fall: a lot of a firm arrival, little of a plunge.
    if (m.vel.y < 0) m.vel.y = -Math.sqrt(Math.max(0, m.vel.y ** 2 - ((i ? 0.62 : 0.25) * this.data.legs[1]) ** 2)); this.trauma = Math.max(this.trauma, (s * 0.35) / this.data.fatal); m.damage.landing = 1; if (this.rand() < this.data.fire * 0.12 * (s / this.data.legs[1])) this.ignite();
  }

  #impact(part, s, fall, speed, vul) {
    const d = this.data; const m = this.model; const f = 0.92 + 0.16 * this.rand(); const far = part.kind === 'wing' || part.kind === 'engine' ? 2 : 1; const what = speed > 70 && s > d.fatal * 1.6 ? 'Flew into the ground' : 'Hit the ground too hard to survive';
    if (s > d.fatal * far * f * (vul ? 1 : 1.3) || fall > d.fatal * f * (vul ? 1 : 1.3)) return what; if (!vul) return null; const k = s / d.fatal; this.trauma = Math.max(this.trauma, far > 1 ? Math.min(0.5, k * 0.35) : k, fall / d.fatal);
    if (part.kind === 'wing') { if (s > d.wing * f * 1.9) { if (this.#breakWing(part.side, speed)) return `The ${part.side === 'R' ? 'right' : 'left'} wing hit the ground and the aircraft cartwheeled`; } else if (s > 0.6) { this.#once(`tip${part.side}`, `${part.side === 'R' ? 'Right' : 'Left'} wing tip ${s > d.wing ? 'crushed' : 'strike'}`); if (s > d.wing) this.hull = Math.max(this.hull, 0.35); } return null; }
    if (part.kind === 'engine') { if (s > d.eng * f && speed > 15) { const side = m.engines[part.i].position.z > 0 ? 'R' : 'L'; const n = m.engines.filter((e) => Math.sign(e.position.z) === (side === 'R' ? 1 : -1)); const name = n.length > 1 ? (Math.abs(m.engines[part.i].position.z) > Math.min(...n.map((e) => Math.abs(e.position.z))) + 1 ? 'engb' : 'enga') : 'eng'; if (this.#lose(`${name}.${side}`, `Engine ${part.i + 1} torn off`, { v: s })) this.#killEngine(part.i, `Engine ${part.i + 1} lost`, d.fire * 0.55); } return null; }
    if (part.kind === 'tail' && s > 0.6 && s <= d.hull) this.#once('tailstrike', 'Tail strike'); if (s > 0.5) this.hull = Math.min(1, this.hull + (s / d.hull) ** 2 * 0.45);
    if (s > d.hull * f) { this.hull = 1; this.cause ??= `Hit the ground at ${Math.round(s * 196.85)} ft/min`; const tail = part.kind === 'tail' || (part.kind === 'belly' && this.rand() < 0.6); this.#lose(tail ? 'tail' : 'nose', tail ? 'The tail broke off' : 'The nose section broke', { v: s }); for (let i = 0; i < m.engines.length; i++) this.#killEngine(i, `Engine ${i + 1} stopped`); if (this.rand() < d.fire * (0.5 + k)) this.ignite(); }
    return null;
  }

  #once(id, text) { if (this.warned[id]) return; this.warned[id] = 1; this.#event(id, text); }

  /** Returns true when losing the wing destroys the whole aircraft. */
  #breakWing(side, speed) {
    this.#lose(`wing.${side}`, `${side === 'R' ? 'Right' : 'Left'} wing broken off`, { v: speed }); this.hull = Math.max(this.hull, 0.7); this.cause ??= `The ${side === 'R' ? 'right' : 'left'} wing broke`; if (this.rand() < this.data.fire * 1.3) this.ignite(); for (let i = 0; i < this.model.engines.length; i++) if (Math.sign(this.model.engines[i].position.z) === (side === 'R' ? 1 : -1) && Math.abs(this.model.engines[i].position.z) > 1.5) this.#killEngine(i, `Engine ${i + 1} lost`); return this.model.agl > 25 || this.rand() < clamp((speed - 25) / 90, 0, 0.5);
  }

  /** Flying too fast or pulling too hard. Everything gives warning before it lets go. */
  #airLoads(dt, air, speed) {
    const m = this.model; const lim = this.spec.limits; const d = this.data; const ias = air.ias / KT; const dmg = m.damage; const g = m.gear; const airborne = !g.weightOnWheels;
    const ratio = Math.max(ias / lim.vne, lim.mmo ? air.mach / lim.mmo : 0); this.over = ratio;
    if (ratio > 1.015) { dmg.overspeed += dt * ((ratio - 1.015) * 2.4 + (ratio > 1.2 ? 0.8 : 0)); this.#once('fast', 'Overspeed: the airframe is shaking'); if (dmg.overspeed > 0.55) this.#shed(); } else { dmg.overspeed = Math.max(0, dmg.overspeed - dt * 0.004); if (ratio < 0.97) delete this.warned.fast; }
    if (dmg.overspeed >= 1) return this.data.weak === 'wing' ? 'Structural failure: the wing broke up from overspeed' : 'Structural failure: broke up from overspeed';
    // Load factor: beyond the limit the structure bends, beyond the ultimate load it breaks.
    const nz = air.nz; const top = nz > 0 ? nz / lim.nzPos : (nz / lim.nzNeg) * 0.5; const ult = d.ult * (1 - 0.22 * this.bent); if (top > ult) { const side = m.w.x > 0 ? 'L' : 'R'; this.lost.add(`wing.${side}`); this.cause = 'wing'; return nz > 0 ? 'Structural failure: the wing folded' : 'Structural failure: negative g overload'; }
    if (top > 1.12 && airborne) { this.bent = Math.min(1, this.bent + dt * (top - 1.12) * 1.5); dmg.overG = this.bent; if (this.bent > 0.25) this.#once('bent', 'Wing overstressed: it is bent and weaker now'); }
    // Gear and flaps out too fast.
    if (g.extension > 0.15 && this.spec.gear.retractable && ias > d.gearKt * 1.06) { this.gearHot = (this.gearHot ?? 0) + dt * (ias / d.gearKt - 1) * 2.2; this.#once('gearfast', 'Too fast for the gear'); if (this.gearHot > 1 && !this.warned.geardoor) { this.warned.geardoor = 1; for (const w of g.wheels) w.wear = Math.min(1, w.wear + 0.5); m.sys.gearStuck = true; m.sys.active.add('gear'); this.#event('gear', 'Gear doors torn off: the gear is jammed and weaker'); } } else if (ias < d.gearKt) delete this.warned.gearfast;
    const stage = m.surfaces.flap; const max = this.spec.flaps.stages.at(-1).deg || 1; const vf = (this.spec.speeds.vfe ?? this.spec.speeds.vapp * 1.6) * (1.3 - 0.3 * (stage / max)); if (stage > max * 0.2 && ias > vf * 1.1 && airborne) { this.flapHot = (this.flapHot ?? 0) + dt * (ias / vf - 1) * 2; this.#once('flapfast', 'Too fast for the flaps'); if (this.flapHot > 1) this.#tearFlap(); } else if (ias < vf) delete this.warned.flapfast;
    // Damage changes how it flies.
    this.cd = 0.012 * this.bent + 0.01 * this.lost.size + (this.flap.L + this.flap.R) * 0.006; this.roll = (this.flap.L - this.flap.R) * 0.02 * Math.min(1, stage / max + 0.2); void speed; return null;
  }

  #shed() {
    if (this.warned.shed) return; this.warned.shed = 1; const w = this.data.weak; if (w === 'flaps') this.#tearFlap(); else this.#event('panel', w === 'nose' ? 'Nose panels are peeling off' : w === 'wing' ? 'Wing skin is peeling off' : 'Tail flutter: slow down now', { shed: true }); this.bent = Math.max(this.bent, 0.35);
  }
  #tearFlap() { const s = this.rand() < 0.5 ? 'L' : 'R'; if (this.flap[s] || !(this.spec.flaps.stages.length > 1)) return; this.flap[s] = 1; this.model.sys.flapStuck = true; this.model.sys.active.add('flaps'); this.#event(`flap.${s}`, `${s === 'R' ? 'Right' : 'Left'} flap torn off`); }

  /** Everything has come to rest: who walked away? */
  finish() {
    const m = this.model; if (m.crashed) return; const t = clamp(this.trauma + (this.burning ? 0.12 + this.fire * 0.35 : 0) + (this.lost.has('nose') ? 0.12 : 0), 0, 1); const r = this.rand(); const dead = t > 0.72 && r < (t - 0.72) * 2.6; const hurt = !dead && t > 0.45; const cause = this.cause ?? (this.legsLost ? 'Landing gear collapsed' : 'Belly landing');
    m.crashWith(cause, { survived: !dead, hurt, burning: this.burning, repair: this.repair });
  }

  /** Short list for the damage readout. */
  list() {
    const out = []; for (let i = 0; i < 3; i++) { const w = this.model.gear.wheels[i]; if (w.gone) out.push(`${cap(LEG[i])} gone`); else if (w.burst) out.push(`${['Nose', 'Left', 'Right'][i]} tyre burst`); else if (w.wear > 0.3) out.push(`${cap(LEG[i])} strained`); } for (const s of ['L', 'R']) { const q = s === 'R' ? 'Right' : 'Left'; if (this.lost.has(`wing.${s}`)) out.push(`${q} wing gone`); if (this.flap[s]) out.push(`${q} flap gone`); }
    if (this.lost.has('tail')) out.push('Tail gone'); if (this.lost.has('nose')) out.push('Nose broken'); if (this.bent > 0.25) out.push('Wing bent'); if (this.worn > 0.15) out.push('Belly scraped'); if (this.burning) out.push('On fire'); return out;
  }
}

const cap = (s) => s[0].toUpperCase() + s.slice(1);
function mulberry(a) { return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
