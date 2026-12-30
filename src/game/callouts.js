// Height call-outs on the way down to a runway, like the radio altimeter voice of an airliner.

const STEPS = [1000, 500, 200, 100, 50, 40, 30, 20, 10];
const WORDS = { 1000: 'one thousand', 500: 'five hundred', 200: 'two hundred', 100: 'one hundred', 50: 'fifty', 40: 'forty', 30: 'thirty', 20: 'twenty', 10: 'ten' };

export class Callouts {
  constructor(audio, settings) { this.audio = audio; this.settings = settings; this.reset(); }
  reset() { this.last = 0; this.armed = false; }

  /** Returns the words spoken, for tests. */
  update(t, model, guide) {
    const h = Math.max(0, (model.agl - model.gear.height) * 3.28084); const was = this.last; this.last = h;
    if (t.onGround || model.crashed || h > 1200) { this.armed = h > 1200; return null; }
    if (h > 80) this.armed = true;
    if (!this.settings.get('aid_callouts') || !this.armed || t.vsFpm > -80 || t.gear < 0.9 || was <= h || model.special.hoverK > 0.3) return null;
    if (h > 220 && !guide) return null; // cruising low is not an approach
    const low = STEPS.filter((s) => was > s && h <= s).at(-1); // several can go by in one frame: say the lowest
    if (!low) return null;
    this.audio.speakNow(WORDS[low]);
    return WORDS[low];
  }
}
