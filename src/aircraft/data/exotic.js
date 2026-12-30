// The special aircraft: record breakers, stealth, vertical landing, rockets and hypersonics.
// Real aircraft use published figures (mass, wing, thrust, limits) rounded for the simulation; the
// Nightfall is an original design. `craft` fills in what follows from size and mass.

function craft(o) {
  const m = o.mass.ref;
  const L = o.geometry.length;
  const b = o.wing.span;
  const aero = {
    cl0: 0.03, cd0: 0.02, oswald: 0.78, gearCd: 0.018, speedbrakeCd: 0.03,
    cm0: 0.0, cmAlpha: -0.18, cmq: -5, cmDe: 0.6,
    clBeta: -0.05, clp: -0.24, clr: 0.05, clDa: 0.2, clDr: 0.01,
    cnBeta: 0.13, cnr: -0.24, cnDr: 0.07, cnDa: -0.01,
    cyBeta: -0.7, cyDr: 0.18, machCrit: 0.92, waveDrag: 0.02, hyper: 0.35,
    ...o.aero,
  };
  return {
    ...o,
    engines: { ...o.engines, spec: { fuelLapse: true, ...o.engines.spec } },
    aero,
    inertia: o.inertia ?? { roll: m * (0.13 * b) ** 2 * (o.rollInertia ?? 1), pitch: m * (0.17 * L) ** 2, yaw: m * (0.18 * L) ** 2 },
    cg: o.cg ?? { empty: 0.32, full: 0.33, ref: 0.32 },
    controls: { elevatorUp: 25, elevatorDown: 22, aileron: 20, rudder: 25, rate: 60, ...o.controls },
    fcs: { type: 'fbw', nzMax: 7, nzMin: -2.5, alphaLimit: 20, rollRate: 150, kq: 2.5, kp: 0.6, groundPitch: 0.8, ...o.fcs },
    flaps: o.flaps ?? { rate: 10, takeoffStage: 0, landingStage: 0, stages: [{ deg: 0, vs: o.stall, cd: 0 }] },
  };
}

const gear = (nose, x, y, z, o = {}) => ({
  retractable: true, transitTime: 7, travel: 0.35, wheelRadius: 0.4, brakeMu: 0.55, steerMax: 40,
  nose: { x: nose, y, z: 0 }, mainLeft: { x, y, z: -z }, mainRight: { x, y, z }, ...o,
});
const fighterFlaps = (vs) => ({
  rate: 12, takeoffStage: 1, landingStage: 2,
  stages: [{ deg: 0, vs, cd: 0 }, { deg: 15, vs: vs - 8, cd: 0.012, cm: -0.01 }, { deg: 30, vs: vs - 15, cd: 0.035, cm: -0.02 }],
});

