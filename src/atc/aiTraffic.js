import { getAircraft } from '../aircraft/index.js';
import { createTrafficModel } from '../traffic/fleet.js';
import { Rng } from '../util/random.js';
import { approachFor, arrivalRoute, departureRoute, dirOf } from './geometry.js';
import {
  KT, PathFollower, TAXI_SPEED, TURN_IN, bodyPitch, easedSlope, exitSpeed, follow, glideTan, lineupPath, pushbackPaths, takeoffRoll, touchdownPoint, trafficPerf, wheelHeight,
} from '../traffic/motion.js';
import { layoutAirport, standPlacement } from '../world/airportLayout.js';

// AI aircraft that use the airport the player is at: departures taxi out from parked stands, wait
// for takeoff clearance and climb away; arrivals fly the final approach, land, vacate and taxi in.
// They are scripted (no flight model) but obey the same runway rules as the player, so the tower
// has real conflicts to manage.

const AIRLINES = ['Skyline', 'Northwind', 'Coastal', 'Summit', 'Meridian Air', 'Pioneer'];

const POOLS = {
  hub: ['narrowbody', 'narrowbody', 'regional', 'widebody', 'bizjet', 'turboprop72', 'jumbo'],
  regional: ['turboprop72', 'regional', 'regional', 'citation', 'narrowbody', 'kingair'],
  small: ['cessna172', 'caravan', 'cessna172', 'kingair', 'citation'],
  strip: ['cessna172', 'caravan'],
};
const AIRLINER = new Set(['narrowbody', 'regional', 'widebody', 'jumbo', 'turboprop72']);

export const DENSITY = {
  off: { arrivals: Infinity, departures: Infinity, max: 0 },
  light: { arrivals: 330, departures: 300, max: 3 },
  moderate: { arrivals: 190, departures: 170, max: 5 },
  busy: { arrivals: 135, departures: 100, max: 8 },
};

let flightNumber = 100;

class AiPlane {
  constructor(ops, role, id, variant, standIndex) {
    this.ops = ops;
    this.role = role;
    this.id = id;
    this.variant = variant;
    this.spec = getAircraft(id);
    this.standIndex = standIndex;
    this.state = 'new';
    this.stateTime = 0;
    this.speed = 0;
    this.pos = { x: 0, y: 0, z: 0 };
    this.heading = 0;
    this.pitch = 0;
    this.perf = trafficPerf(this.spec);
    this.gearUp = false;
    this.root = null;
    this.path = null;
    this.gone = false;
    this.goAround = false;
    this.cleared = false;
    flightNumber += 1 + Math.floor(Math.random() * 17);
    const airliner = AIRLINER.has(id);
    const airline = AIRLINES[variant % AIRLINES.length];
    this.callsign = airliner ? `${airline} ${flightNumber}` : `N${100 + (flightNumber * 7) % 800}${'ABCDEFGHJK'[flightNumber % 10]}${'LMNPQRSTUV'[(flightNumber * 3) % 10]}`;
    this.spoken = airliner ? `${airline} ${[...String(flightNumber)].join(' ')}` : `November ${[...String(this.callsign.slice(1, 4))].join(' ')} ${this.callsign.slice(4).split('').join(' ')}`;
    this.heavy = this.spec.mass.ref > 100000;
  }

  setModel(gearUp) {
    const old = this.root;
    const { root } = this.ops.model(this.id, this.variant, { gearUp });
    root.rotation.order = 'YZX';
    this.ops.scene.add(root);
    if (old) this.ops.scene.remove(old);
    this.root = root;
    this.gearUp = gearUp;
    this.#sync();
  }

  /** Height of the aircraft origin with the wheels on the runway (the nose may be raised). */
  get gearHeight() { return wheelHeight(this.spec, this.pitch); }

  /** Put the wheels `height` metres above the airport. */
  #height(height) { this.pos.y = this.ops.airport.elevation + this.gearHeight + height; }

