// The pilot's route: waypoints set on the chart, each with an optional altitude. The first one is active; its bearing
// shows on the compass and the autopilot's NAV mode flies the leg to it. Turns start early enough to roll out on the next
// leg, so the faster the aircraft, the sooner it leaves the corner. An approach adds its own fixes down to the runway.

const MAX = 20;
const DEG = 180 / Math.PI;
const G = 9.81;
const FT = 3.28084;
const TAN3 = Math.tan(3 / DEG);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const bearing = (dx, dz) => (Math.atan2(dx, -dz) * DEG + 360) % 360;
const angle = (a) => ((a % 360) + 540) % 360 - 180;

export class Waypoints {
  constructor() {
    this.list = []; // { x, z, name, alt?: feet, approach?: { airport, endId }, kind? }
    this.from = null; // where the present leg begins { x, z }
    this.onReach = null; // (waypoint) => void
    this.counter = 0;
    this.max = MAX;
  }

  get active() { return this.list[0] ?? null; }
  get hasAltitudes() { return this.list.some((w) => w.alt != null); }

  /** Add a waypoint at the end, or before position `at`. Returns it, or null when the route is full. */
  add(x, z, name, extra = {}, at = null) {
    if (this.list.length >= MAX) return null;
    const last = this.list.at(-1);
    if (at == null && last && Math.hypot(last.x - x, last.z - z) < 30) return last; // a double click
    const wpt = { x, z, name: name ?? `WPT${++this.counter}`, ...extra };
    if (at == null) this.list.push(wpt); else this.list.splice(at, 0, wpt);
    if (this.list[0] === wpt) this.from = null;
    return wpt;
  }

  move(index, x, z) {
    const w = this.list[index];
    if (!w) return;
    w.x = x; w.z = z;
    if (w.kind) { w.name = `WPT${++this.counter}`; delete w.kind; delete w.approach; } // it is not that place any more
    if (index === 0) this.from = null;
  }

  remove(index) { this.list.splice(index, 1); if (index === 0) this.from = null; }

  /** Make waypoint `index` the active one (the ones before it are dropped) and fly straight to it. */
  direct(index) { this.list.splice(0, index); this.from = null; }

  clear() { this.list.length = 0; this.counter = 0; this.from = null; }

  /** Replace the end of the route with the fixes of an approach: intermediate fix, glide path fix, runway. Returns false when there is no room. */
  loadApproach(airport, end, spec, groundHeight = () => 0) {
    this.list = this.list.filter((w) => !w.approach);
    const d = { x: Math.sin(end.heading / DEG), z: -Math.cos(end.heading / DEG) };
    const faf = clamp(spec.speeds.vapp * 62, 5200, 11000); const inter = faf + clamp(spec.speeds.vapp * 45, 3500, 9000);
    const height = (dist) => Math.round(((airport.elevation + 12 + dist * TAN3) * FT) / 100) * 100;
    if (this.list.length > MAX - 3) return false;
    // The last waypoint is dropped when it is the airport itself: the approach goes there.
    while (this.list.length && Math.hypot(this.list.at(-1).x - airport.x, this.list.at(-1).z - airport.z) < 2500) this.list.pop();
    const at = (dist) => ({ x: end.threshold.x - d.x * dist, z: end.threshold.z - d.z * dist });
    let high = 0;
    for (let k = faf; k <= inter; k += 500) { const p = at(k); high = Math.max(high, groundHeight(p.x, p.z)); }
    const base = height(faf); const safe = Math.max(base, Math.ceil(((high + 300) * FT) / 100) * 100);
    const info = { airport, endId: end.id }; const a = at(inter); const b = at(faf);
    this.list.push({ ...a, name: `${end.id} INT`, alt: safe, approach: info, kind: 'fix' }, { ...b, name: `${end.id} GP`, alt: base, approach: info, kind: 'fix' },
      { x: end.threshold.x, z: end.threshold.z, name: `RW${end.id}`, alt: Math.round((airport.elevation + 15) * FT), approach: info, kind: 'runway' });
    if (this.list.length === 3) this.from = null;
    return true;
  }

  /** Bearing (degrees true) and distance (m) from the aircraft to the active waypoint, or null. */
  to(model) {
    const w = this.active;
    if (!w) return null;
    const dx = w.x - model.pos.x;
    const dz = w.z - model.pos.z;
    return { name: w.name, brg: bearing(dx, dz), dist: Math.hypot(dx, dz), x: w.x, z: w.z, alt: w.alt };
  }

  /** Every leg with course, distance, time and fuel to go; the first starts at the aircraft. */
  legs(model) {
    const gs = Math.max(Math.hypot(model.vel.x, model.vel.z), model.gear.weightOnWheels ? model.spec.speeds.cruise * 0.5144 * 0.9 : model.spec.speeds.vapp * 0.5144 * 0.8);
    const flow = model.engines.reduce((s, e) => s + e.fuelFlow, 0);
    let x = model.pos.x; let z = model.pos.z; let total = 0;
    return this.list.map((w) => {
      const dx = w.x - x; const dz = w.z - z; const dist = Math.hypot(dx, dz);
      total += dist; x = w.x; z = w.z;
      return { w, brg: bearing(dx, dz), dist, total, eta: total / gs, fuel: (total / gs) * flow };
    });
  }

  /** Distance before the active waypoint at which the turn onto the next leg has to begin, m. */
  lead(model) {
    const w = this.active; const next = this.list[1];
    if (!next) return 700;
    const v = Math.max(Math.hypot(model.vel.x, model.vel.z), 20);
    const inbound = this.from ? bearing(w.x - this.from.x, w.z - this.from.z) : bearing(w.x - model.pos.x, w.z - model.pos.z);
    const turn = Math.abs(angle(bearing(next.x - w.x, next.z - w.z) - inbound));
    const radius = (v * v) / (G * Math.tan((model.spec.class === 'Fighter' ? 38 : 22) / DEG));
    return clamp(radius * Math.tan(Math.min(turn, 120) / 2 / DEG) + v * 2, 300, Math.max(900, Math.hypot(w.x - next.x, w.z - next.z) * 0.9));
  }

  /** Call regularly: drops the active waypoint once reached. */
  update(model) {
    const w = this.active;
    if (!w) return;
    if (!this.from) this.from = { x: model.pos.x, z: model.pos.z };
    const dx = w.x - model.pos.x; const dz = w.z - model.pos.z; const dist = Math.hypot(dx, dz);
    const lead = this.lead(model);
    // Also when it went by off to the side: past abeam, and not much further away than a turn.
    const lx = w.x - this.from.x; const lz = w.z - this.from.z; const leg = Math.hypot(lx, lz);
    const past = leg > 1 && (dx * lx + dz * lz) / leg < 0 && dist < Math.max(lead * 2, 2500);
    if (dist >= lead && !past) return;
    this.list.shift();
    this.from = { x: w.x, z: w.z };
    this.onReach?.(w);
  }
}
