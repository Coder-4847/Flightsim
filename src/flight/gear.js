import * as THREE from 'three';
import { aquaplane, roughness } from './feel.js';
import { G, approach, clamp } from './units.js';

// Landing gear and body-contact model. Each wheel is a spring-damper strut with
// tyre friction (rolling resistance, brakes, cornering). Extra "strike points"
// (nose, tail, wingtips, belly) make the airframe itself collide with the ground.

const UP = new THREE.Vector3(0, 1, 0);
const _r = new THREE.Vector3();
const _p = new THREE.Vector3();
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _f = new THREE.Vector3();
const _right = new THREE.Vector3();
const _force = new THREE.Vector3();
const _tq = new THREE.Vector3();
const _qInv = new THREE.Quaternion();

export class LandingGear {
  /**
   * @param spec    aircraft.gear (positions are metres from the CG, +X fwd, +Y up, +Z right)
   * @param strikes aircraft.strike points
   * @param refMass mass the struts are tuned for (kg)
   * @param cgX     CG x (for load sharing), usually 0
   */
  constructor(spec, strikes, refMass, inertia = null) {
    this.spec = spec;
    this.retractable = spec.retractable;
    this.extension = 1; // 0 = fully up, 1 = down and locked
    this.target = 1;
    this.steerAngle = 0;
    this.weightOnWheels = false;
    this.touchdown = null; // last touchdown event
    this.strike = null; // last body strike event {speed, sink, load}
    this.wasOnGround = false;
    this.airTime = 1; // seconds since a wheel last touched

    const travel = spec.travel;
    const kTotal = (refMass * G) / (0.4 * travel); // ~40% of travel used when static
    const zeta = 0.45;
    const nose = spec.nose;
    const mains = [spec.mainLeft, spec.mainRight];
    // Static load sharing from the CG position (CG at x = 0).
    const mainX = (mains[0].x + mains[1].x) / 2;
    const noseShare = clamp(-mainX / (nose.x - mainX), 0.05, 0.35);
    const shares = [noseShare, (1 - noseShare) / 2, (1 - noseShare) / 2];
    this.wheels = [nose, ...mains].map((pos, i) => {
      const k = kTotal * shares[i];
      return {
        name: ['nose', 'mainLeft', 'mainRight'][i],
        pos: new THREE.Vector3(pos.x, pos.y, pos.z),
        isNose: i === 0,
        brakeable: i > 0,
        k,
        c: 2 * zeta * Math.sqrt(k * refMass * shares[i]),
        travel,
        compression: 0,
        load: 0,
        spin: 0,
        radius: spec.wheelRadius ?? 0.3,
        onGround: false,
        gone: false, burst: false, wear: 0, slip: 0, aloft: 1, // damage (see damage.js)
      };
    });
    const kBody = kTotal * 2.5;
    // A far corner of the airframe (a wing tip, the tail) moves only part of the mass, so it pushes back more softly.
    this.strikes = (strikes ?? []).map((pos) => {
      const share = inertia ? 1 / (1 + refMass * ((pos.x * pos.x) / inertia.pitch + (pos.z * pos.z) / inertia.roll)) : 1;
      return { pos: new THREE.Vector3(pos.x, pos.y, pos.z), load: 0, was: 0, share, k: kBody * Math.max(0.12, share), c: 2 * 0.8 * Math.sqrt(kBody * refMass * 0.4) * Math.max(0.12, share) };
    });
    // Lowest wheel (for spawning on the ground).
    this.height = -Math.min(...this.wheels.map((w) => w.pos.y));
    this.staticCompression = 0.4 * travel;
  }

  /** As new: nothing broken, hot, turning or loaded. */
  reset() {
    this.steerAngle = 0; this.weightOnWheels = false; this.wasOnGround = false; this.airTime = 1; this.rateScale = 1;
    this.touchdown = this.strike = null; this.strikeLoad = 0;
    for (const w of this.wheels) Object.assign(w, { compression: 0, load: 0, spin: 0, onGround: false, gone: false, burst: false, wear: 0, slip: 0, aloft: 1 });
    for (const s of this.strikes) s.load = s.was = s.held = 0; // `held`: how long it has been scraping
  }

  setLever(down) {
    if (!this.retractable) return;
    // Squat switch: the gear cannot be raised while weight is on the wheels.
    if (!down && this.weightOnWheels) return;
    this.target = down ? 1 : 0;
  }

  get locked() {
    return this.extension >= 0.999;
  }

