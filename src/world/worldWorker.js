import { createDecorContext, decorData, transfers } from './decorData.js';
import { buildMap } from './mapBuilder.js';
import { sampleGrid } from './tileGrid.js';
import { zoneRows } from './zones.js';

// Background world builder. Holds its own copy of the map (maps are generated from a seed, so every
// copy is identical) and answers tile, decoration and land-use requests.

let ctx = null;
self.onmessage = ({ data: m }) => {
  let result = null;
  let error = null;
  try {
    if (m.type === 'map') { ctx = createDecorContext(buildMap(m.mapId), m.opts); result = true; }
    else if (m.type === 'grid') result = sampleGrid(ctx.map.hf, m.node, m.seg);
    else if (m.type === 'decor') result = decorData(m.tile, ctx);
    else if (m.type === 'zones') result = zoneRows(ctx.map, ctx.zones, m.n, m.from, m.to);
  } catch (e) { error = String(e?.stack ?? e); }
  self.postMessage({ id: m.id, result, error }, [...transfers(result)]);
};
