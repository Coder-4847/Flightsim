// Other aircraft must fly like aircraft: node scripts/traffictest.mjs [map]   (V=1 lists every flight, MIN=90 minutes)
// Runs the free-flying traffic and the tower's traffic on every map and checks each frame: no jumps, believable climb
// and sink rates, soft touchdowns on a runway, smooth attitude, clear of terrain, and that take-offs and landings happen.
import * as THREE from 'three';
import { getAircraft } from '../src/aircraft/index.js';
import { AirportOps } from '../src/atc/aiTraffic.js';
import { approachFor } from '../src/atc/geometry.js';
import { AirTraffic } from '../src/traffic/airTraffic.js';
import { trafficPerf, wheelHeight } from '../src/traffic/motion.js';
import { buildMap } from '../src/world/mapBuilder.js';
import { layoutAirport } from '../src/world/airportLayout.js';

const maps = process.argv[2] ? [process.argv[2]] : ['grasslands', 'desert', 'snow', 'coast'];
const MIN = +(process.env.MIN ?? 90); const dt = 1 / 20;
const model = (id) => ({ root: new THREE.Group(), spec: getAircraft(id) });
const turn = (a, b) => ((((a - b) % 360) + 540) % 360) - 180;
let bad = 0;

/** Watches one aircraft; `now` is { x, y (wheels), z, heading, pitch, bank, speed, air }. */
class Watch {
  constructor(name, perf) { this.name = name; this.perf = perf; this.worst = {}; }
  see(now, where) {
    const p = this.last; this.last = { ...now };
    if (!p) return;
    const note = (k, v, limit) => { const r = Math.abs(v) / limit; if (r > (this.worst[k]?.r ?? 0)) this.worst[k] = { r, v, limit, where: where() }; };
    const go = Math.hypot(now.x - p.x, now.z - p.z); const vy = (now.y - p.y) / dt;
    note('jump m', Math.max(0, go - Math.max(now.speed, p.speed) * dt), 0.6);
    note('vertical m/s', vy, Math.max(3, now.speed * 0.17));
    note('vertical accel', this.vy == null ? 0 : (vy - this.vy) / dt, 6);
    note('heading deg/s', turn(now.heading, p.heading) / dt, now.air ? 12 : 60);
    note('pitch deg/s', ((now.pitch - p.pitch) * 57.3) / dt, 8);
    note('bank deg/s', ((now.bank - p.bank) * 57.3) / dt, 25);
    note('speed change', (now.speed - p.speed) / dt, 4.5);
    if (p.air && !now.air) note('touchdown m/s', this.vy ?? 0, 1.5);
    this.vy = vy;
  }
  report(list) { for (const [k, w] of Object.entries(this.worst)) if (w.r > 1) list.push(`${this.name}: ${k} ${w.v.toFixed(2)} (limit ${w.limit.toFixed(2)}) ${w.where}`); }
}

