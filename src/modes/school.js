import { EventMode, angle } from './eventBase.js';
import { defineKind } from './events.js';
import { getAirport, buildMap } from '../world/mapBuilder.js';

// Flight school: short lessons flown step by step. Every step says what to do and which keys do it, and is passed when
// the aircraft really does it (for `hold` seconds). Nothing is scored; finishing a lesson is the medal.
//
// step  { say, keys: [action ids], test(q) => boolean, hold, bar?(q) => 0..1, enter?(q) }
// q     { t: telemetry, m: flight model, s: session, mem: notes of this step, dt }

const K = (id, title, blurb, aircraft, map, airport, o, steps) => ({ id, title, blurb, aircraft, map, airport, kind: 'school', better: 'high', medals: [1, 1, 1, 1], hour: 10, sky: 'clear', weather: 'calm', start: 'air', reward: 1500, steps, ...o });
const near = (a, b, d) => Math.abs(angle(a - b)) <= d;
const full = (q) => q.t.throttle[0] > 0.9;

export const LESSONS = [
  K('f1', 'First Hold of the Stick', 'Climb, descend, turn and level off in a light trainer. Start here if you have never flown.', 'cessna172', 'grasslands', 'VPME', { level: 1 }, [
    { say: 'You are flying. Ease the nose up until you climb.', keys: ['pitch_up'], test: (q) => q.t.vsFpm > 350, hold: 2 },
    { say: 'Now lower the nose and descend gently.', keys: ['pitch_down'], test: (q) => q.t.vsFpm < -250 && q.t.vsFpm > -2500, hold: 2 },
    { say: 'Bank left between 15° and 40° and let the aircraft turn.', keys: ['roll_left'], test: (q) => q.t.bank < -15 && q.t.bank > -45, hold: 4 },
    { say: 'Roll level, then bank right the same way.', keys: ['roll_right'], test: (q) => q.t.bank > 15 && q.t.bank < 45, hold: 4 },
    { say: 'Wings level. Hold it steady.', keys: ['roll_left', 'roll_right'], test: (q) => Math.abs(q.t.bank) < 6 && Math.abs(q.t.vsFpm) < 700, hold: 4 },
    { say: 'Pull the power back and watch the speed fall below 85 knots.', keys: ['throttle_down'], test: (q) => q.t.iasTrue < 85, hold: 1 },
    { say: 'Full power again. The nose rises by itself: hold it down until you pass 95 knots.', keys: ['throttle_up'], test: (q) => q.t.iasTrue > 95, hold: 1 },
  ]),
  K('f2', 'Take-off', 'Brakes, power, rotate, climb. The first real flight.', 'cessna172', 'grasslands', 'VPME', { level: 1, start: 'runway' }, [
    { say: 'You are lined up. Let the parking brake off.', keys: ['parking_brake'], enter: (q) => { q.m.controls.parkingBrake = true; q.m.controls.flapsStage = 1; }, test: (q) => !q.m.controls.parkingBrake, hold: 0.2 },
    { say: 'Full power. Keep it straight with the rudder.', keys: ['throttle_up', 'yaw_left', 'yaw_right'], test: (q) => full(q) && q.t.groundSpeed > 20, hold: 0.5 },
    { say: 'At 55 knots, ease the nose up and let it fly off.', keys: ['pitch_up'], test: (q) => !q.t.onGround && q.t.aglFt > 25, hold: 0.5, bar: (q) => q.t.iasTrue / 55 },
    { say: 'Climb at about 75 knots: nose down if slower, up if faster. Go to 500 feet.', keys: ['pitch_up', 'pitch_down'], test: (q) => q.t.aglFt > 500, hold: 0.5, bar: (q) => q.t.aglFt / 500 },
    { say: 'Flaps up.', keys: ['flaps_up'], test: (q) => q.m.controls.flapsStage === 0, hold: 0.5 },
    { say: 'Keep climbing to 1,000 feet above the field, then level off.', keys: ['pitch_down'], test: (q) => q.t.aglFt > 950 && Math.abs(q.t.vsFpm) < 500, hold: 2, bar: (q) => q.t.aglFt / 1000 },
  ]),
  K('f3', 'Turns to a Heading', 'Turn onto a compass heading and hold your height while you do it.', 'cessna172', 'grasslands', 'VPFA', { level: 1 }, [
    { say: 'The compass is at the top. Turn right onto heading 360 (north).', keys: ['roll_right'], test: (q) => near(q.t.heading, 0, 8) && Math.abs(q.t.bank) < 12, hold: 2 },
    { say: 'Turn right to heading 090 (east). Start rolling out ten degrees early.', keys: ['roll_right'], test: (q) => near(q.t.heading, 90, 8) && Math.abs(q.t.bank) < 12, hold: 2 },
    { say: 'Hold this height within 150 feet while you turn left to 270 (west).', keys: ['roll_left', 'pitch_up'], enter: (q) => { q.mem.alt = q.t.altitudeFt; }, test: (q) => { if (Math.abs(q.t.altitudeFt - q.mem.alt) > 300) q.mem.alt = q.t.altitudeFt; return near(q.t.heading, 270, 8) && Math.abs(q.t.bank) < 12; }, hold: 2 },
    { say: 'Trim takes the weight off the stick. Trim until it flies level with your hands off.', keys: ['trim_up', 'trim_down'], enter: (q) => { q.mem.trim = q.m.controls.trim; }, test: (q) => Math.abs(q.m.controls.trim - q.mem.trim) > 0.01 && Math.abs(q.t.vsFpm) < 500, hold: 3 },
  ]),
  K('f4', 'Stalls', 'Fly too slowly on purpose, feel it let go, and get it back.', 'cessna172', 'snow', 'FRNO', { level: 1, height: 2000 }, [
    { say: 'Power to idle.', keys: ['throttle_down'], test: (q) => q.t.throttle[0] < 0.1, hold: 0.5 },
    { say: 'Hold the nose up as the speed falls, until the stall warning sounds.', keys: ['pitch_up'], test: (q) => q.t.stallWarning || q.t.stalled, hold: 0.8 },
    { say: 'Recover: nose down first, then full power.', keys: ['pitch_down', 'throttle_up'], test: (q) => q.t.iasTrue > 70 && full(q) && !q.t.stallWarning, hold: 1.5 },
    { say: 'Bring the nose back to the horizon and climb away.', keys: ['pitch_up'], test: (q) => q.t.vsFpm > 100 && q.t.iasTrue > 60, hold: 3 },
  ]),
  K('f5', 'The Landing', 'Line up, slow down, flaps, flare. The gates in the air show the path.', 'cessna172', 'grasslands', 'VPME', { level: 1, start: 'final', reward: 2500 }, [
    { say: 'Flaps down for landing.', keys: ['flaps_down'], test: (q) => q.m.controls.flapsStage >= q.m.spec.flaps.landingStage, hold: 0.3 },
    { say: 'Fly through the gates. Speed about 65 knots: power for height, nose for speed.', keys: ['throttle_up', 'throttle_down', 'pitch_up', 'pitch_down'], test: (q) => q.t.aglFt < 200, hold: 0.2 },
    { say: 'Over the runway: power off, and raise the nose just before the wheels touch.', keys: ['throttle_idle', 'pitch_up'], test: (q) => q.t.onGround, hold: 0.4 },
    { say: 'Down. Brake to a stop.', keys: ['brakes'], test: (q) => q.t.onGround && q.t.groundSpeed < 4, hold: 1 },
  ]),
  K('f6', 'Engine Failure', 'It goes quiet. Best glide, pick a field, land anyway.', 'cessna172', 'desert', 'DSAL', { level: 2, height: 760, reward: 2500 }, [
    { say: 'The engine has failed. Lower the nose and hold about 68 knots: the best glide.', keys: ['pitch_down'], enter: (q) => q.s.failures?.trigger('engine_failure', { engine: 0 }), test: (q) => q.t.iasTrue > 60 && q.t.iasTrue < 78, hold: 6 },
    { say: 'You are above a long runway. Circle down to it, or pick flat ground. Keep 68 knots.', keys: ['roll_left', 'roll_right'], test: (q) => q.t.aglFt < 400, hold: 0.2, bar: (q) => 1 - (q.t.aglFt - 400) / 2200 },
    { say: 'Flaps down, and flare close to the ground.', keys: ['flaps_down', 'pitch_up'], test: (q) => q.t.onGround, hold: 0.5 },
    { say: 'Stop.', keys: ['brakes'], test: (q) => q.t.onGround && q.t.groundSpeed < 4, hold: 1 },
  ]),
  K('f7', 'First Jet', 'Speed is life. Gear, speedbrake and a full roll in the jet trainer.', 'trainer', 'coast', 'AZPO', { level: 2 }, [
    { say: 'Full power. A jet takes a while to answer: go to 330 knots.', keys: ['throttle_up'], test: (q) => q.t.iasTrue > 330, hold: 0.5, bar: (q) => q.t.iasTrue / 330 },
    { say: 'Roll all the way round: hold the stick to one side until the horizon is level again.', keys: ['roll_left', 'roll_right'], enter: (q) => { q.mem.sum = 0; }, test: (q) => { q.mem.sum += q.t.rollRate * q.dt; return Math.abs(q.mem.sum) > 330 && Math.abs(q.t.bank) < 30; }, hold: 0.3, bar: (q) => Math.abs(q.mem.sum ?? 0) / 330 },
    { say: 'Pull 4 g in a hard turn. The edges go grey: that is you, not the screen.', keys: ['roll_right', 'pitch_up'], test: (q) => q.t.nz > 4, hold: 1.5 },
    { say: 'Level out. Power back and speedbrake out: slow below 200 knots.', keys: ['throttle_down', 'speedbrake'], test: (q) => q.t.iasTrue < 200, hold: 0.5 },
    { say: 'Speedbrake in, gear down.', keys: ['speedbrake', 'gear'], test: (q) => q.m.controls.gearDown && !q.m.controls.speedbrake, hold: 0.5 },
  ]),
  K('f8', 'Let It Fly Itself', 'Autopilot, autothrottle and an automatic landing in an airliner.', 'narrowbody', 'grasslands', 'VPME', { level: 2, autopilot: true, start: 'approach', reward: 2500, testLimit: 700 }, [
    { say: 'Switch the autopilot on. It holds this heading and height.', keys: ['autopilot_toggle'], test: (q) => q.s.controls.autopilot.on, hold: 1.5 },
    { say: 'Autothrottle on: it holds the speed.', keys: ['autothrottle_toggle'], test: (q) => q.s.controls.autopilot.on && q.s.controls.autopilot.at, hold: 1 },
    { say: 'Now the automatic landing. It flies the approach, lowers the gear and lands.', keys: ['ap_auto'], test: (q) => q.s.controls.autopilot.auto === 'LAND' || q.s.controls.autopilot.appr, hold: 1 },
    { say: 'Watch it work. Any firm movement of the stick gives control back to you.', keys: [], test: (q) => q.t.onGround, hold: 1 },
    { say: 'Down. It brakes to a stop on its own.', keys: ['brakes'], test: (q) => q.t.onGround && q.t.groundSpeed < 5, hold: 1 },
  ]),
  K('f9', 'Afterburner', 'Take a fighter past the speed of sound and turn it hard.', 'fighter', 'desert', 'DSAL', { level: 3, reward: 2500, height: 3000 }, [
    { say: 'Throttle all the way up: the afterburner lights past 85%.', keys: ['throttle_up'], test: (q) => q.t.afterburner > 0.5, hold: 1 },
    { say: 'Hold it level and go through Mach 1.', keys: ['throttle_up'], test: (q) => q.t.mach > 1.02, hold: 1, bar: (q) => q.t.mach / 1.02 },
    { say: 'Throttle back, roll and pull 6 g. Breathe, and ease off when the picture closes in.', keys: ['pitch_up', 'roll_right'], test: (q) => q.t.nz > 6, hold: 1.5 },
    { say: 'Straight up: point the nose 60° above the horizon.', keys: ['pitch_up', 'throttle_up'], test: (q) => q.t.pitch > 60, hold: 2 },
    { say: 'Roll upside down, pull back to the horizon and roll level.', keys: ['roll_left', 'pitch_up'], test: (q) => Math.abs(q.t.pitch) < 15 && Math.abs(q.t.bank) < 25, hold: 2 },
  ]),
];
defineKind('school', { title: 'Flight School', list: LESSONS, better: 'high', text: () => 'Passed', label: 'Lesson' });