  #sync() {
    if (!this.root) return;
    this.root.position.set(this.pos.x, this.pos.y, this.pos.z);
    this.root.rotation.set(0, Math.PI / 2 - (this.heading * Math.PI) / 180, this.pitch, 'YZX');
  }

  place(x, z, heading, height = 0) {
    this.pos.x = x; this.pos.z = z; this.pos.y = this.ops.airport.elevation + this.gearHeight + height;
    this.heading = heading;
    this.#sync();
  }

  #taxi(top, path, dt) { this.speed = Math.min(Math.max(path.limit(top), this.speed - 2 * dt), this.speed + 0.8 * dt); }

  setState(state) { this.state = state; this.stateTime = 0; }

  dispose() {
    if (this.root) this.ops.scene.remove(this.root);
    this.root = null;
    this.gone = true;
  }

  /** Seconds until the aircraft crosses the threshold (arrivals only). */
  etaToThreshold() {
    if (this.role !== 'arrival' || this.state !== 'final') return Infinity;
    return Math.max(0, this.distToThreshold) / Math.max(this.speed, 20);
  }

  update(dt) {
    this.stateTime += dt;
    const ops = this.ops;
    const ap = ops.approach;
    switch (this.state) {
      case 'pushback':
        this.speed = Math.min(this.speed + 0.3 * dt + 0.005, this.path.limit(1.8));
        this.path.advance(this.speed * dt);
        this.pos.x = this.path.x; this.pos.z = this.path.z; this.heading = (this.path.heading + 180) % 360;
        this.#height(0);
        if (this.path.done) { this.path = new PathFollower(this.outPath); this.path.heading = this.heading; this.speed = 0; this.setState('taxi_out'); }
        break;
      case 'taxi_out': {
        if (this.stateTime < 6 && this.pushed) break; // the tug leaves
        this.#taxi(TAXI_SPEED, this.path, dt);
        this.path.advance(this.speed * dt);
        this.pos.x = this.path.x; this.pos.z = this.path.z; this.heading = this.path.heading;
        if (this.path.done) { this.setState('hold'); this.speed = 0; }
        break;
      }
      case 'hold':
        this.speed = 0;
        break;
      case 'lineup': {
        const end = ops.activeEnd;
        if (!this.stateTime || !this.linePath) {
          this.linePath = new PathFollower(lineupPath(this.pos, this.depRoute.entry, dirOf(end.heading)));
          this.linePath.heading = this.heading;
        }
        this.#taxi(7, this.linePath, dt);
        this.linePath.advance(this.speed * dt);
        this.pos.x = this.linePath.x; this.pos.z = this.linePath.z; this.heading = this.linePath.heading;
        if (this.linePath.done) {
          const ap = approachFor(ops.airport, end.id); const l = ap.local(this.pos.x, this.pos.z);
          this.dep = { dir: ap.dir, heading: end.heading };
          this.rollDist = takeoffRoll(this.spec, ap.length - l.along);
          this.run = 0; this.setState('roll'); this.cleared = true;
        }
        break;
      }
      case 'roll':
      case 'climb': {
        const { perf } = this; const { dir, heading } = this.dep;
        if (this.state === 'roll') this.speed += (perf.vLift ** 2 / (2 * this.rollDist)) * Math.min(1, 0.3 + this.stateTime * 0.35) * dt;
        else this.speed += Math.min(0.7, Math.max(0, (this.spec.speeds.vy * KT - this.speed) * 0.2)) * dt;
        this.run += this.speed * dt;
        this.pos.x += dir.x * this.speed * dt; this.pos.z += dir.z * this.speed * dt;
        this.heading += (((heading - this.heading + 540) % 360) - 180) * (1 - Math.exp(-dt));
        // The nose comes up just before lift-off, then the climb builds up over a few seconds.
        const before = this.air ?? 0;
        if (this.state === 'climb') this.air = easedSlope(this.run - this.liftRun, perf.climb, perf.round);
        const slope = this.state === 'climb' ? (this.air - before) / Math.max(0.01, this.speed * dt) : 0;
        const up = this.state === 'climb' ? bodyPitch(slope, this.speed, perf) : this.speed > perf.vLift * 0.93 ? 0.11 : 0;
        this.pitch = follow(this.pitch, up, dt, 1.1);
        this.#height(this.air ?? 0);
        if (this.state === 'roll' && this.speed >= perf.vLift) { this.liftRun = this.run; this.air = 0; this.setState('climb'); }
        if (!this.gearUp && (this.air ?? 0) > 40) this.setModel(true);
        if (Math.hypot(this.pos.x - ops.airport.x, this.pos.z - ops.airport.z) > 18000) this.dispose();
        break;
      }
      case 'final': {
        const { perf } = this;
        const d = Math.max(0, this.distToThreshold);
        const v = d < 300 ? perf.vTouch : perf.vApp + Math.min(1, Math.max(0, (d - 3500) / 6000)) * 45 * KT;
        this.speed += Math.max(-1.5, Math.min(1.5, (v - this.speed) * 0.3)) * dt;
        this.pos.x += ap.dir.x * this.speed * dt;
        this.pos.z += ap.dir.z * this.speed * dt;
        // Down the glidepath to the touchdown point, with the flare easing the descent to nothing.
        const { along } = ap.local(this.pos.x, this.pos.z);
        this.distToThreshold = -along;
        const left = ops.touchAlong - along; const tan = glideTan(ap.length);
        const slope = -tan * Math.min(1, Math.max(0, left) / perf.round);
        this.pitch = follow(this.pitch, left < perf.round ? 0.085 : bodyPitch(slope, this.speed, perf), dt, 1.2);
        this.#height(easedSlope(left, tan, perf.round));
        if (left <= 0) {
          this.touchdownAlong = along;
          this.setState('rollout');
          this.route = arrivalRoute(ops.airport, ap.end.id, this.standIndex, along, this.speed ** 2 / 4.4);
          ops.onAiEvent?.({ type: 'landed', plane: this });
        } else if (this.goAround) { this.vy = slope * this.speed; this.setState('goaround'); }
        break;
      }
      case 'goaround': {
        // Power up, level off, then climb away.
        this.speed += Math.max(-1, Math.min(1, this.perf.vApp * 1.15 - this.speed)) * dt;
        this.vy = Math.min(this.speed * this.perf.climb, this.vy + 1.6 * dt);
        this.pitch = follow(this.pitch, bodyPitch(this.vy / this.speed, this.speed, this.perf), dt, 1.2);
        this.pos.x += ap.dir.x * this.speed * dt;
        this.pos.z += ap.dir.z * this.speed * dt;
        this.pos.y = Math.max(ops.airport.elevation + this.gearHeight, this.pos.y + this.vy * dt);
        if (!this.gearUp && this.vy > 2) this.setModel(true);
        if (this.stateTime > 150) this.dispose();
        break;
      }
      case 'rollout': {
        const first = this.route.points[0];
        const togo = ap.local(first.x, first.z).along - TURN_IN - ap.local(this.pos.x, this.pos.z).along;
        // Brake along a profile that reaches taxi speed at the exit point.
        const off = exitSpeed(this.route.points, ap.heading);
        const need = (this.speed ** 2 - off ** 2) / (2 * Math.max(8, togo - 15));
        if (this.speed > off) this.speed = Math.max(off, this.speed - Math.max(this.speed > 14 ? 1.5 : 0, need > 1.9 ? need : 0) * dt);
        this.pitch = this.stateTime < 1.5 ? this.pitch : follow(this.pitch, 0, dt, 1.3);
        this.#height(0);
        const step = Math.min(this.speed * dt, Math.max(0, togo));
        this.pos.x += ap.dir.x * step; this.pos.z += ap.dir.z * step;
        this.heading = ap.heading;
        if (togo <= step + 0.01) {
          const points = [{ x: this.pos.x, z: this.pos.z }, ...this.route.points];
          const p = standPlacement(ops.airport.layout.stands[this.standIndex], this.spec);
          points[points.length - 1] = { x: p.x, z: p.z };
          this.path = new PathFollower(points);
          this.path.heading = this.heading;
          this.setState('exit');
        }
        break;
      }
      case 'exit':
      case 'taxi_in': {
        this.#taxi(TAXI_SPEED, this.path, dt);
        this.path.advance(this.speed * dt);
        this.pos.x = this.path.x; this.pos.z = this.path.z; this.heading = this.path.heading;
        this.pitch = follow(this.pitch, 0, dt, 1); this.#height(0);
        if (this.state === 'exit' && Math.abs(ap.local(this.pos.x, this.pos.z).lateral) > ap.runway.width / 2 + this.spec.geometry.length * 0.4) { ops.onAiEvent?.({ type: 'vacated', plane: this }); this.setState('taxi_in'); }
        if (this.path.done) { this.setState('parked'); this.speed = 0; }
        break;
      }
      case 'parked':
        this.speed = 0;
        if (this.stateTime > 150) this.dispose();
        break;
      default: break;
    }
    this.#sync();
  }
}

