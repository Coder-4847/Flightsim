// Headless check of every special system (switches, levers, selectors): node scripts/specialtest.mjs
import { AIRCRAFT } from '../src/aircraft/index.js';
import { FlightModel } from '../src/flight/flightModel.js';
import { SimWorld } from '../src/flight/world.js';
import { FEATURES } from '../src/flight/special.js';
import { KT } from '../src/flight/units.js';

let fails = 0;
const ok = (c, text) => { if (!c) { fails++; console.log(`FAILED ${text}`); } else if (process.env.V) console.log(`ok ${text}`); };
const make = (id, start) => {
  const m = new FlightModel(AIRCRAFT.find((a) => a.id === id), new SimWorld());
  m.assist = 'light'; m.reset({ x: 0, z: 0, heading: 0, ...start }); return m;
};
const air = (id, altitude, kt) => make(id, { mode: 'air', altitude, speed: kt * KT });
const run = (m, s) => { for (let t = 0; t < s && !m.crashed; t += 1 / 120) m.step(1 / 120); };
const finite = (m) => [m.pos.x, m.pos.y, m.pos.z, m.vel.x, m.vel.y, m.w.x, m.w.y, m.w.z].every(Number.isFinite);

// Every control of every aircraft, on the ground and in the air: nothing may break the model.
let controls = 0;
for (const a of AIRCRAFT) {
  for (const where of ['runway', 'air']) {
    const ids = make(a.id, { mode: 'runway' }).special.ids;
    if (where === 'air') ok(ids.length >= 1, `${a.id} has its own controls (${ids.join(', ')})`);
    for (const id of ids) {
      const m = where === 'air' ? air(a.id, 3000, a.speeds.cruise * 0.7) : make(a.id, { mode: 'runway' });
      ok(FEATURES[id]?.label, `${id} has a label`);
      const n = FEATURES[id].kind === 'select' ? FEATURES[id].options.length : 2;
      for (let i = 0; i < n; i++) { m.special.perform(id, m); run(m, 0.8); }
      ok(finite(m), `${a.id} ${where} ${id}: state stays finite`);
      ok(!m.crashed || id === 'eject', `${a.id} ${where} ${id}: ${m.crashed?.reason}`);
      controls++;
    }
  }
}

// What the controls are for.
{ const m = air('fighter', 3000, 400); ok(/locked|after|touchdown/i.test(m.special.perform('chute', m) ?? 'touchdown'), 'drag chute refused in the air'); }
for (const a of AIRCRAFT.filter((x) => make(x.id, { mode: 'runway' }).special.has.has('reverse'))) {
  const m = air(a.id, 3000, 250); m.special.perform('reverse', m); ok(!m.special.on.reverse, `${a.id}: reverse locked in the air`);
}
{
  const stop = (chute) => { const m = make('blackbird', { mode: 'runway' }); m.controls.parkingBrake = false; m.controls.throttle.fill(0); m.vel.set(0, 0, -150 * KT); if (chute) m.special.perform('chute', m); run(m, 8); return Math.hypot(m.vel.x, m.vel.z); };
  ok(stop(true) < stop(false) - 10, 'drag chute slows the landing roll');
}
{ const m = air('shuttle', 20000, 300); m.special.perform('payload', m); ok(!m.special.on.payload, 'payload doors stay shut below 40 km'); }
{ const m = air('x15', 12000, 280); const v = m.vel.length(); m.controls.throttle.fill(1); m.special.perform('rocket', m); run(m, 10); ok(m.vel.length() > v + 100, 'X-15 rocket accelerates'); }
{
  const m = air('x43', 12000, 300); m.special.perform('booster', m); const v = m.vel.length();
  ok(m.special.boost.attached && m.special.boost.burning, 'booster lights'); run(m, 5); ok(m.vel.length() > v + 80, 'booster accelerates');
  m.special.perform('separate', m); ok(m.special.boost.attached, 'no separation while burning');
}
{ const m = air('tomcat', 5000, 350); m.special.on.sweepAuto = false; m.special.perform('sweep', m, 1); run(m, 8); ok(m.special.pos.sweep > 0.95 && !m.crashed, 'wings sweep back'); }
console.log(fails ? `${fails} FAILED` : `all passed (${controls} controls)`);
process.exit(fails ? 1 : 0);
