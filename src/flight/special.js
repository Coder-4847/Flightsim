import * as THREE from 'three';
import { isa } from './atmosphere.js';
import { DEG, G, KT, approach, clamp, smoothstep } from './units.js';

// Special systems: every switch and lever that belongs to one type of aircraft (drooping nose, swing
// wings, vertical landing, rocket ignition, reaction jets, drag chute, reverse thrust, ...).
//
// `spec.features` lists the ids an aircraft has, in panel order; FEATURES describes the control and
// SpecialSystems holds its state and works out what it does to the aircraft. The dashboard, the
// keyboard (feature keys 2 to 7) and the touch menu all call `perform`. The visual model reads `pos`.
//
//   kind 'toggle'  on[id] true/false;  pos[id] follows it over `time` seconds
//   kind 'push'    a momentary button
//   kind 'select'  sel[id] is an index into options [[label, position], ...]
//   kind 'lever'   val[id] 0..1; pos[id] follows it over `time` seconds

const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();

const def = (label, tip, o = {}) => ({ kind: 'toggle', time: 0.4, tone: 'green', label, tip, ...o });

export const FEATURES = {
  // ---- transport aircraft
  reverse: def('REVERSE', 'Reverse thrust: works on the ground, power follows the throttle', { tone: 'amber', time: 1.2 }),
  autobrake: def('AUTO BRK', 'Autobrake: brakes by itself after touchdown'),
  spoilers: def('SPLR ARM', 'Ground spoilers: pop up by themselves at touchdown'),
  belts: def('BELTS', 'Seat belt sign'),
  beta: def('BETA', 'Propellers to reverse pitch on the ground', { tone: 'amber', time: 1 }),
  brs: def('AIRFRAME CHUTE', 'Airframe parachute: lowers the whole aircraft to the ground', { tone: 'red', guard: true, time: 1.6 }),
  // ---- military
  chute: def('DRAG CHUTE', 'Drag chute: opens after touchdown, press again to drop it', { tone: 'amber', time: 1 }),
  flares: def('FLARES', 'Drop a salvo of flares', { kind: 'push', tone: 'amber' }),
  smoke: def('SMOKE', 'Display smoke'),
  nvg: def('NIGHT VIS', 'Night vision picture'),
  vector: def('THRUST VEC', 'Thrust vectoring: the nozzles steer, so the nose can point far past the stall'),
  bay: def('BAY DOORS', 'Weapon bay doors: open doors add drag and show up on radar', { tone: 'amber', time: 1.8 }),
  stealth: def('STEALTH', 'Low-observable mode: lights out, bay shut, radar signature at its smallest', { tone: 'cyan' }),
  eject: def('EJECT', 'Ejection seat: press twice', { kind: 'push', tone: 'red', guard: true }),
  sweepAuto: def('AUTO SWEEP', 'Wing sweep follows the Mach number', { tone: 'cyan' }),
  sweep: def('WING SWEEP', 'Wing sweep, 20 to 68 degrees: forward to land, back to go fast', { kind: 'lever', time: 6, caps: ['68°', '20°'], show: (p) => `${Math.round(20 + 48 * p)}°` }),
  stovl: def('STOVL', 'Vertical-lift mode: opens the lift fan and swivels the nozzle down', { tone: 'amber', time: 7 }),
  hover: def('HOVER HOLD', 'Holds position: the stick sets speed over the ground, the throttle sets climb or descent (half = hold height)', { tone: 'cyan' }),
  nacelle: def('NACELLES', 'Rotor nacelles: 0 = aeroplane, 90 = helicopter', { kind: 'lever', time: 10, caps: ['90°', '0°'], show: (p) => `${Math.round(p * 90)}°` }),
  autoNacelle: def('AUTO CONV', 'Nacelles follow the airspeed by themselves', { tone: 'cyan' }),
  // ---- supersonic and space
  nose: def('NOSE', 'Droop nose: 5 for take-off, 12 for landing, up for speed', { kind: 'select', time: 5, options: [['UP', 0], ['5°', 0.4], ['12°', 1]] }),
  reheat: def('REHEAT', 'Afterburners available above 85% throttle', { tone: 'amber' }),
  fuelTrim: def('CG AFT', 'Pumps fuel aft to balance the aircraft above Mach 1; pump it forward again to land', { tone: 'cyan', time: 25 }),
  inletAuto: def('INLET AUTO', 'Inlet spikes follow the Mach number', { tone: 'cyan' }),
  spike: def('SPIKES', 'Inlet spikes by hand: forward below Mach 1.6, fully aft by Mach 3.2', { kind: 'lever', time: 3, caps: ['AFT', 'FWD'], show: (p) => `${Math.round(p * 26)}in` }),
  restart: def('RESTART', 'Clears an inlet unstart', { kind: 'push', tone: 'amber' }),
  rcs: def('RCS', 'Reaction jets steer where the air is too thin for the controls', { tone: 'cyan' }),
  oms: def('OMS BURN', 'Orbital manoeuvring engines: gentle thrust that works in space', { tone: 'amber' }),
  payload: def('PAYLOAD BAY', 'Payload bay doors: open only above 40 km', { time: 9 }),
  rocket: def('ROCKET ARM', 'Ignites the rocket; the throttle sets its thrust', { tone: 'red', guard: true }),
  ventral: def('DROP FIN', 'Jettisons the lower fin so the skids can reach the ground', { kind: 'push', tone: 'amber' }),
  booster: def('BOOSTER', 'Fires the booster rocket: about 70 seconds, cannot be stopped', { tone: 'red', guard: true }),
  separate: def('SEPARATE', 'Drops the spent booster', { kind: 'push', tone: 'amber' }),
  cowl: def('INLET COWL', 'Opens the scramjet inlet (above Mach 4.5)', { time: 1.5 }),
  cycle: def('ENGINE MODE', 'AUTO picks for you: turbine to Mach 3, ramjet Mach 2 to 6, scramjet above Mach 5', { kind: 'select', time: 0.5, options: [['AUTO', 0], ['TURB', 0.33], ['RAM', 0.66], ['SCRAM', 1]] }),
  cooling: def('SKIN COOL', 'Pumps cold fuel under the skin: keeps the airframe alive above Mach 6', { tone: 'cyan' }),
  shield: def('HEAT SHIELD', 'Slides an armoured visor over the windscreen; you fly on cameras', { tone: 'amber', time: 3 }),
};

