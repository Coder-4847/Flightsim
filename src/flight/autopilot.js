import { computeApproach } from '../game/approachGuide.js';
import { isa } from './atmosphere.js';

// A general-purpose autopilot that flies any aircraft in the roster by moving the same stick and
// throttle the pilot uses.
//   lateral:  HDG (heading bug), NAV (the legs of the route, or straight to a chosen airport), HOLD (circles over a point at
//             the end of the route), LOC (localiser, from APPR)
//   vertical: ALT (hold / capture), VS (vertical speed to the altitude), VNAV (the altitudes of the route: climbs at once,
//             comes down 3 degrees in time), GS (glide slope, from APPR)
//   autothrottle holds an indicated airspeed.
//   automatic flights: takeoff() from the runway to the selected altitude, land() from anywhere to a full stop,
//   goAround(), and level() to recover from any attitude. Unpowered types (spec.glider) fly an energy-managed spiral
//   and a steep final instead of a glide slope.
// It disconnects when the pilot moves the stick, on a stall warning, or at the decision height of an
// approach when autoland is off (the pilot lands the aircraft).

const DEG = Math.PI / 180;
const FT = 3.28084;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const angle = (a) => ((a % 360) + 540) % 360 - 180;
const wrap = (a) => ((a % 360) + 360) % 360;
const KT = 0.514444;
const G = 9.81;
const dirOf = (h) => ({ x: Math.sin(h * DEG), z: -Math.cos(h * DEG) });

/** Rockets off for a gliding approach. */
function controlsIdle(model) {
  if (model.special.on.rocket) model.special.on.rocket = false;
}

export class Autopilot {
  constructor() {
    this.on = false;
    this.at = false; // autothrottle
    this.lat = 'HDG';
    this.vert = 'ALT';
    this.appr = false; // approach armed or captured
    this.hdg = 0;
    this.alt = 3000;
    this.vs = 0;
    this.ias = 120;
    this.nav = null; // { x, z, name, from?: start of the leg }
    this.route = null; // the Waypoints object, for VNAV
    this.hold = null; // { x, z, name } circled in HOLD
    this.runway = null; // { airport, endId } the armed approach is for (from the route), or null for the runway ahead
    this.target = null; // { airport, endId } of the captured approach
    this.mach = null; // when set, the autothrottle and climbs hold this Mach number
    this.autoland = true; // approaches continue to a full stop
    this.auto = null; // 'TAKEOFF' | 'LAND' | 'GO-AROUND' | 'LEVEL' while an automatic flight runs
    this.plan = null; // { airport, runway, end, leg } of an automatic landing
    this.out = { pitch: 0, roll: 0, yaw: null, brake: 0 };
    this.message = '';
    this.onEvent = null; // (text, level) => void
    this.acc = 0;
    this.lastIas = null;
    this.decision = 80; // ft AGL where an approach hands back control
  }

  /** The profile of an aircraft: how hard it may bank and climb, and which control law fits. */
  profile(spec) {
    const fbw = spec.fcs?.type === 'fbw';
    const heavy = spec.mass.ref > 15000;
    const fighter = spec.class === 'Fighter';
    const tw = spec.engines.spec.thrust ? (spec.engines.spec.thrust * spec.engines.positions.length) / (spec.mass.ref * 9.81) : 0;
    const fast = tw > 0.45 && !spec.glider; // aircraft with thrust to spare climb much faster
    return {
      fbw, heavy,
      kRollRate: Math.max(0.012, 0.9 / (spec.fcs?.rollRate ?? 90)),
      bankMax: fighter ? 45 : heavy ? 25 : spec.class === 'Business jet' ? 28 : 30,
      vsUp: fighter ? 6000 : fast ? 8000 : heavy ? 2200 : spec.mass.ref > 3500 ? 1800 : 700,
      vsDown: fighter || fast ? 5000 : spec.glider ? 15000 : heavy ? 2500 : 1500,
      pitchMax: fighter ? 18 : heavy ? 12 : 12,
      kRoll: fbw ? 0.06 : heavy ? 0.06 : 0.05,
      // Fly-by-wire pitch: the stick adds load factor (up to nzMax - 1 g one way, 1 - nzMin the other), and 1 g of extra
      // load changes the vertical speed by about 9.81 m/s per second, so size the gain for a ~2.5 s vertical-speed time constant.
      kVsUp: 1 / (2.5 * 9.81 * 196.85 * Math.max((spec.fcs?.nzMax ?? 9) - 1, 1)),
      kVsDown: 1 / (2.5 * 9.81 * 196.85 * Math.max(1 - (spec.fcs?.nzMin ?? -3), 1)),
      // Upgraded aircraft (progress/tuning.js) respond more strongly to the same stick or throttle: scale the gains back.
      kNz: 1 / Math.max((spec.fcs?.nzMax ?? 9) - 1, 1),
      thrustK: 1 / (spec.tuneRatio?.thrust ?? 1),
      controlK: 1 / (spec.tuneRatio?.control ?? 1),
    };
  }

  /** Switch on, capturing the current heading, altitude and speed. */
  engage(model, tel) {
    this.on = true;
    this.auto = null;
    this.plan = null;
    this.mach = null;
    this.phase = null;
    this.hdg = Math.round(tel.heading) % 360;
    this.alt = Math.round(tel.altitudeFt / 100) * 100;
    this.vs = 0;
    this.ias = Math.round(tel.iasTrue / 5) * 5;
    this.lat = 'HDG';
    this.vert = 'ALT';
    this.appr = false;
    this.runway = null;
    this.hold = null;
    this.descending = false;
    this.lastIas = tel.iasTrue;
    this.vsInt = 0; this.gliding = false; this.out.brake = 0; this.out.yaw = null; this.climbIas = this.glideIas = null;
    this.#note('Autopilot engaged', 'info');
  }

  disengage(reason = 'Autopilot disconnected', level = 'info') {
    if (!this.on) return;
    this.on = false;
    this.appr = false;
    this.target = null;
    this.auto = null;
    this.plan = null;
    this.phase = null;
    this.out.pitch = this.out.roll = this.out.brake = 0;
    this.out.yaw = null;
    this.vsInt = 0;
    this.#note(reason, level);
  }

