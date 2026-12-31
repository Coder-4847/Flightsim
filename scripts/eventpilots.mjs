// The pilots of scripts/eventtest.mjs: they move the stick like a player would, only steadier.
import * as THREE from 'three';
import { KT } from '../src/flight/units.js';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x)); const DEG = Math.PI / 180;
const _i = new THREE.Quaternion(); const _d = new THREE.Vector3();

/** Fly towards a point: roll the lift towards it and pull. */
export function steerTo(m, target, { maxG = 5, kt = null, dt = 1 / 120 } = {}) {
  const c = m.controls; const spec = m.spec; const v = m.vel.length();
  _i.copy(m.q).invert(); _d.set(target.x - m.pos.x, target.y - m.pos.y, target.z - m.pos.z); const dist = _d.length(); _d.normalize();
  // Wanted turn of the velocity vector, as an acceleration (world), plus holding against gravity.
  const vd = m.vel.clone().normalize(); const err = _d.clone().sub(vd.clone().multiplyScalar(_d.dot(vd))); const tau = clamp(dist / v / 2.2, 0.8, 3); const acc = err.multiplyScalar(v / tau); acc.y += 9.81;
  const lim = maxG * 9.81; if (acc.length() > lim) acc.setLength(lim);
  const b = acc.clone().applyQuaternion(_i); const rollErr = Math.atan2(b.z, Math.max(b.y, 0.2 * Math.abs(b.z) + 0.01));
  c.roll = clamp(rollErr * 1.9 - m.w.x * 0.35, -1, 1); const nzWant = clamp(b.y / 9.81, -1, maxG); m._ni = clamp((m._ni ?? 0) + (nzWant - m.air.nz) * 0.25 * dt, -0.6, 0.8);
  const nzMax = spec.fcs?.nzMax ?? 9; c.pitch = clamp(((nzWant - 1) / Math.max(nzMax - 1, 1)) * (spec.fcs?.type === 'fbw' ? 1 : 0.7) + m._ni + (nzWant - m.air.nz) * 0.05, -1, 1); c.yaw = clamp(-m.air.beta * 1.5, -0.4, 0.4);
  if (kt) { m._ti = clamp((m._ti ?? 0.6) + (kt - m.air.ias / KT) * 0.0006 * dt * 60, 0, 1); c.throttle.fill(clamp(m._ti + (kt - m.air.ias / KT) * 0.02, 0, 1)); c.speedbrake = m.air.ias / KT > kt + 25; }
}

export const pilots = {
  race({ m }, mode, def) {
    m.controls.gearDown = false; m.controls.flapsStage = 0;
    return (dt) => {
      const g = mode.gates; const i = Math.min(mode.index, g.length - 1); const a = g[i]; const b = g[i + 1] ?? { x: a.x + a.dir.x * 2000, y: a.y, z: a.z + a.dir.z * 2000 };
      // Aim at the gate; close to it, look through it towards the next one.
      const d = Math.hypot(a.x - m.pos.x, a.z - m.pos.z); const look = m.vel.length() * 2.4; const k = clamp((look - d) / 1500, 0, 0.6); steerTo(m, { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k }, { maxG: Number(process.env.PG ?? 6), kt: def.kt * Number(process.env.PUSH ?? 1.12), dt });
    };
  },
};

const { Autopilot } = await import('../src/flight/autopilot.js');

/** An autopilot of the test's own (the one of the game is locked out in most events). */
function auto(m) {
  const ap = new Autopilot(); ap.onEvent = (x) => { if (process.env.V) console.log('   >', x); }; const ctl = { stick: { pitch: 0, roll: 0 }, master: Math.max(...m.controls.throttle), setMaster(v) { this.master = v; m.controls.throttle.fill(v); } };
  return { ap, fly(dt) { if (!ap.update(dt, m, ctl, null)) return false; const c = m.controls; c.pitch = ap.out.pitch; c.roll = ap.out.roll; c.yaw = c.steer = ap.out.yaw ?? 0; c.brakeLeft = c.brakeRight = ap.out.brake; return true; } };
}

/** Keep going along a compass heading at a climb angle. */
function along(m, heading, gamma, dt, o = {}) {
  const h = heading * DEG; const D = 30000; const g = gamma * DEG; steerTo(m, { x: m.pos.x + Math.sin(h) * Math.cos(g) * D, y: m.pos.y + Math.sin(g) * D, z: m.pos.z - Math.cos(h) * Math.cos(g) * D }, { maxG: 3, dt, ...o });
}