export const concorde = craft({
  id: 'concorde', name: 'Concorde', maker: 'Supersonic airliner', class: 'Airliner', registration: 'G-SSTX',
  blurb: 'A hundred passengers at twice the speed of sound. Droop the nose, light the reheat, pump the fuel aft.',
  mass: { empty: 78700, payload: 9000, fuelCapacity: 95000, fuelStart: 42000, ref: 120000 },
  wing: { area: 358, span: 25.6, chord: 18, sweep: 55 }, stall: 132,
  aero: { cl0: 0.02, vortex: 3.5, cd0: 0.0095, waveDrag: 0.0085, machCrit: 0.95, gearCd: 0.012, speedbrakeCd: 0, cmDe: 0.4, clDa: 0.16 },
  fcs: { nzMax: 2.5, nzMin: -0.8, alphaLimit: 22, rollRate: 40 },
  gear: gear(18.2, -2.1, -5.3, 3.86, { transitTime: 10, travel: 0.5, wheelRadius: 0.6, steerMax: 60 }),
  strike: [{ x: -27, y: 1.4, z: 0 }, { x: -14, y: -0.5, z: -12.4 }, { x: -14, y: -0.5, z: 12.4 }, { x: 0, y: -1.7, z: 0 }, { x: -13, y: -2.9, z: -5.3 }, { x: -13, y: -2.9, z: 5.3 }],
  engines: {
    spec: { type: 'turbofan', afterburner: true, thrust: 169000, thrustDry: 139000, abThreshold: 0.85, altitudeLapse: 0.78, machSlope: 0.42, idle: 0.2, spoolUp: 5, spoolDown: 4, fuelFlowIdle: 0.3, fuelFlowMax: 2.6, fuelFlowAb: 5.6, rpmMax: 100 },
    positions: [-6.4, -4.6, 4.6, 6.4].map((z) => ({ x: -12, y: -1.6, z })),
  },
  limits: { vne: 540, mmo: 2.1, nzPos: 2.5, nzNeg: -1, hardLanding: 2.6, crashLanding: 4.4, tmax: 140 },
  speeds: { cruise: 350, climb: 390, climbMach: 2.02, vr: 185, vx: 220, vy: 280, vapp: 168, vfe: 260, vno: 480 },
  features: ['nose', 'reheat', 'fuelTrim', 'reverse', 'autobrake', 'belts'],
  livery: { base: '#f5f6f7', stripe: '#1c2f63', stripe2: '#c22a35', belly: '#e9ebee', wing: '#eef0f2', tip: 0x1c2f63, roughness: 0.3 },
  cockpit: { eye: { x: 24, y: 0.8, z: -0.5 }, panel: 'concorde', seats: 100, yoke: 'yoke' },
  minRunway: 3000, ceiling: 60000, geometry: { wingHeight: -0.9, length: 61.7 },
});

export const shuttle = craft({
  id: 'shuttle', name: 'Space Shuttle Orbiter', maker: 'Spaceplane', class: 'Spacecraft', registration: 'OV-107',
  blurb: 'A hundred-tonne glider that comes home from space. Reaction jets up high, wings lower down, one try at the runway.',
  mass: { empty: 78000, payload: 9000, fuelCapacity: 34000, fuelStart: 34000, ref: 95000 },
  wing: { area: 250, span: 23.8, chord: 12, sweep: 45 }, stall: 158,
  aero: { cl0: 0.0, vortex: 1.6, cd0: 0.052, oswald: 0.68, waveDrag: 0.05, hyper: 0.3, gearCd: 0.015, speedbrakeCd: 0.075, cmDe: 0.5, clDa: 0.17 },
  fcs: { nzMax: 2.6, nzMin: -0.8, alphaLimit: 22, rollRate: 45 },
  gear: gear(16.5, -1.6, -4.6, 3.45, { transitTime: 5, travel: 0.5, wheelRadius: 0.56, steerMax: 20 }),
  strike: [{ x: -15.5, y: -1.8, z: 0 }, { x: -9.5, y: -1.9, z: -11.6 }, { x: -9.5, y: -1.9, z: 11.6 }, { x: 0, y: -2.6, z: 0 }, { x: 14, y: -1.8, z: 0 }],
  engines: {
    spec: { type: 'rocket', thrust: 900000, idle: 0.02, spoolUp: 1.4, spoolDown: 0.7, isp: 430, fuelFlowIdle: 0, fuelFlowMax: 450, rpmMax: 100 },
    positions: [{ x: -16, y: 0.6, z: 0 }, { x: -16, y: 0, z: -1.6 }, { x: -16, y: 0, z: 1.6 }],
  },
  limits: { vne: 480, mmo: 26, nzPos: 3, nzNeg: -1.2, hardLanding: 2.9, crashLanding: 4.6, tmax: 1650 },
  speeds: { cruise: 280, climb: 320, vr: 190, vx: 260, vy: 300, vapp: 205, vfe: 300, vno: 330 },
  features: ['rocket', 'rcs', 'oms', 'payload', 'chute', 'autobrake'],
  chuteArea: 60, entryAlpha: 22, glider: { angle: 19, speed: 290, aim: 800 },
  airStart: { altitude: 25000, speed: 260, fuel: 0 }, finalStart: { distance: 9000, angle: 17.5, speed: 285, fuel: 0 },
  livery: { base: '#eceded', stripe: '#1a1d22', stripe2: '#1a1d22', belly: '#17191c', wing: '#e6e7e6', tip: 0x17191c, roughness: 0.75 },
  cockpit: { eye: { x: 14, y: 1.6, z: -0.6 }, panel: 'shuttle', seats: 7, yoke: 'stick' },
  minRunway: 3000, ceiling: 400000, geometry: { wingHeight: -1.6, length: 37.2 },
});

