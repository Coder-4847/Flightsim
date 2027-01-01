import * as THREE from 'three';
import { approachFor, arrivalRoute, bestEnd, departureRoute, dirOf, headingOf } from '../atc/geometry.js';
import { Rng } from '../util/random.js';
import { layoutAirport, standPlacement } from '../world/airportLayout.js';
import { createTrafficModel } from './fleet.js';
import {
  PathFollower, TAXI_SPEED, bankFor, TURN_IN, bodyPitch, exitSpeed, follow, glideTan, lineupPath, planFlight, pushbackPaths, sampleTrack, takeoffRoll, touchdownPoint,
  trackCurve, trafficPerf, wheelHeight,
} from './motion.js';

// Free-flying traffic: aircraft going about their day between the airports of a map. Each one takes off from a
// runway, flies a planned track (see motion.js), lands on a runway, taxis to a stand, waits and leaves again.
// The airport where the player's tower runs its own traffic (`ops`, atc/aiTraffic.js) is left to that traffic.
// At airports too far away to be drawn the time on the ground is skipped.

const FLEET = [['narrowbody', 3], ['regional', 2], ['turboprop72', 2], ['widebody', 1], ['jumbo', 1], ['bizjet', 2], ['citation', 1], ['kingair', 1], ['caravan', 1], ['cessna172', 2]];
const WIDE = new Set(['widebody', 'jumbo']);
const EDGE = 43000; // flights to other regions leave the map at this distance from its centre
const GROUND = new Set(['vacate', 'parked', 'pushback', 'tug', 'taxi', 'hold', 'lineup']);
const AIRBORNE = new Set(['final', 'climb', 'goaround']);
const DIVERT = 12000; // closer to touchdown than this a flight carries on with its landing

export class AirTraffic {
  /** @param o { built(code) => airport group or undefined, model(id, n, opts) => { root, spec } } */
  constructor(scene, map, count = 8, { built = () => undefined, model = createTrafficModel } = {}) {
    this.scene = scene;
    this.map = map;
    this.built = built;
    this.model = model;
    this.group = new THREE.Group();
    scene.add(this.group);
    this.count = count;
    this.player = null; // { x, y, z } of the player's aircraft
    this.ops = null; // the tower's traffic at the player's airport
    this.wind = { x: 0, z: 0 };
    this.ground = (x, z) => Math.max(map.hf.height(x, z), map.hf.waterLevel(x, z) ?? -Infinity);
    this.reset();
  }

