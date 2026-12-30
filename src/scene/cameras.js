import * as THREE from 'three';
import { clamp } from '../flight/units.js';

// Camera rigs for the flight scene. Modes cycle with the camera key:
//   chase      damped follow camera; drag to orbit, scroll to zoom
//   cinematic  slow orbit around the aircraft
//   flyby      a spot beside the flight path ahead: the aircraft roars past, then the next spot
//   wing       fixed to the airframe outside the wing tip: gear, flaps and tyres in view
//   tower      fixed ground position that tracks the aircraft with a zoom lens
//   landing    beside the touchdown zone of the runway ahead
//   crash      watches the wreck, or follows it down

export const CAMERA_MODES = ['chase', 'cinematic', 'flyby', 'wing', 'tower'];
// Every view looks at the aircraft from outside; there is no view from inside it.

const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _target = new THREE.Vector3();
const _offset = new THREE.Vector3();
const _look = new THREE.Quaternion();
const _euler = new THREE.Euler(0, 0, 0, 'YXZ');
const _m = new THREE.Matrix4();
const _up = new THREE.Vector3(0, 1, 0);
const _up2 = new THREE.Vector3();
const _fwd = new THREE.Vector3(0, 0, -1);
const _zero = new THREE.Vector3();

export class CameraSystem {
  constructor(camera, { towerPosition }) {
    this.camera = camera;
    this.towerPosition = towerPosition;
    this.mode = 'chase';
    this.chase = { quat: new THREE.Quaternion(), yaw: 0, pitch: 0.12, distance: 20, idle: 0 };
    this.cinematicAngle = 0;
    this.reduceMotion = false;
    this.fov = 60; // settings: field of view, shake (0..1.5), motion (0..1.5: how much the camera reacts to forces), roll (0..1: share of the bank)
    this.shakeAmount = 1;
    this.motion = 1;
    this.rollShare = 0.12;
    this.surge = new THREE.Vector3(); // camera displacement from acceleration, in camera axes, m
    this.lastVel = new THREE.Vector3();
    this.accel = new THREE.Vector3();
    this.zoomFov = 0;
    this.shakeTime = 0;
    this.flyPos = new THREE.Vector3();
    this.flySet = false;
    this.spot = null;
    this.smoothPos = new THREE.Vector3();
    this.smoothOffset = new THREE.Vector3();
    this.initialised = false;
    this.pose = { pos: new THREE.Vector3(), quat: new THREE.Quaternion() };
    this.aircraftRadius = 8;
  }

  /** Called when the aircraft changes. `view` supplies the size. */
  setAircraft(view) {
    this.view = view;
    this.chase.distance = view.chaseDistance;
    this.aircraftRadius = view.chaseDistance / 2;
    this.initialised = false;
  }

  setMode(mode) {
    this.mode = mode;
    this.flySet = false;
    this.camera.near = 0.5;
    this.camera.updateProjectionMatrix();
  }

  cycle() {
    this.setMode(CAMERA_MODES[(CAMERA_MODES.indexOf(this.mode) + 1) % CAMERA_MODES.length]);
    return this.mode;
  }

  reset() {
    this.chase.yaw = 0;
    this.chase.pitch = 0.12;
  }

  // Pointer input: `dx, dy` in pixels.
  drag(dx, dy) {
    if (this.mode === 'chase') {
      this.chase.yaw -= dx * 0.006;
      this.chase.pitch = clamp(this.chase.pitch + dy * 0.005, -0.15, 1.3);
      this.chase.idle = 0;
    }
  }

  zoom(delta) {
    if (this.mode === 'chase') {
      const base = this.view.chaseDistance;
      this.chase.distance = clamp(this.chase.distance * Math.exp(delta * 0.001), base * 0.45, base * 5);
    }
  }

  /**
   * @param pos,quat interpolated aircraft pose (world)
   * @param lookInput {x,y} analog look (gamepad): orbits the chase camera
   */
  update(dt, pos, quat, lookInput, feel = null) {
    if (!this.view) return;
    this.#forces(dt, quat, feel);
    this.#place(dt, pos, quat, lookInput, feel);
    if (feel && !feel.still && this.mode !== 'crash') this.#shake(dt, feel);
  }

