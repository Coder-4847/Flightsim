import {
  COLORS, airspeedDial, altimeterDial, arc, attitudeDial, bezel, engineDisplay, fuelDisplay, headingDial, hud, led, mfdMap, needle, pfd, scale, simpleGauge, title, turnCoordinator, vsiDial,
} from './instruments.js';
import { isa } from '../../flight/atmosphere.js';

// Every instrument a panel can carry, by name. All share one signature, (ctx, w, h, t, m), and fill their whole canvas:
// t is the telemetry snapshot, m the flight model. decks.js decides which aircraft gets which.

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const k = clamp((x - a) / (b - a), 0, 1); return k * k * (3 - 2 * k); };
const G = '#46f08c'; const C = '#58d0ff'; const A = '#ffb84a'; const W = '#e8eef2'; const D = '#7f8c98'; const R = '#ff5a4e'; const M = '#ff7bd8';

const text = (ctx, s, x, y, size, color = W, align = 'left', weight = 'bold') => {
  ctx.fillStyle = color; ctx.font = `${weight} ${Math.round(size)}px Arial`; ctx.textAlign = align; ctx.textBaseline = 'middle'; ctx.fillText(s, x, y);
};
const line = (ctx, pts, color, width = 2, dash = null) => {
  ctx.strokeStyle = color; ctx.lineWidth = width; ctx.setLineDash(dash ?? []);
  ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke(); ctx.setLineDash([]);
};
const poly = (ctx, pts, fill, stroke, width = 2) => {
  ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath();
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke(); }
};
const back = (ctx, w, h, color = '#04080b', name = null) => { ctx.fillStyle = color; ctx.fillRect(0, 0, w, h); if (name) text(ctx, name, w / 2, h * 0.055, h * 0.052, C, 'center'); };
const fmt = (v) => Math.round(v).toLocaleString('en-US');
const egt = (e, spec) => (e.running === false ? 60 : 280 + e.n1 * (spec.engines.spec.type === 'turboprop' ? 4.6 : 5.2) + (e.afterburner ?? 0) * 160);

// Short histories for the strip charts and the trail on the energy display, kept per flight model.
const history = new WeakMap();
function track(m, t) {
  let h = history.get(m);
  if (!h) history.set(m, h = { t: -1, rows: [] });
  if (m.time < h.t) { h.t = -1; h.rows.length = 0; }
  if (m.time - h.t > 0.5) { h.t = m.time; h.rows.push([t.mach, t.qbar / 1000, t.alpha, t.skinC, t.altitudeFt, t.nz]); if (h.rows.length > 180) h.rows.shift(); }
  return h.rows;
}

// ---- round dials -----------------------------------------------------------------------------------------------------
const dial = (fn) => (ctx, w, h, t, m) => { ctx.clearRect(0, 0, w, h); fn(ctx, w / 2, h / 2, Math.min(w, h) / 2 * 0.9, t, m); };
const gauge = (o) => dial((ctx, x, y, r, t, m) => { const g = o(t, m); if (g) simpleGauge(ctx, x, y, r, g); });
const eng = (i, t) => t.engines[Math.min(i, t.engines.length - 1)];
const steps = (max, n = 5) => { const raw = max / n; const p = 10 ** Math.floor(Math.log10(raw)); return [1, 2, 2.5, 5, 10].map((k) => k * p).find((k) => k >= raw); };

