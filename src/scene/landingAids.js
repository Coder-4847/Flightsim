import * as THREE from 'three';

// Help for the landing, drawn in the world: gates along the 3 degree path to the runway ahead, a frame around the
// touchdown zone, and a cross on the ground where the aircraft would touch down if it kept going like this.

const DEG = Math.PI / 180;
const TAN3 = Math.tan(3 * DEG);
const STEPS = [450, 850, 1300, 1850, 2500, 3250, 4100, 5100, 6300, 7700, 9300];
const _m = new THREE.Matrix4(); const _q = new THREE.Quaternion(); const _p = new THREE.Vector3(); const _s = new THREE.Vector3(); const UP = new THREE.Vector3(0, 1, 0); const _c = new THREE.Color();

/** A rectangular frame of unit size from four thin bars; thickness follows the instance scale. */
function frame(t) {
  const bars = [[0, 0.5, 1 + t, t], [0, -0.5, 1 + t, t], [0.5, 0, t, 1], [-0.5, 0, t, 1]]; const pos = [];
  for (const [x, y, w, h] of bars) { const a = [x - w / 2, y - h / 2, 0]; const b = [x + w / 2, y - h / 2, 0]; const c = [x + w / 2, y + h / 2, 0]; const d = [x - w / 2, y + h / 2, 0]; pos.push(...a, ...b, ...c, ...a, ...c, ...d); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); return g;
}
const paint = (color, opacity) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide, fog: false, blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor });

export class LandingAids {
  constructor(scene) {
    this.scene = scene; this.root = new THREE.Group(); this.root.visible = false; scene.add(this.root);
    this.gates = new THREE.InstancedMesh(frame(0.035), paint(0xffffff, 0.62), STEPS.length); this.gates.frustumCulled = false; this.gates.renderOrder = 4;
    for (let i = 0; i < STEPS.length; i++) this.gates.setColorAt(i, _c.set(1, 1, 1));
    this.zone = new THREE.Mesh(frame(0.02).rotateX(-Math.PI / 2), paint(0x57e6a5, 0.7)); this.zone.renderOrder = 4;
    const cross = new THREE.RingGeometry(0.72, 1, 40).rotateX(-Math.PI / 2); this.spot = new THREE.Mesh(cross, paint(0xffffff, 0.85)); this.spot.renderOrder = 5;
    this.root.add(this.gates, this.zone, this.spot);
    for (const o of this.root.children) o.userData.noShadow = true;
  }

  hide() { this.root.visible = false; }

  update(model, guide, settings, night) {
    const mode = settings.get('aid_gates');
    const down = model.controls.gearDown || model.gear.extension > 0.5 || model.surfaces.flap > 1;
    const show = guide && mode !== 'off' && !model.crashed && !model.spec.glider && !model.gear.weightOnWheels && guide.distM < 14000 && guide.heightFt < 6500
      && (mode === 'on' || (down && guide.distM < 11000 && guide.headingDiff < 60 && (model.vel.y < 1 || guide.distM > 3000)));
    this.root.visible = !!show;
    if (!show) return;
    const { end, airport, runway } = guide; const h = end.heading * DEG; const dx = Math.sin(h); const dz = -Math.cos(h); const e = airport.elevation;
    _q.setFromAxisAngle(UP, -h);
    const wide = Math.max(70, model.spec.wing.span * 1.6); const high = Math.max(34, wide * 0.42); const dim = 1 - 0.55 * night;
    // Where the aircraft is against the path decides the colour: green on it, amber beside it, red far off.
    const off = Math.max(Math.abs(guide.lateral) / (wide * 0.5), Math.abs((guide.heightFt / 3.28084 - 12) - guide.distM * TAN3) / (high * 0.5));
    if (off < 1) _c.setRGB(0.08, 0.85, 0.38); else if (off < 3) _c.setRGB(1, 0.5, 0.05); else _c.setRGB(1, 0.16, 0.12);
    _c.multiplyScalar(dim);
    STEPS.forEach((d, i) => {
      const passed = d > guide.distM - 60; const s = passed ? 0 : 1; // the ones behind are gone
      _p.set(end.threshold.x - dx * d, e + 12 + d * TAN3, end.threshold.z - dz * d);
      this.gates.setMatrixAt(i, _m.compose(_p, _q, _s.set(wide * s, high * s, 1))); this.gates.setColorAt(i, _c);
    });
    this.gates.instanceMatrix.needsUpdate = true; this.gates.instanceColor.needsUpdate = true;
    const mid = Math.min(300, runway.length * 0.25);
    this.zone.position.set(end.threshold.x + dx * mid, e + 0.25, end.threshold.z + dz * mid); this.zone.quaternion.copy(_q); this.zone.scale.set(runway.width * 0.92, 1, Math.min(300, runway.length * 0.3));
    // Straight on along the present path.
    const v = model.vel; const t = v.y < -0.4 ? (model.pos.y - model.gear.height - e) / -v.y : -1; const x = model.pos.x + v.x * t; const z = model.pos.z + v.z * t;
    const near = t > 0 && t < 60 && Math.hypot(x - end.threshold.x, z - end.threshold.z) < 3200 && guide.distM < 6000;
    this.spot.visible = near;
    if (near) { this.spot.position.set(x, Math.max(e, model.world.groundHeight(x, z)) + 0.35, z); const size = Math.max(5, this.spot.position.distanceTo(model.pos) * 0.012); this.spot.scale.setScalar(size); const rwOk = guide.distM > 0 && off < 3; this.spot.material.color.set(rwOk ? 0xffffff : 0xffb347); }
  }

  dispose() { this.scene.remove(this.root); for (const o of this.root.children) { o.geometry.dispose(); o.material.dispose(); } this.gates.dispose(); }
}
