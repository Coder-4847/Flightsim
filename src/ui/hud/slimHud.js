import { h } from '../dom.js';
import { FEATURES } from '../../flight/special.js';
import { nextStep } from '../../flight/procedures.js';

// The slim HUD, drawn straight over the picture: a heading tape at the top, speed on the left, height on the right and a
// small cluster at the bottom for power, flaps, gear and the switches of the aircraft's own systems. The full instrument
// panel is one key away (F10).

const DEG = 180 / Math.PI;
const INK = '#eef6ff'; const DIM = 'rgba(214,230,250,0.72)'; const ACC = '#62d6ff'; const WARN = '#ffb52e'; const BAD = '#ff5a5a'; const GOOD = '#5eeaa8';
const FONT = "Inter, 'SF Pro Text', 'Segoe UI', system-ui, sans-serif";
const NAMES = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };
const wrap = (d) => ((d % 360) + 540) % 360 - 180;

export function createSlimHud(hud) {
  const canvas = h('canvas.slim-canvas', { 'aria-hidden': 'true' }); const ctx = canvas.getContext('2d');
  const thr = h('b'); const thrFill = h('i.sl-fill'); const thrAb = h('i.sl-ab'); const thrBar = h('div.sl-bar', thrFill, thrAb);
  const flap = h('b'); const gear = h('b'); const gearDots = h('span.sl-dots', h('i'), h('i'), h('i')); const fuel = h('b'); const chips = h('div.sl-chips'); const feats = h('div.sl-feats');
  const cell = (label, value, extra) => h('div.sl-cell', h('span', label), h('div.sl-val', value, extra));
  const thrCell = h('div.sl-cell.wide', h('span', 'Power'), h('div.sl-val', thr), thrBar); const flapCell = cell('Flaps', flap); const gearCell = cell('Gear', gear, gearDots); const fuelCell = cell('Fuel', fuel);
  const cluster = h('div.sl-cluster', h('div.sl-cells', thrCell, flapCell, gearCell, fuelCell));
  const guide = h('div.sl-guide'); const bottom = h('div.sl-bottom', guide, chips, feats, cluster); const el = h('div.slim-hud', { hidden: true }, canvas, bottom);
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => hud.root?.style.setProperty('--slim-h', `${bottom.offsetHeight}px`)).observe(bottom);
  let size = { w: 0, h: 0, s: 1, r: 1 }; let built = null; let list = []; let blink = 0; let want = null;

  function resize() {
    const s = Number(hud.root.style.getPropertyValue('--hud-scale')) || 1; const r = Math.min(window.devicePixelRatio || 1, 2); const w = window.innerWidth; const ht = window.innerHeight;
    if (size.w === w && size.h === ht && size.s === s && size.r === r) return;
    size = { w, h: ht, s, r }; canvas.width = Math.round(w * r); canvas.height = Math.round(Math.min(ht, 760) * r); canvas.style.width = `${w}px`; canvas.style.height = `${Math.min(ht, 760)}px`;
  }
  const text = (s, x, y, px, { a = 'center', c = INK, w = 600 } = {}) => { ctx.font = `${w} ${px}px ${FONT}`; ctx.textAlign = a; ctx.fillStyle = c; ctx.fillText(s, x, y); };
  const line = (x1, y1, x2, y2, c = DIM, w = 1.5) => { ctx.strokeStyle = c; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); };

  /** The heading tape: 110 degrees wide, with the waypoint and the objective on it. */
  function compass(cx, y, half, hdg, marks) {
    const per = half / 55; const fade = (d) => Math.max(0, 1 - (Math.abs(d) / 55) ** 3);
    for (let d = Math.ceil((hdg - 55) / 5) * 5; d <= hdg + 55; d += 5) {
      const o = d - hdg; const k = ((d % 360) + 360) % 360; const x = cx + o * per; const big = k % 15 === 0; ctx.globalAlpha = fade(o);
      line(x, y, x, y + (big ? 9 : 5), big ? INK : DIM, big ? 1.6 : 1.2);
      if (NAMES[k]) text(NAMES[k], x, y + 25, 14, { w: 800, c: k % 90 ? INK : ACC }); else if (k % 15 === 0) text(String(k / 10 | 0).padStart(2, '0') + (k % 10 ? '5' : '0'), x, y + 24, 11, { c: DIM });
    }
    ctx.globalAlpha = 1;
    for (const m of marks) { const o = Math.max(-54, Math.min(54, wrap(m.brg - hdg))); const x = cx + o * per; ctx.fillStyle = m.c; ctx.beginPath(); ctx.moveTo(x, y - 2); ctx.lineTo(x - 6, y - 11); ctx.lineTo(x + 6, y - 11); ctx.fill(); }
    ctx.fillStyle = 'rgba(6,14,28,0.72)'; ctx.beginPath(); ctx.roundRect(cx - 25, y + 31, 50, 22, 6); ctx.fill(); text(String(Math.round(hdg) % 360 || 360).padStart(3, '0'), cx, y + 47, 15, { w: 750 });
    line(cx, y - 4, cx, y + 13, ACC, 2.4);
  }

  /** A vertical tape. `side` -1: scale to the left of the line (speed), 1: to the right (height). */
  function tape(x, cy, half, value, { step, major, per, side, low, bands = [], unit, format = (v) => v }) {
    ctx.save(); ctx.beginPath(); ctx.rect(x - 90, cy - half, 180, half * 2); ctx.clip();
    line(x, cy - half, x, cy + half, 'rgba(214,230,250,0.35)', 1.2);
    for (const [from, to, c] of bands) { const y1 = Math.min(cy + half, cy - (from - value) * per); const y2 = Math.max(cy - half, cy - (Math.min(to, 1e6) - value) * per); if (y1 > y2) { ctx.fillStyle = c; ctx.fillRect(x - (side < 0 ? 0 : 3), y2, 3, y1 - y2); } }
    const first = Math.ceil((value - half / per) / step) * step;
    for (let v = first; v <= value + half / per; v += step) {
      if (low != null && v < low) continue; const y = cy - (v - value) * per; const big = Math.round(v / step) % (major / step) === 0; ctx.globalAlpha = Math.max(0, 1 - (Math.abs(y - cy) / half) ** 2.4) * (Math.abs(y - cy) < 17 && big ? 0 : 1);
      line(x, y, x + side * (big ? 9 : 5), y, big ? INK : DIM, big ? 1.6 : 1.1); if (big) text(format(v), x + side * 14, y + 4, 11.5, { a: side < 0 ? 'right' : 'left', c: DIM });
    }
    ctx.restore(); ctx.globalAlpha = 1;
    const bx = side < 0 ? x - 78 : x; ctx.fillStyle = 'rgba(6,14,28,0.74)'; ctx.beginPath(); ctx.roundRect(bx, cy - 17, 78, 34, 7); ctx.fill(); ctx.fillStyle = ACC; ctx.fillRect(x - 1.2, cy - 17, 2.4, 34);
    return { x: bx + 39, unit };
  }

  function draw(t, m) {
    resize(); const { w, s, r } = size; const ht = Math.min(size.h, 760); ctx.setTransform(r, 0, 0, r, 0, 0); ctx.clearRect(0, 0, w, ht);
    ctx.setTransform(r * s, 0, 0, r * s, 0, 0); const W = w / s; const H = size.h / s; ctx.shadowColor = 'rgba(0,8,20,0.85)'; ctx.shadowBlur = 5 * r; ctx.textBaseline = 'alphabetic';
    const cx = W / 2; const off = Math.min(390, Math.max(190, W * 0.27)); const cy = Math.min(H * 0.44, 400); const half = Math.min(120, H * 0.2);
    const marks = []; const obj = hud.objective?.(); if (t.wpt) marks.push({ brg: t.wpt.brg, c: '#d58bff' }); if (obj) marks.push({ brg: (Math.atan2(obj.x - m.pos.x, -(obj.z - m.pos.z)) * DEG + 360) % 360, c: '#ff9d3c' });
    compass(cx, 24, Math.min(230, W * 0.2), t.heading, marks);
    const sp = m.spec; const stage = sp.flaps.stages[Math.min(m.controls.flapsStage, sp.flaps.stages.length - 1)]; const vs = stage?.vs ?? 0; const vne = sp.limits.vne; const ias = Math.max(0, t.ias); const air = !t.onGround;
    const fast = vne > 420; const box = tape(cx - off, cy, half, ias, { step: fast ? 10 : 5, major: fast ? 50 : 20, per: fast ? 0.95 : 1.9, side: -1, low: 0, bands: [...(vs ? [[0, vs, BAD], [vs, vs * 1.15, WARN]] : []), [vne, 1e6, BAD]] });
    const stall = t.stallWarning && air; text(String(Math.round(ias)), box.x, cy + 8, 23, { w: 750, c: stall || ias > vne ? BAD : vs && air && ias < vs * 1.15 ? WARN : INK });
    text('KT', cx - off - 39, cy - half - 10, 10.5, { c: DIM, w: 700 }); const yb = cy + half + 18; const mach = m.air.mach;
    if (mach > 0.4) text(`M ${mach.toFixed(2)}`, cx - off - 39, yb, 14, { w: 700 }); else text(`GS ${Math.round(t.groundSpeed)}`, cx - off - 39, yb, 12.5, { c: DIM });
    const nz = t.nz; const top = sp.limits.nzPos ?? 4; text(`${nz.toFixed(1)} G`, cx - off - 39, yb + 19, 14, { w: 700, c: nz > top * 0.95 || nz < (sp.limits.nzNeg ?? -2) * 0.95 ? BAD : nz > top * 0.8 ? WARN : DIM });
    const alt = t.altitudeFt; const big = alt > 60000; const box2 = tape(cx + off, cy, half, alt, { step: big ? 1000 : 100, major: big ? 5000 : 500, per: big ? 0.012 : 0.12, side: 1, bands: [[-1e5, alt - t.aglFt, 'rgba(190,130,70,0.95)']], format: (v) => v.toLocaleString('en-US') });
    text(Math.round(alt).toLocaleString('en-US'), box2.x, cy + 8, alt > 99999 ? 17 : 21, { w: 750 }); text('FT', cx + off + 39, cy - half - 10, 10.5, { c: DIM, w: 700 });
    const fpm = Math.round(t.vsFpm / 50) * 50; const vx = cx + off + 88; const vy = Math.max(-1, Math.min(1, t.vsFpm / (fast ? 12000 : 2500))) ; if (Math.abs(vy) > 0.01) { ctx.fillStyle = vy > 0 ? GOOD : ACC; ctx.fillRect(vx, vy > 0 ? cy - vy * half : cy, 3.5, Math.abs(vy) * half); } line(vx - 3, cy, vx + 7, cy, INK, 1.6);
    text(`${fpm > 0 ? '+' : fpm < 0 ? '−' : ''}${Math.abs(fpm).toLocaleString('en-US')} fpm`, cx + off + 39, yb, 12.5, { c: t.vsFpm < -2500 && t.aglFt < 1500 ? BAD : DIM });
    if (air && t.aglFt < 2500) text(`${Math.round(t.aglFt < 100 ? t.aglFt : t.aglFt / 10) * (t.aglFt < 100 ? 1 : 10)} AGL`, cx + off + 39, yb + 19, 14, { w: 700, c: t.aglFt < 300 && t.vsFpm < -900 ? WARN : INK });
  }

  function buildFeatures(m) {
    const c = hud.controls; const sp = m.special; const keys = c.featureKeys(m); list = [];
    feats.replaceChildren(...sp.ids.map((id) => {
      const f = FEATURES[id]; const n = keys.indexOf(id); const val = h('em'); const b = h('button.sl-feat', { type: 'button', title: f.tip }, n >= 0 ? h('kbd', String(n + 2)) : null, h('span', f.label), val); b.addEventListener('pointerdown', (e) => e.preventDefault());
      b.addEventListener('click', () => c.feature(id, f.kind === 'lever' ? (sp.val[id] >= 0.95 ? 0 : Math.min(1, sp.val[id] + 0.25)) : f.kind === 'select' ? (sp.sel[id] + 1) % f.options.length : undefined));
      list.push(() => {
        const on = f.kind === 'lever' ? sp.pos[id] > 0.02 : f.kind === 'select' ? sp.sel[id] > 0 : id === 'ventral' ? !sp.finOn : f.kind === 'push' ? false : sp.on[id];
        const s = f.kind === 'lever' ? f.show(sp.pos[id]) : f.kind === 'select' ? f.options[sp.sel[id]]?.[0] ?? '' : ''; if (val.textContent !== s) val.textContent = s; b.classList.toggle('on', !!on);
        b.classList.toggle('call', want === id || (id === 'restart' && sp.unstart.some(Boolean)));
      });
      return b;
    })); feats.hidden = !sp.ids.length;
  }

  /** Slower parts, 20 times a second. */
  function update(t, show) {
    const m = hud.model; const on = show && !!m; if (el.hidden === on) el.hidden = !on; if (!on) return; blink = (blink + 1) % 20;
    if (built !== m) { built = m; buildFeatures(m); fuelCell.hidden = !!m.spec.glider || !(m.spec.mass.fuelCapacity > 0); gearCell.hidden = !m.spec.gear.retractable; flapCell.hidden = m.spec.flaps.stages.length < 2; thrCell.hidden = !!m.spec.glider; }
    const th = Math.max(...t.throttle); const ab = m.spec.engines.spec.abThreshold; const lit = Math.max(...m.engines.map((e) => e.afterburner ?? 0)); thr.textContent = `${Math.round(th * 100)}%`; thrFill.style.width = `${Math.min(1, th) * 100}%`; thrFill.classList.toggle('ab', lit > 0.05); thrAb.hidden = !m.spec.engines.spec.afterburner; if (ab) thrAb.style.left = `${ab * 100}%`;
    flap.textContent = m.spec.flaps.stages.length > 1 ? (t.flaps < 0.5 ? 'Up' : `${Math.round(t.flaps)}°`) : ''; const g = t.gear > 0.98 ? 'Down' : t.gear < 0.02 ? 'Up' : '···'; gear.textContent = g; gearDots.dataset.state = t.gear > 0.98 ? 'down' : t.gear < 0.02 ? 'up' : 'moving';
    const left = t.fuelFlow > 1e-4 ? t.fuel / t.fuelFlow / 60 : null; fuel.textContent = t.fuel >= 10000 ? `${(t.fuel / 1000).toFixed(1)} t` : `${Math.round(t.fuel)} kg`; fuelCell.classList.toggle('warn', t.fuel < m.spec.mass.fuelCapacity * 0.08 || (left != null && left < 8)); fuelCell.title = left ? `${Math.round(left)} minutes left at this rate` : '';
    const c = m.controls; const ap = hud.controls?.autopilot; const ts = hud.controls?.time.scale ?? 1; const out = [];
    if (ap?.on) out.push([`AP ${ap.status}`, 'good']); else if (ap?.at) out.push(['Autothrottle', 'good']); if (c.speedbrake) out.push([m.spec.speedbrakeName ?? 'Speedbrake', 'warn']); if (c.parkingBrake) out.push(['Parking brake', 'warn']); else if (t.onGround && (c.brakeLeft > 0.05 || c.brakeRight > 0.05)) out.push(['Brakes', 'info']);
    if (Math.abs(c.trim) > 0.04) out.push([`Trim ${c.trim > 0 ? 'up' : 'down'} ${Math.abs(c.trim * 100).toFixed(0)}`, 'dim']); if (ts > 1) out.push([`Time ×${ts}`, 'info']); if (hud.controls?.selected != null) out.push([`Engine ${hud.controls.selected + 1} selected`, 'info']); if (hud.settings.get('flightAssist') === 'off') out.push(['Assist off', 'dim']);
    const sig = JSON.stringify(out); if (chips.dataset.sig !== sig) { chips.dataset.sig = sig; chips.replaceChildren(...out.map(([s, tone]) => h('span.sl-chip', { dataset: { tone } }, s))); }
    if (blink % 4 === 0) { const next = m.special.ids.length ? nextStep(m) : null; want = next?.id ?? null; const s = next?.text ?? ''; if (guide.textContent !== s) guide.textContent = s; guide.hidden = !s; for (const f of list) f(); }
  }

  return { el, update, frame: () => { const m = hud.model; if (el.hidden || !m) return; const t = m.telemetry; t.wpt = hud.waypoint; draw(t, m); }, rebuild: () => { built = null; } };
}