  /** Low-passed acceleration of the aircraft, in camera-friendly axes: x back, y up, z right. */
  #forces(dt, quat, feel) {
    if (!feel || dt <= 0 || feel.still) return;
    if (!this.initialised) { this.lastVel.copy(feel.vel); this.accel.set(0, 0, 0); }
    _offset.copy(feel.vel).sub(this.lastVel).divideScalar(Math.max(dt, 1e-3));
    this.lastVel.copy(feel.vel);
    if (_offset.length() > 150) _offset.setLength(150); // a jump in time, not a force
    this.accel.lerp(_offset, 1 - Math.exp(-dt * 2.6));
  }

  /** Vibration: small turns and shifts of the lens, stronger the closer the camera is to the aircraft. */
  #shake(dt, f) {
    const k = this.reduceMotion ? 0 : this.shakeAmount;
    if (k <= 0) return;
    this.shakeTime += dt;
    const near = this.mode === 'chase' || this.mode === 'wing' ? 1 : this.mode === 'flyby' ? clamp(1.6 - this.camera.position.distanceTo(f.pos) / 120, 0, 1.4) * f.pass : 0;
    if (near <= 0) return;
    const t = this.shakeTime;
    const size = this.view.chaseDistance;
    const fast = clamp(f.buffet * 0.85 + f.engine * 0.12 + f.ground * 0.4, 0, 1) * near;
    const slow = clamp(f.air * 0.7, 0, 1) * near;
    const jolt = f.bump * near;
    const x = fast * (Math.sin(t * 71) * 0.6 + Math.sin(t * 43 + 1) * 0.4) + slow * (Math.sin(t * 5.1) + Math.sin(t * 8.7 + 2)) * 0.5;
    const y = fast * (Math.sin(t * 83 + 2) * 0.6 + Math.sin(t * 51) * 0.4) + slow * (Math.sin(t * 4.3 + 1) + Math.sin(t * 9.9)) * 0.5 + jolt * Math.cos(t * 26) * 1.6;
    const cam = this.camera;
    _offset.set(x, y, 0).multiplyScalar(k * size * 0.0028).applyQuaternion(cam.quaternion);
    cam.position.add(_offset);
    _euler.set(y * 0.0022 * k, x * 0.0018 * k, (x - y) * 0.0014 * k, 'XYZ');
    cam.quaternion.multiply(_quat.setFromEuler(_euler));
  }

  #lens(dt, want) {
    const cam = this.camera;
    const f = cam.fov + (want - cam.fov) * (1 - Math.exp(-dt * 3));
    if (Math.abs(f - cam.fov) > 0.002) { cam.fov = f; cam.updateProjectionMatrix(); }
  }

  #place(dt, pos, quat, lookInput, feel) {
    const cam = this.camera;
    const c = this.chase;

    if (this.mode === 'chase') {
      if (Math.abs(lookInput.x) + Math.abs(lookInput.y) > 0.05) this.drag(-lookInput.x * dt * 260, lookInput.y * dt * 200);
      c.idle += dt;
      if (!this.reduceMotion && c.idle > 6) {
        c.yaw -= c.yaw * (1 - Math.exp(-dt * 0.8));
        c.pitch += (0.12 - c.pitch) * (1 - Math.exp(-dt * 0.8));
      }
      // Smoothed follow orientation: only heading and a damped share of pitch, never the roll.
      _offset.set(1, 0, 0).applyQuaternion(quat);
      const heading = Math.atan2(_offset.x, -_offset.z);
      const pitchShare = Math.asin(clamp(_offset.y, -1, 1)) * 0.45;
      _euler.set(pitchShare, -heading, 0, 'YXZ');
      _look.setFromEuler(_euler);
      if (!this.initialised) c.quat.copy(_look);
      c.quat.slerp(_look, 1 - Math.exp(-dt * 3.5));
      _euler.setFromQuaternion(c.quat, 'YXZ');
      _euler.y += c.yaw;
      _euler.x = clamp(_euler.x - c.pitch, -1.45, 0.5); // positive orbit pitch raises the camera
      _quat.setFromEuler(_euler);
      // Camera sits behind (+Z in camera-forward -Z terms) and above the aircraft.
      _offset.set(0, 0, c.distance).applyQuaternion(_quat);
      _target.copy(pos);
      _offset.y += c.distance * 0.06;
      // Smooth the camera's offset from the aircraft, never its world position: smoothing the world position lags
      // by speed/rate metres, and that lag changes with every frame-time wobble, which made the aircraft (and so the
      // whole scene) shake on screen at fighter speeds.
      if (this.initialised) this.smoothOffset.lerp(_offset, 1 - Math.exp(-dt * 12));
      else this.smoothOffset.copy(_offset);
      this.smoothPos.copy(_target).add(this.smoothOffset);
      const motion = this.reduceMotion || !feel ? 0 : this.motion;
      if (motion > 0) {
        // The aircraft moves in the frame before the camera catches up: thrust pushes it away, braking brings it
        // back, a hard pull lifts it and a turn carries it to the inside.
        _offset.copy(this.accel).multiplyScalar(-c.distance * 0.0052 * motion);
        const limit = c.distance * 0.2;
        if (_offset.length() > limit) _offset.setLength(limit);
        this.surge.lerp(_offset, 1 - Math.exp(-dt * 3));
        this.smoothPos.add(this.surge);
      } else this.surge.set(0, 0, 0);
      const floor = this.groundAt?.(this.smoothPos.x, this.smoothPos.z);
      if (floor != null && this.smoothPos.y < floor + 1.2) this.smoothPos.y = floor + 1.2; // never under a hill
      cam.position.copy(this.smoothPos);
      _target.addScaledVector(this.surge, 0.55);
      _m.lookAt(cam.position, _target, _up);
      cam.quaternion.setFromRotationMatrix(_m);
      if (this.rollShare > 0.001 && !this.reduceMotion) {
        // Lean a little with the bank, less when looking from the side or straight down.
        _offset.set(0, 0, 1).applyQuaternion(quat);
        const bank = Math.asin(clamp(-_offset.y, -1, 1)) * smooth(1.35, 0.9, Math.abs(Math.asin(clamp(_euler.x, -1, 1))));
        this.lean = (this.lean ?? 0) + (bank * this.rollShare * Math.cos(c.yaw) - (this.lean ?? 0)) * (1 - Math.exp(-dt * 3));
        cam.quaternion.multiply(_quat.setFromAxisAngle(_fwd, -this.lean));
      }
      const mach = feel ? clamp(feel.vel.length() / 340, 0, 3) : 0;
      this.#lens(dt, this.fov + motion * (4 * smooth(0.25, 1, mach) + 5 * smooth(1, 3, mach) + 2.5 * (feel?.engine ?? 0)));
      this.initialised = true;
      return;
    }

    if (this.mode === 'crash') {
      // Slow orbit around the wreck, rising a little, then holding.
      this.crashTime += dt;
      const r = this.crashRadius * (1.25 - Math.min(this.crashTime, 6) * 0.04);
      const a = this.crashAngle + this.crashTime * 0.28;
      _pos.set(this.crashTarget.x + Math.cos(a) * r, this.crashTarget.y + this.crashRadius * (0.25 + Math.min(this.crashTime, 6) * 0.03), this.crashTarget.z + Math.sin(a) * r);
      const g = this.groundAt?.(_pos.x, _pos.z);
      if (g != null && _pos.y < g + 3) _pos.y = g + 3;
      cam.position.copy(_pos);
      _m.lookAt(_pos, this.crashTarget, _up);
      cam.quaternion.setFromRotationMatrix(_m);
      return;
    }

    if (this.mode === 'cinematic') {
      this.#lens(dt, this.fov - 8);
      if (!this.reduceMotion) this.cinematicAngle += dt * 0.22;
      const r = this.aircraftRadius * 3.4;
      _pos.set(pos.x + Math.cos(this.cinematicAngle) * r, pos.y + r * 0.28 + Math.sin(this.cinematicAngle * 0.6) * r * 0.1, pos.z + Math.sin(this.cinematicAngle) * r);
      cam.position.copy(_pos);
      _m.lookAt(_pos, pos, _up);
      cam.quaternion.setFromRotationMatrix(_m);
      return;
    }

    if (this.mode === 'wing') {
      // Bolted on just outside and behind the right wing tip, looking forward and in at the fuselage and the gear.
      const s = this.view.spec;
      const half = s.wing.span / 2;
      const L = s.geometry.length;
      cam.position.copy(_offset.set(-L * 0.32 - half * 0.12, half * 0.16 + 0.9, half * 0.98 + L * 0.1).applyQuaternion(quat).add(pos));
      _target.set(L * 0.12, -L * 0.015, half * 0.05).applyQuaternion(quat).add(pos);
      _up2.set(0, 1, 0).applyQuaternion(quat);
      _m.lookAt(cam.position, _target, _up2);
      cam.quaternion.setFromRotationMatrix(_m);
      this.#lens(dt, this.fov + 4);
      return;
    }

    if (this.mode === 'flyby') {
      const vel = feel?.vel ?? _zero;
      const speed = Math.max(vel.length(), 1);
      const size = this.aircraftRadius;
      const gone = this.flySet ? _offset.copy(pos).sub(this.flyPos).dot(vel) / speed : 0;
      if (!this.flySet || gone > Math.max(size * 9, speed * 1.8) || this.flyPos.distanceTo(pos) > Math.max(size * 30, speed * 6)) {
        // The next spot: a few seconds ahead, close beside the path, low enough to see the belly or high enough to see the back.
        this.flySide = -(this.flySide ?? 1);
        this.flyCount = (this.flyCount ?? 0) + 1;
        _offset.copy(vel).setY(0);
        if (_offset.lengthSq() < 4) _offset.set(1, 0, 0).applyQuaternion(quat).setY(0);
        _offset.normalize();
        const lead = Math.max(size * 5, speed * 2.4);
        const side = size * (1.15 + (this.flyCount % 3) * 0.55);
        this.flyPos.copy(pos).addScaledVector(vel, lead / speed);
        if (speed < 3) this.flyPos.copy(pos).addScaledVector(_offset, lead * 0.6);
        this.flyPos.x += -_offset.z * side * this.flySide;
        this.flyPos.z += _offset.x * side * this.flySide;
        this.flyPos.y += size * [-0.35, 0.45, 0.1][this.flyCount % 3];
        const g = this.groundAt?.(this.flyPos.x, this.flyPos.z);
        if (g != null) this.flyPos.y = Math.max(this.flyPos.y, g + 1.8);
        this.flySet = true;
        cam.position.copy(this.flyPos);
      }
      cam.position.copy(this.flyPos);
      _m.lookAt(cam.position, pos, _up);
      cam.quaternion.setFromRotationMatrix(_m);
      const dist = cam.position.distanceTo(pos);
      const wide = clamp((2 * Math.atan(size * 1.9 / Math.max(dist, 1)) * 180) / Math.PI, 9, 74);
      cam.fov = wide; cam.updateProjectionMatrix();
      return;
    }

    if (this.mode === 'landing' && this.spot) {
      cam.position.copy(this.spot);
      _m.lookAt(cam.position, pos, _up);
      cam.quaternion.setFromRotationMatrix(_m);
      const dist = cam.position.distanceTo(pos);
      this.#lens(dt * 2, clamp((2 * Math.atan(this.aircraftRadius * 2.2 / Math.max(dist, 1)) * 180) / Math.PI, 3.5, 62));
      return;
    }

    // tower
    _pos.copy(this.towerPosition);
    const dist = _pos.distanceTo(pos);
    cam.position.copy(_pos);
    _m.lookAt(_pos, pos, _up);
    cam.quaternion.setFromRotationMatrix(_m);
    const wantFov = clamp((2 * Math.atan(this.aircraftRadius * 3 / Math.max(dist, 1)) * 180) / Math.PI, 4, 65);
    cam.fov += (wantFov - cam.fov) * (1 - Math.exp(-dt * 4));
    cam.updateProjectionMatrix();
  }

  /** Orbit the wreck at `target` (world position); `radius` is about the aircraft size. */
  startCrash(target, radius, groundAt) {
    this.previousMode = this.mode;
    this.mode = 'crash';
    this.crashTarget = this.crashTarget ?? new THREE.Vector3();
    this.crashTarget.copy(target);
    this.crashRadius = Math.max(radius * 2.6, 42);
    this.crashAngle = Math.atan2(this.camera.position.z - target.z, this.camera.position.x - target.x);
    this.crashTime = 0;
    this.groundAt = groundAt;
    this.camera.near = 0.5;
    this.camera.fov = 55;
    this.camera.updateProjectionMatrix();
  }

  endCrash() {
    if (this.mode !== 'crash') return;
    this.mode = this.previousMode ?? 'chase';
    this.initialised = false;
    this.applyLens();
  }

  /** Restore the standard lens when leaving the tower view. */
  applyLens() {
    this.camera.fov = this.fov;
    this.camera.updateProjectionMatrix();
  }
}
