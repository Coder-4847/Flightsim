import * as THREE from 'three';
import { clamp } from '../flight/units.js';

// Camera rigs for the flight scene. Modes cycle with the camera key:
//   chase      damped follow camera; drag to orbit, scroll to zoom
//   cinematic  slow orbit around the aircraft
//   tower      fixed ground position that tracks the aircraft with a zoom lens
//   crash      watches the wreck, or follows it down

export const CAMERA_MODES = ['chase', 'cinematic', 'tower'];

const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _target = new THREE.Vector3();
const _offset = new THREE.Vector3();
const _look = new THREE.Quaternion();
const _euler = new THREE.Euler(0, 0, 0, 'YXZ');
const _m = new THREE.Matrix4();
const _up = new THREE.Vector3(0, 1, 0);

export class CameraSystem {
  constructor(camera, { towerPosition }) {
    this.camera = camera;
    this.towerPosition = towerPosition;
    this.mode = 'chase';
    this.chase = { quat: new THREE.Quaternion(), yaw: 0, pitch: 0.12, distance: 20, idle: 0 };
    this.cinematicAngle = 0;
    this.reduceMotion = false;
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
  update(dt, pos, quat, lookInput) {
    const cam = this.camera;
    if (!this.view) return;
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
      cam.position.copy(this.smoothPos);
      _m.lookAt(cam.position, _target, _up);
      cam.quaternion.setFromRotationMatrix(_m);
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
      if (!this.reduceMotion) this.cinematicAngle += dt * 0.22;
      const r = this.aircraftRadius * 3.4;
      _pos.set(pos.x + Math.cos(this.cinematicAngle) * r, pos.y + r * 0.28 + Math.sin(this.cinematicAngle * 0.6) * r * 0.1, pos.z + Math.sin(this.cinematicAngle) * r);
      cam.position.copy(_pos);
      _m.lookAt(_pos, pos, _up);
      cam.quaternion.setFromRotationMatrix(_m);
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
    this.camera.fov = 60;
    this.camera.updateProjectionMatrix();
  }
}
