import { getAircraft } from '../aircraft/index.js';
import { economyOf } from '../progress/catalog.js';
import { Rng } from '../util/random.js';
import { buildMap } from '../world/mapBuilder.js';
import { MAPS } from '../world/maps.js';

// The job board: contracts without end, made for the aircraft in the pilot's hangar. Six are open at a time; finishing one
// (or asking for new ones) brings the next. Everything follows from the board number in the save, so nothing else is stored.

export const BOARD_SIZE = 6;
const NOT_FOR_HIRE = new Set(['x15', 'x43', 'shuttle', 'nightfall', 'blackbird']);
const CLIENTS = ['Meridian Air Freight', 'Blue Lantern Tours', 'the Highland Clinic', 'Orchard and Sons', 'the Survey Office', 'Northwind Logistics', 'the harbour authority', 'a film crew', 'Sable Mining', 'the university', 'Tern Island Lodge', 'the postal service'];
const PAX = ['Seats sold out', 'Crew change', 'The late connection', 'Wedding party', 'Company outing', 'Scheduled service']; const CARGO = ['Spare parts', 'Medical supplies', 'Fresh fish', 'Machine tools', 'Overnight parcels', 'Seed stock'];
const FERRY = ['Ferry flight', 'Return to base', 'Handover', 'Check flight']; const TOUR = ['The scenic route', 'Aerial survey', 'Photo flight', 'Sightseers']; const SHORT = ['Tight schedule', 'Against the clock', 'Priority']; const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z) / 1000;
const longest = (a) => Math.max(...a.runways.map((r) => r.length));

/** One job. `n` counts all the jobs this board has ever shown. */
export function makeJob(n, aircraft) {
  const rng = new Rng((n + 11) * 2654435761); const id = rng.pick(aircraft); const spec = getAircraft(id); const eco = economyOf(id); const map = buildMap(rng.pick(Object.keys(MAPS)));
  const ok = map.airports.filter((a) => longest(a) >= spec.minRunway * 1.1); if (ok.length < 2) return null;
  const from = rng.pick(ok); const others = ok.filter((a) => a !== from && dist(a, from) > 6); if (!others.length) return null; const to = rng.pick(others); const client = rng.pick(CLIENTS); const tier = eco.price < 40000 ? 1 : eco.price < 200000 ? 2 : eco.price < 900000 ? 3 : 4;
  const towns = map.cities.filter((c) => c.kind !== 'village' && dist(c, from) > 5 && dist(c, to) > 4 && dist(c, from) + dist(c, to) < dist(from, to) * 1.6 + 10);
  const kinds = [...(eco.role === 'pax' ? ['pax', 'pax', 'time'] : eco.role === 'cargo' ? ['cargo', 'cargo', 'time'] : ['ferry', 'time']), ...(towns.length ? ['tour'] : []), 'precision']; const kind = rng.pick(kinds);
  const sky = rng.pick(['clear', 'clear', 'scattered', 'scattered', 'overcast', 'rain', ...(map.cfg.biome === 'snow' ? ['snow'] : [])]); const weather = rng.pick(['calm', 'breeze', 'breeze', 'crosswind', 'gusty']); const hour = rng.pick([7, 9.5, 11, 13, 15.5, 17.5, 19, 21.5]);
  const o = { hour, sky: sky === 'snow' && map.cfg.biome !== 'snow' ? 'overcast' : sky, weather, goals: [{ type: 'grade', value: rng.chance(0.4) ? 'Smooth' : 'Good' }] }; let title; let brief; let type = 'ferry';
  const load = () => { if (eco.role === 'pax') { o.pax = Math.max(1, Math.round((eco.pax ?? 3) * rng.range(0.55, 0.95))); type = 'pax'; } else if (eco.role === 'cargo') { o.cargoKg = Math.round((eco.cargoKg ?? 500) * rng.range(0.5, 0.95) / 10) * 10; type = 'cargo'; } };
  if (kind === 'pax') { load(); title = rng.pick(PAX); brief = `${o.pax} passengers for ${client}, from ${from.name} to ${to.name}.`; o.goals.push({ type: 'runway' }); } else if (kind === 'cargo') { load(); title = rng.pick(CARGO); brief = `${o.cargoKg} kg for ${client}, wanted in ${to.name} today.`; o.goals.push({ type: 'frugal' }); }
  else if (kind === 'time') { load(); title = rng.pick(SHORT); brief = `${client[0].toUpperCase()}${client.slice(1)} needs this in ${to.name} quickly. Do not hang about.`; o.goals.push({ type: 'time' }); } else if (kind === 'tour') { const v = rng.pick(towns); o.via = [v.name]; title = rng.pick(TOUR); type = 'tour'; brief = `Take ${client} over ${v.name} before landing at ${to.name}.`; o.goals.push({ type: 'runway' }); }
  else if (kind === 'precision') { title = 'Precision landing'; type = 'precision'; brief = `${client[0].toUpperCase()}${client.slice(1)} wants a pilot who can put it exactly where it belongs: ${to.name}, whatever the wind.`; o.goals.push({ type: 'runway' }); if (weather === 'calm') o.weather = 'crosswind'; } else { title = rng.pick(FERRY); brief = `Bring the ${spec.name} from ${from.name} to ${to.name} for ${client}.`; o.goals.push({ type: 'runway' }); }
  return { id: `job:${n}:${id}`, job: n, tier, title, aircraft: id, map: map.id ?? map.cfg.id, from: from.code, to: to.code, kind: type, brief, ...o };
}

/** The jobs on the board now. */
export function boardJobs(save) {
  const owned = save.aircraft.filter((a) => !NOT_FOR_HIRE.has(a)); const first = (save.career.board ?? 0) * BOARD_SIZE; const out = [];
  for (let i = 0; i < BOARD_SIZE; i++) { let j = null; for (let k = 0; k < 6 && !j; k++) j = makeJob(first + i + k * 100003, owned.length ? owned : ['cessna172']); if (j) out.push(j); }
  return out;
}
export function jobById(id) { const [, n, aircraft] = id.split(':'); return makeJob(Number(n), [aircraft]) ?? null; }
