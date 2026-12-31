import { AIRCRAFT } from '../aircraft/index.js';
import { dailySeed } from '../modes/emergency.js';
import { EVENT_KINDS, eventBook } from '../modes/events.js';
import { MISSIONS } from '../modes/missions.js';
import { VIP_CONTRACTS } from '../modes/vip.js';
import { artStyle, screenHead } from './art.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { createPilotBar } from './pilotBar.js';

// The game-mode hub: nine picture tiles, one per mode, each with the player's progress in it, plus the shop and the pilots.

const eventStatus = (saves, kind) => { const list = EVENT_KINDS[kind].list; const book = eventBook(saves)[kind] ?? {}; const n = list.filter((e) => book[e.id]?.medal > 0).length; const ace = list.filter((e) => book[e.id]?.medal === 4).length; return `${n} / ${list.length} ${kind === 'school' ? 'lessons passed' : 'medals'}${ace && kind !== 'school' ? ` · ${ace} ace` : ''}`; };

export function createModeSelect({ saves, onPick, onShop, onPilots, onBack }) {
  const MODES = [
    { id: 'quick', ico: 'plane', title: 'Quick Flight', blurb: 'Any aircraft, any airport, any weather. Nothing to earn, nothing to lose.', status: () => `All ${AIRCRAFT.length} aircraft`, big: true },
    { id: 'race', ico: 'flag', title: 'Races', blurb: 'Rings, river gorges and city circuits against the clock and your own ghost.', status: () => eventStatus(saves, 'race'), big: true, fresh: true },
    { id: 'career', ico: 'star', title: 'Career', blurb: `${MISSIONS.length} contracts and an endless job board.`, status: (s) => (s ? `${Object.keys(s.career.completed).length} / ${MISSIONS.length} contracts${s.career.jobs ? ` · ${s.career.jobs} jobs` : ''}` : 'Needs a pilot') },
    { id: 'landing', ico: 'target', title: 'Landing Challenges', blurb: 'Twelve approaches from easy to frightening, scored to the metre.', status: () => eventStatus(saves, 'landing'), fresh: true },
    { id: 'speed', ico: 'bolt', title: 'Speed Runs', blurb: 'Mach 1 to Mach 10, sea level to the edge of space.', status: () => eventStatus(saves, 'speed'), fresh: true },
    { id: 'school', ico: 'book', title: 'Flight School', blurb: 'Nine short lessons that watch what you do.', status: () => eventStatus(saves, 'school'), fresh: true },
    { id: 'emergency', ico: 'alert', title: 'Emergency Landing', blurb: 'Something has failed. Find a runway and get down.', status: (s) => (s ? `${s.emergency.played} flown · today's seed ${dailySeed()}` : 'Needs a pilot') },
    { id: 'vip', ico: 'crown', title: 'VIP Escort', blurb: 'Important passengers, soft landings, good tips.', status: (s) => (s ? `${Object.keys(s.vip.completed).length} / ${VIP_CONTRACTS.length} escorts` : 'Needs a pilot') },
    { id: 'free', ico: 'map', title: 'Free Flight', blurb: 'Your own aircraft, your own route. Every flight pays.', status: (s) => (s ? `${s.aircraft.length} aircraft in your hangar` : 'Needs a pilot') },
  ];
  const cards = MODES.map((m) => {
    const status = h('span.mt-status');
    const card = h(`button.mode-tile${m.big ? '.big' : ''}`, { type: 'button', dataset: { id: m.id }, onclick: () => onPick(m.id) },
      h('span.mt-art', { style: artStyle(`mode_${m.id}`) }), h('span.mt-ico', icon(m.ico, 20)), h('span.mt-text', h('span.mt-title', m.title), h('span.mt-blurb', m.blurb), status));
    card.paint = () => { status.textContent = m.status(saves.active); };
    return card;
  });
  const bar = createPilotBar(saves, { onClick: onPilots });
  const head = screenHead({ kicker: 'Play', title: 'Choose a mode', sub: '', onBack, right: [h('button.btn.small', { type: 'button', onclick: onShop }, icon('cart', 16), 'Shop'), bar] });
  const el = h('section.fs-screen.hub', head, h('div.fs-body', h('div.mode-tiles', cards)));
  el.refresh = () => {
    cards.forEach((c) => c.paint()); bar.refresh(); const s = saves.active;
    head.setSub(s ? `${s.stats.flights} flights, ${s.stats.landings} landings, ${s.stats.distanceKm.toFixed(0)} km flown` : 'Races, landings, speed runs and lessons work without a pilot. Create one to earn money and keep your aircraft.');
  };
  saves.on('change', el.refresh); saves.on('money', el.refresh); el.refresh();
  return el;
}