/** Engine-off landing: turn onto the extended centreline, best glide, flaps when high, flare. */
function glide(m, end, elevation, kt) {
  const h = end.heading * DEG; const f = { x: Math.sin(h), z: -Math.cos(h) }; const aim = 250;
  return (dt) => {
    const dx = m.pos.x - end.threshold.x; const dz = m.pos.z - end.threshold.z; const al = dx * f.x + dz * f.z; const la = -dx * f.z + dz * f.x; const agl = m.pos.y - elevation; const c = m.controls; const ias = m.air.ias / KT;
    if (m.gear.weightOnWheels) { c.pitch = 0.2; c.roll = 0; c.brakeLeft = c.brakeRight = 0.7; c.steer = c.yaw = clamp(-la * 0.05 - (angle(m.telemetry.heading - end.heading)) * 0.05, -0.6, 0.6); return; }
    const need = (aim - al) / Math.max(agl, 1); if (need < 8 && agl > 60) c.flapsStage = 1; if (need < 7 && agl > 30) c.flapsStage = m.spec.flaps.stages.length - 1;
    const track = end.heading - clamp(la * 0.12, -45, 45); const vs = m.vel.y; let gamma = -5 + (ias - kt) * 0.9; if (need < 6 && agl > 30) { gamma = -12; c.yaw = 0.8; } if (agl < 14) gamma = Math.max(gamma, -agl * 0.22 - 0.25); if (agl < 14) gamma = -agl * 0.2 - 0.3;
    along(m, track, clamp(gamma, -14, 4), dt, { maxG: 1.6 }); if (agl < 6) c.pitch = clamp((-0.5 - vs) * 0.35 + 0.15, -0.1, 0.8);
  };
}
/** Straight in on the autopilot's own approach mode, with gear and flaps as the pilot's job. */
function approach(m, end, airport) {
  const a = auto(m); const h = end.heading * DEG; const f = { x: Math.sin(h), z: -Math.cos(h) }; let on = false; let t = 0; let yi = 0;
  return (dt) => {
    const c = m.controls; const s = m.spec; t += dt; const dx = m.pos.x - end.threshold.x; const dz = m.pos.z - end.threshold.z; const la = -dx * f.z + dz * f.x; const ias = m.air.ias / KT;
    if (!on) { on = true; a.ap.engage(m, m.telemetry); a.ap.at = true; a.ap.armApproach({ airport, endId: end.id }, m); if (Math.abs(la) > 600) a.ap.ias = Math.round(s.speeds.vapp * 1.25); }
    if (a.ap.lat === 'HDG') a.ap.hdg = Math.round((end.heading - clamp(la * 0.05, -45, 45) + 360) % 360);
    if (!m.gear.weightOnWheels && t % 2 < dt) { let n = 0; for (let i = 1; i <= s.flaps.landingStage; i++) if (ias < Math.min(s.flaps.stages[i].vs * 1.6, s.speeds.vfe)) n = i; if (n > c.flapsStage) c.flapsStage++; } if (ias < s.speeds.vapp * 1.6) c.gearDown = true;
    const flying = a.fly(dt); if (flying && !m.gear.weightOnWheels && m.engines.some((e) => e.failed)) { const e = angle(end.heading - m.telemetry.heading); yi = clamp(yi + e * 0.02 * dt, -0.7, 0.7); c.yaw = clamp(e * 0.07 + yi - m.w.y * -0.6, -0.9, 0.9); if (m.agl < 9) c.roll = clamp((clamp(-la * 0.25, -4, 4) - m.telemetry.bank) * 0.06 - m.w.x * 0.4, -0.7, 0.7); }
    if (!flying && m.gear.weightOnWheels) { c.throttle.fill(0); c.brakeLeft = c.brakeRight = 0.6; c.pitch = 0; c.roll = 0; }
  };
}
const angle = (d) => ((d % 360) + 540) % 360 - 180;