export class SchoolMode extends EventMode {
  constructor(plan, runner) { super(plan, runner); this.map = buildMap(this.def.map); this.airport = getAirport(this.map, this.def.airport); this.manual = !this.def.autopilot; }

  startOptions() {
    const d = this.def; const end = this.airport.runways[0].ends[0]; const base = { ...this.common(), airportCode: d.airport, endId: end.id };
    if (d.start === 'runway' || d.start === 'final') return { ...base, startMode: d.start };
    if (d.start === 'approach') { // abeam the field on the downwind side, high enough for the pattern
      const h = (end.heading * Math.PI) / 180; const f = { x: Math.sin(h), z: -Math.cos(h) }; const x = end.threshold.x + f.x * 2000 - f.z * -7000; const z = end.threshold.z + f.z * 2000 + f.x * -7000;
      return { ...base, startMode: 'custom', spawn: { x, z, altitude: this.airport.elevation + 1000, heading: (end.heading + 180) % 360, speed: 230 * 0.514444 * 1.06 } };
    }
    if (d.height) return { ...base, startMode: 'custom', spawn: { x: this.airport.x, z: this.airport.z, altitude: this.airport.elevation + d.height, heading: end.heading, speed: SPEED[d.aircraft] * 0.514444 } };
    return { ...base, startMode: 'air' };
  }

