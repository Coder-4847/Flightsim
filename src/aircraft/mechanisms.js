import { clamp, smoothstep } from '../flight/units.js';

// Extra motion channels for aircraft with machinery of their own: each function adds values (usually 0..1) to the
// channel table `c`, and the parts of the model that name a channel follow it (see aircraftView.js).
// ease(name, target, rate) moves a channel smoothly.

export const CHANNELS = {};
void clamp; void smoothstep;
