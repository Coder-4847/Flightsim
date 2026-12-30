// How each aircraft breaks. Every type has its own numbers, taken from how the real one is built and used: carrier jets
// have legs like tree trunks, airliners put their engines where a belly landing finds them, the X-15 lands on skids.
//
//   legs    [nose, main] sink rate at the wheel that shears the leg off, m/s
//   side    sideways speed at touchdown that folds a main leg, m/s
//   tyres   [sink m/s, ground speed kt] that burst a tyre
//   hull    sink rate at which the bare fuselage starts to break its back, m/s;  fatal: nobody walks away
//   slide   metres the belly can slide on tarmac before the skin is worn through
//   wing    how hard a wing tip may touch before the wing breaks, m/s;  eng: the same for low engines
//   ult     load factor, as a multiple of the published limit, that breaks the wing off
//   gearKt  speed above which open gear doors and legs get damaged (flaps have their own published limit)
//   fire    how readily a ruptured aircraft burns, 0..1
//   weak    what lets go first when flown far too fast: flaps, tail, nose, wing
//   note    one line for the pilot
const D = {
  cessna172: { legs: [3.4, 6.6], side: 6, tyres: [5.5, 95], hull: 4.6, fatal: 8.5, slide: 420, wing: 3.2, eng: 9, ult: 1.55, gearKt: 999, fire: 0.25, weak: 'flaps', note: 'The spring-steel main legs forgive a lot. The nose leg does not: hold it off.' },
  caravan: { legs: [4.2, 7], side: 6, tyres: [6, 120], hull: 4.8, fatal: 8.6, slide: 520, wing: 3.4, eng: 9, ult: 1.55, gearKt: 999, fire: 0.3, weak: 'flaps', note: 'Built for gravel strips: strong legs and fat tyres.' },
  trainer: { legs: [4.8, 6.4], side: 6.5, tyres: [5.4, 185], hull: 4.2, fatal: 8, slide: 700, wing: 3, eng: 9, ult: 1.5, gearKt: 270, fire: 0.4, weak: 'flaps', note: 'Student-proof legs. Raise the gear before 250 knots.' },
  kingair: { legs: [4.3, 5.8], side: 5, tyres: [5, 155], hull: 4.3, fatal: 8, slide: 560, wing: 3, eng: 3.4, ult: 1.5, gearKt: 200, fire: 0.4, weak: 'flaps', note: 'The propellers hang low: a gear-up landing always costs both engines.' },
  turboprop72: { legs: [3.9, 5.4], side: 4.4, tyres: [4.6, 165], hull: 3.9, fatal: 7.4, slide: 620, wing: 2.8, eng: 9, ult: 1.5, gearKt: 195, fire: 0.45, weak: 'flaps', note: 'The narrow gear hates sideways touchdowns. Straighten it with rudder.' },
  citation: { legs: [4.2, 5.8], side: 4.8, tyres: [5, 170], hull: 4.2, fatal: 8, slide: 640, wing: 2.9, eng: 9, ult: 1.5, gearKt: 205, fire: 0.35, weak: 'flaps', note: 'High engines stay out of trouble when the belly slides.' },
  bizjet: { legs: [3.9, 5.4], side: 4.4, tyres: [4.7, 200], hull: 3.9, fatal: 7.6, slide: 700, wing: 2.7, eng: 9, ult: 1.5, gearKt: 230, fire: 0.45, weak: 'tail', note: 'A T-tail: flutter reaches it first when you overspeed.' },
  regional: { legs: [3.7, 5.2], side: 4.2, tyres: [4.4, 195], hull: 3.7, fatal: 7.3, slide: 620, wing: 2.7, eng: 3, ult: 1.5, gearKt: 255, fire: 0.5, weak: 'flaps', note: 'The engine pods touch first when a leg collapses.' },
  narrowbody: { legs: [3.7, 5.1], side: 4, tyres: [4.3, 200], hull: 3.6, fatal: 7.2, slide: 680, wing: 2.6, eng: 2.9, ult: 1.5, gearKt: 280, fire: 0.5, weak: 'flaps', note: 'Designed for 6 ft/s with a full load; the legs fold backwards so they do not pierce the tanks.' },
  widebody: { legs: [3.4, 4.7], side: 3.6, tyres: [4, 205], hull: 3.3, fatal: 6.8, slide: 720, wing: 2.4, eng: 2.6, ult: 1.5, gearKt: 280, fire: 0.55, weak: 'flaps', note: 'Three hundred tonnes: a sink rate that a small jet shrugs off will break this one.' },
  jumbo: { legs: [3.3, 4.8], side: 3.4, tyres: [4, 205], hull: 3.2, fatal: 6.8, slide: 760, wing: 2.3, eng: 2.4, ult: 1.5, gearKt: 280, fire: 0.55, weak: 'flaps', note: 'Four main legs share the load, and the outer engines scrape in a bank of eight degrees.' },
  fighter: { legs: [4.4, 6], side: 5.4, tyres: [5.2, 200], hull: 4, fatal: 7.8, slide: 760, wing: 2.9, eng: 9, ult: 1.5, gearKt: 320, fire: 0.45, weak: 'tail', note: 'The air intake sits just ahead of the nose leg: a collapsed leg feeds the engine tarmac.' },
  hornet: { legs: [7.2, 9], side: 7.5, tyres: [8, 210], hull: 5.6, fatal: 10.5, slide: 820, wing: 5.8, eng: 9, ult: 1.5, gearKt: 270, fire: 0.45, weak: 'tail', note: 'Carrier legs: made to be flown into the deck at 1,300 feet per minute.' },
  heavyfighter: { legs: [4.8, 6.6], side: 5.8, tyres: [6, 205], hull: 4.2, fatal: 8, slide: 760, wing: 3, eng: 3.8, ult: 1.5, gearKt: 300, fire: 0.5, weak: 'tail', note: 'Rough-field gear with mudguards.' },
  raptor: { legs: [4.5, 6], side: 5.4, tyres: [5.2, 205], hull: 4, fatal: 7.8, slide: 720, wing: 2.9, eng: 9, ult: 1.55, gearKt: 280, fire: 0.45, weak: 'tail', note: 'Skin damage ruins the stealth long before it ruins the flying.' },
  tomcat: { legs: [7, 8.8], side: 7.2, tyres: [7.8, 210], hull: 5.2, fatal: 9.4, slide: 820, wing: 3.4, eng: 4, ult: 1.5, gearKt: 280, fire: 0.5, weak: 'flaps', note: 'Navy legs. Keep the wings forward on landing: swept, it arrives too fast for the tyres.' },
  lightning: { legs: [6.4, 7.8], side: 6.2, tyres: [7, 205], hull: 4.3, fatal: 8.2, slide: 700, wing: 3.8, eng: 9, ult: 1.5, gearKt: 300, fire: 0.45, weak: 'tail', note: 'Vertical landings are gentle on the legs, hard on everything under the jet.' },
  spirit: { legs: [4.4, 4.9], side: 3.8, tyres: [4.2, 195], hull: 3.3, fatal: 7, slide: 640, wing: 2.4, eng: 9, ult: 1.45, gearKt: 224, fire: 0.5, weak: 'wing', note: 'A composite wing with no tail: it tolerates no overspeed at low level.' },
  osprey: { legs: [5.2, 7.4], side: 5.6, tyres: [6.4, 130], hull: 4.6, fatal: 8.8, slide: 420, wing: 2.8, eng: 3, ult: 1.5, gearKt: 200, fire: 0.4, weak: 'flaps', note: 'With the nacelles down the rotors reach below the wheels: never roll on that way.' },
  blackbird: { legs: [5, 4.9], side: 4, tyres: [4.2, 239], hull: 3.4, fatal: 7.2, slide: 760, wing: 2.5, eng: 3, ult: 1.6, gearKt: 300, fire: 0.18, weak: 'tail', note: 'JP-7 fuel is so hard to light that a cigarette goes out in it. The titanium skin glows long before it fails.' },
  concorde: { legs: [5.6, 4.7], side: 3.8, tyres: [4, 250], hull: 3.4, fatal: 7, slide: 700, wing: 2.6, eng: 2.7, ult: 1.5, gearKt: 270, fire: 0.7, weak: 'nose', note: 'The fuel tanks sit right above the wheels: a burst tyre can hole them.' },
  shuttle: { legs: [6.4, 4.4], side: 3.6, tyres: [3.8, 225], hull: 3.3, fatal: 7, slide: 700, wing: 2.4, eng: 9, ult: 1.4, gearKt: 312, fire: 0.12, weak: 'tail', note: 'One landing only, on narrow tyres. Tiles shrug off heat but not knocks.' },
  x15: { legs: [9, 4.6], side: 3.4, tyres: [5.6, 260], hull: 3.6, fatal: 7.4, slide: 2600, wing: 2.4, eng: 9, ult: 1.6, gearKt: 330, fire: 0.3, weak: 'tail', note: 'Steel skids and a nose wheel. A hard touchdown broke one in half behind the cockpit; the pilot flew again.' },
  x43: { legs: [6.4, 4.8], side: 3.4, tyres: [4, 240], hull: 3.6, fatal: 7.6, slide: 900, wing: 3, eng: 9, ult: 1.7, gearKt: 320, fire: 0.6, weak: 'wing', note: 'A slab of tungsten and copper with sharp edges: the leading edges melt first.' },
  nightfall: { legs: [5.4, 5.4], side: 4.4, tyres: [4.6, 250], hull: 3.8, fatal: 7.6, slide: 900, wing: 3.1, eng: 9, ult: 1.55, gearKt: 330, fire: 0.35, weak: 'tail', note: 'Past Mach 5 the edges glow; past Mach 9 every second counts. Use skin cooling and the heat shield.' },
};
const BASE = { legs: [4, 5.5], side: 4.5, tyres: [5, 200], hull: 4, fatal: 7.6, slide: 640, wing: 2.8, eng: 4, ult: 1.5, gearKt: 280, fire: 0.4, weak: 'flaps', note: '' };
export const damageData = (id) => ({ ...BASE, ...(D[id] ?? {}) });
export const DAMAGE = D;
