// Headless automatic flights: node scripts/autoland.mjs [aircraftId]
// Every aircraft takes off by itself and climbs, then lands by itself from abeam the airport and rolls to a stop.
import { AIRCRAFT } from '../src/aircraft/index.js';
import { FlightModel } from '../src/flight/flightModel.js';
import { SimWorld } from '../src/flight/world.js';
import { Autopilot } from '../src/flight/autopilot.js';
import { buildMap } from '../src/world/mapBuilder.js';
import { KT } from '../src/flight/units.js';

const only = process.argv[2];
const V = !!process.env.V;
const map = buildMap(process.env.MAP ?? 'grasslands');
const airport = map.airports.find((a) => a.cls === 'hub') ?? map.airports[0];
const dt = 1 / 120;
const DEG = Math.PI / 180;
let fails = 0;

function fly(m, ap, limit, stop) {
  const ctl = { stick: { pitch: 0, roll: 0 }, master: Math.max(...m.controls.throttle), setMaster(v) { this.master = v; m.controls.throttle.fill(v); } };
  let t = 0;
  while (t < limit) {
    if (!ap.update(dt, m, ctl, null) || m.crashed) break;
    const c = m.controls;
    c.pitch = ap.out.pitch; c.roll = ap.out.roll; c.yaw = c.steer = ap.out.yaw ?? 0; c.brakeLeft = c.brakeRight = ap.out.brake;
    m.step(dt); t += dt;
    if (V && Math.abs(t % Number(process.env.STEP ?? 10)) < dt) { const s = m.telemetry; console.log(`  ${t.toFixed(0)} ${ap.status} ${ap.lat}/${ap.vert} ${ap.plan?.leg ?? ''} agl ${s.aglFt.toFixed(0)} vs ${s.vsFpm.toFixed(0)}/${(ap.vsT ?? 0).toFixed(0)} ias ${s.iasTrue.toFixed(0)} M${s.mach.toFixed(2)} thr ${ctl.master.toFixed(2)} hdg ${s.heading.toFixed(0)} bank ${s.bank.toFixed(0)} p ${s.pitch.toFixed(1)} a ${s.alpha.toFixed(1)} out ${c.pitch.toFixed(2)} tr ${c.trim.toFixed(2)} f${c.flapsStage} g${c.gearDown ? 1 : 0} sb${c.speedbrake ? 1 : 0} lat ${(-(m.pos.x - end.threshold.x) * d.z + (m.pos.z - end.threshold.z) * d.x).toFixed(0)} al ${((m.pos.x - end.threshold.x) * d.x + (m.pos.z - end.threshold.z) * d.z).toFixed(0)} ex ${(ap.plan?.excess ?? 0).toFixed(0)}`); }
    if (stop?.(m, ap)) break;
  }
  return t;
}
const make = (spec) => {
  const m = new FlightModel(spec, new SimWorld({ groundHeight: (x, z) => map.hf.height(x, z) }));
  m.assist = 'light';
  m.nav = { airports: map.airports, active: airport };
  const ap = new Autopilot();
  const log = [];
  ap.onEvent = (x) => { log.push(x); if (V) console.log('   >', x); };
  return { m, ap, log };
};
const runway = airport.runways.find((r) => r.ends.some((e) => e.ils)) ?? airport.runways[0];
const end = runway.ends[0];
const d = { x: Math.sin(end.heading * DEG), z: -Math.cos(end.heading * DEG) };

for (const spec of AIRCRAFT) {
  if (only && spec.id !== only) continue;
  if (process.env.ONLY !== 'land') { // take-off
    const { m, ap, log } = make(spec);
    m.reset({ mode: 'runway', heading: end.heading, x: end.threshold.x + d.x * 60, z: end.threshold.z + d.z * 60 });
    ap.alt = airport.elevation * 3.28 + (spec.glider ? 40000 : 3000);
    ap.takeoff(m, { setMaster(v) { m.controls.throttle.fill(v); } });
    let off = null; let latMax = 0;
    const t = fly(m, ap, 420, (mm) => {
      const x = mm.pos.x - end.threshold.x; const z = mm.pos.z - end.threshold.z;
      if (mm.gear.weightOnWheels) latMax = Math.max(latMax, Math.abs(-x * d.z + z * d.x));
      else off ??= x * d.x + z * d.z;
      return ap.vert === 'ALT';
    });
    const ok = !m.crashed && ap.vert === 'ALT' && latMax < 12 && off < runway.length;
    if (!ok) fails++;
    console.log(`${ok ? 'ok ' : 'BAD'} ${spec.id.padEnd(13)} take-off: airborne after ${off?.toFixed(0)} m, off centre ${latMax.toFixed(1)} m, at altitude after ${t.toFixed(0)} s ${m.crashed?.reason ?? ''} ${ok ? '' : log.join(' | ')}`);
  }
  if (process.env.ONLY !== 'takeoff') { // landing from abeam the field, flying away from it
    const { m, ap, log } = make(spec);
    const g = spec.glider;
    const x = airport.x - d.z * 4000 + d.x * 2000; const z = airport.z + d.x * 4000 + d.z * 2000;
    m.reset({ mode: 'air', x, z, heading: end.heading, altitude: airport.elevation + (spec.id === 'x15' ? 11000 : g ? 15000 : 1300), speed: (g ? g.speed : spec.speeds.cruise) * KT, ...(g ? { fuel: spec.airStart?.fuel ?? 0 } : {}) });
    if (m.special.boost) { m.special.boost.attached = false; }
    m.step(dt); m.telemetry;
    ap.land(m, airport, end.id);
    let td = null;
    let prevVs = 0;
    const t = fly(m, ap, 1500, (mm) => {
      if (mm.gear.weightOnWheels && !td) { const px = mm.pos.x - end.threshold.x; const pz = mm.pos.z - end.threshold.z; td = { along: px * d.x + pz * d.z, lat: -px * d.z + pz * d.x, sink: -prevVs, ias: mm.telemetry.iasTrue }; }
      prevVs = mm.vel.y;
      return false;
    });
    const px = m.pos.x - end.threshold.x; const pz = m.pos.z - end.threshold.z; const stopAt = px * d.x + pz * d.z;
    const ok = !m.crashed && td && td.along > 0 && td.along < (g ? 1600 : 1300) && Math.abs(td.lat) < (g ? 18 : 12) && td.sink < (g ? spec.limits.hardLanding * 0.9 : 2.4) && stopAt < runway.length && m.telemetry.groundSpeed < 5;
    if (!ok) fails++;
    console.log(`${ok ? 'ok ' : 'BAD'} ${spec.id.padEnd(13)} landing: ${t.toFixed(0)} s, touchdown ${td ? `${td.along.toFixed(0)} m past the threshold, ${td.lat.toFixed(1)} m off centre, ${(td.sink * 196.85).toFixed(0)} fpm, ${td.ias.toFixed(0)} kt` : 'none'}, stopped at ${stopAt.toFixed(0)}/${runway.length} m ${m.crashed?.reason ?? ''} ${ok ? '' : log.slice(-4).join(' | ')}`);
  }
}
if (!only) console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
