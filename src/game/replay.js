import * as THREE from 'three';

// The flight recorder. Twenty times a second it writes down everything the picture is made of: position and attitude,
// control surfaces, gear, engines, special systems, and the events in between (flares, broken parts, the crash).
// Playing back puts those numbers into the live aircraft for a moment, so the normal view, effects and sounds draw
// it; afterwards the aircraft gets its real state back, bit for bit.

export const RATE = 20;
const FIX = 52; // numbers per frame before the engines and the special systems
const PER_ENGINE = 4;
const KEYS = 26; // special-system positions
const bit = (on, n) => (on ? 2 ** n : 0);
const _q = new THREE.Quaternion();

export class Replay {
  constructor(model, minutes = 5) {
    this.model = model;
    this.nEng = model.engines.length;
    this.stride = FIX + this.nEng * PER_ENGINE + KEYS;
    this.cap = Math.max(0, Math.round(minutes * 60 * RATE));
    this.buf = null; // grows in blocks, so a short flight costs little memory
    this.posKeys = [];
    this.onKeys = Object.keys(model.special.on).slice(0, 40);
    this.modes = ['TURB'];
    this.clear();
  }

  clear() {
    this.count = 0; // frames kept
    this.head = 0; // next frame to write
    this.first = 0; // time of recording: seconds since the start
    this.clock = 0; // seconds recorded in total
    this.acc = 0;
    this.events = []; // { t, kind: 'fx' | 'damage' | 'touchdown' | 'crash', e }
    this.gone = [];
    this.closed = false; // the flight ended in a crash: nothing more to record
    this.playing = false;
    this.t = 0;
    this.done = 0;
  }

  get enabled() { return this.cap > 0; }
  get length() { return Math.max(0, (this.count - 1) / RATE); }
  get end() { return this.clock; }
  get start() { return this.end - this.length; }

  #slot(i) { return ((this.head - this.count + i + this.size) % this.size) * this.stride; }

  #grow() {
    const size = Math.min(this.cap, Math.max(RATE * 60, (this.size ?? 0) * 2));
    const next = new Float32Array(size * this.stride);
    if (this.buf) for (let i = 0; i < this.count; i++) { const s = this.#slot(i); next.set(this.buf.subarray(s, s + this.stride), i * this.stride); }
    this.buf = next; this.size = size; this.head = this.count % size;
  }

  /** Call every physics step. */
  record(dt) {
    if (!this.cap || this.playing || this.closed) return;
    this.acc += dt;
    if (this.acc < 1 / RATE - 1e-6) return;
    this.acc -= 1 / RATE;
    if (!this.buf) { this.size = 0; this.#grow(); }
    if (this.count >= this.size && this.size < this.cap) this.#grow();
    this.clock += this.count ? 1 / RATE : 0;
    this.#capture(this.buf, this.head * this.stride);
    this.head = (this.head + 1) % this.size;
    this.count = Math.min(this.size, this.count + 1);
    while (this.events.length && this.events[0].t < this.start) {
      const old = this.events.shift();
      if (old.kind === 'damage') this.gone.push(old); // it stays broken for the whole recording
    }
  }

  event(kind, e) {
    if (!this.cap || this.playing || this.closed) return;
    if (kind !== 'fx') { this.acc = 1 / RATE; this.record(0); } // a frame at the very moment it happens
    this.events.push({ t: this.clock, kind, e });
    if (kind === 'crash') this.closed = true;
  }