export const blackbird = craft({
  id: 'blackbird', name: 'SR-71 Blackbird', maker: 'Mach 3 reconnaissance', class: 'Military', registration: '61-7990',
  blurb: 'The fastest jet ever flown by a crew. Mach 3.2 at 80,000 ft, if you keep the inlet spikes happy.',
  mass: { empty: 27200, payload: 1600, fuelCapacity: 36000, fuelStart: 18000, ref: 45000 },
  wing: { area: 167, span: 16.9, chord: 11.5, sweep: 52 }, stall: 138,
  aero: { cl0: 0.0, vortex: 2.4, cd0: 0.0135, waveDrag: 0.013, machCrit: 0.93, hyper: 0.4, gearCd: 0.015, speedbrakeCd: 0, cmDe: 0.4, clDa: 0.13 },
  fcs: { nzMax: 3.2, nzMin: -0.5, alphaLimit: 16, rollRate: 70 },
  gear: gear(12.3, -1.4, -3.3, 2.55, { wheelRadius: 0.35 }),
  strike: [{ x: -13.5, y: 0.0, z: 0 }, { x: -9, y: 0, z: -8.4 }, { x: -9, y: 0, z: 8.4 }, { x: 0, y: -0.9, z: 0 }],
  engines: {
    spec: { type: 'turbofan', afterburner: true, thrust: 151000, thrustDry: 111000, abThreshold: 0.8, altitudeLapse: 0.72, machSlope: 0.52, idle: 0.2, spoolUp: 5, spoolDown: 4, fuelFlowIdle: 0.3, fuelFlowMax: 2.4, fuelFlowAb: 5.4, rpmMax: 100 },
    positions: [{ x: -6, y: 0, z: -4.6 }, { x: -6, y: 0, z: 4.6 }],
  },
  limits: { vne: 500, mmo: 3.4, nzPos: 3.5, nzNeg: -1, hardLanding: 2.8, crashLanding: 4.6, tmax: 430 },
  speeds: { cruise: 380, climb: 390, climbMach: 3.2, vr: 180, vx: 250, vy: 400, vapp: 165, vfe: 260, vno: 450 },
  features: ['inletAuto', 'spike', 'restart', 'reheat', 'chute', 'nvg'],
  chuteArea: 60,
  livery: { base: '#1d2026', belly: '#181b20', wing: '#1b1e24', roughness: 0.62, metalness: 0.1, regColor: '#8b2f2f', tip: 0x14161a },
  cockpit: { eye: { x: 9.5, y: 0.8, z: 0 }, panel: 'blackbird', seats: 2, yoke: 'stick' },
  minRunway: 2200, ceiling: 85000, geometry: { wingHeight: 0, length: 32.7 },
});

