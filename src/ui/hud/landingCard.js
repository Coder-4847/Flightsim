import { h } from '../dom.js';

// The report after a landing: score and stars, what cost points, the approach seen from the side and from
// above, and the touchdown point on the runway. It never blocks the flight and goes away by itself.

const W = 300;

function drawPath(ctx, r) {
  const H = 150; const mid = 104; ctx.clearRect(0, 0, W, H); ctx.font = '10px sans-serif'; ctx.textBaseline = 'alphabetic';
  const trace = r.trace; const far = Math.max(1500, Math.min(9500, trace[0]?.d ?? 3000)); const tall = Math.max(320, (far * 0.0524 + 12) * 3.28 * 1.35, ...trace.map((p) => p.h * 1.05));
  const X = (d) => 8 + (1 - d / far) * (W - 46); const Y = (ft) => mid - 14 - (ft / tall) * (mid - 28);
  // Side view: the band is half a degree either side of 3 degrees.
  ctx.fillStyle = 'rgba(98, 230, 180, 0.16)'; ctx.beginPath(); ctx.moveTo(X(far), Y((far * Math.tan(0.0611) + 12) * 3.28)); ctx.lineTo(X(0), Y(39)); ctx.lineTo(X(0), Y(26)); ctx.lineTo(X(far), Y((far * Math.tan(0.0436) + 12) * 3.28)); ctx.fill();
  ctx.strokeStyle = '#5d6b7d'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(8, Y(0)); ctx.lineTo(W - 4, Y(0)); ctx.stroke();
  ctx.strokeStyle = '#e8f0fb'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(X(0), Y(0)); ctx.lineTo(W - 6, Y(0)); ctx.stroke();
  const line = (f) => { ctx.strokeStyle = '#3cc0ff'; ctx.lineWidth = 2; ctx.beginPath(); trace.forEach((p, i) => { if (i) ctx.lineTo(...f(p)); else ctx.moveTo(...f(p)); }); ctx.stroke(); };
  if (trace.length > 1) line((p) => [X(p.d), Y(p.h)]);
  ctx.fillStyle = '#8fa3bf'; ctx.fillText('Height', 8, 11); ctx.fillText(`${(far / 1852).toFixed(1)} NM`, 8, mid - 2);
  // From above: the centreline and the track.
  const z = mid + 26; const across = Math.max(120, ...trace.map((p) => Math.abs(p.x) * 1.1)); ctx.strokeStyle = '#5d6b7d'; ctx.lineWidth = 1; ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.moveTo(8, z); ctx.lineTo(X(0), z); ctx.stroke(); ctx.setLineDash([]);
  ctx.strokeStyle = '#e8f0fb'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(X(0), z); ctx.lineTo(W - 6, z); ctx.stroke();
  if (trace.length > 1) line((p) => [X(p.d), z + (p.x / across) * 16]);
  ctx.fillStyle = '#8fa3bf'; ctx.fillText('Track', 8, z - 10);
}

function drawRunway(ctx, r) {
  const H = 58; ctx.clearRect(0, 0, W, H); if (!r.runway) return; const L = Math.min(r.runway.length, 1500); const k = (W - 20) / L; const w = 34; const y0 = 12; const mid = y0 + w / 2; const half = r.runway.width / 2;
  ctx.fillStyle = '#23272e'; ctx.fillRect(10, y0, W - 20, w); ctx.fillStyle = 'rgba(98, 230, 180, 0.28)'; ctx.fillRect(10 + 120 * k, y0, 500 * k, w);
  ctx.fillStyle = '#cfd6df'; for (let i = 0; i < 6; i++) ctx.fillRect(13, y0 + 3 + i * 5, 12, 2.5); for (let x = 60; x < W - 20; x += 22) ctx.fillRect(x, mid - 0.8, 12, 1.6);
  const x = Math.max(4, Math.min(W - 6, 10 + r.along * k)); const y = mid + Math.max(-1.2, Math.min(1.2, r.lateral / half)) * (w / 2);
  ctx.strokeStyle = '#ffb347'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, 5, 0, 7); ctx.moveTo(x - 9, y); ctx.lineTo(x + 9, y); ctx.moveTo(x, y - 9); ctx.lineTo(x, y + 9); ctx.stroke();
  ctx.fillStyle = '#8fa3bf'; ctx.font = '10px sans-serif'; ctx.fillText('Touchdown', 10, 9); ctx.textAlign = 'right'; ctx.fillText(`${Math.round(L)} m`, W - 10, 9); ctx.textAlign = 'left';
}

