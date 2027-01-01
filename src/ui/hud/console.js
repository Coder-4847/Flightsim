import { consoleOf } from '../../aircraft/panels/consoles.js';
import { FEATURES } from '../../flight/special.js';
import { nextStep } from '../../flight/procedures.js';
import { h } from '../dom.js';
import { tip } from './panels.js';

// The systems console of the dashboard: one piece of hardware per special system, laid out for each aircraft in
// aircraft/panels/consoles.js. The dashboard places its parts: `left` and `right` stand on either side of the
// instruments, `guide` says what to do next (flight/procedures.js) and lights up the control it means, `plate` is the
// name plate.

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const CAPS = {
  reverse: ['REV', 'STOW'], beta: ['BETA', 'NORM'], spoilers: ['ARM', 'OFF'], vector: ['ON', 'OFF'], bay: ['OPEN', 'SHUT'], stovl: ['ON', 'OFF'],
  fuelTrim: ['AFT', 'FWD'], payload: ['OPEN', 'SHUT'], shield: ['SHUT', 'OPEN'],
};

/** Is this system switched on? */
export const featureOn = (sp, id) => (id === 'ventral' ? !sp.finOn : id === 'chute' ? sp.chuteState === 1 : FEATURES[id].kind === 'push' ? false : !!sp.on[id]);

/** The word in the little window of a control. */
function stateText(sp, id) {
  const f = FEATURES[id];
  if (f.kind === 'lever') return f.show(sp.pos[id]);
  if (f.kind === 'select') return f.options[sp.sel[id]][0];
  if (id === 'chute') return ['PACKED', 'OUT', 'GONE'][sp.chuteState];
  if (id === 'ventral') return sp.finOn ? 'FITTED' : 'GONE';
  if (id === 'eject') return sp.ejectArm ? 'AGAIN!' : 'TWICE';
  if (id === 'restart') return sp.unstart.some(Boolean) ? 'UNSTART' : 'OK';
  if (f.kind === 'push') return 'READY';
  const p = sp.pos[id]; const on = sp.on[id];
  if (f.time >= 1 && Math.abs(p - (on ? 1 : 0)) > 0.02) return `${Math.round(p * 100)}%`;
  return CAPS[id] ? CAPS[id][on ? 0 : 1] : on ? 'ON' : 'OFF';
}