export const x15 = craft({
  id: 'x15', name: 'X-15', maker: 'Rocket research aircraft', class: 'Experimental', registration: '66672',
  blurb: 'Rocket plane, dropped at 45,000 ft. About ninety seconds of thrust, then it is all energy and nerve.',
  mass: { empty: 6620, payload: 120, fuelCapacity: 8400, fuelStart: 8400, ref: 7600 },
  wing: { area: 18.6, span: 6.8, chord: 3.1, sweep: 25 }, stall: 158, rollInertia: 2,
  aero: { cl0: 0.02, vortex: 0.6, cd0: 0.045, oswald: 0.75, waveDrag: 0.05, hyper: 0.35, gearCd: 0.03, speedbrakeCd: 0.09, clDa: 0.2 },
  fcs: { nzMax: 6, nzMin: -2, alphaLimit: 20, rollRate: 120 },
  gear: gear(5.2, -2.6, -1.75, 1.35, { travel: 0.3, transitTime: 2, wheelRadius: 0.2, brakeMu: 0.32, skids: true }),
  strike: [{ x: -7, y: -0.9, z: 0 }, { x: -1.5, y: 0, z: -3.3 }, { x: -1.5, y: 0, z: 3.3 }, { x: 2, y: -0.75, z: 0 }],
  engines: {
    spec: { type: 'rocket', thrust: 300000, idle: 0.02, spoolUp: 0.9, spoolDown: 0.4, isp: 279, fuelFlowIdle: 0, fuelFlowMax: 105, rpmMax: 100 },
    positions: [{ x: -7.4, y: 0, z: 0 }],
  },
  limits: { vne: 850, mmo: 7.2, nzPos: 7.5, nzNeg: -3, hardLanding: 3.4, crashLanding: 5.4, tmax: 900 },
  speeds: { cruise: 300, climb: 340, vr: 185, vx: 280, vy: 320, vapp: 205, vfe: 300, vno: 600 },
  features: ['rocket', 'rcs', 'ventral', 'eject'],
  entryAlpha: 12, glider: { angle: 15, speed: 280 },
  airStart: { altitude: 13700, speed: 220 }, finalStart: { distance: 7500, angle: 14, speed: 280, fuel: 0 },
  livery: { base: '#16181c', belly: '#121418', wing: '#15171b', roughness: 0.5, metalness: 0.35, regColor: '#e8e8e8', tip: 0x1a1c20 },
  cockpit: { eye: { x: 4.6, y: 0.7, z: 0 }, panel: 'x15', seats: 1, yoke: 'stick' },
  minRunway: 2600, ceiling: 350000, geometry: { wingHeight: 0, length: 15.5 },
});

export const x43 = craft({
  id: 'x43', name: 'X-43A Hyper-X', maker: 'Scramjet demonstrator', class: 'Experimental', registration: 'NX-43A',
  blurb: 'A flying engine. Ride the booster past Mach 6, separate, open the cowl and light the scramjet.',
  mass: { empty: 1300, payload: 20, fuelCapacity: 160, fuelStart: 160, ref: 1450 },
  wing: { area: 6.2, span: 2.1, chord: 2.9, sweep: 40 }, stall: 175, rollInertia: 5,
  aero: { cl0: 0.02, vortex: 1.0, cd0: 0.021, oswald: 0.8, waveDrag: 0.03, hyper: 0.4, gearCd: 0.05, speedbrakeCd: 0.12, clDa: 0.16 },
  fcs: { nzMax: 5, nzMin: -2, alphaLimit: 17, rollRate: 120 },
  gear: gear(1.35, -0.55, -0.75, 0.55, { travel: 0.14, transitTime: 1.5, wheelRadius: 0.1, brakeMu: 0.35, skids: true }),
  strike: [{ x: -1.8, y: -0.25, z: 0 }, { x: -1.2, y: 0, z: -1 }, { x: -1.2, y: 0, z: 1 }, { x: 0.4, y: -0.35, z: 0 }],
  engines: {
    spec: { type: 'combined', turbine: false, thrust: 1, thrustDry: 1, capture: 0.42, idle: 0.12, spoolUp: 0.8, spoolDown: 0.5, isp: 2600, fuelFlowIdle: 0, fuelFlowMax: 0.8, rpmMax: 100 },
    positions: [{ x: -0.8, y: -0.2, z: 0 }],
  },
  limits: { vne: 1100, mmo: 11, nzPos: 8, nzNeg: -4, hardLanding: 4, crashLanding: 6.5, tmax: 1900 },
  speeds: { cruise: 300, climb: 480, vr: 190, vx: 300, vy: 400, vapp: 220, vfe: 320, vno: 800 },
  features: ['booster', 'separate', 'cowl', 'rcs'],
  entryAlpha: 6, glider: { angle: 18, speed: 300, short: 700, spiral: 0.25 }, remote: true,
  airStart: { altitude: 12200, speed: 270 }, finalStart: { distance: 7000, angle: 14, speed: 290 },
  livery: { base: '#23262b', belly: '#17191d', wing: '#1c1f24', roughness: 0.55, metalness: 0.1, regColor: '#e8e8e8', tip: 0xd9dce0 },
  cockpit: { eye: { x: 0.9, y: 0.4, z: 0 }, panel: 'x43', seats: 0, yoke: 'stick' },
  minRunway: 2600, ceiling: 120000, geometry: { wingHeight: 0, length: 3.7 },
});

