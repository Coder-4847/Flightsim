import './style.css';
import './theme.css';
import './screens.css';
import './console.css';
import { GameLoop } from './core/loop.js';
import { GameState, StateMachine } from './core/stateMachine.js';
import { watchModes } from './game/modes.js';
import { GFX_PRESETS, applyGfxPreset, detectPreset, lowerPreset, watchGraphics } from './scene/graphics.js';
import { FlightSession } from './game/session.js';
import { setColorBlind } from './aircraft/panels/instruments.js';
import { Input } from './input/input.js';
import { FlightScene } from './scene/flightScene.js';
import { Keybinds } from './storage/keybinds.js';
import { AdaptiveQuality } from './scene/adaptiveQuality.js';
import { SETTINGS_SCHEMA, Settings } from './storage/settings.js';
import { h } from './ui/dom.js';
import { getAudio } from './audio/audioBus.js';
import { EngineSound } from './audio/engineSound.js';
import { ModeRunner } from './modes/runner.js';
import { SaveManager } from './progress/saves.js';
import { EVENT_KINDS } from './modes/events.js';
import { MAPS } from './world/maps.js';
import { getAircraft } from './aircraft/index.js';
import { createEventScreen } from './ui/eventScreen.js';
import { createContractScreen } from './ui/contractScreen.js';
import { createDebrief } from './ui/debrief.js';
import { createEmergencyScreen } from './ui/emergencyScreen.js';
import { installErrorHandling } from './ui/errorOverlay.js';
import { createFlightHud } from './ui/flightHud.js';
import { createFlightSetup } from './ui/flightSetup.js';
import { createAboutScreen } from './ui/aboutScreen.js';
import { createIntro } from './ui/intro.js';
import { createMapSelect } from './ui/mapSelect.js';
import { createMapScreen } from './ui/mapScreen.js';
import { createStage } from './ui/stage/stage.js';
import { createNavigator } from './ui/navigation.js';
import { createModeSelect } from './ui/modeSelect.js';
import { createSavesScreen } from './ui/savesScreen.js';
import { createShopScreen } from './ui/shopScreen.js';
import { createHud } from './ui/hud.js';
import { createReplayBar } from './ui/replayBar.js';
import { windParts } from './game/landingReport.js';
import { createLoadingScreen, createMainMenu, createPauseMenu } from './ui/mainMenu.js';
import { ScreenManager } from './ui/screens.js';
import { createSettingsScreen } from './ui/settingsScreen.js';

const uiRoot = document.getElementById('ui');
const canvas = document.getElementById('view');

function webglAvailable() {
  try {
    return !!document.createElement('canvas').getContext('webgl2');
  } catch {
    return false;
  }
}

if (!webglAvailable()) {
  uiRoot.append(h('div.screen.active', h('div.fatal', h('h2', 'WebGL 2 is required'),
    h('p', 'Your browser or device could not start WebGL 2. Try a current version of Chrome, Edge, Firefox or Safari with hardware acceleration enabled.'))));
} else {
  boot();
}

