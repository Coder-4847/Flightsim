// Graphics presets. A preset is a set of `gfx_*` settings (storage/settings.js); picking one writes
// them all and changing one by hand switches the preset to Custom. "Auto" picks a preset from the
// graphics chip and then keeps the frame rate up by lowering the render resolution.

export const GFX_PRESETS = {
  potato: { post: false, renderScale: 0.7, clouds: 'simple', cloudShadows: false, sky: 'procedural', shadows: 'off', ao: 'off', reflections: 'off', aa: 'off', bloom: false, motionBlur: false, godRays: false, lensFlare: false, heatHaze: false, density: 'low', filtering: '1', terrain: 'low', ground: 'simple', treeDistance: 2.5, buildingDistance: 5, traffic: 0.25, boats: 0.5, airTraffic: 4, wildlife: false },
  low: { post: true, renderScale: 0.8, clouds: 'low', cloudShadows: true, sky: 'photo', shadows: 'low', ao: 'off', reflections: 'off', aa: 'fxaa', bloom: true, motionBlur: false, godRays: false, lensFlare: true, heatHaze: false, density: 'low', filtering: '4', terrain: 'low', ground: 'medium', treeDistance: 4, buildingDistance: 6, traffic: 0.5, boats: 0.5, airTraffic: 6, wildlife: true },
  medium: { post: true, renderScale: 0.9, clouds: 'medium', cloudShadows: true, sky: 'photo', shadows: 'medium', ao: 'medium', reflections: 'medium', aa: 'fxaa', bloom: true, motionBlur: true, godRays: true, lensFlare: true, heatHaze: true, density: 'medium', filtering: '8', terrain: 'medium', ground: 'medium', treeDistance: 6, buildingDistance: 9, traffic: 1, boats: 1, airTraffic: 8, wildlife: true },
  high: { post: true, renderScale: 1, clouds: 'high', cloudShadows: true, sky: 'photo', shadows: 'high', ao: 'high', reflections: 'high', aa: 'msaa2', bloom: true, motionBlur: true, godRays: true, lensFlare: true, heatHaze: true, density: 'high', filtering: '16', terrain: 'high', ground: 'high', treeDistance: 8, buildingDistance: 12, traffic: 1.25, boats: 1, airTraffic: 12, wildlife: true },
  ultra: { post: true, renderScale: 1, clouds: 'ultra', cloudShadows: true, sky: 'photo', shadows: 'ultra', ao: 'high', reflections: 'high', aa: 'msaa4', bloom: true, motionBlur: true, godRays: true, lensFlare: true, heatHaze: true, density: 'ultra', filtering: '16', terrain: 'ultra', ground: 'high', treeDistance: 11, buildingDistance: 16, traffic: 2, boats: 1.5, airTraffic: 16, wildlife: true },
};
const ORDER = ['potato', 'low', 'medium', 'high', 'ultra'];
const PRESET_KEYS = Object.keys(GFX_PRESETS.high).map((k) => `gfx_${k}`);

let chip = null;
/** Name of the graphics chip as the browser reports it ('' when hidden). */
export function gpuName() {
  if (chip !== null) return chip;
  chip = '';
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    chip = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  } catch { /* unknown */ }
  return chip;
}

/** A readable chip name without the ANGLE wrapping. */
export function gpuLabel() {
  const m = /ANGLE \([^,]*, (?:ANGLE Metal Renderer: )?([^,(]+)/.exec(gpuName());
  return (m ? m[1] : gpuName()).replace(/ Direct3D.*| OpenGL.*/i, '').trim() || 'Unknown graphics chip';
}

/** Best guess at a preset for this machine. */
export function detectPreset(name = gpuName(), touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches) {
  const n = name.toLowerCase();
  if (/swiftshader|llvmpipe|software|basic render/.test(n)) return 'potato';
  if (/rtx [345]0[6-9]0|rtx 50|rx (6[7-9]|7[7-9]|90)\d\d|m[1-9] (max|ultra)/.test(n)) return 'ultra';
  if (/rtx|gtx 1(07|08|66)|rx (5[67]|6|7)\d\d\d?|arc|apple m[1-9]|radeon pro/.test(n)) return touch ? 'medium' : 'high';
  if (/gtx|geforce|quadro|rx |iris|radeon|vega/.test(n)) return 'medium';
  if (/mali|adreno|powervr|apple|intel/.test(n)) return 'low';
  return touch ? 'low' : 'medium';
}

/** The next preset down, or null at the bottom. */
export const lowerPreset = (id) => ORDER[ORDER.indexOf(id) - 1] ?? null;

let applying = false;
export function applyGfxPreset(settings, id) {
  const p = GFX_PRESETS[id];
  if (!p) return;
  applying = true;
  try { for (const [k, v] of Object.entries(p)) settings.set(`gfx_${k}`, v); } finally { applying = false; }
}

/** Keep the preset and the individual options in step. Call once at start-up. */
export function watchGraphics(settings) {
  const resolve = (v) => (v === 'auto' ? detectPreset() : v);
  settings.on('change', ({ key, value }) => {
    if (applying) return;
    if (key === 'quality') { if (value !== 'custom') applyGfxPreset(settings, resolve(value)); }
    else if (PRESET_KEYS.includes(key) && settings.get('quality') !== 'custom') settings.set('quality', 'custom');
  });
  const q = settings.get('quality');
  if (q !== 'custom') applyGfxPreset(settings, resolve(q));
}

export const gfx = (settings, k) => settings.get(`gfx_${k}`);
