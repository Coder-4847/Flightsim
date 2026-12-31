import { Emitter } from '../core/events.js';
import { loadJSON, saveJSON } from './store.js';

const STORAGE_KEY = 'settings';

// First-run defaults follow the operating system's accessibility preferences.
const prefers = (query) => typeof matchMedia === 'function' && matchMedia(query).matches;
const VERSION = 1;

// Single source of truth for settings. The settings screen is generated from
// this schema, so adding a setting here is enough to expose it in the UI.
//   type: 'options' | 'range' | 'bool'
export const SETTINGS_SCHEMA = {
  preset: {
    section: 'Game',
    label: 'Game mode',
    type: 'options',
    options: [
      ['arcade', 'Arcade'],
      ['simulation', 'Simulation'],
      ['custom', 'Custom'],
    ],
    default: 'arcade',
    hint: 'Arcade is easy to fly. Simulation adds per-engine throttle, manual flaps and gear, ATC, systems, checklists and failures. Changing any single system below switches this to Custom.',
  },
  sys_realism: {
    section: 'Game systems', label: 'Flight model realism', type: 'options',
    options: [['arcade', 'Arcade'], ['standard', 'Standard'], ['full', 'Full sim']], default: 'arcade',
    hint: 'Sets the flight assist at the start of a flight: Arcade holds attitude and protects the stall, Full sim gives raw control.',
  },
  sys_perEngine: {
    section: 'Game systems', label: 'Per-engine throttle', type: 'bool', default: false,
    hint: 'One lever per engine instead of a single throttle. [ ] selects an engine; drag the levers on the engine panel.',
  },
  sys_manualFlaps: { section: 'Game systems', label: 'Manual flaps', type: 'bool', default: false, hint: 'Off: flaps follow airspeed automatically.' },
  sys_manualGear: { section: 'Game systems', label: 'Manual landing gear', type: 'bool', default: false, hint: 'Off: the gear retracts after takeoff and extends on approach.' },
  sys_atc: { section: 'Game systems', label: 'ATC', type: 'bool', default: false, hint: 'Radio menu with clearances, vectors and landing instructions (R opens it).' },
  sys_fuel: { section: 'Game systems', label: 'Fuel management and APU', type: 'bool', default: false, hint: 'Tank pumps, crossfeed, fuel dump (airliners) and APU controls.' },
  sys_checklists: { section: 'Game systems', label: 'Checklists', type: 'bool', default: false },
  sys_failures: { section: 'Game systems', label: 'Random failures', type: 'bool', default: false, hint: 'Engine, hydraulic, electrical, flap, gear, pitot, control and fuel failures during flight.' },
  sys_fullWeather: { section: 'Game systems', label: 'Full weather effects', type: 'bool', default: false, hint: 'Off: turbulence, wind shear and wet runways are strongly reduced.' },
  sys_damage: { section: 'Game systems', label: 'Damage', type: 'bool', default: true, hint: 'Tyres burst, legs shear, wings and engines break off, and you may or may not walk away. Off: only flying into the ground ends the flight.' },
  quality: {
    section: 'Graphics', label: 'Graphics preset', type: 'options',
    options: [['auto', 'Auto'], ['potato', 'Potato'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['ultra', 'Ultra'], ['custom', 'Custom']],
    default: 'auto',
    hint: 'Sets every option below at once. Auto picks a preset for your graphics chip and steps down if the game struggles.',
  },
  gfx_renderScale: {
    section: 'Resolution and frame rate', label: 'Render resolution', type: 'range', cost: 'high',
    min: 0.4, max: 1.5, step: 0.05, default: 1, format: (v) => `${Math.round(v * 100)}%`, hint: 'The strongest setting for frame rate. The interface always stays sharp.',
  },
  gfx_dynamicRes: { section: 'Resolution and frame rate', label: 'Dynamic resolution', type: 'bool', default: true, hint: 'Lowers the resolution for a moment when the frame rate drops, and raises it again.' },
  gfx_fpsCap: { section: 'Resolution and frame rate', label: 'Frame rate limit', type: 'options', options: [['0', 'None'], ['30', '30'], ['60', '60'], ['120', '120']], default: '0', hint: 'A limit keeps laptops and phones cooler.' },
  gfx_aa: { section: 'Resolution and frame rate', label: 'Anti-aliasing', type: 'options', options: [['off', 'Off'], ['fxaa', 'FXAA'], ['msaa2', 'MSAA 2x'], ['msaa4', 'MSAA 4x']], default: 'fxaa', cost: 'medium', post: true },
  showFps: { section: 'Resolution and frame rate', label: 'FPS counter', type: 'bool', default: false },
  gfx_clouds: { section: 'Sky and weather', label: 'Clouds', type: 'options', options: [['simple', 'Simple'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['ultra', 'Ultra']], default: 'medium', cost: 'high', hint: 'Low and above are volumetric: you can fly through them. Simple uses flat pictures.' },
  gfx_cloudShadows: { section: 'Sky and weather', label: 'Cloud shadows', type: 'bool', default: true, cost: 'low' },
  gfx_sky: { section: 'Sky and weather', label: 'Sky', type: 'options', options: [['procedural', 'Procedural'], ['photo', 'HDRI']], default: 'photo', cost: 'low', hint: 'HDRI uses real photographed skies for the background, the light and the reflections.' },
  gfx_godRays: { section: 'Sky and weather', label: 'Sun shafts', type: 'bool', default: true, cost: 'low', post: true },
  gfx_shadows: { section: 'Lighting', label: 'Shadows', type: 'options', options: [['off', 'Off'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['ultra', 'Ultra']], default: 'medium', cost: 'medium' },
  gfx_ao: { section: 'Lighting', label: 'Ambient occlusion', type: 'options', options: [['off', 'Off'], ['medium', 'Medium'], ['high', 'High']], default: 'medium', cost: 'medium', post: true, hint: 'Soft shade where surfaces meet.' },
  gfx_reflections: { section: 'Lighting', label: 'Reflections', type: 'options', options: [['off', 'Sky only'], ['medium', 'Medium'], ['high', 'High']], default: 'medium', cost: 'medium', post: true, hint: 'Reflects the scenery in water and wet runways.' },
gfx_density: { section: 'World detail', label: 'Tree density', type: 'options', options: [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['ultra', 'Ultra']], default: 'medium', cost: 'medium', hint: 'How closely the woods are planted takes effect the next time a map loads.' },
  gfx_treeDistance: { section: 'World detail', label: 'Tree draw distance', type: 'range', min: 1.5, max: 12, step: 0.5, default: 6, format: (v) => `${v} km`, cost: 'medium' },
  gfx_buildingDistance: { section: 'World detail', label: 'Building and road draw distance', type: 'range', min: 3, max: 16, step: 1, default: 9, format: (v) => `${v} km`, cost: 'medium' },
  gfx_terrain: { section: 'World detail', label: 'Terrain shape', type: 'options', options: [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['ultra', 'Ultra']], default: 'medium', cost: 'medium', hint: 'Finer hills, cliffs and shorelines. Best changed before a map loads.' },
  gfx_ground: { section: 'World detail', label: 'Ground textures', type: 'options', options: [['simple', 'Simple'], ['medium', 'Scanned'], ['high', 'Scanned HD']], default: 'medium', cost: 'medium', hint: 'Photographed grass, soil, rock, sand and snow.' },
  gfx_traffic: { section: 'World life', label: 'Road traffic and trains', type: 'range', min: 0, max: 2, step: 0.25, default: 1, format: (v) => (v ? `${Math.round(v * 100)}%` : 'Off'), cost: 'low' },
  gfx_boats: { section: 'World life', label: 'Boats and ships', type: 'range', min: 0, max: 2, step: 0.25, default: 1, format: (v) => (v ? `${Math.round(v * 100)}%` : 'Off'), cost: 'low' },
  gfx_airTraffic: { section: 'World life', label: 'Other aircraft', type: 'range', min: 0, max: 24, step: 2, default: 8, format: (v) => (v ? String(v) : 'Off'), cost: 'low', hint: 'Takes effect the next time a map loads.' },
  gfx_wildlife: { section: 'World life', label: 'Birds and balloons', type: 'bool', default: true, cost: 'low' },
  gfx_filtering: { section: 'World detail', label: 'Texture filtering', type: 'options', options: [['1', 'Off'], ['4', '4x'], ['8', '8x'], ['16', '16x']], default: '8', cost: 'low', hint: 'Keeps the ground and runways sharp at shallow angles. Takes effect the next time a map loads.' },
  gfx_post: { section: 'Camera effects', label: 'Post-processing', type: 'bool', default: true, cost: 'medium', hint: 'Master switch for volumetric clouds and every effect marked with a dot. Off is the fastest.' },
  gfx_bloom: { section: 'Camera effects', label: 'Bloom', type: 'bool', default: true, cost: 'low', post: true },
  gfx_bloomAmount: { section: 'Camera effects', label: 'Bloom strength', type: 'range', min: 0.1, max: 1.5, step: 0.05, default: 0.5, format: (v) => `${Math.round(v * 100)}%`, post: true },
  gfx_motionBlur: { section: 'Camera effects', label: 'Motion blur', type: 'bool', default: true, cost: 'low', post: true },
  gfx_motionBlurAmount: { section: 'Camera effects', label: 'Motion blur strength', type: 'range', min: 0.1, max: 1, step: 0.05, default: 0.35, format: (v) => `${Math.round(v * 100)}%`, post: true },
  gfx_lensFlare: { section: 'Camera effects', label: 'Lens flare', type: 'bool', default: true, post: true },
  gfx_heatHaze: { section: 'Camera effects', label: 'Engine heat haze', type: 'bool', default: true, post: true },
  gfx_vignette: { section: 'Camera effects', label: 'Vignette', type: 'range', min: 0, max: 1, step: 0.05, default: 0.3, format: (v) => `${Math.round(v * 100)}%`, post: true },
  gfx_grain: { section: 'Camera effects', label: 'Film grain', type: 'range', min: 0, max: 1, step: 0.05, default: 0.1, format: (v) => `${Math.round(v * 100)}%`, post: true },
  gfx_fringe: { section: 'Camera effects', label: 'Chromatic aberration', type: 'range', min: 0, max: 1, step: 0.05, default: 0, format: (v) => `${Math.round(v * 100)}%`, post: true },
  gfx_look: { section: 'Picture', label: 'Colour grading', type: 'options', options: [['natural', 'Natural'], ['filmic', 'Filmic'], ['vivid', 'Vivid'], ['cool', 'Cool']], default: 'filmic', post: true },
  gfx_brightness: { section: 'Picture', label: 'Brightness', type: 'range', min: 0.6, max: 1.6, step: 0.05, default: 1, format: (v) => `${Math.round(v * 100)}%` },
  gfx_sharpen: { section: 'Picture', label: 'Sharpening', type: 'range', min: 0, max: 1, step: 0.05, default: 0.35, format: (v) => `${Math.round(v * 100)}%`, post: true },
  hudStyle: {
    section: 'Display', label: 'HUD style', type: 'options', options: [['slim', 'Slim'], ['dashboard', 'Full dashboard']], default: 'dashboard',
    hint: 'Slim draws speed, height and heading over the picture. Full dashboard is the instrument panel of the aircraft with its levers and switches. F10 switches between them in flight.',
  },
  hud_marker: { section: 'Display', label: 'Objective marker', type: 'bool', default: true, hint: 'Shows where the next gate, waypoint or destination is, with an arrow when it is out of view.' },
  hud_hints: { section: 'Display', label: 'Key hints', type: 'bool', default: true, hint: 'The line of keys at the start of a flight.' },
  hudScale: {
    section: 'Display', label: 'HUD scale', type: 'range',
    min: 0.6, max: 1.6, step: 0.05, default: 1, format: (v) => `${Math.round(v * 100)}%`,
  },
  hudOpacity: {
    section: 'Display', label: 'HUD opacity', type: 'range',
    min: 0.3, max: 1, step: 0.05, default: 1, format: (v) => `${Math.round(v * 100)}%`,
  },
  flightAssist: {
    section: 'Game',
    label: 'Flight assist',
    type: 'options',
    options: [
      ['off', 'Off'],
      ['light', 'Light'],
      ['full', 'Full'],
    ],
    default: 'light',
    hint: 'Light adds rate damping and turn coordination. Full holds bank and pitch when you release the stick, with stall protection. (J cycles it in flight.)',
  },
  cam_fov: { section: 'Camera', label: 'Field of view', type: 'range', min: 45, max: 85, step: 1, default: 60, format: (v) => `${v}°` },
  cam_shake: { section: 'Camera', label: 'Camera shake', type: 'range', min: 0, max: 1.5, step: 0.1, default: 0.8, format: (v) => (v ? `${Math.round(v * 100)}%` : 'Off'), hint: 'Buffet, rough air, engines and touchdowns shake the view.' },
  cam_motion: { section: 'Camera', label: 'Camera inertia', type: 'range', min: 0, max: 1.5, step: 0.1, default: 0.8, format: (v) => (v ? `${Math.round(v * 100)}%` : 'Off'), hint: 'The aircraft surges ahead under power, sinks back when braking and widens the view at high speed.' },
  cam_roll: { section: 'Camera', label: 'Lean into turns', type: 'range', min: 0, max: 0.6, step: 0.05, default: 0.1, format: (v) => (v ? `${Math.round(v * 100)}%` : 'Off') },
  cam_gEffects: { section: 'Camera', label: 'G effects', type: 'bool', default: true, hint: 'Pulling too many g for too long drains the colours and closes the view in; pushing hard turns it red.' },
  aid_vector: { section: 'Landing and replay', label: 'Flight path marker', type: 'options', options: [['off', 'Off'], ['landing', 'On approach'], ['on', 'Always']], default: 'landing', hint: 'A small circle on the screen at the point the aircraft is really heading for.' },
  aid_gates: { section: 'Landing and replay', label: 'Approach gates', type: 'options', options: [['off', 'Off'], ['landing', 'On approach'], ['on', 'Always near a runway']], default: 'landing', hint: 'Gates in the sky along the 3 degree path to the touchdown zone. Green: on path. Amber: off path.' },
  aid_callouts: { section: 'Landing and replay', label: 'Height call-outs', type: 'bool', default: true, hint: 'Five hundred, one hundred, fifty, thirty, ten.' },
  aid_report: { section: 'Landing and replay', label: 'Landing report', type: 'bool', default: true, hint: 'Score, centreline, touchdown point, crab, g and the approach profile after each landing.' },
  evt_ghost: { section: 'Game', label: 'Race ghost', type: 'bool', default: true, hint: 'Fly against a see-through copy of your best run.' },
  replay_minutes: { section: 'Landing and replay', label: 'Replay length', type: 'options', options: [['0', 'Off'], ['2', '2 minutes'], ['5', '5 minutes'], ['10', '10 minutes']], default: '5', hint: 'How much of the flight is kept for the replay (F1 in flight, or from the pause menu).' },
  weather: {
    section: 'Game',
    label: 'Wind',
    type: 'options',
    options: [
      ['calm', 'Calm'],
      ['breeze', 'Headwind'],
      ['crosswind', 'Crosswind'],
      ['gusty', 'Gusty'],
    ],
    default: 'calm',
    hint: 'Applies to the next flight. Sky (rain, storm, fog, snow) is chosen on the flight setup screen.',
  },
  timeScale: {
    section: 'Game',
    label: 'Time of day',
    type: 'options',
    options: [
      ['0', 'Frozen'],
      ['1', 'Real time'],
      ['60', 'Fast (60x)'],
    ],
    default: '1',
    hint: 'How fast the clock runs once you are flying. Dusk and night bring the airport and city lights.',
  },
  padDeadzone: {
    section: 'Controller', label: 'Stick dead zone', type: 'range',
    min: 0, max: 0.4, step: 0.01, default: 0.12, format: (v) => `${Math.round(v * 100)}%`,
  },
  padCurve: {
    section: 'Controller', label: 'Stick curve', type: 'range',
    min: 0, max: 0.9, step: 0.05, default: 0.35, format: (v) => (v < 0.05 ? 'Linear' : `${Math.round(v * 100)}% expo`),
    hint: 'Higher values soften small stick movements.',
  },
  padInvertPitch: { section: 'Controller', label: 'Invert pitch', type: 'bool', default: false },
  touchControls: {
    section: 'Touch controls', label: 'On-screen controls', type: 'options',
    options: [['auto', 'Automatic (touch devices)'], ['on', 'Always on'], ['off', 'Off']], default: 'auto',
    hint: 'A control yoke, rudder slider, throttle and buttons for phones and tablets. Landscape works best.',
  },
  touchSize: {
    section: 'Touch controls', label: 'Control size', type: 'range',
    min: 0.7, max: 1.4, step: 0.05, default: 1, format: (v) => `${Math.round(v * 100)}%`,
  },
  touchOpacity: {
    section: 'Touch controls', label: 'Control opacity', type: 'range',
    min: 0.3, max: 1, step: 0.05, default: 0.85, format: (v) => `${Math.round(v * 100)}%`,
  },
  touchSwap: { section: 'Touch controls', label: 'Swap sides (yoke on the left)', type: 'bool', default: false },
  touchInvertPitch: { section: 'Touch controls', label: 'Invert pitch', type: 'bool', default: false, hint: 'Normally dragging the yoke down pulls back (nose up).' },
  touchCurve: {
    section: 'Touch controls', label: 'Yoke curve', type: 'range',
    min: 0, max: 0.9, step: 0.05, default: 0.3, format: (v) => (v < 0.05 ? 'Linear' : `${Math.round(v * 100)}% expo`),
    hint: 'Higher values soften small movements of the yoke.',
  },
  padInvertLook: { section: 'Controller', label: 'Invert camera look', type: 'bool', default: false },
  atcTraffic: {
    section: 'Game systems', label: 'ATC traffic', type: 'options',
    options: [['off', 'None'], ['light', 'Light'], ['moderate', 'Moderate'], ['busy', 'Busy']], default: 'moderate',
    hint: 'How many AI aircraft use the airport you are at (needs ATC).',
  },
  atcVoice: { section: 'Audio', label: 'ATC voice (speech synthesis)', type: 'bool', default: false, hint: 'Reads controller messages aloud when your browser supports it. Text is always shown.' },
  masterVolume: {
    section: 'Audio', label: 'Master volume', type: 'range',
    min: 0, max: 1, step: 0.05, default: 0.8, format: (v) => `${Math.round(v * 100)}%`,
  },
  effectsVolume: {
    section: 'Audio', label: 'Engine and wind volume', type: 'range',
    min: 0, max: 1, step: 0.05, default: 0.7, format: (v) => `${Math.round(v * 100)}%`,
    hint: 'Synthesized engines, airflow and tyre noise. Set to 0 to silence them.',
  },
  voiceVolume: {
    section: 'Audio', label: 'Radio and call-out volume', type: 'range',
    min: 0, max: 1, step: 0.05, default: 0.9, format: (v) => `${Math.round(v * 100)}%`,
    hint: 'Radio squelch, the ATC voice and ground-proximity call-outs.',
  },
  alertVolume: {
    section: 'Audio', label: 'Warning volume', type: 'range',
    min: 0, max: 1, step: 0.05, default: 0.9, format: (v) => `${Math.round(v * 100)}%`,
    hint: 'Master warning chime, caution beep and the stall horn.',
  },
  uiSounds: { section: 'Audio', label: 'Menu click sounds', type: 'bool', default: true },
  textSize: {
    section: 'Accessibility', label: 'Text and menu size', type: 'options',
    options: [['1', 'Normal'], ['1.2', 'Large'], ['1.4', 'Extra large']], default: '1',
    hint: 'Scales menus and the flight HUD (HUD scale in Display still applies on top).',
  },
  highContrast: {
    section: 'Accessibility', label: 'High contrast', type: 'bool', default: prefers('(prefers-contrast: more)'),
    hint: 'Black backgrounds, white text, strong borders and thicker focus outlines.',
  },
  colorblind: {
    section: 'Accessibility', label: 'Colour-blind friendly colours', type: 'bool', default: false,
    hint: 'Replaces red and green status colours with blue, yellow and orange. Warnings always carry text as well.',
  },
  subtitles: {
    section: 'Accessibility', label: 'Radio subtitles', type: 'bool', default: true,
    hint: 'Shows each ATC message on screen as it is spoken (the radio panel transcript is always available).',
  },
  reduceMotion: {
    section: 'Accessibility', label: 'Reduce motion', type: 'bool', default: prefers('(prefers-reduced-motion: reduce)'),
    hint: 'Disables the animated menu background, the auto-orbiting camera, blinking warnings and interface transitions.',
  },
};

function sanitize(spec, value) {
  switch (spec.type) {
    case 'bool':
      return typeof value === 'boolean' ? value : spec.default;
    case 'range': {
      if (typeof value !== 'number' || Number.isNaN(value)) return spec.default;
      return Math.min(spec.max, Math.max(spec.min, value));
    }
    case 'options':
      return spec.options.some(([id]) => id === value) ? value : spec.default;
    default:
      return spec.default;
  }
}

export class Settings extends Emitter {
  #values = {};

  constructor() {
    super();
    const saved = loadJSON(STORAGE_KEY);
    const stored = saved && saved.version === VERSION ? saved.values ?? {} : {};
    if (!saved?.dashboards) delete stored.hudStyle; // saved before the dashboard became the standard view: show it once
    for (const [key, spec] of Object.entries(SETTINGS_SCHEMA)) {
      this.#values[key] = sanitize(spec, key in stored ? stored[key] : spec.default);
    }
  }

  get(key) {
    return this.#values[key];
  }

  set(key, value) {
    const spec = SETTINGS_SCHEMA[key];
    if (!spec) return;
    const clean = sanitize(spec, value);
    if (clean === this.#values[key]) return;
    this.#values[key] = clean;
    this.#persist();
    this.emit('change', { key, value: clean });
  }

  resetAll() {
    for (const [key, spec] of Object.entries(SETTINGS_SCHEMA)) this.set(key, spec.default);
  }

  #persist() {
    saveJSON(STORAGE_KEY, { version: VERSION, dashboards: true, values: this.#values });
  }
}
