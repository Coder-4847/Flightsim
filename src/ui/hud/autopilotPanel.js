import { h } from '../dom.js';
import { button } from './panels.js';
import { TIME_SCALES } from '../../game/timeScale.js';

// Autopilot and time compression. Everything here drives the same objects the keys do
// (FlightControls.autopilot and FlightControls.time), so keys and clicks stay in step.

const pad3 = (n) => String(((Math.round(n) % 360) + 360) % 360 || 360).padStart(3, '0');

export function createAutopilotPanel(hud) {
  const panel = hud.panels.create({ id: 'autopilot', title: 'Autopilot and time', x: 352, y: 120, width: 400, hint: 'F6' });
  const status = h('div.ap-status', 'AP OFF');
  const master = button('AP', { onClick: () => hud.controls.perform('autopilot_toggle'), tooltip: 'Autopilot on / off (\\)', className: 'ap-master' });
  const thrBtn = button('A/T', { onClick: () => hud.controls.perform('autothrottle_toggle'), tooltip: 'Autothrottle holds the speed below (/)' });
  const apprBtn = button('APPR', { onClick: () => { const ap = hud.controls.autopilot; if (ap.on) ap.toggleApproach(); else hud.toast('Engage the autopilot first'); }, tooltip: 'Arm the approach: captures the localiser and glide slope of the runway ahead' });
  const hdgBtn = button('HDG', { onClick: () => mode('lat', 'HDG'), tooltip: 'Fly the heading bug' });
  const navBtn = button('NAV', { onClick: () => mode('lat', 'NAV'), tooltip: 'Track to the selected airport' });
  const altBtn = button('ALT', { onClick: () => mode('vert', 'ALT'), tooltip: 'Hold or capture the selected altitude' });
  const vnavBtn = button('VNAV', { onClick: () => mode('vert', 'VNAV'), tooltip: 'Follow the altitudes of the route: climbs now, descends in time' });
  const vsBtn = button('V/S', { onClick: () => mode('vert', 'VS'), tooltip: 'Climb or descend at the selected rate to the altitude' });
  const flcBtn = button('FLC', { onClick: () => mode('vert', 'FLC'), tooltip: 'Climb or descend to the altitude at the selected speed' });
  const machBtn = button('MACH', { onClick: () => { const a = ap(); a.mach = a.mach ? null : Math.round(hud.model.telemetry.mach * 20) / 20; if (a.mach) a.at = true; refresh(); }, tooltip: 'Hold a Mach number instead of a speed in knots' });
  const autolandBtn = button('AUTOLAND', { onClick: () => { ap().autoland = !ap().autoland; refresh(); }, tooltip: 'On: approaches continue to touchdown and a full stop. Off: you land from 200 ft' });
  const toBtn = button('AUTO TAKE\u2011OFF', { onClick: () => hud.controls.autoTakeoff(), tooltip: 'Take off by itself from the runway you stand on' });
  const landBtn = button('AUTO LAND', { onClick: () => hud.controls.autoLand(), tooltip: 'Fly to the airport chosen here (or the nearest) and land' });
  const gaBtn = button('GO AROUND', { onClick: () => hud.controls.goAround(), tooltip: 'Break off the landing and climb away (Backspace)' });
  const levelBtn = button('LEVEL', { onClick: () => hud.controls.levelOff(), tooltip: 'Wings level, hold this height (End)' });
  const row = (label, ...kids) => h('div.ap-row', h('span.ap-label', label), ...kids);

  const vals = { hdg: h('span.ap-val'), alt: h('span.ap-val'), vs: h('span.ap-val'), ias: h('span.ap-val') };
  const step = (key, d) => button(d > 0 ? `+${Math.abs(d)}` : `−${Math.abs(d)}`, { onClick: () => adjust(key, d), className: 'ap-step', tooltip: 'Click, or scroll over the value' });
  const adjusters = (key, big, small) => [step(key, -big), step(key, -small), vals[key], step(key, small), step(key, big)];

  const airportSel = h('select.ap-select', { onchange: () => pickAirport() });
  const timeBtns = TIME_SCALES.map((s) => button(`${s}×`, { onClick: () => hud.controls.time.set(s, hud.model, hud.controls.autopilot), tooltip: s === 1 ? 'Real time (* or `)' : `Time compression ×${s} (+ / −, or ' and ;)`, className: 'ap-time' }));
  const timeNote = h('div.ap-note');

  panel.body.append(
    h('div.ap-top', master, thrBtn, apprBtn, status),
    h('div.ap-row', toBtn, landBtn, gaBtn, levelBtn),
    row('Heading', ...adjusters('hdg', 10, 1)),
    row('Altitude', ...adjusters('alt', 1000, 100)),
    row('V/S', ...adjusters('vs', 500, 100)),
    row('Speed', ...adjusters('ias', 10, 5)),
    row('Lateral', hdgBtn, navBtn, airportSel),
    row('Vertical', altBtn, vnavBtn, vsBtn, flcBtn, machBtn, autolandBtn),
    h('div.ap-sep'),
    row('Time', h('div.ap-times', ...timeBtns)),
    timeNote,
  );

  const ap = () => hud.controls.autopilot;
  const range = (key) => ({ hdg: [0, 360], alt: [0, hud.model?.spec.ceiling ?? 45000], vs: [-6000, 6000], ias: [40, hud.model?.spec.limits.vne ?? 700] }[key]);
  function adjust(key, d) {
    const a = ap();
    if (key === 'hdg') a.hdg = ((a.hdg + d) % 360 + 360) % 360;
    else if (key === 'ias' && a.mach) a.mach = Math.min(12, Math.max(0.3, Math.round((a.mach + (Math.abs(d) >= 10 ? 0.1 : 0.05) * Math.sign(d)) * 100) / 100));
    else { const [lo, hi] = range(key); a[key] = Math.min(hi, Math.max(lo, a[key] + d)); }
    if (key === 'hdg' && (a.lat === 'NAV' || a.lat === 'HOLD')) a.lat = 'HDG';
    if (key === 'alt' && a.vert === 'VNAV') a.vert = 'ALT';
    if (key === 'vs' && a.on && a.vert !== 'GS') a.vert = 'VS';
    refresh();
  }
  function mode(axis, value) {
    const a = ap();
    if (!a.on) return hud.toast('Engage the autopilot first');
    const tel = hud.model.telemetry;
    if (axis === 'lat') {
      if (value === 'NAV') { if (!a.nav) return hud.toast('Set a route on the chart (M) or choose an airport'); hud.controls.followRoute(); return refresh(); }
      a.lat = value;
      if (value === 'HDG') a.hdg = Math.round(tel.heading) % 360;
      a.appr = false;
    } else if (value === 'VNAV') {
      if (!hud.controls.waypoints.hasAltitudes) return hud.toast('Give a waypoint an altitude on the chart (M) first');
      a.vert = 'VNAV'; a.at = true;
    } else if (value === 'VS') {
      a.vert = 'VS';
      if (Math.abs(a.vs) < 100) a.vs = a.alt > tel.altitudeFt ? 1000 : -1000;
    } else if (value === 'FLC') {
      a.vert = 'FLC'; a.at = true;
    } else {
      a.vert = 'ALT';
    }
    refresh();
  }
  function pickAirport() {
    const ap_ = hud.model?.nav.airports.find((x) => x.code === airportSel.value);
    const a = ap();
    hud.controls.landAt = ap_ ?? null; // AUTO LAND goes there too
    hud.controls.waypoints.clear(); // direct to the airport replaces the route
    if (!ap_) { a.nav = null; if (a.lat === 'NAV') a.lat = 'HDG'; return; }
    a.nav = hud.controls.waypoints.add(ap_.x, ap_.z, ap_.code, { kind: 'airport' });
    if (a.on) { a.lat = 'NAV'; hud.toast(`Direct to ${ap_.code}`); } else hud.toast(`${ap_.code} selected: engage the autopilot (\\)`);
    refresh();
  }
  function fillAirports() {
    const m = hud.model;
    if (!m) return;
    const list = [...m.nav.airports].map((x) => ({ x, d: Math.hypot(x.x - m.pos.x, x.z - m.pos.z) })).sort((a, b) => a.d - b.d);
    const sig = list.map((e) => e.x.code).join();
    if (airportSel.dataset.sig === sig) return;
    airportSel.dataset.sig = sig;
    const keep = airportSel.value;
    airportSel.replaceChildren(h('option', { value: '' }, 'Direct to…'), ...list.map((e) => h('option', { value: e.x.code }, `${e.x.code} · ${(e.d / 1852).toFixed(0)} NM`)));
    airportSel.value = keep;
  }

  // Scroll over a value to change it.
  for (const [key, el] of Object.entries(vals)) {
    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      const unit = { hdg: 1, alt: 100, vs: 100, ias: 5 }[key];
      adjust(key, (e.deltaY < 0 ? 1 : -1) * unit);
    }, { passive: false });
  }

  function refresh() {
    const a = ap();
    vals.hdg.textContent = a.on ? `${pad3(a.hdg)}°` : '---';
    vals.alt.textContent = a.on ? `${Math.round(a.alt)} ft` : '---';
    vals.vs.textContent = `${a.vs > 0 ? '+' : ''}${Math.round(a.vs)}`;
    vals.ias.textContent = a.mach ? `M ${a.mach.toFixed(2)}` : a.on || a.at ? `${Math.round(a.ias)} kt` : '---';
    master.classList.toggle('on', a.on);
    thrBtn.classList.toggle('on', a.at);
    apprBtn.classList.toggle('on', a.on && (a.appr || a.lat === 'LOC'));
    hdgBtn.classList.toggle('on', a.on && a.lat === 'HDG');
    navBtn.classList.toggle('on', a.on && a.lat === 'NAV');
    vnavBtn.classList.toggle('on', a.on && a.vert === 'VNAV');
    altBtn.classList.toggle('on', a.on && a.vert === 'ALT');
    vsBtn.classList.toggle('on', a.on && a.vert === 'VS');
    flcBtn.classList.toggle('on', a.on && a.vert === 'FLC');
    machBtn.classList.toggle('on', !!a.mach);
    autolandBtn.classList.toggle('on', a.autoland);
    toBtn.classList.toggle('on', a.on && a.auto === 'TAKEOFF');
    landBtn.classList.toggle('on', a.on && a.auto === 'LAND');
    status.textContent = a.on ? `AP ${a.status}` : 'AP OFF';
    status.classList.toggle('live', a.on);
    const t = hud.controls.time;
    TIME_SCALES.forEach((s, i) => timeBtns[i].classList.toggle('on', t.scale === s));
    const lim = hud.model ? t.limit(hud.model, a) : { max: 1 };
    TIME_SCALES.forEach((s, i) => { timeBtns[i].classList.toggle('blocked', s > lim.max); });
    timeNote.textContent = lim.reason ?? 'Time compression is available';
  }

  let lastRefresh = 0;
  return {
    panel,
    update() {
      if (!panel.isOpen) return;
      const now = performance.now();
      if (now - lastRefresh < 150) return;
      lastRefresh = now;
      fillAirports();
      refresh();
    },
  };
}
