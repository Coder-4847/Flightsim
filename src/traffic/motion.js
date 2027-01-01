// How scripted traffic moves: pure geometry and speed maths, no rendering (runs in Node).
//
// A flight is one continuous track on the ground (straights joined by turns of a flyable radius) with a height and
// a speed for every point of it: take-off roll, rotation, climb, cruise, 3 degree final approach, flare, landing
// roll. `planFlight` builds it, `sampleTrack` reads it.

const DEG = Math.PI / 180;
const TAU = Math.PI * 2;
const G = 9.81;
export const KT = 0.514444;
export const TAXI_SPEED = 9;
export const TURN_IN = 28; // the turn off the runway starts this many metres before the exit
const STEP = 30; // metres between track points
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const headingDeg = (dx, dz) => ((Math.atan2(dx, -dz) / DEG) % 360 + 360) % 360;
export const angleDiff = (a, b) => ((((a - b) % 360) + 540) % 360) - 180;

// ---- performance and vertical profile ---------------------------------------------------------------------------

/** What a type does in everyday service (SI units), derived from its flight-model data. */
export function trafficPerf(spec) {
  const s = spec.speeds; const light = s.vapp < 90; const jet = s.vy >= 145;
  const vCruise = Math.min(s.cruise * 0.85, 250) * KT;
  const vTurn = Math.min(vCruise, s.vapp * 1.45 * KT);
  return {
    light, vLift: s.vr * 1.04 * KT, vApp: s.vapp * KT, vTouch: s.vapp * 0.95 * KT, vCruise, vTurn,
    radius: (vTurn * vTurn) / (G * Math.tan(24 * DEG)),
    climb: light ? 0.08 : jet ? 0.11 : 0.095,
    round: clamp(s.vr * KT * 3.5, 90, 300), // metres over which the climb after lift-off, and the flare, build up
  };
}

/** Length of the take-off roll on a runway with `available` metres ahead. */
export const takeoffRoll = (spec, available) => Math.min(spec.minRunway * 0.5, 2400, available * 0.72);
/** Where the wheels touch, in metres past the threshold. */
export const touchdownPoint = (length) => clamp(length * 0.17, 120, 400);
/** Glidepath: 3 degrees, a little steeper into short strips. */
export const glideTan = (length) => Math.tan((length < 1000 ? 4 : 3) * DEG);

/** Height gained `d` metres after leaving slope `from` for slope `to`, with the change spread over `round` metres. */
export function easedSlope(d, to, round, from = 0) {
  if (d <= 0) return 0;
  return d < round ? from * d + ((to - from) * d * d) / (2 * round) : to * (d - round / 2) + (from * round) / 2;
}

/** Nose-up angle (radians) for a flight path: fast flight is nearly level, slow flight needs more angle of attack. */
export function bodyPitch(slope, speed, perf) {
  const aoa = clamp(0.07 * (perf.vApp / Math.max(speed, 15)) ** 2, 0.015, 0.09);
  return Math.atan(slope) + aoa;
}

/** Height of the aircraft origin above the ground with the main wheels on it, also while the nose is raised. */
export function wheelHeight(spec, pitch = 0) {
  const g = spec.gear.mainLeft;
  return -(g.y * Math.cos(pitch) + g.x * Math.sin(pitch)) - 0.1;
}

// ---- ground movement ------------------------------------------------------------------------------------------------

/** A polyline with its sharp corners cut by curves that start up to `r` metres before each corner. */
function roundCorners(points, r) {
  const out = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i - 1]; const b = points[i]; const c = points[i + 1];
    const la = Math.hypot(a.x - b.x, a.z - b.z); const lc = Math.hypot(c.x - b.x, c.z - b.z);
    const bend = Math.abs(angleDiff(headingDeg(b.x - a.x, b.z - a.z), headingDeg(c.x - b.x, c.z - b.z)));
    const d = Math.min(r, la * 0.48, lc * 0.48);
    if (bend < 12 || d < 1) { out.push(b); continue; }
    const p = { x: b.x + ((a.x - b.x) / la) * d, z: b.z + ((a.z - b.z) / la) * d }; const q = { x: b.x + ((c.x - b.x) / lc) * d, z: b.z + ((c.z - b.z) / lc) * d };
    for (let k = 0; k <= 8; k++) { const t = k / 8; const m = 1 - t; out.push({ x: m * m * p.x + 2 * m * t * b.x + t * t * q.x, z: m * m * p.z + 2 * m * t * b.z + t * t * q.z }); }
  }
  out.push(points[points.length - 1]);
  return out;
}