export const nightfall = craft({
  id: 'nightfall', name: 'Nightfall H-10', maker: 'Hypersonic prototype', class: 'Experimental', registration: 'X-NF10',
  blurb: 'An original Mach 10 design: one engine that turns from turbine to ramjet to scramjet as you climb and accelerate.',
  mass: { empty: 17500, payload: 300, fuelCapacity: 21000, fuelStart: 17000, ref: 27000 },
  wing: { area: 142, span: 14.6, chord: 14, sweep: 52 }, stall: 132,
  aero: { cl0: 0.0, vortex: 2.3, cd0: 0.0105, oswald: 0.8, waveDrag: 0.011, machCrit: 0.95, hyper: 0.3, gearCd: 0.014, speedbrakeCd: 0.025, cmDe: 0.42, clDa: 0.13 },
  fcs: { nzMax: 5, nzMin: -1.5, alphaLimit: 17, rollRate: 110 },
  gear: gear(9.4, -2.2, -3.1, 2.3, { wheelRadius: 0.42 }),
  strike: [{ x: -14, y: -0.1, z: 0 }, { x: -11, y: 0.1, z: -7.2 }, { x: -11, y: 0.1, z: 7.2 }, { x: 0, y: -1.5, z: 0 }],
  engines: {
    spec: { type: 'combined', afterburner: true, thrust: 170000, thrustDry: 112000, abThreshold: 0.85, capture: 2.6, idle: 0.12, spoolUp: 3, spoolDown: 2, isp: 3000, fuelFlowIdle: 0.12, fuelFlowMax: 3, fuelFlowAb: 5, rpmMax: 100 },
    positions: [{ x: -11, y: -0.6, z: -1.5 }, { x: -11, y: -0.6, z: 1.5 }],
  },
  limits: { vne: 650, mmo: 10.6, nzPos: 6, nzNeg: -2, hardLanding: 3, crashLanding: 5, tmax: 1150 },
  speeds: { cruise: 380, climb: 500, climbMach: 10, vr: 165, vx: 260, vy: 420, vapp: 158, vfe: 280, vno: 600 },
  features: ['cycle', 'cooling', 'shield', 'rcs', 'stealth', 'chute', 'reheat'],
  chuteArea: 15, entryAlpha: 7,
  livery: { base: '#2b2f38', belly: '#22252c', wing: '#292d35', roughness: 0.42, metalness: 0.25, regColor: '#c9763a', tip: 0xc9763a },
  cockpit: { eye: { x: 7.6, y: 0.7, z: 0 }, panel: 'nightfall', seats: 1, yoke: 'stick' },
  minRunway: 2000, ceiling: 130000, geometry: { wingHeight: 0, length: 30 },
});