/** Features switched on at the start of every flight. */
const DEFAULT_ON = new Set(['reheat', 'sweepAuto', 'inletAuto', 'autobrake', 'spoilers', 'belts', 'autoNacelle', 'rcs', 'vector']);

const BOOST = { mass: 1500, propellant: 7500, time: 72, thrust: 270000, lift: 7 };

export class SpecialSystems {
  constructor(spec) {
    this.spec = spec;
    this.ids = (spec.features ?? []).filter((id) => FEATURES[id]);
    this.has = new Set(this.ids);
    this.reset('runway');
  }

  reset(mode) {
    this.on = {}; this.sel = {}; this.val = {}; this.pos = {};
    for (const id of this.ids) {
      const f = FEATURES[id];
      this.on[id] = f.kind === 'toggle' && DEFAULT_ON.has(id);
      if (f.kind === 'select') this.sel[id] = 0;
      if (f.kind === 'lever') this.val[id] = 0;
      this.pos[id] = this.on[id] ? 1 : 0;
    }
    if (this.has.has('nose') && mode !== 'air') { this.sel.nose = mode === 'final' ? 2 : 1; this.pos.nose = mode === 'final' ? 1 : 0.4; }
    if (this.has.has('fuelTrim')) this.pos.fuelTrim = 0;
    if (this.has.has('nacelle') && mode === 'runway') { this.val.nacelle = this.pos.nacelle = 1; }
    if (this.has.has('booster')) this.boost = { left: BOOST.time, attached: mode !== 'final', burning: false };
    else this.boost = null;
    this.mode = this.spec.engines.spec.turbine === false ? 'SCRAM' : 'TURB'; // running cycle of the combined engine
    this.unstart = this.spec.engines.positions.map(() => 0);
    this.unstarts = 0;
    this.chuteState = 0; // 0 packed, 1 open, 2 gone
    this.finOn = this.has.has('ventral');
    this.skinT = 288; this.airT = 288; this.edgeT = undefined; // K, hottest part of the skin
    this.heat = 0; // 0..1 of the temperature limit
    this.overheat = 0;
    this.signature = 1;
    this.ejectArm = 0;
    this.hoverK = 0;
    this.rcsK = 0;
    this.tilt = this.pos.nacelle ?? 0;
    this.auto = { flown: mode !== 'runway' }; // one-shot latches for automatic actions
    this.events = []; // things the effects and sounds react to: 'flares', 'chute', 'unstart', ...
    this.#neutral();
    if (this.boost?.attached) this.clK = BOOST.lift;
    if (this.has.has('sweep') && mode === 'air') this.pos.sweep = 0;
  }

