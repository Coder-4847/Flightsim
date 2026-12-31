// Medals: a ribbon and a disc in bronze, silver, gold, or the blue-white star of an ace.
const TONES = [['#33415c', '#1e2940', '#51607d'], ['#f0b48a', '#9a5a30', '#ffe0c8'], ['#f2f6fc', '#8f9db3', '#ffffff'], ['#ffe08a', '#c98a14', '#fff6d2'], ['#9fe8ff', '#2f7bff', '#ffffff']]; let n = 0;
export function medalIcon(medal = 0, size = 28) {
  const el = document.createElement('span'); el.className = `medal m${medal}`; const [a, b, c] = TONES[medal] ?? TONES[0]; const id = `md${n++}`; const star = medal === 4;
  el.innerHTML = `<svg viewBox="0 0 32 32" width="${size}" height="${size}" aria-hidden="true"><defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs>
    ${medal ? `<path d="M9 2h6l3 9h-6zM23 2h-6l-3 9h6z" fill="${b}" opacity=".75"/>` : ''}<circle cx="16" cy="19" r="10.5" fill="${medal ? `url(#${id})` : 'none'}" stroke="${medal ? c : a}" stroke-width="1.3" ${medal ? '' : 'stroke-dasharray="3 3"'}/>
    ${medal ? `<path d="${star ? 'm16 11.2 2.3 4.9 5.3.6-3.9 3.7 1 5.3-4.7-2.6-4.7 2.6 1-5.3-3.9-3.7 5.3-.6z' : 'm16 13.4 1.7 3.6 3.9.5-2.9 2.7.8 3.9-3.5-1.9-3.5 1.9.8-3.9-2.9-2.7 3.9-.5z'}" fill="${c}" opacity="${star ? 1 : 0.85}"/>` : ''}</svg>`;
  return el;
}
