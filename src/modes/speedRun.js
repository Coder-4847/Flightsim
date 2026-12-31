import { EventMode } from './eventBase.js';
import { MEDAL_NAMES, defineKind, medalFor, timeText } from './events.js';
import { getAirport, buildMap } from '../world/mapBuilder.js';

// Record runs: one number to beat, in the aircraft that made such numbers famous.
//
// goal  { mach }            time until this Mach number is reached
//       { alt }             time until this height (m) is reached
//       { trap, below }     mean speed over `trap` metres flown lower than `below` metres above the ground (km/h)
//       { apogee }          greatest height reached (m); ends once the aircraft is clearly coming down again
//       { peak }            highest Mach number; ends once it falls 8% from its best

const S = (id, title, blurb, aircraft, map, goal, o) => ({ id, title, blurb, aircraft, map, goal, kind: 'speed', better: goal.mach || goal.alt ? 'low' : 'high', hour: 11, sky: 'clear', weather: 'calm', start: 'runway', testLimit: 600, ...o });
const kmh = (v) => `${Math.round(v).toLocaleString('en-US')} km/h`; const metres = (v) => `${Math.round(v).toLocaleString('en-US')} m`; const machs = (v) => `Mach ${v.toFixed(2)}`;
const textFor = (d) => (d.goal.trap ? kmh : d.goal.apogee ? metres : d.goal.peak ? machs : timeText);

export const RUNS = [
  S('s1', 'Boom', 'Brakes off to Mach 1. Full afterburner, gear up early, and stay low until it lets go.', 'fighter', 'desert', { mach: 1 }, { level: 1, airport: 'DSAL', medals: [52, 41, 35, 31], reward: 4000 }),
  S('s2', 'Streak', 'From standing still to 10,000 metres. Build speed first, then stand it on its tail.', 'heavyfighter', 'snow', { alt: 10000 }, { level: 1, airport: 'FRNO', medals: [135, 102, 86, 77], reward: 5000 }),
  S('s3', 'Sea Level Speed', 'Eight kilometres flat out, never higher than 150 metres over the waves.', 'tomcat', 'coast', { trap: 8000, below: 150 }, { level: 2, spawn: { x: -6800, z: 21000, altitude: 260, heading: 8, kt: 420 }, hour: 18, medals: [950, 1150, 1270, 1360], reward: 7000 }),
  S('s4', 'Twice the Speed of Sound', 'Concorde, already high over the desert. Reheat in, nose down a touch, and through Mach 2.', 'concorde', 'desert', { mach: 2 }, { level: 2, spawn: { x: 0, z: 20000, altitude: 13500, heading: 0, kt: 400 }, hour: 16, medals: [420, 330, 285, 250], reward: 8000 }),
  S('s5', 'The Habu', 'Mach 3 in the Blackbird. Trade height for speed through the hard part, and watch the inlets.', 'blackbird', 'desert', { mach: 3 }, { level: 2, spawn: { x: 0, z: 21000, altitude: 19000, heading: 0, kt: 415 }, hour: 17.8, medals: [420, 330, 285, 250], reward: 9000 }),
  S('s6', 'Edge of Space', 'Dropped at 13 kilometres with a rocket behind you. Point it up. How high does the sky go?', 'x15', 'desert', { apogee: true }, { level: 3, spawn: { x: 0, z: 18000, altitude: 13700, heading: 0, kt: 240 }, hour: 12, medals: [60000, 90000, 120000, 150000], reward: 12000 }),
  S('s7', 'Hyper-X', 'Light the booster, drop it when it is spent, open the inlet and see what a scramjet can do.', 'x43', 'desert', { peak: true }, { level: 3, spawn: { x: 0, z: 20000, altitude: 13000, heading: 0, kt: 300 }, hour: 14, medals: [5, 6.5, 7.6, 8.5], reward: 12000 }),
  S('s8', 'Mach Ten', 'They want Mach ten. Give them Mach ten. Cool the skin, climb with the speed, and do not ask for more.', 'nightfall', 'desert', { mach: 10 }, { level: 3, spawn: { x: 0, z: 20000, altitude: 26000, heading: 0, kt: 480 }, hour: 6.3, medals: [560, 450, 390, 345], reward: 16000 }),
];
defineKind('speed', { title: 'Speed Runs', list: RUNS, better: 'high', label: 'Record', textOf: (d) => textFor(d), text: (v) => String(v) });

export class SpeedRunMode extends EventMode {
  constructor(plan, runner) { super(plan, runner); const d = this.def; this.map = buildMap(d.map); this.airport = getAirport(this.map, d.airport); this.text = textFor(d); }

  startOptions() {
    const d = this.def; const base = { ...this.common(), airportCode: this.airport.code, endId: this.airport.runways[0].ends[0].id };
    return d.spawn ? { ...base, startMode: 'custom', spawn: { x: d.spawn.x, z: d.spawn.z, altitude: d.spawn.altitude, heading: d.spawn.heading, speed: d.spawn.kt * 0.514444 } } : { ...base, startMode: 'runway' };
  }