  #neutral() {
    this.cd = 0; // extra drag coefficient
    this.clK = 1; this.cdiK = 1; this.mcrit = 0; this.waveK = 1; // wing changes
    this.cgShift = 0;
    this.brake = 0; // wheel brakes applied by the autobrake
  }

  /** Extra mass carried outside the airframe (the booster stack). */
  get mass() {
    return this.boost?.attached ? BOOST.mass + BOOST.propellant * Math.max(0, this.boost.left / BOOST.time) : 0;
  }

  /** Work a control. Returns the message for the pilot. */
  perform(id, m, value) {
    const f = FEATURES[id];
    if (!f || !this.has.has(id) || m.crashed) return null;
    const ground = m.gear.weightOnWheels;
    const air = m.air;
    const say = (text) => text;
    if (f.kind === 'lever') {
      this.val[id] = clamp(value ?? (this.val[id] > 0.5 ? 0 : 1), 0, 1);
      const auto = { sweep: 'sweepAuto', spike: 'inletAuto', nacelle: 'autoNacelle' }[id];
      if (auto && this.on[auto]) { this.on[auto] = false; return say(`${f.label}: manual`); }
      return null;
    }
    if (f.kind === 'select') {
      const n = f.options.length;
      this.sel[id] = value != null ? clamp(Math.round(value), 0, n - 1) : (this.sel[id] + 1) % n;
      return say(`${f.label} ${f.options[this.sel[id]][0]}`);
    }
    // Buttons and switches that can refuse.
    const turnOn = !this.on[id];
    switch (id) {
      case 'reverse': case 'beta':
        if (turnOn && !ground) return say('Reverse thrust is locked in the air');
        break;
      case 'chute':
        if (this.chuteState === 1) { this.chuteState = 2; this.on.chute = false; return say('Drag chute dropped'); }
        if (this.chuteState === 2) return say('The drag chute has been used');
        if (!ground && m.agl > 30) return say('Drag chute: after touchdown');
        if (air.ias > 235 * KT) return say('Too fast for the drag chute (235 kt)');
        this.chuteState = 1; this.on.chute = true; this.events.push('chute');
        return say('Drag chute out');
      case 'brs':
        if (this.on.brs) return say('The parachute is out');
        if (ground) return say('The airframe parachute is for emergencies in the air');
        this.on.brs = true; this.events.push('chute');
        m.engines.forEach((e) => { e.failed = true; });
        return say('Airframe parachute out: engine stopped, hold on');
      case 'flares': this.events.push('flares'); return say('Flares away');
      case 'eject':
        if (m.time - this.ejectArm < 3 && this.ejectArm) { this.events.push('eject'); m.crashWith('Pilot ejected safely'); return null; }
        this.ejectArm = m.time || 0.001;
        return say('Eject? Press again to confirm');
      case 'stealth':
        this.on.stealth = turnOn;
        if (turnOn) { m.controls.lights = false; if (this.has.has('bay')) this.on.bay = false; }
        return say(turnOn ? 'Stealth mode on: lights out' : 'Stealth mode off');
      case 'stovl':
        if (turnOn && air.ias > 250 * KT) return say('Slow below 250 kt for vertical-lift mode');
        if (!turnOn) this.on.hover = false;
        break;
      case 'hover':
        if (turnOn && this.tilt < 0.8) return say(this.has.has('stovl') ? 'Switch STOVL on first' : 'Nacelles up first (AUTO CONV below 110 kt)');
        if (turnOn && air.ias > 200 * KT) return say('Slow below 200 kt for hover hold');
        this.on.hover = turnOn;
        if (turnOn) this.events.push('centreThrottle');
        return say(turnOn ? 'Hover hold on: throttle at half holds the height' : 'Hover hold off');
      case 'payload':
        if (turnOn && m.pos.y < 40000) return say('Payload bay doors: only above 40 km');
        break;
      case 'rocket':
        if (turnOn && m.fuel <= 0) return say('No propellant left');
        break;
      case 'ventral':
        if (!this.finOn) return say('The lower fin is already gone');
        if (ground) return say('Drop the lower fin in the air');
        this.finOn = false; this.events.push('ventral');
        return say('Lower fin dropped: skids clear');
      case 'booster':
        if (!this.boost?.attached) return say('The booster is gone');
        if (this.boost.burning) return say('The booster cannot be shut down');
        if (this.boost.left <= 0) return say('The booster is burnt out: separate');
        this.boost.burning = true; this.on.booster = true; this.events.push('ignite');
        m.controls.parkingBrake = false;
        return say('Booster ignition');
      case 'separate':
        if (!this.boost?.attached) return say('Already separated');
        if (this.boost.burning) return say('Wait for booster burn-out');
        if (ground) return say('Separate in the air');
        this.boost.attached = false; this.on.booster = false; this.events.push('separate');
        return say('Booster away');
      case 'cowl':
        if (turnOn && air.mach < 4.5) return say('Inlet cowl: above Mach 4.5');
        break;
      case 'restart':
        this.unstart.fill(0);
        return say('Inlets restarted');
      default: break;
    }
    this.on[id] = turnOn;
    if (id === 'rocket' && turnOn) this.events.push('ignite');
    return say(`${f.label} ${turnOn ? 'on' : 'off'}`);
  }

  /** Move everything and work out the drag, lift and engine changes. Call before the forces are summed. */
  update(dt, m, air) {
    this.#neutral();
    const { on, pos, val, sel } = this;
    const ground = m.gear.weightOnWheels;
    const M = air.mach;
    const ias = air.ias / KT;

    // Automatic schedules.
    if (on.sweepAuto) val.sweep = clamp((M - 0.6) / 0.35, 0, 1) * (ground ? 0 : 1);
    if (on.inletAuto) val.spike = clamp((M - 1.6) / 1.6, 0, 1);
    if (on.autoNacelle) {
      // Conversion corridor: nacelles come down with speed. Full power below that speed leans them forward to get going.
      const base = 1 - smoothstep(85, 150, ias);
      const go = m.controls.throttle[0] > 0.85 && !ground && !on.hover && m.agl > 15;
      val.nacelle = ground && ias < 45 ? 1 : go ? Math.min(base, 0.6) : base;
    }
    if (!ground) { on.reverse = false; on.beta = false; }
    if (on.stealth && m.controls.lights) on.stealth = false;

    for (const id of this.ids) {
      const f = FEATURES[id];
      const target = f.kind === 'lever' ? val[id] : f.kind === 'select' ? f.options[sel[id]][1] : id === 'chute' ? (this.chuteState === 1 ? 1 : 0) : on[id] ? 1 : 0;
      pos[id] = approach(pos[id], target, dt / f.time);
    }

    // Drag and lift.
    if (pos.nose) { this.cd += 0.006 * pos.nose; if (pos.nose > 0.3 && ias > 330) this.overheat += dt * 0.02 * (ias - 330) / 20; }
    if (pos.bay) this.cd += 0.012 * pos.bay;
    if (pos.payload) this.cd += 0.08 * pos.payload;
    if (this.has.has('sweep')) {
      const k = pos.sweep;
      this.clK = 1 - 0.38 * k; this.cdiK = 1 + 1.5 * k; this.mcrit = 0.16 * k; this.waveK = 1.6 - 0.6 * k;
    }
    // Supersonic flight moves the centre of lift aft. Without the fuel moved to match, the elevons hold it with a lot of drag.
    if (this.has.has('fuelTrim')) {
      const need = smoothstep(0.95, 1.3, M);
      const miss = need - pos.fuelTrim;
      this.cgShift = -0.03 * miss;
      this.cd += 0.006 * miss * miss;
    }
    if (this.finOn) this.cd += 0.004;
    if (this.boost?.attached) { this.clK = BOOST.lift; this.cd += 0.25; }

    // Tilt of the thrust line: 0 = forward, 1 = straight up.
    this.tilt = pos.stovl ?? pos.nacelle ?? 0;
    if (pos.stovl) this.cd += 0.05 * Math.sin(pos.stovl * Math.PI / 2);
    this.hoverK = smoothstep(0.3, 0.6, this.tilt) * (1 - smoothstep(95, 125, air.tas));
    if (on.hover && this.tilt < 0.5) on.hover = false;

    // Automatic braking aids after touchdown.
    if (ground && !this.auto.landed && m.agl < 30 && this.auto.flown) {
      this.auto.landed = true;
      if (on.spoilers) m.controls.speedbrake = true;
    }
    if (!ground && m.agl > 15) { this.auto.flown = true; this.auto.landed = false; }
    if (on.autobrake && this.auto.landed && ground) {
      const v = Math.hypot(m.vel.x, m.vel.z);
      if (Math.max(...m.controls.throttle) > 0.6 && !on.reverse && !on.beta) { this.auto.landed = false; this.auto.flown = false; m.controls.speedbrake = false; }
      else if (v > 8) this.brake = 0.55; else { this.auto.landed = false; this.auto.flown = false; }
    }

    // Booster stack.
    if (this.boost?.burning) {
      this.boost.left -= dt;
      if (this.boost.left <= 0) { this.boost.left = 0; this.boost.burning = false; on.booster = false; this.events.push('burnout'); }
    }

    // Inlet unstart (high-Mach inlets with moving spikes).
    if (this.has.has('spike') && M > 2) {
      const want = clamp((M - 1.6) / 1.6, 0, 1);
      if (Math.abs(pos.spike - want) > 0.22 || Math.abs(air.beta) > 6 * DEG) {
        const i = air.beta > 0 ? 0 : 1;
        if (!this.unstart[i] && m.time - (this.lastUnstart ?? -9) > 6) { this.unstart[i] = 1; this.lastUnstart = m.time; this.unstarts++; this.events.push('unstart'); }
      }
      if (on.inletAuto && this.unstart.some(Boolean) && m.time - this.lastUnstart > 4) this.unstart.fill(0);
    } else this.unstart.fill(0);

    // Combined-cycle engine: pick the cycle.
    if (this.has.has('cycle')) {
      const s = sel.cycle;
      if (s === 0) {
        if (this.mode === 'TURB' && M > 2.6) this.mode = 'RAM';
        else if (this.mode === 'RAM' && M > 5.4) this.mode = 'SCRAM';
        else if (this.mode === 'RAM' && M < 2.1) this.mode = 'TURB';
        else if (this.mode === 'SCRAM' && M < 4.8) this.mode = 'RAM';
      } else this.mode = ['', 'TURB', 'RAM', 'SCRAM'][s];
    }

    this.#thermal(dt, m, air);

    // Radar signature for the stealth types: 1 = clean airliner, 0.001 = marble.
    let sig = this.has.has('stealth') ? 0.002 : 1;
    if (pos.bay) sig += 0.5 * pos.bay;
    sig += 0.6 * m.gear.extension + 0.3 * m.surfaces.speedbrake + (m.controls.lights ? 0.05 : 0) + Math.max(...m.engines.map((e) => e.afterburner)) * 0.4;
    this.signature = Math.min(1, sig);
  }

  /** Skin temperature: friction heating against radiation, with some thermal mass. */
  #thermal(dt, m, air) {
    this.tTick = (this.tTick ?? 0) + dt;
    const tmax = this.spec.limits.tmax;
    if (!tmax || this.tTick < 0.1) return;
    const step = this.tTick; this.tTick = 0;
    const T = isa(m.pos.y).T;
    const Tr = T * (1 + 0.178 * air.mach * air.mach);
    const h = 26 * (air.rho / 0.05) ** 0.8 * (air.tas / 1000) ** 0.8 + 0.5;
    let lo = T; let hi = Math.max(Tr, T + 1);
    for (let i = 0; i < 18; i++) { const mid = (lo + hi) / 2; if (h * (Tr - mid) > 4.8e-8 * mid ** 4 - 4.8e-8 * T ** 4) lo = mid; else hi = mid; }
    let eq = (lo + hi) / 2;
    if (this.on.cooling) { eq = T + (eq - T) * 0.62; m.drainFuel(0.6 * step * smoothstep(3, 6, air.mach)); }
    this.skinT += (eq - this.skinT) * Math.min(1, step / 9);
    // Blunt noses and leading edges run hotter than the flat skin behind them.
    this.airT = T; const edge = Math.min(Tr, eq * (1 + 0.32 * smoothstep(2.5, 6, air.mach))); this.edgeT = (this.edgeT ?? edge) + (edge - (this.edgeT ?? edge)) * Math.min(1, step / 5);
    const limit = tmax + (this.pos.shield ? 180 * this.pos.shield : 0);
    this.heat = (this.skinT - 273) / limit;
    if (this.heat > 1.02) this.overheat += step * (this.heat - 1) * 1.2; else this.overheat = Math.max(0, this.overheat - step * 0.02);
    if (this.overheat > 1 && m.damageEnabled) m.crashWith('Structural failure: airframe overheated');
  }

  /** What an engine may do right now. */
  engineEnv(i, env) {
    env.reheat = !this.has.has('reheat') || this.on.reheat;
    if (this.tilt > 0.02 && this.has.has('stovl')) env.reheat = false;
    env.reverse = this.pos.reverse ?? this.pos.beta ?? 0;
    env.lit = !this.has.has('rocket') || this.on.rocket;
    env.cowl = this.pos.cowl ?? 1;
    env.mode = this.mode;
    env.k = this.unstart[i] ? 0.12 : 1;
    // In vertical lift the fan adds a lot of cold air to the jet.
    env.lift = this.has.has('stovl') ? this.pos.stovl : 0;
    return env;
  }

  /** Add the forces (body axes) and moments of the special systems. I: {x, y, z} inertia, in body axes. */
  forces(m, air, force, torque, I, thrustTotal, dt) {
    const { on, pos } = this;
    const c = m.controls;
    const w = m.w;
    const mass = m.mass;

    // Tilted thrust: the engines pushed along +X already; swing that vector up.
    if (this.tilt > 0) {
      const a = this.tilt * Math.PI / 2;
      force.x += thrustTotal * (Math.cos(a) - 1);
      force.y += thrustTotal * Math.sin(a);
    }
    if (this.hoverK > 0.01) this.#hover(m, air, torque, I, dt);

    if (this.boost?.burning) force.x += BOOST.thrust;
    if (on.oms && m.fuel > 0 && !m.gear.weightOnWheels) { force.x += 53000; m.drainFuel(17 * dt); }

    // Thrust vectoring adds pitch power that does not depend on airspeed.
    if (on.vector && !m.gear.weightOnWheels) {
      const k = clamp(thrustTotal / 200000, 0, 1.4);
      const wantQ = c.pitch * 0.9 * (1 - smoothstep(40 * DEG, 62 * DEG, Math.abs(air.alpha)));
      const low = 1 - smoothstep(9000, 26000, air.qbar);
      torque.z += I.z * 3.4 * k * low * clamp(wantQ - w.z, -0.8, 0.8);
      torque.x += I.x * 1.2 * k * low * clamp(c.roll * 2.2 - w.x, -1.5, 1.5);
      torque.y += I.y * 0.9 * k * low * clamp(-c.yaw * 0.5 - w.y, -0.6, 0.6);
    }

    // Reaction jets: rate command, and with the stick centred the nose follows the flight path.
    this.rcsK = on.rcs && !m.gear.weightOnWheels ? 1 - smoothstep(900, 3800, air.qbar) : 0;
    if (this.rcsK > 0) {
      const k = this.rcsK;
      const aT = (this.spec.entryAlpha ?? 8) * DEG;
      const follow = Math.abs(c.pitch) < 0.05 ? clamp((aT - air.alpha) * 0.4, -0.12, 0.12) : 0;
      torque.z += I.z * 2.2 * k * clamp(c.pitch * 0.2 + follow - w.z, -0.25, 0.25);
      torque.x += I.x * 2.2 * k * clamp(c.roll * 0.4 - w.x, -0.5, 0.5);
      torque.y += I.y * 2.2 * k * clamp(-c.yaw * 0.15 - clamp(air.beta * 0.5, -0.12, 0.12) - w.y, -0.25, 0.25);
    }

    // Parachutes pull straight back along the airflow.
    const cds = pos.chute > 0.05 ? (this.spec.chuteArea ?? 14) * pos.chute : pos.brs > 0.05 ? (2 * mass * G) / (1.225 * 6 * 6) * pos.brs * pos.brs : 0;
    if (cds > 0 && air.tas > 1) {
      const drag = Math.min(air.qbar * cds, mass * G * 3.5);
      _v.copy(m.vel).normalize().applyQuaternion(_q.copy(m.q).invert());
      force.addScaledVector(_v, -drag);
      if (on.brs) this.#level(m, torque, I, 0.02, 0, 4);
      else torque.y -= I.y * 0.4 * w.y;
    }
  }

  /** Turn the aircraft towards a pitch and bank angle (used where the wings cannot do it). */
  #level(m, torque, I, pitchT, bankT, k, yawRate = 0) {
    const w = m.w;
    const right = _v.set(0, 0, 1).applyQuaternion(m.q).y;
    const upY = _v.set(0, 1, 0).applyQuaternion(m.q).y;
    const bank = Math.atan2(-right, upY);
    const pitch = Math.asin(clamp(_v.set(1, 0, 0).applyQuaternion(m.q).y, -1, 1));
    torque.z += I.z * k * (3.2 * clamp(pitchT - pitch, -0.5, 0.5) - 2.6 * w.z);
    torque.x += I.x * k * (4 * clamp(bankT - bank, -0.6, 0.6) - 3 * w.x);
    torque.y += I.y * k * (-yawRate - w.y) * 2;
  }

  #hover(m, air, torque, I, dt) {
    const c = m.controls;
    if (m.gear.weightOnWheels && !this.on.hover) return;
    let pitchT = c.pitch * 0.28 * 0.8;
    let bankT = c.roll * 0.35;
    if (this.on.hover) {
      // The stick sets ground speed in the aircraft's own directions.
      const f = _v.set(1, 0, 0).applyQuaternion(m.q); const fl = Math.hypot(f.x, f.z) || 1;
      const fx = f.x / fl; const fz = f.z / fl;
      const vf = m.vel.x * fx + m.vel.z * fz;
      const vr = -m.vel.x * fz + m.vel.z * fx;
      pitchT = clamp((vf + c.pitch * 18) * 0.045, -0.2, 0.22);
      bankT = clamp((c.roll * 12 - vr) * 0.06, -0.3, 0.3);
    }
    this.#level(m, torque, I, pitchT, bankT, this.hoverK * 1.6, c.yaw * 0.7);
    void air; void dt;
  }

  /** Hover hold flies the thrust itself: returns the throttle (0..1) for the engines, or null. */
  hoverThrottle(m, maxLift) {
    if (!this.on.hover || this.hoverK < 0.05) return null;
    const lever = Math.max(...m.controls.throttle);
    if (m.gear.weightOnWheels && lever < 0.55) return Math.min(lever, 0.1);
    const d = lever - 0.5;
    const vsT = Math.abs(d) < 0.06 ? 0 : (d - Math.sign(d) * 0.06) * (d > 0 ? 16 : m.agl < 12 ? 4 : 11);
    const upY = Math.max(0.6, _v.set(0, 1, 0).applyQuaternion(m.q).y);
    const wing = m.air.cl * m.air.qbar * this.spec.wing.area * (1 - m.air.separation);
    const need = (m.mass * (G + clamp((vsT - m.vel.y) * 1.4, -4, 5)) - Math.max(0, wing)) / upY;
    return clamp(need / Math.max(maxLift, 1), 0.02, 1);
  }
}
