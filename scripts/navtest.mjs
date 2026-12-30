// Headless navigation check: node scripts/navtest.mjs [aircraftId]
// Flies a route with corners and altitudes in NAV + VNAV, then the approach at its end to a full stop, and holds at the end of a plain route.
import { AIRCRAFT } from '../src/aircraft/index.js';
import { FlightModel } from '../src/flight/flightModel.js';
import { SimWorld } from '../src/flight/world.js';
import { Autopilot } from '../src/flight/autopilot.js';
import { Waypoints } from '../src/game/waypoints.js';
import { buildMap } from '../src/world/mapBuilder.js';
import { KT } from '../src/flight/units.js';

const only = process.argv[2]; const V = !!process.env.V; const dt = 1 / 120; const DEG = Math.PI / 180;
const map = buildMap('grasslands'); const airport = map.airports.find((a) => a.cls === 'hub') ?? map.airports[0];
const rw = airport.runways.find((r) => r.ends.some((e) => e.ils)) ?? airport.runways[0]; const end = rw.ends.find((e) => e.ils) ?? rw.ends[0];
let fails = 0; const say = (ok, id, text) => { if (!ok) fails++; console.log(`${ok ? 'ok ' : 'BAD'} ${id.padEnd(13)} ${text}`); };

function make(spec, weather) {
  const m = new FlightModel(spec, new SimWorld({ groundHeight: (x, z) => map.hf.height(x, z), weather })); m.assist = 'light'; m.nav = { airports: map.airports, active: airport };
  const ap = new Autopilot(); const wp = new Waypoints(); ap.route = wp; const log = []; ap.onEvent = (t) => { log.push(t); if (V) console.log('   >', t); };
  wp.onReach = (w) => { if (V) console.log(`   > ${w.name} at ${m.telemetry.altitudeFt.toFixed(0)} ft (${w.alt ?? '-'})`); m.passed.push({ w, alt: m.telemetry.altitudeFt }); const next = wp.active; if (w.approach && w.kind !== 'runway' && ap.lat === 'NAV' && !ap.appr) ap.armApproach(w.approach, m); if (!next) { ap.nav = null; if (ap.lat === 'NAV') ap.holdAt(w); } };
  m.passed = []; return { m, ap, wp, log };
}
function fly(o, limit, stop, each) {
  const { m, ap, wp } = o; const ctl = { stick: { pitch: 0, roll: 0 }, master: m.controls.throttle[0], setMaster(v) { this.master = v; m.controls.throttle.fill(v); } }; let t = 0;
  while (t < limit) {
    wp.update(m); if (wp.active) ap.nav = wp.active; if (!ap.update(dt, m, ctl, null) || m.crashed) break;
    const c = m.controls; c.pitch = ap.out.pitch; c.roll = ap.out.roll; c.yaw = c.steer = ap.out.yaw ?? 0; c.brakeLeft = c.brakeRight = ap.out.brake;
    // Gear and flaps as the automatic systems of the game do it.
    const s = m.spec; const ias = m.air.ias / KT; if (ap.lat === 'LOC' && ap.phase !== 'ROLLOUT') { let f = 0; for (let i = 1; i <= s.flaps.landingStage; i++) if (ias < Math.min(s.flaps.stages[i].vs * 1.6, s.speeds.vfe)) f = i; if (f > c.flapsStage && (t * 120 | 0) % 480 === 0) c.flapsStage++; if (ap.vert === 'GS') c.gearDown = true; }
    m.step(dt); t += dt; each?.(t); if (V && Math.abs(t % 20) < dt) { const q = m.telemetry; console.log(`  ${t.toFixed(0)} ${ap.status} -> ${wp.active?.name} ${q.altitudeFt.toFixed(0)}/${ap.alt} ft ${q.iasTrue.toFixed(0)} kt vs ${q.vsFpm.toFixed(0)} hdg ${q.heading.toFixed(0)}`); }
    if (stop?.()) break;
  }
  return t;
}
for (const spec of AIRCRAFT) {
  if ((only && spec.id !== only) || spec.glider) continue;
  const d = { x: Math.sin(end.heading * DEG), z: -Math.cos(end.heading * DEG) }; const r = { x: -d.z, z: d.x }; const at = (al, la) => ({ x: end.threshold.x + d.x * al + r.x * la, z: end.threshold.z + d.z * al + r.z * la });
  // ---- route with an approach ----
  { const o = make(spec, 'breeze'); const { m, ap, wp } = o; const s = at(6000, 9000); const e0 = airport.elevation; const slow = spec.speeds.vapp < 90; const top = Math.round((e0 * 3.28 + (slow ? 3200 : 6000)) / 100) * 100;
    m.reset({ mode: 'air', x: s.x, z: s.z, altitude: (top - 800) / 3.28084, heading: (end.heading + 180) % 360, speed: Math.min(spec.speeds.cruise * 0.85, spec.speeds.vapp * 2) * KT });
    const p1 = at(-9000, 9500); const p2 = at(-24000, 6500); wp.add(p1.x, p1.z, 'ONE', { alt: top }); wp.add(p2.x, p2.z, 'TWO'); wp.loadApproach(airport, end, spec, m.world.groundHeight);
    ap.engage(m, m.telemetry); ap.at = true; ap.ias = Math.round(Math.min(spec.speeds.cruise * 0.85, spec.speeds.vapp * 2) / 5) * 5; ap.nav = wp.active; ap.lat = 'NAV'; ap.vert = 'VNAV'; let xt = 0;
    const t = fly(o, 1500, null, () => { if (wp.active?.name === 'TWO' && wp.from) { const lx = p2.x - p1.x; const lz = p2.z - p1.z; const L = Math.hypot(lx, lz); const px = m.pos.x - p1.x; const pz = m.pos.z - p1.z; const along = (px * lx + pz * lz) / L; if (along > L * 0.5 && along < L * 0.75) xt = Math.max(xt, Math.abs((px * lz - pz * lx) / L)); } });
    const altOk = m.passed.filter((p) => p.w.alt && p.w.kind !== 'runway').every((p) => Math.abs(p.alt - p.w.alt) < 350); const stopped = !m.crashed && o.log.some((x) => /Landed and stopped/.test(x));
    say(stopped && altOk && xt < 250, spec.id, `route and approach: ${t.toFixed(0)} s, off the leg ${xt.toFixed(0)} m, ${m.passed.map((p) => `${p.w.name} ${p.alt.toFixed(0)}/${p.w.alt ?? '-'}`).join(', ')}, ${m.crashed?.reason ?? o.log.at(-1)}`); }
  // ---- hold at the end of a route ----
  { const o = make(spec, 'crosswind'); const { m, ap, wp } = o; const s = at(0, 6000); const sp = Math.min(spec.speeds.cruise * 0.85, spec.speeds.vapp * 2);
    m.reset({ mode: 'air', x: s.x, z: s.z, altitude: airport.elevation + 1800, heading: end.heading, speed: sp * KT }); const p = at(9000, 7000); wp.add(p.x, p.z, 'END'); ap.engage(m, m.telemetry); ap.at = true; ap.ias = Math.round(sp / 5) * 5; ap.nav = wp.active; ap.lat = 'NAV';
    let lo = 1e9; let hi = 0; let bank = 0; fly(o, 420, null, (t) => { if (t > 220) { const q = Math.hypot(m.pos.x - p.x, m.pos.z - p.z); lo = Math.min(lo, q); hi = Math.max(hi, q); bank = Math.max(bank, Math.abs(m.telemetry.bank)); } });
    say(ap.on && ap.lat === 'HOLD' && hi < Math.max(9000, sp * 48) && hi / lo < 2.2 && bank < 50 && Math.abs(m.telemetry.altitudeFt - ap.alt) < 150, spec.id, `hold: ${lo.toFixed(0)} to ${hi.toFixed(0)} m from the point, bank up to ${bank.toFixed(0)}, ${m.telemetry.altitudeFt.toFixed(0)}/${ap.alt} ft`); }
}
console.log(fails ? `${fails} failed` : 'all passed'); process.exit(fails ? 1 : 0);
