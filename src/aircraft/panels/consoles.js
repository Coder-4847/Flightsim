// The systems console of every aircraft: which physical control works each of its special systems, how the controls
// are grouped and what they are called on that type. The dashboard (ui/hud/console.js) builds it.
//
//   skin    'metal' (painted steel, bakelite), 'mil' (military black), 'airliner' (soft grey) or 'glass' (touch keys)
//   groups  [title, [control, ...]]; a control is [feature id, hardware, label?]
//   hardware: rotary (selector knob) | lever (slot with detents, or free travel) | switch (metal toggle)
//             guard (switch under a red cover: the first click lifts the cover) | pull (T-handle) | key (lit push-button)
//             cycles (lamps of a combined-cycle engine, no feature)

const JET = ['BRAKING', [['reverse', 'lever', 'REVERSERS'], ['autobrake', 'key', 'AUTO BRAKE'], ['spoilers', 'key', 'SPOILERS ARM']]];
const CABIN = ['CABIN', [['belts', 'switch', 'SEAT BELTS']]];

export const CONSOLES = {
  // ---- light aircraft and turboprops
  cessna172: { skin: 'metal', groups: [['EMERGENCY', [['brs', 'pull', 'AIRFRAME CHUTE']]]] },
  caravan: { skin: 'metal', groups: [['PROPELLER', [['beta', 'lever', 'BETA RANGE']]], ['EMERGENCY', [['brs', 'pull', 'AIRFRAME CHUTE']]]] },
  kingair: { skin: 'metal', groups: [['PROPELLERS', [['beta', 'lever', 'GROUND FINE']]], CABIN] },
  turboprop72: { skin: 'airliner', groups: [['PROPELLERS', [['beta', 'lever', 'POWER LEVER REV']]], CABIN] },
  // ---- business jets and airliners
  citation: { skin: 'glass', groups: [['THRUST', [['reverse', 'lever', 'REVERSERS']]], CABIN] },
  bizjet: { skin: 'glass', groups: [JET, CABIN] },
  regional: { skin: 'airliner', groups: [JET, CABIN] },
  narrowbody: { skin: 'airliner', groups: [['AUTO BRK', [['autobrake', 'key', 'MED']]], ['THRUST', [['reverse', 'lever', 'REVERSE']]], ['SPEEDBRAKE', [['spoilers', 'lever', 'GND SPLR ARM']]], ['SIGNS', [['belts', 'switch', 'SEAT BELTS']]]] },
  widebody: { skin: 'airliner', groups: [['AUTOBRAKE', [['autobrake', 'switch', 'RTO / LAND']]], ['SPEEDBRAKE', [['spoilers', 'lever', 'ARMED']]], ['THRUST', [['reverse', 'lever', 'REVERSERS']]], CABIN] },
  jumbo: { skin: 'airliner', groups: [['FOUR ENGINES', [['reverse', 'lever', 'REVERSE 1-4']]], ['LANDING', [['spoilers', 'lever', 'SPEEDBRAKE ARM'], ['autobrake', 'switch', 'AUTOBRAKE']]], CABIN] },
  // ---- trainer and fighters
  trainer: { skin: 'metal', groups: [['DISPLAY', [['smoke', 'switch', 'SMOKE']]], ['ESCAPE', [['eject', 'pull', 'EJECT']]]] },
  fighter: { skin: 'mil', groups: [['DEFENCE', [['flares', 'key', 'FLARES']]], ['MISC', [['smoke', 'switch', 'SMOKE'], ['nvg', 'switch', 'NIGHT VISION']]], ['LANDING', [['chute', 'pull', 'DRAG CHUTE']]], ['ESCAPE', [['eject', 'pull', 'EJECT']]]] },
  hornet: { skin: 'mil', groups: [['DEFENCE', [['flares', 'key', 'DISPENSE']]], ['MISC', [['smoke', 'switch', 'SMOKE'], ['nvg', 'switch', 'NVG MODE']]], ['ESCAPE', [['eject', 'pull', 'EJECT']]]] },
  heavyfighter: { skin: 'metal', groups: [['NOZZLES', [['vector', 'lever', 'THRUST VECTOR']]], ['DEFENCE', [['flares', 'key', 'FLARES']]], ['MISC', [['nvg', 'switch', 'NIGHT VISION']]], ['ESCAPE', [['eject', 'pull', 'EJECT']]]] },
  tomcat: { skin: 'mil', groups: [['WING SWEEP', [['sweep', 'lever', 'SWEEP HANDLE'], ['sweepAuto', 'key', 'AUTO']]], ['ENGINES', [['reheat', 'switch', 'AFTERBURNER']]], ['DEFENCE', [['flares', 'key', 'FLARES']]], ['MISC', [['smoke', 'switch', 'SMOKE'], ['nvg', 'switch', 'NIGHT VISION']]], ['ESCAPE', [['eject', 'pull', 'EJECT']]]] },
  raptor: { skin: 'mil', groups: [['NOZZLES', [['vector', 'lever', 'THRUST VECTOR'], ['reheat', 'switch', 'AFTERBURNER']]], ['SIGNATURE', [['stealth', 'key', 'EMCON'], ['bay', 'lever', 'WEAPON BAYS']]], ['DEFENCE', [['flares', 'key', 'FLARES'], ['nvg', 'switch', 'NIGHT VISION']]], ['ESCAPE', [['eject', 'pull', 'EJECT']]]] },
  lightning: { skin: 'glass', groups: [['VERTICAL LANDING', [['stovl', 'lever', 'LIFT FAN'], ['hover', 'key', 'HOVER HOLD']]], ['SIGNATURE', [['stealth', 'key', 'EMCON'], ['bay', 'key', 'WEAPON BAY']]], ['DEFENCE', [['flares', 'key', 'FLARES'], ['nvg', 'key', 'NIGHT VISION']]], ['ESCAPE', [['eject', 'pull', 'EJECT']]]] },
  // ---- special aircraft
  spirit: { skin: 'mil', groups: [['PENETRATION', [['stealth', 'guard', 'PEN MODE'], ['bay', 'lever', 'BOMB BAY']]], ['LANDING', [['reverse', 'lever', 'REVERSERS'], ['autobrake', 'switch', 'AUTOBRAKE'], ['spoilers', 'switch', 'DRAG RUDDERS']]], ['MISC', [['nvg', 'switch', 'NIGHT VISION']]]] },
  osprey: { skin: 'mil', groups: [['NACELLES', [['nacelle', 'lever', 'NACELLE ANGLE'], ['autoNacelle', 'key', 'AUTO CONVERT']]], ['HOVER', [['hover', 'key', 'HOVER HOLD']]], ['DEFENCE', [['flares', 'key', 'FLARES'], ['nvg', 'switch', 'NIGHT VISION']]]] },
  concorde: { skin: 'metal', groups: [['VISOR AND NOSE', [['nose', 'lever', 'NOSE']]], ['REHEAT', [['reheat', 'switch', 'REHEAT 1-4']]], ['FUEL TRANSFER', [['fuelTrim', 'lever', 'CG TRIM']]], ['LANDING', [['reverse', 'lever', 'REVERSE'], ['autobrake', 'switch', 'AUTOBRAKE']]], CABIN] },
  blackbird: { skin: 'mil', groups: [['INLET SPIKES', [['spike', 'lever', 'SPIKE POSITION'], ['inletAuto', 'switch', 'AUTO INLET'], ['restart', 'key', 'RESTART']]], ['ENGINES', [['reheat', 'switch', 'AFTERBURNER']]], ['LANDING', [['chute', 'pull', 'DRAG CHUTE']]], ['MISC', [['nvg', 'switch', 'NIGHT VISION']]]] },
  x15: { skin: 'metal', groups: [['ROCKET ENGINE', [['rocket', 'guard', 'IGNITION']]], ['BALLISTIC CONTROL', [['rcs', 'switch', 'REACTION JETS']]], ['LANDING', [['ventral', 'pull', 'JETTISON FIN']]], ['ESCAPE', [['eject', 'pull', 'EJECT']]]] },
  shuttle: { skin: 'metal', groups: [['MAIN ENGINES', [['rocket', 'guard', 'MAIN ENGINES']]], ['ORBIT', [['oms', 'guard', 'OMS BURN'], ['rcs', 'switch', 'RCS JETS']]], ['PAYLOAD', [['payload', 'lever', 'BAY DOORS']]], ['LANDING', [['chute', 'pull', 'DRAG CHUTE'], ['autobrake', 'switch', 'AUTOBRAKE']]]] },
  nightfall: { skin: 'glass', groups: [['COMBINED-CYCLE ENGINE', [['cycle', 'rotary', 'ENGINE MODE'], [null, 'cycles'], ['reheat', 'switch', 'AFTERBURNER']]], ['HEAT', [['cooling', 'switch', 'SKIN COOLING'], ['shield', 'lever', 'HEAT SHIELD']]], ['HIGH ALTITUDE', [['rcs', 'switch', 'REACTION JETS']]], ['MISC', [['stealth', 'key', 'STEALTH'], ['chute', 'pull', 'DRAG CHUTE']]]] },
};

/** The console of an aircraft. Anything its data lists that the layout forgot still gets a switch. */
export function consoleOf(spec) {
  const c = CONSOLES[spec.id] ?? { skin: 'mil', groups: [] };
  const have = new Set(c.groups.flatMap(([, list]) => list.map(([id]) => id)));
  const rest = (spec.features ?? []).filter((id) => !have.has(id));
  return rest.length ? { ...c, groups: [...c.groups, ['SYSTEMS', rest.map((id) => [id, 'key'])]] } : c;
}
