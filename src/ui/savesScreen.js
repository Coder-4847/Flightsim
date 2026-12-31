import { artStyle, screenHead } from './art.js';
import { eventMedals, rankOf } from '../progress/rank.js';
import { h } from './dom.js';
import { medalIcon } from './medals.js';
import { credits } from './pilotBar.js';
import { SLOT_COUNT } from '../progress/saves.js';

// Pilots and saves: three slots, each can be created, selected, renamed, exported to a JSON file,
// imported from one, or deleted.

function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function createSavesScreen({ saves, onBack, onPicked }) {
  const list = h('div.slot-list');
  const notice = h('p.notice');
  const storageWarn = h('p.help.warn', { hidden: true }, 'This browser is not letting the game store data (private window or blocked site data). Pilots work for this session only: use Export to keep one.');
  const fileInput = h('input', { type: 'file', accept: 'application/json,.json', hidden: true });
  let importSlot = 0;
  let confirmDelete = 0;
  let editing = 0;

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    try {
      saves.importJSON(importSlot, await file.text());
      notice.textContent = `Imported into slot ${importSlot}.`;
    } catch (err) {
      notice.textContent = err.message;
    }
    paint();
  });

  function slotCard(info) {
    const { slot, save, active } = info;
    if (!save) {
      const name = h('input', { type: 'text', maxLength: 24, placeholder: `Pilot ${slot}`, 'aria-label': `Name for pilot ${slot}` });
      return h('div.slot-card.empty', { dataset: { slot } },
        h('div.slot-head', h('strong', `Slot ${slot}`), h('span.muted', 'Empty')),
        h('div.slot-actions', name,
          h('button.btn.small.primary', { onclick: () => { saves.create(slot, name.value.trim() || `Pilot ${slot}`); notice.textContent = ''; paint(); onPicked?.(); } }, 'New pilot'),
          h('button.btn.small', { onclick: () => { importSlot = slot; fileInput.click(); } }, 'Import…')));
    }
    const done = Object.keys(save.career.completed).length;
    const stats = [
      credits(save.money), `${save.aircraft.length} aircraft`, `${done} career missions`, `${save.stats.flights} flights`,
      `${save.stats.distanceKm.toFixed(0)} km`, `${save.stats.airborneHours.toFixed(1)} h airborne`,
    ];
    const rank = rankOf(save); const medals = eventMedals(save);
    const rename = editing === slot
      ? h('input', { type: 'text', value: save.name, maxLength: 24, 'aria-label': 'Pilot name', onkeydown: (e) => { if (e.key === 'Enter') { saves.rename(slot, e.target.value); editing = 0; paint(); } } })
      : h('strong', save.name);
    return h('div.slot-card' + (active ? '.active' : ''), { dataset: { slot } },
      h('div.slot-head', h('span.slot-no', `Slot ${slot}`), rename, active && h('span.slot-flag', 'In use')),
      h('div.slot-rank', h('b', rank.name), h('div.slot-xp', h('i', { style: `width:${Math.round(rank.progress * 100)}%` })), h('span', rank.next ? `${rank.xp} / ${rank.next.at} points to ${rank.next.name}` : `${rank.xp} points`)),
      h('div.slot-medals', [4, 3, 2, 1].map((m) => h('span', medalIcon(m, 22), String(medals[m])))),
      h('div.slot-stats', stats.map((s) => h('span', s))),
      h('div.slot-actions',
        h('button.btn.small' + (active ? '' : '.primary'), { onclick: () => { saves.activate(slot); notice.textContent = ''; paint(); onPicked?.(); } }, active ? 'Continue' : 'Use this pilot'),
        h('button.btn.small', { onclick: () => { if (editing === slot) { const input = list.querySelector(`[data-slot="${slot}"] input`); saves.rename(slot, input.value); editing = 0; } else editing = slot; paint(); } }, editing === slot ? 'Save name' : 'Rename'),
        h('button.btn.small', { onclick: () => { download(`flightsim-${save.name.replace(/\W+/g, '-').toLowerCase() || 'pilot'}-slot${slot}.json`, saves.exportJSON(slot)); notice.textContent = 'Save exported.'; } }, 'Export'),
        h('button.btn.small', { onclick: () => { importSlot = slot; fileInput.click(); } }, 'Import…'),
        h('button.btn.small.danger' + (confirmDelete === slot ? '.armed' : ''), { onclick: () => { if (confirmDelete === slot) { saves.delete(slot); confirmDelete = 0; notice.textContent = 'Pilot deleted.'; } else { confirmDelete = slot; } paint(); } },
          confirmDelete === slot ? 'Really delete?' : 'Delete')));
  }

  function paint() {
    storageWarn.hidden = !saves.storageFailed;
    list.replaceChildren(...saves.list().map(slotCard));
  }

  const el = h('section.fs-screen', h('div.fs-art', { style: artStyle('hero') }),
    h('div.fs-wrap',
      screenHead({ kicker: 'Profile', title: 'Pilots', sub: `${SLOT_COUNT} pilots are kept in this browser. Export one to back it up or move it to another device.`, onBack, right: [] }),
      h('div.select-body',
        h('p.help', 'The game saves after every landing and mission, when you pause and when you buy something.'),
        storageWarn, list, notice, fileInput),
    ),
  );
  el.refresh = () => { confirmDelete = 0; editing = 0; notice.textContent = ''; paint(); };
  saves.on('change', paint);
  paint();
  return el;
}