  setup() { this.at = -1; this.steps = this.def.steps; this.#next(); this.flash(this.def.title, 'info', `${this.steps.length} steps`); }

  #q(dt = 0, tel = this.runner.session.model.telemetry) { return { t: tel, m: this.runner.session.model, s: this.runner.session, mem: this.mem, dt }; }
  #next() { this.at++; this.held = 0; this.mem = {}; this.steps[this.at]?.enter?.(this.#q()); }

  play(dt, tel) {
    const st = this.steps[this.at]; if (!st) return;
    if (st.test(this.#q(dt, tel))) this.held += dt; else this.held = Math.max(0, this.held - dt * 2);
    if (this.held < st.hold) return;
    this.runner.emit('gate', { hit: true, index: this.at }); this.#next();
    if (this.at >= this.steps.length) { this.complete(1, { title: 'Lesson passed', text: () => 'Passed', limits: [1, 1, 1, 1], notes: [`${this.steps.length} steps in ${(this.elapsed / 60).toFixed(1)} min`] }); return; }
    this.flash('Good', 'good');
  }

  hud() {
    const st = this.steps[this.at]; if (!st) return null; const q = this.#q(); const hold = st.hold > 0.6 ? this.held / st.hold : 0;
    return { kicker: `${this.def.title} · ${this.at + 1} of ${this.steps.length}`, big: null, say: st.say, keys: st.keys, progress: hold || Math.max(0, Math.min(1, st.bar?.(q) ?? 0)), holding: hold > 0, target: null };
  }

  info() { return { title: this.def.title, subtitle: this.def.blurb, rows: [], goals: this.steps.map((s, i) => ({ text: s.say, done: i < this.at })) }; }
}
const SPEED = { cessna172: 95, trainer: 280, fighter: 380 };
