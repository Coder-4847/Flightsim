import { getAircraft } from '../aircraft/index.js';
import { buildCourse } from '../modes/courses.js';
import { EVENT_KINDS, MEDAL_NAMES, prizeFor, recordOf } from '../modes/events.js';
import { buildMap, getAirport } from '../world/mapBuilder.js';
import { MAPS } from '../world/maps.js';
import { artStyle, screenHead } from './art.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { medalIcon } from './medals.js';
import { createPilotBar, credits } from './pilotBar.js';
import { createRouteMap } from './routeMap.js';

// The list of one kind of event (races, landing challenges, speed runs, flight school) with the briefing, the medals to
// beat and, for races, the course on the map.

const LEVELS = ['', 'Easy', 'Medium', 'Hard']; const SKY = { clear: 'Clear', scattered: 'Scattered cloud', overcast: 'Overcast', rain: 'Rain', storm: 'Storm', fog: 'Fog', snow: 'Snow' }; const WIND = { calm: 'calm', breeze: 'light breeze', crosswind: 'strong crosswind', gusty: 'gusts' };
const HEAD = { race: 'Fly through every gate. A missed one costs four seconds.', landing: 'One approach, one score out of a hundred. Hand-flown.', speed: 'One aircraft, one number. Hand-flown.', school: 'Short lessons that watch what you do and wait for you.' };
const clock = (x) => `${String(Math.floor(x)).padStart(2, '0')}:${String(Math.round((x % 1) * 60)).padStart(2, '0')}`;

export function createEventScreen({ kind, saves, onStart, onBack, onPilots }) {
  const info = EVENT_KINDS[kind]; const list = info.list; let selected = null; const bar = createPilotBar(saves, { onClick: onPilots }); const map = createRouteMap(420);
  const listEl = h('div.ev-list', { role: 'listbox', 'aria-label': info.title }); const detail = h('div.ev-detail');
  const textOf = (d) => info.textOf?.(d) ?? info.text;
  const head = screenHead({ kicker: 'Events', title: info.title, sub: HEAD[kind], onBack, right: [bar] });
  const el = h('section.fs-screen.events', { dataset: { kind } }, h('div.fs-art', { style: artStyle(`mode_${kind}`) }), head, h('div.fs-body.ev-body', listEl, detail));

  function paintList() {
    listEl.replaceChildren(...list.map((d, i) => { const r = recordOf(saves, kind, d.id); const spec = getAircraft(d.aircraft);
      return h(`button.ev-row${d.id === selected ? '.on' : ''}`, { type: 'button', role: 'option', 'aria-selected': d.id === selected, dataset: { id: d.id }, onclick: () => { selected = d.id; paintList(); paint(); }, ondblclick: () => onStart({ mode: kind, id: d.id }) },
        medalIcon(r?.medal ?? 0, 34), h('span.ev-main', h('span.ev-name', `${i + 1}. ${d.title}`), h('span.ev-meta', `${spec.name}${d.map ? ` · ${MAPS[d.map].name}` : ''}`)), h('span.ev-side', r?.value != null && kind !== 'school' ? h('b', textOf(d)(r.value)) : null, d.level ? h('i', { dataset: { level: d.level } }, LEVELS[d.level]) : null)); }));
  }

  function paint() {
    const d = list.find((x) => x.id === selected); if (!d) return; const r = recordOf(saves, kind, d.id); const spec = getAircraft(d.aircraft); const text = textOf(d); const facts = [['Aircraft', `${spec.name} (loaned)`]]; if (d.map) facts.push(['Place', MAPS[d.map].name]);
    facts.push(['Conditions', `${clock(d.hour ?? 12)} · ${SKY[d.sky ?? 'clear']}, ${WIND[d.weather ?? 'calm']}`]);
    let side = null;
    if (kind === 'race') { const c = buildCourse(d); facts.splice(2, 0, ['Course', `${(c.length / 1000).toFixed(1)} km · ${c.gates.length} gates${d.laps > 1 ? ` · ${d.laps} laps` : ''}`]); map.show({ map: d.map, line: c.line ?? c.gates, gates: c.gates }); side = map; }
    else if (kind === 'landing') { const a = getAirport(buildMap(d.map), d.airport); facts.splice(2, 0, ['Runway', `${a.name} · ${a.runways[0].length} m`]); map.show({ map: d.map, stops: [{ x: a.x, z: a.z, label: a.code, kind: 'end' }] }); side = map; }
    const medals = kind === 'school' ? null : h('div.ev-medals', d.medals.map((l, i) => h(`div.ev-medal${(r?.medal ?? 0) > i ? '.got' : ''}`, medalIcon(i + 1, 40), h('b', text(l)), h('span', MEDAL_NAMES[i + 1]), saves.active ? h('small', credits(prizeFor(d.reward ?? 0, i + 1, i))) : null)));
    detail.replaceChildren(
      h('div.ev-top', h('div.ev-copy', h('h3', d.title), h('p.ev-blurb', d.blurb), h('dl.ev-facts', facts.flatMap(([k, v]) => [h('dt', k), h('dd', v)]))), side), ...(medals ? [medals] : [h('ol.ev-steps', d.steps.map((s) => h('li', s.say)))]),
      h('div.ev-foot', h('button.btn.primary.big', { type: 'button', onclick: () => onStart({ mode: kind, id: d.id }) }, icon('play', 20), r ? (kind === 'school' ? 'Fly it again' : 'Beat it') : 'Start'), h('p.ev-best', r?.value != null && kind !== 'school' ? `${info.label ?? 'Best'}: ${text(r.value)} · ${r.plays} ${r.plays === 1 ? 'attempt' : 'attempts'}` : r?.medal ? 'Passed' : saves.active ? 'Not flown yet' : 'Records are kept on this device. With a pilot, medals also pay.')));
  }
  el.refresh = () => { bar.refresh(); if (!selected) selected = list.find((d) => !(recordOf(saves, kind, d.id)?.medal > 0))?.id ?? list[0].id; paintList(); paint(); listEl.querySelector('.on')?.scrollIntoView({ block: 'nearest' }); };
  el.select = (id) => { if (id) selected = id; el.refresh(); };
  saves.on('change', () => { if (el.classList.contains('active')) el.refresh(); });
  return el;
}