  /** Everybody back to where they were when the flight began. */
  reset() {
    this.group.clear(); this.flights = []; this.ops = null; this.player = null; this.wind.x = this.wind.z = 0;
    this.rng = new Rng(this.map.seed ?? 1234);
    const pool = FLEET.flatMap(([id, w]) => Array(w).fill(id));
    for (let i = 0; i < this.count; i++) this.flights.push(this.#spawn(this.rng.pick(pool), i));
  }

  #spawn(id, n) {
    const up = this.model(id, n, { gearUp: true }); const down = this.model(id, n, { gearUp: false });
    const root = new THREE.Group();
    root.rotation.order = 'YZX';
    root.add(up.root, down.root);
    this.group.add(root);
    const f = { root, spec: up.spec, id, perf: trafficPerf(up.spec), up: up.root, down: down.root, state: 'away', time: 0, wait: 0, speed: 0, pitch: 0, bank: 0, heading: 0, x: 0, y: 0, z: 0, at: null, to: null, stand: null, now: {} };
    f.at = this.rng.pick(this.#fields(f));
    // Spread the fleet along its first flights.
    this.#depart(f); this.#think(f);
    if (this.#depart(f)) f.s = f.track.lift + 2500 + this.rng.float() * Math.max(0, (f.to ? f.track.touch - 6000 : f.track.length) - f.track.lift - 2500);
    this.#fly(f, 0);
    f.pitch = bodyPitch(f.now.slope, f.speed, f.perf); f.bank = bankFor(trackCurve(f.track, f.s), f.speed);
    this.#pose(f);
    return f;
  }

  // ---- questions the tower asks -------------------------------------------------------------------------------------

  /** Stands taken (or about to be) by this traffic. */
  standsAt(airport) { return this.flights.filter((f) => f.stand != null && (f.state === 'fly' ? f.to : f.at) === airport).map((f) => f.stand); }

  /** Is one of these aircraft on a runway of `airport`, or about to enter it? */
  onRunway(airport, except = null) {
    return this.flights.some((f) => f !== except && (
      (f.at === airport && (f.state === 'lineup' || (f.state === 'vacate' && !f.clear) || (f.state === 'fly' && f.s < f.track.lift)))
      || (f.to === airport && f.state === 'fly' && f.s >= f.track.touch)));
  }

  /** Seconds until the next of them crosses the threshold at `airport`. */
  arrivalEta(airport, except = null) {
    let eta = Infinity;
    for (const f of this.flights) if (f !== except && f.to === airport && f.state === 'fly' && f.s < f.track.touch) eta = Math.min(eta, (f.track.touch - f.s) / Math.max(f.speed, 25));
    return eta;
  }

  // ---- choosing where to go -----------------------------------------------------------------------------------------

  #managed(airport) { return !!this.ops && this.ops.airport === airport && this.ops.density.max > 0; }

  #fields(f) { return this.map.airports.filter((a) => a.runways[0].length >= f.spec.minRunway * 1.02); }

  /** A stand nobody uses at a built airport (null when full), or undefined when the airport is not drawn. */
  #freeStand(f, airport) {
    const group = this.built(airport.code); if (!group) return undefined;
    const { stands } = layoutAirport(airport);
    const taken = new Map(); // stand -> is it a wide-body?
    for (const o of this.flights) if (o !== f && o.stand != null && (o.state === 'fly' ? o.to : o.at) === airport) taken.set(o.stand, WIDE.has(o.id));
    for (const e of group.userData.parked ?? []) if (e.root.visible) taken.set(e.stand, WIDE.has(e.id));
    if (this.ops?.airport === airport) for (const p of this.ops.planes) if (!p.gone) taken.set(p.standIndex, WIDE.has(p.id));
    const free = stands.map((_, i) => i).filter((i) => !taken.has(i) && !(WIDE.has(f.id) && (taken.get(i - 2) || taken.get(i + 2))));
    // The middle stand is the player's start position: last choice.
    const mid = Math.floor(stands.length / 2); const good = free.filter((i) => i !== mid);
    return good.length ? this.rng.pick(good) : free[0] ?? null;
  }

  /** The runway end in use, and the other one. */
  #ends(airport) {
    const first = this.ops?.airport === airport && this.ops.activeEnd ? this.ops.activeEnd : bestEnd(airport, this.wind, airport.runways[0]).end;
    return [first, ...airport.runways[0].ends.filter((e) => e !== first)];
  }

