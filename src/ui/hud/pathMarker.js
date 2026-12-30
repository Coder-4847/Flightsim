import * as THREE from 'three';
import { h } from '../dom.js';

// The flight path marker: a small circle with wings, drawn on the screen over the point the aircraft is heading for.
// Put it on the touchdown zone and the landing takes care of itself.

const _p = new THREE.Vector3();

export function createPathMarker() {
  const el = h('div.path-marker', { hidden: true, 'aria-hidden': 'true' });
  el.innerHTML = '<svg viewBox="0 0 34 34" fill="none" stroke="currentColor" stroke-width="2"><circle cx="17" cy="17" r="6"/><path d="M11 17H2M23 17h9M17 11V5"/></svg>';
  el.update = (model, guide, settings, camera) => {
    const mode = settings.get('aid_vector'); const v = model.vel; const speed = v.length();
    const near = guide && guide.distM < 9000 && guide.headingDiff < 60 && v.y < 2;
    if (mode === 'off' || model.crashed || model.gear.weightOnWheels || speed < 25 || (mode === 'landing' && !near)) { el.hidden = true; return; }
    // As far ahead as the ground is; in level flight a point well ahead.
    const ground = guide ? guide.airport.elevation : model.world.groundHeight(model.pos.x, model.pos.z);
    const t = v.y < -0.5 ? Math.min((model.pos.y - ground) / -v.y, 4000 / speed) : 4000 / speed;
    _p.copy(model.pos).addScaledVector(v, Math.max(t, 0.5)).project(camera);
    if (_p.z > 1 || Math.abs(_p.x) > 1 || Math.abs(_p.y) > 1) { el.hidden = true; return; }
    el.hidden = false;
    el.dataset.tone = near && (Math.abs(guide.gsDots) > 1.5 || Math.abs(guide.locDots) > 1.5) ? 'warn' : 'ok';
    el.style.transform = `translate(${((_p.x + 1) / 2) * window.innerWidth}px, ${((1 - _p.y) / 2) * window.innerHeight}px)`;
  };
  return el;
}
