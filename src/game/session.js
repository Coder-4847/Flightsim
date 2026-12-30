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
import { fleetReady } from '../traffic/fleet.js';
import { startPoint } from './startPoints.js';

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
    this.cameras.reduceMotion = settings.get('reduceMotion');
    this.startMode = 'runway';
    this.clock = 0;
    this.windAtCamera = new THREE.Vector3();
    this.onToast = null; // (text) => void
    input.on('press', (action) => {
      if (!this.model) return;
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
    settings.on('change', ({ key }) => { if (key.startsWith('sys_')) this.applySystems(); });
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
    this.fx?.dispose();
    this.fx = new AircraftFx(this.flightScene.scene, this.view, spec, {
      ground: (x, z) => this.model.world.groundHeight(x, z), water: (x, z) => !!this.model.world.isWater?.(x, z), quality: this.flightScene.gfx.density,
    });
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
    this.endCrash();
    if (this.model?.nav) this.model.nav.trail = [];
    const map = this.flightScene.map;
    this.model.world.setWeather(this.#weather());
    this.model.world.setSky(this.options?.sky ?? 'clear');
    const spawn = this.#spawn(map, startMode);
    this.model.reset({ ...spawn.reset, ...(this.options?.fuelKg != null ? { fuel: this.options.fuelKg } : {}) });
    this.controls.attach(this.model);
    this.fx?.reset();
    this.failures = new FailureManager(this.model, this.options?.seed ?? 20260101 + (this.restarts = (this.restarts ?? 0) + 1));
    this.cameras.initialised = false;
    this.cameras.reset();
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

  restart() {
    if (this.model) this.place(this.startMode);
  }

  cycleCamera() {
    const mode = this.cameras.cycle();
    this.cameras.applyLens();
    this.onToast?.(`Camera: ${mode}`);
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
    this.crashFx?.clear(); // also puts broken-off parts back on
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
    if (!this.model) return;
    this.controls.update(dt);
    this.model.step(dt);
    this.flightScene.airports?.collide(this.model, dt); // fences give way; they never destroy the aircraft
    if ((this.trailTick = (this.trailTick ?? 0) + 1) % 360 === 0) this.#pushTrail();
    // Emergency scenarios schedule their own failures, so the random ones stay off to keep seeds repeatable.
    this.failures?.update(dt, this.systems.failures && !this.options?.scripted);
  }

  /** Per-frame: animate the aircraft, move the camera, draw. */
  render(alpha, frameDt) {
    if (!this.model) return;
    this.clock += frameDt;
    const dt = this.paused ? 0 : frameDt;
    this.view.update(this.model, alpha, frameDt, this.clock);
    this.view.setNight(this.flightScene.env.night);
    // Special-system events go to the effects and to whoever listens (the sounds).
    this.fxEvents = this.controls.fxQueue.splice(0);
    for (const e of this.fxEvents) this.onSpecial?.(e);
    if (this.crashFx?.active) this.cameras.crashTarget.copy(this.crashFx.focus);
    this.cameras.update(frameDt, this.view.root.position, this.view.root.quaternion, this.controls.look);
    this.model.world.wind(this.view.root.position, this.model.time, this.windAtCamera);
    const ts = this.paused ? 1 : this.controls.time.scale;
    if (!this.paused) for (let i = 0; i < ts; i++) this.atc?.update(Math.min(frameDt, 0.25));
    this.flightScene.setNightVision(!!this.model.special.on.nvg && !this.model.crashed);
    if (this.crashFx && !this.paused) { this.crashFx.update(frameDt, this.flightScene.env, this.windAtCamera); if (!this.crashFx.active) this.crashFx.live(Math.min(dt, 0.1), this.view, this.model); }
    this.fx?.update(Math.min(dt, 0.1) * ts, this.model, this.flightScene.env, this.windAtCamera, this.fxEvents);
    this.flightScene.update(dt * ts, this.flightScene.camera.position, this.windAtCamera, this.model.vel);
    this.#lens();
    this.flightScene.render();
  }

  /** Tell the image pipeline what to keep sharp (the followed aircraft) and where the exhaust is hot. */
  #lens() {
    const post = this.flightScene.post;
    const follow = this.cameras.mode === 'tower' || this.crashFx?.active ? 0 : this.flightScene.camera.position.distanceTo(this.view.root.position) + this.spec().geometry.length * 0.8;
    post.near.set(follow, follow * 1.8 + 1);
    post.haze = this.crashFx?.active || this.model.special.boost?.attached ? [] : this.view.exhausts(this.model);
  }

  spec() { return this.model.spec; }

  /** Positions of other aircraft near the player, for the map. */
  collectTraffic() {
    const out = [];
    for (const f of this.flightScene.airTraffic?.flights ?? []) out.push({ x: f.root.position.x, z: f.root.position.z, y: f.root.position.y });
    for (const p of this.atc?.ops?.planes ?? []) if (p.root) out.push({ x: p.pos.x, z: p.pos.z, y: p.pos.y });
    return out;
  }

  /** Drain physics events (touchdown, stall, crash). */
  takeEvents() {
    if (!this.model || this.model.events.length === 0) return [];
    const events = [...this.model.events];
    this.model.events.length = 0;
    return events;
  }

  dispose() {
    this.atc?.dispose();
    this.voice?.cancel();
    this.crashFx?.dispose();
    this.crashFx = null;
    this.fx?.dispose();
    this.fx = null;
    this.flightScene.setNightVision(false);
    if (!this.view) return;
    this.view.dispose();
    this.view = null;
    this.model = null;
  }
}
