import * as THREE from 'three';
import { prettyKey } from '../../storage/keybinds.js';
import { h } from '../dom.js';
import { medalIcon } from '../medals.js';

// What an event, a mission or a waypoint puts on the screen: the banner with the clock, the target and the progress (or
// the instruction of the flying lesson), the big messages, and the marker over the next gate or destination, which
// becomes an arrow at the edge when the target is out of view.

const _p = new THREE.Vector3(); const _v = new THREE.Vector3();
const distText = (d) => (d < 1000 ? `${Math.round(d / 10) * 10} m` : `${(d / 1000).toFixed(d < 10000 ? 1 : 0)} km`);

export function createChallengeHud(hud, bindings) {
  const kicker = h('div.ch-kicker'); const big = h('div.ch-big'); const delta = h('span.ch-delta'); const sub = h('div.ch-sub'); const target = h('div.ch-target'); const say = h('div.ch-say'); const keys = h('div.ch-keys'); const fill = h('i'); const bar = h('div.ch-bar', fill);
  const banner = h('div.ch-banner', { hidden: true }, kicker, h('div.ch-main', big, delta), say, keys, h('div.ch-row', sub, target), bar);
  const flash = h('div.ch-flash', { 'aria-live': 'polite' }, h('b'), h('span')); let flashTimer = 0; let sig = '';
  const mkLabel = h('b'); const mkDist = h('span'); const mkArrow = h('i.mk-arrow'); const marker = h('div.ch-marker', { hidden: true, 'aria-hidden': 'true' }, h('i.mk-dot'), mkArrow, h('div.mk-text', mkLabel, mkDist));
  const el = h('div.challenge-hud', banner, flash, marker);
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => hud.root?.style.setProperty('--banner-h', banner.hidden ? '0px' : `${banner.offsetHeight + 8}px`)).observe(banner);

  const keyText = (action) => { const b = bindings.get(action, 'keyboard')?.[0]; return b ? prettyKey(b) : action; };

  function flashText({ text, tone = 'info', sub: line = '' }) {
    if (!text) return; flash.children[0].textContent = text; flash.children[1].textContent = line; flash.dataset.tone = tone; flash.classList.remove('show'); void flash.offsetWidth; flash.classList.add('show');
    clearTimeout(flashTimer); flashTimer = setTimeout(() => flash.classList.remove('show'), 1500 + Math.min(1500, line.length * 30));
  }

  function update() {
    const d = hud.runner?.hud() ?? null; const show = !!d && !!d.kicker; if (banner.hidden === show) banner.hidden = !show; hud.objectiveData = d?.marker ?? hud.runner?.mode?.marker?.() ?? null;
    if (!show) { if (!d) hud.root?.style.setProperty('--banner-h', '0px'); return; }
    big.textContent = d.big ?? ''; big.hidden = d.big == null; fill.style.transform = `scaleX(${Math.max(0, Math.min(1, d.progress ?? 0))})`; bar.hidden = d.progress == null; banner.classList.toggle('holding', !!d.holding);
    const s = JSON.stringify([d.kicker, d.sub, d.say, d.keys, d.target, d.delta]); if (s === sig) return; sig = s;
    kicker.textContent = d.kicker; sub.textContent = d.sub ?? ''; say.textContent = d.say ?? ''; say.hidden = !d.say; banner.classList.toggle('lesson', !!d.say);
    keys.hidden = !d.keys?.length; keys.replaceChildren(...(d.keys ?? []).map((k) => h('kbd', keyText(k)))); delta.hidden = !d.delta; if (d.delta) { delta.textContent = d.delta.text; delta.classList.toggle('good', d.delta.good); }
    target.hidden = !d.target; if (d.target) target.replaceChildren(medalIcon(Math.max(1, d.target.medal), 18), h('span', d.target.text)); if (d.target) target.classList.toggle('lost', !d.target.medal);
    sub.parentElement.hidden = !d.sub && !d.target;
  }

  /** The marker follows the camera, so it moves with every picture. */
  function frame(camera) {
    const m = hud.model; let o = hud.objective?.(); if (!o || !m || m.crashed || hud.settings.get('hud_marker') === false || hud.panels.hidden || hud.session?.replaying) { marker.hidden = true; return; }
    const dist = Math.hypot(o.x - m.pos.x, o.z - m.pos.z, o.y - m.pos.y); const w = window.innerWidth; const ht = window.innerHeight; if (o.kind !== 'gate' && dist < 700) { marker.hidden = true; return; }
    _p.set(o.x, o.y, o.z); _v.copy(_p).applyMatrix4(camera.matrixWorldInverse); const behind = _v.z > -1; _p.project(camera); let x = _p.x; let y = _p.y; if (behind) { x = -x; y = -y; }
    const ex = 1 - 74 / (w / 2); const ey = 1 - 120 / (ht / 2); const out = behind || Math.abs(x) > ex || Math.abs(y) > ey;
    if (out) { const k = Math.max(Math.abs(x) / ex, Math.abs(y) / ey, 1e-3); x /= k; y /= k; if (behind) y = Math.min(y, -0.2); }
    marker.hidden = false; marker.classList.toggle('out', out); marker.dataset.kind = o.kind ?? 'point'; marker.style.transform = `translate(${((x + 1) / 2) * w}px, ${((1 - y) / 2) * ht}px)`; if (out) mkArrow.style.transform = `rotate(${Math.atan2(x * w, y * ht)}rad) translateY(-22px)`;
    mkLabel.textContent = o.label ?? ''; mkDist.textContent = distText(dist);
  }
  return { el, update, frame, flash: flashText, reset: () => { sig = ''; flash.classList.remove('show'); } };
}
