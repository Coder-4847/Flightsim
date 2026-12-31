import { EventMode, bearing } from './eventBase.js';
import { MEDAL_NAMES, defineKind } from './events.js';
import { findRunwayEnd } from '../game/startPoints.js';
import { getAirport, buildMap } from '../world/mapBuilder.js';

// Landing challenges: one approach, one landing, scored by the landing report (sink rate, touchdown point, centreline,
// speed, bounces). Each has its own aircraft, runway and trouble.
//
// start   'final', or { along, side, height, turn, kt }: metres before the threshold and to the right of the
//         centreline, metres over the field, degrees off the runway heading and airspeed
// fail    failures already there at the start [{ type, engine? }]

const LIMITS = [50, 72, 86, 95];
const L = (id, title, blurb, aircraft, map, airport, o = {}) => ({ id, title, blurb, aircraft, map, airport, kind: 'landing', better: 'high', end: 0, start: 'final', hour: 11, sky: 'clear', weather: 'calm', medals: LIMITS, ...o });

export const LANDINGS = [
  L('l1', 'First Light', 'Sunrise, no wind, three and a half kilometres of runway. There is no easier landing in the world.', 'cessna172', 'grasslands', 'VPME', { level: 1, hour: 6.6, reward: 2500 }),
  L('l2', 'Grass Roots', 'A 760-metre farm strip. Aim short, land slow, stay straight.', 'caravan', 'grasslands', 'VPTH', { level: 1, hour: 17.4, weather: 'breeze', reward: 3500 }),
  L('l3', 'Side Step', 'Fourteen knots straight from the side. Point the nose into the wind, then kick it straight at the last moment.', 'kingair', 'coast', 'AZTI', { level: 1, weather: 'crosswind', hour: 14, sky: 'scattered', reward: 4000 }),
  L('l4', 'Dead Stick', 'The engine has stopped and will not start again. The runway is ahead: one chance.', 'cessna172', 'snow', 'FRVA', { level: 2, start: { along: 3600, side: 700, height: 520, turn: -12, kt: 75 }, fail: [{ type: 'engine_failure', engine: 0 }], hour: 12.5, reward: 5000 }),
  L('l5', 'The Last Turn', 'Low over the city with the runway off your right wing. Turn late, level the wings, and land.', 'narrowbody', 'coast', 'AZPO', { level: 2, end: 1, start: { along: 6200, side: -4200, height: 480, turn: 60, kt: 165 }, hour: 18.2, sky: 'scattered', weather: 'breeze', reward: 6000 }),
  L('l6', 'Break, Break', 'Over the numbers at 350 knots like the display teams do. Pull round, slow down, gear, flaps, land.', 'fighter', 'desert', 'DSAL', { level: 2, start: { along: 1500, side: 0, height: 460, turn: 0, kt: 340 }, hour: 9, reward: 6000 }),
  L('l7', 'Below Minimums', 'Fog to the ground. Trust the needles, and the runway will be there.', 'regional', 'grasslands', 'VPME', { level: 2, sky: 'fog', hour: 7.4, reward: 7000 }),
  L('l8', 'One Out', 'A twin on one engine wants to turn. Hold it straight with your feet all the way down.', 'bizjet', 'snow', 'FRNO', { level: 2, fail: [{ type: 'engine_failure', engine: 0 }], sky: 'overcast', weather: 'breeze', hour: 15, reward: 7000 }),
  L('l9', 'Heavy Weather', 'Three hundred tonnes, driving rain and gusts across the runway.', 'jumbo', 'coast', 'AZPO', { level: 3, end: 1, sky: 'rain', weather: 'gusty', hour: 16, reward: 9000 }),
  L('l10', 'Champagne Night', 'Concorde, after dark. Nose high, fast, and hard to see over.', 'concorde', 'desert', 'DSAL', { level: 3, hour: 21.5, weather: 'breeze', reward: 9000 }),
  L('l11', 'No Go-Around', 'The Orbiter has no engines. You are coming down at 200 knots whether you are ready or not.', 'shuttle', 'desert', 'DSAL', { level: 3, hour: 8, medals: [45, 62, 74, 86], reward: 12000 }),
  L('l12', 'Test Card', 'Bring the Nightfall home at dusk, with a jammed flap drive and a wind that has not made up its mind.', 'nightfall', 'desert', 'DSAL', { level: 3, hour: 18.6, weather: 'gusty', fail: [{ type: 'flaps' }], medals: [45, 65, 80, 90], reward: 12000 }),
];
defineKind('landing', { title: 'Landing Challenges', list: LANDINGS, better: 'high', text: (v) => `${Math.round(v)} points`, label: 'Best score' });

const DEG = Math.PI / 180;

export class LandingMode extends EventMode {
  constructor(plan, runner) {
    super(plan, runner); const d = this.def; this.map = buildMap(d.map); this.airport = getAirport(this.map, d.airport); this.end = this.airport.runways[0].ends[d.end];
    this.runway = findRunwayEnd(this.airport, this.end.id).runway ?? this.airport.runways[0]; this.manual = true;
  }

