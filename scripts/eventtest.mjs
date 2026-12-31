// Headless flights of the events: node scripts/eventtest.mjs [race|landing|speed|school] [id]
// A simple pilot flies every race through all its gates, lands every challenge, sets every record run and passes every
// lesson, so nothing in the lists is impossible; the medal limits are checked against what it manages.
const mem = new Map();
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k), clear: () => mem.clear() };
const THREE = await import('three');
const { getAircraft } = await import('../src/aircraft/index.js');
const { FlightModel } = await import('../src/flight/flightModel.js');
const { SimWorld } = await import('../src/flight/world.js');
const { buildMap } = await import('../src/world/mapBuilder.js');
const { startPoint } = await import('../src/game/startPoints.js');
const { Autopilot } = await import('../src/flight/autopilot.js');
const { LandingRecorder } = await import('../src/game/landingReport.js');
const { FailureManager } = await import('../src/game/failures.js');
const { ModeRunner } = await import('../src/modes/runner.js');
const { SaveManager } = await import('../src/progress/saves.js');
const { EVENT_KINDS, medalFor, MEDAL_NAMES, recordOf } = await import('../src/modes/events.js');
const { pilots } = await import('./eventpilots.mjs');

const [, , onlyKind, onlyId] = process.argv; const V = !!process.env.V; const dt = 1 / 120; let fails = 0;
const say = (ok, id, text) => { if (!ok) fails++; console.log(`${ok ? 'ok ' : 'BAD'} ${id.padEnd(5)} ${text}`); };

/** The parts of FlightSession that the modes use, without a picture. */
export function headless(plan, saves = new SaveManager()) {
  const session = { toasts: [], onToast(t) { this.toasts.push(t); }, controls: { autopilot: new Autopilot() } };
  const runner = new ModeRunner({ session, saves, settings: { get: () => undefined } }); const o = runner.prepare(plan); const map = buildMap(o.mapId);
  const airport = map.airports.find((a) => a.code === o.airportCode); const spec = getAircraft(o.aircraftId);
  const world = new SimWorld({ groundHeight: (x, z) => map.hf.height(x, z), weather: o.weather ?? 'calm' }); const end = airport.runways.flatMap((r) => r.ends).find((e) => e.id === o.endId);
  world.setWeather(o.weather ?? 'calm', end.heading); world.setSky?.(o.sky ?? 'clear');
  const m = new FlightModel(spec, world); m.assist = 'light'; m.nav = { airports: map.airports, active: airport }; m.damageEnabled = true;
  const sp = o.startMode === 'custom' ? { reset: { mode: 'air', ...o.spawn } } : startPoint(map, airport, o.endId, o.startMode, o.aircraftId);
  m.reset({ ...sp.reset, ...(o.fuelKg != null ? { fuel: o.fuelKg } : {}) }); if (o.startMode === 'final') { m.controls.gearDown = true; }
  Object.assign(session, { model: m, airport, flightScene: { map }, options: o, failures: new FailureManager(m, 1), endId: o.endId });
  const rec = new LandingRecorder(m, map.airports); session.landings = rec; rec.onReport = (r) => runner.onLanding(r);
  runner.on('flash', (f) => { if (V) console.log(`   [${m.time.toFixed(1)}] ${f.text} ${f.sub ?? ''}`); }); runner.attach();
  return { session, runner, m, map, airport, end, rec, saves, o };
}

for (const [kind, info] of Object.entries(EVENT_KINDS)) {
  if (onlyKind && kind !== onlyKind) continue;
  for (const def of info.list) {
    if (onlyId && def.id !== onlyId) continue;
    const g = headless({ mode: kind, id: def.id }); const { m, runner } = g; const pilot = pilots[kind](g, runner.mode, def); const limit = def.testLimit ?? 900; let t = 0; let crash = null;
    while (t < limit && !runner.result) {
      pilot(dt, t); m.step(dt); g.rec.update(dt, null); const ev = m.events.splice(0); runner.handleEvents(ev); for (const e of ev) { if (e.type === 'touchdown') g.rec.touchdown(e); if (e.type === 'crash') crash = e.reason; if (V && e.type !== 'touchdown') console.log('   ev', e.type, e.text ?? e.reason ?? ''); }
      runner.update(dt); t += dt;
      if (V && t % 10 < dt) { const q = m.telemetry; console.log(`   ${t.toFixed(0)}s ias ${q.iasTrue.toFixed(0)} M${q.mach.toFixed(2)} alt ${q.altitudeFt.toFixed(0)} agl ${q.aglFt.toFixed(0)} vs ${q.vsFpm.toFixed(0)} bank ${q.bank.toFixed(0)} nz ${q.nz.toFixed(1)} thr ${m.controls.throttle[0].toFixed(2)}`); }
    }
    const r = runner.result; const text = r ? `${r.title}: ${r.valueText ?? r.subtitle} ${r.notes.join(' | ')}` : `no result after ${t.toFixed(0)} s`;
    say(!!r?.success && (kind !== 'race' || runner.mode.missed <= 1), def.id, `${def.title.padEnd(22)} ${text}${crash ? ` (${crash})` : ''}${def.medals ? `  limits ${def.medals.map(info.text).join(' / ')}` : ''}`);
    if (r?.success && def.medals) { const rec = recordOf(g.saves, kind, def.id); say(rec && rec.medal === medalFor(rec.value, def.medals, def.better), def.id, `record stored: ${MEDAL_NAMES[rec?.medal ?? 0]}`); }
  }
}
console.log(fails ? `${fails} failed` : 'all passed'); process.exit(fails ? 1 : 0);
