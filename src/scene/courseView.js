import * as THREE from 'three';

// The gates of a race and the ghost of the best run. The next gate glows, the one after it is plainly visible and the
// rest fade with distance; a gate flown through bursts outwards, a missed one drops away in red.

const UP = new THREE.Vector3(0, 1, 0); const _m = new THREE.Matrix4(); const _q = new THREE.Quaternion(); const _p = new THREE.Vector3(); const _s = new THREE.Vector3(); const _c = new THREE.Color(); const _q2 = new THREE.Quaternion();
const paint = (opacity, vertexColors = false) => new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide, fog: false, vertexColors, blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor });
const NEXT = [1.9, 0.72, 0.12]; const AFTER = [0.35, 1.0, 1.6]; const REST = [0.7, 0.85, 1];

/** Short arcs around a circle: the turning marks inside the next gate. */
function dashes(n, inner, outer, share) {
  const pos = []; const seg = 6;
  for (let i = 0; i < n; i++) for (let k = 0; k < seg; k++) {
    const a = ((i + (share * k) / seg) / n) * Math.PI * 2; const b = ((i + (share * (k + 1)) / seg) / n) * Math.PI * 2; const v = (r, t) => [Math.cos(t) * r, Math.sin(t) * r, 0];
    pos.push(...v(inner, a), ...v(outer, a), ...v(outer, b), ...v(inner, a), ...v(outer, b), ...v(inner, b));
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); return g;
}

export class CourseView {
  constructor(scene, course, aircraft) {
    this.scene = scene; this.gates = course.gates; this.root = new THREE.Group(); this.index = 0; this.fx = []; this.clock = 0;
    this.ringG = new THREE.TorusGeometry(1, 0.028, 10, 72); this.thinG = new THREE.TorusGeometry(1, 0.012, 6, 56);
    this.next = new THREE.Mesh(this.ringG, paint(0.95)); this.next.material.color.setRGB(...NEXT);
    this.marks = new THREE.Mesh(dashes(12, 0.82, 0.88, 0.45), paint(0.75)); this.marks.material.color.setRGB(...NEXT);
    this.after = new THREE.Mesh(this.ringG, paint(0.8)); this.after.material.color.setRGB(...AFTER);
    this.rest = new THREE.InstancedMesh(this.thinG, paint(0.5), this.gates.length); this.rest.material.color.setRGB(...REST); this.rest.frustumCulled = false;
    this.root.add(this.next, this.marks, this.after, this.rest);
    this.burst = [0, 1, 2].map(() => { const m = new THREE.Mesh(this.thinG, paint(0)); m.visible = false; this.root.add(m); return m; });
    for (const o of this.root.children) { o.userData.noShadow = true; o.renderOrder = 4; }
    this.gates.forEach((g) => { g.q ??= new THREE.Quaternion().setFromAxisAngle(UP, -Math.atan2(g.dir.x, -g.dir.z)); });
    if (aircraft && course.ghost) this.#ghost(aircraft);
    scene.add(this.root);
  }

  /** A see-through copy of the player's own aircraft. */
  #ghost(view) {
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.35, 0.95, 1.5), transparent: true, opacity: 0.2, depthWrite: false, fog: false, blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor });
    this.ghostMat = mat; const root = new THREE.Group(); view.root.updateMatrixWorld(true); const inv = view.root.matrixWorld.clone().invert();
    view.root.traverseVisible((o) => { if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || o.material?.transparent || o.material?.blending === THREE.AdditiveBlending) return; const m = new THREE.Mesh(o.geometry, mat); m.matrixAutoUpdate = false; m.matrix.multiplyMatrices(inv, o.matrixWorld); m.userData.noShadow = true; root.add(m); });
    root.visible = false; this.ghost = root; this.scene.add(root);
  }

  /** Gate `i` was passed (or missed). */
  hit(i, ok) {
    const g = this.gates[i]; if (!g) return; const mesh = this.burst[(this.fxN = (this.fxN ?? 0) + 1) % this.burst.length];
    mesh.position.set(g.x, g.y, g.z); mesh.quaternion.copy(g.q); mesh.material.color.setRGB(...(ok ? [0.2, 1.8, 0.7] : [1.9, 0.15, 0.1])); mesh.visible = true; this.fx = this.fx.filter((f) => f.mesh !== mesh); this.fx.push({ mesh, t: 0, r: g.r, ok });
  }

  update(dt, index, camera, night, ghost) {
    this.clock += dt; const n = this.gates.length; const dim = 1 - 0.45 * night; const pulse = 0.5 + 0.5 * Math.sin(this.clock * 5);
    const place = (mesh, i, k = 1) => { const g = this.gates[i]; mesh.visible = !!g; if (!g) return; mesh.position.set(g.x, g.y, g.z); mesh.quaternion.copy(g.q); mesh.scale.setScalar(g.r * k); };
    place(this.next, index); place(this.marks, index); place(this.after, index + 1);
    this.next.material.color.setRGB(...NEXT).multiplyScalar(dim * (0.8 + 0.35 * pulse)); this.marks.material.opacity = 0.35 + 0.4 * pulse; this.after.material.color.setRGB(...AFTER).multiplyScalar(dim * 0.8);
    if (this.marks.visible) this.marks.quaternion.multiply(_q2.setFromAxisAngle(_p.set(0, 0, 1), this.clock * 0.7));
    let k = 0;
    for (let i = index + 2; i < Math.min(n, index + 14); i++) { const g = this.gates[i]; _p.set(g.x, g.y, g.z); if (_p.distanceTo(camera.position) > 16000) continue; this.rest.setMatrixAt(k++, _m.compose(_p, g.q, _s.setScalar(g.r))); }
    this.rest.count = k; this.rest.visible = k > 0; this.rest.instanceMatrix.needsUpdate = true;
    this.fx = this.fx.filter((f) => { f.t += dt * 1.6; if (f.t >= 1) { f.mesh.visible = false; return false; } f.mesh.scale.setScalar(f.r * (f.ok ? 1 + f.t * 0.7 : 1 - f.t * 0.4)); f.mesh.material.opacity = 0.9 * (1 - f.t); return true; });
    if (this.ghost) {
      this.ghost.visible = !!ghost;
      if (ghost) { const { a, b, k: t } = ghost; this.ghost.position.set(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t); this.ghost.quaternion.set(a[3], a[4], a[5], a[6]).slerp(_q.set(b[3], b[4], b[5], b[6]), t); const d = this.ghost.position.distanceTo(camera.position); this.ghostMat.opacity = Math.min(0.34, 0.06 + d / 900); }
    }
  }

  show(on) { this.root.visible = on; if (this.ghost && !on) this.ghost.visible = false; }

  dispose() {
    this.scene.remove(this.root); if (this.ghost) this.scene.remove(this.ghost); this.ghostMat?.dispose(); this.ringG.dispose(); this.thinG.dispose(); this.marks.geometry.dispose();
    for (const o of this.root.children) o.material.dispose(); this.rest.dispose();
  }
}
