import { h } from './dom.js';
// Pictures taken in the game itself (public/ui), used behind the menus.
export const artUrl = (name) => `${import.meta.env?.BASE_URL ?? './'}ui/${name}.webp`;
export const artStyle = (name) => `background-image:url("${artUrl(name)}")`;

/** The heading every full-screen menu shares: a back button, the title, and what belongs on the right. */
export function screenHead({ kicker, title, sub, onBack, right = [] }) {
  const titleEl = h('h2', title); const subEl = h('p', sub ?? '');
  const el = h('header.fs-head', h('button.fs-back', { type: 'button', onclick: onBack, 'aria-label': 'Back', dataset: { back: '1' } }, h('span', '‹')), h('div.fs-title', h('span.fs-kicker', kicker), titleEl, subEl), h('div.fs-right', right));
  el.setSub = (t) => { subEl.textContent = t; }; return el;
}
