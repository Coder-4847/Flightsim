import * as THREE from 'three';
import {
  HIGH, LOW, MEDIUM, Parts, T, bodyPatch, hingedSurface, loftBody, mirrorZ, roundedBox, setUV0, std, tubeBetween, vec, wingSurface,
} from './kit.js';
import { ensurePlain, glowLight, lensGeometry, makeProGearLeg } from './kitparts.js';
import { paintAtlas } from './paintkit.js';
import { paintBody, quadAt } from './bodypaint.js';
import { shade } from './skins.js';
import { burnerFlame, canopyBow, nozzleParts, seatParts } from './jetkit.js';
import { newRig } from './common.js';

// Builds a whole aircraft model from a description, so a new type only lists its shapes:
//   body {stations, step}, paint (spec) => paintBody options, canopy {stations, bows, seats}
//   surfaces [{name, sections, z0, z1, hinge, parts: [{kind, z0, z1}], m, single, allMoving, pivot, group}]
//     kind: flap | aileron | elevon (both) | elevator | rudder | speedbrake
//     m: matrix that stands a fin up; single: on the centreline; group: 'swing' puts it on rig.swing[side]
//   bodies [{stations, pair, mat, m}] extra lofts, nozzles [{x, y, z, r0, r1, len, flame}], gear, lights, extra(ctx)
// `extra` receives the build context and may push functions to rig.morphs: (special, state) => void, which move the
// parts that belong to the special systems (see flight/special.js).

export const S = (x, w, yTop, yBot, n = 2.2, more = {}) => ({ x, w, top: (yTop - yBot) / 2, bottom: (yTop - yBot) / 2, yc: (yTop + yBot) / 2, n, ...more });
/** Station with a separate chine height: the widest point sits at yc. */
export const C = (x, w, yc, top, bottom, nt = 2, nb = 2) => ({ x, w, yc, top, bottom, nt, nb });
export const upright = (x, y, z, cant = 0) => T(x, y, z, -Math.PI / 2 + cant, 0, 0);

const hex = (c) => (typeof c === 'number' ? `#${c.toString(16).padStart(6, '0')}` : c);
const X = new THREE.Vector3(1, 0, 0);
const Z = new THREE.Vector3(0, 0, 1);

function flipZ(geo) {
  return mirrorZ(std(geo));
}

/** A skin panel that opens: an outer plate conforming to the body, hinged along one edge. Returns the pivot. */
export function hatch(ctx, corners, { hinge, open, mat = 'skinPlain', inner = 'dark', well = 'intake', lift = 0.02, body = ctx.body, wellCorners = null }) {
  const { root, mats, rig } = ctx;
  const [a, b] = hinge.map(([x, ang]) => body.at(x, ang, lift).p);
  const pivot = new THREE.Object3D();
  pivot.position.copy(a);
  const opt = { lift, p: 24, nu: 12, nv: 24 };
  for (const [m, l] of [[mat, lift], [inner, lift - 0.006]]) {
    const g = bodyPatch(body, corners, { ...opt, lift: l });
    if (m === inner) { const ia = g.index?.array; if (ia) for (let i = 0; i < ia.length; i += 3) { const t = ia[i + 1]; ia[i + 1] = ia[i + 2]; ia[i + 2] = t; } }
    g.translate(-a.x, -a.y, -a.z);
    setUV0(g, 0.0015, 0.0015);
    pivot.add(new THREE.Mesh(g, m === 'skinPlain' ? ensurePlain(mats, ctx.spec) : mats[m]));
  }
  root.add(pivot);
  if (well) ctx.fixed.add(well, bodyPatch(body, wellCorners ?? corners, { ...opt, lift: Math.min(0.02, lift * 0.45) }));
  const axis = b.clone().sub(a).normalize();
  const set = (k) => pivot.quaternion.setFromAxisAngle(axis, k * open);
  void rig;
  return { pivot, set };
}

