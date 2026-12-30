import { Engine } from '../flight/engine.js';
import { FEATURES } from '../flight/special.js';
import { Autopilot } from '../flight/autopilot.js';
import { TimeControl } from '../game/timeScale.js';
import { Waypoints } from '../game/waypoints.js';
import { approach, clamp } from '../flight/units.js';

// Turns input actions (keyboard, gamepad) into flight-model controls every frame.
// Keyboard keys act like a stick that ramps toward full deflection and springs
// back to centre; gamepad sticks are analog and win whenever they are deflected.

const KEY_RATE = { pitch: 2.2, roll: 3.4, yaw: 2.6 }; // stick units per second while a key is held
const KEY_LIMIT = { pitch: 0.85, roll: 1, yaw: 1 }; // keys never give full deflection; use a pad or assist for that
const KEY_RETURN = 6; // per second back to centre when released
const THROTTLE_RATE = 0.35; // per second
const TRIM_RATE = 0.12; // per second

export class FlightControls {
  constructor(input, settings) {
    this.input = input;
    this.settings = settings;
    this.model = null;
    this.stick = { pitch: 0, roll: 0, yaw: 0 };
    this.master = 0; // master throttle 0..1
    this.levers = []; // per-engine levers (used when the per-engine system is on)
    this.uiBrake = false; // wheel brakes held from the dashboard pedal
    this.selected = null; // engine index the throttle keys act on, or null for all
    this.systems = { perEngine: false, manualFlaps: true, manualGear: true };
    this.autoGearState = true;
    this.autopilot = new Autopilot();
    this.time = new TimeControl();
    this.waypoints = new Waypoints();
    this.autopilot.route = this.waypoints;
    this.waypoints.onReach = (w) => this.#reached(w);
    this.watchTimer = 0;
    this.look = { x: 0, y: 0 }; // analog look (right stick orbits the chase camera)
    this.onToast = null; // (text) => void
    this.fxQueue = []; // special-system events ('flares', 'chute', 'separate', ...) for the effects and sounds
    input.on('press', (action) => this.#onPress(action));
    this.onFailureAction = null;
  }

  attach(model) {
    this.model = model;
    this.stick.pitch = this.stick.roll = this.stick.yaw = 0;
    this.master = Math.max(...model.controls.throttle);
    this.levers = model.controls.throttle.map(() => this.master);
    this.selected = null;
    this.landedLatch = false;
    this.autopilot.on = false;
    this.autopilot.auto = this.autopilot.plan = this.autopilot.phase = this.autopilot.mach = null;
    this.autopilot.at = false;
    this.fxQueue.length = 0;
    this.autopilot.appr = false;
    this.time.reset();
    this.waypoints.clear();
    this.autopilot.onEvent = (text, level) => this.#toast(text, level);
    this.time.onChange = (scale, reason) => this.#toast(reason ?? `Time ×${scale}`);
  }

  /** A waypoint went by: say so, arm the approach at its first fix, hold at the end of the route. */
  #reached(w) {
    const next = this.waypoints.active; const ap = this.autopilot; const flying = ap.on && ap.lat === 'NAV';
    this.#toast(`${w.name} reached${next ? `, next ${next.name}` : ''}`);
    if (w.approach && w.kind !== 'runway' && flying && !ap.appr) ap.armApproach(w.approach, this.model);
    if (!next) { ap.nav = null; if (flying) ap.holdAt(w); }
  }

  setSystems(systems) {
    const wasPer = this.systems.perEngine;
    this.systems = systems;
    if (wasPer && !systems.perEngine && this.levers.length) this.master = Math.max(...this.levers);
    if (!wasPer && systems.perEngine) this.levers.fill(this.master);
    if (!systems.perEngine) this.selected = null;
  }

  /** Set one engine's lever directly (the HUD levers use this). */
  setEngine(index, value) {
    this.levers[index] = clamp(value, 0, 1);
    if (!this.systems.perEngine) this.master = this.levers[index];
  }

  setMaster(value) {
    this.master = clamp(value, 0, 1);
    this.levers.fill(this.master);
  }

