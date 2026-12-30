import { clamp } from '../flight/units.js';

// What g does to the pilot. Pulling hard drains the head: after a few seconds the colours go, then the edges of
// the picture, then everything. Pushing hard does the opposite (a red-out). Short pulls are free, and rest brings
// the sight back. It only changes the picture and the sound; the aircraft keeps flying as commanded.

export class PilotG {
  constructor() { this.reset(); }

  reset() {
    this.grey = 0; // 0 clear .. 1 blacked out
    this.red = 0;
    this.strain = 0; // breathing effort, for the sound
    this.reserve = 1; // oxygen left in the head: gives a few free seconds
    this.warned = false;
  }

  /** @param nz load factor; @param suit true in fast jets (a g-suit is worth about 1.5 g) */
  update(dt, nz, suit) {
    const limit = suit ? 6 : 4.4;
    const over = nz - limit;
    if (over > 0) this.reserve = Math.max(0, this.reserve - dt * (0.12 + over * 0.13));
    else this.reserve = Math.min(1, this.reserve + dt * 0.3);
    const want = this.reserve < 0.6 && over > -0.4 ? clamp((0.6 - this.reserve) / 0.6 * (0.55 + over * 0.28), 0, 1) : 0;
    this.grey += (want - this.grey) * (1 - Math.exp(-dt * (want > this.grey ? 1.6 : 1.1)));
    const neg = clamp((-nz - 1.6) / 2.2, 0, 1);
    this.red += (neg - this.red) * (1 - Math.exp(-dt * (neg > this.red ? 0.9 : 1.6)));
    const effort = clamp((nz - limit * 0.7) / 3, 0, 1);
    this.strain += (effort - this.strain) * (1 - Math.exp(-dt * 2));
    if (this.grey < 0.001) this.grey = 0;
    if (this.red < 0.001) this.red = 0;
  }
}
