// The systems console of every aircraft: which physical control works each of its special systems, how the controls
// are grouped and what they are called on that type. The dashboard (ui/hud/console.js) builds it.
//
//   skin    'metal' (painted steel, bakelite), 'mil' (military black), 'airliner' (soft grey) or 'glass' (touch keys)
//   left    groups that stand left of the instruments
//   right   groups that stand right of them, next to the throttles: thrust, braking and anything pulled in a hurry
//   Both are lists of [title, [control, ...]]; a control is [feature id, hardware, label?]. Two keys in a row are stacked.
//   hardware: rotary (selector knob) | lever (slot with detents, or free travel) | switch (metal toggle)
//             guard (switch under a red cover: the first click lifts the cover) | pull (T-handle) | key (lit push-button)
//             cycles (lamps of a combined-cycle engine, no feature)

const JET = ['BRAKING', [['spoilers', 'key', 'SPOILERS ARM'], ['autobrake', 'key', 'AUTO BRAKE'], ['reverse', 'lever', 'REVERSERS']]];
const CABIN = ['CABIN', [['belts', 'switch', 'SEAT BELTS']]];
const ESCAPE = ['ESCAPE', [['eject', 'pull', 'EJECT']]];

export const CONSOLES = {
  // ---- light aircraft and turboprops
  cessna172: { skin: 'metal', left: [], right: [['EMERGENCY', [['brs', 'pull', 'AIRFRAME CHUTE']]]] },
  caravan: { skin: 'metal', left: [['EMERGENCY', [['brs', 'pull', 'AIRFRAME CHUTE']]]], right: [['PROPELLER', [['beta', 'lever', 'BETA RANGE']]]] },
  kingair: { skin: 'metal', left: [CABIN], right: [['PROPELLERS', [['beta', 'lever', 'GROUND FINE']]]] },
  turboprop72: { skin: 'airliner', left: [CABIN], right: [['PROPELLERS', [['beta', 'lever', 'POWER LEVER REV']]]] },
  // ---- business jets and airliners
  citation: { skin: 'glass', left: [CABIN], right: [['THRUST', [['reverse', 'lever', 'REVERSERS']]]] },
  bizjet: { skin: 'glass', left: [CABIN], right: [JET] },
  regional: { skin: 'airliner', left: [CABIN], right: [JET] },
  narrowbody: { skin: 'airliner', left: [['SIGNS', [['belts', 'switch', 'SEAT BELTS']]], ['AUTO BRK', [['autobrake', 'key', 'MED']]]], right: [['SPEEDBRAKE', [['spoilers', 'lever', 'GND SPLR ARM']]], ['THRUST', [['reverse', 'lever', 'REVERSE']]]] },
  widebody: { skin: 'airliner', left: [CABIN, ['AUTOBRAKE', [['autobrake', 'switch', 'RTO / LAND']]]], right: [['SPEEDBRAKE', [['spoilers', 'lever', 'ARMED']]], ['THRUST', [['reverse', 'lever', 'REVERSERS']]]] },
  jumbo: { skin: 'airliner', left: [CABIN], right: [['LANDING', [['autobrake', 'switch', 'AUTOBRAKE'], ['spoilers', 'lever', 'SPEEDBRAKE ARM']]], ['FOUR ENGINES', [['reverse', 'lever', 'REVERSE 1-4']]]] },
  // ---- trainer and fighters
  trainer: { skin: 'metal', left: [['DISPLAY', [['smoke', 'switch', 'SMOKE']]]], right: [ESCAPE] },
  fighter: { skin: 'mil', left: [['DEFENCE', [['flares', 'key', 'FLARES'], ['nvg', 'key', 'NIGHT VISION']]], ['DISPLAY', [['smoke', 'switch', 'SMOKE']]]], right: [['LANDING', [['chute', 'pull', 'DRAG CHUTE']]], ESCAPE] },
  hornet: { skin: 'mil', left: [['DEFENCE', [['flares', 'key', 'DISPENSE'], ['nvg', 'key', 'NVG MODE']]]], right: [['DISPLAY', [['smoke', 'switch', 'SMOKE']]], ESCAPE] },
  heavyfighter: { skin: 'metal', left: [['DEFENCE', [['flares', 'key', 'FLARES'], ['nvg', 'key', 'NIGHT VISION']]]], right: [['NOZZLES', [['vector', 'lever', 'THRUST VECTOR']]], ESCAPE] },
  tomcat: { skin: 'mil', left: [['DEFENCE', [['flares', 'key', 'FLARES'], ['nvg', 'key', 'NIGHT VISION']]], ['DISPLAY', [['smoke', 'switch', 'SMOKE']]]], right: [['WING SWEEP', [['sweep', 'lever', 'SWEEP HANDLE'], ['sweepAuto', 'key', 'AUTO']]], ['ENGINES', [['reheat', 'switch', 'AFTERBURNER']]], ESCAPE] },
  raptor: { skin: 'mil', left: [['SIGNATURE', [['stealth', 'key', 'EMCON'], ['bay', 'lever', 'WEAPON BAYS']]], ['DEFENCE', [['flares', 'key', 'FLARES'], ['nvg', 'key', 'NIGHT VISION']]]], right: [['NOZZLES', [['vector', 'lever', 'THRUST VECTOR'], ['reheat', 'switch', 'AFTERBURNER']]], ESCAPE] },
  lightning: { skin: 'glass', left: [['SIGNATURE', [['stealth', 'key', 'EMCON'], ['bay', 'key', 'WEAPON BAY']]], ['DEFENCE', [['flares', 'key', 'FLARES'], ['nvg', 'key', 'NIGHT VISION']]]], right: [['VERTICAL LANDING', [['hover', 'key', 'HOVER HOLD'], ['stovl', 'lever', 'LIFT FAN']]], ESCAPE] },
  // ---- special aircraft
  spirit: { skin: 'mil', left: [['PENETRATION', [['stealth', 'guard', 'PEN MODE'], ['bay', 'lever', 'BOMB BAY']]], ['LIGHTING', [['nvg', 'switch', 'NIGHT VISION']]]], right: [['LANDING', [['autobrake', 'key', 'AUTOBRAKE'], ['spoilers', 'key', 'DRAG RUDDERS'], ['reverse', 'lever', 'REVERSERS']]]] },
  osprey: { skin: 'mil', left: [['DEFENCE', [['flares', 'key', 'FLARES'], ['nvg', 'key', 'NIGHT VISION']]]], right: [['NACELLES', [['autoNacelle', 'key', 'AUTO CONVERT'], ['hover', 'key', 'HOVER HOLD'], ['nacelle', 'lever', 'NACELLE ANGLE']]]] },
  concorde: { skin: 'metal', left: [CABIN, ['NOSE AND FUEL', [['nose', 'lever', 'NOSE'], ['fuelTrim', 'lever', 'CG TRIM']]]], right: [['LANDING', [['autobrake', 'switch', 'AUTOBRAKE'], ['reverse', 'lever', 'REVERSE']]], ['REHEAT', [['reheat', 'switch', 'REHEAT 1-4']]]] },
  blackbird: { skin: 'mil', left: [['LIGHTING', [['nvg', 'switch', 'NIGHT VISION']]], ['LANDING', [['chute', 'pull', 'DRAG CHUTE']]]], right: [['INLET SPIKES', [['inletAuto', 'key', 'AUTO INLET'], ['restart', 'key', 'RESTART'], ['spike', 'lever', 'SPIKE POSITION']]], ['ENGINES', [['reheat', 'switch', 'AFTERBURNER']]]] },
  x15: { skin: 'metal', left: [['BALLISTIC', [['rcs', 'switch', 'REACTION JETS']]], ['LANDING', [['ventral', 'pull', 'JETTISON FIN']]]], right: [['ROCKET ENGINE', [['rocket', 'guard', 'IGNITION']]], ESCAPE] },
  shuttle: { skin: 'metal', left: [['PAYLOAD', [['payload', 'lever', 'BAY DOORS']]], ['ORBIT', [['rcs', 'switch', 'RCS JETS'], ['oms', 'guard', 'OMS BURN']]]], right: [['LANDING', [['autobrake', 'switch', 'AUTOBRAKE'], ['chute', 'pull', 'DRAG CHUTE']]], ['MAIN ENGINES', [['rocket', 'guard', 'MAIN ENGINES']]]] },
  nightfall: { skin: 'glass', left: [['HEAT', [['cooling', 'switch', 'SKIN COOLING'], ['shield', 'lever', 'HEAT SHIELD']]], ['HIGH ALTITUDE', [['rcs', 'key', 'REACTION JETS'], ['stealth', 'key', 'STEALTH']]], ['LANDING', [['chute', 'pull', 'DRAG CHUTE']]]], right: [['COMBINED-CYCLE ENGINE', [['cycle', 'rotary', 'ENGINE MODE'], [null, 'cycles'], ['reheat', 'switch', 'AFTERBURNER']]]] },
};

/** Every group of a console, left to right. */
export const groupsOf = (c) => [...c.left, ...c.right];

/** The console of an aircraft. Anything its data lists that the layout forgot still gets a switch. */
export function consoleOf(spec) {
  const c = CONSOLES[spec.id] ?? { skin: 'mil', left: [], right: [] };
  const have = new Set(groupsOf(c).flatMap(([, list]) => list.map(([id]) => id)));
  const rest = (spec.features ?? []).filter((id) => !have.has(id));
  return rest.length ? { ...c, left: [...c.left, ['SYSTEMS', rest.map((id) => [id, 'key'])]] } : c;
}