Object.assign(pilots, {
  landing({ m, airport, end }, mode, def) {
    if (def.id === 'l4') return glide(m, end, airport.elevation, 68);
    if (!m.spec.finalStart && def.id !== 'l6' && def.id !== 'l5') return approach(m, end, airport);
    const a = auto(m); let on = false;
    return (dt) => { if (!on) { on = true; m.telemetry; a.ap.land(m, airport, end.id); } if (!a.fly(dt) && m.gear.weightOnWheels) { m.controls.brakeLeft = m.controls.brakeRight = 0.6; m.controls.throttle.fill(0); } };
  },
  speed({ m, end }, mode, def) {
    const c = m.controls; const h0 = def.spawn?.heading ?? end.heading; let t = 0;
    return (dt) => {
      t += dt; c.throttle.fill(1); c.parkingBrake = false; const ias = m.air.ias / KT; const M = m.air.mach; const alt = m.pos.y;
      if (m.gear.weightOnWheels && !def.spawn) { c.pitch = ias > m.spec.speeds.vr ? 0.45 : 0; c.roll = 0; return; }
      if (m.agl > 15) { c.gearDown = false; c.flapsStage = 0; }
      const g = def.goal; let gamma = 0;
      if (g.mach === 1) gamma = m.agl < 60 ? 3 : 0;
      else if (g.alt) gamma = M < 0.88 && alt < 3500 ? 3 : 48;
      else if (g.trap) { gamma = clamp((95 - m.agl) * 0.04, -4, 5); }
      else if (g.mach === 2) gamma = clamp((ias - 465) * 0.05, -2, 3);
      else if (g.mach === 3) gamma = clamp((ias - 425) * 0.05, -2, 5);
      else if (g.apogee) { if (!m.special.on.rocket) m.special.perform('rocket', m); gamma = alt < 16000 ? 25 : 62; }
      else if (g.peak) { const b = m.special.boost; if (b?.attached && !b.burning && b.left > 0) m.special.perform('booster', m); if (b?.attached && b.left <= 0) m.special.perform('separate', m); if (M > 4.6 && !m.special.on.cowl) m.special.perform('cowl', m); if (m.special.has.has('cooling') && M > 4 && !m.special.on.cooling) m.special.perform('cooling', m); gamma = clamp((ias - 620) * 0.03 + (22000 - alt) * 0.0006, -2, 14); }
      else if (g.mach === 10) { if (M > 3 && !m.special.on.cooling) m.special.perform('cooling', m); gamma = M < 1.3 && alt > 9000 ? -3 : clamp((ias - 540) * 0.04, -2, 10); }
      along(m, h0, gamma, dt, { maxG: g.alt || g.apogee ? 4 : 2.5 }); c.throttle.fill(g.trap && ias > m.spec.limits.vne * 0.97 ? 0.5 : 1);
    };
  },
  school({ m, airport, end, session }, mode, def) {
    const c = m.controls; const ap = session.controls.autopilot; const a = { ctl: { stick: { pitch: 0, roll: 0 }, master: 0.5, setMaster(v) { this.master = v; c.throttle.fill(v); } } };
    const own = auto(m); let landing = false; const g = glide(m, end, airport.elevation, 68); let k = -1; let t = 0;
    const S = {
      f1: [(d) => along(m, end.heading, 5, d, { kt: 85 }), (d) => along(m, end.heading, -5, d, { kt: 100 }), (d) => bank(-25, d), (d) => bank(25, d), (d) => along(m, m.telemetry.heading, 0, d, { kt: 95 }), (d) => { along(m, end.heading, 0, d); c.throttle.fill(0.15); }, (d) => { along(m, end.heading, -1, d); c.throttle.fill(1); }],
      f2: [() => { c.parkingBrake = false; }, () => { c.throttle.fill(1); }, () => { c.throttle.fill(1); c.pitch = m.air.ias / KT > 54 ? 0.35 : 0; }, (d) => { along(m, end.heading, 5 + (m.air.ias / KT - 75) * 0.4, d); c.throttle.fill(1); }, (d) => { c.flapsStage = 0; along(m, end.heading, 4, d); c.throttle.fill(1); }, (d) => { along(m, end.heading, m.agl > 295 ? 0 : 5, d); c.throttle.fill(m.agl > 295 ? 0.6 : 1); }],
      f3: [(d) => along(m, turn(0, 1), 0, d, { kt: 100, maxG: 1.4 }), (d) => along(m, turn(90, 1), 0, d, { kt: 100, maxG: 1.4 }), (d) => along(m, turn(270, -1), 0, d, { kt: 100, maxG: 1.4 }), (d) => { c.trim = 0.05; along(m, 270, 0, d, { kt: 100 }); }],
      f4: [(d) => { c.throttle.fill(0); along(m, 0, 0, d); }, (d) => { c.throttle.fill(0); along(m, m.telemetry.heading, 6, d); c.pitch = Math.max(c.pitch, 0.5); }, (d) => { along(m, m.telemetry.heading, -12, d); c.throttle.fill(1); }, (d) => { along(m, m.telemetry.heading, 4, d); c.throttle.fill(1); }],
      f7: [(d) => { along(m, 90, 0, d); c.throttle.fill(1); }, () => { c.roll = 1; c.pitch = 0.05; }, () => { const b = m.telemetry.bank; c.roll = clamp((75 - b) * 0.04 - m.telemetry.rollRate * 0.01, -1, 1); c.pitch = b > 60 ? 0.9 : 0; }, (d) => { along(m, m.telemetry.heading, 0, d); c.throttle.fill(0); c.speedbrake = true; }, (d) => { along(m, m.telemetry.heading, 0, d, { kt: 170 }); c.speedbrake = false; c.gearDown = true; }],
      f9: [(d) => { along(m, 340, 0, d); c.throttle.fill(1); }, (d) => { along(m, 340, -1, d); c.throttle.fill(1); }, () => { const b = m.telemetry.bank; c.roll = clamp((75 - b) * 0.04 - m.telemetry.rollRate * 0.01, -1, 1); c.pitch = b > 60 ? 0.9 : 0; }, (d) => { along(m, m.telemetry.heading, m.telemetry.bank ** 2 > 400 ? 5 : 75, d, { maxG: 5 }); c.throttle.fill(1); }, (d) => { along(m, 160, 0, d, { maxG: 4 }); }],
    };
    const turn = (to, dir) => { const now = m.telemetry.heading; let e = angle(to - now); if (dir > 0 && e < -20) e += 360; if (dir < 0 && e > 20) e -= 360; return now + clamp(e * 1.2, -50, 50); };
    const bank = (b, d) => { along(m, m.telemetry.heading, 0, d, { kt: 95 }); c.roll = clamp((b - m.telemetry.bank) * 0.05 - m.telemetry.rollRate * 0.02, -1, 1); };
    return (dt) => {
      t += dt; if (k !== mode.at) { k = mode.at; }
      if (def.id === 'f5') { if (!landing) { landing = true; m.telemetry; own.ap.land(m, airport, end.id); } if (k === 0) c.flapsStage = m.spec.flaps.landingStage; if (!own.fly(dt) && m.gear.weightOnWheels) c.brakeLeft = c.brakeRight = 0.6; return; }
      if (def.id === 'f6') { if (!landing && m.agl > 330) { landing = false; const to = { x: end.threshold.x - Math.sin(end.heading * DEG) * 1500, z: end.threshold.z + Math.cos(end.heading * DEG) * 1500 }; const d = Math.hypot(to.x - m.pos.x, to.z - m.pos.z); const h = d < 700 ? m.telemetry.heading + 30 : Math.atan2(to.x - m.pos.x, -(to.z - m.pos.z)) / DEG; along(m, h, clamp(-5 + (m.air.ias / KT - 68) * 0.9, -14, 4), dt, { maxG: 1.5 }); } else { landing = true; flat(dt); } return; }
      if (def.id === 'f8') { if (k === 0 && !ap.on && t > 1) ap.engage(m, m.telemetry); if (k === 1) ap.at = true; if (k === 2 && ap.auto !== 'LAND') ap.land(m, airport, end.id); if (ap.on && ap.update(dt, m, a.ctl, null)) { c.pitch = ap.out.pitch; c.roll = ap.out.roll; c.yaw = c.steer = ap.out.yaw ?? 0; c.brakeLeft = c.brakeRight = ap.out.brake; } else if (m.gear.weightOnWheels) c.brakeLeft = c.brakeRight = 0.5; return; }
      S[def.id]?.[k]?.(dt);
    };
    /** Straight ahead onto whatever is below. */
    function flat(dt) { const agl = m.agl; if (m.gear.weightOnWheels) { c.pitch = 0.2; c.roll = 0; c.brakeLeft = c.brakeRight = 0.6; return; } if (agl < 60) c.flapsStage = m.spec.flaps.stages.length - 1; const r = m.telemetry.bank; along(m, m.telemetry.heading, agl < 14 ? -agl * 0.2 - 0.3 : clamp(-5 + (m.air.ias / KT - 68) * 0.9, -14, 4), dt, { maxG: 1.5 }); if (agl < 30) c.roll = clamp(-r * 0.04, -0.5, 0.5); if (agl < 6) c.pitch = clamp((-0.5 - m.vel.y) * 0.35 + 0.15, -0.1, 0.8); }
  },
});
