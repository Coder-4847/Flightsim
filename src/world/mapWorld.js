import { SURFACES, SimWorld } from '../flight/world.js';
import { airportSurfaceAt } from './airportLayout.js';

// Physics world for a loaded map: terrain height, surface friction (airport pavement, then the
// biome's natural ground) and weather. The flight model only ever sees the SimWorld interface.

const WATER = { rolling: 0.9, friction: 0.6, water: true };
const ICE = { rolling: 0.035, friction: 0.16 };

const DEFAULT_SURFACE = { grass: SURFACES.grass, sand: SURFACES.sand, snow: SURFACES.snow };

export function createMapWorld(map, weather = 'calm') {
  const natural = DEFAULT_SURFACE[map.cfg.surfaceDefault] ?? SURFACES.grass;
  const airports = map.airports;
  let last = null; // the airport the aircraft was last near, to avoid scanning all of them

  const { hf } = map;
  const frozen = map.cfg.biome === 'snow';
  const world = new SimWorld({
    // Water is a surface too: touching down on it ends the flight, except on the frozen lakes.
    groundHeight: (x, z) => {
      const h = hf.height(x, z);
      const w = hf.waterLevel(x, z);
      return w !== null && w > h ? w : h;
    },
    surface: (x, z) => {
      if (last && Math.hypot(x - last.x, z - last.z) < last.flatRadius * 1.3) {
        const s = airportSurfaceAt(last, x, z);
        if (s) return s === 'paved' ? paved(world) : SURFACES[s] ?? natural;
        return natural;
      }
      last = null;
      if (hf.waterLevel(x, z) !== null) return frozen ? ICE : WATER;
      for (let i = 0; i < airports.length; i++) {
        const a = airports[i];
        if (Math.hypot(x - a.x, z - a.z) < a.flatRadius * 1.3) { last = a; return world.surface(x, z); }
      }
      return natural;
    },
    weather,
  });
  world.map = map;
  world.isWater = (x, z) => !frozen && hf.waterLevel(x, z) !== null;
  return world;
}

// Pavement friction drops when wet or snowy (set by the weather system through world.wetness).
function paved(world) {
  const w = world.wetness ?? 0;
  if (w <= 0) return SURFACES.paved;
  return { rolling: SURFACES.paved.rolling + 0.012 * w, friction: SURFACES.paved.friction * (1 - 0.45 * w) };
}