/** Moves along a polyline at a given speed; reports position and heading. */
export class PathFollower {
  constructor(route) {
    const clean = (list) => list.filter((p, i) => !i || Math.hypot(p.x - list[i - 1].x, p.z - list[i - 1].z) > 0.05);
    const points = clean(roundCorners(clean(route), TURN_IN));
    this.pts = points;
    this.seg = 0;
    this.t = 0;
    this.done = this.pts.length < 2;
    this.heading = this.done ? 0 : headingDeg(this.pts[1].x - this.pts[0].x, this.pts[1].z - this.pts[0].z);
    this.x = points[0].x;
    this.z = points[0].z;
  }

  remaining() {
    if (this.done) return 0;
    let r = Math.hypot(this.pts[this.seg + 1].x - this.x, this.pts[this.seg + 1].z - this.z);
    for (let i = this.seg + 1; i < this.pts.length - 1; i++) r += Math.hypot(this.pts[i + 1].x - this.pts[i].x, this.pts[i + 1].z - this.pts[i].z);
    return r;
  }

  /** Taxi speed from here: slow for the bend ahead, and down to a stop at the end. */
  limit(top) {
    if (this.done) return 0;
    let v = top; let d = -Math.hypot(this.x - this.pts[this.seg].x, this.z - this.pts[this.seg].z);
    const dir = (i) => headingDeg(this.pts[i + 1].x - this.pts[i].x, this.pts[i + 1].z - this.pts[i].z);
    for (let i = this.seg; i < this.pts.length - 2 && d < 60; i++) {
      const len = Math.hypot(this.pts[i + 1].x - this.pts[i].x, this.pts[i + 1].z - this.pts[i].z); d += len;
      const next = Math.hypot(this.pts[i + 2].x - this.pts[i + 1].x, this.pts[i + 2].z - this.pts[i + 1].z);
      const bend = Math.abs(angleDiff(dir(i + 1), dir(i))) * DEG; const k = bend / Math.max(4, (len + next) / 2);
      if (k > 0.002) v = Math.min(v, Math.sqrt(Math.max(2.5, 0.7 / k) + 2 * 0.9 * Math.max(0, d - 4)));
    }
    return Math.min(v, 0.08 + Math.sqrt(2 * 0.35 * this.remaining()));
  }

  advance(distance) {
    for (let todo = distance; todo > 0 && !this.done; todo -= 1) this.#step(Math.min(1, todo));
  }

  #step(distance) {
    let left = distance;
    while (left > 0 && !this.done) {
      const a = this.pts[this.seg]; const b = this.pts[this.seg + 1];
      const len = Math.hypot(b.x - a.x, b.z - a.z); const rest = len * (1 - this.t);
      const use = Math.min(left, rest);
      // The nose follows the track over about a wheelbase, so corners are turns and not snaps.
      this.heading = (this.heading + angleDiff(headingDeg(b.x - a.x, b.z - a.z), this.heading) * (1 - Math.exp(-use / 7)) + 360) % 360;
      left -= use;
      if (use >= rest) { this.seg++; this.t = 0; this.done = this.seg >= this.pts.length - 1; this.x = b.x; this.z = b.z; } else {
        this.t += use / len; this.x = a.x + (b.x - a.x) * this.t; this.z = a.z + (b.z - a.z) * this.t;
      }
      if (rest <= 0) break;
    }
  }
}

