// Headless checks of the sea map: node scripts/seatest.mjs
import { AIRCRAFT } from '../src/aircraft/index.js';
import { FlightModel } from '../src/flight/flightModel.js';
import { KT } from '../src/flight/units.js';
import { buildMap } from '../src/world/mapBuilder.js';
import { createMapWorld } from '../src/world/mapWorld.js';

const map = buildMap('coast');
const world = createMapWorld(map, 'calm');
let bad = 0;
const check = (ok, text) => { console.log(ok ? 'ok ' : 'BAD', text); if (!ok) bad++; };

let sea = null;
for (let x = -20000; x < 20000 && !sea; x += 500) for (let z = -20000; z < 20000; z += 500) if (map.hf.shore(x, z) < -900) { sea = { x, z }; break; }
check(world.groundHeight(sea.x, sea.z) === 0 && world.isWater(sea.x, sea.z), 'open sea is water at height 0');

for (const [id, pitch] of [['cessna172', -0.5], ['narrowbody', -0.4], ['fighter', -0.3]]) {
  const spec = AIRCRAFT[id] ?? AIRCRAFT.find?.((a) => a.id === id);
  const m = new FlightModel(spec, world);
  m.reset({ mode: 'air', altitude: 120, heading: 0, speed: spec.speeds.cruise * KT * 0.7, x: sea.x, z: sea.z });
  m.controls.throttle.fill(0);
  for (let t = 0; t < 90 && !m.crashed; t += 1 / 120) { m.controls.pitch = pitch; m.step(1 / 120); }
  check(/water/.test(m.crashed?.reason ?? ''), `${id} into the sea: ${m.crashed?.reason}`);
}
for (const a of map.airports) {
  let low = 1e9;
  for (const r of a.runways) for (const e of r.ends) low = Math.min(low, map.hf.shore(e.x ?? a.x, e.z ?? a.z));
  check(low > 0 && a.elevation > 3 && !world.isWater(a.x, a.z), `${a.code} on land (${Math.round(low)} m from the sea, elevation ${a.elevation.toFixed(1)})`);
}
check(map.cities.every((c) => !world.isWater(c.x, c.z)), 'cities on land');
console.log(bad ? `${bad} failed` : 'all passed');
process.exit(bad ? 1 : 0);