export const raptor = craft({
  id: 'raptor', name: 'F-22 Raptor', maker: 'Stealth air superiority', class: 'Fighter', registration: '09-4022',
  blurb: 'Supercruise without afterburner, nozzles that steer, and a radar echo the size of a marble.',
  mass: { empty: 19700, payload: 500, fuelCapacity: 8200, fuelStart: 5200, ref: 25000 },
  wing: { area: 78, span: 13.56, chord: 7.1, sweep: 42 }, stall: 118, flaps: fighterFlaps(118),
  aero: { cl0: 0.04, vortex: 1.4, cd0: 0.0155, waveDrag: 0.018, hyper: 0.3, speedbrakeCd: 0.04, clDa: 0.26 },
  fcs: { nzMax: 9, nzMin: -3, alphaLimit: 26, vectorAlpha: 60, rollRate: 260 },
  gear: gear(5.3, -0.95, -2.15, 1.62, { wheelRadius: 0.38, transitTime: 5 }),
  strike: [{ x: -8.6, y: -0.3, z: 0 }, { x: -4, y: 0, z: -6.6 }, { x: -4, y: 0, z: 6.6 }, { x: 1, y: -1.05, z: 0 }],
  engines: {
    spec: { type: 'turbofan', afterburner: true, thrust: 156000, thrustDry: 116000, abThreshold: 0.85, altitudeLapse: 0.74, machSlope: 0.3, idle: 0.2, spoolUp: 2.8, spoolDown: 2, fuelFlowIdle: 0.12, fuelFlowMax: 2.0, fuelFlowAb: 6, rpmMax: 100 },
    positions: [{ x: -7.6, y: 0, z: -0.85 }, { x: -7.6, y: 0, z: 0.85 }],
  },
  limits: { vne: 800, mmo: 2.3, nzPos: 9.5, nzNeg: -3.5, hardLanding: 4, crashLanding: 6.2 },
  speeds: { cruise: 380, vr: 140, vx: 260, vy: 380, vapp: 140, vfe: 280, vno: 750 },
  features: ['vector', 'stealth', 'bay', 'reheat', 'flares', 'nvg', 'eject'],
  livery: { base: '#7f8890', belly: '#767f87', wing: '#7a838b', roughness: 0.42, metalness: 0.3, regColor: '#3b4148', tip: 0x5d656d },
  cockpit: { eye: { x: 5, y: 1, z: 0 }, panel: 'raptor', seats: 1, yoke: 'stick' },
  minRunway: 900, ceiling: 62000, geometry: { wingHeight: 0, length: 18.9 },
});

export const lightning = craft({
  id: 'lightning', name: 'F-35B Lightning II', maker: 'Vertical-landing stealth fighter', class: 'Fighter', registration: '16-9621',
  blurb: 'Stops in mid-air. Open the lift fan, swivel the nozzle and set it down on a taxiway.',
  mass: { empty: 14650, payload: 200, fuelCapacity: 6100, fuelStart: 2600, ref: 18000 },
  wing: { area: 42.7, span: 10.7, chord: 4.6, sweep: 34 }, stall: 126, flaps: fighterFlaps(126),
  aero: { cl0: 0.05, vortex: 1.1, cd0: 0.0195, waveDrag: 0.028, hyper: 0.2, speedbrakeCd: 0.035, clDa: 0.28 },
  fcs: { nzMax: 7, nzMin: -3, alphaLimit: 27, rollRate: 240 },
  gear: gear(4.3, -0.95, -2.0, 1.95, { wheelRadius: 0.36, transitTime: 5 }),
  strike: [{ x: -7.2, y: -0.2, z: 0 }, { x: -2.6, y: 0.1, z: -5.2 }, { x: -2.6, y: 0.1, z: 5.2 }, { x: 1, y: -1.15, z: 0 }],
  engines: {
    spec: { type: 'turbofan', afterburner: true, thrust: 191000, thrustDry: 125000, abThreshold: 0.85, liftGain: 1.75, altitudeLapse: 0.78, machSlope: 0.25, idle: 0.2, spoolUp: 2.8, spoolDown: 2, fuelFlowIdle: 0.15, fuelFlowMax: 2.6, fuelFlowAb: 7, rpmMax: 100 },
    positions: [{ x: -6, y: 0, z: 0 }],
  },
  limits: { vne: 700, mmo: 1.65, nzPos: 7.5, nzNeg: -3, hardLanding: 4, crashLanding: 6.2 },
  speeds: { cruise: 360, vr: 150, vx: 260, vy: 360, vapp: 148, vfe: 280, vno: 650 },
  features: ['stovl', 'hover', 'stealth', 'bay', 'nvg', 'flares', 'eject'],
  livery: { base: '#6f777f', belly: '#6a727a', wing: '#6c747c', roughness: 0.5, metalness: 0.2, regColor: '#33393f', tip: 0x565e66 },
  cockpit: { eye: { x: 4, y: 0.95, z: 0 }, panel: 'lightning', seats: 1, yoke: 'stick' },
  minRunway: 900, ceiling: 50000, geometry: { wingHeight: 0, length: 15.6 },
});