  #note(text, level) {
    this.message = text;
    this.onEvent?.(text, level);
  }

  setVertical(mode, model, tel) {
    this.vert = mode;
    if (mode === 'VS') this.vs = Math.round(tel.vsFpm / 100) * 100;
    if (mode === 'ALT') this.alt = Math.round(tel.altitudeFt / 100) * 100;
  }

  /** Automatic take-off from the runway the aircraft stands on, climbing to the selected altitude. */
  takeoff(model, controls) {
    const tel = model.telemetry;
    if (model.crashed || !tel.onGround) return false;
    const elevFt = tel.altitudeFt;
    const want = this.alt > elevFt + 1000 ? this.alt : Math.round((elevFt + 5000) / 100) * 100;
    this.engage(model, tel);
    this.alt = want;
    this.auto = 'TAKEOFF';
    this.lat = 'RWY'; this.vert = 'TO';
    this.line = this.#runwayUnder(model) ?? { x: model.pos.x, z: model.pos.z, heading: tel.heading };
    this.hdg = Math.round(this.line.heading) % 360;
    this.at = false;
    const c = model.controls;
    c.parkingBrake = false;
    c.speedbrake = false;
    c.flapsStage = model.spec.flaps.takeoffStage ?? 0;
    model.special.on.reverse = model.special.on.beta = false;
    if (model.special.has.has('rocket') && !model.special.on.rocket) model.special.perform('rocket', model);
    if (model.special.has.has('booster')) model.special.perform('booster', model);
    if (model.special.has.has('autoNacelle')) { model.special.on.autoNacelle = true; model.special.on.hover = false; }
    controls.setMaster(1);
    this.#note('Automatic take-off: hands off the stick', 'info');
    return true;
  }

  /** True when the aircraft stands on a runway and points along it. */
  takeoffReady(model) { return !!this.#runwayUnder(model); }

  #runwayUnder(model) {
    const tel = model.telemetry;
    for (const ap of model.nav?.airports ?? []) {
      for (const rw of ap.runways) for (const end of rw.ends) {
        const d = dirOf(end.heading);
        const dx = model.pos.x - end.threshold.x; const dz = model.pos.z - end.threshold.z;
        const along = dx * d.x + dz * d.z; const lateral = -dx * d.z + dz * d.x;
        if (along > -300 && along < 5000 && Math.abs(lateral) < 60 && Math.abs(angle(tel.heading - end.heading)) < 20) return { x: end.threshold.x, z: end.threshold.z, heading: end.heading };
      }
    }
    return null;
  }

  /** Fly to an airport and land: picks the runway end that suits the position and the wind (or takes `endId`). */
  land(model, airport, endId = null) {
    const tel = model.telemetry;
    if (model.crashed || tel.onGround || !airport) return false;
    let best = null;
    const w = model.world.wind ? model.world.wind(model.pos, model.time, { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; } }) : null;
    for (const rw of airport.runways) for (const end of rw.ends) {
      if (endId && end.id !== endId) continue;
      const d = dirOf(end.heading);
      const dx = end.threshold.x - d.x * 12000 - model.pos.x; const dz = end.threshold.z - d.z * 12000 - model.pos.z;
      const tail = w ? (w.x * d.x + w.z * d.z) : 0; // + = tailwind
      const score = Math.hypot(dx, dz) + Math.max(0, tail) * 4000 + (end.ils ? 0 : 1500) + (rw.length < model.spec.minRunway ? 15000 : 0);
      if (!best || score < best.score) best = { airport, runway: rw, end, score };
    }
    if (!best) return false;
    const at = this.at;
    if (!this.on) this.engage(model, tel);
    this.auto = 'LAND';
    this.plan = { ...best, leg: 'TRANSIT' };
    this.appr = false;
    this.target = { airport, endId: best.end.id };
    this.lat = 'RTE'; this.vert = 'RTE';
    this.at = true; void at;
    this.mach = null;
    this.#note(`Autoland: ${airport.code ?? airport.name} runway ${best.end.id}`, 'info');
    return true;
  }

  goAround(model, controls) {
    const tel = model.telemetry;
    if (model.crashed || model.spec.glider) return false;
    const heading = this.plan?.end.heading ?? (this.lat === 'LOC' && this.lastGuide ? this.lastGuide.end.heading : tel.heading);
    this.engage(model, tel);
    this.auto = 'GO-AROUND';
    this.lat = 'HDG'; this.hdg = Math.round(heading) % 360;
    this.vert = 'TO';
    this.at = false;
    this.alt = Math.ceil((tel.altitudeFt - tel.aglFt + 3000) / 100) * 100;
    if (this.alt < tel.altitudeFt + 500) this.alt = Math.ceil((tel.altitudeFt + 1500) / 100) * 100;
    model.controls.speedbrake = false;
    model.controls.flapsStage = Math.min(model.controls.flapsStage, model.spec.flaps.takeoffStage ?? 0);
    controls.setMaster(1);
    this.#note('Go-around: full power, climbing away', 'info');
    return true;
  }

  /** Roll upright and level off from any attitude, then hold heading and altitude. */
  level(model) {
    const tel = model.telemetry;
    if (model.crashed || tel.onGround) return false;
    this.engage(model, tel);
    this.auto = 'LEVEL';
    this.lat = 'LVL'; this.vert = 'LVL';
    this.#note('Levelling the wings', 'info');
    return true;
  }

  /** True while the autopilot works the gear and flaps itself. */
  get configures() { return this.on && (this.auto === 'TAKEOFF' || this.auto === 'LAND' || this.auto === 'GO-AROUND'); }

  /** Arm or cancel the approach mode. */
  toggleApproach() {
    this.appr = !this.appr;
    this.runway = null;
    if (!this.appr && (this.lat === 'LOC' || this.vert === 'GS')) { this.lat = 'HDG'; this.vert = 'ALT'; this.target = null; }
    this.#note(this.appr ? 'Approach armed: it captures the localiser and glide slope' : 'Approach cancelled', 'info');
  }

  /** The route reached the approach: arm it for that runway. */
  armApproach(target, model) {
    this.appr = true; this.runway = target;
    if (this.at) { this.mach = null; this.ias = Math.round((model.spec.speeds.vapp * 1.35) / 5) * 5; }
    this.#note(`Approach armed: runway ${target.endId}`, 'info');
  }

  /** The end of the route: circle there until told otherwise. */
  holdAt(point) {
    this.lat = 'HOLD'; this.hold = { ...point, side: 0 };
    this.#note(`End of route: holding over ${point.name}`, 'info');
  }

  /** The next altitude on the route and how to get there: { alt, vs } in feet and feet per minute. */
  #vnav(model, tel, prof) {
    const list = this.route?.list ?? []; let dist = 0; let x = model.pos.x; let z = model.pos.z; const gs = Math.max(Math.hypot(model.vel.x, model.vel.z), 25); let goal = null;
    for (const w of list) {
      dist += Math.hypot(w.x - x, w.z - z); x = w.x; z = w.z;
      if (w.alt == null || w.kind === 'runway') continue;
      const diff = w.alt - tel.altitudeFt;
      goal = { alt: w.alt, diff, slope: Math.atan2(-diff / FT, Math.max(dist - 600, 200)) / DEG }; // + = down
      break;
    }
    if (!goal) return { alt: this.alt, vs: null };
    if (goal.diff > 100) return { alt: goal.alt, vs: prof.vsUp };
    if (goal.diff < -100) {
      this.descending = goal.slope > 2.6 || (this.descending && goal.slope > 1.2);
      return this.descending ? { alt: goal.alt, vs: -gs * Math.tan(clamp(goal.slope, 1, 6) * DEG) * 196.85 } : { alt: Math.round(tel.altitudeFt / 100) * 100, vs: 0, wait: true };
    }
    this.descending = false;
    return { alt: goal.alt, vs: null };
  }

  /** Call every physics step. Runs its control loops at 20 Hz and holds the output in between. */
  update(dt, model, controls, input) {
    if (!this.on || model.crashed) return false;
    const tel = model.telemetry;
    const spec = model.spec;
    const prof = this.profile(spec);
    // The inner loops run every physics step (rate damping needs it); guidance and automation run at 20 Hz.
    this.acc += dt;
    if (this.acc < 0.05) { if (!(this.phase === 'ROLLOUT' || (this.auto === 'TAKEOFF' && tel.onGround))) this.#inner(prof, tel, dt); return true; }
    const step = this.acc;
    this.acc = 0;

    // Disconnect rules.
    if (Math.abs(controls.stick.pitch) > 0.3 || Math.abs(controls.stick.roll) > 0.3) { this.disengage('Autopilot disconnected: stick moved', 'info'); return false; }
    if (input?.pad?.connected && input.pad.active && (Math.abs(input.pad.axes.leftX) > 0.4 || Math.abs(input.pad.axes.leftY) > 0.4)) { this.disengage('Autopilot disconnected: stick moved', 'info'); return false; }
    if (input?.touch && (input.touch.yoke && (Math.abs(input.touch.pitch) > 0.3 || Math.abs(input.touch.roll) > 0.3))) { this.disengage('Autopilot disconnected: stick moved', 'info'); return false; }
    if (this.auto === 'TAKEOFF' && tel.onGround) return this.#takeoffRoll(step, model, controls, tel, prof);
    if (this.phase === 'ROLLOUT') return this.#rollout(step, model, controls, tel);
    if ((tel.stallWarning || tel.stalled) && this.auto !== 'LEVEL' && this.phase !== 'FLARE' && !(this.auto && tel.aglFt < 400 && !tel.stalled)) { this.disengage('Autopilot disconnected: stall warning', 'warn'); return false; }
    // A gust can set the wheels down before the round-out begins: that is a landing too.
    if (tel.onGround && this.vert === 'GS' && this.autoland && this.target && !this.phase) {
      const e = this.target.airport.runways.flatMap((r) => r.ends).find((x) => x.id === this.target.endId);
      if (e) { this.phase = 'FLARE'; this.line = { x: e.threshold.x, z: e.threshold.z, heading: e.heading }; }
    }
    if (tel.onGround && this.phase === 'FLARE') { this.phase = 'ROLLOUT'; this.#note('Touchdown: rolling out', 'info'); return this.#rollout(step, model, controls, tel); }
    if (tel.onGround && tel.groundSpeed > 20) { this.disengage('Autopilot off: on the ground', 'info'); return false; }
    if (!tel.powered && spec.cockpit.panel !== 'steam') { /* fly on: the autopilot is electro-mechanical here */ }
    if (model.assist === 'off') model.assist = 'light'; // the autopilot needs rate damping and turn coordination

    // ---- approach logic ----
    let guide = null;
    // Once captured the autopilot stays on its own runway, however the aircraft is aligned later.
    if (this.appr || this.lat === 'LOC' || this.auto === 'LAND') guide = computeApproach(model, model.nav.airports, this.lat === 'LOC' || this.auto === 'LAND' ? this.target : this.runway, tel);
    if (this.auto === 'LAND') this.#landing(model, controls, tel, prof, guide, step);
    if (this.appr && guide && this.lat !== 'LOC' && guide.distM < 28000 && Math.abs(guide.locDeg) < 3.5 && guide.headingDiff < 60) {
      this.lat = 'LOC';
      this.target = { airport: guide.airport, endId: guide.end.id };
      this.#note(`Localiser captured: runway ${guide.end.id}`, 'info');
    }
    if (this.lat === 'LOC' && !guide) { this.lat = 'HDG'; this.hdg = Math.round(tel.heading); this.appr = false; this.#note('Localiser lost', 'warn'); }
    // On a route the approach begins at its first fix: be down to a speed that can make the turn there.
    const next = this.lat === 'NAV' ? this.route?.active : null;
    if (next?.approach && next.kind !== 'runway' && this.at && !this.slowed) {
      const slow = Math.round((spec.speeds.vapp * 1.35) / 5) * 5; const gs = Math.max(model.air.tas, 25); const decel = prof.heavy ? 0.45 : 0.7; const vEnd = (slow / Math.max(tel.iasTrue, 1)) * gs;
      const need = Math.max(0, (gs * gs - vEnd * vEnd) / (2 * decel)) + this.route.lead(model) + 1500;
      if (Math.hypot(next.x - model.pos.x, next.z - model.pos.z) < need) { this.slowed = true; if (slow < this.ias || this.mach) { this.mach = null; this.ias = slow; this.#note(`Slowing to ${slow} kt for the approach`, 'info'); } }
    }
    if (!next?.approach) this.slowed = false;
    // Too high on the localiser: go down to meet the glide path from above, or go around when it is too late for that.
    this.above = this.lat === 'LOC' && this.appr && this.vert !== 'GS' && !!guide && guide.gsDots >= 1 && guide.distM < 25000;
    if (this.above && this.autoland && this.runway && guide.distM < 3500) { this.#note('Too high for the approach: going around', 'warn'); this.goAround(model, controls); return true; }
    if (this.lat === 'LOC' && this.vert !== 'GS' && guide && guide.gsDots < 1.0 && guide.gsDots > -1.5 && guide.distM < 25000) {
      this.vert = 'GS';
      this.#note('Glide slope captured', 'info');
    }
    if (this.vert === 'GS' && (!guide || guide.distM > 30000)) { this.vert = 'ALT'; this.alt = Math.round(tel.altitudeFt / 100) * 100; }
    this.lastGuide = guide;
    if (this.vert === 'GS' && this.autoland && this.phase !== 'FLARE') {
      // Flare where a 4-second exponential round-out meets the present sink rate.
      const h = Math.max(0, model.agl - model.gear.height);
      const tau = this.flareTau = prof.heavy ? 4.6 : 4;
      if (h < 30 && h / tau + 0.45 < -model.vel.y) { this.phase = 'FLARE'; this.line = { x: guide.end.threshold.x, z: guide.end.threshold.z, heading: guide.end.heading }; }
    }
    if (this.vert === 'GS' && !this.autoland && tel.aglFt < this.decision) {
      this.disengage('Autopilot disconnected at decision height: land the aircraft', 'warn');
      return false;
    }

    // ---- lateral ----
    let hdgT = this.hdg;
    if (this.lat === 'NAV' && this.nav) {
      const dx = this.nav.x - model.pos.x;
      const dz = this.nav.z - model.pos.z;
      const dist = Math.hypot(dx, dz);
      hdgT = (Math.atan2(dx, -dz) / DEG + 360) % 360;
      const f = this.route?.active === this.nav ? this.route.from : null;
      if (f) { // stay on the line between the two waypoints, not just pointed at the next one
        const lx = this.nav.x - f.x; const lz = this.nav.z - f.z; const leg = Math.hypot(lx, lz);
        if (leg > 1500 && dist > 1200) {
          const course = Math.atan2(lx, -lz) / DEG; const off = (-(model.pos.x - f.x) * lz + (model.pos.z - f.z) * lx) / leg; // + = right of the line
          const ahead = clamp(model.air.tas * 14, 700, 6000);
          if (Math.abs(off) < dist * 1.2) hdgT = wrap(course - clamp(Math.atan2(off, ahead) / DEG, -45, 45));
        }
      }
      if (!f && dist < 700) this.holdAt(this.nav);
    } else if (this.lat === 'HOLD' && this.hold) {
      // Circle: aim along the tangent, corrected towards the radius of a comfortable turn.
      const dx = model.pos.x - this.hold.x; const dz = model.pos.z - this.hold.z; const r = Math.max(Math.hypot(dx, dz), 1);
      const R = Math.max(1200, (model.air.tas ** 2) / (G * Math.tan(Math.min(prof.bankMax, 22) * DEG)) * 1.15);
      if (!this.hold.side) this.hold.side = Math.sign(dx * model.vel.z - dz * model.vel.x) || 1; // + = clockwise seen from above
      const out = Math.atan2(dx, -dz) / DEG;
      hdgT = wrap(out + this.hold.side * (90 + clamp(((r - R) / R) * 70, -70, 80)));
      this.holdBank = r < R * 1.6 ? (this.hold.side * Math.atan(model.air.tas ** 2 / (G * R))) / DEG : 0;
    } else if (this.lat === 'LOC' && guide) {
      hdgT = guide.end.heading - clamp(guide.lateral * 0.03, -30, 30);
    }
    else if (this.lat === 'RTE') hdgT = this.rteHdg;
    if (this.phase === 'FLARE') hdgT = this.line.heading - clamp(this.#cross(model) * (spec.glider ? 0.07 : 0.25), -8, 8);
    // Steer the ground track, not the nose, so wind does not push the aircraft off the line.
    const track = tel.groundSpeed > 30 ? wrap(Math.atan2(model.vel.x, -model.vel.z) / DEG) : tel.heading;
    const err = angle(hdgT - (Math.abs(angle(track - tel.heading)) < 30 ? track : tel.heading));
    const bankMax = this.phase === 'FLARE' ? 6 : this.lat === 'LOC' && tel.aglFt < 600 ? 12 : this.lat === 'RTE' && this.rteBank ? this.rteBank : prof.bankMax;
    // The faster the aircraft, the more bank a heading change needs.
    this.bankT = clamp(err * Math.max(1, model.air.tas / (this.plan?.leg === 'FINAL' ? (spec.glider ? 28 : 50) : 170)), -bankMax, bankMax);
    if (this.lat === 'RTE' && this.ffBank) this.bankT = clamp(this.ffBank + err * 1.2, -bankMax, bankMax);
    if (this.lat === 'HOLD' && this.holdBank) this.bankT = clamp(this.holdBank + err * 0.9, -bankMax, bankMax);
    if (this.lat === 'LVL') this.bankT = 0;
    this.out.yaw = null;
    if (this.phase === 'FLARE' && model.agl - model.gear.height < 5) this.out.yaw = clamp(angle(this.line.heading - tel.heading) * 0.06, -0.5, 0.5);

    // ---- vertical ----
    const alt = tel.altitudeFt;
    let vsT;
    const altErr = this.alt - alt;
    if (this.vert === 'GS' && guide) {
      const gsFpm = -tel.groundSpeed * 0.514444 * 0.0524 / 0.00508; // sink for a 3 degree path
      const wantAlt = (guide.airport.elevation + 12 + Math.max(0, guide.distM) * Math.tan(3 * DEG)) * FT;
      vsT = clamp(gsFpm + (wantAlt - alt) * 3, -1500, 600); // close a height error in about 20 s
    } else if (this.above) {
      vsT = -Math.max(tel.groundSpeed * 0.514444 * Math.tan(clamp(guide.gsAngle + 1.2, 4, 7) * DEG) * 196.85, 500);
    } else if (this.vert === 'TO') {
      vsT = this.#climb(model, controls, tel, prof);
    } else if (this.vert === 'FLC') {
      vsT = altErr > 0 ? this.#speedClimb(model, tel, prof) : -prof.vsDown * 0.6;
      if (Math.abs(altErr) < Math.max(100, Math.abs(tel.vsFpm) * 0.12)) { this.vert = 'ALT'; this.#note(`Altitude capture ${this.alt} ft`, 'info'); }
    } else if (this.vert === 'VNAV') {
      const v = this.#vnav(model, tel, prof);
      this.alt = v.alt;
      if (v.vs == null) { const d = v.alt - alt; vsT = clamp(d * 0.9, -prof.vsDown, prof.vsUp) * (Math.abs(d) < 120 ? Math.max(0.15, Math.abs(d) / 120) : 1); }
      else if (v.vs > 0) vsT = Math.min(v.vs, Math.max(300, (v.alt - alt) * 3)) * clamp((tel.iasTrue - spec.speeds.vapp * 1.1) / 15, 0.1, 1);
      else vsT = Math.max(v.vs, -prof.vsDown * 1.3);
      if (!this.route?.list.some((w) => w.alt != null && w.kind !== 'runway')) { this.vert = 'ALT'; this.alt = Math.round(alt / 100) * 100; }
    } else if (this.vert === 'RTE') {
      vsT = this.rteVs;
    } else if (this.vert === 'LVL') {
      vsT = 0;
      if (Math.abs(tel.bank) < 5 && Math.abs(tel.vsFpm) < 400) { this.engageHold(tel); }
    } else if (this.vert === 'VS') {
      vsT = clamp(this.vs, -prof.vsDown, prof.vsUp);
      const lead = Math.abs(vsT) * 0.12;
      if ((vsT > 0 && altErr < lead + 50) || (vsT < 0 && altErr > -lead - 50)) { this.vert = 'ALT'; this.#note(`Altitude capture ${this.alt} ft`, 'info'); }
    } else {
      vsT = clamp(altErr * 0.9, -prof.vsDown, prof.vsUp);
      if (Math.abs(altErr) < 120) vsT *= Math.max(0.15, Math.abs(altErr) / 120);
    }
    // Never climb into a stall: ease off when the airspeed is within 25% of the clean stall speed.
    const vsClean = spec.flaps.stages[0].vs;
    if (this.phase === 'FLARE') vsT = -(Math.max(0, model.agl - model.gear.height) / (this.flareTau ?? 3.6) + 0.45) * 196.85;
    else if (this.vert !== 'TO' && this.vert !== 'LVL' && !this.gliding && model.engines.every((e) => e.thrust <= 1 || !e.running) && !(model.special.boost?.burning)) vsT = Math.min(vsT, this.#glideVs(spec.glider?.speed ?? spec.speeds.vy ?? vsClean * 1.5, tel, step));
    if (this.vert !== 'TO' && this.phase !== 'FLARE' && vsT > 0 && tel.iasTrue < vsClean * 1.25) vsT = Math.min(vsT, Math.max(0, (tel.iasTrue - vsClean * 1.1) * 40));
    this.vsT = vsT;
    this.#inner(prof, tel, dt);
    // Trim away a steady stick force, as a real autopilot does (conventional controls only).
    if (!prof.fbw && this.phase !== 'FLARE') model.controls.trim = clamp(model.controls.trim + this.out.pitch * 0.09 * step, -0.9, 0.9);

    // ---- autothrottle ----
    if (this.at) {
      let iasT = this.mach ? this.#machToIas(this.mach, model) : this.ias;
      if (this.auto === 'LAND') iasT = this.lat === 'RTE' ? this.rteIas : spec.speeds.vapp * 1.3;
      if (this.vert === 'FLC' && altErr > 0) iasT = 9999;
      if (this.vert === 'GS' && guide) iasT = spec.speeds.vapp + 5 + clamp((guide.distM - 5000) / 1000, 0, 6) * spec.speeds.vapp * 0.04;
      // Throttle rate per second: proportional to the speed error, damped by the acceleration.
      const accel = (tel.iasTrue - (this.lastIas ?? tel.iasTrue)) / step;
      const rate = clamp((iasT - tel.iasTrue) * (prof.heavy ? 0.018 : 0.03) - accel * (prof.heavy ? 0.06 : 0.12), -0.3, 0.3) * prof.thrustK;
      this.lastIas = tel.iasTrue;
      const cap = this.mach || this.vert === 'FLC' || this.ias > spec.speeds.cruise ? 1 : prof.fbw ? 0.85 : 1;
      let target = clamp(controls.master + rate * step, 0, cap);
      if (this.phase === 'FLARE') target = clamp(controls.master - (prof.fbw && !spec.aero.vortex ? 0.24 : 0.1) * step, 0, 1);
      controls.setMaster(target);
    }
    return true;
  }

  engageHold(tel) {
    this.auto = null;
    this.lat = 'HDG'; this.vert = 'ALT';
    this.hdg = Math.round(tel.heading) % 360;
    this.alt = Math.round(tel.altitudeFt / 100) * 100;
  }

  #machToIas(mach, model) {
    const a = isa(model.pos.y);
    return (mach * a.speedOfSound * Math.sqrt(a.sigma)) / KT;
  }

  /** Distance to the right of the stored runway line, m. */
  #cross(model) {
    const d = dirOf(this.line.heading);
    return -(model.pos.x - this.line.x) * d.z + (model.pos.z - this.line.z) * d.x;
  }

  /** Steer down the stored line on the ground: returns the rudder/nosewheel command. */
  #steer(model, tel) {
    const want = this.line.heading - clamp(this.#cross(model) * 0.6, -12, 12);
    return clamp(angle(want - tel.heading) * 0.07 + (tel.yawRate ?? 0) * -0.02, -0.7, 0.7);
  }

  #takeoffRoll(step, model, controls, tel, prof) {
    const { spec } = model;
    controls.setMaster(1);
    this.out.brake = 0;
    this.out.yaw = this.#steer(model, tel);
    this.out.roll = clamp(-tel.bank * 0.02, -0.3, 0.3);
    const vtol = model.special.tilt > 0.5;
    this.out.pitch = tel.iasTrue > spec.speeds.vr && !vtol ? clamp(((prof.fbw ? 12 : 10) - tel.pitch) * 0.12, -0.2, prof.fbw ? 1 : 0.7) : 0;
    void step;
    return true;
  }

  /** Initial climb after take-off or go-around: gear and flaps away, then speed-controlled climb to the altitude. */
  #climb(model, controls, tel) {
    const { spec } = model;
    const c = model.controls;
    const prof = this.profile(spec);
    if (model.special.has.has('nose')) model.special.sel.nose = tel.iasTrue > 270 ? 0 : 1;
    if (model.special.has.has('fuelTrim')) model.special.on.fuelTrim = tel.mach > 0.95;
    // Full power, less whatever would push it past the climb speed.
    const vT = spec.speeds.climb ?? spec.speeds.vy;
    const top = tel.aglFt > 1500 && prof.fbw && spec.class !== 'Airliner' && !(spec.speeds.climbMach > 1) && !spec.glider ? 0.85 : 1;
    controls.setMaster(clamp(controls.master + (tel.iasTrue > vT + (spec.glider ? 50 : 12) ? -0.012 : 0.012), tel.aglFt < 400 && !spec.glider ? 1 : 0.25, tel.aglFt < 400 ? 1 : top));
    if (tel.aglFt > 60 && tel.vsFpm > 100 && spec.gear.retractable) c.gearDown = false;
    if (tel.aglFt > 400) {
      const next = c.flapsStage - 1;
      if (next >= 0 && tel.iasTrue > spec.flaps.stages[next].vs * 1.3) c.flapsStage = next;
    }
    const altErr = this.alt - tel.altitudeFt;
    if (altErr < Math.max(100, tel.vsFpm * 0.12)) {
      this.vert = 'ALT'; this.auto = null;
      this.at = !spec.glider; this.ias = Math.round(Math.min(tel.iasTrue + 20, spec.speeds.cruise) / 5) * 5;
      if (spec.speeds.climbMach > 1 && tel.mach > 1) this.mach = Math.round(tel.mach * 20) / 20;
      this.lat = this.lat === 'RWY' ? 'HDG' : this.lat;
      if (this.lat === 'NAV' && this.route?.hasAltitudes) this.vert = 'VNAV';
      this.#note(`Climb complete: holding ${this.alt} ft`, 'info');
      return 0;
    }
    if (tel.aglFt > 500 && this.lat === 'RWY') this.lat = this.route?.active && this.nav ? 'NAV' : 'HDG'; // a route is waiting: follow it
    // Straight after lift-off hold a gentle climb; then trade height for the climb speed.
    if (tel.aglFt < 400) return clamp(300 + (tel.iasTrue - spec.speeds.vr) * 60, 300, spec.glider ? 20000 : Math.min(prof.vsUp, 2500));
    return this.#speedClimb(model, tel, prof);
  }

  /** Vertical speed that holds the climb speed (or the climb Mach number, whichever is slower) at the present power. */
  #speedClimb(model, tel, prof) {
    const sp = model.spec.speeds;
    const flaps = model.controls.flapsStage;
    let iasT = this.mach ? this.#machToIas(this.mach, model) : sp.climb ?? sp.vy;
    if (sp.climbMach && !this.mach) iasT = Math.min(iasT, this.#machToIas(sp.climbMach, model));
    if (flaps > 0) iasT = Math.min(iasT, sp.vfe - 15);
    const accel = clamp((tel.iasTrue - (this.climbIas ?? tel.iasTrue)) / 0.05, -10, 10);
    this.climbIas = tel.iasTrue;
    this.accF = (this.accF ?? 0) * 0.95 + accel * 0.05;
    const top = Math.min(model.spec.glider ? 1e5 : Math.max(prof.vsUp, sp.climbMach > 1 ? 14000 : 0), model.air.tas * 196.85 * 0.85); // at most about 58 degrees up
    const want = tel.vsFpm + ((tel.iasTrue - iasT) * 14 + this.accF * 120) * clamp(tel.tas / 200, 0.5, 2.5);
    return clamp(want, tel.iasTrue < iasT * 0.8 ? 0 : 200, top);
  }

  /** Vertical speed that holds an airspeed without power. */
  #glideVs(iasT, tel, step) {
    const accel = clamp((tel.iasTrue - (this.glideIas ?? tel.iasTrue)) / step, -12, 12);
    this.glideIas = tel.iasTrue;
    this.accG = (this.accG ?? 0) * 0.9 + accel * 0.1;
    return clamp(tel.vsFpm + (tel.iasTrue - iasT) * 40 + this.accG * 220, -26000, 3000);
  }

  #rollout(step, model, controls, tel) {
    const c = model.controls;
    controls.setMaster(0);
    this.out.roll = 0;
    this.out.pitch = tel.pitch > 1.5 ? -0.12 : -0.05;
    this.out.yaw = this.#steer(model, tel);
    if (!c.speedbrake) c.speedbrake = true;
    const sp = model.special;
    if (tel.groundSpeed > 65 && sp.has.has('chute') && sp.chuteState === 0 && tel.pitch < 4 && tel.iasTrue < 230) sp.perform('chute', model);
    if (tel.groundSpeed < 50 && sp.chuteState === 1) sp.perform('chute', model);
    this.out.brake = tel.pitch < 3 || tel.groundSpeed < 100 ? 0.75 : 0;
    if (tel.groundSpeed < 4) {
      c.parkingBrake = true;
      c.speedbrake = false;
      c.flapsStage = 0;
      this.disengage('Landed and stopped: parking brake set', 'info');
      return false;
    }
    void step;
    return true;
  }

  // ---- automatic landing -------------------------------------------------------------------------------------

  /** Gear and flaps for the approach by speed and distance. */
  #configure(model, tel, near) {
    const { spec } = model;
    const c = model.controls;
    const sp = spec.speeds;
    if (model.special.has.has('nose')) model.special.sel.nose = near ? 2 : tel.iasTrue < 280 && tel.mach < 0.9 ? 1 : 0;
    if (model.special.has.has('fuelTrim')) model.special.on.fuelTrim = tel.mach > 1;
    if (model.special.finOn && near) model.special.perform('ventral', model);
    const { stages, landingStage } = spec.flaps;
    let want = 0;
    for (let i = 1; i <= landingStage; i++) if (tel.iasTrue < Math.min(stages[i].vs * 1.65, sp.vfe - 5)) want = i;
    want = near ? want : Math.min(want, spec.flaps.takeoffStage ?? 0);
    this.flapWait = (this.flapWait ?? 0) + 0.05;
    if (want > c.flapsStage && this.flapWait > 4) { c.flapsStage++; this.flapWait = 0; }
    if (near && spec.gear.retractable && tel.iasTrue < sp.vfe * 1.15) c.gearDown = true;
  }

  #landing(model, controls, tel, prof, guide, step) {
    const p = this.plan;
    const { spec } = model;
    if (spec.glider || model.engines.every((e) => e.failed)) return this.#glideLanding(model, tel, step);
    const d = dirOf(p.end.heading);
    const dx = model.pos.x - p.end.threshold.x; const dz = model.pos.z - p.end.threshold.z;
    const along = dx * d.x + dz * d.z; const lateral = -dx * d.z + dz * d.x;
    const vapp = spec.speeds.vapp;
    const turn = (model.air.tas ** 2) / (G * Math.tan(prof.bankMax * DEG)); // radius of turn, m
    const D = clamp(vapp * 75, 6500, 13000); // where the glide slope is met
    const hInt = p.airport.elevation + D * Math.tan(3 * DEG) * 0.9; // intercept height, m
    if (this.lat === 'LOC') { // established: the approach modes fly, this sets gear and flaps
      this.#configure(model, tel, this.vert === 'GS' || -along < D);
      if (this.vert !== 'GS') this.alt = hInt * FT;
      if (this.vert === 'GS' && tel.aglFt > 400 && Math.abs(tel.iasTrue - vapp) > 25 && -along < 2500) this.goAround(model, controls);
      return;
    }
    this.#configure(model, tel, false);
    const point = (al, la) => ({ x: p.end.threshold.x + d.x * al - d.z * la, z: p.end.threshold.z + d.z * al + d.x * la });
    const side = (p.side ??= Math.sign(lateral) || 1);
    const off = Math.max(4000, turn * 2.1);
    const tooHigh = model.pos.y > hInt + 350;
    if (p.leg === 'TRANSIT' && along < -(D + 1500) && Math.abs(lateral) < (-along - D) * 0.9 + 800 && !tooHigh && Math.abs(angle(tel.heading - p.end.heading)) < 100) p.leg = 'INTERCEPT';
    let to;
    if (p.leg === 'TRANSIT') {
      to = point(-(D + 2500 + turn), side * off);
      if (Math.hypot(to.x - model.pos.x, to.z - model.pos.z) < Math.max(1200, turn * 0.7) && !tooHigh) p.leg = 'INTERCEPT';
    }
    if (p.leg === 'INTERCEPT') {
      // Aim at the centreline ahead so the line is met at about 35 degrees.
      const aim = Math.min(along + Math.max(1.4 * Math.abs(lateral), turn * 0.8), -D * 0.8);
      to = point(aim, 0);
      if (along > -D * 0.75) { p.leg = 'TRANSIT'; p.side = Math.sign(lateral) || 1; }
      const ld = guide?.locDeg ?? 99;
      if (guide && (Math.abs(ld) < 2.5 || Math.abs(lateral) < turn * (1 - Math.cos(Math.min(90, guide.headingDiff) * DEG)) * 1.15 + 60) && guide.headingDiff < 75) {
        this.lat = 'LOC'; this.vert = 'ALT'; this.alt = Math.round(hInt * FT);
        this.#note(`Localiser captured: runway ${p.end.id}`, 'info');
      }
    }
    if (to) this.rteHdg = wrap(Math.atan2(to.x - model.pos.x, -(to.z - model.pos.z)) / DEG);
    // Height: down to the intercept height, but always clear of the ground ahead.
    let floor = hInt;
    const ux = Math.sin(tel.heading * DEG); const uz = -Math.cos(tel.heading * DEG);
    for (const k of [0, 1500, 3000, 5000, 7000]) {
      floor = Math.max(floor, model.world.groundHeight(model.pos.x + ux * k, model.pos.z + uz * k) + 330);
      if (to) { const f = Math.min(1, k / Math.max(1, Math.hypot(to.x - model.pos.x, to.z - model.pos.z))); floor = Math.max(floor, model.world.groundHeight(model.pos.x + (to.x - model.pos.x) * f, model.pos.z + (to.z - model.pos.z) * f) + 330); }
    }
    this.rteVs = clamp((floor * FT - tel.altitudeFt) * 0.9, -prof.vsDown, prof.vsUp);
    this.rteBank = 0; this.ffBank = 0;
    // Fast arrivals come down and slow down first.
    const distKm = Math.hypot(dx, dz) / 1000;
    const slow = vapp * 1.4;
    this.rteIas = p.leg === 'INTERCEPT' || distKm < 22 ? slow : Math.min(spec.speeds.cruise, slow + (distKm - 22) * 6);
    model.controls.speedbrake = tel.iasTrue > this.rteIas + 25;
  }

  /** Unpowered landing: an alignment spiral burns the spare height, then a steep final, a pre-flare and a flare. */
  #glideLanding(model, tel, step) {
    const p = this.plan;
    const { spec } = model;
    const g = spec.glider ?? { angle: 6, speed: spec.speeds.vy };
    const d = dirOf(p.end.heading);
    const dx = model.pos.x - p.end.threshold.x; const dz = model.pos.z - p.end.threshold.z;
    const along = dx * d.x + dz * d.z; const lateral = -dx * d.z + dz * d.x;
    const h = model.pos.y - p.airport.elevation - model.gear.height;
    const tanF = Math.tan(g.angle * DEG);
    const short = spec.glider ? g.short ?? 1500 : 300; // the steep line aims this far before the threshold
    const Df = (p.Df ??= spec.glider ? 9000 : 4000);
    controlsIdle(model);
    const hF = (Df - short) * tanF;
    const v = model.air.tas;
    this.gliding = true;
    this.vert = 'RTE'; this.at = false;
    if (model.special.has.has('nose')) model.special.sel.nose = 2;
    const c = model.controls;

    if (p.leg !== 'FINAL') {
      this.lat = 'RTE';
      // The circle touches the final approach line at Df; fly it so that the heading ends on the runway heading.
      const s = (p.side ??= Math.sign(lateral) || 1);
      const R = clamp((v * v) / (G * Math.tan((p.excess < -300 ? 46 : 38) * DEG)), 3200, 30000);
      const cx = p.end.threshold.x - d.x * Df - d.z * s * R; const cz = p.end.threshold.z - d.z * Df + d.x * s * R;
      const rx = model.pos.x - cx; const rz = model.pos.z - cz;
      const r = Math.hypot(rx, rz) || 1;
      // Angle still to fly to the tangent point (where the radius points from the centre back to the line).
      const ra = Math.atan2(rx * (d.z * s) + rz * (-d.x * s), rx * d.x + rz * d.z); // 90 deg at the tangent point
      let left = (Math.PI / 2 - ra); // measured along the direction of flight (+along at the tangent point)
      left = -left;
      while (left < 0) left += 2 * Math.PI;
      while (left >= 2 * Math.PI) left -= 2 * Math.PI;
      const tanG = g.spiral ?? tanF * 0.7; // slope flown in the spiral
      const outside = Math.max(0, r - R);
      const track = left * R + outside;
      const need = hF + track * tanG;
      const laps = Math.max(0, Math.floor((h - need) / (2 * Math.PI * R * tanG) + 0.35));
      const ref = need + laps * 2 * Math.PI * R * tanG;
      p.excess = h - ref;
      // Short of height: turn on to a shorter final.
      if (spec.glider && laps === 0) p.Df = clamp(p.Df + clamp(p.excess, -400, 200) * 0.6 * step, 3800, 9000);
      // Tangent heading for this side: s = +1 circles with the centre on the right of the final track.
      const tx = (-rz / r) * s; const tz = (rx / r) * s;
      const tangent = Math.atan2(tx, -tz) / DEG;
      const inward = clamp((r - R) / R * 75, -35, 80) * s;
      this.rteHdg = wrap(tangent + inward);
      this.rteBank = 50;
      this.ffBank = Math.abs(r - R) < R * 0.4 ? s * Math.atan((v * v) / (G * r)) / DEG : 0;
      if (laps === 0 && h < hF * 1.7 && ((Math.abs(angle(tel.heading - p.end.heading)) < 14 && Math.abs(lateral) < 700) || (h < 650 && Math.abs(angle(tel.heading - p.end.heading)) < 60))) { p.leg = 'FINAL'; this.#note(`Final: runway ${p.end.id}`, 'info'); }
      const iasT = g.speed;
      this.rteVs = this.#glideVs(iasT, tel, step);
      if (tel.mach < 3) c.speedbrake = c.speedbrake ? p.excess > -150 : p.excess > 250;
      if (p.excess < -400) this.rteVs = Math.max(this.rteVs, this.rteVs);
      return;
    }
    // Final: steep line, then a shallow one joined by a gentle pull-up.
    this.lat = 'RTE';
    this.rteBank = 30; this.ffBank = 0;
    const dist = -along;
    this.rteHdg = p.end.heading - clamp(lateral * (5 / Math.max(v, 60)), -30, 30); // slower corrections at higher speed, or it weaves
    const steep = (x) => (x - short) * tanF;
    const shallow = (x) => 6 + (x + (spec.glider ? g.aim ?? 450 : 150)) * Math.tan(1.6 * DEG);
    const soft = spec.glider ? 170 : 40;
    const path = (x) => { const a = steep(x); const b = shallow(x); return b + soft * Math.log(1 + Math.exp((a - b) / soft)); };
    const want = path(dist);
    const slope = (path(dist + 20) - path(dist - 20)) / 40;
    const gs = tel.groundSpeed * KT;
    let vs = (-slope * gs + clamp((want - h) * 0.16, -25, 25)) * 196.85;
    // Speed has priority over the line when there is not enough of it.
    if (h > 500 && tel.iasTrue < g.speed - 25) vs = Math.min(vs, this.#glideVs(g.speed - 15, tel, step));
    this.rteVs = vs;
    c.speedbrake = h > 700 ? (c.speedbrake ? tel.iasTrue > g.speed - 6 : tel.iasTrue > g.speed + 8) : h < 250 ? tel.iasTrue > spec.speeds.vapp + 45 : false;
    this.#configure(model, tel, false);
    if (h < 160) { c.gearDown = true; if (model.special.finOn) model.special.perform('ventral', model); }
    const tau = this.flareTau = 3.6;
    if (h < 22 && h / tau + 0.5 < -model.vel.y) { this.phase = 'FLARE'; this.line = { x: p.end.threshold.x, z: p.end.threshold.z, heading: p.end.heading }; }
  }

  #inner(prof, tel, dt = 1 / 120) {
    const bankT = this.bankT ?? 0;
    const vsT = this.vsT ?? 0;
    if (this.vert === 'LVL' && Math.abs(tel.bank) > 65) { // unusual attitude: roll upright before pulling
      this.out.roll = clamp(-tel.bank * 0.02, -1, 1); this.out.pitch = 0;
      return;
    }
    if (prof.fbw) this.out.roll = clamp((bankT - tel.bank) * prof.kRollRate, -0.6, 0.6); // the stick commands a roll rate: close the error in about a second
    else this.out.roll = clamp((bankT - tel.bank) * prof.kRoll - tel.rollRate * 0.006, -0.5, 0.5);
    if (prof.fbw) {
      const vsErr = vsT - tel.vsFpm;
      if (Math.abs(vsErr) < 600) this.vsInt = clamp((this.vsInt ?? 0) + vsErr * dt * (prof.heavy ? 0.1 : 0.25), -500, 500);
      const e = vsErr + (this.vsInt ?? 0);
      if (this.phase === 'FLARE') {
        // The sink rate has to keep shrinking: command that vertical acceleration and correct with the measured one.
        const a = clamp((Math.max(0, -vsT) * 0.00508 / (this.flareTau ?? 4) + vsErr * 0.00508 * 0.9) / G, -0.25, 0.5);
        this.out.pitch = clamp(prof.kNz * (a + 0.8 * (a - (tel.nz - 1))), -0.2, 0.7);
      } else this.out.pitch = clamp(e * (e > 0 ? prof.kVsUp : prof.kVsDown), -0.35, 0.5);
    } else {
      // The integral term removes the steady vertical-speed error a proportional pitch loop leaves.
      const vsErr = vsT - tel.vsFpm;
      if (Math.abs(vsErr) < 400 || vsErr * (this.vsInt ?? 0) < 0) this.vsInt = clamp((this.vsInt ?? 0) + clamp(vsErr, -400, 400) * (prof.heavy ? 0.0004 : 0.0008) * (1 / 120), -4, 4);
      // A level turn needs a steady pitch rate: damp only what is on top of it.
      const bank = clamp(tel.bank, -60, 60) * DEG;
      const q = tel.pitchRate - (G * Math.tan(bank) * Math.sin(bank)) / Math.max(tel.tas * KT, 25) / DEG;
      const pT = clamp(tel.pitch + (vsT - tel.vsFpm) * (this.phase === 'FLARE' ? 0.012 : prof.heavy ? 0.003 : 0.0022) + this.vsInt, -9, prof.pitchMax);
      this.out.pitch = prof.heavy ? clamp((pT - tel.pitch) * 0.6 - q * 0.5, -0.6, 0.6) : clamp((pT - tel.pitch) * 0.2 - q * 0.6, -0.5, this.phase === 'FLARE' ? 0.9 : 0.6);
    }
    this.out.roll *= prof.controlK;
    this.out.pitch *= prof.controlK;
  }

  /** Status for the HUD. */
  get status() {
    if (!this.on) return 'OFF';
    const auto = this.phase ?? (this.auto === 'LAND' ? `LAND ${this.plan?.end.id ?? ''}` : this.auto);
    if (auto) return auto;
    return `${this.lat} · ${this.vert}${this.at ? ' · A/T' : ''}${this.appr && this.lat !== 'LOC' ? ' · APPR ARMED' : ''}`;
  }
}