  /**
   * Accumulates ground forces into `forceOut` (world, N) and `torqueOut` (body, N*m).
   * `ctl`: {brakeLeft, brakeRight, steer}. `surface(x,z)`: {rolling, friction}.
   */
  update(dt, state, ctl, world, forceOut, torqueOut) {
    const { pos, vel, q, w } = state;
    this.extension = this.retractable
      ? approach(this.extension, this.target, (dt / this.spec.transitTime) * (this.rateScale ?? 1))
      : 1;
    _qInv.copy(q).invert();
    _w.copy(w).applyQuaternion(q); // body rates -> world
    const speed = Math.hypot(vel.x, vel.z);
    let anyContact = false;
    let maxSink = 0;

    if (this.extension > 0.9) {
      for (const wh of this.wheels) {
        if (wh.gone) { wh.load = 0; wh.onGround = false; wh.compression = 0; continue; }
        _r.copy(wh.pos).applyQuaternion(q);
        _p.copy(pos).add(_r);
        _v.copy(_w).cross(_r).add(vel);
        let pen = world.groundHeight(_p.x, _p.z) - _p.y;
        const surf = pen > -0.1 ? world.surface(_p.x, _p.z) : null;
        if (surf && speed > 1) pen += roughness(_p.x, _p.z, surf.rolling) * Math.min(1, speed / 12);
        wh.compression = clamp(pen, 0, wh.travel);
        if (pen <= 0) {
          wh.load = 0;
          wh.onGround = false;
          continue;
        }
        const compRate = -_v.y;
        let n = wh.k * Math.min(pen, wh.travel) + (compRate > 0 ? wh.c : wh.c * 0.5) * compRate;
        if (pen > wh.travel) n += wh.k * 10 * (pen - wh.travel); // bottomed out
        n = clamp(n, 0, 25 * state.mass * G);
        wh.load = n;
        wh.onGround = n > 1;
        if (n <= 0) continue;
        anyContact = true;
        maxSink = Math.max(maxSink, -_v.y);

        // Wheel axes on the ground plane.
        _f.set(1, 0, 0).applyQuaternion(q);
        if (wh.isNose && this.steerAngle !== 0) {
          _f.applyAxisAngle(UP, -this.steerAngle); // steering right turns the nose toward +Z (right)
        }
        _f.y = 0;
        if (_f.lengthSq() < 1e-6) _f.set(1, 0, 0);
        _f.normalize();
        _right.crossVectors(_f, UP);
        const vf = _v.dot(_f);
        const vs = _v.dot(_right);
        wh.slip = vs;
        const roll = surf.rolling + (wh.burst ? 0.09 : 0); const grip = surf.friction * (wh.burst ? 0.55 : 1) * aquaplane(world.wetness ?? 0, speed);

        const brake = wh.brakeable ? (wh.name === 'mainLeft' ? ctl.brakeLeft : ctl.brakeRight) : 0;
        let fx = -n * (roll * Math.tanh(vf / 0.6) + this.spec.brakeMu * brake * (wh.burst ? 0.4 : 1) * Math.tanh(vf / 0.12));
        let fs = -n * grip * Math.tanh(vs / (0.15 * (Math.abs(vf) + 1.5)));
        const limit = n * grip;
        const mag = Math.hypot(fx, fs);
        if (mag > limit) {
          fx *= limit / mag;
          fs *= limit / mag;
        }
        wh.spin += (vf / wh.radius) * dt;

        _force.copy(UP).multiplyScalar(n).addScaledVector(_f, fx).addScaledVector(_right, fs);
        forceOut.add(_force);
        _tq.crossVectors(_r, _force).applyQuaternion(_qInv);
        torqueOut.add(_tq);
      }
    } else {
      for (const wh of this.wheels) { wh.onGround = false; wh.load = 0; wh.compression = 0; }
    }

    // Airframe strike points.
    let strikeLoad = 0;
    let strikeSink = 0;
    for (const sp of this.strikes) {
      _r.copy(sp.pos).applyQuaternion(q);
      _p.copy(pos).add(_r);
      const pen = world.groundHeight(_p.x, _p.z) - _p.y;
      if (pen <= 0) { sp.load = 0; continue; }
      _v.copy(_w).cross(_r).add(vel);
      const n = clamp((sp.k * pen + sp.c * Math.max(-_v.y, 0)) * (_v.y > 0.05 ? 0.35 : 1), 0, 40 * state.mass * G); // metal crumples: little comes back
      sp.load = n;
      strikeLoad = Math.max(strikeLoad, n);
      strikeSink = Math.max(strikeSink, -_v.y);
      const horiz = Math.hypot(_v.x, _v.z) || 1;
      _force.set(-_v.x / horiz, 0, -_v.z / horiz).multiplyScalar(0.42 * n * Math.tanh(horiz / 0.5)).addScaledVector(UP, n);
      forceOut.add(_force);
      _tq.crossVectors(_r, _force).applyQuaternion(_qInv);
      torqueOut.add(_tq);
    }
    this.strikeLoad = strikeLoad;
    if (strikeLoad > 0) this.strike = { sink: strikeSink, load: strikeLoad };

    this.weightOnWheels = anyContact;
    if (!anyContact) this.airTime += dt;
    if (anyContact && !this.wasOnGround && this.airTime > 0.5) { // a wheel skipping over a bump is not a landing
      this.touchdown = { sink: maxSink, time: state.time, speed: vel.length() };
    }
    if (anyContact) this.airTime = 0;
    this.wasOnGround = anyContact;
  }
}