/**
 * Leaving a nose-in stand: pushed back onto the taxiway with the tail swinging away from the way out, then forward.
 * `points` is the taxi route from the stand. Returns { back, out }: two polylines, `back` is travelled tail first
 * and ends `swing` metres along the taxiway.
 */
export function pushbackPaths(points, swing = 32) {
  if (points.length < 3) return { back: null, out: points };
  const [, j, n] = points; const len = Math.hypot(n.x - j.x, n.z - j.z) || 1;
  const tail = { x: j.x - ((n.x - j.x) / len) * swing, z: j.z - ((n.z - j.z) / len) * swing };
  return { back: [points[0], j, tail], out: [tail, ...points.slice(1)] };
}

/** Speed for turning off the runway onto a taxi route: brisk on a rapid exit, walking pace into a square corner. */
export const exitSpeed = (points, heading) => (points.length < 2 || Math.abs(angleDiff(headingDeg(points[1].x - points[0].x, points[1].z - points[0].z), heading)) < 35 ? 11 : 4);

/** From the hold line onto the centreline: straight on, then a turn that ends lined up. */
export function lineupPath(from, entry, dir) {
  const d = Math.hypot(from.x - entry.x, from.z - entry.z) || 1; const r = Math.min(d, 40);
  const a = { x: entry.x + ((from.x - entry.x) / d) * r, z: entry.z + ((from.z - entry.z) / d) * r };
  const b = { x: entry.x + dir.x * r, z: entry.z + dir.z * r };
  const pts = [{ x: from.x, z: from.z }];
  for (let i = 0; i <= 12; i++) {
    const t = i / 12; const m = 1 - t;
    pts.push({ x: m * m * a.x + 2 * m * t * entry.x + t * t * b.x, z: m * m * a.z + 2 * m * t * entry.z + t * t * b.z });
  }
  pts.push({ x: b.x + dir.x * 25, z: b.z + dir.z * 25 });
  return pts;
}

// ---- track geometry ---------------------------------------------------------------------------------------------------

/** Turn - straight - turn connections between two headings (radians), shortest first. Each is a list of { len, k }. */
export function turnPaths(p, q, R) {
  const out = [];
  const centre = (o, s) => ({ x: o.x + s * R * Math.cos(o.h), z: o.z + s * R * Math.sin(o.h) });
  const turn = (s, from, to) => { const a = (((s * (to - from)) % TAU) + TAU) % TAU; return a > TAU - 1e-5 ? 0 : a; };
  for (const s1 of [1, -1]) for (const s2 of [1, -1]) {
    const a = centre(p, s1); const b = centre(q, s2);
    const dx = b.x - a.x; const dz = b.z - a.z; const side = (s2 - s1) * R;
    const sq = dx * dx + dz * dz - side * side;
    if (sq < 0) continue;
    const L = Math.sqrt(sq); const h = Math.atan2(dx, -dz) - Math.atan2(side, L);
    const a1 = turn(s1, p.h, h); const a2 = turn(s2, h, q.h);
    out.push({ length: (a1 + a2) * R + L, legs: [{ len: a1 * R, k: s1 / R }, { len: L, k: 0 }, { len: a2 * R, k: s2 / R }] });
  }
  return out.sort((a, b) => a.length - b.length);
}

/** Evenly spaced points along straights and arcs. */
function layTrack(start, legs) {
  const total = legs.reduce((s, l) => s + l.len, 0);
  const n = Math.max(2, Math.ceil(total / STEP) + 1); const ds = total / (n - 1);
  const t = { n, ds, length: total, x: new Float64Array(n), z: new Float64Array(n), h: new Float64Array(n), k: new Float32Array(n), y: new Float64Array(n), v2: new Float32Array(n) };
  let { x, z, h } = start; let i = 0; let s0 = 0;
  const at = (leg, d) => {
    if (!leg.k) return { x: x + Math.sin(h) * d, z: z - Math.cos(h) * d, h };
    const h1 = h + leg.k * d;
    return { x: x + (Math.cos(h) - Math.cos(h1)) / leg.k, z: z + (Math.sin(h) - Math.sin(h1)) / leg.k, h: h1 };
  };
  legs.forEach((leg, li) => {
    const last = li === legs.length - 1;
    for (; i < n && (i * ds < s0 + leg.len || last); i++) { const p = at(leg, i * ds - s0); t.x[i] = p.x; t.z[i] = p.z; t.h[i] = p.h; t.k[i] = leg.k; }
    ({ x, z, h } = at(leg, leg.len)); s0 += leg.len;
  });
  return t;
}

