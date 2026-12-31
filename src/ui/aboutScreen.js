import { artStyle, screenHead } from './art.js';
import { h } from './dom.js';
import { VERSION } from './mainMenu.js';

// How to play and about: the essentials for a first flight, the game modes in one line each, and
// where everything lives.

const SECTIONS = [
  ['Your first flight', 'Start with Flight School: nine short lessons that show the keys and wait until you have done each step. Or choose Play, Quick Flight, a map and the Skyhawk 172. Hold Shift for throttle, pull back with S and the aircraft leaves the ground at about 55 knots. In Arcade mode flaps and gear look after themselves and the approach guide (F8) helps you land.'],
  ['Keyboard and mouse', 'W/S pitch, A/D roll, Q/E rudder, Shift/Ctrl throttle, Space brakes, G gear, F/V flaps, C camera, R radio, K checklist, M map, H hides the HUD, Esc pauses. Drag the camera with the mouse; every HUD panel can be dragged and clicked. The slim HUD shows speed, height and heading over the picture; F10 brings up the full instrument panel of the aircraft, whose levers and switches can be dragged and clicked. Everything can be remapped in Settings > Controls.'],
  ['Touch (phone and tablet)', 'Touch controls appear automatically on phones and tablets (landscape): a yoke on the right, a rudder slider and throttle on the left, buttons for brakes, gear, flaps, lights and speedbrake, trim arrows, and a MENU sheet with every other action (autopilot, time compression, radio, panels, engines). Drag the world to orbit the camera and pinch to zoom; pinch the chart to zoom. Size, opacity, left-hand layout, inverted pitch and stick sensitivity are in Settings > Controls.'],
  ['Controller', 'Left stick pitch and roll, right stick rudder and camera, triggers throttle, Back opens the in-flight menu, Start pauses. In menus the D-pad or left stick moves, A selects and B goes back.'],
  ['Game modes', 'Quick Flight is the sandbox. Races, Landing Challenges, Speed Runs and Flight School need no pilot: fly for medals, and race the ghost of your best run. Free Flight, Career (37 contracts and an endless job board), Emergency Landing and VIP Escort earn money for aircraft, liveries and upgrades; choose or create a pilot first. Every aircraft you own has six upgrade tracks of five levels each (engine, streamlining, weight, controls, gear and brakes, fuel) in Shop > Upgrades, and each one you buy on an aircraft costs more than the last. Arcade, Simulation and Custom set how much of the real aircraft you manage.'],
  ['Saving', 'Pilots are stored in this browser and saved after every landing and mission, when you pause and when you buy something. Export a pilot to keep a backup or move it to another device.'],
  ['About', 'Aircraft, maps, weather and sound are built by code when you play. The sky photographs and ground scans are free (CC0) assets from Poly Haven. Built with Three.js and Vite. Not connected with any aircraft maker or film studio.'],
];

export function createAboutScreen({ onBack }) {
  return h('section.fs-screen', h('div.fs-art', { style: artStyle('hero') }),
    h('div.fs-wrap',
      screenHead({ kicker: 'Help', title: 'How to play', sub: `Flight Sim ${VERSION}`, onBack, right: [] }),
      h('div.select-body.about-body', SECTIONS.map(([title, text]) => h('section.about-block', h('h3', title), h('p', text)))),
    ),
  );
}
