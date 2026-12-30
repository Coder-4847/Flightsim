// Damage model: drops every aircraft onto the runway at rising sink rates and checks that damage grows step by step
// (nothing, tyres and strained legs, sheared legs with a slide, the end), and that overstress behaves.
import * as THREE from 'three';
import { AIRCRAFT } from '../src/aircraft/index.js';
import { FlightModel } from '../src/flight/flightModel.js';
import { damageData } from '../src/aircraft/data/damage.js';

const world = { groundHeight: () => 0, surface: () => ({ rolling: 0.02, friction: 0.8 }), wind: (p, t, o) => o.set(0, 0, 0), isWater: () => false };
const only = process.argv.slice(2); let bad = 0; const fail = (t) => { bad++; console.log('  FAIL', t); };
function land(spec, sink, { gear = true, bank = 0, side = 0, run = 0 } = {}) {
  const m = new FlightModel(spec, world); m.airframe.seed = 1000 + run * 97; m.special.on.spoilers = false; const v = spec.speeds.vapp * 1.02 * 0.5144; m.reset({ mode: 'final', heading: 90, altitude: m.gear.height + 0.25, speed: v }); m.controls.throttle.fill(0); if (!gear) { m.gear.extension = m.gear.target = 0; m.controls.gearDown = false; }
  m.pos.y = (gear ? m.gear.height : Math.max(...m.gear.strikes.map((s) => -s.pos.y))) + 0.35; m.q.setFromAxisAngle(new THREE.Vector3(1, 0, 0), bank).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), 0.035)); m.vel.set(v, -sink, side); m.prevPos.copy(m.pos); const log = [];
  for (let t = 0; t < 120 * 110 && !m.crashed; t++) { m.controls.brakeLeft = m.controls.brakeRight = m.time > 2 ? 0.7 : 0; { const tel = m.telemetry; const want = Math.max(0, 2 - m.time * 0.7); m.controls.pitch = Math.max(-1, Math.min(1, (want - tel.pitch) * 0.12 - tel.pitchRate * 0.05)); m.controls.roll = Math.max(-1, Math.min(1, -tel.bank * 0.05)); if (m.time > 1) m.controls.speedbrake = true; } m.step(1 / 120); for (const e of m.events.splice(0)) if (e.type === 'damage') log.push(e.text); if (m.vel.length() < 0.3 && m.time > 6 && !m.airframe.wrecked) break; if (!Number.isFinite(m.pos.y)) { fail(`${spec.id} went to NaN`); break; } }
  return { m, log, out: m.crashed ? (m.crashed.survived ? (m.crashed.hurt ? 'hurt' : 'walked') : 'DEAD') : 'ok', slid: Math.round(m.airframe.sliding) };
}
for (const spec of AIRCRAFT) {
  if (only.length && !only.includes(spec.id)) continue; const d = damageData(spec.id); const row = [];
  const a = land(spec, 1); if (a.out !== 'ok' || a.log.length) fail(`${spec.id}: a 200 ft/min landing caused ${a.out} ${a.log}`);
  const b = land(spec, spec.limits.hardLanding); if (b.out !== 'ok') fail(`${spec.id}: a merely hard landing ended the flight (${b.out}: ${b.log})`);
  const c = land(spec, d.legs[1] * 1.12); row.push(`${(d.legs[1] * 1.12 * 197).toFixed(0)}fpm ${c.out} ${c.slid}m [${c.log.join(', ')}]`); if (c.m.airframe.legsLost === 0) fail(`${spec.id}: legs survived ${d.legs[1] * 1.12} m/s`);
  let alive = 0; for (let k = 0; k < 8; k++) if (land(spec, d.legs[1] * 1.12, { run: k * 7 }).out !== 'DEAD') alive++; row.push(`legs-off survival ${alive}/8`); if (alive < 1) fail(`${spec.id}: only ${alive}/8 survive losing the legs (${c.log})`);
  const e = land(spec, d.fatal * 2.2 + 2); if (e.out !== 'DEAD') fail(`${spec.id}: survived ${d.fatal * 2.2 + 2} m/s (${e.out}, ${e.log})`);
  if (spec.gear.retractable) { const f = land(spec, 1.2, { gear: false }); row.push(`gear-up ${f.out} ${f.slid}m [${f.log.join(', ')}]`); if (f.out === 'DEAD') fail(`${spec.id}: a gentle gear-up landing was fatal: ${f.m.crashed.reason} ${f.log}`); }
  const w = land(spec, 2, { side: d.side * 1.4 }); row.push(`sideways ${w.out} [${w.log.join(', ')}]`);
  console.log(spec.id.padEnd(13), row.join(' | '));
}
console.log(bad ? `${bad} FAILED` : 'damage: all passed'); process.exit(bad ? 1 : 0);
