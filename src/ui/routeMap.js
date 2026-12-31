import { buildMap } from '../world/mapBuilder.js';
import { MAP_HALF } from '../world/maps.js';
import { h } from './dom.js';
import { drawPreview } from './mapSelect.js';

// A picture of the map with the route of a mission or the line of a race on it, framed around the route.

const BASE = 512; const bases = new Map();
function base(id) { if (!bases.has(id)) { const c = document.createElement('canvas'); drawPreview(c, buildMap(id), BASE); bases.set(id, c); } return bases.get(id); }

export function createRouteMap(size = 420) {
  const canvas = h('canvas.route-map', { width: size, height: size, 'aria-hidden': 'true' }); let token = 0;
  /** @param o { map, line:[{x,z}], stops:[{x,z,label,kind}], gates:[{x,z}] } */
  canvas.show = (o) => {
    const my = ++token; canvas.classList.remove('ready');
    setTimeout(() => {
      if (my !== token) return; const ctx = canvas.getContext('2d'); const all = [...(o.line ?? []), ...(o.stops ?? []), ...(o.gates ?? [])]; let x0 = -MAP_HALF; let z0 = -MAP_HALF; let span = MAP_HALF * 2;
      if (all.length) { const xs = all.map((p) => p.x); const zs = all.map((p) => p.z); const cx = (Math.min(...xs) + Math.max(...xs)) / 2; const cz = (Math.min(...zs) + Math.max(...zs)) / 2; span = Math.min(MAP_HALF * 2, Math.max(9000, Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs)) * 1.35)); x0 = Math.max(-MAP_HALF, Math.min(MAP_HALF - span, cx - span / 2)); z0 = Math.max(-MAP_HALF, Math.min(MAP_HALF - span, cz - span / 2)); }
      const k = BASE / (MAP_HALF * 2); ctx.imageSmoothingQuality = 'high'; ctx.drawImage(base(o.map), (x0 + MAP_HALF) * k, (z0 + MAP_HALF) * k, span * k, span * k, 0, 0, size, size); ctx.fillStyle = 'rgba(4,10,22,0.28)'; ctx.fillRect(0, 0, size, size);
      const X = (x) => ((x - x0) / span) * size; const Z = (z) => ((z - z0) / span) * size; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      if (o.line?.length) for (const [w, c, d] of [[8, 'rgba(3,8,20,0.6)', []], [3.2, '#7ce0ff', o.gates ? [] : [10, 8]]]) { ctx.lineWidth = w; ctx.strokeStyle = c; ctx.setLineDash(d); ctx.beginPath(); o.line.forEach((p, i) => (i ? ctx.lineTo(X(p.x), Z(p.z)) : ctx.moveTo(X(p.x), Z(p.z)))); ctx.stroke(); } ctx.setLineDash([]);
      for (const [i, g] of (o.gates ?? []).entries()) { ctx.beginPath(); ctx.arc(X(g.x), Z(g.z), i ? 3.4 : 6, 0, 7); ctx.fillStyle = i ? '#fff' : '#ffb347'; ctx.fill(); }
      ctx.font = '700 13px Inter, system-ui, sans-serif'; ctx.textAlign = 'center';
      for (const s of o.stops ?? []) { const x = X(s.x); const y = Z(s.z); ctx.beginPath(); ctx.arc(x, y, 7, 0, 7); ctx.fillStyle = s.kind === 'end' ? '#ffb347' : s.kind === 'via' ? '#c39bff' : '#7ce0ff'; ctx.fill(); ctx.lineWidth = 2.5; ctx.strokeStyle = '#06101f'; ctx.stroke(); const ty = y < 34 ? y + 24 : y - 14; ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(4,10,22,0.85)'; const tx = Math.max(40, Math.min(size - 40, x)); ctx.strokeText(s.label, tx, ty); ctx.fillStyle = '#fff'; ctx.fillText(s.label, tx, ty); }
      canvas.classList.add('ready');
    }, 30);
  };
  return canvas;
}