const dials = {
  asi: dial((ctx, x, y, r, t, m) => airspeedDial(ctx, x, y, r, t, m.spec)),
  adi: dial((ctx, x, y, r, t) => attitudeDial(ctx, x, y, r, t)),
  alt: dial((ctx, x, y, r, t) => altimeterDial(ctx, x, y, r, t)),
  vsi: dial((ctx, x, y, r, t) => vsiDial(ctx, x, y, r, t)),
  hsi: dial((ctx, x, y, r, t) => headingDial(ctx, x, y, r, t)),
  turn: dial((ctx, x, y, r, t) => turnCoordinator(ctx, x, y, r, t)),
  mach: gauge((t, m) => { const max = m.spec.limits.mmo > 4 ? Math.ceil(m.spec.limits.mmo) : Math.ceil(m.spec.limits.mmo * 2 + 0.4) / 2; return { label: 'MACH', unit: t.mach.toFixed(2), value: t.mach, min: 0, max, major: max > 6 ? 2 : max > 3 ? 0.5 : max > 1.5 ? 0.5 : 0.2, bands: [{ from: m.spec.limits.mmo, to: max, color: COLORS.red }], format: (v) => +v.toFixed(1) }; }),
  rpm: gauge((t) => ({ label: 'RPM', unit: 'x100', value: eng(0, t).rpm / 100, min: 0, max: 30, major: 5, bands: [{ from: 20, to: 25, color: COLORS.green }, { from: 27, to: 30, color: COLORS.red }] })),
  n1: gauge((t, m) => ({ label: m.spec.engines.spec.type === 'turboprop' ? 'TORQUE' : 'RPM', unit: '%', value: eng(0, t).n1, min: 0, max: 110, major: 20, bands: [{ from: 60, to: 100, color: COLORS.green }, { from: 100, to: 110, color: COLORS.red }] })),
  n1r: gauge((t, m) => ({ label: m.spec.engines.spec.type === 'turboprop' ? 'TORQUE R' : 'RPM R', unit: '%', value: eng(1, t).n1, min: 0, max: 110, major: 20, bands: [{ from: 60, to: 100, color: COLORS.green }, { from: 100, to: 110, color: COLORS.red }] })),
  egt: gauge((t, m) => ({ label: m.spec.engines.spec.type === 'turboprop' ? 'ITT' : 'EGT', unit: '°C x100', value: egt(eng(0, t), m.spec) / 100, min: 0, max: 11, major: 2, bands: [{ from: 3, to: 8.4, color: COLORS.green }, { from: 9.6, to: 11, color: COLORS.red }] })),
  egtr: gauge((t, m) => ({ label: 'EGT R', unit: '°C x100', value: egt(eng(1, t), m.spec) / 100, min: 0, max: 11, major: 2, bands: [{ from: 3, to: 8.4, color: COLORS.green }, { from: 9.6, to: 11, color: COLORS.red }] })),
  fuel: gauge((t) => { const big = t.fuelCapacity > 2000; const k = big ? 1000 : 1; const max = t.fuelCapacity / k; return { label: 'FUEL', unit: big ? 'tonnes' : 'kg', value: t.fuel / k, min: 0, max, major: steps(max, 4), bands: [{ from: 0, to: max * 0.12, color: COLORS.red }], format: (v) => +v.toFixed(1) }; }),
  g: gauge((t) => ({ label: 'G', unit: 'LOAD', value: t.nz, min: -4, max: 10, major: 2, bands: [{ from: 7, to: 10, color: COLORS.red }] })),
  aoa: gauge((t) => ({ label: 'AoA', unit: 'deg', value: t.alpha, min: -5, max: 35, major: 5, bands: [{ from: 18, to: 24, color: COLORS.yellow }, { from: 24, to: 35, color: COLORS.red }] })),
  cg: dial((ctx, x, y, r, t, m) => {
    // Concorde's centre-of-gravity indicator: the needle must stay between the two bugs, which move aft with Mach.
    const sp = m.special; const need = smooth(0.95, 1.3, t.mach); const v = 53 + 6 * (sp.pos.fuelTrim ?? 0);
    const ang = (u) => 40 + ((u - 50) / 12) * 280;
    bezel(ctx, x, y, r); arc(ctx, x, y, r * 0.86, 5, ang(53 + 6 * need - 1.6), ang(53 + 6 * need + 1.6), COLORS.green);
    scale(ctx, x, y, r, { min: 50, max: 62, a0: 40, a1: 320, major: 2, minor: 1, font: `bold ${Math.round(r * 0.15)}px Arial` });
    title(ctx, 'CG', x, y - r * 0.35, r * 0.16); title(ctx, '% C0', x, y + r * 0.42, r * 0.12);
    needle(ctx, x, y, r * 0.78, ang(v), { width: 3 });
  }),
  temp: gauge((t, m) => { const max = Math.ceil((m.spec.limits.tmax ?? 200) * 1.2 / 100); return { label: m.spec.id === 'concorde' ? 'NOSE TEMP' : 'SKIN', unit: '°C x100', value: t.skinC / 100, min: 0, max, major: steps(max, 5), bands: [{ from: (m.spec.limits.tmax ?? 200) / 100, to: max, color: COLORS.red }], format: (v) => +v.toFixed(1) }; }),
  qbar: gauge((t) => ({ label: 'DYN PRESS', unit: 'psf x100', value: t.qbar * 0.0208854 / 100, min: 0, max: 24, major: 4, bands: [{ from: 16, to: 24, color: COLORS.red }] })),
  velocity: gauge((t) => ({ label: 'VELOCITY', unit: 'fps x1000', value: t.tas * 1.68781 / 1000, min: 0, max: 8, major: 1 })),
  altk: gauge((t) => ({ label: 'HEIGHT', unit: 'ft x1000', value: t.altitudeFt / 1000, min: 0, max: 400, major: 50, labelEvery: 2 })),
  chamber: gauge((t) => ({ label: 'CHAMBER', unit: 'psi x100', value: eng(0, t).n1 * 0.06 * (eng(0, t).thrust > 1 ? 1 : 0), min: 0, max: 8, major: 1, bands: [{ from: 4.5, to: 6.4, color: COLORS.green }] })),
  burn: dial((ctx, x, y, r, t, m) => {
    // Rocket stopwatch: seconds of propellant left at the present flow.
    const flow = Math.max(t.fuelFlow, 1e-3); const s = Math.min(120, t.fuel / (t.fuelFlow > 1 ? flow : m.spec.engines.spec.fuelFlowMax));
    simpleGauge(ctx, x, y, r, { label: 'BURN LEFT', unit: 'seconds', value: s, min: 0, max: 120, major: 20, bands: [{ from: 0, to: 15, color: COLORS.red }] });
  }),
  hyd: gauge((t) => ({ label: 'HYD', unit: 'psi x1000', value: t.failures.some((f) => f.id === 'hyd') ? 0.3 : 3, min: 0, max: 4, major: 1, bands: [{ from: 2.6, to: 3.4, color: COLORS.green }] })),
};

// ---- screens ---------------------------------------------------------------------------------------------------------
/** Position against the runway: distance to run, and where the ideal glide path puts the aircraft now. */
function range(m) {
  const list = m.nav?.airports ?? [];
  const a = m.nav?.active ?? list[0];
  if (!a) return null;
  return { code: a.code, d: Math.hypot(a.x - m.pos.x, a.z - m.pos.z), h: m.pos.y - a.elevation };
}