  setup() { this.clock = null; this.value = null; this.peak = 0; this.path = []; this.run = 0; this.high = false; this.flash(this.def.title, 'info', this.def.goal.trap ? 'Stay below 150 m' : this.def.goal.apogee || this.def.goal.peak ? 'Go' : 'The clock starts when you move'); }

  step(dt, m) {
    if (this.over || m.crashed) return; const g = this.def.goal;
    if (this.clock == null) { if (this.def.spawn || Math.hypot(m.vel.x, m.vel.z) > 1.5) this.clock = 0; else return; }
    this.clock += dt;
    if (g.mach) { this.value = m.air.mach; if (m.air.mach >= g.mach) this.#done(this.clock); }
    else if (g.alt) { this.value = m.pos.y; if (m.pos.y >= g.alt) this.#done(this.clock); }
    else if (g.apogee) { this.peak = Math.max(this.peak, m.pos.y); if (this.peak > this.def.spawn.altitude + 2000 && (m.pos.y < this.peak - 1500 || (m.vel.y < -30 && this.clock > 20))) this.#done(this.peak); }
    else if (g.peak) { this.peak = Math.max(this.peak, m.air.mach); if ((this.peak > 2.5 && m.air.mach < this.peak * 0.92) || this.clock > 420) this.#done(this.peak); }
  }

  play(dt, tel, m) {
    const g = this.def.goal;
    if (g.trap && this.clock != null) {
      if (m.agl > g.below) { if (!this.high && this.path.length > 3) this.flash('Too high', 'warn', 'The run starts again below 150 m'); this.high = true; this.path = []; this.run = 0; }
      else {
        this.high = false; this.path.push({ t: this.clock, x: m.pos.x, z: m.pos.z }); const p = this.path; if (p.length > 1) this.run += Math.hypot(p.at(-1).x - p.at(-2).x, p.at(-1).z - p.at(-2).z);
        while (p.length > 2 && this.run - Math.hypot(p[1].x - p[0].x, p[1].z - p[0].z) >= g.trap) { this.run -= Math.hypot(p[1].x - p[0].x, p[1].z - p[0].z); p.shift(); }
        if (this.run >= g.trap * 0.995) { const v = (this.run / (p.at(-1).t - p[0].t)) * 3.6; if (v > this.peak) { this.peak = v; this.since = 0; } }
      }
      if (this.peak) { this.since = (this.since ?? 0) + dt; if (this.since > 6) this.#done(this.peak); }
    }
    if (this.clock > (this.def.testLimit ?? 600)) this.fail('Out of time');
  }

  #done(v) { if (this.over) return; const d = this.def; this.flash(this.text(v), 'good', d.title); this.complete(Math.round(v * 100) / 100, { text: this.text, notes: [`Top speed Mach ${this.runner.session.model.air.mach.toFixed(2)} · ${metres(this.runner.session.model.pos.y)}`] }); }

  hud() {
    const m = this.runner.session.model; const g = this.def.goal; const lim = this.def.medals; const t = this.clock ?? 0; let big; let sub; let progress; let live;
    if (g.mach) { big = timeText(t); sub = `Mach ${m.air.mach.toFixed(2)} of ${g.mach}`; progress = m.air.mach / g.mach; } else if (g.alt) { big = timeText(t); sub = `${metres(m.pos.y)} of ${metres(g.alt)}`; progress = m.pos.y / g.alt; }
    else if (g.trap) { big = this.peak ? kmh(this.peak) : kmh(Math.hypot(m.vel.x, m.vel.z) * 3.6); sub = this.high ? 'Too high: get below 150 m' : `${(Math.min(this.run, g.trap) / 1000).toFixed(1)} of ${g.trap / 1000} km · ${Math.round(m.agl)} m up`; progress = this.run / g.trap; }
    else if (g.apogee) { big = metres(this.peak || m.pos.y); sub = m.vel.y > 0 ? `Climbing at ${Math.round(m.vel.y)} m/s` : 'Coming down'; progress = this.peak / lim[3]; } else { big = machs(this.peak); sub = `Skin ${Math.round(m.special.skinT - 273)} °C · ${metres(m.pos.y)}`; progress = this.peak / lim[3]; }
    if (this.better === 'low') { const k = medalFor(t, lim, 'low'); live = k ? { medal: k, text: `${MEDAL_NAMES[k]} ${this.text(lim[k - 1])}` } : { medal: 0, text: `Bronze ${this.text(lim[0])}` }; } else { const k = Math.min(3, medalFor(this.peak, lim, 'high')); live = { medal: k + 1, text: `${MEDAL_NAMES[k + 1]} ${this.text(lim[k])}` }; }
    return { kicker: this.def.title, big, sub, progress: Math.min(1, progress || 0), target: live };
  }

  info() { const b = this.best; return { title: this.def.title, subtitle: b?.value != null ? `Your record: ${this.text(b.value)}` : this.def.blurb, rows: this.def.medals.map((l, i) => [MEDAL_NAMES[i + 1], this.text(l)]), goals: [{ text: this.def.hint ?? this.def.blurb, done: false }] }; }
}