export const tomcat = craft({
  id: 'tomcat', name: 'F-14 Tomcat', maker: 'Swing-wing interceptor', class: 'Fighter', registration: '16-3904',
  blurb: 'Wings out to land, wings back to run. The computer sweeps them for you, or take the lever yourself.',
  mass: { empty: 19840, payload: 700, fuelCapacity: 7300, fuelStart: 5000, ref: 26000 },
  wing: { area: 88, span: 19.5, chord: 4.9, sweep: 20 }, stall: 116, flaps: fighterFlaps(116),
  aero: { cl0: 0.05, vortex: 0.7, cd0: 0.0145, waveDrag: 0.017, machCrit: 0.82, hyper: 0.25, speedbrakeCd: 0.05, clDa: 0.17 },
  fcs: { nzMax: 7.5, nzMin: -3, alphaLimit: 24, rollRate: 180 },
  gear: gear(5.4, -1.35, -2.5, 2.5, { wheelRadius: 0.42, transitTime: 6 }),
  strike: [{ x: -9, y: -0.6, z: 0 }, { x: -2, y: 0, z: -9.3 }, { x: -2, y: 0, z: 9.3 }, { x: 1, y: -1.3, z: 0 }],
  engines: {
    spec: { type: 'turbofan', afterburner: true, thrust: 124000, thrustDry: 73000, abThreshold: 0.85, altitudeLapse: 0.76, machSlope: 0.32, idle: 0.2, spoolUp: 3.2, spoolDown: 2.2, fuelFlowIdle: 0.12, fuelFlowMax: 1.4, fuelFlowAb: 5.5, rpmMax: 100 },
    positions: [{ x: -8, y: -0.4, z: -1.4 }, { x: -8, y: -0.4, z: 1.4 }],
  },
  limits: { vne: 780, mmo: 2.35, nzPos: 8, nzNeg: -3.5, hardLanding: 4.6, crashLanding: 7 },
  speeds: { cruise: 340, vr: 140, vx: 250, vy: 350, vapp: 137, vfe: 260, vno: 700 },
  features: ['sweepAuto', 'sweep', 'reheat', 'smoke', 'flares', 'nvg', 'eject'],
  livery: { base: '#8d959d', belly: '#c3c8cc', wing: '#8b939b', roughness: 0.5, metalness: 0.15, regColor: '#23272c', tip: 0x3a4047 },
  cockpit: { eye: { x: 6, y: 1.1, z: 0 }, panel: 'tomcat', seats: 2, yoke: 'stick' },
  minRunway: 900, ceiling: 53000, geometry: { wingHeight: 0.3, length: 19.1 },
});

export const spirit = craft({
  id: 'spirit', name: 'B-2 Spirit', maker: 'Stealth bomber', class: 'Military', registration: '82-1070',
  blurb: 'All wing, no tail. Split rudders at the tips steer and slow it; radar barely knows it is there.',
  mass: { empty: 71700, payload: 9000, fuelCapacity: 75000, fuelStart: 32000, ref: 115000 },
  wing: { area: 478, span: 52.4, chord: 10.5, sweep: 33 }, stall: 112,
  aero: { cl0: 0.08, cd0: 0.0085, oswald: 0.86, waveDrag: 0.03, machCrit: 0.84, hyper: 0, gearCd: 0.012, speedbrakeCd: 0.03, cmAlpha: -0.12, cmDe: 0.3, cmq: -3.5, clp: -0.42, clDa: 0.2, cnBeta: 0.035, cnr: -0.1, cnDr: 0.03, cyBeta: -0.15 },
  fcs: { nzMax: 2.2, nzMin: -0.6, alphaLimit: 14, rollRate: 28 },
  gear: gear(6.4, -1.4, -3.9, 6.1, { transitTime: 10, travel: 0.5, wheelRadius: 0.56, steerMax: 60 }),
  strike: [{ x: -9, y: -0.4, z: 0 }, { x: -8.5, y: 0.2, z: -26 }, { x: -8.5, y: 0.2, z: 26 }, { x: 0, y: -1.6, z: 0 }],
  engines: {
    spec: { type: 'turbofan', thrust: 77000, altitudeLapse: 0.8, machSlope: -0.35, idle: 0.2, spoolUp: 5, spoolDown: 4, fuelFlowIdle: 0.1, fuelFlowMax: 1.0, rpmMax: 100 },
    positions: [-5.4, -3.9, 3.9, 5.4].map((z) => ({ x: -3, y: 0.6, z })),
  },
  limits: { vne: 460, mmo: 0.95, nzPos: 2.6, nzNeg: -1, hardLanding: 2.4, crashLanding: 4 },
  speeds: { cruise: 300, vr: 135, vx: 170, vy: 250, vapp: 138, vfe: 250, vno: 420 },
  features: ['stealth', 'bay', 'reverse', 'autobrake', 'spoilers', 'nvg'],
  livery: { base: '#3b4047', belly: '#363b41', wing: '#393e45', roughness: 0.6, metalness: 0.1, regColor: '#22262b', tip: 0x33383e },
  cockpit: { eye: { x: 7, y: 1.6, z: -0.6 }, panel: 'spirit', seats: 2, yoke: 'stick' },
  minRunway: 2000, ceiling: 50000, geometry: { wingHeight: 0, length: 21 },
});

