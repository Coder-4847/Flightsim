import * as THREE from 'three';
import {
  LOW, T, TAU, bodyPatch, boxG, cylX, cylY, loftBody, revolve, roundedBox, setUV0, sphereG, std, tubeBetween, vec, wingSurface,
} from './kit.js';
import { bladeAntennaGeometry, makeProPropeller, probeGeometry } from './kitparts.js';
import { registerPro, shade } from './skins.js';
import { roundel } from './paintkit.js';
import { burnerFlame } from './jetkit.js';
import { C, S, buildCraft, hatch, upright } from './craft.js';

// The special aircraft, each described for the builder in craft.js. Frame: +X nose, +Y up, +Z right wing, metres,
// origin at the centre of gravity (so gear and strike points in the data files line up).

registerPro(['concorde', 'shuttle', 'osprey'], 'rivet');
registerPro(['tomcat', 'raptor', 'lightning', 'blackbird', 'x15', 'x43', 'nightfall', 'spirit'], 'fighter');

const DEG = Math.PI / 180;
const rad = (q) => q.map(([x, a]) => [x, a * DEG]);
const mir = (q) => q.map(([x, a]) => [x, 180 - a]);
const seg = (z, x, chord, y = 0, t = 0.035, more = {}) => ({ z, x, y, chord, t, ...more });
const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);

/** Group added to the root whose parts are built from `fill(parts)`. */
function part(ctx, pos, fill, parent = ctx.root) {
  const g = new THREE.Group();
  g.position.set(...pos);
  const p = new ctx.fixed.constructor(ctx.mats);
  fill(p, g);
  p.build(g);
  parent.add(g);
  return g;
}