function boot() {
  // ---- core services -----------------------------------------------------
  const settings = new Settings();
  watchModes(settings);
  watchGraphics(settings);
  const bindings = new Keybinds();
  const input = new Input(bindings, settings);
  const state = new StateMachine(GameState.MENU);
  const flightScene = new FlightScene(canvas);
  const session = new FlightSession(flightScene, input, settings);
  session.onSpecial = (e) => audio.special(e);
  const saves = new SaveManager();
  const runner = new ModeRunner({ session, saves, settings });
  const adaptive = new AdaptiveQuality(flightScene);
  const audio = getAudio(settings);
  const engineSound = new EngineSound(audio);
  let selection = null;
  let menuScreen = 'main'; // which menu screen to land on when a flight ends
  let pendingDebrief = false;

  // ---- UI ----------------------------------------------------------------
  const screens = new ScreenManager(uiRoot);
  const hud = createHud();
  const flightHud = createFlightHud({
    settings, input, runner, bindings,
    onReplay: (at) => openReplay(at),
    onRestart: () => restartFlight(),
    onSelect: () => leaveToMenu(runner.active ? modeScreenFor() : 'setup'),
    onMenu: () => leaveToMenu(),
  });
  uiRoot.append(hud, flightHud);
  // ---- replay ------------------------------------------------------------
  const replayBar = createReplayBar({ getSession: () => session, onExit: () => closeReplay() });
  flightHud.append(replayBar);
  /** `at`: recording time of a landing to watch, or null for the last half minute (a crash) or the whole recording. */
  const openReplay = (at = null) => {
    if (!session.model || session.replaying) return;
    if (!session.replay.enabled) { flightHud.showToast('The replay is off (Settings, Gameplay)'); return; }
    const crashed = !!session.model.crashed;
    const from = at != null ? Math.max(0, at - 14) : crashed ? session.replay.end - 25 : null;
    if (!session.startReplay(from, at != null ? 'landing' : 'auto')) { flightHud.showToast('Nothing recorded yet'); return; }
    clearTimeout(crashTimer); flightHud.setCrash(null); input.releaseAll();
    flightHud.classList.add('replaying'); replayBar.open();
    if (!state.is(GameState.FLYING)) state.go(GameState.FLYING);
  };
  const closeReplay = () => {
    if (!session.replaying) return;
    session.stopReplay(); flightHud.classList.remove('replaying'); replayBar.close();
    engineSound.attach(session.model);
    const c = session.model.crashed;
    if (c) flightHud.setCrash(c.reason, '', c);
    else state.go(GameState.PAUSED); // never drop the player back into a moving aircraft unprepared
  };
  session.onReplaySound = (kind, e) => { if (kind === 'touchdown') audio.touchdown(e.sink ?? 0); else if (kind === 'damage') audio.damage(e); else if (!e.survived) audio.crash(); };
  session.onLanding = (report) => { if (runner.kind === 'landing') { runner.onLanding(report); return; } if (settings.get('aid_report') && !session.model?.crashed) flightHud.showLanding(report); };
  const loadingScreen = createLoadingScreen();
  let settingsReturn = 'main';

  const openSettings = (from) => {
    settingsReturn = from;
    settingsScreen.classList.toggle('opaque', from === 'main');
    screens.show('settings');
    settingsScreen.focusPanel();
  };

  const screenEls = {};
  const openScreen = (name) => {
    screenEls[name]?.refresh?.();
    screens.show(name);
  };

  /** Begin a flight: a Quick Flight choice from the setup screen, or a game-mode plan. */
  const launch = (plan) => {
    if (state.is(GameState.PAUSED, GameState.FLYING)) { menuScreen = 'main'; state.go(GameState.MENU); } // straight from one flight into the next: pack up the old one first
    if (!plan.mode || plan.mode === 'quick') {
      runner.clear();
      selection = plan;
    } else {
      selection = runner.prepare(plan);
    }
    state.go(GameState.LOADING);
  };
  const startFlight = (choice) => launch(choice.mode === 'free' ? { ...choice, mode: 'free' } : { ...choice, mode: 'quick' });
  const modeScreenFor = () => ({ race: 'race', landing: 'landing', speed: 'speed', school: 'school', free: 'setup', career: 'career', vip: 'vip', emergency: 'emergency' })[runner.kind] ?? 'main';
  const leaveToMenu = (screen) => {
    menuScreen = screen ?? (runner.active ? modeScreenFor() : 'main');
    state.go(GameState.MENU);
  };
  // The crash menu waits while the wreck burns and the camera circles it.
  let crashTimer = 0;
  const showCrash = (reason, note = '') => {
    clearTimeout(crashTimer);
    const c = session.model?.crashed ?? {}; const falling = !c.survived && c.agl > 60; // a break-up in the air takes its time
    crashTimer = setTimeout(() => flightHud.setCrash(reason, note, c), c.survived ? 1600 : falling ? 9500 : 6500);
  };
  const clearCrash = () => { clearTimeout(crashTimer); flightHud.setCrash(null); };
  const restartFlight = () => {
    clearTimeout(crashTimer);
    flightHud.classList.remove('replaying'); replayBar.close();
    session.restart();
    engineSound.attach(session.model);
    if (runner.active) runner.attach();
    clearCrash();
    flightHud.bind(session);
    announceStart();
    if (state.is(GameState.PAUSED)) state.go(GameState.FLYING);
  };
  const announceStart = () => {
    const sim = session.systems.atc;
    const keys = `W/S pitch · A/D roll · Q/E rudder · Shift/Ctrl throttle · Space brakes · B parking brake · G gear · F/V flaps · C camera${sim ? ' · R radio · K checklist' : ''} · H hide HUD`;
    const info = runner.active ? runner.info() : null; if (EVENT_KINDS[runner.kind]) return; // the banner says what to do
    flightHud.showHint(info ? `${info.title} · F9 shows your objectives · ${keys}` : keys);
  };

  const settingsScreen = createSettingsScreen({
    settings, bindings, input, onBack: () => screens.show(settingsReturn), onPilots: () => openSaves('settings'),
  });
  const mapScreen = createMapSelect({
    onSelect: (mapId) => { setupScreen.setMap(mapId); openScreen('setup'); },
    onBack: () => openScreen('modes'),
  });
  // The 3D backdrop of every menu (main-menu scene and hangar showroom); one canvas behind the UI.
  let setupRef = null;
  let stage = null;
  try {
    stage = createStage({ settings, liveryFor: (id) => setupRef?.liveryOf?.(id) ?? 'factory' });
    document.getElementById('app').insertBefore(stage.canvas, uiRoot);
  } catch (err) {
    console.warn('3D menu backdrop unavailable', err); // the menus still work on a plain background
  }
  const setupScreen = createFlightSetup({ settings, saves, stage, onFly: startFlight, onBack: () => { mapScreen.refresh(); screens.show('maps'); }, onShop: () => openScreen('shop') });
  setupRef = setupScreen;

  // Pilots and saves can be opened from anywhere; `afterPilot` continues what the player was doing.
  let savesReturn = 'modes';
  let afterPilot = null;
  const openSaves = (from, next = null) => { savesReturn = from; afterPilot = next; openScreen('saves'); };
  const needPilot = (from, next) => { if (saves.active) next(); else openSaves(from, next); };

  const pick = (id) => {
    if (id === 'quick') { setupScreen.setKind('quick'); mapScreen.refresh(); screens.show('maps'); }
    else if (id === 'free') needPilot('modes', () => { setupScreen.setKind('free'); mapScreen.refresh(); screens.show('maps'); });
    else if (id === 'career') needPilot('modes', () => openScreen('career'));
    else if (id === 'vip') needPilot('modes', () => openScreen('vip'));
    else if (id === 'emergency') needPilot('modes', () => openScreen('emergency'));
    else if (EVENT_KINDS[id]) openScreen(id);
  };
  const begin = (plan) => (EVENT_KINDS[plan.mode] ? launch(plan) : needPilot('modes', () => launch(plan)));
  const openEvent = (kind, id) => { screens.show(kind); screenEls[kind].select(id); };

  screenEls.main = screens.register('main', createMainMenu({
    saves, stage, onPilots: () => openSaves('main'),
    onEvent: openEvent,
    onStart: () => openScreen('modes'),
    onContinue: () => openScreen('career'),
    onSettings: () => openSettings('main'),
    onControls: () => { openSettings('main'); settingsScreen.showTab('controls'); },
    onAbout: () => openScreen('about'),
    onFullscreen: () => {
      try {
        if (document.fullscreenElement) document.exitFullscreen();
        else document.documentElement.requestFullscreen?.();
      } catch { /* fullscreen is optional */ }
    },
  }));
  screenEls.about = screens.register('about', createAboutScreen({ onBack: () => openScreen('main') }));
  screenEls.modes = screens.register('modes', createModeSelect({
    saves, onPick: pick, onShop: () => openScreen('shop'), onPilots: () => openSaves('modes'), onBack: () => openScreen('main'),
  }));
  screenEls.saves = screens.register('saves', createSavesScreen({
    saves,
    onBack: () => { afterPilot = null; openScreen(savesReturn); },
    onPicked: () => { const next = afterPilot; afterPilot = null; if (next && saves.active) next(); },
  }));
  screenEls.shop = screens.register('shop', createShopScreen({ saves, onBack: () => openScreen('modes'), onPilots: () => openSaves('shop') }));
  screenEls.career = screens.register('career', createContractScreen({ kind: 'career', saves, onStart: begin, onBack: () => openScreen('modes'), onPilots: () => openSaves('career') }));
  screenEls.vip = screens.register('vip', createContractScreen({ kind: 'vip', saves, onStart: begin, onBack: () => openScreen('modes'), onPilots: () => openSaves('vip') }));
  screenEls.emergency = screens.register('emergency', createEmergencyScreen({ saves, onStart: begin, onBack: () => openScreen('modes'), onPilots: () => openSaves('emergency') }));
  for (const kind of Object.keys(EVENT_KINDS)) screenEls[kind] = screens.register(kind, createEventScreen({ kind, saves, onStart: begin, onBack: () => openScreen('modes'), onPilots: () => openSaves(kind) }));
  screenEls.maps = screens.register('maps', mapScreen);
  screenEls.setup = screens.register('setup', setupScreen);
  screens.register('loading', loadingScreen);
  const debrief = createDebrief();
  screens.register('debrief', debrief);
  const pauseMenu = createPauseMenu({
    onReplay: () => openReplay(),
    onResume: () => state.go(GameState.FLYING),
    onRestart: restartFlight,
    onSettings: () => openSettings('pause'),
    onControls: () => { openSettings('pause'); settingsScreen.showTab('controls'); },
    onChart: () => { screens.show('chart'); chart.openChart(); },
    onQuit: () => leaveToMenu(),
    status: () => {
      const m = session.model; if (!m) return null; const t = m.telemetry; const map = MAPS[session.options?.mapId]; const min = Math.floor(m.time / 60); const info = runner.active ? runner.info() : null;
      return { name: m.spec.name, place: [map?.name, session.airport?.name].filter(Boolean).join(' · '), goals: info?.goals, facts: [['Speed', `${Math.round(t.ias)} kt`], ['Height', `${Math.round(t.altitudeFt).toLocaleString('en-US')} ft`], ['Heading', `${String(Math.round(t.heading) % 360).padStart(3, '0')}°`], ['Fuel', m.spec.glider ? 'None' : `${Math.round(t.fuel).toLocaleString('en-US')} kg`], ['Flight time', `${min}:${String(Math.floor(m.time % 60)).padStart(2, '0')}`], ['Damage', m.airframe.list().length ? `${m.airframe.list().length} parts` : 'None']] };
    },
  });
  screens.register('pause', pauseMenu);
  // The chart: a full-screen map that pauses the flight; closing it resumes.
  const chart = createMapScreen({ getSession: () => session, onClose: () => { screens.show(null); state.go(GameState.FLYING); } });
  screens.register('chart', chart);
  flightHud.hud.openMap = () => {
    if (!state.is(GameState.FLYING) || !session.model) return;
    input.releaseAll();
    state.go(GameState.PAUSED);
    screens.show('chart');
    chart.openChart();
  };
  screens.register('settings', settingsScreen);
  // The 3D stage behind the menus: the cinematic scene on the main menu (moved right to leave room for it), the same scene at 30 fps
  // behind the other screens, the hangar showroom behind aircraft selection, nothing while flying.
  const BACKDROP = new Set(['main', 'about', 'modes', 'saves', 'shop', 'career', 'vip', 'emergency', 'maps', 'settings', ...Object.keys(EVENT_KINDS)]);
  screens.onShow = (name) => {
    const menuState = state.is(GameState.MENU);
    if (!stage) return;
    if (!menuState) { stage.show(null); return; }
    if (name === 'setup') stage.show('hangar');
    else if (BACKDROP.has(name)) stage.show('menu', { shift: name === 'main' && window.innerWidth / window.innerHeight > 1.15 ? 0.17 : 0, fps: name === 'main' ? 60 : 30 });
    else stage.show(null);
  };
  const intro = createIntro({ settings, onDone: () => screens.show('main') });
  uiRoot.append(intro);
  screens.show('main');
  intro.start();
  createNavigator({ ui: uiRoot, screens, input, settings, audio });

  session.onToast = (text) => flightHud.showToast(text);
  session.onSystemsChanged = () => flightHud.refreshSystems();

  // ---- settings -> live effects -----------------------------------------
  const applySetting = (key) => {
    const value = settings.get(key);
    switch (key) {
      case 'gfx_dynamicRes': adaptive.setEnabled(value); break;
      case 'gfx_fpsCap': loop.fpsCap = Number(value); adaptive.target = Number(value) === 30 ? 30 : 60; break;
      case 'showFps': hud.setFpsVisible(value); break;
      case 'hudScale': case 'textSize': {
        const text = Number(settings.get('textSize'));
        const scale = settings.get('hudScale') * text;
        hud.setScale(scale);
        flightHud.style.setProperty('--hud-scale', scale);
        document.documentElement.style.setProperty('--ui-zoom', String(text));
        break;
      }
      case 'highContrast': document.body.classList.toggle('high-contrast', value); break;
      case 'colorblind':
        document.body.classList.toggle('colorblind', value);
        setColorBlind(value);
        break;
      case 'hudOpacity': hud.setOpacity(value); flightHud.style.setProperty('--hud-opacity', value); break;
      case 'reduceMotion':
        document.body.classList.toggle('reduce-motion', value);
        session.cameras.reduceMotion = value;
        break;
      default: break; // masterVolume / preset are consumed by later phases
    }
  };
  // Every other gfx_* key goes to the renderer in one batch (a preset changes a dozen at once).
  let gfxQueued = false;
  const pushGraphics = () => {
    gfxQueued = false;
    const g = {};
    for (const key of Object.keys(SETTINGS_SCHEMA)) if (key.startsWith('gfx_')) g[key.slice(4)] = settings.get(key);
    if (settings.get('reduceMotion')) g.motionBlur = false;
    flightScene.setGraphics(g);
  };
  // Auto: when the lowest resolution is still too slow, step down one preset and say so.
  let autoTier = detectPreset();
  adaptive.onStruggle = () => {
    const next = lowerPreset(autoTier);
    if (settings.get('quality') !== 'auto' || !next || !GFX_PRESETS[next]) return;
    autoTier = next;
    applyGfxPreset(settings, next);
    adaptive.reset();
    flightHud.showToast(`Graphics lowered to ${next[0].toUpperCase()}${next.slice(1)} for a smoother flight`);
  };
  pushGraphics();
  ['showFps', 'hudScale', 'textSize', 'hudOpacity', 'reduceMotion', 'highContrast', 'colorblind'].forEach(applySetting);
  settings.on('change', ({ key, value }) => {
    if (key === 'quality' && value === 'auto') autoTier = detectPreset();
    if ((key.startsWith('gfx_') || key === 'reduceMotion') && !gfxQueued) { gfxQueued = true; queueMicrotask(pushGraphics); }
    applySetting(key);
  });

  // ---- game loop -----------------------------------------------------------
  let fpsFrames = 0;
  let fpsTime = 0;
  let hudCounter = 0;
  const loop = new GameLoop({
    update: (dt) => {
      if (state.is(GameState.FLYING) && !session.replaying) {
        session.update(dt);
        handleEvents();
        runner.update(dt);
      }
    },
    render: (alpha, frameDt) => {
      if (!state.is(GameState.FLYING, GameState.PAUSED) || !flightScene.built) return;
      session.render(state.is(GameState.PAUSED) ? 1 : alpha, frameDt);
      if (state.is(GameState.FLYING)) flightHud.frame();
      if (session.replaying) { replayBar.update(); if (++hudCounter % 3 === 0) engineSound.update(0.05, session.model.telemetry); return; }
      if (++hudCounter % 3 === 0 && session.model) updateHud();
    },
    onFrame: (frameDt) => {
      loop.timeScale = state.is(GameState.FLYING) && session.model && !session.replaying ? session.controls.time.scale : 1;
      if (state.is(GameState.FLYING)) adaptive.frame(frameDt);
      if (state.is(GameState.FLYING, GameState.PAUSED)) input.pollGamepad();
      fpsFrames++;
      fpsTime += frameDt;
      if (fpsTime >= 0.5) {
        hud.setFps(fpsFrames / fpsTime, adaptive.enabled ? adaptive.scale : null);
        settingsScreen.setFps(state.is(GameState.FLYING, GameState.PAUSED) ? fpsFrames / fpsTime : 0);
        fpsFrames = 0;
        fpsTime = 0;
      }
    },
  });

  /** The wind where the aircraft is, as the pilot feels it. */
  function windText(w, heading) {
    const kt = Math.hypot(w.x, w.z) / 0.514444;
    if (kt < 1.5) return '';
    const p = windParts(w, heading); const from = Math.round(((Math.atan2(-w.x, w.z) * 180) / Math.PI + 360) % 360 / 10) * 10 || 360;
    const side = Math.abs(p.cross) < 2 ? '' : ` ${Math.round(Math.abs(p.cross))} from ${p.cross > 0 ? 'right' : 'left'}`;
    return `WIND ${String(from).padStart(3, '0')}°/${Math.round(kt)}${side}`;
  }
  function updateHud() {
    const m = session.model;
    const tel = m.telemetry;
    engineSound.update(0.05, tel);
    flightHud.update(tel, {
      fixedGear: !m.spec.gear.retractable,
      assist: settings.get('flightAssist'),
      gearSpeed: m.spec.speeds.vapp * 1.4,
      windText: windText(session.windAtCamera, tel.heading),
      cameraLabel: `${session.cameras.mode} camera`,
      cameraMode: session.cameras.mode,
    });
  }
  function handleEvents() {
    const events = session.takeEvents();
    if (!events.length) return;
    runner.handleEvents(events);
    for (const e of events) {
      if (e.type === 'touchdown') { if (!session.model.airframe.wrecked) flightHud.showTouchdown(e); audio.touchdown(e.sink ?? 0); }
      else if (e.type === 'strike') flightHud.showToast('Airframe strike! Check your pitch attitude');
      else if (e.type === 'damage') {
        session.onDamage(e); flightHud.showToast(e.text); audio.damage(e);
      } else if (e.type === 'crash') { session.beginCrash(); showCrash(e.reason); input.releaseAll(); if (!e.survived) audio.crash(); }
      else if (e.type === 'failure') flightHud.onFailure(e);
    }
  }

  // ---- game-mode results -----------------------------------------------------
  const showDebrief = (res) => {
    clearTimeout(crashTimer);
    const buttons = [];
    const again = () => { pendingDebrief = false; restartFlight(); };
    if (res.event) {
      const list = EVENT_KINDS[res.mode].list; const next = list[list.findIndex((e) => e.id === res.event) + 1];
      buttons.push({ label: res.success && res.mode === 'school' ? 'Fly it again' : 'Try again', primary: !(res.success && next && (res.mode === 'school' || res.medal >= 3)), run: again });
      if (res.success && next) buttons.push({ label: `Next: ${next.title}`, primary: res.mode === 'school' || res.medal >= 3, run: () => { pendingDebrief = false; launch({ mode: res.mode, id: next.id }); } });
      buttons.push({ label: EVENT_KINDS[res.mode].title, run: () => leaveToMenu(res.mode) });
    } else if (res.mode === 'free') {
      buttons.push({ label: 'Continue flying', primary: true, run: () => { runner.result = null; state.go(GameState.FLYING); } });
      buttons.push({ label: 'Back to menu', run: () => leaveToMenu('modes') });
    } else if (res.mode === 'emergency') {
      buttons.push({ label: 'Fly this seed again', primary: !res.success, run: again });
      buttons.push({ label: 'New scenario', primary: res.success, run: () => { screenEls.emergency.setSeed(1 + Math.floor(Math.random() * 99999)); leaveToMenu('emergency'); } });
      buttons.push({ label: 'Back to menu', run: () => leaveToMenu('modes') });
    } else {
      if (res.job && res.success) buttons.push({ label: 'More jobs', primary: true, run: () => { leaveToMenu('career'); screenEls.career.select('job:0'); } });
      if (res.success && res.nextUnlocked) buttons.push({ label: 'Next mission', primary: true, run: () => { leaveToMenu(res.mode); screenEls[res.mode].select(res.nextId); } });
      buttons.push({ label: res.success ? 'Fly it again' : 'Retry', primary: !(res.success && (res.nextUnlocked || res.job)), run: again });
      buttons.push({ label: res.mode === 'vip' ? 'Escort list' : 'Mission list', run: () => { leaveToMenu(res.mode); if (res.missionId) screenEls[res.mode].select(res.missionId); } });
    }
    debrief.show(res, buttons, saves.active ? `Progress saved · ${saves.active.name} · ${Math.round(saves.active.money).toLocaleString('en-US')} cr` : '');
    input.releaseAll();
    pendingDebrief = true;
    state.go(GameState.PAUSED);
  };
  runner.on('flash', (f) => flightHud.flash(f));
  runner.on('gate', ({ hit, index }) => flightHud.hud.audio.gate(hit, Math.min(1, index / Math.max(1, (runner.mode?.gates?.length ?? 20)))));
  runner.on('result', (res) => {
    if (res.event && res.success) flightHud.hud.audio.fanfare(res.medal);
    if (res.crash) {
      const money = res.total < 0 ? `Repair bill ${Math.abs(res.total).toLocaleString('en-US')} cr.` : '';
      showCrash(res.subtitle, money);
      input.releaseAll();
      return;
    }
    // Let the touchdown report and the last toast be seen before the debrief takes over.
    setTimeout(() => { if (state.is(GameState.FLYING) && runner.result === res) showDebrief(res); }, res.success ? 1500 : 900);
  });
  window.addEventListener('pagehide', () => saves.autosave('close'));
  let warnedStorage = false;
  saves.on('saved', ({ ok }) => {
    if (ok || warnedStorage) return;
    warnedStorage = true;
    flightHud.showToast('Could not save: browser storage is unavailable. Export your pilot from Pilots and saves to keep it.');
  });

  // ---- state transitions ---------------------------------------------------
  state.on('change', async ({ to }) => {
    input.enabled = to === GameState.FLYING || to === GameState.PAUSED;
    const inFlight = to === GameState.FLYING || to === GameState.PAUSED;
    hud.classList.toggle('active', inFlight || to === GameState.MENU);
    flightHud.setVisible(inFlight);
    flightHud.setPaused(to === GameState.PAUSED);
    session.paused = to === GameState.PAUSED;
    audio.setFlying(to === GameState.FLYING);
    if (to === GameState.MENU || to === GameState.LOADING) engineSound.stopAll();
    if (to !== GameState.FLYING) input.releaseAll();
    if (to !== GameState.FLYING && document.pointerLockElement) document.exitPointerLock();

    switch (to) {
      case GameState.MENU:
        flightHud.classList.remove('replaying'); replayBar.close();
        saves.autosave('menu');
        runner.clear();
        flightHud.setMode(null);
        pauseMenu.setContext();
        clearCrash();
        session.dispose();
        openScreen(menuScreen);
        menuScreen = 'main';
        break;
      case GameState.LOADING:
        screens.show('loading');
        { const info = runner.active ? runner.mode : null; const o = selection; const spec = getAircraft(o.aircraftId);
          loadingScreen.describe({ mapId: o.mapId, kicker: info ? { free: 'Free Flight', career: 'Career', vip: 'VIP Escort', emergency: 'Emergency' }[runner.kind] ?? EVENT_KINDS[runner.kind]?.title : 'Quick Flight', title: info?.title && runner.kind !== 'free' && runner.kind !== 'emergency' ? info.title : MAPS[o.mapId].name, meta: `${spec.name} · ${MAPS[o.mapId].name}${o.hour != null ? ` · ${String(Math.floor(o.hour)).padStart(2, '0')}:${String(Math.round((o.hour % 1) * 60) % 60).padStart(2, '0')}` : ''}` }); }
        loadingScreen.setProgress(0, 'Starting…');
        try {
          await session.start({ ...selection, onProgress: (fraction, label) => loadingScreen.setProgress(fraction, label) });
          loadingScreen.setProgress(1, 'Ready');
        } catch (err) {
          console.error('Failed to start the flight', err);
          loadingScreen.setProgress(0, 'Loading failed. Returning to menu…');
          await new Promise((r) => setTimeout(r, 1500));
          if (state.is(GameState.LOADING)) state.go(GameState.MENU);
          break;
        }
        clearCrash();
        engineSound.attach(session.model);
        if (runner.active) {
          runner.attach();
          flightHud.setMode({
            event: !!EVENT_KINDS[runner.kind], info: () => runner.info(), perks: EVENT_KINDS[runner.kind] ? ['approach', 'gpws'] : saves.active?.upgrades ?? [],
            retryLabel: runner.kind === 'free' ? 'Restart flight' : 'Retry', selectLabel: runner.kind === 'free' ? 'Choose aircraft' : 'Mode menu',
          });
          const info = runner.info();
          pauseMenu.setContext(`${info.title}${info.subtitle ? ` · ${info.subtitle}` : ''}`, runner.kind === 'free' ? 'Restart flight' : 'Retry', 'Quit to mode menu');
        } else {
          flightHud.setMode(null);
          pauseMenu.setContext();
        }
        flightHud.bind(session);
        announceStart();
        if (state.is(GameState.LOADING)) state.go(GameState.FLYING);
        break;
      case GameState.FLYING:
        pendingDebrief = false;
        adaptive.reset();
        screens.show(null);
        loop.resetClock();
        break;
      case GameState.PAUSED:
        if (pendingDebrief) screens.show('debrief');
        else { saves.autosave('pause'); screens.show('pause'); }
        break;
      default: break;
    }
  });

  input.on('press', (action) => {
    if (session.replaying) return;
    if (action === 'replay' && state.is(GameState.FLYING)) { openReplay(); return; }
    if (state.is(GameState.FLYING)) flightHud.handleAction(action);
    if (action === 'screenshot' && state.is(GameState.FLYING, GameState.PAUSED) && flightScene.built) {
      // Render and read the canvas in the same task so the buffer is still valid.
      flightScene.render();
      flightScene.renderer.domElement.toBlob((blob) => {
        if (!blob) return;
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `flightsim-${new Date().toISOString().replace(/[:.]/g, '-')}.png`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
        flightHud.showToast('Screenshot saved');
      }, 'image/png');
    }
    if (action === 'pause') {
      if (state.is(GameState.FLYING)) state.go(GameState.PAUSED);
      else if (state.is(GameState.PAUSED) && screens.current === 'pause') state.go(GameState.FLYING);
    }
  });
  window.addEventListener('keydown', (e) => {
    // Enter restarts after a crash.
    if (e.code === 'Enter' && session.model?.crashed && !session.replaying && state.is(GameState.FLYING)) restartFlight();
  });

  // Auto-pause when the tab loses focus mid-flight.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state.is(GameState.FLYING)) state.go(GameState.PAUSED);
  });

  // ---- pointer + window events --------------------------------------------
  // Mouse drag orbits the camera; on touch, one finger orbits and two fingers pinch to zoom.
  // Deltas are tracked here because touch events carry no movementX/Y.
  const pointers = new Map();
  let pinchDist = 0;
  canvas.addEventListener('pointerdown', (e) => {
    if (!state.is(GameState.FLYING)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinchDist = Math.hypot(a.x - b.x, a.y - b.y); }
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    const prev = pointers.get(e.pointerId);
    if (!prev || !state.is(GameState.FLYING)) return;
    const dx = e.clientX - prev.x; const dy = e.clientY - prev.y;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinchDist) session.cameras.zoom((pinchDist - d) * 3);
      pinchDist = d;
    } else {
      session.cameras.drag(dx, dy);
    }
  });
  const endDrag = (e) => {
    pointers.delete(e.pointerId);
    pinchDist = 0;
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('wheel', (e) => {
    if (!state.is(GameState.FLYING)) return;
    e.preventDefault();
    session.cameras.zoom(e.deltaY);
  }, { passive: false });
  window.addEventListener('resize', () => flightScene.resize());

  installErrorHandling({
    root: uiRoot, canvas,
    onError: () => { saves.autosave('error'); if (state.is(GameState.FLYING)) state.go(GameState.PAUSED); },
    onMenu: () => { if (!state.is(GameState.MENU)) state.go(GameState.MENU); },
  });
  ['gfx_dynamicRes', 'gfx_fpsCap'].forEach(applySetting);
  loop.start();

  // Handle for debugging and automated playtests.
  window.__flightsim = { loop, stage, state, settings, bindings, input, scene: flightScene, session, setupScreen, startFlight, hud: flightHud, saves, runner, launch, screens, openScreen, showDebrief, audio, engineSound };
}
