import { AIRCRAFT, getAircraft } from '../aircraft/index.js';
import { dailySeed } from '../modes/emergency.js';
import { EVENT_KINDS, recordOf } from '../modes/events.js';
import { MISSIONS } from '../modes/missions.js';
import { rankOf } from '../progress/rank.js';
import { MAPS, MAP_LIST } from '../world/maps.js';
import { artStyle, artUrl } from './art.js';
import { h } from './dom.js';
import { medalIcon } from './medals.js';
import { icon, logoMark } from './icons.js';
import { createPilotBar } from './pilotBar.js';

export const VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev';

// The title screen. The 3D scene behind it (an aircraft above a sea of clouds at sunset) is drawn by
// the stage; this is the glass menu on top of it.

/** One event a day, the same for everyone: a race, a landing or a speed run. */
export function dailyEvent() {
  const n = Math.floor(Date.now() / 86400000); const kind = ['race', 'landing', 'race', 'speed', 'landing'][n % 5]; const list = EVENT_KINDS[kind].list; return { kind, def: list[(n * 7 + 3) % list.length] };
}

export function createMainMenu({ saves, stage, onEvent, onStart, onContinue, onSettings, onControls, onAbout, onFullscreen, onPilots }) {
  const contSub = h('span.mm-sub');
  const cont = h('button.mm-item.mm-continue', { type: 'button', onclick: onContinue, hidden: true },
    icon('user', 22), h('span.mm-text', h('span.mm-label', 'Continue'), contSub), icon('chevR', 18));
  const pilot = createPilotBar(saves, { onClick: onPilots });
  const item = (ico, label, sub, onclick) => h('button.mm-item', { type: 'button', onclick },
    icon(ico, 22), h('span.mm-text', h('span.mm-label', label), sub ? h('span.mm-sub', sub) : null), icon('chevR', 18));

  const capName = h('strong.mm-cap-name');
  const capMeta = h('span.mm-cap-meta');
  const showing = h('div.mm-showing',
    h('button.mm-cap-btn', { type: 'button', 'aria-label': 'Previous aircraft', onclick: () => stage?.menu.next(-1) }, icon('chevL', 18)),
    h('div.mm-cap', h('span.mm-cap-kicker', 'Now flying'), capName, capMeta),
    h('button.mm-cap-btn', { type: 'button', 'aria-label': 'Next aircraft', onclick: () => stage?.menu.next(1) }, icon('chevR', 18)));
  stage?.menu.onCaption((c) => { capName.textContent = c.name; capMeta.textContent = c.maker; });

  const daily = h('button.mm-daily', { type: 'button', onclick: () => { const d = dailyEvent(); onEvent(d.kind, d.def.id); } });
  const missionsTotal = MISSIONS.length + Object.values(EVENT_KINDS).reduce((n, k) => n + k.list.length, 0);
  const el = h('section.menu-screen',
    h('header.mm-top',
      h('div.mm-brand', logoMark(46), h('div.mm-brand-text', h('h1', 'FLIGHT', h('span', ' SIM')), h('p.tagline', 'Fly anything. Land everywhere.'))),
      pilot),
    h('div.mm-body',
      h('nav.mm-nav', { 'aria-label': 'Main menu' },
        h('button.mm-play', { type: 'button', onclick: onStart, autofocus: true },
          h('span.mm-play-ico', icon('play', 26)),
          h('span.mm-play-text', h('span.mm-play-label', 'Play'), h('span.mm-play-sub', 'Nine modes, from first lesson to Mach 10')),
          h('span.mm-play-arrow', icon('arrowR', 24))),
        cont, daily,
        h('div.mm-group',
          item('settings', 'Settings', 'Graphics, audio, game systems', onSettings),
          item('gamepad', 'Controls', 'Keyboard, controller and touch', onControls),
          item('book', 'How to play', 'Basics, tips and credits', onAbout)),
      ),
      h('ul.mm-facts', h('li', h('strong', String(AIRCRAFT.length)), ' aircraft'), h('li', h('strong', String(MAP_LIST.length)), ' maps'), h('li', h('strong', String(missionsTotal)), ' missions and events')),
    ),
    h('footer.mm-foot',
      h('button.mm-icon-btn', { type: 'button', onclick: onFullscreen, 'aria-label': 'Toggle fullscreen', title: 'Fullscreen' }, icon('fullscreen', 18)),
      h('span.build-note', `v${VERSION}`)),
    showing,
  );
  el.refresh = () => {
    const s = saves.active;
    cont.hidden = !s;
    if (s) { const next = MISSIONS.find((m) => !s.career.completed[m.id]); contSub.textContent = next ? `Career: ${next.title}` : `${s.name} · ${rankOf(s).name}`; }
    const d = dailyEvent(); const r = recordOf(saves, d.kind, d.def.id); const text = EVENT_KINDS[d.kind].textOf?.(d.def) ?? EVENT_KINDS[d.kind].text;
    daily.replaceChildren(h('span.mm-daily-art', { style: artStyle(`mode_${d.kind}`) }), h('span.mm-text', h('span.mm-daily-kicker', "Today's challenge"), h('span.mm-label', d.def.title), h('span.mm-sub', r?.value != null ? `Your best: ${text(r.value)}` : `${getAircraft(d.def.aircraft).name}`)), medalIcon(r?.medal ?? 0, 34));
    pilot.hidden = !s;
  };
  saves.on('change', el.refresh);
  saves.on('money', el.refresh);
  el.refresh();
  return el;
}

