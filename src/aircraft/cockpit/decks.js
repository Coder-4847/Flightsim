import { DISPLAYS, monochrome, sub } from './displays.js';

// The instrument deck of every aircraft, modelled on the real one. The dashboard along the bottom of the screen and the
// cockpits of the special aircraft both draw it.
//   name     what the panel is called
//   theme    colours of the panel (see .dash[data-deck] in style.css): paint, trim (accent), text, screen frame
//   items    left to right: {s: display, w: width} for a screen, or {d: [displays]} for a column of one or two dials
//   mono     tint for single-colour tubes

const P = (paint, dark, trim, o = {}) => ({ paint, dark, trim, ...o });
const GREY = P('#3b4048', '#1d2026', '#4cc2ff');
const s = (id, w = 188) => ({ s: id, w });
const d = (...ids) => ({ d: ids });

export const DECKS = {
  // ---- light aircraft: round dials on painted metal
  cessna172: { name: 'Six-pack', theme: P('#4a4640', '#26231f', '#f2c230'), items: [d('asi', 'turn'), d('adi', 'hsi'), d('alt', 'vsi'), d('rpm', 'fuel')], big: true },
  caravan: { name: 'Utility turboprop', theme: P('#54524c', '#2a2925', '#ff9a3a'), items: [d('asi', 'turn'), d('adi', 'hsi'), d('alt', 'vsi'), d('n1', 'egt'), d('fuel', 'hyd')], big: true },
  kingair: { name: 'EFIS and dials', theme: P('#3a3d42', '#1b1d21', '#58d0ff'), items: [d('asi', 'vsi'), s('pfd', 176), s('nd', 176), d('n1', 'egt'), d('n1r', 'egtr')] },
  turboprop72: { name: 'Regional glass deck', theme: P('#5a5f63', '#2a2d30', '#46f08c'), items: [s('pfd', 176), s('nd', 176), s('strips', 176), d('egt', 'fuel')] },
  // ---- business jets
  citation: { name: 'Touchscreen glass deck', theme: P('#2b2e33', '#121417', '#58d0ff'), items: [s('pfd', 270), s('nd', 180), s('eng', 130)] },
  bizjet: { name: 'Symmetry-style deck', theme: P('#3d3630', '#1c1815', '#e0b46a'), items: [s('pfd', 196), s('nd', 196), s('strips', 160)] },
  // ---- airliners
  regional: { name: 'Regional jet deck', theme: P('#4e555c', '#24282d', '#58d0ff'), items: [s('pfd', 186), s('nd', 186), s('eng', 186)] },
  narrowbody: { name: 'Side-stick airliner deck', theme: P('#5b7285', '#2b3843', '#46f08c'), items: [s('pfd', 176), s('nd', 176), s('strips', 176), d('fuel')] },
  widebody: { name: 'Twin-aisle deck', theme: P('#6b6358', '#332f29', '#46f08c'), items: [s('pfd', 186), s('nd', 186), s('eng', 120), s('fuelpage', 110)] },
  jumbo: { name: 'Four-engine deck', theme: P('#75695a', '#3a342c', '#ffb84a'), items: [s('pfd', 176), s('nd', 176), s('strips', 200)] },
  // ---- fighters and trainer
  trainer: { name: 'Jet trainer', theme: P('#4a5054', '#22262a', '#ff9a3a'), items: [d('asi', 'aoa'), d('adi', 'hsi'), d('alt', 'vsi'), d('n1', 'egt'), d('g', 'fuel')], big: true },
  fighter: { name: 'HUD and two displays', theme: P('#3c4146', '#1a1d20', '#46f08c'), items: [s('nd', 164), s('hud', 236), s('strips', 124), d('adi', 'fuel')], mono: { nd: '#4dff9a' } },
  hornet: { name: 'Three-tube deck', theme: P('#44494d', '#1e2124', '#46f08c'), items: [s('nd', 170), s('hud', 210), s('strips', 170)], mono: { nd: '#4dff7a', strips: '#4dff7a' } },
  heavyfighter: { name: 'Blue-green dial panel', theme: P('#3f8f8c', '#1f5553', '#ffffff'), items: [d('asi', 'mach'), d('adi', 'hsi'), d('alt', 'vsi'), s('hud', 170), d('n1', 'n1r'), d('aoa', 'g')] },
  tomcat: { name: 'Tube and tape deck', theme: P('#3a3f42', '#181b1d', '#46f08c'), items: [d('asi', 'alt'), s('hud', 170), s('sweep', 126), s('strips', 130), d('aoa', 'fuel')], mono: { hud: '#4dff7a', strips: '#e8ffe8' } },
  raptor: { name: 'Four-display deck', theme: P('#2d3236', '#121518', '#58d0ff'), items: [s('stealth', 150), s('nd', 210), s('pfd', 150), s('strips', 96)] },
  lightning: { name: 'Panoramic display', theme: P('#23272b', '#0c0e10', '#58d0ff'), items: [s('pano', 612)] },
  // ---- special aircraft
  concorde: { name: 'Supersonic flight deck', theme: P('#77694f', '#3b3427', '#ffb84a'), items: [d('asi', 'mach'), d('adi', 'hsi'), d('alt', 'vsi'), d('cg', 'temp'), s('strips', 200)] },
  shuttle: { name: 'Orbiter glass cockpit', theme: P('#6d6f66', '#34352f', '#46f08c'), items: [s('ball', 190), s('entry', 190), s('rocketpage', 190)] },
  blackbird: { name: 'Mach 3 panel', theme: P('#2a2c2f', '#101113', '#ff6a3a'), items: [s('tdi', 146), d('adi', 'hsi'), d('vsi', 'temp'), s('spikes', 130), d('egt', 'egtr')] },
  x15: { name: 'Rocket research panel', theme: P('#7b8083', '#3f4345', '#ffb84a'), items: [d('altk', 'velocity'), d('adi', 'qbar'), d('aoa', 'mach'), d('chamber', 'burn'), s('entry', 180)] },
  x43: { name: 'Ground control console', theme: P('#1c3a4a', '#0c1a22', '#46f08c'), items: [s('charts', 210), s('sequence', 150), s('energy', 200)] },
  nightfall: { name: 'Hypersonic glass deck', theme: P('#2a2420', '#0f0c0a', '#e08a4a'), items: [s('energy', 204), s('cycle', 204), s('thermal', 184)] },
  spirit: { name: 'Low-observable deck', theme: P('#33373b', '#15181a', '#46f08c'), items: [s('pfd', 160), s('nd', 160), s('stealth', 140), s('strips', 130)] },
  osprey: { name: 'Tiltrotor deck', theme: P('#4b4f49', '#22251f', '#46f08c'), items: [s('pfd', 170), s('nd', 170), s('tilt', 150), s('strips', 110)] },
};

