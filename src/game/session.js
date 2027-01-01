import * as THREE from 'three';
import { AircraftView } from '../aircraft/aircraftView.js';
import { specWithLivery } from '../progress/catalog.js';
import { specWithTuning } from '../progress/tuning.js';
import { buildMap, getAirport } from '../world/mapBuilder.js';
import { FlightModel } from '../flight/flightModel.js';
import { FlightControls } from '../input/flightControls.js';
import { CameraSystem } from '../scene/cameras.js';
import { CrashFx } from '../scene/crashFx.js';
import { AircraftFx } from '../scene/aircraftFx.js';
import { AtcController } from '../atc/controller.js';
import { AtcVoice } from '../atc/voice.js';
import { FailureManager } from './failures.js';
import { REALISM_ASSIST, getSystems } from './modes.js';
import { computeApproach } from './approachGuide.js';
import { LandingRecorder } from './landingReport.js';
import { PilotG } from './pilotG.js';
import { Replay } from './replay.js';
import { CourseView } from '../scene/courseView.js';
import { LandingAids } from '../scene/landingAids.js';
import { fleetReady } from '../traffic/fleet.js';
import { findRunwayEnd, startPoint } from './startPoints.js';

// One flight: the flight model, the pilot controls, the visible aircraft and the cameras.
// The game loop calls update() at a fixed rate and render() once per animation frame.

export class FlightSession {
  constructor(flightScene, input, settings) {
    this.flightScene = flightScene;
    this.input = input;
    this.settings = settings;
    this.model = null;
    this.view = null;
    this.controls = new FlightControls(input, settings);
    this.cameras = new CameraSystem(flightScene.camera, { towerPosition: new THREE.Vector3(0, 30, 0) });
    this.pilot = new PilotG();
    this.applyCamera();
    this.startMode = 'runway';
    this.clock = 0;
    this.windAtCamera = new THREE.Vector3();
    this.onToast = null; // (text) => void
    input.on('press', (action) => {
      if (!this.model || this.replaying) return;
      if (action === 'camera_cycle') this.cycleCamera();
      else if (action === 'camera_reset') this.cameras.reset();
      else if (action === 'lights') {
        this.model.controls.lights = !this.model.controls.lights;
        this.onToast?.(this.model.controls.lights ? 'Lights on' : 'Lights off');
      }
    });
    this.controls.onToast = (text) => this.onToast?.(text);
    this.systems = getSystems(settings);
    this.voice = new AtcVoice(settings);
    this.atc = null;
    settings.on('change', ({ key }) => { if (key.startsWith('sys_')) this.applySystems(); if (key.startsWith('cam_') || key === 'reduceMotion') this.applyCamera(key); });
  }

  /** Camera settings. */
  applyCamera(key) {
    const { cameras: c, settings: s } = this;
    c.reduceMotion = s.get('reduceMotion');
    c.shakeAmount = s.get('cam_shake'); c.motion = s.get('cam_motion'); c.rollShare = s.get('cam_roll'); c.fov = s.get('cam_fov');
    if (key === 'cam_fov' && c.mode !== 'crash') c.applyLens();
  }

