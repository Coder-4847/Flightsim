import { DISPLAYS, monochrome } from './displays.js';

// The instrument deck of every aircraft, modelled on the real one. The dashboard along the bottom of the screen
// draws it.
//   name     what the panel is called
//   theme    colours of the panel (see .dash[data-deck] in style.css): paint, trim (accent), text, screen frame
//   items    left to right in one low row: {s: display, w: width} for a screen (w is its share, screens grow to fill the
//            row), {d: [display]} for a full-size dial or {d: [a, b]} for two small ones stacked. The flight instruments
//            sit in the middle and the engine and systems gauges at the ends, so every panel is balanced.
//   mono     tint for single-colour tubes

const P = (paint, dark, trim, o = {}) => ({ paint, dark, trim, ...o });
const GREY = P('#3b4048', '#1d2026', '#4cc2ff');
const s = (id, w = 188) => ({ s: id, w });
const d = (...ids) => ({ d: ids });

export const DECKS = {
  // ---- light aircraft: round dials on painted metal
  cessna172: { name: 'Six-pack', theme: P('#4a4640', '#26231f', '#f2c230'), items: [d('rpm'), d('asi'), d('turn'), d('adi'), d('hsi'), d('alt'), d('vsi'), d('fuel')] },
  caravan: { name: 'Utility turboprop', theme: P('#54524c', '#2a2925', '#ff9a3a'), items: [d('n1', 'egt'), d('asi'), d('turn'), d('adi'), d('hsi'), d('alt'), d('vsi'), d('fuel', 'hyd')] },
  kingair: { name: 'EFIS and dials', theme: P('#3a3d42', '#1b1d21', '#58d0ff'), items: [d('n1', 'egt'), d('asi'), s('pfd', 180), s('nd', 180), d('vsi'), d('n1r', 'egtr')] },
  turboprop72: { name: 'Regional glass deck', theme: P('#5a5f63', '#2a2d30', '#46f08c'), items: [d('fuel'), s('pfd', 180), s('nd', 180), s('strips', 170), d('egt')] },
  // ---- business jets
  citation: { name: 'Touchscreen glass deck', theme: P('#2b2e33', '#121417', '#58d0ff'), items: [s('nd', 180), s('pfd', 270), s('eng', 180)] },
  bizjet: { name: 'Symmetry-style deck', theme: P('#3d3630', '#1c1815', '#e0b46a'), items: [s('pfd', 200), s('strips', 180), s('nd', 200)] },
  // ---- airliners
  regional: { name: 'Regional jet deck', theme: P('#4e555c', '#24282d', '#58d0ff'), items: [s('pfd', 190), s('eng', 180), s('nd', 190)] },
  narrowbody: { name: 'Side-stick airliner deck', theme: P('#5b7285', '#2b3843', '#46f08c'), items: [s('pfd', 185), s('nd', 185), s('strips', 170), d('fuel')] },
  widebody: { name: 'Twin-aisle deck', theme: P('#6b6358', '#332f29', '#46f08c'), items: [s('pfd', 185), s('eng', 140), s('fuelpage', 140), s('nd', 185)] },
  jumbo: { name: 'Four-engine deck', theme: P('#75695a', '#3a342c', '#ffb84a'), items: [s('pfd', 190), s('strips', 230), s('nd', 190)] },
  // ---- fighters and trainer
  trainer: { name: 'Jet trainer', theme: P('#4a5054', '#22262a', '#ff9a3a'), items: [d('n1', 'egt'), d('aoa'), d('asi'), d('adi'), d('hsi'), d('alt'), d('vsi'), d('g', 'fuel')] },
  fighter: { name: 'HUD and two displays', theme: P('#3c4146', '#1a1d20', '#46f08c'), items: [d('adi'), s('nd', 170), s('hud', 240), s('strips', 150), d('fuel')], mono: { nd: '#4dff9a' } },
  hornet: { name: 'Three-tube deck', theme: P('#44494d', '#1e2124', '#46f08c'), items: [s('nd', 180), s('hud', 230), s('strips', 180)], mono: { nd: '#4dff7a', strips: '#4dff7a' } },
  heavyfighter: { name: 'Blue-green dial panel', theme: P('#3f8f8c', '#1f5553', '#ffffff'), items: [d('n1', 'n1r'), d('asi'), d('mach'), d('adi'), s('hud', 180), d('hsi'), d('alt'), d('vsi'), d('aoa', 'g')] },
  tomcat: { name: 'Tube and tape deck', theme: P('#3a3f42', '#181b1d', '#46f08c'), items: [d('asi'), s('sweep', 140), s('hud', 190), s('strips', 140), d('alt'), d('aoa', 'fuel')], mono: { hud: '#4dff7a', strips: '#e8ffe8' } },
  raptor: { name: 'Four-display deck', theme: P('#2d3236', '#121518', '#58d0ff'), items: [s('stealth', 150), s('pfd', 180), s('nd', 200), s('strips', 130)] },
  lightning: { name: 'Panoramic display', theme: P('#23272b', '#0c0e10', '#58d0ff'), items: [s('pano', 640)] },
  // ---- special aircraft
  concorde: { name: 'Supersonic flight deck', theme: P('#77694f', '#3b3427', '#ffb84a'), items: [d('cg', 'temp'), d('asi'), d('mach'), d('adi'), s('strips', 180), d('hsi'), d('alt'), d('vsi')] },
  shuttle: { name: 'Orbiter glass cockpit', theme: P('#6d6f66', '#34352f', '#46f08c'), items: [s('entry', 190), s('ball', 190), s('rocketpage', 190)] },
  blackbird: { name: 'Mach 3 panel', theme: P('#2a2c2f', '#101113', '#ff6a3a'), items: [d('egt', 'egtr'), s('tdi', 150), d('adi'), s('spikes', 160), d('hsi'), d('vsi'), d('temp')] },
  x15: { name: 'Rocket research panel', theme: P('#7b8083', '#3f4345', '#ffb84a'), items: [d('chamber', 'burn'), d('altk'), d('adi'), s('entry', 190), d('mach'), d('velocity'), d('aoa', 'qbar')] },
  nightfall: { name: 'Hypersonic glass deck', theme: P('#2a2420', '#0f0c0a', '#e08a4a'), items: [s('energy', 190), s('cycle', 190), s('thermal', 180)] },
  spirit: { name: 'Low-observable deck', theme: P('#33373b', '#15181a', '#46f08c'), items: [s('stealth', 150), s('pfd', 180), s('nd', 180), s('strips', 150)] },
  osprey: { name: 'Tiltrotor deck', theme: P('#4b4f49', '#22251f', '#46f08c'), items: [s('pfd', 180), s('tilt', 160), s('strips', 130), s('nd', 180)] },
};

export const deckOf = (spec) => DECKS[spec.id] ?? { name: 'Instrument panel', theme: GREY, items: [s('pfd'), s('nd'), s('eng')] };

/** Paint one display with the deck's tube colour applied. */
export function paintDisplay(ctx, id, w, h, t, m, deck) {
  DISPLAYS[id](ctx, w, h, t, m);
  const tint = deck?.mono?.[id];
  if (tint) monochrome(ctx, w, h, tint);
}