  #capture(b, o) {
    const m = this.model; const sp = m.special; const s = m.surfaces; const a = m.air; const g = m.gear; const c = m.controls;
    b.set([m.pos.x, m.pos.y, m.pos.z, m.q.x, m.q.y, m.q.z, m.q.w, m.vel.x, m.vel.y, m.vel.z, m.w.x, m.w.y, m.w.z,
      s.elevator, s.aileron, s.rudder, s.flap, s.speedbrake, g.extension, g.steerAngle ?? 0,
      a.nz, a.alpha, a.beta, a.tas, a.mach, a.ias, a.sigma, a.separation, a.cl, a.qbar, m.agl], o);
    let i = o + 31;
    for (const w of g.wheels) { b[i++] = w.compression; b[i++] = w.spin; }
    b[i++] = bit(g.weightOnWheels, 0) + bit(c.lights, 1) + bit(c.gearDown, 2) + bit(m.stalled, 3) + bit(m.stallWarning, 4) + bit(c.speedbrake, 5) + bit(m.sys.powered !== false, 6)
      + bit(sp.finOn, 7) + bit(sp.boost?.attached, 8) + bit(sp.boost?.burning, 9) + bit(m.airframe.burning, 10)
      + g.wheels.reduce((n, w, k) => n + bit(w.onGround, 11 + k) + bit(w.burst, 14 + k) + bit(w.gone, 17 + k), 0);
    b[i++] = g.strikes.reduce((n, p, k) => n + (k < 23 ? bit(p.load > 0, k) : 0), 0);
    let on = 0; let on2 = 0;
    this.onKeys.forEach((k, n) => { if (n < 20) on += bit(sp.on[k], n); else on2 += bit(sp.on[k], n - 20); });
    b[i++] = on; b[i++] = on2;
    let mode = this.modes.indexOf(sp.mode); if (mode < 0) mode = this.modes.push(sp.mode) - 1;
    b[i++] = mode; b[i++] = sp.skinT ?? 288; b[i++] = sp.edgeT ?? -1; b[i++] = sp.airT ?? 288; b[i++] = sp.hoverK ?? 0; b[i++] = sp.tilt ?? 0; b[i++] = m.airframe.fire ?? 0;
    b[i++] = m.fuel; b[i++] = c.throttle.length ? Math.max(...c.throttle) : 0;
    i = o + FIX;
    for (const e of m.engines) { b[i++] = e.spool; b[i++] = e.afterburner ?? 0; b[i++] = e.thrust; b[i++] = bit(e.running !== false, 0) + bit(e.failed, 1); }
    for (const k in sp.pos) { let n = this.posKeys.indexOf(k); if (n < 0) { if (this.posKeys.length >= KEYS) continue; n = this.posKeys.push(k) - 1; } b[i + n] = sp.pos[k]; }
  }