  /** Where a landing on `end` touches down and leaves the runway. */
  #landing(f, airport, end) {
    const ap = approachFor(airport, end.id); const touch = touchdownPoint(ap.length); const stop = f.perf.vTouch ** 2 / 4.4;
    const { points, exitAlong = Math.min(touch + stop + 200, ap.length - 60) } = arrivalRoute(airport, end.id, 0, touch, stop);
    const p = ap.before(-touch);
    return {
      x: p.x, z: p.z, heading: end.heading, y: airport.elevation, land: true, tan: glideTan(ap.length), touch, rollout: exitAlong - touch - TURN_IN, exitSpeed: exitSpeed(points, end.heading), end,
      finals: f.perf.light ? [3200, 2200, 5000, 7500] : [8000, 6000, 10500, 14000],
    };
  }

  /** Look for the next flight from the given starts ({ from, end }) to a suitable airport, or out of the map. A generator, see planFlight. */
  * #search(f, starts, avoid) {
    const here = starts[0].from; const fields = this.#fields(f).filter((a) => a !== avoid && !this.#managed(a) && Math.hypot(a.x - here.x, a.z - here.z) > 5000 && this.#freeStand(f, a) !== null);
    const order = fields.map((a) => ({ a, k: this.rng.float() + (this.flights.some((o) => o !== f && o.to === a) ? 1 : 0) })).sort((p, q) => p.k - q.k).map((o) => o.a);
    let best = null; const good = () => best?.track.clear >= 0; const { ground, rng } = this;
    const consider = function* (goals, airport) {
      for (const goal of goals) for (const start of starts) {
        const track = yield* planFlight(f.perf, start.from, goal, ground);
        if (track && (!best || track.clear > best.track.clear)) best = { track, goal, airport };
        if (good()) return;
      }
    };
    const away = () => {
      const a = Math.atan2(here.x, -here.z) + rng.range(-0.9, 0.9); const x = Math.sin(a) * EDGE; const z = -Math.cos(a) * EDGE;
      return consider([{ x, z, heading: headingOf(x - here.x, z - here.z) }], null);
    };
    const far = Math.hypot(here.x, here.z) > EDGE * 0.8;
    if (!far && (!order.length || (!f.perf.light && rng.chance(0.2)))) yield* away();
    for (const a of order.slice(0, 3)) if (!good()) yield* consider(this.#ends(a).map((e) => this.#landing(f, a, e)), a);
    if (!good()) yield* away();
    return best;
  }

  #follow(f, best) {
    f.track = best.track; f.goal = best.goal; f.to = best.airport; f.s = 0; f.looked = false;
    f.stand = f.to ? this.#freeStand(f, f.to) ?? null : null; // kept for it from now on
    f.next = null; this.#set(f, 'fly');
  }

  /** Ways to take off from the airport the flight is at: lined up where it stands on runway end `end`, or from either end. */
  #starts(f, end = null) {
    const airport = f.at;
    return (end ? [end] : this.#ends(airport)).map((e) => {
      const ap = approachFor(airport, e.id); const { entry } = departureRoute(airport, e.id, 0);
      const { x, z } = end ? f : { x: entry.x + ap.dir.x * 65, z: entry.z + ap.dir.z * 65 };
      return { from: { x, z, heading: e.heading, y: airport.elevation, ground: true, roll: takeoffRoll(f.spec, ap.length - ap.local(x, z).along) } };
    });
  }

  /** Get a flight plan for a take-off; true once it is under way (the search takes a number of frames). */
  #depart(f, end = null) {
    f.next ??= { search: this.#search(f, this.#starts(f, end), f.at) };
    if (!f.next.done) return false;
    const { best } = f.next; f.next = null;
    if (!best) return false;
    this.#follow(f, best); f.speed = 0; this.#fly(f, 0);
    return true;
  }

  /** Change of plan in the air: a few seconds from now, leave the track for somewhere else. */
  #replan(f, avoid, lead) {
    const s = Math.min(f.track.length, f.s + f.speed * 3.5); const p = sampleTrack(f.track, s, {});
    f.next = { at: s, search: this.#search(f, [{ from: { x: p.x, z: p.z, y: p.y, heading: p.heading, v: p.v, slope: p.slope, lead } }], avoid) };
  }

  /** Work on the searches: a little every frame, or all of one flight's when it is needed now. */
  #think(one = null) {
    const f = one ?? this.flights.find((o) => o.next && !o.next.done); if (!f) return;
    for (let n = 0; n < (one ? Infinity : 2); n++) {
      const r = f.next.search.next();
      if (r.done) { f.next.best = r.value; f.next.done = true; return; }
    }
  }

  // ---- runway rules ---------------------------------------------------------------------------------------------------

  #playerNear(airport, before, height) {
    const p = this.player; if (!p || p.y > airport.elevation + height) return false;
    if (before > 500 && p.y < airport.elevation + 12) return false; // on the ground: only in the way on the runway itself
    return airport.runways[0].ends.some((e) => { const l = approachFor(airport, e.id).local(p.x, p.z); return l.along > -before && l.along < airport.runways[0].length / 2 + 60 && Math.abs(l.lateral) < (before > 500 ? 400 : airport.runways[0].width / 2 + 12); });
  }

  #opsBusy(airport) { return this.ops?.airport === airport && this.ops.runwayBusyOwn(); }

  #blocked(f, airport) { return this.onRunway(airport, f) || this.#opsBusy(airport) || this.#playerNear(airport, 60, 30); }

  #mayTakeOff(f) {
    const a = f.at;
    if (this.#blocked(f, a) || this.#playerNear(a, 7000, 700)) return false;
    if (this.arrivalEta(a, f) < 75 || (this.ops?.airport === a && this.ops.nextArrivalEta() < 70)) return false;
    return !this.flights.some((o) => o !== f && o.at === a && o.state === 'fly' && o.s < o.track.lift + 3500);
  }

  // ---- moving ------------------------------------------------------------------------------------------------------------

  #set(f, state) { f.state = state; f.time = 0; }

  #fly(f, dt) {
    let t = f.track;
    f.s += Math.max(f.speed, f.s < 1 ? 0.1 : 0) * dt;
    if (f.next && f.s >= f.next.at) {
      if (!f.next.done) this.#think(f);
      const { best, at } = f.next; const over = f.s - at; f.next = null;
      if (best) { this.#follow(f, best); f.s = over; f.at = null; t = f.track; }
    }
    const end = f.s >= t.length; const n = sampleTrack(t, Math.min(f.s, t.length), f.now);
    const roll = f.s < t.lift; const landed = f.s >= t.touch;
    f.speed = n.v;
    f.x = n.x; f.z = n.z; f.heading = n.heading;
    f.bank = roll || landed ? follow(f.bank, 0, dt, 0.4) : follow(f.bank, bankFor(trackCurve(t, f.s + f.speed), f.speed), dt, 1.6);
    const left = t.touch - f.s;
    const pitch = roll ? (f.speed > f.perf.vLift * 0.93 ? 0.11 : 0) : landed ? (f.s - t.touch > f.speed * 1.5 ? 0 : 0.085) : left < f.perf.round ? 0.085 : bodyPitch(n.slope, f.speed, f.perf);
    f.pitch = follow(f.pitch, pitch, dt, 1.2);
    f.y = n.y;
    // Gear: up once climbing away, down on the final approach.
    f.gear = (f.at && f.s < t.lift + 600) || left < (f.perf.light ? 3000 : 5500);
    if (f.next) return;
    if (!f.to) { if (t.length - f.s < 1200) this.#replan(f, null, 300); return; }
    if (left > DIVERT && f.s > t.lift + 1500 && this.#managed(f.to)) this.#replan(f, f.to, 300);
    else if (left < 1500 && left > 700 && !f.looked) {
      f.looked = true;
      const ahead = this.flights.some((o) => o !== f && o.to === f.to && o.state === 'fly' && o.s < o.track.touch && o.track.touch - o.s < left);
      f.stand ??= this.#freeStand(f, f.to) ?? null;
      const full = f.stand == null && this.built(f.to.code);
      if (ahead || full || this.#blocked(f, f.to)) this.#replan(f, f.to, 1800);
    } else if (end) this.#vacate(f);
  }

  #vacate(f) {
    const { end, touch } = f.goal; const a = f.to;
    f.at = a; f.to = null;
    if (f.stand == null) { this.#leaveView(f); return; }
    const { points } = arrivalRoute(a, end.id, f.stand, touch, f.perf.vTouch ** 2 / 4.4);
    const p = standPlacement(a.layout.stands[f.stand], f.spec);
    f.path = new PathFollower([{ x: f.x, z: f.z }, ...points.slice(0, -1), { x: p.x, z: p.z }]);
    f.path.heading = f.heading; f.ap = approachFor(a, end.id); f.clear = false; f.speed = Math.max(f.speed, 3);
    this.#set(f, 'vacate');
  }

  /** On the ground at an airport that is not drawn: gone until it is time for the next flight. */
  #leaveView(f) { f.stand = null; f.wait = this.rng.range(20, 80); f.speed = 0; this.#set(f, 'away'); }

  #taxi(f, dt, top = TAXI_SPEED) {
    const want = this.#mustWait(f) ? 0 : f.path.limit(top);
    f.speed = Math.min(Math.max(want, f.speed - 2 * dt), f.speed + 0.8 * dt);
    f.path.advance(f.speed * dt);
    f.x = f.path.x; f.z = f.path.z; f.heading = f.path.heading;
    return f.path.done;
  }

  /** Is another aircraft close ahead on the ground? After a while it goes on anyway, so nobody waits for ever. */
  #mustWait(f) {
    const d = dirOf(f.heading); const L = f.spec.geometry.length;
    const close = (x, z, len) => { const dx = x - f.x; const dz = z - f.z; const ahead = dx * d.x + dz * d.z; return ahead > 0 && ahead < (L + len) / 2 + 20 && Math.abs(dz * d.x - dx * d.z) < (L + len) * 0.3; };
    const moving = f.state === 'taxi' || f.state === 'vacate';
    const held = moving && (this.flights.some((o) => o !== f && o.at === f.at && GROUND.has(o.state) && close(o.x, o.z, o.spec.geometry.length))
      || (this.ops?.airport === f.at && this.ops.planes.some((p) => !p.gone && !AIRBORNE.has(p.state) && p.state !== 'parked' && close(p.pos.x, p.pos.z, p.spec.geometry.length))));
    f.held = held ? f.held ?? f.time : null;
    return held && f.time - f.held < 60;
  }

  /** Nobody else moving on the ground or about to land: a good moment to push back. */
  #quiet(f) { return !this.flights.some((o) => o !== f && o.at === f.at && o.state !== 'parked' && GROUND.has(o.state)) && this.arrivalEta(f.at, f) > 120; }

  #step(f, dt) {
    f.time += dt;
    if (f.state === 'fly') { this.#fly(f, dt); return; }
    const a = f.at; f.y = a.elevation; f.gear = true;
    f.pitch = follow(f.pitch, 0, dt, 1); f.bank = follow(f.bank, 0, dt, 0.5);
    if (f.state !== 'away' && f.state !== 'lineup' && !this.built(a.code)) { this.#leaveView(f); return; }
    switch (f.state) {
      case 'vacate':
        f.clear ||= Math.abs(f.ap.local(f.x, f.z).lateral) > a.runways[0].width / 2 + f.spec.geometry.length / 2;
        if (this.#taxi(f, dt)) { f.speed = 0; f.wait = this.rng.range(60, 180); this.#set(f, 'parked'); }
        break;
      case 'parked': {
        if (f.time < f.wait || this.#managed(a) || !this.#quiet(f)) break;
        const [end] = this.#ends(a); const spot = standPlacement(a.layout.stands[f.stand], f.spec);
        f.route = departureRoute(a, end.id, f.stand); f.end = end;
        const { back, out } = pushbackPaths([{ x: spot.x, z: spot.z }, ...f.route.points.slice(1)], f.spec.geometry.length * 0.9);
        f.path = new PathFollower(back ?? out); f.out = out;
        if (!back) f.path.heading = f.heading;
        this.#set(f, back ? 'pushback' : 'taxi');
        break;
      }
      case 'pushback': {
        const done = this.#taxi(f, dt, 1.8); f.heading = (f.path.heading + 180) % 360;
        if (done) { f.path = new PathFollower(f.out); f.path.heading = f.heading; f.speed = 0; this.#set(f, 'tug'); }
        break;
      }
      case 'tug': if (f.time > 8) { f.stand = null; this.#set(f, 'taxi'); } break;
      case 'taxi': if (this.#taxi(f, dt)) { f.speed = 0; this.#set(f, 'hold'); } break;
      case 'hold':
        if (f.time < 4 || !this.#mayTakeOff(f)) break;
        f.path = new PathFollower(lineupPath(f, f.route.entry, dirOf(f.end.heading))); f.path.heading = f.heading;
        this.#set(f, 'lineup');
        break;
      case 'lineup':
        if (!this.#taxi(f, dt, 7)) break;
        f.speed = 0;
        this.#depart(f, f.end);
        break;
      case 'away': {
        if (f.time < f.wait) break;
        const p = this.player; const near = p && Math.hypot(p.x - a.x, p.z - a.z) < 12000;
        const stand = this.#freeStand(f, a);
        if (stand === undefined) { this.#depart(f); break; }
        if (near || this.#managed(a)) { f.time = 0; f.at = this.rng.pick(this.#fields(f)); break; } // never appear in front of the player
        if (stand === null) { if (f.next || this.#mayTakeOff(f)) this.#depart(f); break; }
        const spot = standPlacement(a.layout.stands[stand], f.spec);
        f.stand = stand; f.x = spot.x; f.z = spot.z; f.heading = spot.heading; f.pitch = 0; f.bank = 0; f.wait = this.rng.range(10, 120); this.#set(f, 'parked');
        break;
      }
      default: break;
    }
  }

  #pose(f) {
    f.root.visible = f.state !== 'away';
    f.root.position.set(f.x, f.y + wheelHeight(f.spec, f.pitch), f.z);
    f.root.rotation.set(f.bank, Math.PI / 2 - (f.heading * Math.PI) / 180, f.pitch, 'YZX');
    f.up.visible = !f.gear; f.down.visible = !!f.gear;
  }

  update(dt, wind = null) {
    if (wind) { this.wind.x = wind.x; this.wind.z = wind.z; }
    if (!(dt > 0)) return;
    this.#think();
    const steps = Math.ceil(dt / 0.1);
    for (const f of this.flights) { for (let i = 0; i < steps; i++) this.#step(f, dt / steps); this.#pose(f); }
  }

  dispose() {
    this.scene.remove(this.group);
  }
}