for (const id of maps) {
  const map = buildMap(id); const errors = []; const seen = { takeoffs: 0, landings: 0, arounds: 0, away: 0, low: 0 };
  const home = map.airports[0]; const second = map.airports.find((a) => a.cls === 'strip');
  // Airports look built (so the ground movements run) but most stands are taken.
  const groups = new Map(map.airports.map((a) => [a.code, { userData: { parked: layoutAirport(a).stands.flatMap((_, i) => (i % 4 === 1 || i === Math.floor(layoutAirport(a).stands.length / 2) ? [] : [{ stand: i, id: 'cessna172', root: new THREE.Group() }])) } }]));
  const t0 = performance.now();
  const air = new AirTraffic(new THREE.Scene(), map, 14, { built: (c) => (c === second.code ? undefined : groups.get(c)), model });
  const spawnMs = performance.now() - t0;
  air.player = { x: home.x, y: home.elevation, z: home.z };
  const watch = new Map(air.flights.map((f, i) => [f, new Watch(`${i} ${f.id}`, f.perf)])); const was = new Map();
  let slow = 0; let worstClear = 0; let hitches = 0;
  // Half way through, the tower at the first airport starts running its own traffic next to what is still there.
  let shared = null; let clash = 0;
  for (let t = 0; t < MIN * 60; t += dt) {
    if (!shared && t > MIN * 30) {
      shared = new AirportOps({ scene: new THREE.Scene(), airport: home, group: groups.get(home.code), density: 'moderate', seed: 9, ambient: air, model });
      shared.setActiveEnd(home.runways[0].ends[0].id); air.ops = shared;
    }
    shared?.update(dt, null);
    if (shared && air.onRunway(home) && shared.runwayBusyOwn()) clash += dt;
    const a = performance.now(); air.update(dt); const ms = performance.now() - a; slow = Math.max(slow, ms); if (ms > 8) hitches++;
    for (const f of air.flights) {
      const w = watch.get(f);
      if (!f.root.visible) { w.last = null; w.vy = null; was.set(f, null); continue; }
      const flying = f.state === 'fly' && f.s >= f.track.lift && f.s < f.track.touch;
      const wheels = f.root.position.y - wheelHeight(f.spec, f.pitch);
      w.see({ x: f.x, y: wheels, z: f.z, heading: f.heading, pitch: f.pitch, bank: f.bank, speed: f.speed, air: flying }, () => `at ${(t / 60).toFixed(1)} min, ${f.state} ${f.at?.code}>${f.to?.code} s=${f.s?.toFixed(0)}/${f.track?.length.toFixed(0)}`);
      const before = was.get(f);
      if (before?.state !== 'fly' && f.state === 'fly') { seen.takeoffs++; if (process.env.V) console.log(`  ${(t / 60).toFixed(1)} ${w.name} ${f.at.code} > ${f.to?.code ?? 'edge'} ${(f.track.length / 1000).toFixed(0)} km, clear ${f.track.clear.toFixed(0)} m`); }
      if (before?.track !== f.track && f.track.clear < 0) { seen.low++; worstClear = Math.min(worstClear, f.track.clear); if (f.track.clear < -90) errors.push(`${w.name}: ${f.at?.code}>${f.to?.code} terrain margin ${f.track.clear.toFixed(0)}`); }
      if (before?.air && f.state === 'fly' && f.s >= f.track.touch && f.to) {
        seen.landings++; if (f.to === home && t > MIN * 30 + 400) errors.push(`${w.name}: landed at the tower's airport`);
        const l = approachFor(f.to, f.goal.end.id).local(f.x, f.z);
        if (Math.abs(l.lateral) > 2 || l.along < 50 || l.along > f.to.runways[0].length * 0.5) errors.push(`${w.name}: touched down off the mark at ${f.to.code}, ${l.along.toFixed(0)} along, ${l.lateral.toFixed(1)} beside`);
      }
      if (before?.air && f.track !== before.track && before.left < 1600) seen.arounds++;
      if (before?.to && !f.to && f.state === 'fly') seen.away++;
      was.set(f, { state: f.state, track: f.track, air: flying, to: f.to, left: f.track ? f.track.touch - f.s : Infinity });
      if (flying) { const h = f.y - air.ground(f.x, f.z); const near = Math.min(f.s - f.track.lift, f.track.touch - f.s); if (near > 900 && h < 15 && !f.hit) { f.hit = true; errors.push(`${w.name}: ${h.toFixed(0)} m above the ground ${near.toFixed(0)} m from the runway ${f.at?.code}>${f.to?.code}`); } }
    }
  }
  for (const w of watch.values()) w.report(errors);
  if (clash > 20) errors.push(`both kinds of traffic on the runway for ${clash.toFixed(0)} s`);
  const states = {}; for (const f of air.flights) states[f.state] = (states[f.state] ?? 0) + 1;
  air.ops = null; shared?.dispose(); // puts the parked aircraft back
  // The tower's own traffic, on the biggest and on a small airport.
  const tower = { landed: 0, departed: 0 };
  for (const a of [home, map.airports.find((x) => x.cls === 'regional'), map.airports.find((x) => x.cls === 'small')]) {
    const ops = new AirportOps({ scene: new THREE.Scene(), airport: a, group: groups.get(a.code), density: 'busy', seed: 5, model });
    ops.setActiveEnd(a.runways[0].ends[0].id); ops.onAiEvent = (e) => { if (e.type === 'landed') tower.landed++; };
    const eyes = new Map();
    for (let t = 0; t < 45 * 60; t += dt) {
      ops.playerBlockingRunway = t > 1500 && t < 1800; // someone sits on the runway: arrivals must go around
      ops.update(dt, null);
      for (const p of ops.planes) {
        if (!eyes.has(p)) eyes.set(p, new Watch(`tower ${a.code} ${p.id}`, trafficPerf(p.spec)));
        const was1 = eyes.get(p).state; eyes.get(p).state = p.state; if (was1 === 'roll' && p.state === 'climb') tower.departed++;
        eyes.get(p).see({ x: p.pos.x, y: p.pos.y - p.gearHeight, z: p.pos.z, heading: p.heading, pitch: p.pitch, bank: 0, speed: p.speed, air: ['climb', 'final', 'goaround'].includes(p.state) }, () => `at ${(t / 60).toFixed(1)} min, ${p.state}`);
      }
    }
    for (const w of eyes.values()) w.report(errors);
  }
  if (seen.landings < 10 || seen.takeoffs < 10) errors.push('hardly any traffic');
  if (tower.landed < 6 || tower.departed < 6) errors.push('hardly any tower traffic');
  console.log(`${errors.length ? 'FAIL' : 'ok  '} ${id}: ${seen.takeoffs} take-offs, ${seen.landings} landings, ${seen.arounds} go-arounds, ${seen.away} left the map, ${seen.low} low margins (${worstClear.toFixed(0)} m); tower ${tower.departed} out ${tower.landed} in; now ${JSON.stringify(states)}; spawn ${spawnMs.toFixed(0)} ms, worst frame ${slow.toFixed(1)} ms, ${hitches} over 8 ms`);
  for (const e of errors.slice(0, 25)) console.log('     ', e);
  bad += errors.length;
}
process.exit(bad ? 1 : 0);