  /** Keep the real state; returns a function that puts it back. */
  #keep() {
    const m = this.model; const sp = m.special;
    const vec = ['pos', 'prevPos', 'vel', 'w', 'q', 'prevQ'].map((k) => [m[k], m[k].clone()]);
    const flat = [[m.surfaces], [m.air], [sp.pos], [sp.on], [m.controls], [m.airframe, ['burning', 'fire']], [m.gear, ['extension', 'steerAngle', 'weightOnWheels']],
      [m, ['agl', 'stalled', 'stallWarning', 'crashed', 'time']], [sp, ['mode', 'skinT', 'edgeT', 'airT', 'hoverK', 'tilt', 'finOn']], ...(sp.boost ? [[sp.boost]] : []),
      ...m.engines.map((e) => [e, ['spool', 'afterburner', 'thrust', 'running', 'failed']]), ...m.gear.wheels.map((w) => [w, ['compression', 'spin', 'onGround', 'burst', 'gone', 'load']]), ...m.gear.strikes.map((s) => [s, ['load']])]
      .map(([o, keys]) => [o, (keys ?? Object.keys(o)).filter((k) => typeof Object.getOwnPropertyDescriptor(o, k)?.get === 'undefined' && k in o).map((k) => [k, o[k]])]);
    const throttle = [...m.controls.throttle]; const fuel = m.tanks.length ? m.tanks.map((t) => t.content) : m._fuel;
    const events = m.events.splice(0);
    return () => {
      for (const [v, was] of vec) v.copy(was);
      for (const [o, list] of flat) for (const [k, v] of list) o[k] = v;
      m.controls.throttle.splice(0, throttle.length, ...throttle);
      if (m.tanks.length) m.tanks.forEach((t, i) => { t.content = fuel[i]; }); else m._fuel = fuel;
      m.events.length = 0; m.events.push(...events);
    };
  }

  /** Put the recorded moment `t` into the aircraft. */
  #apply(t) {
    const m = this.model; const sp = m.special; const b = this.buf;
    const f = Math.min(this.count - 1, Math.max(0, (t - this.start) * RATE)); const i0 = Math.floor(f); const k = f - i0;
    const A = this.#slot(i0); const B = this.#slot(Math.min(this.count - 1, i0 + 1));
    const L = (n) => b[A + n] + (b[B + n] - b[A + n]) * k; const N = (n) => b[(k < 0.5 ? A : B) + n]; const has = (v, n) => Math.floor(v / 2 ** n) % 2 === 1;
    m.pos.set(L(0), L(1), L(2)); m.q.set(b[A + 3], b[A + 4], b[A + 5], b[A + 6]); _q.set(b[B + 3], b[B + 4], b[B + 5], b[B + 6]); m.q.slerp(_q, k).normalize();
    m.prevPos.copy(m.pos); m.prevQ.copy(m.q); m.vel.set(L(7), L(8), L(9)); m.w.set(L(10), L(11), L(12));
    const s = m.surfaces; s.elevator = L(13); s.aileron = L(14); s.rudder = L(15); s.flap = L(16); s.speedbrake = L(17); m.gear.extension = L(18); m.gear.steerAngle = L(19);
    const a = m.air; a.nz = L(20); a.alpha = L(21); a.beta = L(22); a.tas = L(23); a.mach = L(24); a.ias = L(25); a.sigma = L(26); a.separation = L(27); a.cl = L(28); a.qbar = L(29); m.agl = L(30);
    m.gear.wheels.forEach((w, n) => { w.compression = L(31 + n * 2); w.spin = L(32 + n * 2); });
    const c = m.controls; const v = N(37); m.gear.weightOnWheels = has(v, 0); c.lights = has(v, 1); c.gearDown = has(v, 2); m.stalled = has(v, 3); m.stallWarning = has(v, 4); c.speedbrake = has(v, 5); sp.finOn = has(v, 7);
    if (sp.boost) { sp.boost.attached = has(v, 8); sp.boost.burning = has(v, 9); }
    m.airframe.burning = has(v, 10); m.gear.wheels.forEach((w, n) => { w.onGround = has(v, 11 + n); w.burst = has(v, 14 + n); w.gone = has(v, 17 + n); w.load = w.onGround ? 1000 : 0; });
    m.gear.strikes.forEach((p, n) => { p.load = n < 23 && has(N(38), n) ? m.mass * 3 : 0; });
    this.onKeys.forEach((key, n) => { sp.on[key] = n < 20 ? has(N(39), n) : has(N(40), n - 20); });
    sp.mode = this.modes[N(41)] ?? 'TURB'; sp.skinT = L(42); sp.edgeT = N(43) < 0 ? undefined : L(43); sp.airT = L(44); sp.hoverK = L(45); sp.tilt = L(46); m.airframe.fire = L(47);
    c.throttle.fill(L(49));
    let o = FIX; for (const e of m.engines) { e.spool = L(o); e.afterburner = L(o + 1); e.thrust = L(o + 2); e.running = has(N(o + 3), 0); e.failed = has(N(o + 3), 1); o += PER_ENGINE; }
    this.posKeys.forEach((key, n) => { sp.pos[key] = L(o + n); });
    m.time = t; m.feel.buffet = 0;
  }

  /** Begin playback `back` seconds before the end (default: everything). `hooks`: { reset(brokenParts), damage(e), fx(list), crash(e), touchdown(e) } */
  begin(hooks, back = Infinity) {
    if (this.playing || this.count < RATE) return false;
    this.hooks = hooks; this.restore = this.#keep(); this.playing = true; this.over = false; this.rate = 1; this.paused = false;
    this.seek(Math.max(this.start, this.end - back));
    return true;
  }

  /** Jump to time `t` (seconds of recording). */
  seek(t) {
    this.t = Math.min(this.end, Math.max(this.start, t));
    this.over = false; this.crashed = false; this.model.crashed = null;
    const broken = [...this.gone, ...this.events.filter((x) => x.kind === 'damage' && x.t < this.t)].map((x) => x.e);
    this.#apply(this.t);
    this.hooks.reset(broken);
  }

  /** Per frame. Returns the seconds of flight that went by (0 while paused or at the end). */
  advance(dt) {
    if (!this.playing) return 0;
    if (this.over) return this.crashed ? dt * this.rate : 0; // the wreck keeps burning after the last frame
    if (this.paused) { this.#apply(this.t); return 0; }
    const from = this.t; this.t = Math.min(this.end, this.t + dt * this.rate);
    this.#apply(this.t);
    for (const x of this.events) {
      if (x.t < from || x.t >= this.t) { if (!(x.t === this.end && this.t >= this.end)) continue; }
      if (x.kind === 'crash') { this.crashed = true; this.over = true; if (!x.e.survived) this.model.crashed = x.e; this.hooks.crash(x.e); } else this.hooks[x.kind]?.(x.e);
    }
    if (this.t >= this.end) this.over = true;
    return this.t - from;
  }

  /** Stop playback and give the aircraft its real state back. */
  finish() {
    if (!this.playing) return;
    this.playing = false;
    this.restore(); this.restore = null;
  }

  /** Moments worth jumping to. */
  marks() { return this.events.filter((x) => x.kind === 'touchdown' || x.kind === 'crash' || (x.kind === 'damage' && x.e.part)).map((x) => ({ t: x.t, kind: x.kind })); }
}
