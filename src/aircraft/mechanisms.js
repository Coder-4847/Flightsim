import { smoothstep } from '../flight/units.js';

// Extra motion channels for aircraft with machinery of their own: each function adds values (usually 0..1) to the
// channel table `c`, and the parts of the model that name a channel follow it (see aircraftView.js).
// ease(name, target, rate) moves a channel smoothly.

const clamp = (x) => Math.max(0, Math.min(1, x));

export const CHANNELS = {};

/** Nightfall: inlet ramps, turbine door, cowl lip and nozzle flaps follow the engine cycle, the throttle and the speed. */
CHANNELS.nightfall = (c, model, dt, ease) => {
  const mode = model.special.mode; const M = c.mach; const run = model.engines.some((e) => e.running !== false) ? 1 : 0;
  ease('turbshut', mode === 'TURB' ? 0 : mode === 'RAM' ? 0.72 : 1, 1.1); // door over the turbine tunnel, splitter behind it
  ease('ramp', run * (mode === 'TURB' ? clamp((M - 1.2) / 3) * 0.45 : mode === 'RAM' ? 0.45 + 0.35 * smoothstep(2, 5, M) : 1), 1.4);
  ease('cowlk', mode === 'SCRAM' ? 1 : mode === 'RAM' ? 0.5 : -0.35 * run, 1.6); // lip: drooped open for the turbine, closing up as the shock lies down
  ease('nozk', mode === 'SCRAM' ? -1 : mode === 'RAM' ? -0.55 : c.ab > 0.02 ? -0.15 - 0.35 * c.ab : c.thr < 0.4 ? 0.1 : 0.45, 1.6); // flaps: wide open for the big hot jet, squeezed for dry thrust
};

/** Concorde: inlet ramps come down with Mach number; the buckets close to a wedge at low speed and to a full reverser on the ground. */
CHANNELS.concorde = (c, model, dt, ease) => { ease('iramp', smoothstep(1.2, 2, c.mach), 1); ease('bucket', c.reverse > 0.05 ? 1 : c.mach < 0.55 ? 0.24 * (1 - c.mach * 0.6) : 0, 2.2); };