  startOptions() {
    const d = this.def; const base = { ...this.common(), airportCode: d.airport, endId: this.end.id };
    if (d.start === 'final') return { ...base, startMode: 'final' };
    const s = d.start; const h = this.end.heading * DEG; const f = { x: Math.sin(h), z: -Math.cos(h) }; const t = this.end.threshold;
    const x = t.x - f.x * s.along - f.z * s.side; const z = t.z - f.z * s.along + f.x * s.side;
    return { ...base, startMode: 'custom', spawn: { x, z, altitude: Math.max(this.airport.elevation + s.height, this.map.hf.height(x, z) + 120), heading: (this.end.heading + s.turn + 360) % 360, speed: s.kt * 0.514444 } };
  }

  setup() {
    this.report = null; for (const f of this.def.fail ?? []) this.runner.session.failures?.trigger(f.type, f);
    this.flash(this.def.title, 'info', `${this.airport.name}, runway ${this.end.id ?? ''}`.trim());
  }

  play(dt, tel, m) {
    const d = Math.hypot(m.pos.x - this.airport.x, m.pos.z - this.airport.z); if (d > 26000) this.fail('You left the area');
    // Down but not on wheels the recorder can follow (a belly landing that stopped).
    if (this.report == null && tel.groundSpeed < 3 && tel.aglFt < 25) { this.still = (this.still ?? 0) + dt; if (this.still > 5) this.#score(null); } else this.still = 0;
  }

  onLanding(r) {
    if (this.over) return;
    if (r.touchAndGo) { this.flash('Back in the air', 'warn', 'The first full stop counts'); return; }
    this.#score(r);
  }

  #score(r) {
    if (this.over) return; if (!r) { this.fail('That was not a landing on wheels'); return; }
    this.report = r; this.landedFpm = r.fpm;
    if (!r.runway || r.airport?.code !== this.airport.code) { this.fail(r.runway ? `That was ${r.airport.name}: the challenge is at ${this.airport.name}` : this.#where(r)); return; }
    this.complete(r.score, {
      title: undefined, text: (v) => `${Math.round(v)} points`, extra: {}, notes: [`${r.title}: ${Math.round(r.fpm)} ft/min, ${Math.round(r.along)} m past the threshold`],
      lines: [...r.parts.map((p) => ({ label: `${p.label}${p.value ? ` · ${p.value}` : ''}`, amount: -p.cost, kind: 'score' })), ...(r.bonus ? [{ label: `Crosswind · ${Math.round(Math.abs(r.cross))} kt`, amount: r.bonus, kind: 'score' }] : [])],
    });
  }

  #where(r) {
    if (r.airport?.code !== this.airport.code || Math.abs(r.lateral) > 400) return 'You came down away from the runway';
    if (r.along < -60) return `You came down ${Math.round(-r.along)} m short of the runway`;
    if (r.along > this.runway.length) return `You came down ${Math.round(r.along - this.runway.length)} m past the far end of the runway`;
    return `You came down ${Math.round(Math.abs(r.lateral))} m ${r.lateral > 0 ? 'right' : 'left'} of the centreline, off the runway`;
  }

  hud() {
    const m = this.runner.session.model; const t = this.end.threshold; const d = Math.hypot(t.x - m.pos.x, t.z - m.pos.z); const b = this.best;
    return {
      kicker: this.def.title, big: null, sub: m.gear.weightOnWheels ? 'Bring it to a stop' : `${this.airport.name} · ${(d / 1000).toFixed(1)} km`, target: b?.value != null ? { medal: b.medal, text: `Best ${Math.round(b.value)}` } : { medal: 0, text: `Bronze ${this.def.medals[0]}` },
      marker: m.gear.weightOnWheels || d < 1500 ? null : { x: t.x, y: this.airport.elevation + 15, z: t.z, label: `RWY ${this.end.id ?? ''}`.trim(), kind: 'runway' },
    };
  }

  info() {
    const m = this.runner.session.model; const t = this.end.threshold; const dx = t.x - m.pos.x; const dz = t.z - m.pos.z; const b = this.best;
    return { title: this.def.title, subtitle: b?.value != null ? `Your best: ${Math.round(b.value)} points` : this.def.blurb, rows: [['Runway', `${this.airport.name} ${this.end.id ?? ''}`], ['Runway heading', `${String(Math.round(this.end.heading)).padStart(3, '0')}°`], ['Bearing', `${String(Math.round(bearing(dx, dz))).padStart(3, '0')}° · ${(Math.hypot(dx, dz) / 1000).toFixed(1)} km`], ...this.def.medals.map((l, i) => [MEDAL_NAMES[i + 1], `${l} points`])], goals: [{ text: 'Land in the marked zone and stop', done: !!this.report }] };
  }
}