/** Outline seen from above, nose up, in a unit box; `sweep` 0..1 moves the Tomcat's wings. */
function planform(id, sweep = 0) {
  const s = sweep;
  const right = {
    nightfall: [[0, -1], [0.1, -0.35], [0.14, 0], [0.5, 0.62], [0.52, 0.8], [0.13, 0.86], [0.13, 0.95]],
    blackbird: [[0, -1], [0.1, -0.55], [0.1, -0.1], [0.24, 0.05], [0.29, -0.02], [0.34, 0.08], [0.52, 0.45], [0.52, 0.52], [0.34, 0.56], [0.33, 0.7], [0.25, 0.7], [0.2, 0.5], [0.05, 0.72]],
    x15: [[0, -1], [0.09, -0.6], [0.11, 0], [0.42, 0.3], [0.42, 0.42], [0.12, 0.42], [0.12, 0.62], [0.34, 0.82], [0.34, 0.92], [0.1, 0.92]],
    x43: [[0.18, -1], [0.24, -0.5], [0.26, 0.4], [0.42, 0.62], [0.42, 0.85], [0.24, 0.85], [0.22, 1]],
    shuttle: [[0, -1], [0.1, -0.8], [0.15, -0.4], [0.16, -0.1], [0.24, 0.2], [0.63, 0.55], [0.63, 0.78], [0.17, 0.82], [0.15, 0.95]],
    concorde: [[0, -1], [0.05, -0.75], [0.05, -0.35], [0.14, -0.05], [0.24, 0.25], [0.42, 0.62], [0.42, 0.72], [0.06, 0.76], [0.02, 0.95]],
    raptor: [[0, -1], [0.1, -0.55], [0.2, -0.4], [0.24, -0.25], [0.68, 0.35], [0.68, 0.45], [0.27, 0.55], [0.5, 0.75], [0.42, 0.92], [0.18, 0.75], [0.14, 0.85]],
    lightning: [[0, -1], [0.1, -0.6], [0.2, -0.4], [0.24, -0.2], [0.68, 0.22], [0.68, 0.42], [0.26, 0.48], [0.46, 0.72], [0.44, 0.88], [0.16, 0.75], [0.1, 0.9]],
    spirit: [[0, -0.42], [1, 0.35], [0.92, 0.45], [0.55, 0.16], [0.38, 0.4], [0.2, 0.22], [0, 0.45]],
    tomcat: [[0, -1], [0.07, -0.65], [0.1, -0.4], [0.26, 0.05], [0.95 - 0.38 * s, 0.22 + 0.45 * s], [0.96 - 0.42 * s, 0.32 + 0.5 * s], [0.3, 0.42], [0.3, 0.6], [0.48, 0.85], [0.46, 0.93], [0.24, 0.8], [0.12, 0.95]],
  }[id] ?? [[0, -1], [0.1, -0.4], [0.6, 0.4], [0.6, 0.5], [0.1, 0.5], [0.3, 0.9], [0.1, 0.9]];
  return [...right, ...[...right].reverse().map(([x, y]) => [-x, y])];
}
const place = (pts, cx, cy, k) => pts.map(([x, y]) => [cx + x * k, cy + y * k]);

const heatColor = (k) => (k < 0.35 ? '#2a6fb0' : k < 0.6 ? '#3fbf7f' : k < 0.8 ? '#e8c03a' : k < 0.97 ? '#ff8a2e' : '#ff4030');

