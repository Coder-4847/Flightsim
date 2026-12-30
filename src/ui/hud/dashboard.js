import { COLORS } from '../../aircraft/panels/instruments.js';
import { deckOf, paintDisplay } from '../../aircraft/panels/decks.js';
import { FEATURES } from '../../flight/special.js';
import { h } from '../dom.js';
import { tip } from './panels.js';

// The dashboard: a realistic instrument panel along the bottom of the screen in every camera view. Every aircraft
// has its own deck of instruments and colours (aircraft/panels/decks.js). The strip above it holds the
// autopilot and the aircraft's own systems (flight/special.js). On the right is the control quadrant: throttle levers (one per engine in per-engine mode), mixture and
// propeller, flap lever, gear lever and trim wheel; on the left the switches. Everything is
// operable with the mouse and mirrors the real controls, so keys, controller and mouse all
// move the same levers.

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

/** A vertical lever in a slot: drag the knob, scroll over it, or use the arrow keys when focused. */
function lever({ label, tone = 'throttle', height = 100, ticks = [], caps = null, scaleLabels = false, zone = null, onInput, tooltip: text, detents = null }) {
  const knob = h('div.d-knob', h('i'), h('i'), h('i'));
  const fill = h('div.d-slot-fill');
  const zoneEl = zone ? h('div.d-slot-zone', { style: `bottom:${zone.from * 100}%;height:${(zone.to - zone.from) * 100}%` }) : null;
  const track = h('div.d-track', { style: `height:${height}px` }, h('div.d-slot'), fill, zoneEl,
    ...ticks.map((tk) => h('span.d-tick', { style: `bottom:calc(13px + (100% - 26px) * ${tk.v})` }, scaleLabels ? (tk.label ?? '') : '')), knob);
  const readout = h('div.d-read', '0');
  const nameEl = h('div.d-name', label);
  const el = h(`div.d-lever.${tone}${scaleLabels ? '.wide' : ''}`, { role: 'slider', tabIndex: -1, 'aria-label': label, 'aria-valuemin': 0, 'aria-valuemax': 100 }, caps && h('div.d-cap', caps[0]), track, caps && h('div.d-cap', caps[1]), readout, nameEl);
  tip(el, text);
  let value = 0;
  let dragging = false;
  const paint = () => {
    const pct = value * 100;
    knob.style.bottom = `calc(${pct}% - ${value * 26}px)`;
    fill.style.height = `${pct}%`;
    el.setAttribute('aria-valuenow', String(Math.round(pct)));
  };
  const snap = (v) => (detents ? detents.reduce((b, d) => (Math.abs(d - v) < Math.abs(b - v) ? d : b), detents[0]) : v);
  const fromEvent = (e) => {
    const r = track.getBoundingClientRect();
    const yCss = (e.clientY - r.top) / (r.height / track.offsetHeight); // the HUD can be zoomed
    return clamp(1 - (yCss - 13) / (track.offsetHeight - 26), 0, 1);
  };
  const apply = (v) => { value = snap(v); paint(); onInput?.(value); };
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    dragging = true;
    el.setPointerCapture(e.pointerId);
    el.classList.add('drag');
    apply(fromEvent(e));
    e.preventDefault();
  });
  el.addEventListener('pointermove', (e) => { if (dragging) apply(fromEvent(e)); });
  const end = () => { dragging = false; el.classList.remove('drag'); };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.addEventListener('wheel', (e) => { e.preventDefault(); e.stopPropagation(); apply(value - Math.sign(e.deltaY) * (detents ? 1 / (detents.length - 1) : 0.05)); }, { passive: false });
  el.addEventListener('dblclick', () => apply(value > 0.5 ? 0 : 1));
  return {
    el, readout, get dragging() { return dragging; }, get value() { return value; },
    set(v) { value = clamp(v, 0, 1); paint(); },
  };
}

/** A two-position toggle switch with a lit lamp. */
function toggle({ label, onClick, tooltip: text, tone = 'amber', guard = false }) {
  const bat = h('div.d-bat', h('i'));
  const lamp = h('div.d-lamp');
  const el = h('button.d-switch', { type: 'button', dataset: { tone } }, lamp, h('div.d-bat-wrap', bat), h('span.d-switch-label', label));
  if (guard) el.classList.add('guarded');
  el.addEventListener('pointerdown', (e) => e.preventDefault());
  el.addEventListener('click', (e) => { onClick?.(e); });
  tip(el, text);
  return { el, set(on, alert = false) { el.classList.toggle('on', !!on); el.classList.toggle('alert', !!alert); } };
}

