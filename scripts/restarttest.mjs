// A restarted flight must be as good as new: node scripts/restarttest.mjs [aircraftId]
// Wrecks every aircraft in several ways, restarts it, and compares the whole flight model with one that never flew.
// Also checks that the visible parts, the fences and the other traffic are put back.
import * as THREE from 'three';
import { AIRCRAFT, getAircraft } from '../src/aircraft/index.js';
import { AircraftView } from '../src/aircraft/aircraftView.js';
import { FlightModel } from '../src/flight/flightModel.js';
import { SimWorld } from '../src/flight/world.js';
import { CrashFx } from '../src/scene/crashFx.js';
import { AirTraffic } from '../src/traffic/airTraffic.js';
import { FenceField } from '../src/world/airport/fence.js';
import { buildMap } from '../src/world/mapBuilder.js';

const only = process.argv[2]; const errors = [];
const SKIP = new Set(['spec', 'world', 'derived', 'model', 'rand', 'seed']);

/** Every field that differs between two object trees. */
function compare(a, b, path, out, seen = new Set()) {
  if (typeof a === 'function' || typeof b === 'function') return;
  if (typeof a === 'number' && typeof b === 'number') { if (Math.abs(a - b) > 1e-6 * Math.max(1, Math.abs(a)) || Number.isNaN(a) !== Number.isNaN(b)) out.push(`${path}: ${b} instead of ${a}`); return; }
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') { if (a !== b && !(a == null && b == null)) out.push(`${path}: ${b} instead of ${a}`); return; }
  if (seen.has(a)) return; seen.add(a);
  if (a instanceof Set) { if ([...a].join() !== [...b].join()) out.push(`${path}: {${[...b]}} instead of {${[...a]}}`); return; }
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (!SKIP.has(k)) compare(a[k], b[k], `${path}.${k}`, out, seen);
}

const WRECKS = {
  'hard landing': (m, s) => { m.reset({ mode: 'final', altitude: 12, speed: s.speeds.vapp * 0.514 }); m.vel.y = -7; },
  'belly landing': (m, s) => { m.reset({ mode: 'air', altitude: 8, speed: s.speeds.vapp * 0.514 }); m.vel.y = -2; },
  'nose dive': (m, s) => { m.reset({ mode: 'air', altitude: 200, speed: s.speeds.vapp * 0.6 }); m.vel.y = -60; },
  'every failure': (m) => {
    m.reset({ mode: 'air', altitude: 1500 });
    for (const t of ['engine_fire', 'hydraulic', 'electrical', 'flaps', 'gear', 'pitot', 'fuel_leak', 'radio', 'jam']) m.sys.apply(t, m);
    m.controls.throttle.fill(1); m.controls.speedbrake = true; m.crossfeed = true; m.sys.dumping = true; m.controls.brakeLeft = 1;
  },
};
const list = AIRCRAFT.filter((s) => !only || s.id === only);
for (const spec of list) for (const mode of ['runway', 'final', 'air']) {
  const init = { mode, altitude: 900, heading: 40, x: 50, z: 80 };
  const fresh = new FlightModel(spec, new SimWorld()); fresh.reset(init); fresh.reset(init);
  for (const [name, wreck] of Object.entries(WRECKS)) {
    const m = new FlightModel(spec, new SimWorld()); wreck(m, spec);
    for (let i = 0; i < 120 * 8 && !m.crashed; i++) m.step(1 / 120);
    m.reset(init);
    const out = []; compare(fresh, m, '', out);
    if (out.length) errors.push(`${spec.id} ${mode} after ${name}: ${out.length} left over, ${out.slice(0, 12).join('; ')}`);
  }
}

// What the player sees: parts that came off one by one, without the aircraft breaking up, are back after clear().
{
  const fx = new CrashFx(new THREE.Scene(), { ground: () => 0, water: () => false });
  const node = new THREE.Group(); const view = Object.create(AircraftView.prototype);
  Object.assign(view, { loaded: true, gone: new Set(), root: new THREE.Group(), spec: getAircraft('cessna172'), levels: [{ nodes: new Map([['gear.main.L', node]]) }] });
  node.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1)));
  const m = new FlightModel(view.spec, new SimWorld());
  fx.damage({ type: 'damage', part: 'gear.main.L' }, view, m);
  if (node.visible || fx.pieces.length !== 1) errors.push('the leg did not come off in the test');
  fx.clear();
  if (!node.visible || view.gone.size || fx.pieces.length) errors.push('a leg that broke off is still missing after a restart');
}
{
  const f = new FenceField({ height: 2.4, edges: [{ x: 0, z: 0, dx: 1, dz: 0, len: 60, spans: [[0, 60]] }] }, { fence: null, steel: null }, new THREE.Group());
  const bays = f.bayMesh.instanceMatrix.array.slice(); const posts = f.postMesh.instanceMatrix.array.slice();
  f.hit(30, 1, 0, 0, 0, 40, 4, 0.02, { mass: 0, px: 0, py: 0, pz: 0 }); f.hit(10, 1, 0, 0, 0, 5, 1, 0.02, { mass: 0, px: 0, py: 0, pz: 0 });
  if (!f.broken) errors.push('the fence did not break in the test');
  f.reset();
  const same = (a, b) => a.every((v, i) => v === b[i]);
  if (f.debris.length || !same(bays, f.bayMesh.instanceMatrix.array) || !same(posts, f.postMesh.instanceMatrix.array) || f.edges.some((e) => e.bays.some((b) => !b.alive) || e.posts.some((p) => p.state))) errors.push('the fence is still broken after a restart');
}
{
  const air = new AirTraffic(new THREE.Scene(), buildMap('coast'), 6, { model: (id) => ({ root: new THREE.Group(), spec: getAircraft(id) }) });
  const at = () => air.flights.map((f) => `${f.id} ${f.x.toFixed(1)} ${f.z.toFixed(1)}`).join();
  const first = at(); for (let i = 0; i < 6000; i++) air.update(0.1); air.reset();
  if (at() !== first || air.group.children.length !== 6) errors.push('the other aircraft did not go back to where they started');
}
console.log(errors.length ? `FAIL (${errors.length})` : `ok: ${list.length} aircraft, every start, every wreck, good as new`);
for (const e of errors.slice(0, 40)) console.log('  ', e.slice(0, 900));
process.exit(errors.length ? 1 : 0);
