import { Sheet } from './sheet.js';
import { military } from './military.js';

const PAINT = { ...military };

/** Paint the sheet of an aircraft in its livery. */
export function paintSheet(spec, head, size) {
  const s = new Sheet(head, size); const f = PAINT[spec.id];
  if (f) f(s, spec.livery, spec); else { s.base('*', '*', spec.livery.base ?? '#c8ccd0'); s.outlines(); }
  return s.done();
}
