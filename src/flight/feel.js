import { KT, clamp, smoothstep } from './units.js';

// How the air and the ground shake the aircraft. `update` works out the strength of every source of vibration (0..1);
// the flight model turns part of it into real motion, and the camera and the sounds use the same numbers, so
// what you see, hear and feel always agree.

export class Feel {
  constructor(spec) {
    this.spec = spec;
    const sonic = (spec.speeds.cruise ?? 0) > 330 || (spec.aero.hyper ?? 0) > 0; // built to go through Mach 1
    this.sonic = sonic;
    this.mcrit = spec.aero.machCrit ?? 0.8;
    this.reset();
  }

  reset() {
    this.stall = 0; // wing buffet close to and past the stall
    this.mach = 0; // shock waves on the wing
    this.config = 0; // gear, flaps and speedbrake in the airflow
    this.air = 0; // rough air
    this.ground = 0; // wheels rolling
    this.engine = 0; // afterburner and rockets
    this.buffet = 0; // the sum of what shakes the airframe
    this.cushion = 0; // ground effect
    this.bump = 0; // decaying jolt of a touchdown or a gust
  }

  jolt(k) { this.bump = Math.max(this.bump, clamp(k, 0, 1.5)); }

  update(dt, m, air) {
    const { spec } = this;
    const wheels = m.gear.weightOnWheels;
    const q = clamp(air.qbar / 6000, 0, 1.4);
    const a = Math.abs(air.alpha) / Math.max(air.alphaStall, 0.05);
    const sp = m.special;
    const wing = 1 - clamp(sp.hoverK + sp.tilt * 1.5, 0, 1);
    this.stall = wheels ? 0 : (smoothstep(0.8, 1.05, a) * 0.45 + air.separation * 0.55) * clamp(q * 2.6, 0, 1) * wing;
    // Transonic: a jet that is not built for it shakes above its critical Mach number; the others get one brief shudder.
    this.mach = this.sonic
      ? 0.22 * smoothstep(0.93, 0.98, air.mach) * (1 - smoothstep(1.02, 1.09, air.mach)) * clamp(q, 0, 1)
      : smoothstep(this.mcrit + 0.02, this.mcrit + 0.13, air.mach) * 0.8 * clamp(q * 1.5, 0, 1);
    const v = air.ias / KT;
    const fast = clamp(v / Math.max(spec.limits.vne, 1), 0, 1.2);
    const vfe = spec.speeds.vfe ?? spec.speeds.vapp * 1.6;
    const flap = clamp(m.surfaces.flap / 40, 0, 1);
    const gear = spec.gear.retractable ? m.gear.extension : 0;
    this.config = wheels ? 0 : clamp(
      m.surfaces.speedbrake * (spec.aero.speedbrakeCd > 0 ? 1 : 0) * 0.55 * smoothstep(0.15, 0.7, fast)
      + gear * 0.3 * smoothstep(vfe * 0.7, vfe * 1.3, v)
      + flap * 0.35 * smoothstep(vfe * 0.75, vfe * 1.15, v)
      + 0.5 * smoothstep(0.97, 1.08, fast), 0, 1);
    this.air = wheels ? 0 : (m.world.turbulence ?? 0) * clamp(air.tas / 60, 0, 1.3) * clamp(Math.sqrt(9000 / m.mass), 0.35, 1.2);
    const gs = Math.hypot(m.vel.x, m.vel.z);
    const soft = wheels ? clamp((m.world.surface(m.pos.x, m.pos.z).rolling - 0.02) / 0.06, 0.12, 1) : 0;
    this.ground = wheels ? clamp(gs / 55, 0, 1.2) * (0.2 + 0.8 * soft) + (m.controls.brakeLeft + m.controls.brakeRight > 1 && gs > 4 ? 0.08 : 0) : 0;
    let burn = 0;
    for (const e of m.engines) burn = Math.max(burn, e.afterburner ?? 0);
    if (sp.boost?.burning || (sp.on.rocket && m.engines.some((e) => e.thrust > 100))) burn = 1;
    this.engine = burn * clamp(1 - air.mach / 6, 0.25, 1);
    this.cushion = wheels ? 0 : clamp(1 - (m.agl - m.gear.height) / (spec.wing.span * 0.5), 0, 1) * clamp(v / spec.speeds.vapp, 0, 1);
    this.buffet = clamp(this.stall + this.mach + this.config * 0.6, 0, 1);
    this.bump *= Math.exp(-dt * 4.5);
  }
}

/** How uneven the ground is at a point, in metres (smooth in x and z, so a wheel can roll over it). */
export function roughness(x, z, rolling) {
  const h = rolling > 0.05 ? 0.028 : 0.0035; // open ground, pavement
  return h * (Math.sin(x * 0.63 + Math.sin(z * 0.21) * 2) * Math.sin(z * 0.57 + 1.3) + 0.45 * Math.sin(x * 1.71 + z * 1.13));
}

/** Wet runways at high speed: the tyre rides up on the water. Returns the share of grip that is left. */
export const aquaplane = (wet, speed) => 1 - 0.45 * smoothstep(0.35, 0.95, wet) * smoothstep(42, 72, speed);
