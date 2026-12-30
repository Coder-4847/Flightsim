// Headless checks of the landing report, the replay recording, the call-outs, the route and the feel model: node scripts/feeltest.mjs
const store = new Map(); globalThis.localStorage ??= { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const { AIRCRAFT } = await import('../src/aircraft/index.js');
const { FlightModel } = await import('../src/flight/flightModel.js');
const { SimWorld } = await import('../src/flight/world.js');
const { Replay } = await import('../src/game/replay.js');
const { scoreLanding, windParts } = await import('../src/game/landingReport.js');
const { Waypoints } = await import('../src/game/waypoints.js');
const { Callouts } = await import('../src/game/callouts.js');
const { evaluate: evaluateWarnings } = await import('../src/game/warnings.js');
let fails = 0; const ok = (c, t) => { if (!c) fails++; console.log(`${c ? 'ok ' : 'BAD'} ${t}`); }; const dt = 1 / 120;
const KT = 0.514444;

// ---- replay: leaving it must put the live aircraft back exactly ----
for (const spec of AIRCRAFT) {
  const mk = () => { const m = new FlightModel(spec, new SimWorld({ weather: 'gusty' })); m.reset({ mode: 'air', x: 0, z: 0, altitude: 1500, heading: 40, speed: (spec.glider?.speed ?? spec.speeds.cruise * 0.7) * KT }); m.controls.throttle.fill(0.6); return m; };
  const a = mk(); const b = mk(); const r = new Replay(a, 2);
  const fly = (m, n, each) => { for (let i = 0; i < n; i++) { m.controls.roll = Math.sin(i / 200) * 0.2; m.step(dt); each?.(); } };
  fly(a, 1200, () => r.record(dt)); fly(b, 1200);
  const began = r.begin({ reset() {}, crash() {} }); r.seek(r.start + 3); for (let i = 0; i < 60; i++) r.advance(1 / 30); r.finish(); fly(a, 600); fly(b, 600);
  const d = a.pos.distanceTo(b.pos) + a.vel.distanceTo(b.vel) + a.q.angleTo(b.q);
  if (began === false || d > 1e-6) ok(false, `${spec.id}: the flight changed after a replay (${d})`);
}
ok(true, 'replay restore compared with an uninterrupted flight for every aircraft');

// ---- wind parts ----
{ const p = windParts({ x: -5, z: 0 }, 90); ok(p.head > 9 && Math.abs(p.cross) < 0.1, `wind from the east on runway 09 is a headwind (${p.head.toFixed(1)}, ${p.cross.toFixed(1)})`);
  const q = windParts({ x: -5, z: 0 }, 0); ok(q.cross > 9 && Math.abs(q.head) < 0.1, `wind from the east on runway 36 comes from the right (${q.cross.toFixed(1)})`); }

// ---- landing score: worse landings score less, always 0..100 ----
{ const base = { fpm: 90, ias: 65, vref: 65, bank: 0, crab: 0, along: 320, lateral: 0.5, cross: 0, head: 5, bounces: 0, runway: { length: 2000, width: 45 }, airport: { code: 'X' }, end: { id: '09' }, vertical: false, heavy: false, g: 1.1 };
  const s = (x) => scoreLanding({ ...base, ...x }).score; const good = s({}); ok(good >= 95, `a clean landing scores ${good}`);
  for (const [n, x] of Object.entries({ hard: { fpm: 600 }, long: { along: 1400 }, off: { lateral: 18 }, bounce: { bounces: 3 }, fast: { ias: 95 }, crab: { crab: 14 }, grass: { runway: null, airport: null, end: null } })) ok(s(x) < good && s(x) >= 0, `${n}: ${s(x)}`); }

// ---- route ----
{ const spec = AIRCRAFT.find((x) => x.id === 'narrowbody'); const m = { pos: { x: 0, y: 1500, z: 0 }, vel: { x: 0, y: 0, z: -130 }, spec, gear: {}, engines: [], air: { tas: 130 } }; const w = new Waypoints(); const seen = []; w.onReach = (p) => seen.push(p.name);
  w.add(0, -20000, 'A'); w.add(20000, -20000, 'B'); w.add(0, -20010, 'close to A is not a double click of B'); w.update(m); ok(w.list.length === 3, 'three waypoints'); const lead = w.lead(m); ok(lead > 2500 && lead < 9000, `a right-angle turn starts ${Math.round(lead)} m early`);
  m.pos.z = -20000 + lead + 50; w.update(m); ok(!seen.length, 'not reached just before'); m.pos.z = -20000 + lead - 50; w.update(m); ok(seen[0] === 'A' && w.from.x === 0, 'reached with the lead'); w.move(0, 5, 5); ok(w.active.x === 5, 'moved'); for (let i = 0; i < 40; i++) w.add(i * 1000, 0); ok(w.list.length === w.max, 'route limit'); w.clear(); ok(!w.active && w.to(m) === null, 'cleared'); }

// ---- call-outs ----
{ const said = []; const c = new Callouts({ speakNow: (t) => said.push(t) }, { get: () => true }); const m = { agl: 400, gear: { height: 0 }, crashed: false, special: { hoverK: 0 } }; const t = { onGround: false, vsFpm: -700, gear: 1 };
  for (let h = 400; h > 0; h -= 0.1) { m.agl = h; c.update(t, m, {}); } ok(said.join() === 'one thousand,five hundred,two hundred,one hundred,fifty,forty,thirty,twenty,ten', said.join()); said.length = 0; t.onGround = true; m.agl = 0; c.update(t, m, {}); t.onGround = false; for (let i = 0; i < 60; i++) { m.agl = Math.abs(Math.sin(i / 5)) * 6; c.update(t, m, {}); } ok(!said.length, 'silent during bounces'); }

// ---- warnings: a normal approach is quiet, a dive at the ground is not ----
{ const spec = AIRCRAFT.find((x) => x.id === 'narrowbody'); const m = new FlightModel(spec, new SimWorld()); m.reset({ mode: 'air', x: 0, z: 0, altitude: 120, heading: 0, speed: 70 }); m.controls.gearDown = true; m.vel.y = -3.6; m.controls.throttle.fill(0.6); const T = { ...m.telemetry, gear: 1, vsFpm: -710, aglFt: 390, onGround: false }; const guide = { headingDiff: 1, distM: 2050, lateral: 4, heightFt: 390 };
  const ids = (x, g) => evaluateWarnings(x, m, { guide: g, gpws: true }).map((w) => w.id + w.text).join(); ok(!/TERRAIN|PULL/i.test(ids(T, guide)), `on the glide path: ${ids(T, guide) || 'quiet'}`); m.vel.y = -40; m.vel.z = -60; ok(/TERRAIN|PULL|SINK/i.test(ids({ ...T, vsFpm: -7800 }, guide)), `diving: ${ids({ ...T, vsFpm: -7800 }, guide)}`); }
console.log(fails ? `${fails} failed` : 'all passed'); process.exit(fails ? 1 : 0);
