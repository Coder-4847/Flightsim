import { MEDAL_NAMES, eventById, medalFor, record, recordOf } from './events.js';

// What races, landing challenges, speed runs and flight school have in common: the event from the list, hands-on flying
// (the autopilot stays off), storing the result with its medal and prize, and the lines of the report.

export const angle = (d) => ((d % 360) + 540) % 360 - 180;
export const bearing = (dx, dz) => ((Math.atan2(dx, -dz) * 180) / Math.PI + 360) % 360;
export const hash = (id) => [...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

export class EventMode {
  constructor(plan, runner) {
    this.plan = plan; this.runner = runner; this.def = eventById(plan.mode, plan.id); this.title = this.def.title;
    this.better = this.def.better ?? 'low'; this.manual = true;
  }

  get best() { return recordOf(this.runner.saves, this.def.kind, this.def.id); }

  common() {
    const d = this.def;
    return { aircraftId: d.aircraft, mapId: d.map, hour: d.hour ?? 12, sky: d.sky ?? 'clear', weather: d.weather ?? 'calm', seed: hash(d.id), liveryId: 'factory', tuning: {}, scripted: true, ...(d.fuelKg != null ? { fuelKg: d.fuelKg } : {}) };
  }

  begin() { this.elapsed = 0; this.over = false; this.setup?.(); }

  tick(dt, tel) {
    this.elapsed += dt; const s = this.runner.session;
    if (this.manual && s.controls?.autopilot?.on) { s.controls.autopilot.disengage('Autopilot is not allowed in this event', 'caution'); }
    if (!this.over && !s.model.crashed) this.play(dt, tel, s.model);
  }

  onTracker(type, p) { if (type === 'crash') this.fail(p.reason, true); else this.track?.(type, p); }

  flash(text, tone = 'info', sub = '') { this.runner.emit('flash', { text, tone, sub }); }

  /** The event was completed with this value. */
  complete(value, { title, subtitle, lines = [], notes = [], extra = {}, text, limits = this.def.medals }) {
    if (this.over) return; this.over = true;
    const r = this.runner; const medal = medalFor(value, limits, this.better); const rec = record(r.saves, this.def, value, medal, this.better, extra);
    const t = r.tracker; const { paid } = r.bank({ total: rec.prize, trackKm: t.trackKm, airborneSec: t.airborneSec, landed: !!this.landedFpm, fpm: this.landedFpm ?? null, reason: 'event' });
    const pay = r.saves.active && rec.prize ? [{ label: `${MEDAL_NAMES[medal]} medal prize`, amount: rec.prize }] : [];
    r.finish({
      mode: this.def.kind, event: this.def.id, success: true, title: title ?? (medal ? `${MEDAL_NAMES[medal]} medal` : 'Finished'), subtitle: subtitle ?? this.def.title, medal, valueText: text(value), record: rec.newBest && rec.before != null,
      first: rec.before == null, before: rec.before != null ? text(rec.before) : null, limits: limits.map((l) => text(l)), lines: [...lines, ...pay], total: paid, notes, guest: !r.saves.active && rec.prize > 0,
    });
    return rec;
  }

  fail(reason, crash = false) {
    if (this.over) return; this.over = true; const r = this.runner; const t = r.tracker;
    r.bank({ crashed: crash, trackKm: t.trackKm, airborneSec: t.airborneSec, reason: 'event' });
    r.finish({ mode: this.def.kind, event: this.def.id, success: false, crash, title: crash ? 'Crashed' : 'Not this time', subtitle: reason, medal: 0, lines: [], total: 0, notes: crash ? ['Events use a loaned aircraft: there is no repair bill.'] : [] });
  }
}
