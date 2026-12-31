import { KT } from './units.js';

// What to do next, in one line: how to use the special systems of each aircraft, step by step, from its real state.
// The dashboard and the slim HUD show it and light up the control it names.
//   nextStep(model) -> { text, id?: feature to light up, hold?: indicated airspeed to fly, kt }

const step = (text, id = null, hold = null) => ({ text, id, hold });
const full = (m) => Math.max(...m.controls.throttle) > 0.97;

const GUIDES = {
  nightfall(m, s) {
    const { sp, M, ias } = s;
    if (sp.heat > 0.9 && !sp.on.cooling) return step('Skin is close to its limit: switch SKIN COOLING on', 'cooling');
    if (sp.heat > 0.97) return step('Too hot: climb, or pull the power back');
    if (sp.sel.cycle !== 0 && !({ TURB: M < 3, RAM: M > 2 && M < 5.8, SCRAM: M > 5 })[sp.mode]) return step(`${{ TURB: 'The turbine', RAM: 'The ramjet', SCRAM: 'The scramjet' }[sp.mode]} gives little or no thrust at Mach ${M.toFixed(1)}: turn ENGINE MODE to AUTO`, 'cycle');
    if (!sp.on.reheat && M < 2.6) return step('Switch AFTERBURNER on: you need it to reach ramjet speed', 'reheat');
    if (!full(m)) return step(M < 2.6 ? 'Full throttle, into the red AB zone. Dry thrust alone is slow to Mach 2' : 'Full throttle: the ram engines need it');
    if (M > 3 && !sp.on.cooling) return step('Ramjet running. Switch SKIN COOLING on before it gets hot', 'cooling');
    const hold = M < 2.6 ? 650 : M < 5.4 ? 600 : M < 8 ? 555 : 530;
    const pitch = ias > hold + 25 ? 'Climb' : ias < hold - 40 ? 'Lower the nose a little' : 'Good, keep climbing gently';
    if (M < 2.6) return step(`TURBINE · ${pitch}, hold about ${hold} kt. The ramjet lights at Mach 2.6`, null, hold);
    if (M < 5.4) return step(`RAMJET · ${pitch}, hold about ${hold} kt. The scramjet lights at Mach 5.4`, null, hold);
    if (M < 10) return step(`SCRAMJET · ${pitch}, hold about ${hold} kt all the way to Mach 10`, null, hold);
    return step('Mach 10! Ease the power back and watch the skin temperature');
  },
  concorde(m, { sp, M, ias, alt }) {
    if (ias > 280 && sp.sel.nose !== 0) return step('Raise the NOSE for speed', 'nose');
    if (ias < 230 && alt < 5000 && sp.sel.nose === 0) return step('Lower the NOSE to see the runway', 'nose');
    if (M > 0.95 && !sp.on.fuelTrim) return step('Going supersonic: move CG TRIM aft', 'fuelTrim');
    if (M < 0.95 && sp.on.fuelTrim) return step('Subsonic again: move CG TRIM forward', 'fuelTrim');
    if (M > 0.93 && M < 1.7 && !(sp.on.reheat && full(m))) return step('REHEAT on and full throttle to push through to Mach 1.7', 'reheat');
    if (M >= 1.7) return step('Past Mach 1.7 it can cruise without reheat. Mach 2 is reached above 50,000 ft');
    return step('Climb above 28,000 ft, then full throttle to go supersonic');
  },
  blackbird(m, { sp, M, alt }) {
    if (sp.unstart.some(Boolean)) return step('Inlet unstart: press RESTART and centre the rudder', 'restart');
    if (!sp.on.inletAuto && M > 1.5) return step(`Spikes by hand: set them to ${Math.round(Math.min(1, Math.max(0, (M - 1.6) / 1.6)) * 26)} in, or switch AUTO INLET on`, 'spike');
    if (!sp.on.reheat) return step('Switch AFTERBURNER on: Mach 3 needs it', 'reheat');
    if (M < 1.3) return step(alt < 33000 ? 'Climb to 33,000 ft at about 400 kt' : 'Full throttle and dip the nose to slip through Mach 1');
    return M < 3 ? step('Full throttle, climb at about 430 kt. Mach 3 comes near 75,000 ft', null, 430) : step('Mach 3. Fly smoothly: sideslip upsets the inlets');
  },
  x15(m, { sp, alt }) {
    if (!sp.on.rocket && m.fuel > 0) return step('Lift the red cover and switch IGNITION on, then full throttle', 'rocket');
    if (m.fuel > 0) return step('Rocket burning: pull up to 30 to 60 degrees. It lasts about 90 seconds');
    if (alt > 100000) return step(sp.on.rcs ? 'Too high for the tail: the REACTION JETS steer now' : 'Switch REACTION JETS on: the air is too thin for the tail', 'rcs');
    if (sp.finOn && alt < 25000) return step('Pull JETTISON FIN so the skids can reach the ground', 'ventral');
    return step('Glide home at about 280 kt. The autopilot can land it (AUTO LAND)');
  },
  shuttle(m, { sp, alt }) {
    if (alt > 130000 && !sp.on.rcs) return step('Switch RCS JETS on: the air is too thin to steer', 'rcs');
    if (m.gear.weightOnWheels) return step(sp.chuteState === 0 ? 'Down: pull the DRAG CHUTE' : 'Hold the brakes to a stop', 'chute');
    if (sp.on.rocket && m.fuel > 0) return step('Main engines burning: pull up and ride them');
    if (alt < 15000) return step('Dive at 290 kt, start the flare at 1,800 ft, gear down at 300 ft', null, 290);
    return step('No engines on the way home: hold about 290 kt. AUTO LAND can fly it');
  },
  lightning(m, { sp, ias }) {
    if (sp.on.stovl && sp.pos.stovl < 0.95) return step('Lift fan opening: hold the height');
    if (sp.on.hover) return step('Hovering: throttle at half holds height, less goes down; the stick moves you around');
    if (sp.on.stovl) return step(ias > 90 ? 'Slow down below 90 kt, then press HOVER HOLD' : 'Press HOVER HOLD', 'hover');
    if (!m.gear.weightOnWheels && ias < 240) return step('To land vertically: set the LIFT FAN lever to ON', 'stovl');
    return step('Vertical landing: slow below 240 kt, then LIFT FAN and HOVER HOLD');
  },
  osprey(m, { sp, ias }) {
    if (sp.on.hover) return step('Hovering: throttle at half holds height; the stick moves you around');
    if (m.gear.weightOnWheels) return step('Nacelles up: full throttle lifts you straight off. They tilt forward by themselves');
    if (!sp.on.autoNacelle) return step('Nacelles by hand: 90° is a helicopter, 0° an aeroplane. AUTO CONVERT does it for you', 'autoNacelle');
    if (sp.pos.nacelle > 0.8) return step('Press HOVER HOLD to stop in the air, or full throttle to fly away', 'hover');
    return step(ias > 110 ? 'Aeroplane mode. Slow below 110 kt and the nacelles tilt up to hover' : 'Nacelles are tilting up: hold the height');
  },
  tomcat(m, { sp }) {
    return sp.on.sweepAuto ? step('The wings sweep by themselves. Drag the SWEEP HANDLE to take over') : step('Wings by hand: forward (20°) to land, back (68°) to go fast. AUTO hands them back', 'sweepAuto');
  },
  raptor(m, { sp }) {
    if (sp.pos.bay > 0.05) return step('Weapon bays are open: extra drag, and radar can see you', 'bay');
    return sp.on.vector ? step('THRUST VECTOR is on: below 250 kt pull hard and the nose keeps turning past the stall') : step('Switch THRUST VECTOR on for tight, slow turns', 'vector');
  },
  heavyfighter(m, { sp }) {
    return sp.on.vector ? step('THRUST VECTOR is on: slow below 250 kt and pull hard to point the nose anywhere') : step('Switch THRUST VECTOR on for tight, slow turns', 'vector');
  },
  spirit(m, { sp }) {
    return sp.on.stealth ? step('PEN MODE: lights out, bays shut, all but invisible to radar') : step('Lift the cover and switch PEN MODE on to disappear from radar', 'stealth');
  },
};

export function nextStep(m) {
  if (!m || m.crashed) return null;
  const { speeds, limits, features = [] } = m.spec; const a = m.air; const ground = m.gear.weightOnWheels; const kt = Math.hypot(m.vel.x, m.vel.z) / KT;
  const own = GUIDES[m.spec.id]; const vtol = m.spec.id === 'osprey' || m.spec.id === 'shuttle';
  if (ground && !vtol) {
    const landed = m.special.auto.landed || (Math.max(...m.controls.throttle) < 0.3 && kt > 40);
    if (landed) return features.includes('reverse') && !m.special.on.reverse && kt > 60 ? step('Down: set the reverser lever to REV, then add power to slow down', 'reverse') : features.includes('chute') && !m.special.chuteState && kt > 60 ? step('Down: pull the DRAG CHUTE', 'chute') : step('Hold the brakes to a stop');
    return step(`Take-off: full throttle, then pull up gently at ${speeds.vr} kt`);
  }
  if (own) return own(m, { sp: m.special, M: a.mach, ias: a.ias / KT, alt: m.pos.y * 3.28084 });
  return step(`Cruise about ${speeds.cruise} kt · approach at ${speeds.vapp} kt · never above ${limits.vne} kt`);
}