export function createLandingCard({ onReplay }) {
  const stars = h('div.lr-stars'); const title = h('div.lr-title'); const score = h('div.lr-score'); const where = h('div.lr-where'); const rows = h('div.lr-rows'); const facts = h('div.lr-facts');
  const dpr = Math.min(2, window.devicePixelRatio || 1); const cv = (hh) => { const c = h('canvas', { width: W * dpr, height: hh * dpr }); c.style.width = `${W}px`; c.style.height = `${hh}px`; const x = c.getContext('2d'); x.scale(dpr, dpr); return [c, x]; };
  const [path, pctx] = cv(150); const [rw, rctx] = cv(58);
  let report = null; let timer = 0;
  const close = () => { clearTimeout(timer); el.classList.remove('show'); el.hidden = true; };
  const replay = h('button.hbtn', { type: 'button', onclick: () => { const at = report?.replayAt; close(); onReplay(at); } }, 'Watch replay');
  const el = h('div.landing-card', { hidden: true, role: 'status', 'aria-label': 'Landing report' }, h('div.lr-head', score, h('div', title, stars, where, h('div.lr-actions', replay)), h('button.hbtn.lr-x', { type: 'button', onclick: close, 'aria-label': 'Close' }, '×')), path, rw, rows, facts);
  el.addEventListener('pointerenter', () => clearTimeout(timer)); el.addEventListener('pointerleave', () => { timer = setTimeout(close, 6000); });
  el.close = close;
  el.show = (r, canReplay) => {
    report = r; el.dataset.tone = r.score >= 72 ? 'good' : r.score >= 45 ? 'ok' : 'bad';
    score.textContent = String(r.score); title.textContent = r.title; stars.textContent = '★'.repeat(r.stars) + '☆'.repeat(5 - r.stars);
    where.textContent = `${r.airport && r.runway ? `${r.airport.code} runway ${r.end.id}` : 'Off airport'}${r.touchAndGo ? ' · touch and go' : ''}${r.record ? ' · personal best' : r.previousBest ? ` · best ${Math.max(r.previousBest, r.score)}` : ''}`;
    rows.replaceChildren(...r.parts.map((p) => h('div.lr-row', h('span', p.label), h('span.lr-v', p.value), h('span.lr-c', { dataset: { bad: p.cost > 0 ? '1' : '0' } }, p.cost ? `−${p.cost}` : '✓'))), ...(r.bonus ? [h('div.lr-row', h('span', 'Crosswind bonus'), h('span.lr-v', `${Math.round(Math.abs(r.cross))} kt`), h('span.lr-c', { dataset: { bad: '0' } }, `+${r.bonus}`))] : []));
    const wind = Math.hypot(r.cross, r.head) < 2 ? 'wind calm' : `wind ${Math.round(Math.abs(r.cross))} kt from ${r.cross > 0 ? 'the right' : 'the left'}, ${Math.round(Math.abs(r.head))} kt ${r.head >= 0 ? 'head' : 'tail'}`;
    facts.textContent = `${r.g.toFixed(1)} g on the gear · ${wind}${r.roll ? ` · stopped in ${Math.round(r.roll)} m` : ''}`;
    drawPath(pctx, r); path.hidden = r.trace.length < 4; drawRunway(rctx, r); rw.hidden = !r.runway; replay.hidden = !canReplay;
    el.hidden = false; void el.offsetWidth; el.classList.add('show'); clearTimeout(timer); timer = setTimeout(close, 16000);
  };
  return el;
}