export const osprey = craft({
  id: 'osprey', name: 'V-22 Osprey', maker: 'Tiltrotor', class: 'Tiltrotor', registration: '16-8027',
  blurb: 'Takes off like a helicopter, tilts its rotors and flies away like an aeroplane.',
  mass: { empty: 15000, payload: 1800, fuelCapacity: 5000, fuelStart: 2600, ref: 19500 },
  wing: { area: 35.5, span: 14.2, chord: 2.55, sweep: -5 }, stall: 118, rollInertia: 6,
  flaps: { rate: 8, takeoffStage: 1, landingStage: 2, stages: [{ deg: 0, vs: 118, cd: 0 }, { deg: 20, vs: 104, cd: 0.02 }, { deg: 40, vs: 96, cd: 0.05 }] },
  aero: { cl0: 0.25, cd0: 0.042, oswald: 0.85, waveDrag: 0.05, machCrit: 0.55, hyper: 0, gearCd: 0.03, speedbrakeCd: 0, cmAlpha: -0.8, cmq: -16, cmDe: 1.1, clp: -0.45, clDa: 0.26 },
  fcs: { nzMax: 3, nzMin: -0.8, alphaLimit: 16, rollRate: 60 },
  gear: gear(6.3, -1.1, -2.3, 2.3, { wheelRadius: 0.36, transitTime: 6 }),
  strike: [{ x: -8.5, y: 0.2, z: 0 }, { x: 0, y: -1.45, z: 0 }, { x: 6.5, y: -1.2, z: 0 }],
  engines: {
    spec: { type: 'turboprop', power: 4590000, staticThrust: 152000, propEfficiency: 0.82, propArea: 105, idle: 0.2, spoolUp: 2.4, spoolDown: 2, fuelFlowIdle: 0.05, fuelFlowMax: 0.32, rpmMax: 100 },
    positions: [{ x: 0, y: 1.2, z: -7.1 }, { x: 0, y: 1.2, z: 7.1 }],
  },
  limits: { vne: 320, mmo: 0.55, nzPos: 4, nzNeg: -1, hardLanding: 4, crashLanding: 6.5 },
  speeds: { cruise: 230, vr: 118, vx: 140, vy: 160, vapp: 130, vfe: 200, vno: 280 },
  features: ['nacelle', 'autoNacelle', 'hover', 'flares', 'nvg'],
  livery: { base: '#8a9298', belly: '#9aa1a6', wing: '#868e94', roughness: 0.6, metalness: 0.05, regColor: '#2c3136', tip: 0xd8b23a },
  cockpit: { eye: { x: 6.2, y: 0.6, z: -0.5 }, panel: 'osprey', seats: 26, yoke: 'stick' },
  minRunway: 600, ceiling: 25000, geometry: { wingHeight: 1.4, length: 17.5 },
});

export const EXOTIC = [concorde, tomcat, raptor, lightning, osprey, spirit, blackbird, x15, x43, shuttle, nightfall];