export class AirportOps {
  /**
   * @param o {scene, airport, group (airport group with userData.parked), density, seed, ambient (AirTraffic), model (a stand-in for createTrafficModel in tests)}
   */
  constructor(o) {
    this.scene = o.scene;
    this.model = o.model ?? createTrafficModel;
    this.airport = o.airport;
    layoutAirport(o.airport);
    this.group = o.group;
    this.density = DENSITY[o.density] ?? DENSITY.moderate;
    this.rng = new Rng((o.seed ?? 7) ^ 0x7a7a);
    this.planes = [];
    this.hidden = new Map(); // stand -> parked entry hidden because an AI plane took it
    this.activeEnd = null;
    this.approach = null;
    this.depRoute = null;
    this.timers = { arrival: this.rng.range(25, 70), departure: this.rng.range(20, 50) };
    this.holdAll = false; // emergency: nothing new moves
    this.runwayOccupied = null; // plane or 'player'
    this.onAiEvent = null;
    this.pool = POOLS[o.airport.cls] ?? POOLS.small;
    this.ambient = o.ambient ?? null; // the free-flying traffic (AirTraffic), which may still be finishing a landing here
  }

  /** Choose the runway end in use (the traffic and tower both follow it). */
  setActiveEnd(endId) {
    if (this.activeEnd?.id === endId) return;
    this.approach = approachFor(this.airport, endId);
    this.activeEnd = this.approach.end;
    this.touchAlong = touchdownPoint(this.approach.length);
    // Stands are matched to the route when a plane is created.
  }