const screens = {
  pfd: (ctx, w, h, t, m) => pfd(ctx, w, h, t, m.spec),
  nd: (ctx, w, h, t, m) => { if (m.nav) m.nav.range = null; mfdMap(ctx, w, h, t, m); },
  eng: (ctx, w, h, t, m) => engineDisplay(ctx, w, h, t, m.spec),
  fuelpage: (ctx, w, h, t, m) => fuelDisplay(ctx, w, h, t, m.spec),

  /** Head-up symbols over a dim sky and ground. */
  hud: (ctx, w, h, t) => {
    hud(ctx, w, h, t);
    ctx.save(); ctx.globalCompositeOperation = 'destination-over';
    ctx.fillStyle = '#06120c'; ctx.fillRect(0, 0, w, h);
    ctx.restore();
  },

  /** Engines as vertical strips: speed, temperature and fuel flow for up to four engines. */
  strips: (ctx, w, h, t, m) => {
    back(ctx, w, h, '#0a0c0f');
    const n = t.engines.length; const rows = [['N1', (e) => e.n1 / 110, (e) => e.n1.toFixed(0)], ['EGT', (e) => egt(e, m.spec) / 1100, (e) => egt(e, m.spec).toFixed(0)], ['FF', (e) => (e.fuelFlow * 3600) / Math.max(1, (m.spec.engines.spec.fuelFlowAb ?? m.spec.engines.spec.fuelFlowMax) * 3600), (e) => ((e.fuelFlow * 3600) / 1000).toFixed(1)]];
    rows.forEach(([name, f, s], g) => {
      const x0 = w * (0.02 + g / 3); const gw = w * 0.31;
      text(ctx, name, x0 + gw / 2, h * 0.07, h * 0.06, D, 'center');
      t.engines.forEach((e, i) => {
        const bw = (gw / n) * 0.55; const x = x0 + (gw * (i + 0.5)) / n - bw / 2; const y0 = h * 0.14; const bh = h * 0.66;
        ctx.fillStyle = '#161b20'; ctx.fillRect(x, y0, bw, bh);
        const k = clamp(f(e), 0, 1); ctx.fillStyle = k > 0.93 ? A : W; ctx.fillRect(x, y0 + bh * (1 - k), bw, bh * k);
        ctx.fillStyle = COLORS.red; ctx.fillRect(x - 2, y0 + bh * 0.04, bw + 4, 3);
        text(ctx, s(e), x + bw / 2, h * 0.86, Math.min(h * 0.06, (gw / n) * (g === 0 ? 0.6 : 0.5)), W, 'center');
        if (g === 0 && e.afterburner > 0.02) text(ctx, 'A/B', x + bw / 2, h * 0.95, h * 0.045, A, 'center');
      });
    });
  },

  /** Triple display of the Blackbird: equivalent airspeed, altitude and Mach in digits. */
  tdi: (ctx, w, h, t) => {
    back(ctx, w, h, '#0b0d0f', 'TRIPLE DISPLAY');
    const kt = Math.sqrt((2 * t.qbar) / 1.225) / 0.514444;
    [['KEAS', kt.toFixed(0).padStart(4, '0')], ['ALT', fmt(t.altitudeFt).padStart(6, ' ')], ['MACH', t.mach.toFixed(2)]].forEach(([n, v], i) => {
      const y = h * (0.13 + i * 0.285);
      led(ctx, w * 0.3, y, w * 0.65, h * 0.23, v, '#ff6a3a'); text(ctx, n, w * 0.05, y + h * 0.115, h * 0.07, W);
    });
  },

  /** Inlet spike positions against the schedule, with unstart lamps. */
  spikes: (ctx, w, h, t, m) => {
    back(ctx, w, h, '#0b0d0f', 'INLET SPIKES');
    const sp = m.special; const want = clamp((t.mach - 1.6) / 1.6, 0, 1);
    [0, 1].forEach((i) => {
      const x = w * (0.27 + i * 0.46); const y0 = h * 0.15; const bh = h * 0.56;
      ctx.fillStyle = '#171c21'; ctx.fillRect(x - w * 0.06, y0, w * 0.12, bh);
      ctx.fillStyle = 'rgba(70,240,140,0.35)'; ctx.fillRect(x - w * 0.09, y0 + bh * clamp(want - 0.2, 0, 1), w * 0.18, bh * (Math.min(1, want + 0.2) - Math.max(0, want - 0.2)));
      const y = y0 + bh * (sp.pos.spike ?? 0); poly(ctx, [[x, y + h * 0.03], [x - w * 0.055, y - h * 0.03], [x + w * 0.055, y - h * 0.03]], W);
      text(ctx, i ? 'R' : 'L', x, h * 0.77, h * 0.06, D, 'center');
      const bad = sp.unstart[i] > 0; ctx.fillStyle = bad ? R : '#1a1e23'; ctx.fillRect(x - w * 0.17, h * 0.83, w * 0.34, h * 0.12); text(ctx, bad ? 'UNSTART' : 'STARTED', x, h * 0.892, h * 0.052, bad ? '#fff' : t.mach > 1.6 ? G : '#4c555e', 'center');
    });
    text(ctx, 'FWD', w * 0.5, h * 0.17, h * 0.045, D, 'center'); text(ctx, `${((sp.pos.spike ?? 0) * 26).toFixed(0)}"`, w * 0.5, h * 0.43, h * 0.08, W, 'center'); text(ctx, 'AFT', w * 0.5, h * 0.7, h * 0.045, D, 'center');
  },

  /** Mach against altitude with the flyable corridor between too little lift and too much pressure or heat. */
  energy: (ctx, w, h, t, m) => {
    back(ctx, w, h, '#04080b', 'FLIGHT CORRIDOR');
    const spec = m.spec; const mm = Math.min(spec.limits.mmo * 1.05, 11); const am = Math.min(spec.ceiling ?? 60000, 200000);
    const X = (v) => w * 0.12 + (v / mm) * w * 0.84; const Y = (ft) => h * 0.9 - (ft / am) * h * 0.78;
    ctx.save(); ctx.beginPath(); ctx.rect(X(0), h * 0.1, w * 0.84, h * 0.8); ctx.clip();
    const low = []; const high = [];
    for (let i = 1; i <= 24; i++) {
      const M1 = (mm * i) / 24;
      let a = 0; let b = 0;
      for (let ft = 0; ft <= am * 1.1; ft += am / 90) { const s = isa(ft / 3.28084); const q = 0.5 * s.rho * (M1 * M1 * 1.4 * 287 * s.T); if (q > 0.5 * 1.225 * (spec.limits.vne * 0.5144) ** 2) a = ft; if (q > 0.5 * 1.225 * (spec.flaps.stages[0].vs * 0.62 * 0.5144) ** 2) b = ft; }
      low.push([X(M1), Y(a)]); high.push([X(M1), Y(b)]);
    }
    poly(ctx, [...low, ...[...high].reverse()], 'rgba(60,200,130,0.16)'); line(ctx, low, R, 2); line(ctx, high, A, 2);
    const rows = track(m, t); line(ctx, rows.map((r) => [X(r[0]), Y(r[4])]), 'rgba(88,208,255,0.7)', 2);
    ctx.restore();
    line(ctx, [[X(0), h * 0.1], [X(0), h * 0.9], [w * 0.96, h * 0.9]], D, 1.5);
    const ms = mm > 6 ? 2 : mm > 3 ? 1 : 0.5; for (let v = 0; v <= mm; v += ms) text(ctx, v, X(v), h * 0.95, h * 0.045, D, 'center');
    const as = steps(am, 4); for (let v = as; v <= am; v += as) text(ctx, v / 1000, w * 0.105, Y(v), h * 0.045, D, 'right');
    const x = X(Math.min(mm, t.mach)); const y = Y(Math.min(am, t.altitudeFt));
    ctx.strokeStyle = W; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(x, y, h * 0.022, 0, TAU); ctx.stroke();
    text(ctx, `M ${t.mach.toFixed(2)}`, w * 0.95, h * 0.72, h * 0.07, W, 'right'); text(ctx, `${fmt(t.altitudeFt)} ft`, w * 0.95, h * 0.81, h * 0.055, W, 'right');
  },

  /** Skin temperature map. */
  thermal: (ctx, w, h, t, m) => {
    back(ctx, w, h, '#05070a', 'SKIN TEMPERATURE');
    const sp = m.special; const k = clamp(sp.heat, 0, 1.2); const pts = place(planform(m.spec.id, sp.pos.sweep), w * 0.34, h * 0.54, h * 0.4);
    const g = ctx.createLinearGradient(0, h * 0.14, 0, h * 0.95); g.addColorStop(0, heatColor(k * 1.05)); g.addColorStop(0.35, heatColor(k * 0.8)); g.addColorStop(1, heatColor(k * 0.6));
    poly(ctx, pts, g, W, 1.5);
    const x = w * 0.95; const lim = (m.spec.limits.tmax ?? 200) + 180 * (sp.pos.shield ?? 0);
    text(ctx, `${fmt(t.skinC)}°C`, x, h * 0.26, h * 0.1, k > 0.97 ? R : W, 'right'); text(ctx, `LIMIT ${fmt(lim)}°C`, x, h * 0.36, h * 0.05, D, 'right');
    ctx.fillStyle = '#171c21'; ctx.fillRect(w * 0.66, h * 0.44, w * 0.29, h * 0.05); ctx.fillStyle = heatColor(k); ctx.fillRect(w * 0.66, h * 0.44, w * 0.29 * Math.min(1, k), h * 0.05);
    if (sp.has.has('cooling')) text(ctx, sp.on.cooling ? 'COOLING ON' : 'COOLING OFF', x, h * 0.6, h * 0.055, sp.on.cooling ? C : D, 'right');
    if (sp.has.has('shield')) text(ctx, sp.pos.shield > 0.95 ? 'SHIELD SHUT' : sp.pos.shield > 0.05 ? 'SHIELD MOVING' : 'SHIELD OPEN', x, h * 0.69, h * 0.055, sp.pos.shield > 0.95 ? C : D, 'right');
    if (sp.overheat > 0.02) text(ctx, `DAMAGE ${(sp.overheat * 100).toFixed(0)}%`, x, h * 0.82, h * 0.065, R, 'right');
  },

  /** Combined-cycle engine: the flow path and which cycle runs. */
  cycle: (ctx, w, h, t, m) => {
    back(ctx, w, h, '#05070a', 'PROPULSION');
    const sp = m.special; const mode = sp.mode; const cols = { TURB: G, RAM: A, SCRAM: '#c48bff' }; const e = eng(0, t); const live = e.thrust > 1;
    // Mach bar with the three bands.
    const X = (v) => w * 0.06 + (v / 11) * w * 0.88;
    for (const [a, b, id, dy] of [[0, 3.2, 'TURB', 0], [2.1, 6.2, 'RAM', 1], [4.8, 10.6, 'SCRAM', 2]]) { ctx.fillStyle = id === mode ? cols[id] : '#20262c'; ctx.fillRect(X(a), h * (0.13 + dy * 0.075), X(b) - X(a), h * 0.055); text(ctx, id === 'TURB' ? 'TURBINE' : `${id}JET`, (X(a) + X(b)) / 2, h * (0.158 + dy * 0.075), h * 0.042, id === mode ? '#05070a' : D, 'center'); }
    line(ctx, [[X(Math.min(11, t.mach)), h * 0.11], [X(Math.min(11, t.mach)), h * 0.36]], W, 3);
    // Duct.
    const y = h * 0.55; const throat = mode === 'TURB' ? 0.075 : mode === 'RAM' ? 0.045 : 0.03;
    poly(ctx, [[w * 0.06, y - h * 0.12], [w * 0.34, y - h * throat], [w * 0.6, y - h * throat], [w * 0.94, y - h * 0.13], [w * 0.94, y + h * 0.13], [w * 0.6, y + h * throat], [w * 0.34, y + h * throat], [w * 0.06, y + h * 0.12]], '#0f151a', D, 2);
    if (live) { const g = ctx.createLinearGradient(w * 0.42, 0, w * 0.94, 0); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(0.25, cols[mode]); g.addColorStop(1, 'rgba(255,120,40,0.15)'); poly(ctx, [[w * 0.42, y - h * throat], [w * 0.6, y - h * throat], [w * 0.94, y - h * 0.12], [w * 0.94, y + h * 0.12], [w * 0.6, y + h * throat], [w * 0.42, y + h * throat]], g); }
    if (mode === 'TURB') for (let i = 0; i < 4; i++) line(ctx, [[w * (0.36 + i * 0.03), y - h * 0.07], [w * (0.36 + i * 0.03), y + h * 0.07]], W, 3);
    text(ctx, `${mode}${sp.sel.cycle === 0 ? '  AUTO' : sp.has.has('cycle') ? '  MANUAL' : ''}`, w * 0.06, h * 0.78, h * 0.065, cols[mode]);
    text(ctx, `THRUST ${(t.engines.reduce((a, b) => a + b.thrust, 0) / 1000).toFixed(0)} kN`, w * 0.06, h * 0.9, h * 0.055, W); text(ctx, `FUEL ${fmt(t.fuel)} kg`, w * 0.94, h * 0.9, h * 0.055, t.fuel < t.fuelCapacity * 0.12 ? R : W, 'right');
    if (sp.has.has('cowl')) text(ctx, sp.pos.cowl > 0.9 ? 'COWL OPEN' : 'COWL SHUT', w * 0.94, h * 0.78, h * 0.06, sp.pos.cowl > 0.9 ? G : A, 'right');
  },

  /** Strip charts of a ground control room. */
  charts: (ctx, w, h, t, m) => {
    back(ctx, w, h, '#03110a');
    const rows = track(m, t);
    [['MACH', 0, 11, t.mach.toFixed(2)], ['DYN PRESS kPa', 1, 120, (t.qbar / 1000).toFixed(0)], ['ALPHA deg', 2, 20, t.alpha.toFixed(1)], ['SKIN °C', 3, 2000, fmt(t.skinC)]].forEach(([name, k, max, v], i) => {
      const y0 = h * (0.02 + i * 0.245); const hh = h * 0.225;
      ctx.strokeStyle = 'rgba(70,240,140,0.16)'; ctx.lineWidth = 1; for (let j = 0; j <= 12; j++) { ctx.beginPath(); ctx.moveTo(w * j / 12, y0); ctx.lineTo(w * j / 12, y0 + hh); ctx.stroke(); } for (let j = 0; j <= 3; j++) { ctx.beginPath(); ctx.moveTo(0, y0 + hh * j / 3); ctx.lineTo(w, y0 + hh * j / 3); ctx.stroke(); }
      line(ctx, rows.map((r, j) => [(j / 180) * w, y0 + hh * (1 - clamp(r[k] / max, 0, 1))]), G, 2.5);
      text(ctx, name, w * 0.02, y0 + hh * 0.18, h * 0.045, '#9fd8b8'); text(ctx, v, w * 0.98, y0 + hh * 0.22, h * 0.07, W, 'right');
    });
  },

  /** Booster stack and the event sequence of a scramjet flight. */
  sequence: (ctx, w, h, t, m) => {
    back(ctx, w, h, '#0a1016', 'SEQUENCE');
    const sp = m.special; const b = sp.boost; const e = eng(0, t);
    const steps_ = [['IGNITION', b && (b.burning || b.left < 72)], ['BURN-OUT', b && b.left <= 0], ['SEPARATION', b && !b.attached], ['COWL OPEN', sp.pos.cowl > 0.9], ['SCRAMJET', e.thrust > 1 && sp.mode === 'SCRAM' && !(b?.attached)]];
    steps_.forEach(([n, on], i) => { const y = h * (0.17 + i * 0.105); ctx.fillStyle = on ? G : '#202a33'; ctx.fillRect(w * 0.06, y - h * 0.03, h * 0.06, h * 0.06); text(ctx, n, w * 0.2, y, h * 0.06, on ? W : D); });
    if (b?.attached) { text(ctx, `BOOSTER ${b.left.toFixed(0)} s`, w * 0.06, h * 0.75, h * 0.065, b.burning ? A : W); ctx.fillStyle = '#202a33'; ctx.fillRect(w * 0.06, h * 0.8, w * 0.88, h * 0.05); ctx.fillStyle = A; ctx.fillRect(w * 0.06, h * 0.8, w * 0.88 * (b.left / 72), h * 0.05); }
    text(ctx, `HYDROGEN ${t.fuel.toFixed(0)} kg`, w * 0.06, h * 0.92, h * 0.06, W);
  },

  /** Radar signature against rings of detection range. */
  stealth: (ctx, w, h, t, m) => {
    back(ctx, w, h, '#04080b', 'SIGNATURE');
    const s = m.special.signature; const cx = w / 2; const cy = h * 0.52; const db = 10 * Math.log10(Math.max(1e-4, s)); const k = clamp((db + 30) / 30, 0.05, 1);
    for (const f of [0.33, 0.66, 1]) { ctx.strokeStyle = '#17303c'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(cx, cy, h * 0.38 * f, 0, TAU); ctx.stroke(); }
    ctx.fillStyle = s > 0.2 ? 'rgba(255,90,78,0.3)' : s > 0.02 ? 'rgba(255,184,74,0.28)' : 'rgba(70,240,140,0.25)'; ctx.beginPath(); ctx.arc(cx, cy, h * 0.38 * k, 0, TAU); ctx.fill();
    poly(ctx, place(planform(m.spec.id, m.special.pos.sweep), cx, cy, h * 0.17), '#0b1318', W, 2);
    text(ctx, `${db.toFixed(0)} dB`, w * 0.05, h * 0.93, h * 0.07, s > 0.2 ? R : G);
    text(ctx, m.special.on.stealth ? 'EMCON' : m.special.pos.bay > 0.05 ? 'BAY OPEN' : m.controls.lights ? 'LIGHTS ON' : 'CLEAN', w * 0.95, h * 0.93, h * 0.055, m.special.on.stealth ? C : A, 'right');
  },

  /** Wing sweep indicator with the schedule. */
  sweep: (ctx, w, h, t, m) => {
    back(ctx, w, h, '#050a07', 'WING SWEEP');
    const p = m.special.pos.sweep ?? 0;
    poly(ctx, place(planform('tomcat', p), w * 0.5, h * 0.53, h * 0.38), 'rgba(70,240,140,0.12)', G, 2.5);
    text(ctx, `${(20 + 48 * p).toFixed(0)}°`, w * 0.06, h * 0.9, h * 0.1, G); text(ctx, m.special.on.sweepAuto ? 'AUTO' : 'MANUAL', w * 0.95, h * 0.91, h * 0.06, m.special.on.sweepAuto ? C : A, 'right');
  },

  /** Conversion corridor of the tiltrotor: nacelle angle against airspeed. */
  tilt: (ctx, w, h, t, m) => {
    back(ctx, w, h, '#04080b', 'NACELLES');
    const p = m.special.pos.nacelle ?? 0; const X = (kt) => w * 0.12 + (clamp(kt, 0, 260) / 260) * w * 0.82; const Y = (a) => h * 0.86 - (a / 95) * h * 0.6;
    poly(ctx, [[X(0), Y(92)], [X(0), Y(75)], [X(60), Y(45)], [X(110), Y(0)], [X(260), Y(0)], [X(210), Y(30)], [X(140), Y(75)], [X(100), Y(92)]], 'rgba(60,200,130,0.16)', '#2d8f63', 2);
    line(ctx, [[X(0), Y(0)], [X(260), Y(0)]], D, 1.5); for (const k of [0, 100, 200]) text(ctx, k, X(k), h * 0.92, h * 0.045, D, 'center'); for (const a of [0, 45, 90]) text(ctx, `${a}°`, w * 0.1, Y(a), h * 0.045, D, 'right');
    const x = X(t.ias); const y = Y(p * 90); ctx.save(); ctx.translate(x, y); ctx.rotate(-p * Math.PI / 2); ctx.fillStyle = W; ctx.fillRect(-w * 0.035, -h * 0.018, w * 0.07, h * 0.036); ctx.fillRect(w * 0.035, -h * 0.06, w * 0.012, h * 0.12); ctx.restore();
    text(ctx, `${(p * 90).toFixed(0)}°`, w * 0.94, h * 0.2, h * 0.11, W, 'right'); text(ctx, p > 0.85 ? 'HELICOPTER' : p < 0.05 ? 'AEROPLANE' : 'CONVERSION', w * 0.94, h * 0.3, h * 0.05, C, 'right');
    if (m.special.on.hover) text(ctx, 'HOVER HOLD', w * 0.94, h * 0.38, h * 0.055, G, 'right');
  },

  /** Hover page: drift over the ground, height and sink rate. */
  hover: (ctx, w, h, t, m) => {
    back(ctx, w, h, '#04080b', m.special.tilt > 0.5 ? 'HOVER' : 'STOVL');
    const cx = w * 0.42; const cy = h * 0.53; const r = h * 0.34; const f = t.heading * DEG;
    const fwd = m.vel.x * Math.sin(f) - m.vel.z * Math.cos(f); const side = m.vel.x * Math.cos(f) + m.vel.z * Math.sin(f);
    ctx.strokeStyle = '#1c4a5c'; ctx.lineWidth = 2; for (const k of [0.5, 1]) { ctx.beginPath(); ctx.arc(cx, cy, r * k, 0, TAU); ctx.stroke(); }
    line(ctx, [[cx - r, cy], [cx + r, cy]], '#1c4a5c'); line(ctx, [[cx, cy - r], [cx, cy + r]], '#1c4a5c');
    const k = r / 15; const L = Math.min(1, 15 / Math.max(0.01, Math.hypot(fwd, side))); line(ctx, [[cx, cy], [cx + side * k * L, cy - fwd * k * L]], C, 5);
    const T = m.special.pos.stovl ?? m.special.pos.nacelle ?? 0; text(ctx, `NOZZLE ${(T * 90).toFixed(0)}°`, w * 0.04, h * 0.94, h * 0.055, T > 0.95 ? G : T > 0.02 ? A : D);
    text(ctx, `${fmt(Math.max(0, t.aglFt))}`, w * 0.96, h * 0.3, h * 0.1, W, 'right'); text(ctx, 'FT AGL', w * 0.96, h * 0.38, h * 0.045, D, 'right');
    text(ctx, `${t.vsFpm > 0 ? '+' : ''}${fmt(t.vsFpm / 10) * 10}`, w * 0.96, h * 0.52, h * 0.075, t.vsFpm < -900 ? R : W, 'right'); text(ctx, 'FPM', w * 0.96, h * 0.59, h * 0.045, D, 'right');
    text(ctx, `${t.groundSpeed.toFixed(0)} KT`, w * 0.96, h * 0.74, h * 0.075, W, 'right'); if (m.special.on.hover) text(ctx, 'HOLD', w * 0.96, h * 0.94, h * 0.06, G, 'right');
  },

  /** Unpowered return: height against distance, with the ideal line and the band that still reaches the runway. */
  entry: (ctx, w, h, t, m) => {
    back(ctx, w, h, '#03060a', 'ENERGY / RANGE');
    const rg = range(m); if (!rg) return;
    const g = m.spec.glider ?? { angle: 12 }; const X = (d) => w * 0.94 - (clamp(d, 0, D1) / D1) * w * 0.82; const D1 = Math.max(12000, rg.d * 1.25); const H1 = Math.max(4000, D1 * Math.tan((g.angle + 6) * DEG)); const Y = (v) => h * 0.88 - (clamp(v, 0, H1) / H1) * h * 0.74;
    const ray = (a) => [[X(0), Y(0)], [X(D1), Y(D1 * Math.tan(a * DEG))]];
    poly(ctx, [...ray(g.angle * 0.62), ray(g.angle * 1.35)[1]], 'rgba(60,200,130,0.16)'); line(ctx, ray(g.angle), G, 2.5); line(ctx, ray(g.angle * 0.62), R, 2, [8, 6]); line(ctx, ray(g.angle * 1.35), A, 2, [8, 6]);
    line(ctx, [[X(D1), Y(0)], [X(0), Y(0)]], D, 2);
    const x = X(rg.d); const y = Y(rg.h); poly(ctx, [[x + 14, y + 4], [x - 12, y - 8], [x - 12, y + 6]], W);
    const need = rg.d * Math.tan(g.angle * DEG); const k = rg.h / Math.max(1, need);
    text(ctx, k < 0.62 ? 'LOW ENERGY' : k > 1.6 ? 'HIGH: S-TURNS' : 'ON ENERGY', w * 0.05, h * 0.17, h * 0.065, k < 0.62 ? R : k > 1.6 ? A : G);
    text(ctx, `${rg.code} ${(rg.d / 1852).toFixed(1)} NM`, w * 0.94, h * 0.95, h * 0.055, C, 'right'); text(ctx, `${fmt(rg.h * 3.28084)} ft`, w * 0.05, h * 0.95, h * 0.055, W);
  },

  /** Attitude ball with the numbers of an orbiter around it. */
  ball: (ctx, w, h, t, m) => {
    back(ctx, w, h, '#02040a');
    attitudeDial(ctx, w * 0.5, h * 0.44, h * 0.34, t);
    text(ctx, t.mach > 1 ? `M ${t.mach.toFixed(1)}` : `${fmt(t.ias)} KT`, w * 0.03, h * 0.1, h * 0.06, W); text(ctx, `${fmt(t.altitudeFt)}`, w * 0.97, h * 0.1, h * 0.06, W, 'right');
    text(ctx, `α ${t.alpha.toFixed(1)}`, w * 0.03, h * 0.9, h * 0.06, G); text(ctx, `${String(Math.round(t.heading) % 360).padStart(3, '0')}°`, w * 0.5, h * 0.9, h * 0.07, W, 'center'); text(ctx, `β ${t.beta.toFixed(1)}`, w * 0.97, h * 0.9, h * 0.06, G, 'right');
    const k = m.special.rcsK; if (k > 0.05) text(ctx, 'RCS', w * 0.03, h * 0.78, h * 0.055, C);
  },

  /** Systems of the orbiter and the rocket types: propellant, jets, doors. */
  rocketpage: (ctx, w, h, t, m) => {
    back(ctx, w, h, '#02040a', 'PROPULSION / RCS');
    const sp = m.special; const bar = (y, name, k, color, val) => { text(ctx, name, w * 0.05, y, h * 0.055, D); ctx.fillStyle = '#161c24'; ctx.fillRect(w * 0.34, y - h * 0.03, w * 0.42, h * 0.06); ctx.fillStyle = color; ctx.fillRect(w * 0.34, y - h * 0.03, w * 0.42 * clamp(k, 0, 1), h * 0.06); text(ctx, val, w * 0.96, y, h * 0.055, W, 'right'); };
    bar(h * 0.19, 'PROP', t.fuel / t.fuelCapacity, t.fuel < t.fuelCapacity * 0.12 ? R : C, `${(t.fuel / 1000).toFixed(1)} t`);
    t.engines.forEach((e, i) => bar(h * (0.31 + i * 0.1), t.engines.length > 1 ? `ENG ${i + 1}` : 'ENGINE', e.thrust > 1 ? e.n1 / 100 : 0, A, e.thrust > 1 ? `${e.n1.toFixed(0)}%` : 'OFF'));
    const y = h * (0.36 + t.engines.length * 0.1);
    bar(y, 'JETS', sp.rcsK, C, sp.on.rcs ? (sp.rcsK > 0.5 ? 'ACTIVE' : 'READY') : 'OFF');
    [['ARMED', sp.on.rocket], ['OMS', sp.on.oms], ['DOORS', sp.pos.payload > 0.05], ['FIN', sp.finOn]].filter((q) => q[1] !== undefined && (q[0] !== 'FIN' || sp.has.has('ventral'))).forEach(([n, on], i) => { const x = w * (0.05 + i * 0.235); ctx.fillStyle = on ? '#1d6b46' : '#161c24'; ctx.fillRect(x, h * 0.84, w * 0.21, h * 0.11); text(ctx, n, x + w * 0.105, h * 0.898, h * 0.05, on ? '#fff' : D, 'center'); });
  },

  /** Wide single-glass panel: portals side by side. */
  pano: (ctx, w, h, t, m) => {
    back(ctx, w, h, '#02060a');
    const main = m.special.tilt > 0.02 && m.special.has.has('stovl') ? 'hover' : 'pfd';
    [[main, 0, 0.27], ['nd', 0.275, 0.62], ['stealth', 0.625, 0.8], ['strips', 0.805, 1]].forEach(([id, a, b]) => sub(ctx, id, w * a, h * 0.09, w * (b - a), h * 0.91, t, m));
    ctx.fillStyle = '#0b151c'; ctx.fillRect(0, 0, w, h * 0.08);
    [`${fmt(t.ias)} KT`, `M ${t.mach.toFixed(2)}`, `${fmt(t.altitudeFt)} FT`, `HDG ${String(Math.round(t.heading) % 360).padStart(3, '0')}`, `G ${t.nz.toFixed(1)}`, `FUEL ${(t.fuel / 1000).toFixed(1)} t`].forEach((s, i) => text(ctx, s, w * (0.03 + i * 0.165), h * 0.042, h * 0.055, i % 2 ? W : C));
  },
};

export const DISPLAYS = { ...dials, ...screens };
export const isDial = (id) => !!dials[id];

/** Draw one display into a rectangle of a larger canvas. */
export function sub(ctx, id, x, y, w, h, t, m) {
  ctx.save();
  ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip(); ctx.translate(x, y);
  DISPLAYS[id](ctx, w, h, t, m);
  ctx.restore();
}

/** Turn a finished picture into a single-colour tube, like the monochrome displays of the 1970s and 80s. */
export function monochrome(ctx, w, h, color) {
  ctx.save(); ctx.globalCompositeOperation = 'color'; ctx.fillStyle = color; ctx.fillRect(0, 0, w, h); ctx.restore();
}
void M;