/** Heat glow: an additive shell that fades in with skin temperature. `share` of the limit where it starts. */
function heatShell(ctx, geos) {
  const mat = new THREE.MeshBasicMaterial({ color: 0xff5a1a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
  for (const g of geos) {
    const m = new THREE.Mesh(std(g), mat);
    m.visible = false;
    ctx.root.add(m);
    ctx.rig.morphs.push((sp) => {
      const k = Math.min(1, Math.max(0, (sp.heat - 0.45) / 0.55));
      m.visible = k > 0.01;
      mat.opacity = k * 0.5;
      mat.color.setRGB(1, 0.18 + 0.5 * k * k, 0.04 + 0.35 * k * k * k);
    });
  }
}

/** Pair of weapon-bay or payload doors hinged on their outer edges. */
function bayDoors(ctx, x0, x1, aIn, aOut, key, open = 1.35, o = {}) {
  const defs = [];
  for (const s of [1, -1]) {
    const f = (a) => (s > 0 ? a : 180 - a);
    const c = rad([[x0, f(aOut)], [x1, f(aOut)], [x1, f(aIn)], [x0, f(aIn)]]);
    defs.push(hatch(ctx, c, { hinge: [[x0, f(aOut) * DEG], [x1, f(aOut) * DEG]], open: open * s, mat: 'bellyMat', ...o }));
  }
  ctx.rig.morphs.push((sp) => { for (const d of defs) d.set(sp.pos[key] ?? 0); });
}

// ---------------------------------------------------------------------------------------------------- Concorde
const CONC_BODY = [
  S(-26.6, 0.05, 1.55, 1.4), S(-24.5, 0.32, 1.65, 0.95), S(-21, 0.75, 1.7, 0.15), S(-16, 1.2, 1.68, -0.85), S(-10, 1.42, 1.66, -1.45),
  S(-2, 1.44, 1.66, -1.62), S(10, 1.44, 1.66, -1.62), S(18, 1.43, 1.62, -1.55), S(22, 1.38, 1.56, -1.35), S(24.5, 1.24, 1.42, -1.12), S(26.2, 1.05, 0.98, -0.95), S(26.6, 0.98, 0.8, -0.92),
];
const CONC_NOSE = [S(26.4, 1.0, 0.86, -0.94), S(27.6, 0.88, 0.62, -0.88), S(29.5, 0.66, 0.36, -0.78), S(31.5, 0.42, 0.06, -0.68), S(33.6, 0.17, -0.22, -0.54), S(35, 0.02, -0.37, -0.41)];
const CONC_WING = [
  seg(1.1, 19.5, 39, -0.95, 0.03), seg(2.2, 14.5, 34.4, -1.0, 0.03), seg(3.4, 10.2, 30.3, -1.03, 0.03), seg(5, 5.6, 25.9, -1.08, 0.028), seg(6.8, 1.6, 22.1, -1.12, 0.027),
  seg(8.6, -2.8, 17.9, -1.16, 0.026), seg(10.4, -7.8, 13.1, -1.2, 0.025), seg(11.8, -12.4, 8.7, -1.22, 0.024), seg(12.5, -15.6, 5.6, -1.23, 0.024), seg(12.8, -18.2, 3.1, -1.23, 0.024),
];
const concHinge = (z) => { const s = CONC_WING; let i = 0; while (i < s.length - 2 && z > s[i + 1].z) i++; const t = (z - s[i].z) / (s[i + 1].z - s[i].z); const x = s[i].x + (s[i + 1].x - s[i].x) * t; const c = s[i].chord + (s[i + 1].chord - s[i].chord) * t; return Math.min(0.93, Math.max(0.4, (x + 19.0) / c)); };
const CONC_FIN = [seg(0, -11.5, 12.8, 0, 0.03), seg(3.2, -15.8, 9, 0, 0.03), seg(6.8, -20.6, 4.6, 0, 0.03)];
const buildConcorde = buildCraft({
  body: { stations: CONC_BODY, step: 0.8 },
  paint: () => ({
    H: 1024, windowP: 3, bellyAngle: -50,
    windows: Array.from({ length: 50 }, (_, i) => { const x = 17.6 - i * 0.62; return [[x - 0.09, 11], [x + 0.09, 11], [x + 0.09, 19], [x - 0.09, 19]]; }),
    frames: [22.6, 6.4, -13.4].map((x) => ({ quad: [[x - 0.42, -16], [x + 0.42, -16], [x + 0.42, 40], [x - 0.42, 40]], fill: 'rgba(0,0,0,0)' })),
    frameWidth: 2,
    ribbons: [{ x0: -13, x1: 22, lo: () => -10, hi: () => -7, color: '#1c2f63' }, { x0: -13, x1: 20, lo: () => -13.5, hi: () => -11.5, color: '#c22a35' }],
    rings: [-20, -12, -4, 4, 12, 20], regs: [{ x: -16.5, a: 25, size: 0.8 }], stencils: [{ str: 'CONCORDE', x: 19.4, a: 42, size: 0.5, color: '#1c2f63', stretch: 1.3 }],
  }),
  surfaces: [
    { name: 'wing', sections: CONC_WING, z0: 1.1, z1: 12.8, hinge: concHinge, tipRound: 0.04, tip: false, dz: 0.7, parts: [{ kind: 'elevon', z0: 1.6, z1: 3.4 }, { kind: 'elevon', z0: 7.7, z1: 9.8 }, { kind: 'elevon', z0: 9.85, z1: 12.1 }] },
    { name: 'fin', sections: CONC_FIN, z0: 0, z1: 6.8, hinge: 0.76, m: upright(0, 1.45, 0), single: true, tip: false, parts: [{ kind: 'rudder', z0: 0.5, z1: 3.3 }, { kind: 'rudder', z0: 3.35, z1: 6.5 }],
      paint: () => ({ extra: (g) => { for (const s of [1, -1]) { g.fillStyle = '#1c2f63'; g.beginPath(); g.moveTo(1.5, s * 1); g.lineTo(7.2, s * 0.2); g.lineTo(7.2, s * 3.4); g.lineTo(1.5, s * 9); g.fill(); g.fillStyle = '#c22a35'; g.beginPath(); g.moveTo(1.5, s * 9); g.lineTo(7.2, s * 3.4); g.lineTo(7.2, s * 4.0); g.lineTo(1.5, s * 10.4); g.fill(); } } }) },
  ],
  bodies: [
    { pair: true, m: T(0, 0, 5.5), stations: [S(-20.5, 1.42, -1.35, -2.7, 6), S(-18, 1.5, -1.3, -2.95, 7), S(-12, 1.52, -1.25, -3.05, 8), S(-8.6, 1.5, -1.28, -3.0, 9)], capEnd: false },
  ],
  nozzles: [-6.3, -4.7, 4.7, 6.3].map((z) => ({ x: -20.2, y: -2.05, z, r0: 0.66, r1: 0.6, len: 1.3, flame: [0.52, 5.5] })),
  glazing: [
    [[24.6, 22], [25.6, 24], [25.4, 52], [24.7, 50]], [[23.6, 24], [24.45, 23], [24.5, 50], [23.8, 50]],
    [[25.75, 40], [26.35, 46], [26.2, 88], [25.6, 88]],
  ],
  gear: { noseY: -1.3, noseR: 0.4, noseWheels: [[0, -0.3], [0, 0.3]], mainY: -1.35, mainR: 0.6, mainW: 0.42, strut: 0.09, mainStrut: 0.14, wheels: [[0.85, -0.34], [0.85, 0.34], [-0.85, -0.34], [-0.85, 0.34]], doorW: 0.75, doorL: 3, noseDoorL: 2.4, noseDoorX: -0.8 },
  lights: { tip: [-17.4, -1.23, 12.84], tail: [-26.6, 1.5, 0], beacon: [-2, 1.7, 0], belly: [2, -1.65, 0], scale: 1.8 },
  extra(ctx) {
    const { fixed, mats, detail, rig } = ctx;
    // Intake boxes: dark mouths with a splitter between each pair of engines.
    for (const s of [1, -1]) for (const z of [4.75, 6.25]) fixed.add('intake', boxG(0.05, 1.4, 1.3), T(-8.58, -2.13, s * z));
    for (const s of [1, -1]) fixed.add('plain', boxG(0.9, 1.5, 0.1), T(-8.3, -2.15, s * 5.5));
    // Droop nose with its visor.
    const nose = part(ctx, [26.4, -0.55, 0], (p) => {
      const lo = loftBody(CONC_NOSE, { detail, step: 0.4, capStart: true });
      p.add('plain', setUV0(std(lo.geo), 0.0015, 0.0015), T(-26.4, 0.55, 0));
      p.add('metal', probeGeometry(1.1, 0.02), T(8.5, 0.16, 0));
    }, ctx.exterior);
    const visor = part(ctx, [0, 0, 0], (p) => {
      const lo = loftBody([S(0, 0.9, 1.5, 0.7), S(0.7, 0.74, 1.24, 0.7), S(1.7, 0.5, 0.95, 0.66), S(2.6, 0.12, 0.72, 0.62)], { detail, step: 0.3 });
      p.add('tint', lo.geo);
    }, nose);
    rig.morphs.push((sp) => { nose.rotation.z = -12.5 * DEG * sp.pos.nose; visor.position.y = -0.55 * Math.min(1, sp.pos.nose * 2.6); visor.visible = sp.pos.nose < 0.36; });
    fixed.add('metal', cylX(0.05, 0.02, 0.9, 8), T(-27, 1.48, 0));
    if (detail > LOW) for (const x of [8, 0, -8]) fixed.add('black', bladeAntennaGeometry(0.4, 0.3, 0.03), T(x, 1.62, 0));
  },
});

// ---------------------------------------------------------------------------------------------------- Space Shuttle
const STS_BODY = [
  C(-15.2, 2.75, 0, 2.6, 2.2, 3, 5), C(-12, 2.75, 0, 2.75, 2.35, 3, 6), C(-6, 2.7, 0, 2.75, 2.45, 2.8, 7), C(6, 2.7, 0, 2.75, 2.5, 2.8, 7), C(11.2, 2.66, -0.05, 2.75, 2.5, 2.7, 6),
  C(13.4, 2.5, -0.2, 2.75, 2.35, 2.4, 4.5), C(15.4, 2.26, -0.45, 2.4, 2.05, 2.2, 3.4), C(17.4, 1.9, -0.7, 1.75, 1.7, 2.1, 2.8), C(19.6, 1.36, -0.95, 1.1, 1.18, 2, 2.4), C(21.2, 0.78, -1.12, 0.6, 0.66, 2, 2.1), C(22, 0.05, -1.2, 0.05, 0.05),
];
const STS_WING = [seg(2.5, 9.5, 21.6, -1.9, 0.055), seg(3.4, 5.2, 17.4, -1.9, 0.06), seg(4.8, 0.2, 12.6, -1.88, 0.075), seg(11.9, -8.4, 4.4, -1.55, 0.09)];
const STS_FIN = [seg(0, -9.4, 6.9, 0, 0.09), seg(8, -14.4, 3.1, 0, 0.08)];
const stsHinge = (z) => { const s = STS_WING; let i = 0; while (i < s.length - 2 && z > s[i + 1].z) i++; const t = (z - s[i].z) / (s[i + 1].z - s[i].z); return (s[i].x + (s[i + 1].x - s[i].x) * t + 10.2) / (s[i].chord + (s[i + 1].chord - s[i].chord) * t); };
const buildShuttle = buildCraft({
  body: { stations: STS_BODY, step: 0.5 },
  paint: (spec) => ({
    bellyAngle: -22, windowP: 4,
    ribbons: [{ x0: -15.4, x1: 12.1, lo: () => -90, hi: () => -22, color: '#17191c' }, { x0: 12, x1: 21.2, lo: () => -90, hi: (x) => -22 + Math.max(0, x - 13) * 4.4, color: '#17191c' }],
    rings: [-12, -9, -6, -3, 0, 3, 6, 9, 11.5, 14], seams: [[-12, 90, 11.3, 90], [-12, 32, 11.3, 32], [-14, 5, 12, 5]],
    regs: [{ x: -1, a: 14, size: 0.85, str: 'UNITED STATES', color: '#1a1d22' }, { x: 12.4, a: 22, size: 0.55, str: spec.registration, color: '#1a1d22' }],
    extra: (P) => {
      const g = P.g;
      // Thermal tiles: a fine grid on the dark belly, larger blanket squares above.
      g.save(); g.strokeStyle = 'rgba(120,124,130,0.22)'; g.lineWidth = 1;
      for (let x = -15; x < 21; x += 0.33) { g.beginPath(); g.moveTo(P.px(x), P.py(-90 * DEG)); g.lineTo(P.px(x), P.py(-24 * DEG)); g.moveTo(P.px(x), P.py(204 * DEG)); g.lineTo(P.px(x), P.py(269 * DEG)); g.stroke(); }
      g.strokeStyle = 'rgba(90,94,100,0.2)';
      for (let x = -15; x < 14; x += 1) { g.beginPath(); g.moveTo(P.px(x), P.py(-20 * DEG)); g.lineTo(P.px(x), P.py(200 * DEG)); g.stroke(); }
      g.restore();
      P.blob(21.4, -30, 1.0, 1.4, '#4a4038', 0.9); P.blob(21.4, 210, 1.0, 1.4, '#4a4038', 0.9);
      P.poly([[21.0, -90], [22.1, -90], [22.1, 270], [21.0, 270]], '#6b6259');
      for (const s of [1, -1]) for (const [x, a] of [[18.6, 50], [18.1, 50], [18.6, 66], [18.1, 66], [19.4, 8], [19.0, 8]]) P.blob(x, s > 0 ? a : 180 - a, 0.14, 0.14, '#101114', 1);
    },
  }),
  surfaces: [
    { name: 'wing', sections: STS_WING, z0: 2.4, z1: 11.9, hinge: stsHinge, tipRound: 0.2, tip: false, under: '#17191c', dz: 0.6, parts: [{ kind: 'elevon', z0: 3.3, z1: 7.4 }, { kind: 'elevon', z0: 7.45, z1: 11.6 }],
      paint: () => ({ extra: (g) => { g.fillStyle = '#2a2c30'; g.fillRect(2, -0.9, 12, 1.8); g.fillStyle = '#5c5650'; g.fillRect(4.6, -0.42, 8, 0.84); roundel(g, 8.4, 2.6, 0.7, ['#27406e', '#d8dde2', '#a8322e']); } }) },
    { name: 'fin', sections: STS_FIN, z0: 0, z1: 8, hinge: 0.62, m: upright(0, 2.3, 0), single: true, tip: false, tipRound: 0.15, parts: [{ kind: 'splitRudder', z0: 1.2, z1: 7.6 }],
      paint: () => ({ extra: (g) => { g.fillStyle = '#2a2c30'; g.fillRect(-1, -0.5, 10, 1); } }) },
  ],
  bodies: [
    { pair: true, m: T(0, 0, 1.75), stations: [C(-15.6, 0.75, 2.2, 0.9, 0.8, 2.4), C(-13, 1.0, 2.35, 1.1, 1, 2.4), C(-9.5, 0.85, 2.25, 0.85, 0.8, 2.3), C(-7.2, 0.1, 1.9, 0.12, 0.1)] },
  ],
  nozzles: [{ x: -15.3, y: 1.9, z: 0 }, { x: -15.3, y: -0.35, z: -1.35 }, { x: -15.3, y: -0.35, z: 1.35 }].map((n) => ({ ...n, r0: 0.45, r1: 1.15, len: 2.5, petals: 24, flame: [1.05, 14], flameStyle: 'rocket' })),
  glazing: [
    [[16.6, 52], [17.35, 50], [17.0, 70], [16.35, 72]], [[16.45, 74], [17.05, 72], [16.98, 89], [16.35, 89]], [[15.7, 38], [16.5, 38], [16.25, 52], [15.6, 54]],
  ],
  gear: { noseY: -2.3, noseR: 0.41, noseWheels: [[0, -0.28], [0, 0.28]], mainY: -2.1, mainR: 0.56, mainW: 0.4, strut: 0.09, mainStrut: 0.13, wheels: [[0, -0.36], [0, 0.36]], doorW: 0.8, doorL: 3.4, noseDoorL: 2.2, noseDoorY: -2.65 },
  lights: { tail: [-15.2, 10.3, 0], scale: 1.5 },
  extra(ctx) {
    const { fixed, rig, root, body, mats } = ctx;
    for (const s of [1, -1]) fixed.add('exhaust', revolve([[-1.2, 0.42], [-0.6, 0.3], [0, 0.16]], 18), T(-15.5, 2.75, s * 1.95)); // OMS engines
    fixed.add('black', roundedBox(2.1, 0.22, 5.2, 0.08), T(-16.0, -1.95, 0)); // body flap
    // Payload bay: two long doors over a lined bay with radiators.
    const doors = [];
    for (const s of [1, -1]) {
      const f = (a) => (s > 0 ? a : 180 - a);
      doors.push(hatch(ctx, rad([[-11.5, f(20)], [10.8, f(20)], [10.8, f(90)], [-11.5, f(90)]]), { hinge: [[-11.5, f(20) * DEG], [10.8, f(20) * DEG]], open: s * 2.45, mat: 'plain', inner: 'metal', well: 'intake', lift: 0.045 }));
    }
    const cargo = part(ctx, [0, 2.0, 0], (p) => {
      p.add('metal', cylX(1.05, 1.05, 6, 20), T(-3, 0, 0)); p.add('chrome', cylX(0.6, 0.35, 2.4, 16), T(3.6, 0.1, 0));
      p.add('chrome', tubeBetween(vec(-8, 0.9, -1.7), vec(8, 0.9, -1.7), 0.12, 0.12, 8)); p.add('trim', sphereG(0.24), T(8, 0.9, -1.7));
    });
    rig.morphs.push((sp) => { const k = sp.pos.payload ?? 0; for (const d of doors) d.set(k); cargo.visible = k > 0.02; cargo.position.y = 1.6 + k * 1.25; frames.visible = k > 0.02; });
    // Bay frames and the gold-lined floor, seen when the doors are open.
    const frames = part(ctx, [0, 0, 0], (p) => {
      for (let x = -11; x < 10.8; x += 1.8) p.add('metal', bodyPatch(body, rad([[x, 21], [x + 0.18, 21], [x + 0.18, 159], [x, 159]]), { lift: 0.06, nu: 1, nv: 16 }));
      for (const a of [30, 146]) p.add('trim', bodyPatch(body, rad([[-11.4, a], [10.7, a], [10.7, a + 4], [-11.4, a + 4]]), { lift: 0.065, nu: 20, nv: 1 }));
    });
    const omsGlow = [1, -1].map((s) => { const m = new THREE.Mesh(new THREE.ConeGeometry(0.4, 4, 16, 1, true).rotateZ(Math.PI / 2).translate(-2, 0, 0), new THREE.MeshBasicMaterial({ color: 0xa8c8ff, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })); m.position.set(-16.7, 2.75, s * 1.95); root.add(m); return m; });
    rig.morphs.push((sp) => { for (const m of omsGlow) m.visible = !!sp.on.oms; });
    // The second half of the split rudder opens the other way.
    const e = rig.splits[0];
    const twin = { pivot: e.pivot.clone(), axis: e.axis.clone(), side: -1 };
    root.add(twin.pivot);
    twin.axis.negate();
    rig.splits.push(twin);
    heatShell(ctx, [bodyPatch(body, rad([[12, -90], [21.9, -90], [21.9, 5], [12, -20]]), { lift: 0.04, nu: 14, nv: 10 }), bodyPatch(body, rad([[12, 270], [21.9, 270], [21.9, 175], [12, 200]]), { lift: 0.04, nu: 14, nv: 10 })]);
    void mats;
  },
});

// ---------------------------------------------------------------------------------------------------- SR-71
const SR_BODY = [
  C(-13.6, 0.05, 0.2, 0.05, 0.05), C(-11.5, 0.42, 0.12, 0.36, 0.3, 1.7, 1.7), C(-8, 0.72, 0.05, 0.66, 0.5, 1.8, 1.8), C(-3, 0.95, 0, 0.8, 0.62, 1.7, 1.8), C(2, 1.25, -0.04, 0.84, 0.66, 1.45, 1.7),
  C(5, 1.55, -0.05, 0.82, 0.66, 1.3, 1.7), C(8, 1.62, -0.05, 0.76, 0.62, 1.25, 1.7), C(11, 1.5, -0.04, 0.68, 0.56, 1.25, 1.7), C(14, 1.18, -0.02, 0.52, 0.46, 1.3, 1.7), C(16.6, 0.72, 0, 0.32, 0.3, 1.5, 1.8), C(18.6, 0.24, 0.02, 0.13, 0.12, 1.8), C(19.2, 0.03, 0.02, 0.03, 0.03),
];
const SR_WING = [seg(0.5, 1.0, 13.2, 0, 0.03), seg(1.2, -0.4, 11.6, 0, 0.032), seg(4.6, -3.4, 8.2, 0, 0.032), seg(7.2, -8.0, 3.6, 0, 0.03), seg(8.45, -10.4, 1.1, 0, 0.03)];
const SR_FIN = [seg(0, -8.9, 4.5, 0, 0.05), seg(2.9, -10.6, 2.2, 0, 0.045)];
const srNac = (z) => [C(-12.3, 0.72, 0, 0.72, 0.72), C(-10, 0.86, 0, 0.86, 0.86), C(-6, 0.92, 0, 0.92, 0.92), C(-2, 0.92, 0, 0.92, 0.92), C(-0.6, 0.84, 0, 0.84, 0.84)].map((s) => ({ ...s, zc: z }));
const buildBlackbird = buildCraft({
  body: { stations: SR_BODY, step: 0.5 },
  paint: (spec) => ({ bellyAngle: -10, rings: [-10, -7, -4, -1, 2, 5, 8, 11, 14, 16.5], seams: [[-8, 60, 14, 60], [-8, 30, 12, 30], [-6, -40, 12, -40]], regs: [{ x: -5, a: 40, size: 0.28, str: spec.registration, color: '#8b2f2f', weight: 'normal' }],
    stencils: [{ str: 'NO STEP OUTBOARD OF LINE', x: 4, a: 26, size: 0.05, color: '#8b2f2f' }, { str: 'RESCUE', x: 9.6, a: 44, size: 0.09, color: '#8b2f2f' }],
    dirt: { mottle: 0.2, streaks: [{ x: 5, a: 70, len: 6, w: 0.3, alpha: 0.3, color: '#50545c' }] } }),
  surfaces: [
    { name: 'wing', sections: SR_WING, z0: 0.5, z1: 8.45, hinge: 0.86, tipRound: 0.03, tip: false, parts: [{ kind: 'elevon', z0: 1.4, z1: 3.6 }, { kind: 'elevon', z0: 5.6, z1: 8.1 }],
      paint: () => ({ extra: (g) => { g.strokeStyle = 'rgba(150,50,50,0.8)'; g.lineWidth = 0.05; for (const s of [1, -1]) { g.beginPath(); g.moveTo(1.2, s * 1.4); g.lineTo(3.6, s * 1.4); g.lineTo(3.6, s * 6.2); g.stroke(); } roundel(g, 6.4, 2.0, 0.5, ['#27406e', '#c8ccd2', '#8a2f30'], 0.8); } }) },
    { name: 'fin', sections: SR_FIN, z0: 0, z1: 2.9, m: upright(0, 0.75, 4.6, -15 * DEG), allMoving: 'rudder', tip: false, pivotX: -11 },
  ],
  canopy: { stations: [C(6.6, 0.06, 0.66, 0.06, 0.05), C(7.6, 0.4, 0.6, 0.44, 0.1), C(9.2, 0.46, 0.56, 0.52, 0.1), C(10.4, 0.42, 0.5, 0.46, 0.1), C(11.4, 0.2, 0.42, 0.2, 0.1), C(11.9, 0.02, 0.4, 0.02, 0.02)], mat: 'tint', bows: [8.5, 10.3], bowR: 0.05 },
  bodies: [{ pair: true, stations: srNac(4.6), mat: 'plain', capEnd: false }],
  nozzles: [-4.6, 4.6].map((z) => ({ x: -12.2, y: 0, z, r0: 0.74, r1: 0.68, len: 1.2, petals: 20, flame: [0.6, 8] })),
  gear: { noseY: -0.55, noseR: 0.3, mainY: -0.35, mainR: 0.35, mainW: 0.22, strut: 0.07, mainStrut: 0.11, wheels: [[0, -0.34], [0, 0], [0, 0.34]], doorW: 0.7, doorL: 1.8, noseDoorL: 1.8 },
  lights: { tip: [-10.6, 0, 8.5], tail: [-13.6, 0.25, 0], beacon: [-2, 0.82, 0] },
  extra(ctx) {
    const { fixed, rig, mats, body } = ctx;
    fixed.add('metal', probeGeometry(1.7, 0.025), T(19.1, 0.02, 0));
    for (const s of [1, -1]) {
      fixed.add('intake', std(new THREE.RingGeometry(0.2, 0.83, 28)), T(-0.62, 0, s * 4.6, 0, Math.PI / 2, 0));
      fixed.add('metal', std(new THREE.TorusGeometry(0.85, 0.022, 6, 32)), T(-0.58, 0, s * 4.6, 0, Math.PI / 2, 0));
      const spike = part(ctx, [0, 0, s * 4.6], (p) => p.add('plain', setUV0(revolve([[-2.4, 0.4], [-0.9, 0.52], [-0.1, 0.42], [1.6, 0.012]], 28), 0.0015, 0.0015)));
      rig.morphs.push((sp) => { spike.position.x = -0.66 * (sp.pos.spike ?? 0); });
    }
    heatShell(ctx, [wingSurface(SR_WING, 1.2, 8.3, { xf1: 0.12, detail: 1, thickScale: 1.4 }), bodyPatch(body, rad([[13, -60], [19, -60], [19, 60], [13, 60]]), { lift: 0.03 })]);
    void mats;
  },
});

// ---------------------------------------------------------------------------------------------------- X-15
const X15_BODY = [
  C(-6.9, 0.7, 0, 0.7, 0.7, 2.2), C(-5.8, 0.98, 0, 0.72, 0.72, 2.8), C(-3, 1.08, 0, 0.72, 0.72, 3), C(1.5, 1.05, 0, 0.72, 0.72, 2.9), C(3.6, 0.92, 0.0, 0.72, 0.7, 2.6), C(5.6, 0.68, 0.02, 0.62, 0.6, 2.2), C(7.2, 0.42, 0.02, 0.4, 0.4), C(8.3, 0.18, 0.02, 0.18, 0.18), C(8.6, 0.05, 0.02, 0.05, 0.05),
];
const buildX15 = buildCraft({
  body: { stations: X15_BODY, step: 0.3 },
  paint: (spec) => ({ rings: [-5, -3.5, -2, -0.5, 1, 2.4, 3.6, 5], seams: [[-6, 24, 3.6, 24], [-6, -24, 3.6, -24]], regs: [{ x: -4.2, a: 8, size: 0.24, str: spec.registration, color: '#e8e8e8' }],
    stencils: [{ str: 'X-15', x: 2.3, a: 10, size: 0.42, color: '#e8e8e8' }, { str: 'U.S. AIR FORCE', x: -1.0, a: 10, size: 0.22, color: '#e8e8e8' }, { str: 'RESCUE', x: 4.2, a: 40, size: 0.07, color: '#d8a030' }],
    extra: (P) => { for (const s of [1, -1]) for (const [x, a] of [[7.1, 60], [7.1, 0], [6.8, 60], [6.8, 0]]) P.blob(x, s > 0 ? a : 180 - a, 0.06, 0.08, '#d8dade', 1); }, dirt: { mottle: 0.16, streaks: [{ x: 1, a: 50, len: 4, w: 0.2, alpha: 0.3, color: '#8a8e96' }] } }),
  surfaces: [
    { name: 'wing', sections: [seg(0.95, 0.4, 3.1, 0, 0.05), seg(3.4, -1.3, 0.95, 0, 0.05)], z0: 0.95, z1: 3.4, hinge: 0.8, tip: false, parts: [{ kind: 'flap', z0: 1.1, z1: 2.4 }] },
    { name: 'stab', sections: [seg(0.95, -4.6, 2.2, -0.1, 0.05), seg(2.75, -6.4, 0.8, -0.55, 0.05)], z0: 0.95, z1: 2.75, allMoving: true, roll: 1, tip: false },
    { name: 'fin', sections: [seg(0, -3.7, 3.1, 0, 0.14), seg(1.35, -4.4, 2.4, 0, 0.14)], z0: 0, z1: 1.35, hinge: 0.99, m: upright(0, 0.65, 0), single: true, tip: false, paint: () => ({ stripes: [{ p0: 0.6, p1: 1.0, z0: 0, z1: 2, color: '#d8b13a', both: true }] }) },
    { name: 'fin2', sections: [seg(0, -4.4, 2.4, 0, 0.14), seg(1.2, -5.0, 1.8, 0, 0.14)], z0: 0, z1: 1.2, m: upright(0, 2.0, 0), single: true, allMoving: 'rudder', tip: false },
  ],
  canopy: { stations: [C(3.0, 0.1, 0.62, 0.05, 0.05), C(3.8, 0.36, 0.56, 0.34, 0.08), C(4.6, 0.36, 0.5, 0.36, 0.08), C(5.2, 0.24, 0.46, 0.22, 0.08), C(5.6, 0.02, 0.44, 0.02, 0.02)], mat: 'skin', bows: [] },
  nozzles: [{ x: -6.85, y: 0, z: 0, r0: 0.4, r1: 0.52, len: 0.8, petals: 20, flame: [0.46, 9], flameStyle: 'rocket' }],
  gear: { noseY: -0.45, noseR: 0.2, noseWheels: [[0, -0.12], [0, 0.12]], mainY: -0.4, mainR: 0.2, skids: true, skidRoot: 0.8, noDoors: true, strut: 0.04, retractAngle: 1.2 },
  lights: { tail: [-6.9, 3.2, 0] },
  extra(ctx) {
    const { fixed, rig, body } = ctx;
    for (const s of [1, -1]) fixed.add('window', std(new THREE.PlaneGeometry(0.34, 0.2)), T(4.9, 0.76, s * 0.27, 0, s > 0 ? 0.35 : Math.PI - 0.35, 0));
    fixed.add('dark', sphereG(0.17), T(8.55, 0.02, 0));
    const vent = part(ctx, [0, -0.62, 0], (p) => p.add('plain', setUV0(wingSurface([seg(0, -4.0, 2.8, 0, 0.14), seg(1.1, -4.6, 2.2, 0, 0.14)], 0, 1.1, { detail: 1, tipRound: 0.02 }), 0.0015, 0.0015), T(0, 0, 0, Math.PI / 2, 0, 0)));
    rig.morphs.push((sp) => { vent.visible = sp.finOn !== false; });
    heatShell(ctx, [bodyPatch(body, rad([[5, -80], [8.5, -80], [8.5, 80], [5, 80]]), { lift: 0.02 }), bodyPatch(body, rad([[5, 100], [8.5, 100], [8.5, 260], [5, 260]]), { lift: 0.02 })]);
  },
});

// ---------------------------------------------------------------------------------------------------- X-43A on its booster
const X43_BODY = [
  C(-1.9, 0.62, 0.12, 0.1, 0.28, 3, 5), C(-1.4, 0.72, 0.1, 0.2, 0.34, 3, 6), C(-0.6, 0.76, 0.06, 0.26, 0.38, 3, 7), C(0.4, 0.74, 0.02, 0.24, 0.28, 3, 5), C(1.2, 0.68, -0.02, 0.15, 0.14, 2.6, 3), C(1.75, 0.55, -0.04, 0.03, 0.03, 2, 2),
];
const buildX43 = buildCraft({
  body: { stations: X43_BODY, step: 0.12, capEnd: true },
  paint: () => ({ bellyAngle: -10, rings: [-1.4, -0.8, -0.2, 0.4], seams: [[-1.6, 60, 0.8, 60]], stencils: [{ str: 'X-43A', x: -0.6, a: 62, size: 0.16, color: '#e8e8e8' }, { str: 'HYPER-X', x: 0.35, a: 62, size: 0.08, color: '#e8e8e8' }],
    extra: (P) => { P.poly([[1.45, -90], [1.8, -90], [1.8, 270], [1.45, 270]], '#5d5a55'); } }),
  surfaces: [
    { name: 'wing', sections: [seg(0.68, -0.7, 1.15, 0.12, 0.05), seg(1.02, -1.15, 0.72, 0.12, 0.05)], z0: 0.68, z1: 1.02, allMoving: true, roll: 1.2, tip: false },
    { name: 'fin', sections: [seg(0, -1.0, 0.95, 0, 0.05), seg(0.5, -1.4, 0.55, 0, 0.05)], z0: 0, z1: 0.5, hinge: 0.7, m: upright(0, 0.2, 0.52), tip: true, parts: [{ kind: 'rudder', z0: 0.05, z1: 0.48 }] },
  ],
  nozzles: [{ x: -1.55, y: -0.32, z: 0, r0: 0.2, r1: 0.22, len: 0.2, hidden: true, flame: [0.2, 3.2], flameStyle: 'scram' }],
  gear: { noseY: -0.12, noseR: 0.1, noseWheels: [[0, 0]], mainY: -0.15, mainR: 0.1, skids: true, skidLen: 0.35, skidRoot: 0.25, noDoors: true, strut: 0.02, retractAngle: 1.3 },
  lights: { tail: [-1.9, 0.3, 0], scale: 0.5 },
  extra(ctx) {
    const { fixed, rig, body, detail } = ctx;
    fixed.add('steel', roundedBox(1.0, 0.16, 0.86, 0.03), T(-0.55, -0.38, 0)); // engine module
    fixed.add('intake', boxG(0.02, 0.12, 0.78), T(-0.04, -0.38, 0));
    const cowl = part(ctx, [-0.35, -0.46, 0], (p) => p.add('metal', roundedBox(0.42, 0.02, 0.8, 0.008), T(0.21, 0, 0)));
    rig.morphs.push((sp) => { cowl.rotation.z = 0.34 * (1 - (sp.pos.cowl ?? 0)); });
    // The booster: a winged solid rocket behind an adapter, dropped once it is spent.
    const stack = part(ctx, [0, 0, 0], (p) => {
      p.add('plain', setUV0(std(loftBody([C(-2.9, 0.63, 0, 0.63, 0.63), C(-2.2, 0.55, 0.02, 0.3, 0.45, 2.6), C(-1.7, 0.45, 0.05, 0.1, 0.25, 3)], { detail, step: 0.2 }).geo), 0.0015, 0.0015));
      p.add('radome', revolve([[-11.6, 0.001], [-11.6, 0.63], [-2.9, 0.63], [-2.85, 0.6]], 32));
      for (const x of [-4.2, -7.5, -10.8]) p.add('dark', revolve([[x - 0.12, 0.634], [x + 0.12, 0.634]], 32));
      p.add('exhaust', revolve([[-12.6, 0.52], [-12.1, 0.34], [-11.6, 0.22]], 24));
      p.add('intake', revolve([[-12.58, 0.5], [-12.1, 0.32], [-11.7, 0.05]], 24));
      p.addPair('radome', wingSurface([seg(0.5, -5.6, 5.2, 0.4, 0.04), seg(3.3, -9.2, 1.6, 0.4, 0.04)], 0.5, 3.3, { detail: 1, tipRound: 0.02, map: () => [0, 0] }));
      for (const a of [Math.PI / 2 + 0.6, -Math.PI / 2 - 0.6, -Math.PI / 2 + Math.PI]) void a;
      for (const r of [0.55, Math.PI - 0.55, -Math.PI / 2]) p.add('radome', wingSurface([seg(0.55, -9.9, 1.6, 0, 0.05), seg(1.6, -10.7, 0.8, 0, 0.05)], 0.55, 1.6, { detail: 1, tipRound: 0.02, map: () => [0, 0] }), T(0, 0, 0, -r, 0, 0));
    });
    const plume = burnerFlame(0.52, 16, 'rocket'); plume.group.position.x = -12.4;
    stack.add(plume.group);
    rig.morphs.push((sp, st) => {
      stack.visible = sp.boost?.attached !== false; plume.group.visible = !!sp.boost?.burning; plume.tick(st.time, 1);
    });
    rig.spots.booster = stack;
    heatShell(ctx, [bodyPatch(body, rad([[0.6, -80], [1.72, -80], [1.72, 260], [0.6, 260]]), { lift: 0.012, nv: 24 })]);
  },
});

// ---------------------------------------------------------------------------------------------------- Nightfall H-10 (original design)
const NF_BODY = [
  C(-13, 1.7, 0.1, 0.35, 0.55, 2.6, 5), C(-10, 2.1, 0.08, 0.72, 0.86, 2.2, 5), C(-5, 2.15, 0.02, 0.95, 1.05, 1.9, 5), C(0, 1.95, -0.05, 0.98, 1.0, 1.7, 4), C(4, 1.7, -0.1, 0.92, 0.78, 1.5, 2.6), C(8, 1.38, -0.12, 0.76, 0.56, 1.35, 1.9), C(12, 0.92, -0.12, 0.46, 0.38, 1.3, 1.7), C(15.4, 0.42, -0.1, 0.2, 0.18, 1.4, 1.7), C(17, 0.03, -0.09, 0.03, 0.03),
];
const NF_WING = [seg(1.5, 3.5, 15.6, -0.1, 0.03), seg(2.6, -0.5, 11.8, -0.12, 0.03), seg(4.2, -3.6, 8.9, -0.16, 0.028), seg(6.4, -7.9, 4.6, -0.28, 0.026), seg(7.3, -10.6, 1.8, -0.5, 0.026)];
const COPPER = '#c9763a';
const buildNightfall = buildCraft({
  body: { stations: NF_BODY, step: 0.4 },
  paint: (spec) => ({
    bellyAngle: -5, rings: [-9, -6, -3, 0, 3, 6, 9, 12, 14.5], seams: [[-10, 60, 5, 60], [-10, 25, 12, 25], [-8, -40, 9, -40], [-6, 82, 4, 82]],
    ribbons: [{ x0: -11, x1: 13, lo: (x) => 7 - (x + 11) * 0.1, hi: (x) => 9.5 - (x + 11) * 0.12, color: COPPER }, { x0: 2, x1: 14, lo: () => 12, hi: () => 12.9, color: COPPER }],
    regs: [{ x: -7.6, a: 22, size: 0.42, str: spec.registration, color: COPPER }], stencils: [{ str: 'NIGHTFALL', x: 3.6, a: 28, size: 0.26, color: '#9aa2ad', stretch: 1.4 }, { str: 'HOT SURFACE', x: 11, a: 14, size: 0.05, color: COPPER }],
    extra: (P) => {
      // Ceramic nose and a hexagon shield emblem.
      P.poly([[14.6, -90], [17.1, -90], [17.1, 270], [14.6, 270]], '#4a4640');
      for (const s of [1, -1]) P.local(5.8, 34, s, (g) => { g.strokeStyle = COPPER; g.lineWidth = 0.03; g.beginPath(); for (let i = 0; i <= 6; i++) { const a = i * Math.PI / 3; g[i ? 'lineTo' : 'moveTo'](Math.cos(a) * 0.3, Math.sin(a) * 0.3); } g.stroke(); g.fillStyle = COPPER; g.beginPath(); g.moveTo(-0.16, -0.1); g.lineTo(0.2, 0); g.lineTo(-0.16, 0.1); g.lineTo(-0.08, 0); g.fill(); });
    }, dirt: { mottle: 0.14 },
  }),
  surfaces: [
    { name: 'wing', sections: NF_WING, z0: 1.5, z1: 7.3, hinge: 0.84, tipRound: 0.03, parts: [{ kind: 'elevon', z0: 2.4, z1: 4.6 }, { kind: 'elevon', z0: 4.65, z1: 6.8 }], paint: () => ({ extra: (g) => { g.fillStyle = '#4a4640'; g.fillRect(1.5, -0.16, 7, 0.32); } }) },
    { name: 'fin', sections: [seg(0, -7.6, 5.0, 0, 0.04), seg(2.7, -10.8, 2.0, 0, 0.035)], z0: 0, z1: 2.7, hinge: 0.74, m: upright(0, 0.35, 1.75, 24 * DEG), parts: [{ kind: 'rudder', z0: 0.4, z1: 2.5 }] },
  ],
  canopy: { stations: [C(4.6, 0.08, 0.72, 0.05, 0.05), C(5.8, 0.42, 0.66, 0.36, 0.1), C(7.2, 0.46, 0.55, 0.42, 0.1), C(8.6, 0.36, 0.4, 0.3, 0.1), C(9.8, 0.14, 0.26, 0.1, 0.08), C(10.2, 0.02, 0.22, 0.02, 0.02)], mat: 'tint', bows: [6.4], seats: [{ x: 6.4, y: 0.3 }] },
  nozzles: [-0.95, 0.95].map((z) => ({ x: -12.6, y: -0.15, z, r0: 0.62, r1: 0.55, len: 0.9, petals: 14, flame: [0.5, 8], flameStyle: 'scram' })),
  gear: { noseY: -0.6, noseR: 0.32, mainY: -0.6, mainR: 0.42, mainW: 0.28, strut: 0.06, mainStrut: 0.09, doorW: 0.5, doorL: 1.7, noseDoorL: 1.5 },
  lights: { tip: [-11.2, -0.52, 7.34], tail: [-13, 0.4, 0], beacon: [-3, 0.97, 0] },
  extra(ctx) {
    const { fixed, rig, body } = ctx;
    // Under-slung engine tunnel: two boxes with moving ramps in the mouth.
    fixed.add('plain', setUV0(std(loftBody([C(-12.6, 1.62, -0.75, 0.3, 0.42, 6), C(-8, 1.66, -0.9, 0.3, 0.52, 7), C(-2, 1.62, -0.95, 0.3, 0.48, 8), C(1.2, 1.56, -0.9, 0.2, 0.46, 9)], { detail: 1, step: 0.6 }).geo), 0.0015, 0.0015));
    for (const s of [1, -1]) {
      fixed.add('intake', boxG(0.04, 0.62, 1.44), T(1.22, -1.02, s * 0.78));
      const ramp = part(ctx, [2.9, -0.62, s * 0.78], (p) => p.add('metal', roundedBox(1.9, 0.03, 1.42, 0.01), T(-0.95, 0, 0)));
      rig.morphs.push((sp) => { ramp.rotation.z = 0.06 + 0.17 * (sp.mode === 'TURB' ? 0 : sp.mode === 'RAM' ? 0.6 : 1); });
    }
    fixed.add('steel', boxG(1.6, 0.66, 0.08), T(2.0, -1.0, 0));
    fixed.add('metal', probeGeometry(0.9, 0.018), T(16.9, -0.09, 0));
    // Sliding heat shield over the canopy.
    const shield = part(ctx, [0, 0, 0], (p) => { const lo = loftBody([C(4.7, 0.2, 0.72, 0.1, 0.1), C(5.8, 0.46, 0.66, 0.41, 0.12), C(7.2, 0.5, 0.55, 0.47, 0.12), C(8.6, 0.4, 0.4, 0.34, 0.12), C(9.9, 0.16, 0.25, 0.12, 0.1), C(10.3, 0.03, 0.21, 0.03, 0.03)], { detail: 1, step: 0.3 }); p.add('steel', lo.geo); });
    rig.morphs.push((sp) => { const k = sp.pos.shield ?? 0; shield.visible = k > 0.01; shield.position.x = -3.2 * (1 - k); shield.position.y = -0.34 * (1 - k); });
    heatShell(ctx, [wingSurface(NF_WING, 1.6, 7.2, { xf1: 0.1, detail: 1, thickScale: 1.5 }), bodyPatch(body, rad([[11.5, -80], [16.9, -80], [16.9, 80], [11.5, 80]]), { lift: 0.02 }), bodyPatch(body, rad([[11.5, 100], [16.9, 100], [16.9, 260], [11.5, 260]]), { lift: 0.02 })]);
    ctx.fixed.addPair('metal', wingSurface(NF_WING, 7.25, 7.3, { detail: 0 }));
  },
});

// ---------------------------------------------------------------------------------------------------- F-22
const RAPTOR_BODY = [
  C(-7.4, 1.3, 0, 0.42, 0.4, 3, 3), C(-5.5, 1.75, 0, 0.66, 0.6, 2.6, 3.4), C(-2.5, 1.95, 0, 0.82, 0.78, 2.4, 4), C(0.5, 1.95, 0, 0.88, 0.85, 2.2, 4), C(3, 1.7, 0, 0.8, 0.85, 1.9, 3.4), C(4.4, 1.05, 0.05, 0.75, 0.72, 1.6, 2), C(6.4, 0.8, 0.08, 0.58, 0.5, 1.45, 1.8), C(8.4, 0.5, 0.06, 0.34, 0.32, 1.4, 1.7), C(9.8, 0.16, 0.02, 0.12, 0.12, 1.5), C(10.2, 0.02, 0, 0.02, 0.02),
];
const RAPTOR_WING = [seg(1.6, 3.0, 9.0, 0.08, 0.045), seg(2.4, 2.0, 8.0, 0.06, 0.045), seg(6.3, -2.9, 2.3, -0.2, 0.04), seg(6.78, -3.9, 1.2, -0.23, 0.035)];
const fighterMarks = (y = 3.0, z = 4.6) => (g) => { roundel(g, z, y, 0.42, ['#5a6169', '#8a9198', '#5a6169'], 0.9); roundel(g, z, -y, 0.42, ['#5a6169', '#8a9198', '#5a6169'], 0.9); };
const flatNozzle = (ctx, x, y, z, w, h, len) => {
  // Two-dimensional nozzle: top and bottom flaps that swing with the thrust-vectoring command.
  const { fixed, rig, root, mats } = ctx;
  for (const s of [1, -1]) fixed.add('steel', roundedBox(len * 0.8, h, 0.09, 0.03), T(x - len * 0.35, y, z + s * w));
  fixed.add('intake', boxG(0.05, h * 0.92, w * 1.9), T(x - 0.05, y, z));
  const flaps = [1, -1].map((s) => {
    const g = new THREE.Group(); g.position.set(x, y + s * h * 0.5, z);
    const m = new THREE.Mesh(roundedBox(len, 0.07, w * 1.9, 0.02), mats.exhaust); m.position.x = -len / 2; g.add(m); root.add(g);
    return { g, s };
  });
  rig.vectors ??= [];
  rig.vectors.push((pitch) => { for (const f of flaps) f.g.rotation.z = f.s * 0.13 + pitch; });
  rig.vectors.at(-1)(0);
};
const buildRaptor = buildCraft({
  body: { stations: RAPTOR_BODY, step: 0.35 },
  paint: (spec) => ({ bellyAngle: -10, rings: [-5, -3, -1, 1, 3, 5, 7], seams: [[-5, 60, 3, 60], [-5, 30, 6, 30], [-4, -60, 4, -60]], regs: [{ x: -5.4, a: 50, size: 0.2, str: spec.registration, weight: 'normal' }],
    extra: (P) => { P.poly([[8.0, -90], [10.3, -90], [10.3, 270], [8.0, 270]], '#6b737a'); for (const [x, a, r] of [[-2, 60, 2.2], [1.5, 40, 1.6], [-4, 100, 2], [0, 130, 2]]) P.blob(x, a, r, r * 0.45, '#5f676f', 0.22); for (const s of [1, -1]) P.local(6.4, 30, s, (g) => roundel(g, 0, 0, 0.26, ['#5a6169', '#9aa1a8', '#5a6169'], 0.9)); }, dirt: { mottle: 0.12 } }),
  surfaces: [
    { name: 'wing', sections: RAPTOR_WING, z0: 1.6, z1: 6.78, hinge: 0.78, tipRound: 0.03, parts: [{ kind: 'flap', z0: 2.0, z1: 4.2 }, { kind: 'aileron', z0: 4.25, z1: 6.3 }], paint: () => ({ extra: (g) => { fighterMarks(2.6, 4.7)(g); g.fillStyle = 'rgba(90,98,106,0.5)'; g.beginPath(); g.ellipse(3.4, 3.4, 1.2, 1.1, 0.4, 0, TAU); g.fill(); } }) },
    { name: 'stab', sections: [seg(1.9, -5.2, 3.7, 0.0, 0.035), seg(4.0, -7.6, 1.7, 0.0, 0.03), seg(4.4, -8.4, 0.7, 0, 0.03)], z0: 1.75, z1: 4.4, allMoving: true, roll: 0.5 },
    { name: 'fin', sections: [seg(0, -2.9, 4.4, 0, 0.045), seg(2.3, -4.9, 2.6, 0, 0.04), seg(2.7, -5.8, 1.4, 0, 0.04)], z0: 0, z1: 2.7, hinge: 0.72, m: upright(0, 0.45, 1.75, 28 * DEG), parts: [{ kind: 'rudder', z0: 0.5, z1: 2.2 }] },
  ],
  canopy: { stations: [C(2.6, 0.08, 0.86, 0.05, 0.05), C(3.6, 0.46, 0.76, 0.46, 0.1, 2.1), C(4.8, 0.52, 0.66, 0.6, 0.12, 2.1), C(6.0, 0.4, 0.55, 0.42, 0.12), C(6.9, 0.14, 0.42, 0.12, 0.1), C(7.1, 0.02, 0.4, 0.02, 0.02)], mat: 'gold', seats: [{ x: 4.2, y: 0.42 }] },
  nozzles: [-0.72, 0.72].map((z) => ({ x: -7.6, y: 0, z, len: 0.9, hidden: true, flame: [0.42, 5.5] })),
  gear: { noseY: -0.5, noseR: 0.29, mainY: -0.5, mainR: 0.38, mainW: 0.26, strut: 0.05, mainStrut: 0.07, doorW: 0.5, doorL: 1.5 },
  lights: { tip: [-3.6, -0.22, 6.8], tail: [-6.6, 3.0, 2.95], beacon: [-1, 0.9, 0] },
  extra(ctx) {
    const { fixed } = ctx;
    for (const s of [1, -1]) {
      fixed.add('plain', setUV0(std(loftBody([C(0.5, 0.42, 0, 0.72, 0.72, 5), C(3.2, 0.44, -0.02, 0.66, 0.7, 7), C(4.3, 0.42, -0.04, 0.6, 0.66, 8)].map((q) => ({ ...q, zc: s * 1.42 })), { detail: 1 }).geo), 0.0015, 0.0015));
      fixed.add('intake', boxG(0.04, 1.1, 0.7), T(4.32, -0.06, s * 1.42));
    }
    for (const z of [-0.72, 0.72]) flatNozzle(ctx, -7.3, 0, z, 0.62, 0.62, 1.1);
    bayDoors(ctx, -1.6, 2.6, -90, -52, 'bay', 1.5);
  },
});

// ---------------------------------------------------------------------------------------------------- F-35B
const LIGHT_BODY = [
  C(-6.3, 0.62, 0, 0.6, 0.6, 2.1), C(-4.6, 1.15, 0, 0.72, 0.68, 2.3, 2.6), C(-2, 1.5, 0, 0.92, 0.82, 2.3, 3), C(0.6, 1.55, 0, 1.02, 0.88, 2.2, 3.2), C(2.4, 1.35, 0, 1.0, 0.88, 2, 3), C(3.8, 0.95, 0.05, 0.82, 0.78, 1.7, 2), C(5.4, 0.72, 0.05, 0.56, 0.58, 1.5, 1.9), C(7, 0.42, 0.02, 0.3, 0.34, 1.5, 1.8), C(8.1, 0.12, 0, 0.1, 0.1, 1.7), C(8.4, 0.02, 0, 0.02, 0.02),
];
const buildLightning = buildCraft({
  body: { stations: LIGHT_BODY, step: 0.3 },
  paint: (spec) => ({ bellyAngle: -10, rings: [-4, -2, 0, 2, 4, 6], seams: [[-4, 60, 3, 60], [-4, 25, 5, 25], [-3, -60, 3, -60]], regs: [{ x: -4.2, a: 40, size: 0.17, str: spec.registration, weight: 'normal' }],
    extra: (P) => { P.poly([[6.6, -90], [8.5, -90], [8.5, 270], [6.6, 270]], '#5a626a'); for (const s of [1, -1]) P.local(4.8, 24, s, (g) => roundel(g, 0, 0, 0.24, ['#50575e', '#8d949b', '#50575e'], 0.9)); for (const [x, a0] of [[-1, 45], [2, 35], [-3, 75]]) for (const s of [1, -1]) P.poly([[x, s > 0 ? a0 : 180 - a0], [x + 1.5, s > 0 ? a0 + 3 : 177 - a0], [x + 1.2, s > 0 ? a0 + 8 : 172 - a0], [x - 0.3, s > 0 ? a0 + 5 : 175 - a0]], '#5f676f', 0.6); } }),
  surfaces: [
    { name: 'wing', sections: [seg(1.3, 1.9, 6.0, 0.18, 0.045), seg(2.0, 1.2, 5.3, 0.16, 0.045), seg(5.35, -1.7, 1.9, 0.08, 0.035)], z0: 1.3, z1: 5.35, hinge: 0.76, parts: [{ kind: 'flap', z0: 1.7, z1: 3.5 }, { kind: 'aileron', z0: 3.55, z1: 5.1 }], paint: () => ({ extra: fighterMarks(1.7, 3.7) }) },
    { name: 'stab', sections: [seg(1.15, -4.4, 2.9, 0.05, 0.035), seg(3.5, -6.0, 1.3, 0.05, 0.03)], z0: 1.05, z1: 3.5, allMoving: true, roll: 0.5 },
    { name: 'fin', sections: [seg(0, -2.8, 3.3, 0, 0.045), seg(2.1, -4.4, 1.6, 0, 0.04)], z0: 0, z1: 2.1, hinge: 0.72, m: upright(0, 0.5, 1.15, 25 * DEG), parts: [{ kind: 'rudder', z0: 0.3, z1: 1.9 }] },
  ],
  canopy: { stations: [C(2.3, 0.1, 0.92, 0.06, 0.05), C(3.2, 0.44, 0.78, 0.44, 0.1), C(4.2, 0.48, 0.66, 0.52, 0.12), C(5.1, 0.36, 0.52, 0.36, 0.12), C(5.9, 0.12, 0.4, 0.1, 0.1), C(6.1, 0.02, 0.38, 0.02, 0.02)], mat: 'gold', bows: [4.9], seats: [{ x: 3.7, y: 0.4 }] },
  gear: { noseY: -0.5, noseR: 0.27, mainY: -0.45, mainR: 0.36, mainW: 0.24, strut: 0.05, mainStrut: 0.07, doorW: 0.45, doorL: 1.3 },
  lights: { tip: [-1.6, 0.08, 5.38], tail: [-5.6, 2.45, 2.0], beacon: [-0.6, 1.02, 0] },
  extra(ctx) {
    const { fixed, rig, root, body } = ctx;
    for (const s of [1, -1]) {
      fixed.add('plain', setUV0(std(loftBody([C(0, 0.4, 0, 0.7, 0.7, 4), C(2.5, 0.42, -0.05, 0.62, 0.62, 5), C(3.5, 0.38, -0.08, 0.52, 0.56, 5)].map((q) => ({ ...q, zc: s * 1.15 })), { detail: 1 }).geo), 0.0015, 0.0015));
      fixed.add('intake', std(new THREE.CircleGeometry(1, 20)), T(3.51, -0.1, s * 1.15, 0, Math.PI / 2, 0, 0.34, 0.46, 1));
    }
    // Lift fan behind the cockpit with its big hinged door, and doors under it.
    const c = [1.95, 1.02, 0];
    const fan = part(ctx, c, (p) => { p.add('intake', cylY(0.52, 0.52, 0.06, 28)); for (let i = 0; i < 12; i++) p.add('steel', roundedBox(0.42, 0.012, 0.09, 0.005), T(0, 0.035, 0, 0, (i / 12) * TAU, 0).multiply(T(0.27, 0, 0, 0.5, 0, 0))); p.add('metal', sphereG(0.12), T(0, 0.02, 0)); });
    const lid = hatch(ctx, rad([[1.3, 62], [2.5, 62], [2.5, 118], [1.3, 118]]), { hinge: [[1.3, 118 * DEG], [1.3, 62 * DEG]], open: -1.05, mat: 'plain', well: null, lift: 0.03 });
    bayDoors(ctx, 1.3, 2.5, -90, -60, 'stovl', 1.4);
    bayDoors(ctx, -1.6, 1.2, -80, -45, 'bay', 1.4);
    // Swivel nozzle: a jointed duct that turns 90 degrees down.
    const nozzle = new THREE.Group();
    nozzle.position.set(-6.2, 0, 0);
    root.add(nozzle);
    const j2 = new THREE.Group(); j2.position.set(-0.55, 0, 0);
    const seg1 = part(ctx, [0, 0, 0], (p) => p.add('exhaust', revolve([[-0.6, 0.56], [-0.3, 0.6], [0.1, 0.6]], 24)), nozzle);
    void seg1; nozzle.add(j2);
    part(ctx, [0, 0, 0], (p) => { p.add('exhaust', revolve([[-1.25, 0.42], [-0.7, 0.54], [0, 0.58]], 24)); p.add('intake', revolve([[-1.24, 0.41], [-0.3, 0.5]], 24)); p.add('intake', std(new THREE.CircleGeometry(0.5, 20)), T(-0.3, 0, 0, 0, -Math.PI / 2, 0)); }, j2);
    const flame = burnerFlame(0.42, 5.5); flame.group.position.set(-1.1, 0, 0); j2.add(flame.group); rig.burners.push(flame);
    rig.morphs.push((sp) => { const k = sp.pos.stovl ?? 0; nozzle.rotation.z = k * 0.75; j2.rotation.z = k * 0.82; lid.set(Math.min(1, k * 2)); fan.visible = k > 0.02; fan.rotation.y += 0.5 * k; });
    void body;
  },
});

// ---------------------------------------------------------------------------------------------------- F-14
const TOM_BODY = [
  C(-7.2, 0.5, 0.05, 0.16, 0.16, 3), C(-4, 1.3, 0.05, 0.42, 0.34, 3, 3), C(-1, 1.55, 0.1, 0.62, 0.42, 2.6, 3), C(2, 1.25, 0.16, 0.8, 0.6, 2.2, 2.6), C(4, 0.8, 0.12, 0.8, 0.78, 2), C(6, 0.72, 0.06, 0.66, 0.76, 2), C(8, 0.52, 0, 0.44, 0.52, 2), C(9.4, 0.24, -0.06, 0.2, 0.22, 2), C(10, 0.02, -0.08, 0.02, 0.02),
];
const TOM_WING = [seg(2.7, 0.7, 4.2, 0.35, 0.05), seg(9.75, -1.9, 1.5, 0.3, 0.045)];
const tomNac = (s) => [C(-8.1, 0.68, -0.35, 0.66, 0.66, 2.1), C(-5, 0.82, -0.36, 0.74, 0.74, 2.6), C(-1, 0.86, -0.4, 0.8, 0.8, 3.4), C(2.4, 0.76, -0.4, 0.8, 0.82, 6), C(4.0, 0.68, -0.4, 0.78, 0.8, 8)].map((q) => ({ ...q, zc: s * 1.55 }));
const buildTomcat = buildCraft({
  body: { stations: TOM_BODY, step: 0.35 },
  paint: (spec) => ({ bellyAngle: -15, rings: [-4, -2, 0, 2, 4, 6, 8], seams: [[-4, 45, 3, 45], [3, 10, 8, 10]], regs: [{ x: -4, a: 62, size: 0.2, str: spec.registration, weight: 'normal' }], stencils: [{ str: 'RESCUE', x: 5.6, a: 24, size: 0.07, color: '#a02020' }, { str: '114', x: 7.4, a: 14, size: 0.42, color: '#23272c' }],
    extra: (P) => { P.poly([[8.6, -90], [10.1, -90], [10.1, 270], [8.6, 270]], '#3a4047'); P.poly([[6.6, 62], [8.6, 60], [8.6, 120], [6.6, 118]], '#23262a'); for (const s of [1, -1]) P.local(4.6, 4, s, (g) => roundel(g, 0, 0, 0.3, ['#27406e', '#d8dde2', '#a8322e'], 0.9)); }, dirt: { mottle: 0.16, streaks: [{ x: 3, a: 40, len: 5, w: 0.2, alpha: 0.2 }] } }),
  swing: { x: -0.9, y: 0.35, z: 2.75, angle: 46 * DEG },
  surfaces: [
    { name: 'wing', sections: TOM_WING, z0: 1.9, z1: 9.75, hinge: 0.78, group: 'swing', tipRound: 0.04, parts: [{ kind: 'flap', z0: 3.2, z1: 8.9 }], paint: () => ({ extra: (g) => { roundel(g, 7.2, 1.0, 0.36, ['#27406e', '#d8dde2', '#a8322e'], 0.9); roundel(g, 7.2, -1.0, 0.36, ['#27406e', '#d8dde2', '#a8322e'], 0.9); } }) },
    { name: 'glove', sections: [seg(0.6, 4.6, 9.4, 0.36, 0.06), seg(1.6, 3.0, 7.6, 0.36, 0.07), seg(2.6, 1.0, 5.0, 0.36, 0.085), seg(3.2, -0.3, 3.4, 0.36, 0.09)], z0: 0.6, z1: 3.2, tip: false },
    { name: 'stab', sections: [seg(2.4, -5.6, 3.3, -0.05, 0.035), seg(4.9, -7.8, 1.3, -0.08, 0.03)], z0: 2.2, z1: 4.9, allMoving: true, roll: 0.9 },
    { name: 'fin', sections: [seg(0, -4.6, 3.7, 0, 0.045), seg(2.5, -7.0, 1.5, 0, 0.04)], z0: 0, z1: 2.5, hinge: 0.74, m: upright(0, 0.25, 1.6, 5 * DEG), parts: [{ kind: 'rudder', z0: 0.3, z1: 2.4 }], tip: false,
      paint: () => ({ extra: (g) => { for (const s of [1, -1]) { g.fillStyle = '#23272c'; g.beginPath(); g.moveTo(0.9, s * 0.2); g.lineTo(2.6, s * 0.1); g.lineTo(2.6, s * 1.6); g.lineTo(0.9, s * 2.9); g.fill(); g.fillStyle = '#c9a23a'; g.beginPath(); g.arc(1.8, s * 1.1, 0.34, 0, TAU); g.fill(); g.fillStyle = '#23272c'; g.beginPath(); g.moveTo(1.55, s * 1.0); g.lineTo(2.1, s * 0.95); g.lineTo(1.8, s * 1.4); g.fill(); } } }) },
  ],
  canopy: { stations: [C(2.2, 0.1, 0.9, 0.06, 0.05), C(3.2, 0.42, 0.8, 0.46, 0.1), C(5.2, 0.48, 0.66, 0.62, 0.12), C(6.6, 0.4, 0.55, 0.46, 0.12), C(7.5, 0.18, 0.4, 0.16, 0.1), C(7.8, 0.02, 0.36, 0.02, 0.02)], bows: [3.4, 4.9, 6.5], seats: [{ x: 5.4, y: 0.4 }, { x: 3.8, y: 0.45 }] },
  bodies: [{ stations: tomNac(1), capEnd: false }, { stations: tomNac(-1), capEnd: false }],
  nozzles: [-1.55, 1.55].map((z) => ({ x: -8.0, y: -0.35, z, r0: 0.66, r1: 0.56, len: 1.1, petals: 18, flame: [0.52, 6] })),
  gear: { noseY: -0.75, noseR: 0.28, mainY: -0.8, mainR: 0.42, mainW: 0.3, strut: 0.065, mainStrut: 0.09, doorW: 0.5, doorL: 1.6 },
  lights: { tip: [-2.2, 0.3, 9.8], swing: true, tail: [-7.6, 2.8, 1.8], beacon: [-0.6, 0.78, 0] },
  extra(ctx) {
    const { fixed } = ctx;
    for (const s of [1, -1]) { fixed.add('intake', boxG(0.04, 1.5, 1.24), T(3.98, -0.4, s * 1.55, 0, 0, -0.12)); fixed.add('plain', setUV0(roundedBox(1.0, 0.05, 1.36, 0.01), 0.0015, 0.0015), T(4.3, 0.34, s * 1.55, 0, 0, -0.05)); }
    fixed.add('steel', tubeBetween(vec(-6.0, -0.1, 0), vec(-8.6, -0.35, 0), 0.05, 0.04, 8)); // arrestor hook
    fixed.add('dark', sphereG(0.16), T(8.6, -0.55, 0)); fixed.add('dark', roundedBox(0.9, 0.18, 0.2, 0.05), T(8.1, -0.55, 0)); // chin camera pod
    fixed.add('metal', probeGeometry(0.8, 0.014), T(9.9, -0.08, 0));
    // The nozzle flames belong to engines 1 and 2; wings at full sweep tuck over the tail.
  },
});

// ---------------------------------------------------------------------------------------------------- B-2
const B2_WING = [
  seg(0, 9.2, 18.6, 0, 0.13, { camber: 0.0 }), seg(2.0, 7.9, 16.6, 0, 0.125), seg(4.6, 6.2, 11.9, 0, 0.11), seg(7.4, 4.35, 10.9, 0.02, 0.1), seg(10.6, 2.25, 11.9, 0.04, 0.095), seg(12.5, 1.0, 9.0, 0.06, 0.095), seg(18, -2.6, 5.6, 0.1, 0.09), seg(24.4, -6.8, 5.5, 0.16, 0.08), seg(26.2, -8.05, 2.0, 0.2, 0.06),
];
const buildSpirit = buildCraft({
  body: { stations: [C(-7, 0.2, 0.2, 0.1, 0.1), C(-4, 1.4, 0.3, 1.0, 0.9, 2, 2.2), C(0, 2.1, 0.3, 1.75, 1.6, 2, 2.4), C(4, 2.0, 0.2, 1.75, 1.5, 2, 2.4), C(6.6, 1.3, 0.1, 1.25, 0.95, 2, 2), C(8.6, 0.4, 0, 0.45, 0.35), C(9.3, 0.02, 0, 0.02, 0.02)], step: 0.5 },
  paint: (spec) => ({ bellyAngle: -20, rings: [-2, 1, 4, 6.4], regs: [{ x: 1.5, a: 30, size: 0.22, str: spec.registration, weight: 'normal' }] }),
  surfaces: [
    { name: 'wing', sections: B2_WING, z0: 0, z1: 26.2, hinge: 0.8, tipRound: 0.05, dz: 1.3, tip: false, parts: [{ kind: 'elevon', z0: 12.8, z1: 17 }, { kind: 'elevon', z0: 17.1, z1: 21 }, { kind: 'splitRudder', z0: 21.1, z1: 25 }],
      paint: () => ({ dirt: 0.12, extra: (g) => { g.strokeStyle = 'rgba(30,34,40,0.55)'; g.lineWidth = 0.05; for (const s of [1, -1]) { for (const z of [3, 6, 9, 12, 15, 18, 21]) { g.beginPath(); g.moveTo(z, s * 0.8); g.lineTo(z + 0.6, s * 6); g.stroke(); } } g.fillStyle = 'rgba(28,31,36,0.6)'; g.fillRect(3.0, 9.2, 3.2, 3.2); roundel(g, 15, 2.6, 0.6, ['#22262b', '#50565e', '#22262b'], 0.9); } }) },
  ],
  glazing: [[[6.1, 40], [7.2, 34], [6.9, 62], [6.0, 62]], [[6.05, 64], [6.95, 64], [6.95, 89], [6.05, 89]], [[4.8, 44], [5.9, 42], [5.8, 62], [4.9, 62]]],
  gear: { noseY: -0.9, noseR: 0.42, noseWheels: [[0, -0.28], [0, 0.28]], mainY: -0.6, mainR: 0.56, mainW: 0.38, strut: 0.09, mainStrut: 0.14, wheels: [[0.7, -0.4], [0.7, 0.4], [-0.7, -0.4], [-0.7, 0.4]], doorW: 0.95, doorL: 3.2, noseDoorL: 2 },
  lights: { tip: [-8.6, 0.2, 26.25], beacon: [1, 2.05, 0], scale: 1.6 },
  extra(ctx) {
    const { fixed, rig, root, detail } = ctx;
    for (const s of [1, -1]) {
      // Engine humps with saw-tooth intakes and flush exhaust troughs on the upper surface.
      fixed.add('plain', setUV0(std(loftBody([C(-3.6, 1.1, 0.55, 0.3, 0.6, 3), C(-1, 1.6, 0.55, 0.85, 0.6, 3), C(2, 1.65, 0.5, 1.0, 0.6, 3.4), C(4.1, 1.5, 0.45, 0.85, 0.5, 4)].map((q) => ({ ...q, zc: s * 4.6 })), { detail: Math.max(1, detail) }).geo), 0.0015, 0.0015));
      for (const dz of [-0.75, 0.75]) fixed.add('intake', boxG(0.05, 0.62, 1.3), T(4.13, 0.82, s * 4.6 + dz, 0, dz > 0 ? -0.3 : 0.3, 0));
      fixed.add('intake', roundedBox(2.0, 0.05, 2.1, 0.02), T(-3.9, 0.36, s * 4.6, 0, 0, 0.16));
    }
    // Split drag rudders: a mirrored lower half opens downwards.
    for (const e of [...rig.splits]) {
      const twin = { pivot: e.pivot.clone(), axis: e.axis.clone().negate(), side: e.side };
      root.add(twin.pivot);
      rig.splits.push(twin);
    }
    bayDoors(ctx, -2.6, 3.4, -90, -48, 'bay', 1.5);
  },
});

// ---------------------------------------------------------------------------------------------------- V-22
const V22_BODY = [
  C(-9.8, 0.5, 0.75, 0.16, 0.16, 2.4), C(-8, 0.9, 0.55, 0.42, 0.4, 2.6), C(-5, 1.12, 0.2, 0.92, 0.95, 3), C(-2, 1.18, 0, 1.12, 1.18, 3.2), C(3, 1.18, 0, 1.12, 1.2, 3.2), C(5, 1.14, -0.05, 1.08, 1.12, 2.8), C(6.4, 0.98, -0.3, 0.86, 0.85, 2.4), C(7.4, 0.62, -0.5, 0.46, 0.55, 2.1), C(7.9, 0.12, -0.62, 0.1, 0.12),
];
const V22_WING = [seg(0, 1.05, 2.6, 1.35, 0.23), seg(6.6, 1.6, 2.5, 1.55, 0.23)];
const buildOsprey = buildCraft({
  body: { stations: V22_BODY, step: 0.35 },
  paint: (spec) => ({ bellyAngle: -40, rings: [-6, -4, -2, 0, 2, 4, 5.6], regs: [{ x: -6.0, a: 14, size: 0.24, str: spec.registration, weight: 'normal' }], windows: [2.6, 0.6, -1.6].map((x) => [[x - 0.17, 8], [x + 0.17, 8], [x + 0.17, 26], [x - 0.17, 26]]), frames: [{ quad: [[3.6, -30], [4.6, -30], [4.6, 34], [3.6, 34]], fill: 'rgba(0,0,0,0)' }],
    stencils: [{ str: 'MARINES', x: -3.6, a: 14, size: 0.36, color: '#2c3136' }, { str: 'RESCUE', x: 5.2, a: 4, size: 0.08, color: '#8a6a20' }], dirt: { mottle: 0.16, streaks: [{ x: 0, a: 40, len: 6, w: 0.4, alpha: 0.25 }] } }),
  surfaces: [
    { name: 'wing', sections: V22_WING, z0: 0, z1: 6.6, hinge: 0.74, tip: false, parts: [{ kind: 'flap', z0: 1.3, z1: 3.7 }, { kind: 'aileron', z0: 3.75, z1: 6.2 }], paint: () => ({ extra: (g) => roundel(g, 4.6, 1.2, 0.4, ['#50575e', '#9aa1a8', '#50575e'], 0.8) }) },
    { name: 'stab', sections: [seg(0, -8.6, 1.5, 1.0, 0.12), seg(2.75, -8.6, 1.5, 1.0, 0.12)], z0: 0, z1: 2.75, hinge: 0.66, tip: false, parts: [{ kind: 'elevator', z0: 0.5, z1: 2.6 }] },
    { name: 'fin', sections: [seg(-1.0, -8.5, 1.7, 0, 0.12), seg(0.2, -8.4, 2.0, 0, 0.12), seg(2.1, -9.0, 1.3, 0, 0.11)], z0: -1.0, z1: 2.1, hinge: 0.68, m: upright(0, 1.0, 2.75), tip: false, parts: [{ kind: 'rudder', z0: 0.1, z1: 1.9 }] },
  ],
  glazing: [[[6.05, 34], [6.85, 28], [6.6, 62], [5.95, 60]], [[6.02, 64], [6.6, 66], [6.62, 89], [6.0, 89]], [[5.05, 18], [5.95, 16], [5.85, 54], [5.1, 52]]],
  gear: { noseY: -1.05, noseR: 0.3, mainY: -0.95, mainR: 0.36, mainW: 0.24, strut: 0.06, mainStrut: 0.09, wheels: [[0, -0.22], [0, 0.22]], doorW: 0.5, doorL: 1.5, noseDoorY: -1.18 },
  lights: { tail: [-9.8, 0.8, 0], beacon: [-1, 1.95, 0], belly: [0, -1.22, 0] },
  extra(ctx) {
    const { fixed, rig, root, mats, detail } = ctx;
    fixed.addPair('plain', setUV0(std(loftBody([C(-4.6, 0.12, -0.5, 0.2, 0.2), C(-2.6, 0.42, -0.6, 0.5, 0.52, 2.6), C(0, 0.44, -0.6, 0.5, 0.54, 2.8), C(2, 0.14, -0.55, 0.24, 0.26)].map((q) => ({ ...q, zc: 1.72, w: q.w * 1.7 })), { detail: 1 }).geo), 0.0015, 0.0015)); // sponsons
    fixed.add('plain', setUV0(roundedBox(3.2, 0.75, 2.0, 0.3), 0.0015, 0.0015), T(-0.3, 1.35, 0));
    fixed.add('metal', tubeBetween(vec(6.9, -0.35, 0.75), vec(9.6, -0.15, 0.75), 0.05, 0.035, 8)); // refuelling probe
    for (const s of [1, -1]) {
      const pod = new THREE.Group();
      pod.position.set(0.2, 1.55, s * 7.1);
      root.add(pod);
      part(ctx, [0, 0, 0], (p) => {
        p.add('plain', setUV0(std(loftBody([C(-1.9, 0.34, -0.25, 0.42, 0.42, 2.4), C(-0.6, 0.6, -0.15, 0.62, 0.72, 2.8), C(0.9, 0.58, -0.05, 0.62, 0.66, 2.6), C(2.1, 0.42, 0, 0.44, 0.46, 2.2), C(2.5, 0.3, 0, 0.32, 0.32)], { detail: Math.max(1, detail), capStart: true, capEnd: true }).geo), 0.0015, 0.0015));
        p.add('intake', std(new THREE.CircleGeometry(0.2, 16)), T(1.62, -0.52, 0, 0, Math.PI / 2, 0));
        p.add('exhaust', cylX(0.3, 0.26, 0.4, 16), T(-2.05, -0.25, 0)); p.add('intake', std(new THREE.CircleGeometry(0.24, 16)), T(-2.27, -0.25, 0, 0, -Math.PI / 2, 0));
      }, pod);
      const prop = makeProPropeller({
        blades: 3, radius: 5.8, hubR: 0.32, chord: (f) => 0.88 - 0.4 * f, beta: (f) => (46 - 34 * f) * DEG, thick: (f) => 0.2 - 0.11 * f, tipLen: 0.05,
        spinner: [[0.75, 0.001], [0.6, 0.18], [0.3, 0.3], [0, 0.34], [-0.25, 0.34]],
      }, mats, detail);
      prop.position.set(2.85, 0, 0);
      pod.add(prop);
      rig.props.push(prop);
      rig.morphs.push((sp) => { pod.rotation.z = (sp.pos.nacelle ?? 0) * Math.PI / 2; });
      const lensMat = s > 0 ? 'lensGreen' : 'lensRed';
      fixed.add(lensMat, sphereG(0.05), T(0.4, 1.6, s * 7.72));
    }
    rig.props.reverse();
    rig.slowProps = true;
  },
});

export const EXOTIC_BUILDERS = {
  concorde: buildConcorde, shuttle: buildShuttle, blackbird: buildBlackbird, x15: buildX15, x43: buildX43, nightfall: buildNightfall,
  raptor: buildRaptor, lightning: buildLightning, tomcat: buildTomcat, spirit: buildSpirit, osprey: buildOsprey,
};
void X; void Y; void Z; void mir; void shade;
