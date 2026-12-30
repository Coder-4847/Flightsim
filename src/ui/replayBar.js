import { h } from './dom.js';

// The controls of the replay: timeline with the interesting moments marked, speed, cameras, and the way out.

const RATES = [0.25, 0.5, 1, 2, 4];
const CAMERAS = [['auto', 'Director'], ['chase', 'Chase'], ['flyby', 'Fly-by'], ['wing', 'Wing'], ['landing', 'Runway'], ['cinematic', 'Orbit'], ['tower', 'Tower']];
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export function createReplayBar({ getSession, onExit }) {
  const r = () => getSession().replay;
  const play = h('button.hbtn.rp-play', { type: 'button', onclick: () => toggle(), 'aria-label': 'Play or pause' }, '❚❚');
  const time = h('span.rp-time'); const marks = h('div.rp-marks');
  const slider = h('input.rp-slider', { type: 'range', min: 0, max: 1000, step: 1, value: 0, 'aria-label': 'Replay position' });
  const rates = RATES.map((x) => h('button.hbtn', { type: 'button', onclick: () => { r().rate = x; paint(); } }, `${x}×`));
  const cams = CAMERAS.map(([id, label]) => h('button.hbtn', { type: 'button', onclick: () => { getSession().setReplayCamera(id); paint(); } }, label));
  const el = h('div.replay-bar', { hidden: true, role: 'region', 'aria-label': 'Replay' },
    h('div.rp-row', h('span.rp-tag', 'REPLAY'), play, h('div.rp-track', slider, marks), time),
    h('div.rp-row.rp-tools', h('div.rp-group', ...rates), h('div.rp-group', ...cams), h('button.hbtn.rp-exit', { type: 'button', onclick: () => onExit() }, 'Exit replay  (Esc)')));
  // Clicks must not leave the focus on a button, or the space bar would press it again.
  el.addEventListener('mousedown', (e) => { if (e.target !== slider) e.preventDefault(); });
  let dragging = false;
  const seek = () => { const x = r(); x.seek(x.start + (Number(slider.value) / 1000) * x.length); };
  slider.addEventListener('input', () => { dragging = true; seek(); }); slider.addEventListener('change', () => { dragging = false; slider.blur(); });
  const toggle = () => { const x = r(); if (x.over) { x.seek(x.start); x.paused = false; } else x.paused = !x.paused; paint(); };
  const paint = () => {
    const x = r(); if (!x?.playing) return; play.textContent = x.over ? '↻' : x.paused ? '▶' : '❚❚';
    rates.forEach((b, i) => b.classList.toggle('on', x.rate === RATES[i])); const c = getSession().replayCam; cams.forEach((b, i) => b.classList.toggle('on', CAMERAS[i][0] === c));
  };
  window.addEventListener('keydown', (e) => {
    if (el.hidden || !r()?.playing) return; const x = r(); let used = true;
    if (e.code === 'Space') toggle(); else if (e.code === 'ArrowLeft') x.seek(x.t - 5); else if (e.code === 'ArrowRight') x.seek(x.t + 5); else if (e.code === 'Home') x.seek(x.start);
    else if (e.code === 'ArrowUp' || e.code === 'ArrowDown') { const i = RATES.indexOf(x.rate) + (e.code === 'ArrowUp' ? 1 : -1); x.rate = RATES[Math.max(0, Math.min(RATES.length - 1, i))]; paint(); }
    else if (e.code === 'KeyC') { const s = getSession(); const i = CAMERAS.findIndex((c) => c[0] === s.replayCam); s.setReplayCamera(CAMERAS[(i + 1) % CAMERAS.length][0]); paint(); }
    else if (e.code === 'Escape' || e.code === 'F1' || e.code === 'KeyP') { if (!e.repeat) onExit(); } else used = false;
    if (used) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);
  el.open = () => { el.hidden = false; const x = r(); marks.replaceChildren(...x.marks().map((m) => { const d = h('i', { dataset: { kind: m.kind }, title: m.kind }); d.style.left = `${((m.t - x.start) / Math.max(0.1, x.length)) * 100}%`; return d; })); paint(); el.update(); };
  el.close = () => { el.hidden = true; };
  let was = null;
  el.update = () => { const x = r(); if (el.hidden || !x?.playing) return; if (!dragging) slider.value = String(Math.round(((x.t - x.start) / Math.max(0.1, x.length)) * 1000)); time.textContent = `${clock(x.t - x.start)} / ${clock(x.length)}`; if (was !== x.over) { was = x.over; paint(); } };
  return el;
}
