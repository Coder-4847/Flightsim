import { loadJSON, saveJSON } from '../storage/store.js';
import { G, KT, clamp } from '../flight/units.js';

// Watches every approach and landing and works out how good it was: sink, touchdown point, centreline, crab, bank,
// speed, g and bounces, with the approach path that led to it. Personal bests per aircraft are kept in the browser.

const DEG = Math.PI / 180;
const KEY = 'landings';
export const AIM = 300; // m past the threshold: where the touchdown zone marks are
const dirOf = (h) => ({ x: Math.sin(h * DEG), z: -Math.cos(h * DEG) });
const angle = (d) => ((d % 360) + 540) % 360 - 180;

/** The runway end a touchdown at (x, z) belongs to when rolling towards `heading`, or null. */
export function touchdownRunway(airports, x, z, heading) {
  let best = null;
  for (const a of airports) {
    if (Math.hypot(a.x - x, a.z - z) > 6000) continue;
    for (const rw of a.runways) for (const end of rw.ends) {
      const d = dirOf(end.heading); const dx = x - end.threshold.x; const dz = z - end.threshold.z;
      const along = dx * d.x + dz * d.z; const lateral = -dx * d.z + dz * d.x;
      if (along < -900 || along > rw.length + 300 || Math.abs(lateral) > 250 || Math.abs(angle(heading - end.heading)) > 60) continue;
      const score = Math.abs(lateral) + Math.max(0, -along) * 0.2;
      if (!best || score < best.score) best = { airport: a, runway: rw, end, along, lateral, score };
    }
  }
  return best;
}

/** Wind relative to a heading: head (+ against you) and cross (+ from the right), knots. */
export function windParts(wind, heading) {
  const d = dirOf(heading);
  return { head: -(wind.x * d.x + wind.z * d.z) / KT, cross: -(-wind.x * d.z + wind.z * d.x) / KT };
}

const deduct = (label, value, cost) => ({ label, value, cost: Math.round(cost) });

/** 0..100 with the reasons. `r`: the measurements taken by LandingRecorder. */
export function scoreLanding(r) {
  const p = [];
  const tol = r.heavy ? 40 : 0; // big aircraft are flown on more firmly
  p.push(deduct('Touchdown rate', `${Math.round(r.fpm)} fpm`, clamp((r.fpm - 160 - tol) * 0.085, 0, 40)));
  if (r.bounces) p.push(deduct('Bounces', String(r.bounces), Math.min(18, r.bounces * 7)));
  if (r.runway) {
    p.push(deduct('Centreline', `${Math.abs(r.lateral).toFixed(1)} m ${Math.abs(r.lateral) < 0.5 ? '' : r.lateral > 0 ? 'right' : 'left'}`.trim(), clamp((Math.abs(r.lateral) - 1.5) * 2, 0, 20)));
    if (!r.vertical) {
      const zone = r.along < 0 ? 25 : r.along < 120 ? (120 - r.along) * 0.06 : clamp((r.along - 620) / 40, 0, 20);
      p.push(deduct('Touchdown point', r.along < 0 ? `${Math.round(-r.along)} m short` : `${Math.round(r.along)} m past threshold`, zone));
      p.push(deduct('Alignment', `${Math.abs(r.crab).toFixed(1)}° crab`, clamp((Math.abs(r.crab) - 3) * 1.6, 0, 12)));
    }
  } else p.push(deduct('Off the runway', '', 45));
  p.push(deduct('Wings', `${Math.abs(r.bank).toFixed(1)}° bank`, clamp((Math.abs(r.bank) - 3) * 1.6, 0, 10)));
  if (!r.vertical) p.push(deduct('Speed', `${Math.round(r.ias)} kt (target ${Math.round(r.vref)})`, clamp((Math.abs(r.ias - r.vref * 0.97) - r.vref * 0.08) * 0.7, 0, 12)));
  if (r.damaged) p.push(deduct('Damage', '', 30));
  let score = 100 - p.reduce((a, x) => a + x.cost, 0);
  const bonus = r.runway && Math.abs(r.cross) > 8 ? Math.min(8, Math.round((Math.abs(r.cross) - 8) * 0.8 + 2)) : 0;
  score = clamp(Math.round(score + (score > 40 ? bonus : 0)), 0, 100);
  const title = r.damaged ? 'You broke it' : score >= 95 ? 'Perfect' : score >= 85 ? 'Excellent' : score >= 72 ? 'Good' : score >= 55 ? 'Acceptable' : score >= 35 ? 'Rough' : 'Any landing you walk away from';
  return { score, title, parts: p, bonus, stars: score >= 95 ? 5 : score >= 85 ? 4 : score >= 72 ? 3 : score >= 55 ? 2 : score >= 35 ? 1 : 0 };
}