  /** What the camera and the picture need to know about the forces on the aircraft. */
  #feel(still) {
    const m = this.model; const f = m.feel; const o = (this.feelOut ??= { vel: m.vel, pos: this.view.root.position });
    o.vel = m.vel; o.pos = this.view.root.position; o.still = still;
    o.buffet = f.buffet; o.engine = f.engine; o.ground = f.ground; o.air = f.air; o.bump = f.bump;
    // A close pass of something big and loud shakes a camera that stands still.
    o.pass = m.engines.reduce((a, e) => Math.max(a, e.spool), 0) * 1.4;
    return o;
  }

  /** Push the current mode toggles into the controls, physics world and cameras. */
  applySystems() {
    this.systems = getSystems(this.settings);
    this.controls.setSystems(this.systems);
    if (this.model) {
      this.model.damageEnabled = this.systems.damage;
      this.model.world.setRealism?.(this.systems.fullWeather ? 1 : 0.3);
    }
    this.atc?.setEnabled(this.systems.atc);
    this.onSystemsChanged?.(this.systems);
  }

  get aircraftId() {
    return this.model?.spec.id;
  }

  /**
   * Load the map and start a flight.
   * @param opts {aircraftId, mapId, airportCode, endId, startMode, hour, sky, onProgress}
   *   Mode extras: liveryId, tuning ({ trackId: level }, the pilot's upgrades for this aircraft), weather (preset id), fuelKg, seed, spawn {x, z, altitude, heading, speed}
   *   with startMode 'custom' (a flight that begins somewhere in the air, e.g. an emergency).
   */
  async start(opts) {
    this.dispose();
    const { aircraftId, mapId, startMode = 'runway', onProgress = () => {} } = opts;
    const spec = specWithTuning(specWithLivery(aircraftId, opts.liveryId), opts.tuning);
    this.options = opts;
    this.startMode = startMode;

    // The map must exist before we know where the airport is.
    const map = buildMap(mapId);
    const airport = getAirport(map, opts.airportCode);
    const endId = opts.endId ?? airport.runways[0].ends[0].id;
    this.airport = airport;
    this.endId = endId;
    const spawn = this.#spawn(map, startMode);

    await this.flightScene.loadMap(mapId, { x: spawn.x, y: spawn.y, z: spawn.z }, (f, label) => onProgress(f * 0.9, label));
    onProgress(0.92, `Building ${spec.name}`);
    await new Promise((r) => requestAnimationFrame(() => r()));

    const world = this.flightScene.createPhysicsWorld(this.#weather());
    world.setSky(opts.sky ?? 'clear');
    this.flightScene.weather.setReference(airport.elevation);
    this.flightScene.weather.setSky(opts.sky ?? 'clear');
    this.model = new FlightModel(spec, world);
    this.model.nav = { airports: map.airports, active: airport };
    this.atc?.dispose();
    this.atc = new AtcController({ map, settings: this.settings, getFlightScene: () => this.flightScene, getSky: () => this.options?.sky });
    this.atc.on('message', (msg) => { if (msg.who === 'ATC') this.voice.speak(msg.spoken); });
    this.view = new AircraftView(spec);
    await this.view.ready;
    onProgress(0.97, 'Parking the traffic');
    await fleetReady(6000);
    this.flightScene.scene.add(this.view.root);
    this.crashFx?.dispose();
    this.crashFx = new CrashFx(this.flightScene.scene, { ground: (x, z) => this.model.world.groundHeight(x, z), water: (x, z) => !!this.model.world.isWater?.(x, z), quality: this.flightScene.gfx.density });
    this.aids?.dispose();
    this.aids = new LandingAids(this.flightScene.scene);
    this.landings = new LandingRecorder(this.model, map.airports);
    this.landings.onReport = (report) => this.onLanding?.(report);
    this.fx?.dispose();
    this.fx = new AircraftFx(this.flightScene.scene, this.view, spec, {
      ground: (x, z) => this.model.world.groundHeight(x, z), water: (x, z) => !!this.model.world.isWater?.(x, z), quality: this.flightScene.gfx.density,
    });
    this.cameras.groundAt = (x, z) => this.model?.world.groundHeight(x, z) ?? null;
    this.cameras.setAircraft(this.view);
    this.cameras.setMode('chase');
    this.cameras.applyLens();
    this.cameras.towerPosition.set(airport.towerPos.x, airport.elevation + airport.towerPos.y, airport.towerPos.z);
    if (opts.hour != null) this.flightScene.env.setHour(opts.hour);
    this.flightScene.env.timeScale = Number(this.settings.get('timeScale'));
    this.place(startMode);
  }

  #weather() {
    return this.options?.weather ?? this.settings.get('weather');
  }

  /** Spawn description for a start mode; 'custom' uses the explicit coordinates from the options. */
  #spawn(map, startMode) {
    const o = this.options ?? {};
    if (startMode === 'custom' && o.spawn) {
      const sp = o.spawn;
      return { x: sp.x, y: sp.altitude, z: sp.z, heading: sp.heading, reset: { mode: 'air', heading: sp.heading, x: sp.x, z: sp.z, altitude: sp.altitude, speed: sp.speed } };
    }
    return startPoint(map, this.airport, this.endId, startMode === 'custom' ? 'air' : startMode, o.aircraftId ?? this.model?.spec.id);
  }

  place(startMode = this.startMode) {
    if (this.replaying) this.stopReplay(false);
    this.endCrash();
    if (this.model?.nav) this.model.nav.trail = [];
    const map = this.flightScene.map;
    this.model.world.setWeather(this.#weather(), findRunwayEnd(this.airport, this.endId).end.heading);
    this.model.world.setSky(this.options?.sky ?? 'clear');
    const spawn = this.#spawn(map, startMode);
    this.model.reset({ ...spawn.reset, ...(this.options?.fuelKg != null ? { fuel: this.options.fuelKg } : {}) });
    this.controls.attach(this.model);
    this.landings.reset();
    this.replay = new Replay(this.model, Number(this.settings.get('replay_minutes')));
    this.fx?.reset();
    this.failures = new FailureManager(this.model, this.options?.seed ?? 20260101 + (this.restarts = (this.restarts ?? 0) + 1));
    this.cameras.initialised = false;
    this.cameras.reset();
    this.pilot.reset();
    this.settings.set('flightAssist', REALISM_ASSIST[this.settings.get('sys_realism')] ?? 'light');
    this.model.assist = this.settings.get('flightAssist');
    if (spawn.gate) {
      this.model.controls.flapsStage = 0;
      this.model.surfaces.flap = 0;
      this.model.controls.parkingBrake = true;
    }
    this.applySystems();
    this.atc.start(this.model, this.airport, this.endId, startMode === 'custom' ? 'air' : startMode, this.systems.atc);
  }

  /** Show the gates of a race (and the ghost of the best run), or null to clear them. */
  setCourse(course) {
    this.courseView?.dispose(); this.courseView = null; this.course = course;
    if (course && this.view) this.courseView = new CourseView(this.flightScene.scene, course, this.view);
  }

  /** Fly again from the start, with everything as it was: the aircraft, the fences, the other traffic, the time of day. */
  restart() {
    if (!this.model) return;
    const scene = this.flightScene;
    scene.airports?.reset();
    scene.airTraffic?.reset();
    if (this.options?.hour != null) scene.env.setHour(this.options.hour);
    this.place(this.startMode);
  }

  cycleCamera() {
    const mode = this.cameras.cycle();
    this.cameras.applyLens();
    this.onToast?.(`Camera: ${{ flyby: 'fly-by' }[mode] ?? mode}`);
    return mode;
  }

  /** The flight is over. Survivors keep their (bent) aircraft; otherwise it breaks up, and the camera watches the wreck. */
  beginCrash() {
    if (!this.model || !this.view || this.crashFx.active || this.model.crashed?.survived) return;
    this.view.root.updateMatrixWorld(true);
    const centre = this.crashFx.start(this.view, this.model);
    this.cameras.startCrash(centre, this.view.chaseDistance / 2, (x, z) => this.model.world.groundHeight(x, z));
  }

  endCrash() {
    this.crashFx?.clear();
    this.view?.restore(); // every broken-off part goes back on, also after damage the aircraft survived
    this.cameras.endCrash();
  }

  /** Something broke: let the part fly off. */
  onDamage(e) { if (this.view && this.model) this.crashFx?.damage(e, this.view, this.model); }

  #pushTrail() {
    const trail = (this.model.nav.trail ??= []);
    const last = trail[trail.length - 1];
    if (!last || Math.hypot(last[0] - this.model.pos.x, last[1] - this.model.pos.z) > 250) trail.push([this.model.pos.x, this.model.pos.z]);
    if (trail.length > 400) trail.shift();
  }

  /** Fixed-step simulation. */
  update(dt) {
    if (!this.model || this.replaying) return;
    this.controls.update(dt);
    this.model.step(dt);
    this.replay.record(dt);
    this.landings.update(dt, this.guide);
    this.flightScene.airports?.collide(this.model, dt); // fences give way; they never destroy the aircraft
    if ((this.trailTick = (this.trailTick ?? 0) + 1) % 360 === 0) this.#pushTrail();
    // Emergency scenarios schedule their own failures, so the random ones stay off to keep seeds repeatable.
    this.failures?.update(dt, this.systems.failures && !this.options?.scripted);
  }

  /** Per-frame: animate the aircraft, move the camera, draw. */
  render(alpha, frameDt) {
    if (!this.model) return;
    if (this.replaying) return this.#renderReplay(frameDt);
    this.clock += frameDt;
    const dt = this.paused ? 0 : frameDt;
    this.view.update(this.model, alpha, frameDt, this.clock);
    this.view.setNight(this.flightScene.env.night);
    // Special-system events go to the effects and to whoever listens (the sounds).
    this.fxEvents = this.controls.fxQueue.splice(0);
    for (const e of this.fxEvents) { this.onSpecial?.(e); this.replay.event('fx', e); }
    this.aids.update(this.model, this.guide, this.settings, this.flightScene.env.night);
    if (this.courseView) { const c = this.course.state(); this.courseView.update(dt, c.index, this.flightScene.camera, this.flightScene.env.night, c.ghost); }
    if (this.crashFx?.active) this.cameras.crashTarget.copy(this.crashFx.focus);
    this.cameras.update(frameDt, this.view.root.position, this.view.root.quaternion, this.controls.look, this.#feel(this.paused || !!this.model.crashed));
    this.#pilotG(dt);
    this.model.world.wind(this.view.root.position, this.model.time, this.windAtCamera);
    const ts = this.paused ? 1 : this.controls.time.scale;
    if (!this.paused) for (let i = 0; i < ts; i++) this.atc?.update(Math.min(frameDt, 0.25));
    this.flightScene.setNightVision(!!this.model.special.on.nvg && !this.model.crashed);
    if (this.crashFx && !this.paused) { this.crashFx.update(frameDt, this.flightScene.env, this.windAtCamera); if (!this.crashFx.active) this.crashFx.live(Math.min(dt, 0.1), this.view, this.model); }
    this.fx?.update(Math.min(dt, 0.1) * ts, this.model, this.flightScene.env, this.windAtCamera, this.fxEvents);
    const air = this.flightScene.airTraffic; if (air) { air.player = this.model.pos; air.ops = this.atc?.ops ?? null; }
    this.flightScene.update(dt * ts, this.flightScene.camera.position, this.windAtCamera, this.model.vel);
    this.#lens();
    this.flightScene.render();
  }

  #pilotG(dt) {
    const m = this.model; const on = this.settings.get('cam_gEffects') && !m.crashed && !this.settings.get('reduceMotion');
    if (!on) this.pilot.reset(); else if (dt > 0) this.pilot.update(Math.min(dt, 0.1), m.air.nz, (m.spec.fcs?.nzMax ?? 0) >= 7);
    this.flightScene.setPilotVision(this.pilot.grey, this.pilot.red);
  }

  /** Tell the image pipeline what to keep sharp (the followed aircraft) and where the exhaust is hot. */
  #lens() {
    const post = this.flightScene.post;
    const follow = ['tower', 'landing', 'flyby'].includes(this.cameras.mode) || this.crashFx?.active ? 0 : this.flightScene.camera.position.distanceTo(this.view.root.position) + this.spec().geometry.length * 0.8;
    post.near.set(follow, follow * 1.8 + 1);
    post.haze = this.crashFx?.active ? [] : this.view.exhausts(this.model);
  }

  spec() { return this.model.spec; }

  /** Positions of other aircraft near the player, for the map. */
  collectTraffic() {
    const out = [];
    for (const f of this.flightScene.airTraffic?.flights ?? []) if (f.root.visible) out.push({ x: f.root.position.x, z: f.root.position.z, y: f.root.position.y });
    for (const p of this.atc?.ops?.planes ?? []) if (p.root) out.push({ x: p.pos.x, z: p.pos.z, y: p.pos.y });
    return out;
  }

  /** Drain physics events (touchdown, stall, crash). */
  takeEvents() {
    if (!this.model || this.model.events.length === 0) return [];
    const events = [...this.model.events];
    this.model.events.length = 0;
    for (const e of events) {
      if (e.type === 'touchdown') { this.landings.touchdown(e); if (this.landings.open) this.landings.open.replayAt ??= this.replay.clock; }
      if (e.type === 'touchdown' || e.type === 'crash' || e.type === 'damage') this.replay.event(e.type, { ...e, x: this.model.pos.x, y: this.model.pos.y, z: this.model.pos.z, heading: this.model.telemetry.heading });
    }
    return events;
  }

  /** The runway the aircraft is lined up for (localiser and glide path deviations), or null. Refreshed by the HUD. */
  refreshGuide(assigned, tel) { this.guide = computeApproach(this.model, this.model.nav.airports, assigned, tel); return this.guide; }

  // ---- replay ---------------------------------------------------------------------------------------------------------
  get replaying() { return !!this.replay?.playing; }

  /** Play back the recording, from `at` (recording time, s) or from the beginning. */
  startReplay(at = null, camera = 'auto') {
    if (!this.model || this.replaying) return false;
    const cam = this.cameras; const keep = { mode: cam.mode === 'crash' ? cam.previousMode : cam.mode };
    const ok = this.replay.begin({
      reset: (broken) => { this.endCrash(); this.fx.reset(); this.#breakParts(broken); cam.flySet = false; cam.initialised = false; if (cam.spot && cam.mode === 'landing') this.#runwaySpot(); },
      damage: (e) => { this.onDamage(e); this.onReplaySound?.('damage', e); },
      touchdown: (e) => { this.model.feel.jolt(0.15 + e.sink / 3.2); this.onReplaySound?.('touchdown', e); },
      fx: (e) => this.replayFx.push(e),
      crash: (e) => { this.beginCrash(); this.onReplaySound?.('crash', e); },
    });
    if (!ok) return false;
    this.replayFx = []; this.replayKeep = keep; this.controls.blocked = true; this.pilot.reset(); this.flightScene.setPilotVision(0, 0); this.aids.hide(); this.courseView?.show(false);
    if (at != null) this.replay.seek(at);
    this.setReplayCamera(camera);
    return true;
  }

  stopReplay(wreck = true) {
    if (!this.replaying) return;
    this.endCrash();
    this.replay.finish();
    this.controls.blocked = false; this.fx.reset(); this.courseView?.show(true);
    this.cameras.setMode(this.replayKeep.mode ?? 'chase'); this.cameras.applyLens(); this.cameras.initialised = false;
    if (!wreck) return;
    this.view.update(this.model, 1, 0, this.clock);
    if (this.model.crashed && !this.model.crashed.survived) this.beginCrash();
    else this.#breakParts([...this.replay.gone, ...this.replay.events.filter((x) => x.kind === 'damage')].map((x) => x.e ?? x));
  }

  /** Parts that are already missing: gone from the aircraft without any show. */
  #breakParts(list) { for (const e of list) if (e.part && /^(gear|eng|enga|engb|wing|flap|tail|nose)\./.test(`${e.part}.`)) this.view.detach(e.part); }

  setReplayCamera(mode) {
    this.replayCam = mode; this.cut = 0;
    if (mode !== 'auto') this.#cutTo(mode);
  }

  #cutTo(mode) {
    const c = this.cameras;
    if (c.mode === 'crash') { c.previousMode = mode === 'landing' && !this.#runwaySpot() ? 'flyby' : mode; return; }
    if (mode === 'landing' && !this.#runwaySpot()) mode = 'flyby';
    c.setMode(mode); c.applyLens(); c.initialised = false;
  }

  /** A tripod beside the runway next to the touchdown nearest to the present moment. */
  #runwaySpot() {
    const r = this.replay; let best = null;
    for (const x of r.events) if (x.kind === 'touchdown' || x.kind === 'crash') if (!best || Math.abs(x.t - r.t) < Math.abs(best.t - r.t)) best = x;
    if (!best) return null;
    const h = (best.e.heading * Math.PI) / 180; const dx = Math.sin(h); const dz = -Math.cos(h); const off = 26 + this.view.chaseDistance * 0.35; const on = 40 + this.view.chaseDistance;
    const x = best.e.x + dx * on - dz * off; const z = best.e.z + dz * on + dx * off;
    this.cameras.spot = new THREE.Vector3(x, this.model.world.groundHeight(x, z) + 2.6, z);
    return this.cameras.spot;
  }

  /** The director: cuts between the cameras, and is at the runway in time for the touchdown. */
  #direct(dt) {
    if (this.replayCam !== 'auto' || this.cameras.mode === 'crash') return;
    const r = this.replay; this.cut -= dt / Math.max(r.rate, 0.25);
    const next = r.events.find((x) => (x.kind === 'touchdown' || x.kind === 'crash') && x.t > r.t - 7 && x.t < r.t + 9);
    if (next) { if (this.cameras.mode !== 'landing') this.#cutTo('landing'); this.cut = 0; return; }
    if (this.cut > 0) return;
    const reel = ['flyby', 'chase', 'flyby', 'wing', 'cinematic'];
    this.reel = ((this.reel ?? -1) + 1) % reel.length; this.cut = reel[this.reel] === 'flyby' ? 9 : 6.5; this.#cutTo(reel[this.reel]);
  }

  #renderReplay(frameDt) {
    const dt = this.paused ? 0 : this.replay.advance(frameDt); this.clock += dt;
    const { model, view, flightScene } = this;
    this.#direct(frameDt);
    model.feel.update(Math.max(dt, 1e-4), model, model.air);
    view.update(model, 1, dt, this.clock); view.setNight(flightScene.env.night);
    if (this.crashFx.active) this.cameras.crashTarget.copy(this.crashFx.focus);
    this.cameras.update(this.cameras.mode === 'chase' ? frameDt : Math.max(dt, frameDt * 0.02), view.root.position, view.root.quaternion, this.controls.look, this.#feel(dt === 0 || !!model.crashed));
    model.world.wind(view.root.position, model.time, this.windAtCamera);
    this.crashFx.update(dt, flightScene.env, this.windAtCamera); if (!this.crashFx.active && dt > 0) this.crashFx.live(Math.min(dt, 0.1), view, model);
    const fx = this.replayFx.splice(0); for (const e of fx) this.onSpecial?.(e);
    this.fx.update(Math.min(dt, 0.1), model, flightScene.env, this.windAtCamera, fx);
    flightScene.update(dt, flightScene.camera.position, this.windAtCamera, model.vel);
    this.#lens();
    flightScene.render();
  }

  dispose() {
    this.setCourse(null);
    this.atc?.dispose();
    this.voice?.cancel();
    this.crashFx?.dispose();
    this.crashFx = null;
    this.fx?.dispose();
    this.fx = null;
    this.aids?.dispose();
    this.aids = null;
    if (this.replaying) this.replay.finish();
    this.replay = null; this.guide = null; this.controls.blocked = false;
    this.flightScene.setPilotVision(0, 0);
    this.flightScene.setNightVision(false);
    if (!this.view) return;
    this.view.dispose();
    this.view = null;
    this.model = null;
  }
}
