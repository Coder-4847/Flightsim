import { EventMode } from './eventBase.js';
import { MEDAL_NAMES, deltaText, loadGhost, medalFor, saveGhost, timeText } from './events.js';
import { buildCourse } from './courses.js';

// A race through gates. The clock starts at the first gate. A gate flown past costs seconds and the race goes on, so one
// mistake does not end it. The best run is kept as a ghost to fly against.

export const PENALTY = 4;
const GHOST_HZ = 5;

export class RaceMode extends EventMode {
  constructor(plan, runner) { super(plan, runner); this.course = buildCourse(this.def); this.gates = this.course.gates; }

  startOptions() {
    const { spawn, map } = this.course; const near = map.airports.reduce((b, a) => (!b || Math.hypot(a.x - spawn.x, a.z - spawn.z) < Math.hypot(b.x - spawn.x, b.z - spawn.z) ? a : b), null);
    return { ...this.common(), airportCode: near.code, endId: near.runways[0].ends[0].id, startMode: 'custom', spawn };
  }

  setup() {
    this.index = 0; this.missed = 0; this.clock = null; this.splits = []; this.prev = null; this.delta = null; this.trace = []; this.acc = 0;
    this.ghost = this.runner.settings?.get('evt_ghost') === false ? null : loadGhost(this.runner.saves, this.def.id); this.bestSplits = this.best?.splits ?? null;
    this.runner.session.setCourse?.({ gates: this.gates, ghost: this.ghost, state: () => ({ index: this.index, ghost: this.ghostAt() }) });
    this.flash('Get ready', 'info', 'The clock starts at the first gate');
  }

  get time() { return this.clock == null ? 0 : this.clock + this.missed * PENALTY; }

  /** Physics-rate: the exact moment a gate plane is crossed. */
  step(dt, m) {
    if (this.over || m.crashed) return;
    if (this.clock != null) this.clock += dt;
    const g = this.gates[this.index]; if (!g) return;
    const d = (m.pos.x - g.x) * g.dir.x + (m.pos.z - g.z) * g.dir.z; const last = this.prev; this.prev = d;
    if (last == null || last > 0 || d < 0) return;
    const k = last === d ? 0 : last / (last - d); const x = m.pos.x - m.vel.x * dt * (1 - k); const y = m.pos.y - m.vel.y * dt * (1 - k); const z = m.pos.z - m.vel.z * dt * (1 - k);
    const off = Math.hypot((x - g.x) * -g.dir.z + (z - g.z) * g.dir.x, y - g.y);
    if (off > 1600) return; // nowhere near: this was not an attempt
    const hit = off <= g.r + 6;
    if (this.clock == null) { this.clock = (1 - k) * dt; this.trace = []; }
    if (!hit) this.missed++;
    this.index++; this.prev = null; const now = this.time; this.splits.push(Math.round(now * 100) / 100);
    const ref = this.bestSplits?.[this.index - 1]; this.delta = ref != null && this.index > 1 ? now - ref : null;
    const sub = this.delta != null ? deltaText(this.delta) : ''; this.runner.emit('gate', { hit, index: this.index - 1 });
    if (this.index >= this.gates.length) { this.#finish(); return; }
    if (this.index === 1) this.flash('Go!', hit ? 'good' : 'bad', hit ? '' : `Missed: +${PENALTY} s`);
    else if (!hit) this.flash(`Missed gate: +${PENALTY} s`, 'bad', sub);
    else if (this.delta != null) this.flash(sub, this.delta <= 0 ? 'good' : 'warn');
    this.runner.session.courseView?.hit(this.index - 1, hit);
  }

  play(dt, tel, m) {
    if (this.clock == null) return;
    this.acc += dt; if (this.acc >= 1 / GHOST_HZ) { this.acc -= 1 / GHOST_HZ; const r = (v, k) => Math.round(v * k) / k; this.trace.push(r(m.pos.x, 10), r(m.pos.y, 10), r(m.pos.z, 10), r(m.q.x, 1e4), r(m.q.y, 1e4), r(m.q.z, 1e4), r(m.q.w, 1e4)); }
    const g = this.gates[this.index]; if (!g) return;
    const far = Math.hypot(m.pos.x - g.x, m.pos.z - g.z); if (far > 9000) this.fail('You left the course');
  }

  #finish() {
    const n = this.gates.length; const time = this.time; const old = this.best?.value;
    const kmh = (this.course.length / this.clock) * 3.6; const notes = [`${n - this.missed} of ${n} gates · average ${Math.round(kmh / 1.852)} kt`]; if (this.missed) notes.push(`${this.missed} missed: +${this.missed * PENALTY} s`);
    if (old == null || time < old) saveGhost(this.runner.saves, this.def.id, { t: Math.round(time * 100) / 100, a: this.def.aircraft, p: this.trace });
    this.flash('Finish', 'good', timeText(time));
    this.complete(Math.round(time * 100) / 100, { notes, text: timeText, extra: { splits: this.splits } });
  }

  /** The ghost's place at the present time: { p: [7 numbers], q: next 7, k } or null. */
  ghostAt() {
    const g = this.ghost; if (!g || this.clock == null || this.over) return null; const f = this.clock * GHOST_HZ - 1; const i = Math.floor(f); const n = g.p.length / 7; if (i < 0 || i >= n - 1) return null;
    return { a: g.p.slice(i * 7, i * 7 + 7), b: g.p.slice(i * 7 + 7, i * 7 + 14), k: f - i };
  }

  hud() {
    const g = this.gates[Math.min(this.index, this.gates.length - 1)]; const t = this.time; const m = this.def.medals; const live = this.clock == null ? 4 : medalFor(t, m);
    return {
      kicker: this.def.title, big: this.clock == null ? 'Start' : timeText(t), delta: this.delta == null ? null : { text: deltaText(this.delta), good: this.delta <= 0 },
      sub: `Gate ${Math.min(this.index + 1, this.gates.length)} of ${this.gates.length}${this.missed ? ` · ${this.missed} missed` : ''}`, progress: this.index / this.gates.length,
      target: live ? { medal: live, text: `${MEDAL_NAMES[live]} ${timeText(m[live - 1])}` } : { medal: 0, text: `Bronze ${timeText(m[0])}` },
      marker: { x: g.x, y: g.y, z: g.z, label: this.index ? '' : 'Start', kind: 'gate', size: g.r },
    };
  }

  info() {
    const b = this.best;
    return { title: this.def.title, subtitle: b?.value != null ? `Your best: ${timeText(b.value)}` : 'Fly through every gate', rows: [['Gate', `${this.index} / ${this.gates.length}`], ['Time', timeText(this.time)], ...this.def.medals.map((l, i) => [MEDAL_NAMES[i + 1], timeText(l)])], goals: [{ text: `A missed gate costs ${PENALTY} seconds`, done: false }] };
  }
}