const smin = (a, b, k) => { const e = Math.max(0, k - Math.abs(a - b)) / k; return Math.min(a, b) - (e * e * k) / 4; };
const smax = (a, b, k) => -smin(-a, -b, k);

/**
 * Plan one flight.
 * @param from { x, z, heading, y, ... } either on the ground ({ ground: true, roll }: lined up, lift-off after `roll`
 *   metres) or in the air ({ v, slope, lead }: current speed and slope, `lead` metres straight ahead first)
 * @param to either a landing { x, z, heading, y, land: true, rollout, exitSpeed, tan, finals: [metres] } where x, z is the
 *   touchdown point, or a point to pass over at cruise height { x, z, heading }
 * @param ground (x, z) => terrain height
 * Returns a track with `clear` (worst margin over what terrain clearance asks for; negative is too low) or null.
 * A generator that pauses after every variant it tries, so the work can be spread over frames.
 */
export function* planFlight(perf, from, to, ground) {
  let best = null;
  const h0 = from.heading * DEG; const h1 = to.heading * DEG;
  for (const steep of [1, 1.35]) for (const final of to.land ? to.finals : [0]) {
    const climb = perf.climb * steep;
    const lead = from.ground ? from.roll + perf.round / 2 + (perf.light ? 130 : 200) / climb : (from.lead ?? 200) + Math.max(0, from.v ** 2 - perf.vTurn ** 2) / 1.2;
    const p = { x: from.x + Math.sin(h0) * lead, z: from.z - Math.cos(h0) * lead, h: h0 };
    const q = { x: to.x - Math.sin(h1) * final, z: to.z + Math.cos(h1) * final, h: h1 };
    for (const way of turnPaths(p, q, perf.radius).slice(0, 2)) {
      const t = layTrack({ x: from.x, z: from.z, h: h0 }, [{ len: lead, k: 0 }, ...way.legs, { len: final + (to.land ? to.rollout : 0), k: 0 }]);
      t.lift = from.ground ? from.roll : 0;
      t.touch = to.land ? t.length - to.rollout : Infinity;
      yield;
      if (!profile(t, perf, from, to, climb, ground)) continue;
      if (t.clear >= 0) { speeds(t, perf, from, to); return t; }
      if (!best || t.clear > best.clear) best = t;
    }
  }
  if (best) speeds(best, perf, from, to);
  return best;
}

/** Heights along the track. False when the start is too high to get down in time. */
function profile(t, perf, from, to, climb, ground) {
  const every = Math.max(1, Math.round(210 / t.ds)); const terrain = [];
  let top = Math.max(from.y, to.land ? to.y : -Infinity) + (perf.light ? 450 : 1000);
  if (!from.ground) top = to.land ? to.y + (perf.light ? 450 : 1000) : 0;
  for (let i = 0; i < t.n; i += every) { const g = ground(t.x[i], t.z[i]); terrain.push(g); top = Math.max(top, g + (perf.light ? 300 : 500)); }
  if (!from.ground && from.y > top - 60 && from.y < top + 400) top = from.y + 60;
  const down = (s) => to.y + easedSlope(t.touch - s, to.tan, perf.round);
  if (to.land && !from.ground && down(0) < from.y + 60) return false;
  for (let i = 0; i < t.n; i++) {
    const s = i * t.ds;
    let y = from.ground ? from.y + easedSlope(s - t.lift, climb, perf.round) : from.y + easedSlope(s, climb, 500, from.slope ?? 0);
    // Cruise level, reached from above when the flight starts higher.
    const level = from.y > top ? smax(top, from.y + 60 - easedSlope(s, 0.05, 900), 60) : top;
    y = smin(y, level, 60);
    if (to.land) y = s >= t.touch ? to.y : smin(y, down(s), 60);
    t.y[i] = y;
  }
  t.slope0 = from.ground ? 0 : from.slope ?? 0;
  t.clear = Infinity;
  terrain.forEach((g, j) => {
    const s = j * every * t.ds;
    const away = Math.min(from.ground ? s - t.lift : s + 600, t.touch - s);
    if (away > 600) t.clear = Math.min(t.clear, t.y[j * every] - g - Math.min(120, 8 + (away - 600) * 0.03));
  });
  return true;
}