  /** Engine the system actions apply to: the selected one, or the only engine. */
  #engineTarget(m) {
    if (this.selected != null) return Math.min(this.selected, m.engines.length - 1);
    return m.engines.length === 1 ? 0 : null;
  }

  #selectedList() {
    const n = this.levers.length;
    return this.selected == null ? [...Array(n).keys()] : [Math.min(this.selected, n - 1)];
  }

  #toast(text, level) {
    this.onToast?.(text, level);
  }

  /** Run an action as if its key had been pressed (the HUD buttons use this). */
  perform(action) {
    // Through the input layer, so actions handled elsewhere (lights, camera) work from the HUD too.
    this.input.emit('press', action);
  }

  toggleAutopilot() {
    const m = this.model;
    if (!m || m.crashed) return;
    const ap = this.autopilot;
    if (ap.on) { ap.disengage('Autopilot off'); this.time.watch(m, ap); return; }
    const tel = m.telemetry;
    if (tel.onGround || tel.aglFt < 200) return this.#toast('Autopilot: on the ground use AUTO T/O (Enter), or get above 200 ft');
    if (Math.abs(tel.bank) > 60 || Math.abs(tel.pitch) > 30) return this.#toast('Autopilot: level the aircraft first');
    tel.ias = tel.iasTrue;
    ap.engage(m, tel);
  }

  /** One key for the automatic flights: take off when standing on a runway, otherwise land at the chosen or nearest airport. */
  autoFlight() {
    const m = this.model;
    if (!m || m.crashed) return;
    if (m.telemetry.onGround) this.autoTakeoff(); else this.autoLand();
  }

  autoTakeoff() {
    const m = this.model;
    if (!m || m.crashed) return;
    const tel = m.telemetry;
    if (!tel.onGround) return this.#toast('Automatic take-off works from the runway');
    if (tel.groundSpeed > 40) return this.#toast('Automatic take-off: stop on the runway first');
    if (m.spec.glider && !m.special.has.has('rocket') && !m.special.has.has('booster')) return this.#toast('This aircraft lands only: it is launched or dropped into the air');
    if (!this.autopilot.takeoffReady(m)) return this.#toast('Automatic take-off: line up on a runway first');
    this.autopilot.takeoff(m, this);
  }

  /** Autopilot: fly the route, with its altitudes when it has any. */
  followRoute() {
    const ap = this.autopilot;
    if (!ap.on || !ap.nav) return;
    ap.lat = 'NAV'; ap.appr = false; ap.auto = ap.plan = null;
    if (this.waypoints.hasAltitudes) { ap.vert = 'VNAV'; ap.at = !this.model.spec.glider; this.#toast('Following the route and its altitudes'); } else { if (!['ALT', 'VS', 'FLC'].includes(ap.vert)) { ap.vert = 'ALT'; ap.alt = Math.round(this.model.telemetry.altitudeFt / 100) * 100; } this.#toast(`Following the route: ${ap.nav.name}`); }
  }

  /** Fly to an airport (default: the selected one, else the nearest that is long enough) and land. */
  autoLand(airport = null) {
    const m = this.model;
    if (!m || m.crashed) return;
    if (m.telemetry.onGround) return this.#toast('Automatic landing: get airborne first');
    const list = m.nav?.airports ?? [];
    const long = (a) => Math.max(...a.runways.map((r) => r.length));
    const pick = airport ?? this.landAt ?? [...list].sort((a, b) => Math.hypot(a.x - m.pos.x, a.z - m.pos.z) + (long(a) < m.spec.minRunway ? 1e6 : 0) - Math.hypot(b.x - m.pos.x, b.z - m.pos.z) - (long(b) < m.spec.minRunway ? 1e6 : 0))[0];
    if (!pick || !this.autopilot.land(m, pick)) this.#toast('No airport to land at');
    else if (long(pick) < m.spec.minRunway) this.#toast(`${pick.code}: the runway is short for this aircraft`, 'warn');
  }

  goAround() {
    const m = this.model;
    if (!m || m.crashed || m.telemetry.onGround) return;
    if (!this.autopilot.goAround(m, this)) this.#toast('No go-around without an engine');
  }

  levelOff() {
    const m = this.model;
    if (!m || m.crashed) return;
    if (!this.autopilot.level(m)) this.#toast('Level off: get airborne first');
  }

  /** Work one of the aircraft's special systems (see flight/special.js). Levers take a value 0..1. */
  feature(id, value) {
    const m = this.model;
    if (!m || m.crashed) return;
    const text = m.special.perform(id, m, value);
    if (text) this.#toast(text);
    this.#drainSpecial(m);
  }

  /** The features on the number keys 2 to 7: the first six switches of this aircraft. */
  featureKeys(m = this.model) {
    return m ? m.special.ids.filter((id) => FEATURES[id].kind !== 'lever').slice(0, 6) : [];
  }

  #drainSpecial(m) {
    const ev = m.special.events;
    if (!ev.length) return;
    for (const e of ev) {
      if (e === 'centreThrottle') this.setMaster(0.5);
      else if (this.fxQueue.length < 40) this.fxQueue.push(e);
      if (e === 'unstart') this.#toast('Inlet unstart: spikes and sideslip', 'warn');
      if (e === 'burnout') this.#toast(m.special.boost ? 'Booster burnt out: separate' : 'Engine burnt out', 'warn');
    }
    ev.length = 0;
  }

  toggleAutothrottle() {
    const ap = this.autopilot;
    ap.at = !ap.at;
    if (ap.at) ap.ias = Math.round(this.model.telemetry.iasTrue / 5) * 5;
    this.#toast(ap.at ? `Autothrottle on: ${ap.ias} kt` : 'Autothrottle off');
  }

  /** Throttle from an on-screen slider: all engines, or the selected one in per-engine mode. */
  setThrottle(value) {
    if (this.autopilot.at) { this.autopilot.at = false; this.#toast('Autothrottle off: throttle moved'); }
    this.#setSelected(clamp(value, 0, 1));
  }

  /** Set a flap detent directly (the HUD flap lever uses this). */
  setFlaps(stage) {
    const m = this.model;
    if (!m || m.crashed) return;
    if (!this.systems.manualFlaps) return this.#toast('Flaps are automatic (turn on Manual flaps in Settings)');
    m.controls.flapsStage = clamp(stage, 0, m.spec.flaps.stages.length - 1);
    this.#toast(`Flaps ${m.spec.flaps.stages[m.controls.flapsStage].deg}°`);
  }

  #onPress(action) {
    const m = this.model;
    if (!m || m.crashed || this.blocked) return; // blocked: a replay is running
    const c = m.controls;
    if (action.startsWith('feature_')) {
      const id = this.featureKeys(m)[Number(action.slice(8)) - 1];
      if (id) this.feature(id); else this.#toast('No special system on that key');
      return;
    }
    switch (action) {
      case 'gear':
        if (!m.spec.gear.retractable) return this.#toast('Fixed landing gear');
        if (!this.systems.manualGear) return this.#toast('Gear is automatic (turn on Manual landing gear in Settings)');
        if (m.gear.weightOnWheels && c.gearDown) return this.#toast('Gear locked down: weight on wheels');
        c.gearDown = !c.gearDown;
        this.#toast(c.gearDown ? 'Gear down' : 'Gear up');
        break;
      case 'flaps_down': {
        if (!this.systems.manualFlaps) return this.#toast('Flaps are automatic (turn on Manual flaps in Settings)');
        const max = m.spec.flaps.stages.length - 1;
        c.flapsStage = Math.min(max, c.flapsStage + 1);
        this.#toast(`Flaps ${m.spec.flaps.stages[c.flapsStage].deg}°`);
        break;
      }
      case 'flaps_up':
        if (!this.systems.manualFlaps) return this.#toast('Flaps are automatic (turn on Manual flaps in Settings)');
        c.flapsStage = Math.max(0, c.flapsStage - 1);
        this.#toast(`Flaps ${m.spec.flaps.stages[c.flapsStage].deg}°`);
        break;
      case 'parking_brake':
        c.parkingBrake = !c.parkingBrake;
        this.#toast(c.parkingBrake ? 'Parking brake set' : 'Parking brake released');
        break;
      case 'speedbrake':
        c.speedbrake = !c.speedbrake;
        this.#toast(c.speedbrake ? 'Speedbrake out' : 'Speedbrake in');
        break;
      case 'throttle_idle': this.#setSelected(0); break;
      case 'throttle_full': this.#setSelected(1); break;
      case 'engine_cycle': {
        if (!this.systems.perEngine || m.engines.length < 2) return;
        const n = m.engines.length;
        this.selected = this.selected == null ? 0 : this.selected + 1 >= n ? null : this.selected + 1;
        this.#toast(this.selected == null ? 'Throttle: all engines' : `Throttle: engine ${this.selected + 1}`);
        break;
      }
      case 'engine_all':
        this.selected = null;
        if (this.systems.perEngine) this.#toast('Throttle: all engines');
        break;
      case 'apu_toggle':
        if (!this.systems.fuel) return this.#toast('APU control needs Fuel management and APU (Settings)');
        this.#toast(m.sys.toggleApu() ? 'APU starting' : 'APU off');
        break;
      case 'pitot_heat':
        this.#toast(m.sys.togglePitotHeat() ? 'Pitot heat on' : 'Pitot heat off');
        break;
      case 'engine_shutdown': {
        const i = this.#engineTarget(m);
        if (i == null) return this.#toast('Select an engine first ( [ ] )');
        m.sys.shutdownEngine(m, i);
        this.#toast(`Engine ${i + 1} shut down`);
        break;
      }
      case 'engine_restart': {
        const i = this.#engineTarget(m);
        if (i == null) return this.#toast('Select an engine first ( [ ] )');
        this.#toast(m.sys.restartEngine(m, i) ? `Engine ${i + 1} restart` : `Engine ${i + 1} cannot be restarted`);
        break;
      }
      case 'fire_extinguish': {
        let i = m.sys.fire.findIndex(Boolean);
        if (i < 0) i = this.#engineTarget(m) ?? -1;
        if (i < 0) return this.#toast('No engine fire');
        const result = m.sys.extinguish(m, i);
        this.#toast(result === 'out' ? `Engine ${i + 1} fire is out` : result === 'empty' ? 'Fire bottle empty' : `Engine ${i + 1} still running: shut it down first`);
        break;
      }
      case 'gear_emergency':
        if (!m.spec.gear.retractable) return this.#toast('Fixed landing gear');
        m.sys.emergencyGear();
        this.#toast('Emergency gear extension');
        break;
      case 'fuel_dump':
        if (!this.systems.fuel) return this.#toast('Fuel dump needs Fuel management and APU (Settings)');
        if (!m.sys.dumpRate) return this.#toast('This aircraft cannot dump fuel');
        this.#toast(m.sys.toggleDump(m) ? 'Fuel dump on' : 'Fuel dump off');
        break;
      case 'crossfeed':
        if (!this.systems.fuel) return this.#toast('Crossfeed needs Fuel management and APU (Settings)');
        m.crossfeed = !m.crossfeed;
        this.#toast(m.crossfeed ? 'Fuel crossfeed open' : 'Fuel crossfeed closed');
        break;
      case 'autopilot_toggle': this.toggleAutopilot(); break;
      case 'autothrottle_toggle': this.toggleAutothrottle(); break;
      case 'ap_auto': this.autoFlight(); break;
      case 'ap_go_around': this.goAround(); break;
      case 'ap_level': this.levelOff(); break;
      case 'time_faster': this.time.faster(m, this.autopilot); break;
      case 'time_slower': this.time.slower(m, this.autopilot); break;
      case 'time_normal': this.time.normal(m, this.autopilot); break;
      case 'assist_cycle': {
        const order = ['off', 'light', 'full'];
        const next = order[(order.indexOf(this.settings.get('flightAssist')) + 1) % order.length];
        this.settings.set('flightAssist', next);
        this.#toast(`Flight assist: ${next}`);
        break;
      }
      default: break;
    }
  }

  #setSelected(value) {
    if (!this.systems.perEngine) return this.setMaster(value);
    for (const i of this.#selectedList()) this.levers[i] = value;
    this.master = Math.max(...this.levers);
  }

  /** Flaps follow airspeed: out as the aircraft slows on approach, in as it speeds up after takeoff. */
  #autoFlaps(m, tel, dt) {
    const stages = m.spec.flaps.stages;
    const c = m.controls;
    const sp = m.spec.speeds;
    if (tel.onGround) {
      // Rolling for takeoff: takeoff setting. After a landing, clean up once slow.
      if (m.gear.touchdown) this.landedLatch = true;
      if (this.landedLatch && tel.groundSpeed < 50) c.flapsStage = 0;
      this.approachLatch = false;
      return;
    }
    this.landedLatch = false;
    const landing = m.spec.flaps.landingStage;
    const takeoff = m.spec.flaps.takeoffStage ?? 0;
    // Landing flaps are allowed once the aircraft has started down toward a runway, and stay allowed
    // until it climbs away again (so a level, slow base leg does not flap back and forth).
    if (tel.vsFpm < -250 && tel.aglFt < 4000) this.approachLatch = true;
    else if (tel.vsFpm > 500) this.approachLatch = false;
    const cap = this.approachLatch ? landing : takeoff;
    this.flapTimer = (this.flapTimer ?? 0) + dt;
    let best = 0;
    for (let i = 1; i < stages.length; i++) {
      const limit = Math.min(stages[i].vs * 1.6, sp.vfe) + (c.flapsStage >= i ? 6 : 0); // hysteresis
      if (tel.ias <= limit) best = i;
    }
    const target = Math.min(best, cap);
    // Move one stage at a time, at most every few seconds, like a flap lever being worked.
    if (target !== c.flapsStage && this.flapTimer > 3) {
      c.flapsStage += Math.sign(target - c.flapsStage);
      this.flapTimer = 0;
    }
  }

  /** Gear up after takeoff, down on approach. */
  #autoGear(m, tel) {
    if (!m.spec.gear.retractable) return;
    const c = m.controls;
    if (tel.onGround) { c.gearDown = true; return; }
    const descending = tel.vsFpm < -300 || (this.approachLatch && tel.vsFpm < 100);
    if (c.gearDown && tel.aglFt > 80 && tel.vsFpm > 200 && tel.ias > m.spec.speeds.vr) c.gearDown = false;
    else if (!c.gearDown && ((descending && tel.aglFt < 2000) || (tel.aglFt < 250 && tel.vsFpm < 100 && tel.ias < m.spec.speeds.vapp * 1.4))) c.gearDown = true;
  }

  /** Call once per fixed physics step, before model.step(). */
  update(dt) {
    const m = this.model;
    if (!m) return;
    const { input } = this;
    const pad = input.pad;
    const padOn = pad.connected && input.enabled;
    const c = m.controls;
    m.assist = this.settings.get('flightAssist');
    if (this.time.scale > 1 && (this.watchTimer += dt) > 0.2) { this.watchTimer = 0; this.time.watch(m, this.autopilot); }

    // Keyboard stick: ramp toward the held direction, spring back otherwise.
    const keyAxis = {
      pitch: input.axis('pitch_down', 'pitch_up'),
      roll: input.axis('roll_left', 'roll_right'),
      yaw: input.axis('yaw_left', 'yaw_right'),
    };
    for (const axis of ['pitch', 'roll', 'yaw']) {
      const target = keyAxis[axis] * KEY_LIMIT[axis];
      const rate = target === 0 ? KEY_RETURN : KEY_RATE[axis];
      this.stick[axis] = approach(this.stick[axis], target, rate * dt);
    }

    let pitch = this.stick.pitch;
    let roll = this.stick.roll;
    let yaw = this.stick.yaw;
    if (padOn && pad.active) {
      const invert = this.settings.get('padInvertPitch') ? -1 : 1;
      // Stick pulled back (axis +Y) = pull up; right stick X = rudder.
      if (pad.axes.leftY !== 0) pitch = clamp(pad.axes.leftY * invert, -1, 1);
      if (pad.axes.leftX !== 0) roll = pad.axes.leftX;
      if (pad.axes.rightX !== 0) yaw = pad.axes.rightX;
    }
    const touch = input.touch;
    if (input.enabled && touch.yoke) { // the on-screen yoke: pull back (finger down) = pull up
      const invert = this.settings.get('touchInvertPitch') ? -1 : 1;
      pitch = clamp(touch.pitch * invert, -1, 1);
      roll = clamp(touch.roll, -1, 1);
    }
    if (input.enabled && touch.rudder) yaw = clamp(touch.yaw, -1, 1);
    this.waypoints.update(m);
    // NAV mode follows the route; when it is cleared the aircraft keeps its heading.
    const ap = this.autopilot; ap.nav = this.waypoints.active;
    if (!ap.nav && ap.lat === 'NAV') { ap.lat = 'HDG'; ap.hdg = Math.round(m.telemetry.heading) % 360; if (ap.vert === 'VNAV') { ap.vert = 'ALT'; ap.alt = Math.round(m.telemetry.altitudeFt / 100) * 100; } }
    // The autopilot flies the stick while it is engaged (the pilot's stick only disconnects it).
    this.#drainSpecial(m);
    const apOn = this.autopilot.update(dt, m, this, input);
    const apOut = this.autopilot.out;
    if (apOn) { pitch = apOut.pitch; roll = apOut.roll; if (apOut.yaw != null && Math.abs(yaw) < 0.1) yaw = apOut.yaw; }
    c.pitch = clamp(pitch, -1, 1);
    c.roll = clamp(roll, -1, 1);
    c.yaw = clamp(yaw, -1, 1);
    c.steer = c.yaw;

    // Throttle: keys and triggers adjust the master lever.
    let throttleDelta = input.axis('throttle_down', 'throttle_up') * THROTTLE_RATE * dt;
    if (padOn) throttleDelta += (pad.axes.rt - pad.axes.lt) * THROTTLE_RATE * 1.4 * dt;
    if (throttleDelta !== 0 && this.autopilot.at) { this.autopilot.at = false; this.#toast('Autothrottle off: throttle moved'); }
    if (this.systems.perEngine) {
      if (throttleDelta !== 0) for (const i of this.#selectedList()) this.levers[i] = clamp(this.levers[i] + throttleDelta, 0, 1);
      for (let i = 0; i < c.throttle.length; i++) c.throttle[i] = this.levers[i] ?? this.master;
      this.master = Math.max(...this.levers);
    } else {
      this.master = clamp(this.master + throttleDelta, 0, 1);
      this.levers.fill(this.master);
      c.throttle.fill(this.master);
    }

    // Mixture and propeller levers: manual with the systems on, automatic otherwise.
    if (this.systems.fuel) {
      c.mixture = clamp(c.mixture + input.axis('mixture_lean', 'mixture_rich') * 0.4 * dt, 0, 1);
      c.prop = clamp(c.prop + input.axis('prop_down', 'prop_up') * 0.4 * dt, 0, 1);
    } else {
      c.mixture = Math.min(1, Engine.bestMixture(m.air.sigma) + 0.04);
      c.prop = 1;
    }
    const tel = m.telemetry;
    tel.ias = tel.iasTrue; // automation uses the real airspeed even when the display is wrong
    if (!this.systems.manualFlaps && !this.autopilot.configures) this.#autoFlaps(m, tel, dt);
    if (!this.systems.manualGear && !this.autopilot.configures) this.#autoGear(m, tel);

    // Trim.
    const trim = input.axis('trim_down', 'trim_up');
    if (trim !== 0) c.trim = clamp(c.trim + trim * TRIM_RATE * dt, -1, 1);

    // Brakes, with differential braking from the rudder pedals when the toe brakes are used.
    const both = input.isDown('brakes') || this.uiBrake;
    let left = both || input.isDown('brake_left') ? 1 : 0;
    let right = both || input.isDown('brake_right') ? 1 : 0;
    if (both && Math.abs(c.yaw) > 0.3) {
      if (c.yaw < 0) right = 1 - Math.min(1, (Math.abs(c.yaw) - 0.3) / 0.5);
      else left = 1 - Math.min(1, (Math.abs(c.yaw) - 0.3) / 0.5);
    }
    const apBrake = apOn ? apOut.brake : 0;
    c.brakeLeft = Math.max(left, apBrake);
    c.brakeRight = Math.max(right, apBrake);

    // Analog look for the chase camera.
    const lookInvert = this.settings.get('padInvertLook') ? -1 : 1;
    // Right stick X is the rudder, so the stick only looks up/down. Mouse drag handles looking around.
    this.look.x = 0;
    this.look.y = padOn ? pad.axes.rightY * lookInvert : 0;
  }
}