export function buildCraft(cfg) {
  return (spec, mats, detail) => {
    const root = new THREE.Group();
    const rig = newRig();
    rig.morphs = [];
    rig.spots = {}; // named points other effects attach to
    const MID = detail >= MEDIUM;
    const HI = detail === HIGH;
    const exterior = new THREE.Group();
    root.add(exterior);
    rig.fuselage = exterior;
    const L = spec.livery;
    ensurePlain(mats, spec);
    mats.bellyMat ??= (() => { const m = mats.plain.clone(); m.color = new THREE.Color(L.belly ?? L.base); mats.__envMats?.push(m); return m; })();

    const body = loftBody(cfg.body.stations, { detail, step: cfg.body.step ?? 0.5, capStart: cfg.body.capStart ?? true, capEnd: cfg.body.capEnd ?? false });
    const surfaces = cfg.surfaces ?? [];
    if (!mats.__painted) {
      const skinTex = paintBody(mats, body, spec, { base: L.base, belly: L.belly, dirt: { mottle: 0.08 }, ...cfg.paint?.(spec) });
      const wb = L.wing ?? L.base;
      const under = L.under ?? shade(L.belly ?? wb, -0.03);
      const panels = {}; const jobs = {};
      let seed = 11;
      for (const s of surfaces) {
        const cmax = Math.max(...s.sections.map((q) => q.chord));
        panels[s.name] = { span: s.z1 - s.z0 + 0.4, chord: cmax * 1.06, z0: s.z0 };
        jobs[s.name] = {
          sections: s.sections, z0: s.z0, z1: s.z1, base: s.color ?? wb, under: s.m ? s.color ?? wb : s.under ?? under, dirt: 0.3, seed: seed += 7,
          seams: (s.parts ?? []).map((p) => ({ z0: p.z0, z1: p.z1, xf: s.hinge })),
          tip: s.tip === false ? undefined : { color: hex(s.tipColor ?? L.tip ?? shade(wb, -0.3)), len: 0.05 * (s.z1 - s.z0) }, ...s.paint?.(spec),
        };
      }
      mats.__painted = { skinTex, atlas: surfaces.length ? paintAtlas(mats, wb, panels, jobs, 2048, Math.max(...surfaces.map((s) => s.sections[0].chord)) > 9 ? 1 : 0.5) : null };
    }
    const { atlas } = mats.__painted;
    const skinMesh = new THREE.Mesh(body.geo, mats.skin);
    exterior.add(skinMesh);
    const fixed = new Parts(mats);
    const ext = new Parts(mats);
    const flat = (g) => setUV0(std(g), 0.0015, 0.0015);
    const ctx = { spec, mats, detail, HI, MID, root, exterior, rig, body, fixed, ext, flat, THREE };

    // Swing-wing pivots, one group per side.
    if (cfg.swing) {
      rig.swing = [1, -1].map((side) => {
        const g = new THREE.Group();
        g.position.set(cfg.swing.x, cfg.swing.y ?? 0, side * cfg.swing.z);
        root.add(g);
        const inner = new THREE.Group();
        inner.position.set(-cfg.swing.x, -(cfg.swing.y ?? 0), -side * cfg.swing.z);
        g.add(inner);
        return { side, g, inner, parts: new Parts(mats) };
      });
      ctx.swing = rig.swing;
      rig.morphs.push((sp) => { for (const s of rig.swing) s.g.rotation.y = -s.side * (sp.pos.sweep ?? 0) * cfg.swing.angle; });
    }

    for (const s of surfaces) {
      const uv = atlas.rects[s.name].uv;
      const parts = [...(s.parts ?? [])].sort((a, b) => a.z0 - b.z0);
      const hinge = s.hinge ?? 1;
      const swing = s.group === 'swing';
      const sides = s.single ? [1] : [1, -1];
      const opts = { detail, map: uv, dz: s.dz ?? Math.max(0.5, (s.z1 - s.z0) / 8) };
      const emit = (geo) => {
        if (swing) for (const w of rig.swing) w.parts.add('wing', w.side > 0 ? geo : flipZ(geo));
        else if (s.single) fixed.add('wing', geo, s.m);
        else fixed.addPair('wing', geo, s.m);
      };
      if (s.allMoving) {
        for (const side of sides) {
          const sec = s.sections[0];
          const px = s.pivotX ?? sec.x - 0.45 * sec.chord;
          let geo = wingSurface(s.sections, s.z0, s.z1, { ...opts, tipRound: s.tipRound ?? 0.05, capA: true });
          const p0 = vec(px, sec.y, s.z0); const p1 = vec(px, sec.y, s.z1);
          if (s.m) { geo = std(geo); geo.applyMatrix4(s.m); p0.applyMatrix4(s.m); p1.applyMatrix4(s.m); }
          if (side < 0) { geo = flipZ(geo); p0.z *= -1; p1.z *= -1; }
          geo.translate(-p0.x, -p0.y, -p0.z);
          const pivot = new THREE.Object3D();
          pivot.position.copy(p0);
          pivot.add(new THREE.Mesh(geo, mats.wing));
          root.add(pivot);
          if (s.allMoving === 'rudder') rig.rudders.push({ pivot, axis: p1.clone().sub(p0).normalize() });
          else rig.elevators.push({ pivot, axis: Z.clone(), side, roll: s.roll ?? 0 });
          s.after?.(ctx, pivot, side);
        }
        continue;
      }
      emit(wingSurface(s.sections, s.z0, s.z1, { ...opts, xf0: 0, xf1: hinge, tipRound: parts.length ? s.tipRound ?? 0.04 : s.tipRound ?? 0.05, capA: s.capA }));
      if (hinge !== 1) {
        let z = s.z0;
        for (const p of [...parts, { z0: s.z1, z1: s.z1 }]) {
          if (p.z0 - z > 0.02) emit(wingSurface(s.sections, z, p.z0, { ...opts, xf0: hinge, xf1: 1, roundNose: true, capA: true, capB: true, tipRound: p.z0 >= s.z1 ? 0.03 : 0 }));
          z = p.z1;
        }
      }
      for (const p of parts) {
        for (const side of sides) {
          const h = hingedSurface(s.sections, p.z0, p.z1, hinge, mats.wing, { detail, side, map: uv, m: s.m ?? null, kind: p.kind === 'rudder' ? 'rudder' : 'wing', dz: opts.dz });
          (swing ? rig.swing[side > 0 ? 0 : 1].inner : root).add(h.pivot);
          const e = { pivot: h.pivot, axis: h.axis, side };
          if (p.kind === 'flap') rig.flaps.push(e);
          else if (p.kind === 'aileron') rig.ailerons.push(e);
          else if (p.kind === 'elevator') rig.elevators.push(e);
          else if (p.kind === 'rudder') rig.rudders.push(e);
          else if (p.kind === 'elevon') rig.elevons.push(e);
          else if (p.kind === 'splitRudder') rig.splits.push(e);
        }
      }
    }

    // Canopy: glass bubble with bows, seats and a coaming.
    if (cfg.canopy) {
      const canopy = loftBody(cfg.canopy.stations, { detail, step: 0.3, segs: HI ? 36 : 14 });
      ctx.canopy = canopy;
      ext.add(cfg.canopy.mat ?? 'glass', canopy.geo);
      if (MID) for (const b of cfg.canopy.bows ?? []) canopyBow(ext, canopy, b, 0.1, Math.PI - 0.1, 0.012, cfg.canopy.bowR ?? 0.03);
      if (HI) for (const s of cfg.canopy.seats ?? []) seatParts(ext, { scale: 1, ...s });
    }
    // Flight-deck glazing painted as patches on the body: [[x, a], x4] in degrees.
    for (const q of cfg.glazing ?? []) {
      const rad4 = q.map(([x, a]) => [x, (a * Math.PI) / 180]);
      const mir = q.map(([x, a]) => [x, Math.PI - (a * Math.PI) / 180]);
      ext.add('window', bodyPatch(body, rad4, { lift: 0.012, p: 8 }));
      if (!q.single) ext.add('window', bodyPatch(body, mir, { lift: 0.012, p: 8 }));
    }

    for (const b of cfg.bodies ?? []) {
      if (b.min !== undefined && detail < b.min) continue;
      const lo = loftBody(b.stations, { detail: Math.max(LOW, detail - (b.coarse ?? 0)), step: b.step ?? 0.5, segs: b.segs, capStart: b.capStart ?? true, capEnd: b.capEnd ?? true });
      const g = b.mat === undefined || b.mat === 'wing' ? flat(lo.geo.clone()) : lo.geo;
      const mat = b.mat === 'plain' || b.mat === undefined ? 'plain' : b.mat;
      if (b.pair) fixed.addPair(mat, g, b.m); else fixed.add(mat, g, b.m);
    }

    for (const n of cfg.nozzles ?? []) {
      if (!n.hidden) nozzleParts(fixed, { petals: 16, ...n, detail });
      if (n.flame) {
        const flame = burnerFlame(n.flame[0], n.flame[1], n.flameStyle);
        flame.group.position.set(n.x - (n.len ?? 0), n.y ?? 0, n.z ?? 0);
        root.add(flame.group);
        rig.burners.push(flame);
      }
    }

    // Landing gear.
    const g = spec.gear;
    const gc = cfg.gear;
    if (gc) {
      const nl = makeProGearLeg({ length: gc.noseY - g.nose.y, strutR: gc.strut ?? 0.06, wheelRadius: gc.noseR, wheelWidth: gc.noseR * 0.5, wheels: gc.noseWheels ?? [[0, -gc.noseR * 0.4], [0, gc.noseR * 0.4]], fork: 'double', outerFrac: 0.5, linkDir: -1 }, mats, detail);
      nl.position.set(g.nose.x, gc.noseY, 0);
      root.add(nl);
      rig.gear.nose = { leg: nl, retract: gc.noseRetract ?? -1 };
      if (MID) {
        const lamp = glowLight(0xfff3d0, 0.07, 1.1);
        lamp.position.set(0.12, -(gc.noseY - g.nose.y) * 0.5, 0);
        nl.add(lamp); rig.lights.landing.push(lamp);
      }
      for (const [pos, side, wheelIndex] of [[g.mainLeft, -1, 1], [g.mainRight, 1, 2]]) {
        let leg;
        const len = gc.mainY - pos.y;
        if (gc.skids) {
          leg = new THREE.Group();
          const lower = new THREE.Group();
          const p = new Parts(mats);
          p.add('steel', tubeBetween(vec(gc.skidRoot ?? 0.5, 0, -side * 0.2), vec(0, -len + 0.1, 0), 0.045, 0.035, 8));
          p.add('steel', tubeBetween(vec(-0.3, 0, -side * 0.15), vec(0, -len + 0.14, 0), 0.03, 0.03, 8));
          p.add('steel', roundedBox(gc.skidLen ?? 0.9, 0.05, 0.14, 0.02), T(0.05, -len + 0.035, 0));
          p.build(lower);
          leg.add(lower);
          leg.userData = { lower, wheels: [], length: len };
        } else {
          leg = makeProGearLeg({ length: len, strutR: gc.mainStrut ?? 0.09, wheelRadius: gc.mainR, wheelWidth: gc.mainW ?? gc.mainR * 0.6, wheels: gc.wheels ?? [[0, 0]], fork: gc.wheels ? 'bogie' : 'single', outerFrac: 0.5, brake: true, drag: 0.4 }, mats, detail);
        }
        leg.position.set(pos.x, gc.mainY, pos.z);
        root.add(leg);
        rig.gear.mains.push({ leg, wheelIndex, side, retractAngle: gc.retractAngle ?? Math.PI / 2 });
        if (MID && !gc.noDoors) {
          const door = new THREE.Object3D();
          door.position.set(pos.x, gc.mainY - 0.02, pos.z + side * (gc.doorW ?? 0.4));
          const dp = new Parts(mats);
          dp.add('bellyMat', flat(roundedBox(gc.doorL ?? 1.6, 0.03, (gc.doorW ?? 0.4) * 1.6, 0.01)), T(0, 0, -side * (gc.doorW ?? 0.4) * 0.8));
          dp.build(door);
          root.add(door);
          rig.gear.doors.push({ pivot: door, axis: X, open: side * 1.3, stay: true });
        }
      }
      if (MID && !gc.noDoors) {
        for (const s of [-1, 1]) {
          const w = gc.noseDoorW ?? gc.noseR * 0.9;
          const door = new THREE.Object3D();
          door.position.set(g.nose.x + (gc.noseDoorX ?? -0.3), gc.noseDoorY ?? gc.noseY - 0.05, s * w);
          const dp = new Parts(mats);
          dp.add('bellyMat', flat(roundedBox(gc.noseDoorL ?? 1.2, 0.02, w * 0.95, 0.008)), T(0, 0, -s * w * 0.5));
          dp.build(door);
          root.add(door);
          rig.gear.doors.push({ pivot: door, axis: X, open: s * 1.4, stay: true });
        }
      }
    }

    // Lights: tips {x, y, z}, tail, beacon.
    const lt = cfg.lights ?? {};
    if (lt.tip) {
      const [x, y, z] = lt.tip;
      for (const s of [1, -1]) {
        const nav = glowLight(s > 0 ? 0x2aff5a : 0xff2a2a, 0.05 * (lt.scale ?? 1), 0.7);
        nav.position.set(x, y, s * z);
        const w = rig.swing && lt.swing ? rig.swing[s > 0 ? 0 : 1] : null;
        (w ? w.inner : root).add(nav); rig.lights.nav.push(nav);
        (w ? w.parts : fixed).add(s > 0 ? 'lensGreen' : 'lensRed', lensGeometry(0.04, 1.3), T(x, y, s * z));
      }
    }
    for (const [k, color, list] of [['tail', 0xffffff, 'strobes'], ['beacon', 0xff2a2a, 'beacon'], ['belly', 0xff2a2a, 'beacon']]) {
      if (!lt[k]) continue;
      const l = glowLight(color, 0.05 * (lt.scale ?? 1), 1);
      l.position.set(...lt[k]);
      root.add(l); rig.lights[list].push(l);
    }

    cfg.extra?.(ctx);
    fixed.build(root);
    ext.build(exterior);
    for (const w of rig.swing ?? []) w.parts.build(w.inner);
    for (const m of exterior.children) if (m !== skinMesh) m.userData.exteriorOnly = true;
    return { group: root, rig };
  };
}

export { quadAt };
