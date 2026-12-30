import { cityItems, packBuildings } from './buildings.js';
import { makeClearance } from './placement.js';
import { tileProps } from './props.js';
import { roadData } from './roads.js';
import { heightIn } from './tileGrid.js';
import { TreeBatch, addVegetation } from './vegetation.js';
import { createZones } from './zones.js';

// Everything placed on a terrain tile (trees, buildings, roads) as plain typed arrays. Runs in the
// world workers; scenery.js wraps the result in meshes.

export function createDecorContext(map, opts = {}) {
  return { map, zones: createZones(map), clear: makeClearance(map), density: opts.density ?? 1, treeSpacing: opts.treeSpacing ?? 12 };
}

export function decorData(tile, ctx) {
  const { map, zones, clear } = ctx;
  const batch = new TreeBatch(tile);
  const extra = tileProps(tile, map, zones, batch, clear);
  const items = cityItems(tile, map, zones, batch, clear, extra);
  addVegetation(batch, tile, map, zones, clear, ctx);
  return { trees: batch.pack(), buildings: items.length ? packBuildings(items, (x, z) => heightIn(tile, x, z)) : null, roads: roadData(tile, map) };
}

/** The array buffers inside a (nested) result, for zero-copy transfer. */
export function transfers(o, out = new Set()) {
  if (!o || typeof o !== 'object') return out;
  if (ArrayBuffer.isView(o)) out.add(o.buffer);
  else for (const v of Object.values(o)) transfers(v, out);
  return out;
}