export class LandingRecorder {
  constructor(model, airports) {
    this.model = model; this.airports = airports;
    this.onReport = null;
    this.reset();
  }

  reset() { this.trace = []; this.acc = 0; this.open = null; this.wait = 0; this.last = null; this.air = 0; }

  /** Physics-rate update. `guide`: the current approach guide, or null. */
  update(dt, guide) {
    const m = this.model;
    if (m.crashed) { this.open = null; return; }
    if (this.open) this.#rollout(dt);
    this.air = m.gear.weightOnWheels ? 0 : this.air + dt;
    if ((this.acc += dt) < 0.25) return;
    this.acc = 0;
    if (guide && !m.gear.weightOnWheels && guide.distM < 9500 && guide.heightFt < 4500) {
      if (this.traceEnd !== guide.end) { this.trace = []; this.traceEnd = guide.end; }
      this.trace.push({ d: guide.distM, h: guide.heightFt, x: guide.lateral });
      if (this.trace.length > 700) this.trace.splice(0, 100);
    } else if (!guide && !this.open && this.trace.length && this.air > 20) this.trace = [];
  }

  /** The wheels touched (an event of the flight model). */
  touchdown(e) {
    const m = this.model; const t = m.telemetry;
    if (this.open) { this.open.bounces++; this.open.fpm = Math.max(this.open.fpm, e.fpm); this.wait = 0; return; }
    const v = Math.hypot(m.vel.x, m.vel.z); const track = v > 5 ? Math.atan2(m.vel.x, -m.vel.z) / DEG : t.heading;
    const rw = touchdownRunway(this.airports, m.pos.x, m.pos.z, track);
    const on = rw && Math.abs(rw.lateral) < rw.runway.width / 2 + 6 && rw.along > -60 && rw.along < rw.runway.length + 20;
    const w = m.world.wind(m.pos, m.time, m.vel.clone()); const wind = windParts(w, rw?.end.heading ?? t.heading);
    this.open = {
      time: m.time, x: m.pos.x, y: m.pos.y, z: m.pos.z, fpm: e.fpm, ias: t.iasTrue, vref: m.spec.speeds.vapp, bank: t.bank, pitch: t.pitch, crab: angle(t.heading - (rw?.end.heading ?? track)),
      airport: rw?.airport ?? null, end: rw?.end ?? null, runway: on ? rw.runway : null, along: rw?.along ?? 0, lateral: rw?.lateral ?? 0, heading: rw?.end.heading ?? t.heading,
      cross: wind.cross, head: wind.head, bounces: 0, g: 1, vertical: t.groundSpeed < 35 || m.special.hoverK > 0.3, heavy: m.spec.mass.ref > 60000, trace: this.trace.slice(), damaged: false, roll: 0,
    };
    this.wait = 0;
  }

  #rollout(dt) {
    const m = this.model; const o = this.open; this.wait += dt;
    if (this.wait < 1.2) o.g = Math.max(o.g, m.gear.wheels.reduce((s, w) => s + w.load, 0) / (m.mass * G) + clamp(m.air.nz, 0, 1));
    if (m.airframe.legsLost || m.airframe.lost.size) o.damaged = true;
    const gs = Math.hypot(m.vel.x, m.vel.z);
    if (this.air > 6 && m.agl > 25) { o.touchAndGo = true; return this.#finish(); } // back in the air
    if (gs < 16 && this.wait > 2.5) { o.roll = Math.hypot(m.pos.x - o.x, m.pos.z - o.z); this.#finish(); }
  }

  #finish() {
    const o = this.open; this.open = null; this.trace = [];
    const report = { ...o, ...scoreLanding(o) };
    const id = this.model.spec.id; const all = loadJSON(KEY, {}) ?? {}; const mine = all[id] ?? { best: 0, count: 0 };
    report.previousBest = mine.best; report.record = report.score > mine.best && mine.count > 0;
    all[id] = { best: Math.max(mine.best, report.score), count: mine.count + 1, softest: Math.min(mine.softest ?? 1e4, Math.round(report.fpm)) };
    report.count = all[id].count;
    saveJSON(KEY, all);
    this.last = report;
    this.onReport?.(report);
  }
}