/** Squared speeds along the track, within what the type accelerates, slows down and turns at. */
function speeds(t, perf, from, to) {
  const { n, ds, v2 } = t;
  const exit = to.land ? to.exitSpeed ?? 12 : 0; const run = Math.max(1, t.length - t.touch);
  const brake = to.land ? Math.max(2.2, (perf.vTouch ** 2 - exit ** 2) / (2 * run)) : 0;
  const rollAcc = from.ground ? perf.vLift ** 2 / (2 * t.lift) : 0;
  for (let i = 0; i < n; i++) {
    const s = i * ds; let v = perf.vCruise;
    if (t.k[i]) v = perf.vTurn;
    if (to.land && s > t.touch - 2200) v = Math.min(v, perf.vTouch + (perf.vApp - perf.vTouch) * clamp((t.touch - s) / 400, 0, 1));
    v2[i] = v * v;
    if (s > t.touch) v2[i] = Math.max(exit ** 2, perf.vTouch ** 2 - 2 * 1.5 * (s - t.touch));
  }
  if (to.land) v2[n - 1] = exit ** 2;
  for (let i = n - 2; i >= 0; i--) v2[i] = Math.min(v2[i], v2[i + 1] + 2 * (i * ds >= t.touch ? brake : 0.5) * ds);
  v2[0] = from.ground ? 0 : Math.max((from.v ?? perf.vTurn) ** 2, 1);
  for (let i = 1; i < n; i++) {
    const s = i * ds;
    if (s <= t.lift) v2[i] = 2 * rollAcc * s; else v2[i] = Math.min(Math.max(v2[i], v2[i - 1] - 2 * 2 * ds * (s < t.touch ? 0.5 : 10)), v2[i - 1] + 2 * 0.7 * ds);
  }
}

/** State of the track `s` metres from its start, written into `out`. */
export function sampleTrack(t, s, out) {
  const f = clamp(s / t.ds, 0, t.n - 1); const i = Math.min(t.n - 2, Math.floor(f)); const u = f - i;
  const mix = (a) => a[i] + (a[i + 1] - a[i]) * u;
  // Heights follow a smooth curve through the points, so the climb angle has no steps.
  const a = t.y[i]; const b = t.y[i + 1]; const ma = i ? (b - t.y[i - 1]) / 2 : t.slope0 * t.ds; const mb = i < t.n - 2 ? (t.y[i + 2] - a) / 2 : b - a;
  const c2 = 3 * (b - a) - 2 * ma - mb; const c3 = 2 * (a - b) + ma + mb;
  out.x = mix(t.x); out.z = mix(t.z); out.y = a + u * (ma + u * (c2 + u * c3)); out.heading = mix(t.h) / DEG;
  out.v = Math.sqrt(Math.max(0, mix(t.v2)));
  out.slope = (ma + u * (2 * c2 + 3 * u * c3)) / t.ds;
  return out;
}

/** Turn rate per metre at `s` (positive to the right). */
export const trackCurve = (t, s) => t.k[clamp(Math.round(s / t.ds), 0, t.n - 1)];

/** Smooth first-order follow, independent of the frame rate. */
export const follow = (value, target, dt, time) => value + (target - value) * (1 - Math.exp(-dt / time));
/** Bank angle (radians, right positive) for a turn. */
export const bankFor = (curve, v) => Math.atan((curve * v * v) / G);