const TIPS = [
  'Gear down, flaps set, 3° glide. The approach guide (F8) draws the path to the runway for you.',
  'Press J to cycle flight assist. Light keeps the aircraft calm. Off is pure stick and rudder.',
  'The autopilot (Backslash) flies headings, heights, routes and full landings.',
  'Fighters command g, not pitch angle: let go of the stick and they hold their flight path.',
  'Smooth touchdowns pay the best fares. Under 150 ft/min is a butter landing.',
  'Press M for the chart. Click to drop waypoints, then let the autopilot fly the route.',
  'Time compression (+ and −) makes long legs short. It slows itself down near trouble.',
  'F10 swaps the slim HUD for the full instrument panel of the aircraft.',
  'In a race, look at the gate after the next one. The one in front is already decided.',
  'Speed is life, height is life insurance. Trade one for the other before you need it.',
  'Too fast on final? Level off for a moment before you pull the power. Drag does the rest.',
  'Keys 2 to 7 work the special systems of the aircraft you are in.',
];

export function createLoadingScreen() {
  const bar = h('div.progress-fill'); const label = h('p.loading-label', 'Loading…'); const pct = h('span.loading-pct', '0%'); const tip = h('p.loading-tip');
  const art = h('div.ld-art'); const kicker = h('span.ld-kicker'); const title = h('h2.ld-title', 'Preparing flight'); const meta = h('p.ld-meta');
  let tipTimer = 0; let tipIndex = Math.floor(Math.random() * TIPS.length);
  const nextTip = () => { tip.textContent = TIPS[tipIndex++ % TIPS.length]; tip.classList.remove('in'); void tip.offsetWidth; tip.classList.add('in'); };
  const el = h('section.loading-screen', art, h('div.ld-shade'), h('div.ld-brand', logoMark(34), h('span', 'FLIGHT SIM')),
    h('div.ld-foot', h('div.ld-copy', kicker, title, meta), h('div.ld-tip', h('span.tip-kicker', 'Tip'), tip), h('div.progress', bar), h('div.loading-row', label, pct)));
  nextTip();
  /** What is being loaded: { mapId, title, kicker, meta }. */
  el.describe = (o) => { art.style.backgroundImage = `url("${artUrl(`map_${o.mapId}`)}")`; kicker.textContent = o.kicker ?? MAPS[o.mapId]?.name ?? ''; title.textContent = o.title ?? 'Preparing flight'; meta.textContent = o.meta ?? ''; };
  el.setProgress = (fraction, text) => {
    bar.style.transform = `scaleX(${fraction})`; pct.textContent = `${Math.round(fraction * 100)}%`; label.textContent = text;
    if (!tipTimer) tipTimer = setInterval(() => { if (!el.isConnected || !el.classList.contains('active')) { clearInterval(tipTimer); tipTimer = 0; return; } nextTip(); }, 5200);
  };
  return el;
}

export function createPauseMenu({ onResume, onReplay, onChart, onRestart, onSettings, onControls, onQuit, status }) {
  const context = h('p.pause-context'); const row = (ico, text, onclick, cls = '') => { const span = h('span', text); const b = h(`button.ps-item${cls}`, { type: 'button', onclick }, icon(ico, 20), span); b.label = span; return b; };
  const resume = row('play', 'Resume', onResume, '.primary'); const restart = row('replay', 'Restart flight', onRestart); const quit = row('exit', 'Quit to menu', onQuit, '.danger');
  const facts = h('dl.ps-facts'); const goals = h('ul.ps-goals'); const name = h('h3'); const place = h('p');
  const el = h('section.pause-screen', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Paused' },
    h('div.ps-side', h('div.ps-head', h('span.fs-kicker', 'Paused'), h('h2', 'Flight on hold'), context),
      h('nav.ps-menu', resume, row('map', 'Chart', onChart), row('clock', 'Watch replay', onReplay), restart, row('settings', 'Settings', onSettings), row('gamepad', 'Controls', onControls), quit)),
    h('div.ps-card', name, place, facts, goals));
  /** Describe the game mode in progress (or clear it with no arguments). */
  el.setContext = (text = '', restartLabel = 'Restart flight', quitLabel = 'Quit to menu') => { context.textContent = text; context.hidden = !text; restart.label.textContent = restartLabel; quit.label.textContent = quitLabel; };
  el.onShow = () => {
    const s = status?.(); el.querySelector('.ps-card').hidden = !s; resume.focus({ preventScroll: true }); if (!s) return; name.textContent = s.name; place.textContent = s.place;
    facts.replaceChildren(...s.facts.flatMap(([k, v]) => [h('div', h('dt', k), h('dd', v))])); goals.replaceChildren(...(s.goals ?? []).slice(0, 7).map((g) => h(`li${g.done ? '.done' : ''}${g.failed ? '.failed' : ''}`, g.text))); goals.hidden = !s.goals?.length;
  };
  el.setContext();
  return el;
}