function dial(size = 124) {
  const canvas = h('canvas.d-dial', { width: size * 2, height: size * 2, style: `width:${size}px;height:${size}px` });
  return { canvas, ctx: canvas.getContext('2d'), size: size * 2 };
}

function screen(w, hh) {
  const canvas = h('canvas.d-screen', { width: w * 2, height: hh * 2, style: `width:${w}px;height:${hh}px` });
  return { el: canvas, canvas, ctx: canvas.getContext('2d'), w: w * 2, h: hh * 2 };
}

export function createDashboard(hud) {
  const annunciators = h('div.d-annun');
  const plate = h('span.d-plate');
  const apStrip = h('div.d-ap', { role: 'group', 'aria-label': 'Autopilot' });
  const features = h('div.d-feat', { role: 'group', 'aria-label': 'Aircraft systems' });
  const switches = h('div.d-switches');
  const instruments = h('div.d-instruments');
  const quadrant = h('div.d-quadrant');
  const tab = h('button.d-tab', { type: 'button', 'aria-label': 'Collapse the dashboard', onclick: () => setCollapsed(!collapsed) }, '▾');
  const el = h('section.dash', { 'aria-label': 'Instrument panel', hidden: true },
    h('i.d-screw.tl'), h('i.d-screw.tr'), tab, annunciators, plate,
    h('div.d-top', apStrip, features),
    h('div.d-body', h('div.d-bay.left', switches), h('div.d-bay.mid', instruments), h('div.d-bay.right', quadrant)));
  tip(tab, 'Collapse or open the dashboard (F10)');
  el.addEventListener('pointerdown', (e) => e.stopPropagation());
  el.addEventListener('wheel', (e) => e.stopPropagation(), { passive: true });

  // Keep the other HUD elements (hint, subtitles) clear of the panel, whatever its size.
  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(() => hud.root?.style.setProperty('--dash-h', el.hidden ? '0px' : `${el.getBoundingClientRect().height}px`)).observe(el);
  }

  let collapsed = false;
  try { collapsed = localStorage.getItem('flightsim:dashcollapsed') === '1'; } catch { /* optional */ }
  function setCollapsed(v) {
    collapsed = v;
    el.classList.toggle('collapsed', v);
    tab.textContent = v ? '▴' : '▾';
    try { localStorage.setItem('flightsim:dashcollapsed', v ? '1' : '0'); } catch { /* optional */ }
  }
  setCollapsed(collapsed);

  let built = null;
  let ui = null; // handles to the live widgets

  const ANN = [
    ['MASTER', 'red', (t) => t.failures.some((f) => f.level === 'red') || t.stallWarning || t.overspeed],
    ['STALL', 'red', (t) => t.stallWarning || t.stalled],
    ['OVERSPD', 'red', (t) => t.overspeed],
    ['FIRE', 'red', (t, m) => m.airframe.burning || t.failures.some((f) => f.id.startsWith('fire'))],
    ['ENG FAIL', 'amber', (t) => t.failures.some((f) => f.id.startsWith('eng'))],
    ['GEAR', 'amber', (t, m) => m.spec.gear.retractable && t.gear > 0.02 && t.gear < 0.98],
    ['LOW FUEL', 'amber', (t) => t.fuel < t.fuelCapacity * 0.1],
    ['DAMAGE', 'amber', (t, m) => m.airframe.wrecked || m.airframe.list().length > 0],
    ['HYD', 'amber', (t) => t.failures.some((f) => f.id === 'hyd')],
    ['ELEC', 'amber', (t) => !t.powered || t.failures.some((f) => f.id === 'elec')],
    ['PITOT', 'amber', (t) => t.failures.some((f) => f.id === 'pitot')],
    ['PARK BRK', 'amber', (t) => t.parkingBrake],
  ];

  // ---- autopilot strip (the mode panel under a real glareshield) ----
  const ap = () => hud.controls.autopilot;
  const pad3 = (n) => String(((Math.round(n) % 360) + 360) % 360).padStart(3, '0');
  const apBtn = (label, text, run) => {
    const b = h('button.d-key', { type: 'button' }, label);
    b.addEventListener('pointerdown', (e) => e.preventDefault());
    b.addEventListener('click', run);
    tip(b, text);
    return b;
  };
  const needAp = (fn) => () => { if (ap().on) fn(ap()); else hud.toast('Switch the autopilot on first (AP)'); };
  const AP = {
    ap: apBtn('AP', 'Autopilot on / off (\\): holds heading and altitude', () => hud.controls.perform('autopilot_toggle')),
    at: apBtn('A/T', 'Autothrottle holds the speed (/)', () => hud.controls.perform('autothrottle_toggle')),
    nav: apBtn('NAV', 'Follow the route from the chart (M), or fly to the selected airport', needAp((a) => { if (!a.nav) return hud.toast('Set a waypoint on the chart (M) first'); if (a.lat === 'NAV') { a.lat = 'HDG'; a.hdg = Math.round(hud.model.telemetry.heading) % 360; if (a.vert === 'VNAV') a.vert = 'ALT'; } else hud.controls.followRoute(); })),
    appr: apBtn('APPR', 'Capture the runway ahead and fly its glide path', needAp((a) => a.toggleApproach())),
    to: apBtn('AUTO T/O', 'Automatic take-off from the runway (Enter)', () => hud.controls.autoTakeoff()),
    land: apBtn('AUTO LAND', 'Fly to the chosen or nearest airport and land to a full stop (Enter)', () => hud.controls.autoLand()),
    ga: apBtn('GO ARND', 'Go around: full power and climb away (Backspace)', () => hud.controls.goAround()),
    lvl: apBtn('LEVEL', 'Roll upright and level off from any attitude (End)', () => hud.controls.levelOff()),
  };
  const knob = (label, unit, text, turn) => {
    const val = h('b', '---');
    const step = (n) => { turn(ap(), n); refreshAp(true); };
    const mk = (sign) => { const b = h('button', { type: 'button', 'aria-label': `${label} ${sign > 0 ? 'up' : 'down'}` }, sign > 0 ? '▴' : '▾'); b.addEventListener('pointerdown', (e) => e.preventDefault()); b.addEventListener('click', (e) => step(sign * (e.shiftKey ? 10 : 1))); return b; };
    const box = h('div.d-window', h('span', label), val, h('div.d-window-keys', mk(1), mk(-1)));
    box.addEventListener('wheel', (e) => { e.preventDefault(); e.stopPropagation(); step(-Math.sign(e.deltaY) * (e.shiftKey ? 10 : 1)); }, { passive: false });
    tip(box, `${text}. Click the arrows or scroll; hold Shift for big steps`);
    return { box, val };
  };
  const WIN = {
    spd: knob('SPD', 'kt', 'Speed for the autothrottle and climbs', (a, n) => { if (a.mach) a.mach = clamp(+(a.mach + n * 0.02).toFixed(2), 0.3, hud.model.spec.limits.mmo ?? 0.9); else a.ias = clamp(a.ias + n * 5, 40, hud.model.spec.limits.vne); }),
    hdg: knob('HDG', '°', 'Heading to fly', (a, n) => { a.hdg = (((a.hdg + n * (Math.abs(n) > 1 ? 1 : 5)) % 360) + 360) % 360; if (a.lat === 'NAV' || a.lat === 'HOLD') a.lat = 'HDG'; }),
    alt: knob('ALT', 'ft', 'Altitude to climb or descend to', (a, n) => { a.alt = clamp(a.alt + n * 500, 0, hud.model.spec.ceiling ?? 45000); if (a.on && a.vert !== 'VS' && a.vert !== 'TO' && a.vert !== 'GS') a.vert = 'ALT'; }),
  };
  const apMode = h('div.d-mode', 'AP OFF');
  apStrip.append(AP.ap, AP.at, WIN.spd.box, WIN.hdg.box, WIN.alt.box, AP.nav, AP.appr, AP.to, AP.land, AP.ga, AP.lvl, apMode);
  let apTick = 0;
  function refreshAp(force = false) {
    if (!force && ++apTick % 6) return;
    const a = ap(); const m = hud.model;
    if (!m) return;
    WIN.spd.val.textContent = a.mach ? `M${a.mach.toFixed(2)}` : a.at || a.on ? Math.round(a.ias) : '---';
    WIN.hdg.val.textContent = a.on ? pad3(a.hdg) : '---';
    WIN.alt.val.textContent = a.on ? Math.round(a.alt) : '---';
    const lit = (b, on) => b.classList.toggle('on', !!on);
    lit(AP.ap, a.on); lit(AP.at, a.at); lit(AP.nav, a.on && (a.lat === 'NAV' || a.lat === 'HOLD')); lit(AP.appr, a.on && (a.appr || a.lat === 'LOC'));
    lit(AP.to, a.on && a.auto === 'TAKEOFF'); lit(AP.land, a.on && a.auto === 'LAND'); lit(AP.ga, a.on && a.auto === 'GO-AROUND'); lit(AP.lvl, a.on && a.auto === 'LEVEL');
    const ground = m.telemetry.onGround;
    AP.to.hidden = !ground; AP.land.hidden = ground;
    AP.ga.disabled = ground || !!m.spec.glider; AP.lvl.disabled = ground;
    apMode.textContent = a.on ? a.status : a.at ? 'A/T' : 'AP OFF';
    apMode.classList.toggle('live', a.on);
  }

  // ---- the aircraft's own systems ----
  function buildFeatures(m, c) {
    const sp = m.special;
    const keys = c.featureKeys(m);
    features.replaceChildren(...sp.ids.map((id) => {
      const f = FEATURES[id];
      const n = keys.indexOf(id);
      const text = `${f.tip}${n >= 0 ? ` (key ${n + 2})` : ''}`;
      const cap = n >= 0 ? h('i.d-keycap', String(n + 2)) : null;
      if (f.kind === 'lever') {
        const input = h('input', { type: 'range', min: 0, max: 100, value: 0, 'aria-label': f.label, tabIndex: -1 });
        const out = h('b', f.show(0));
        input.addEventListener('input', () => { c.feature(id, Number(input.value) / 100); });
        input.addEventListener('pointerup', () => input.blur());
        const box = h('div.d-f.lever', h('span', f.label), input, out);
        tip(box, text);
        ui.feats.push({ update: () => { out.textContent = f.show(sp.pos[id]); if (document.activeElement !== input) input.value = String(Math.round(sp.val[id] * 100)); } });
        return box;
      }
      if (f.kind === 'select') {
        const opts = f.options.map(([name], i) => { const b = h('button', { type: 'button' }, name); b.addEventListener('pointerdown', (e) => e.preventDefault()); b.addEventListener('click', () => c.feature(id, i)); return b; });
        const box = h('div.d-f.select', h('span', f.label), h('div', opts), cap);
        tip(box, text);
        ui.feats.push({ update: () => opts.forEach((b, i) => b.classList.toggle('on', sp.sel[id] === i)) });
        return box;
      }
      const b = h(`button.d-f${f.guard ? '.guard' : ''}`, { type: 'button', dataset: { tone: f.tone } }, h('i.d-f-lamp'), h('span', f.label), cap);
      b.addEventListener('pointerdown', (e) => e.preventDefault());
      b.addEventListener('click', () => c.feature(id));
      tip(b, text);
      ui.feats.push({ update: () => {
        const on = id === 'ventral' ? !sp.finOn : id === 'separate' ? sp.boost && !sp.boost.attached : f.kind === 'push' ? false : sp.on[id];
        b.classList.toggle('on', !!on);
        b.classList.toggle('moving', !!on !== (sp.pos[id] > 0.98) && sp.pos[id] > 0.02 && sp.pos[id] < 0.98);
        b.classList.toggle('call', (id === 'restart' && sp.unstart.some(Boolean)) || (id === 'separate' && !!sp.boost?.attached && sp.boost.left <= 0));
      } });
      return b;
    }));
    features.hidden = !sp.ids.length;
  }

  function build() {
    const m = hud.model;
    if (!m) return;
    const sys = hud.systems;
    const key = `${m.spec.id}:${sys.perEngine}:${sys.fuel}:${sys.manualFlaps}:${sys.manualGear}`;
    if (built === key) return;
    built = key;
    const spec = m.spec;
    const c = hud.controls;
    const engineType = spec.engines.spec.type;
    const nEng = m.engines.length;
    ui = { levers: [], items: [], switches: {}, ann: [], feats: [] };

    // ---- annunciators ----
    annunciators.replaceChildren(...ANN.map(([text, tone, test]) => {
      const lamp = h('span.d-ann', { dataset: { tone } }, text);
      ui.ann.push({ lamp, test });
      return lamp;
    }));

    // ---- instruments: the deck of this aircraft (aircraft/panels/decks.js) ----
    const deck = ui.deck = deckOf(spec);
    el.dataset.deck = spec.id;
    for (const [k, v] of Object.entries({ '--dk-paint': deck.theme.paint, '--dk-dark': deck.theme.dark, '--dk-trim': deck.theme.trim })) el.style.setProperty(k, v);
    plate.textContent = `${spec.name} · ${deck.name}`;
    instruments.replaceChildren(...deck.items.map((it) => {
      if (it.s) {
        const x = screen(it.w, 184);
        ui.items.push({ ...x, id: it.s, glass: true });
        return x.el;
      }
      const size = it.d.length > 1 ? 90 : 124;
      return h('div.d-col', it.d.map((id) => { const x = dial(size); ui.items.push({ ...x, w: x.size, h: x.size, id }); return x.canvas; }));
    }));
    buildFeatures(m, c);

    // ---- switches (left) ----
    switches.replaceChildren();
    const sw = (id, label, action, tooltip, o = {}) => {
      const s = toggle({ label, tone: o.tone, guard: o.guard, tooltip, onClick: () => c.perform(action) });
      ui.switches[id] = s;
      switches.append(s.el);
    };
    sw('lights', 'LIGHTS', 'lights', 'Exterior lights (L)', { tone: 'green' });
    sw('pitot', 'PITOT', 'pitot_heat', 'Pitot heat clears ice from the airspeed sensor (I)', { tone: 'green' });
    if (spec.class === 'Airliner' || spec.class === 'Business jet') sw('apu', 'APU', 'apu_toggle', 'Auxiliary power unit (U): needs Fuel management and APU', { tone: 'green' });
    sw('assist', 'ASSIST', 'assist_cycle', 'Flight assist: off / light / full (J)', { tone: 'cyan' });
    sw('camera', 'VIEW', 'camera_cycle', 'Change camera (C)', { tone: 'cyan' });
    if (nEng > 1 && sys.perEngine) sw('sel', 'ENG', 'engine_cycle', 'Choose which engine the throttle keys move ( ] )', { tone: 'cyan' });
    sw('fire', 'FIRE', 'fire_extinguish', 'Discharge the fire bottle (shut the engine down first)', { tone: 'red', guard: true });
    // Brake pedal (hold) and parking brake handle.
    const pedal = h('button.d-pedal', { type: 'button' }, 'BRAKES');
    const hold = (on) => { c.uiBrake = on; pedal.classList.toggle('on', on); };
    pedal.addEventListener('pointerdown', (e) => { e.preventDefault(); pedal.setPointerCapture(e.pointerId); hold(true); });
    pedal.addEventListener('pointerup', () => hold(false));
    pedal.addEventListener('pointercancel', () => hold(false));
    tip(pedal, 'Hold for wheel brakes (Space)');
    const park = h('button.d-tbar', { type: 'button', 'aria-label': 'Parking brake' }, h('i'), h('span', 'PARK'));
    park.addEventListener('pointerdown', (e) => e.preventDefault());
    park.addEventListener('click', () => c.perform('parking_brake'));
    tip(park, 'Parking brake (B)');
    ui.park = park;
    switches.append(h('div.d-brakes', pedal, park));

    // ---- quadrant (right) ----
    quadrant.replaceChildren();
    const abSpec = spec.engines.spec;
    const zone = abSpec.afterburner ? { from: abSpec.abThreshold ?? 0.85, to: 1 } : null;
    const levers = sys.perEngine ? nEng : 1;
    const group = h('div.d-group');
    for (let i = 0; i < levers; i++) {
      const lv = lever({
        label: sys.perEngine ? `THR ${i + 1}` : nEng > 1 ? 'THR ALL' : 'THR',
        tone: 'throttle', zone, ticks: [{ v: 0 }, { v: 0.25 }, { v: 0.5 }, { v: 0.75 }, { v: 1 }], caps: [abSpec.afterburner ? 'AB' : 'MAX', 'IDLE'],
        onInput: (v) => { if (sys.perEngine) c.setEngine(i, v); else c.setMaster(v); },
        tooltip: sys.perEngine ? `Engine ${i + 1} throttle: drag, scroll or use the keys` : 'Throttle: drag, scroll, Shift/Ctrl or the triggers',
      });
      ui.levers.push({ lv, index: i });
      group.append(lv.el);
    }
    if (sys.fuel && (engineType === 'piston' || engineType === 'turboprop')) {
      if (engineType === 'piston') {
        const mix = lever({ label: 'MIXTURE', tone: 'mixture', ticks: [{ v: 0 }, { v: 0.5 }, { v: 1 }], caps: ['RICH', 'LEAN'], onInput: (v) => { m.controls.mixture = v; }, tooltip: 'Mixture: lean for thin air, rich for takeoff and landing ( - / = )' });
        ui.mix = mix; group.append(mix.el);
      }
      const prop = lever({ label: 'PROP', tone: 'prop', ticks: [{ v: 0 }, { v: 0.5 }, { v: 1 }], caps: ['HIGH', 'LOW'], onInput: (v) => { m.controls.prop = v; }, tooltip: 'Propeller speed: high for takeoff and landing ( 8 / 9 )' });
      ui.prop = prop; group.append(prop.el);
    }
    quadrant.append(group);

    // Flap lever with detents.
    const stages = spec.flaps.stages;
    const fl = lever({
      label: 'FLAPS', tone: 'flaps', height: 100, scaleLabels: true, detents: stages.map((_, i) => 1 - i / Math.max(1, stages.length - 1)),
      ticks: stages.map((st, i) => ({ v: 1 - i / (stages.length - 1), label: st.deg === 0 ? 'UP' : `${st.deg}` })),
      onInput: (v) => c.setFlaps(Math.round((1 - v) * (stages.length - 1))),
      tooltip: 'Flap lever: drag to a detent (F / V). Automatic flaps follow airspeed unless Manual flaps is on.',
    });
    ui.flaps = stages.length > 1 ? fl : null;
    const right = h('div.d-group.small', ui.flaps && fl.el);

    // Gear lever.
    if (spec.gear.retractable) {
      const lights = h('div.d-gear-lights', h('i.g', { title: 'Down and locked' }), h('i.r', { title: 'In transit' }), h('i.u', { title: 'Up' }));
      const handle = h('div.d-gear-handle', h('i.d-wheel'));
      const gear = h('button.d-gear', { type: 'button', 'aria-label': 'Landing gear lever' }, h('div.d-gear-slot'), handle, lights, h('span.d-name', 'GEAR'));
      gear.addEventListener('pointerdown', (e) => e.preventDefault());
      gear.addEventListener('click', () => c.perform('gear'));
      tip(gear, 'Landing gear lever (G): down and locked shows green');
      ui.gear = { gear, handle, lights };
      right.append(gear);
    } else right.append(h('div.d-fixed', h('span', 'GEAR'), h('b', 'FIXED')));

    // Trim wheel.
    const wheel = h('div.d-wheel-trim', h('div.d-drum'));
    const tbar = h('div.d-trim-mark');
    const trim = h('div.d-trim', h('span.d-name', 'TRIM'), h('div.d-trim-body', wheel, h('div.d-trim-scale', tbar)));
    let lastY = null;
    const nudge = (d) => { m.controls.trim = clamp(m.controls.trim + d, -1, 1); };
    wheel.addEventListener('pointerdown', (e) => { lastY = e.clientY; wheel.setPointerCapture(e.pointerId); e.preventDefault(); });
    wheel.addEventListener('pointermove', (e) => { if (lastY == null) return; nudge(-(e.clientY - lastY) * 0.012); lastY = e.clientY; });
    wheel.addEventListener('pointerup', () => { lastY = null; });
    wheel.addEventListener('pointercancel', () => { lastY = null; });
    wheel.addEventListener('wheel', (e) => { e.preventDefault(); e.stopPropagation(); nudge(-Math.sign(e.deltaY) * 0.03); }, { passive: false });
    wheel.addEventListener('dblclick', () => { m.controls.trim = 0; });
    tip(wheel, 'Pitch trim: drag or scroll (Page Up / Down); double-click to centre');
    ui.trim = { tbar, drum: wheel.firstChild };
    right.append(trim);

    // Speedbrake lever.
    if (spec.aero.speedbrakeCd > 0) {
      const sb = toggle({ label: 'SPD BRK', tone: 'amber', tooltip: 'Speedbrake (X)', onClick: () => c.perform('speedbrake') });
      ui.switches.speedbrake = sb;
      switches.insertBefore(sb.el, switches.querySelector('.d-brakes'));
    }
    quadrant.append(right);
    quadrant.parentElement.classList.toggle('slim', group.children.length < 2);
  }

  let flash = 0;
  let half = 0;

  /** Per-frame refresh: instruments and the state of every control from the real aircraft. */
  function update(t, show) {
    const m = hud.model;
    const visible = show && !!m;
    if (el.hidden === visible) el.hidden = !visible;
    if (!visible) return;
    build();
    if (collapsed) {
      ui.ann.forEach(({ lamp, test }) => lamp.classList.toggle('lit', !!test(t, m)));
      return;
    }
    flash = (flash + 1) % 8;
    // Half of the instruments are redrawn each frame: 30 pictures a second look the same and cost half.
    half ^= 1;
    ui.items.forEach((s, i) => {
      if (i % 2 !== half) return;
      paintDisplay(s.ctx, s.id, s.w, s.h, t, m, ui.deck);
      if (s.glass && !t.powered) { s.ctx.fillStyle = 'rgba(4,7,10,0.93)'; s.ctx.fillRect(0, 0, s.w, s.h); s.ctx.fillStyle = COLORS.amber; s.ctx.font = 'bold 30px Arial'; s.ctx.textAlign = 'center'; s.ctx.fillText('NO POWER', s.w / 2, s.h / 2); }
    });
    refreshAp();
    if (flash % 4 === 0) for (const f of ui.feats) f.update();
    ui.ann.forEach(({ lamp, test }) => {
      const on = !!test(t, m);
      lamp.classList.toggle('lit', on);
      lamp.classList.toggle('flash', on && lamp.dataset.tone === 'red' && flash < 4);
    });
    const per = hud.systems.perEngine;
    for (const { lv, index } of ui.levers) {
      const v = per ? t.throttle[index] : Math.max(...t.throttle);
      if (!lv.dragging) lv.set(v);
      const e = t.engines[Math.min(index, t.engines.length - 1)];
      lv.readout.textContent = `${Math.round(v * 100)}%`;
      lv.el.classList.toggle('dead', !!hud.model.engines[index]?.failed);
      lv.el.classList.toggle('sel', per && (hud.controls.selected === index || hud.controls.selected == null));
      lv.el.dataset.n1 = e.n1.toFixed(0);
    }
    if (ui.mix && !ui.mix.dragging) ui.mix.set(t.mixture);
    if (ui.prop && !ui.prop.dragging) ui.prop.set(t.prop);
    const stages = m.spec.flaps.stages;
    if (ui.flaps) {
      if (!ui.flaps.dragging) ui.flaps.set(1 - m.controls.flapsStage / (stages.length - 1));
      ui.flaps.readout.textContent = `${Math.round(t.flaps)}°`;
      ui.flaps.el.classList.toggle('auto', !hud.systems.manualFlaps);
    }
    if (ui.gear) {
      const down = m.controls.gearDown;
      ui.gear.gear.classList.toggle('down', down);
      ui.gear.gear.classList.toggle('auto', !hud.systems.manualGear);
      const transit = t.gear > 0.02 && t.gear < 0.98;
      const [g, r, u] = ui.gear.lights.children;
      g.classList.toggle('lit', t.gear >= 0.98);
      r.classList.toggle('lit', transit);
      u.classList.toggle('lit', t.gear <= 0.02 && !down);
    }
    ui.trim.tbar.style.top = `${50 - m.controls.trim * 46}%`;
    ui.trim.drum.style.backgroundPositionY = `${m.controls.trim * 160}px`;
    ui.park.classList.toggle('on', m.controls.parkingBrake);
    const s = ui.switches;
    s.lights?.set(m.controls.lights);
    s.pitot?.set(m.sys.pitot.heat, t.failures.some((f) => f.id === 'pitot'));
    s.apu?.set(m.sys.apu.switchOn, false);
    s.assist?.set(hud.settings.get('flightAssist') !== 'off');
    s.assist?.el.setAttribute('data-value', hud.settings.get('flightAssist'));
    s.speedbrake?.set(m.controls.speedbrake);
    s.camera?.set(false);
    s.sel?.set(hud.controls.selected != null);
    const fire = t.failures.some((f) => f.id.startsWith('fire'));
    s.fire?.set(false, fire && flash < 4);
  }

  return { el, update, rebuild: () => { built = null; }, setCollapsed, toggleCollapsed: () => setCollapsed(!collapsed), get collapsed() { return collapsed; } };
}