export function createConsole(hud) {
  const plate = h('span.k-plate'); const say = h('span.k-say'); const guide = h('div.k-guide', { role: 'status' }, h('b', 'NEXT'), say);
  const side = (name) => h('div.k-console', { role: 'group', 'aria-label': `Aircraft systems, ${name}` }); const left = side('left'); const right = side('right');
  let parts = [];

  const press = (node, run) => { node.addEventListener('pointerdown', (e) => e.preventDefault()); node.addEventListener('click', run); return node; };

  /** A slot with a handle. Two-state systems and selectors have detents; free levers move anywhere. */
  function lever(m, id) {
    const f = FEATURES[id]; const sp = m.special; const c = hud.controls; const n = f.kind === 'select' ? f.options.length : f.kind === 'lever' ? 0 : 2;
    const names = f.kind === 'select' ? f.options.map((o) => o[0]).reverse() : f.kind === 'lever' ? f.caps : CAPS[id] ?? ['ON', 'OFF'];
    const grip = h('div.k-grip'); const slot = h('div.k-slot', h('i.k-ghost'), grip); const ghost = slot.firstChild;
    const box = h('div.k-lever', { role: 'slider', 'aria-label': f.label, 'aria-valuemin': 0, 'aria-valuemax': 100 }, slot, h('div.k-caps', names.map((t) => h('span', t)))); let drag = false; let last = null;
    const get = () => (f.kind === 'select' ? sp.sel[id] / (n - 1) : f.kind === 'lever' ? sp.val[id] : sp.on[id] ? 1 : 0);
    const put = (v) => {
      if (f.kind === 'lever') return c.feature(id, v);
      const k = Math.round(v * (n - 1)); if (k === last) return; last = k; // one try per detent, so a refusal is said once
      if (f.kind === 'select') { if (k !== sp.sel[id]) c.feature(id, k); } else if (!!k !== !!sp.on[id]) c.feature(id);
    };
    const at = (e) => { const r = slot.getBoundingClientRect(); return clamp(1 - (e.clientY - r.top - r.height * 0.14) / (r.height * 0.72), 0, 1); };
    // Pressing a detent lever where it stands moves it one step, so a plain click works too.
    let from = 0; let moved = false;
    box.addEventListener('pointerdown', (e) => { if (e.button) return; e.preventDefault(); drag = true; moved = false; from = e.clientY; last = n ? Math.round(get() * (n - 1)) : null; box.setPointerCapture(e.pointerId); });
    box.addEventListener('pointermove', (e) => { if (!drag) return; if (Math.abs(e.clientY - from) > 4) moved = true; if (moved) put(at(e)); });
    box.addEventListener('pointerup', (e) => { if (drag && !moved) { if (n === 2) c.feature(id); else put(at(e)); } drag = false; });
    box.addEventListener('pointercancel', () => { drag = false; });
    box.addEventListener('wheel', (e) => { e.preventDefault(); e.stopPropagation(); last = null; put(clamp(get() - Math.sign(e.deltaY) * (n ? 1 / (n - 1) : 0.05), 0, 1)); }, { passive: false });
    return { box, update() { const v = get(); grip.style.bottom = `${14 + v * 72}%`; ghost.style.bottom = `${14 + sp.pos[id] * 72}%`; box.setAttribute('aria-valuenow', String(Math.round(v * 100))); } };
  }

  /** A selector knob with its positions written round it. */
  function rotary(m, id) {
    const f = FEATURES[id]; const sp = m.special; const c = hud.controls; const n = f.options.length; const ang = (i) => -66 + (132 * i) / (n - 1);
    const knob = press(h('button.k-knob', { type: 'button', 'aria-label': `${f.label}: next position` }, h('i')), () => c.feature(id));
    const marks = f.options.map(([name], i) => { const a = (ang(i) * Math.PI) / 180; return press(h('button.k-mark', { type: 'button', style: `left:${50 + Math.sin(a) * 40}%;top:${66 - Math.cos(a) * 50}%` }, name), () => c.feature(id, i)); });
    const box = h('div.k-rotary', knob, marks);
    box.addEventListener('wheel', (e) => { e.preventDefault(); e.stopPropagation(); c.feature(id, clamp(sp.sel[id] - Math.sign(e.deltaY), 0, n - 1)); }, { passive: false });
    return { box, update() { knob.firstChild.style.transform = `rotate(${ang(sp.sel[id])}deg)`; marks.forEach((b, i) => b.classList.toggle('on', i === sp.sel[id])); } };
  }

  const toggle = (id) => press(h('button.k-switch', { type: 'button', 'aria-label': FEATURES[id].label }, h('i.k-lamp'), h('span.k-bat', h('i'))), () => hud.controls.feature(id));

  /** A switch under a red cover. The first click lifts the cover, the next one works the switch; it falls shut by itself. */
  function guard(m, id) {
    let open = 0; const sw = toggle(id); const cover = press(h('button.k-cover', { type: 'button', 'aria-label': `${FEATURES[id].label}: lift the cover` }, 'LIFT'), () => { open = performance.now(); });
    const box = h('div.k-guard', sw, cover);
    sw.addEventListener('click', () => { open = performance.now(); });
    return { box, update() { box.classList.toggle('open', m.special.on[id] || performance.now() - open < 5000); } };
  }

  /** Lamps of the combined-cycle engine: which cycle runs and the speeds each one works at. */
  function cycles(m) {
    const rows = [['TURB', 'TURBINE', '0 to 3'], ['RAM', 'RAMJET', '2.6 to 6'], ['SCRAM', 'SCRAMJET', '5.4 to 10']].map(([id, name, range]) => ({ id, node: h('div.k-cycle', { dataset: { id } }, h('b', name), h('span', `Mach ${range}`)) }));
    return { box: h('div.k-cycles', rows.map((r) => r.node)), update() { const lit = m.engines.some((e) => e.thrust > 2000); for (const r of rows) { r.node.classList.toggle('on', r.id === m.special.mode); r.node.classList.toggle('out', r.id === m.special.mode && !lit); } } };
  }

  function control(m, keys, [id, as, label]) {
    if (as === 'cycles') { const w = cycles(m); parts.push({ id: null, ...w }); return h('div.k-ctl', w.box); }
    const f = FEATURES[id]; const sp = m.special; const n = keys.indexOf(id); let w;
    if (as === 'lever') w = lever(m, id);
    else if (as === 'rotary') w = rotary(m, id);
    else if (as === 'guard') w = guard(m, id);
    else if (as === 'pull') w = { box: press(h('button.k-pull', { type: 'button', 'aria-label': f.label, dataset: { tone: f.tone } }, h('i')), () => hud.controls.feature(id)), update() {} };
    else if (as === 'key') w = { box: press(h('button.k-key', { type: 'button', 'aria-label': f.label, dataset: { tone: f.tone } }, h('i.k-lamp'), h('span', label ?? f.label)), () => hud.controls.feature(id)), update() {} };
    else w = { box: toggle(id), update() {} };
    const read = h('b.k-read'); const box = h(`div.k-ctl.as-${as}`, { dataset: { id, tone: f.tone } }, w.box, h('span.k-name', label ?? f.label), read, n >= 0 ? h('i.k-num', String(n + 2)) : null);
    tip(box, `${f.tip}${n >= 0 ? ` (key ${n + 2})` : ''}`);
    parts.push({ id, box, update(want) {
      w.update(); const on = f.kind === 'lever' || f.kind === 'select' ? false : featureOn(sp, id); const text = stateText(sp, id); if (read.textContent !== text) read.textContent = text;
      box.classList.toggle('on', on); box.classList.toggle('moving', f.time >= 1 && f.kind === 'toggle' && Math.abs(sp.pos[id] - (on ? 1 : 0)) > 0.02);
      box.classList.toggle('call', want === id || (id === 'restart' && sp.unstart.some(Boolean)));
    } });
    return box;
  }

  /** Lit keys are low enough to stand two high: neighbours are paired. */
  const stacked = (list) => list.reduce((out, it) => { const prev = out.at(-1); if (it[1] === 'key' && prev?.length === 1 && prev[0][1] === 'key') prev.push(it); else out.push([it]); return out; }, []);

  function build(m, deckName) {
    const spec = consoleOf(m.spec); const keys = hud.controls.featureKeys(m); parts = []; plate.textContent = `${m.spec.name} · ${deckName}`;
    for (const [node, groups] of [[left, spec.left], [right, spec.right]]) {
      node.dataset.skin = spec.skin; node.hidden = !groups.length;
      node.replaceChildren(...groups.map(([title, list]) => h('fieldset.k-group', h('legend', title), stacked(list).map((it) => (it.length > 1 ? h('div.k-stack', it.map((c) => control(m, keys, c))) : control(m, keys, it[0]))))));
    }
  }

  function update(m) {
    const next = nextStep(m); const text = next?.text ?? ''; if (say.textContent !== text) say.textContent = text; guide.classList.toggle('call', !!next?.id);
    for (const p of parts) p.update(next?.id);
  }

  return { left, right, guide, plate, build, update };
}