export const deckOf = (spec) => DECKS[spec.id] ?? { name: 'Instrument panel', theme: GREY, items: [s('pfd'), s('nd'), s('eng')] };

/** Paint one display with the deck's tube colour applied. */
export function paintDisplay(ctx, id, w, h, t, m, deck) {
  DISPLAYS[id](ctx, w, h, t, m);
  const tint = deck?.mono?.[id];
  if (tint) monochrome(ctx, w, h, tint);
}

/** Draw a whole deck into one canvas (the 3D cockpits). */
export function drawDeck(ctx, w, h, t, m, deck) {
  ctx.fillStyle = deck.theme.dark; ctx.fillRect(0, 0, w, h);
  const pad = h * 0.03; const dial = (h - pad * 3) / 2;
  const widths = deck.items.map((it) => (it.s ? it.w : 0)); const nD = deck.items.filter((it) => it.d).length;
  const room = w - pad * (deck.items.length + 1) - nD * dial; const total = widths.reduce((a, b) => a + b, 0) || 1;
  let x = pad;
  for (const it of deck.items) {
    if (it.s) { const ww = Math.min((room * it.w) / total, h * 3); ctx.fillStyle = '#000'; ctx.fillRect(x - 2, pad - 2, ww + 4, h - pad * 2 + 4); sub(ctx, it.s, x, pad, ww, h - pad * 2, t, m); x += ww + pad; } else { it.d.forEach((id, i) => sub(ctx, id, x, pad + i * (dial + pad), dial, dial, t, m)); x += dial + pad; }
  }
}