  #standFor(role) {
    const parked = this.group?.userData.parked ?? [];
    const stands = this.airport.layout?.stands ?? [];
    const busy = new Set(this.planes.filter((p) => !p.gone && p.state !== 'climb').map((p) => p.standIndex));
    if (role === 'departure') {
      const options = parked.filter((e) => e.root.visible && !busy.has(e.stand));
      return options.length ? this.rng.pick(options) : null;
    }
    const taken = new Set([...busy, ...(this.ambient?.standsAt(this.airport) ?? []), ...parked.filter((e) => e.root.visible).map((e) => e.stand)]);
    const free = stands.map((_, i) => i).filter((i) => !taken.has(i));
    return free.length ? { stand: this.rng.pick(free) } : null;
  }

  spawnDeparture() {
    const entry = this.#standFor('departure');
    if (!entry) return null;
    const plane = new AiPlane(this, 'departure', entry.id, entry.root.userData.variant ?? 0, entry.stand);
    entry.root.visible = false;
    plane.parkedEntry = entry;
    const route = departureRoute(this.airport, this.activeEnd.id, entry.stand);
    plane.depRoute = route;
    const spot = standPlacement(this.airport.layout.stands[entry.stand], plane.spec);
    const push = pushbackPaths([{ x: spot.x, z: spot.z }, ...route.points.slice(1)], plane.spec.geometry.length * 0.9);
    plane.outPath = push.out; plane.pushed = !!push.back;
    plane.path = new PathFollower(push.back ?? push.out);
    plane.setModel(false);
    plane.place(spot.x, spot.z, spot.heading);
    plane.setState(push.back ? 'pushback' : 'taxi_out');
    this.planes.push(plane);
    return plane;
  }

  spawnArrival(startDistance = 11000) {
    const slot = this.#standFor('arrival');
    if (!slot) return null;
    const id = this.rng.pick(this.pool);
    const plane = new AiPlane(this, 'arrival', id, this.rng.int(0, 7), slot.stand);
    // Short fields cannot take heavy aircraft.
    if (plane.spec.minRunway > this.approach.length) return null;
    const p = this.approach.before(startDistance, 0);
    plane.setModel(false);
    plane.pitch = 0.04;
    plane.place(p.x, p.z, this.approach.heading, easedSlope(startDistance + this.touchAlong, glideTan(this.approach.length), plane.perf.round));
    plane.speed = plane.spec.speeds.vapp * KT + 40 * KT;
    plane.distToThreshold = startDistance;
    plane.setState('final');
    this.planes.push(plane);
    return plane;
  }

  /** Arrivals on final, nearest first. */
  arrivalsOnFinal() {
    return this.planes.filter((p) => !p.gone && p.role === 'arrival' && p.state === 'final').sort((a, b) => a.distToThreshold - b.distToThreshold);
  }

  /** Seconds until the next arrival (AI) reaches the threshold. */
  nextArrivalEta() {
    const list = this.arrivalsOnFinal();
    return Math.min(list.length ? list[0].etaToThreshold() : Infinity, this.ambient?.arrivalEta(this.airport) ?? Infinity);
  }

  waitingDeparture() {
    return this.planes.find((p) => !p.gone && p.role === 'departure' && p.state === 'hold') ?? null;
  }

  /** The same, counting only the aircraft of this class. */
  runwayBusyOwn() {
    return this.planes.some((p) => !p.gone && (['lineup', 'roll', 'rollout'].includes(p.state) || p.state === 'exit'));
  }

  /** Is anything on or about to use the runway? */
  runwayBusy() {
    return this.runwayBusyOwn() || !!this.ambient?.onRunway(this.airport);
  }

  releaseDeparture(plane) {
    plane.setState('lineup');
    plane.depRoute = plane.depRoute ?? this.depRoute;
    this.depRoute = plane.depRoute;
  }

  /** Called by the tower when the player will use the runway: AI arrivals too close must go around. */
  clearRunwayFor(playerBusy) {
    this.playerOnRunway = playerBusy;
  }

  update(dt, player) {
    if (!this.activeEnd) return;
    // Spawning.
    const active = this.planes.filter((p) => !p.gone).length;
    if (!this.holdAll && active < this.density.max) {
      this.timers.arrival -= dt;
      this.timers.departure -= dt;
      if (this.timers.arrival <= 0) {
        const eta = this.nextArrivalEta();
        const playerEta = player?.etaToThreshold ?? Infinity;
        // Spawn time at the threshold, about two minutes from now; keep it a minute clear of the player and the AI ahead.
        const mine = 11000 / 85;
        const clear = (eta === Infinity || Math.abs(eta - mine) > 70 && eta > 25) && Math.abs(playerEta - mine) > 70;
        if (clear && this.spawnArrival()) this.timers.arrival = this.density.arrivals * this.rng.range(0.7, 1.3);
        else this.timers.arrival = 8;
      }
      if (this.timers.departure <= 0) {
        if (this.spawnDeparture()) this.timers.departure = this.density.departures * this.rng.range(0.7, 1.3);
        else this.timers.departure = 15;
      }
    }
    // Tower sequencing for AI departures.
    const waiting = this.waitingDeparture();
    if (waiting && !this.holdAll) {
      const playerBlocking = player?.onRunway || player?.cleared;
      const arrivalSoon = this.nextArrivalEta() < 70 || (player?.etaToThreshold ?? Infinity) < 90;
      if (!this.runwayBusy() && !arrivalSoon && !playerBlocking) this.releaseDeparture(waiting);
    }
    // Arrivals go around if the runway is blocked when they are about to land.
    for (const p of this.arrivalsOnFinal()) {
      if (p.distToThreshold < 1600 && !p.goAround && (this.playerBlockingRunway || this.ambient?.onRunway(this.airport) || this.planes.some((q) => q !== p && ['lineup', 'roll'].includes(q.state)))) {
        p.goAround = true;
        this.onAiEvent?.({ type: 'goaround', plane: p });
      }
    }
    for (const p of [...this.planes]) {
      p.update(dt);
      if (p.gone) {
        this.planes.splice(this.planes.indexOf(p), 1);
        if (p.parkedEntry && !p.parkedEntry.root.visible && p.role === 'departure') { /* the stand stays empty */ }
      }
    }
  }

  dispose() {
    for (const p of this.planes) p.dispose();
    for (const e of this.group?.userData.parked ?? []) e.root.visible = true;
    this.planes.length = 0;
  }
}

