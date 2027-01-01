// Flies the Nightfall from the runway to Mach 10 doing only what the NEXT line of the dashboard says, and checks that
// every aircraft has a console with all of its systems on it: node scripts/guidetest.mjs
import { AIRCRAFT } from '../src/aircraft/index.js';
import { CONSOLES, consoleOf, groupsOf } from '../src/aircraft/panels/consoles.js';
import { FlightModel } from '../src/flight/flightModel.js';
import { nextStep } from '../src/flight/procedures.js';
import { FEATURES } from '../src/flight/special.js';
import { SimWorld } from '../src/flight/world.js';
import { KT } from '../src/flight/units.js';

let fails = 0; const ok = (c, text) => { if (!c) { fails++; console.log(`FAILED ${text}`); } };
const clamp = (x, a, b) => Math.min(b, Math.max(a, x)); const dt = 1 / 120;
for (const a of AIRCRAFT) {
  ok(CONSOLES[a.id], `${a.id} has its own console`); const ids = groupsOf(CONSOLES[a.id]).flatMap(([, l]) => l.map(([id]) => id)).filter(Boolean);
  ok(consoleOf(a) === CONSOLES[a.id], `${a.id}: nothing missing from the console`); for (const id of ids) ok(FEATURES[id] && a.features.includes(id), `${a.id}: ${id} is one of its systems`);
  for (const mode of ['runway', 'air']) { const m = new FlightModel(a, new SimWorld()); m.reset({ mode, altitude: 3000, x: 0, z: 0, heading: 0 }); m.step(dt); const n = nextStep(m); ok(n?.text && (!n.id || ids.includes(n.id)), `${a.id} ${mode}: guide`); }
}
const m = new FlightModel(AIRCRAFT.find((a) => a.id === 'nightfall'), new SimWorld()); m.assist = 'light'; m.reset({ mode: 'runway' }); let said = ''; let hold = 300; let t = 0;
for (; t < 900 && !m.crashed && m.air.mach < 10; t += dt) {
  const n = nextStep(m); if (n.text !== said && Math.round(t * 120) % 60 === 0) { said = n.text; console.log(`${t.toFixed(0).padStart(4)}s M${m.air.mach.toFixed(2)} ${Math.round(m.pos.y * 3.28)} ft  ${said}`); }
  if (n.id && Math.round(t * 120) % 120 === 0) m.special.perform(n.id, m);
  if (n.hold) hold = n.hold; m.controls.throttle.fill(1); m.controls.parkingBrake = false; const v = m.vel.length(); const ias = m.air.ias / KT;
  if (m.agl > 15) m.controls.gearDown = false;
  if (ias > 165 || m.agl > 5) m.controls.pitch = clamp((clamp((ias - hold) * 0.05, m.agl < 600 ? 2 : -3, 14) / 57.3 - Math.asin(clamp(m.vel.y / Math.max(v, 1), -1, 1))) * 4, -0.5, 0.6);
  m.step(dt);
}
ok(m.air.mach >= 10, `Mach 10 by following the guide (reached ${m.air.mach.toFixed(2)}, ${m.crashed?.reason ?? 'flying'}, fuel ${m.fuel.toFixed(0)})`);
console.log(fails ? `${fails} FAILED` : `all passed: Mach 10 after ${t.toFixed(0)} s, fuel left ${m.fuel.toFixed(0)} kg, skin ${(m.special.skinT - 273).toFixed(0)} C`); process.exit(fails ? 1 : 0);
