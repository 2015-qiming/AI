// Helicopter: a light utility chopper with rotor-based flight.
//
// Unlike the fixed-wing Aircraft, a helicopter does not need a runway. The
// collective lever controls how much lift the main rotor produces; at about
// half travel the thrust exactly balances weight and the machine hovers.
// Tilting the rotor disc (pitch / roll) redirects part of that thrust sideways
// so the aircraft accelerates in the direction it leans, while the tail rotor
// yaws the nose. It inherits the shared Aircraft interface (boarding, camera,
// HUD, minimap, network sync) and only replaces the model and the physics.
import * as THREE from 'three';
import { Aircraft } from './aircraft.js';

const GRAVITY = 9.81;
const MAX_TILT = 0.40;          // maximum disc tilt, radians (~23 degrees)

const _f = new THREE.Vector3();
const _r = new THREE.Vector3();
const _u = new THREE.Vector3();
const _up = new THREE.Vector3();
const _force = new THREE.Vector3();

export class Helicopter extends Aircraft {
  constructor(scene, opts = {}) {
    super(scene, opts);          // Aircraft's ctor calls our overridden _buildModel()
    this.isHelicopter = true;
    this.isPlane = true;         // share all aircraft handling in main.js / hud.js
    this.name = opts.name || 'HAWK H-1';
    this.mass = 1150;
    this.maxRotorThrust = 22500; // N at full collective
    this.hoverCollective = this.mass * GRAVITY / this.maxRotorThrust;
    this.collective = 0;         // 0 = blades flat, 1 = full pitch (~0.5 hovers)
    this.rotorSpin = 0;
    this.tailSpin = 0;
    this.halfW = 5.5;
    this.halfL = 6.5;
  }

  // ------------------------------------------------------------------ model
  _buildModel() {
    const g = new THREE.Group();
    this.group = g;
    const bodyMat = new THREE.MeshStandardMaterial({ color: this.colorOf(), roughness: 0.38, metalness: 0.5 });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0x1e6f8c, roughness: 0.4, metalness: 0.45 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x182028, roughness: 0.65, metalness: 0.5 });
    const glassMat = new THREE.MeshStandardMaterial({ color: 0x123449, roughness: 0.06, metalness: 0.9, transparent: true, opacity: 0.78 });
    const metalMat = new THREE.MeshStandardMaterial({ color: 0x39434d, roughness: 0.5, metalness: 0.7 });

    const box = (w, h, d, mat, x, y, z, parent = g) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      m.castShadow = true;
      m.receiveShadow = true;
      parent.add(m);
      return m;
    };

    // cabin, rounded nose and glass bubble
    box(1.9, 1.45, 3.6, bodyMat, 0, 1.75, 0.15);
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.98, 14, 10), bodyMat);
    nose.position.set(0, 1.75, 2.0);
    nose.scale.set(1, 0.9, 1.15);
    nose.castShadow = true;
    g.add(nose);
    box(1.62, 0.86, 1.5, glassMat, 0, 2.05, 1.35);
    box(1.64, 0.09, 1.6, darkMat, 0, 2.5, 1.35);
    box(2.0, 0.16, 0.5, trimMat, 0, 1.2, 1.9);

    // tail boom, vertical fin and horizontal stabiliser
    box(0.55, 0.55, 4.6, bodyMat, 0, 2.0, -3.7);
    box(0.18, 1.5, 1.25, trimMat, 0, 2.6, -5.85);
    box(2.2, 0.13, 0.7, trimMat, 0, 2.05, -5.5);
    box(0.22, 0.22, 0.7, darkMat, 0, 3.15, -5.9);

    // main mast + four-blade rotor (spun in _step)
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.17, 0.9, 10), metalMat);
    mast.position.set(0, 2.85, 0);
    mast.castShadow = true;
    g.add(mast);
    this.mainRotor = new THREE.Group();
    this.mainRotor.position.set(0, 3.35, 0);
    g.add(this.mainRotor);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.22, 12), darkMat);
    this.mainRotor.add(hub);
    box(10.2, 0.07, 0.36, metalMat, 0, 0.05, 0, this.mainRotor);
    box(0.36, 0.07, 10.2, metalMat, 0, 0.05, 0, this.mainRotor);
    // faint translucent disk suggests the blades at speed
    const disk = new THREE.Mesh(
      new THREE.CircleGeometry(5.1, 28),
      new THREE.MeshBasicMaterial({ color: 0xbfe4ff, transparent: true, opacity: 0.07, depthWrite: false, side: THREE.DoubleSide })
    );
    disk.rotation.x = -Math.PI / 2;
    disk.position.y = 0.03;
    this.mainRotor.add(disk);
    for (const s of [-1, 1]) {
      const tip = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.1, 0.42),
        new THREE.MeshBasicMaterial({ color: s < 0 ? 0xff3b54 : 0x39ff88 }));
      tip.position.set(s * 5.0, 0.05, 0);
      this.mainRotor.add(tip);
    }

    // tail rotor, spinning in the vertical plane
    this.tailRotor = new THREE.Group();
    this.tailRotor.position.set(0.34, 2.6, -5.9);
    g.add(this.tailRotor);
    box(0.1, 1.7, 0.12, metalMat, 0, 0, 0, this.tailRotor);
    box(0.1, 0.12, 1.7, metalMat, 0, 0, 0, this.tailRotor);

    // skid gear
    for (const s of [-1, 1]) {
      box(0.16, 0.16, 4.2, darkMat, s * 1.2, 0.32, 0.1);
      box(0.12, 0.9, 0.12, darkMat, s * 1.15, 0.75, -0.9);
      box(0.12, 0.9, 0.12, darkMat, s * 1.15, 0.75, 1.1);
    }

    // nav lights
    for (const s of [-1, 1]) {
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 6),
        new THREE.MeshBasicMaterial({ color: s < 0 ? 0xff4055 : 0x3dff8c }));
      lamp.position.set(s * 1.0, 1.75, 2.7);
      g.add(lamp);
    }

    this.wheels = [];            // shared interface expects this array
    this.headlightCones = [];
  }

  // ------------------------------------------------------------------ interface
  colorOf() { return this._color ?? 0x5fa8c4; }
  setHeadlights() { /* rotorcraft use nav lights instead */ }

  getSpeedKmh() { return Math.hypot(this.velocity.x, this.velocity.z) * 3.6; }
  get gear() { return `COL${String(Math.round(this.collective * 100)).padStart(2, '0')}`; }
  get altitude() { return Math.max(0, this.position.y); }

  forward(out = new THREE.Vector3()) {
    const cp = Math.cos(this.pitch);
    return out.set(Math.sin(this.yaw) * cp, Math.sin(this.pitch), Math.cos(this.yaw) * cp);
  }

  upVector(out = new THREE.Vector3()) {
    const fwd = this.forward(_f);
    const right = _r.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    const flatUp = _u.crossVectors(fwd, right).normalize();
    return out.copy(flatUp).multiplyScalar(Math.cos(this.roll))
      .addScaledVector(right, Math.sin(this.roll)).normalize();
  }

  localToWorld(lx, lz, out = new THREE.Vector3()) {
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    return out.set(this.position.x + lx * c + lz * s, this.position.y,
      this.position.z - lx * s + lz * c);
  }

  doorPosition(out = new THREE.Vector3()) { return this.localToWorld(-2.3, 0.4, out); }
  cockpitPosition(out = new THREE.Vector3()) {
    out.set(0, 2.05, 0.75);
    this.group.updateMatrixWorld(true);
    this.group.localToWorld(out);
    return out;
  }

  resetTo(x, z, yaw) {
    super.resetTo(x, z, yaw);
    this.collective = 0;
    this.pitch = 0;
    this.roll = 0;
  }

  // ------------------------------------------------------------------ physics
  update(dt, input, camYaw) {
    const steps = Math.min(16, Math.max(1, Math.ceil(dt / (1 / 120))));
    for (let i = 0; i < steps; i++) this._step(dt / steps, input);
  }

  _step(dt, input) {
    const hasInput = input && typeof input.isDown === 'function';
    const down = (code) => !!(hasInput && input.isDown(code));
    let collectiveCmd = 0, pitchCmd = 0, rollCmd = 0, yawCmd = 0;

    if (this.occupied && hasInput) {
      const ax = input.axisX || 0, ay = input.axisY || 0;
      // analogue stick: push forward/back to raise/lower the collective,
      // left/right tilts the disc. Keyboard W/S do the same incrementally.
      if (Math.abs(ay) > 0.1) collectiveCmd = THREE.MathUtils.clamp(ay, -1, 1);
      else if (down('KeyW')) collectiveCmd = 1;
      else if (down('KeyS')) collectiveCmd = -1;

      if (Math.abs(ax) > 0.08) rollCmd = THREE.MathUtils.clamp(ax, -1, 1);
      else if (down('KeyA')) rollCmd -= 1;
      else if (down('KeyD')) rollCmd += 1;

      // Arrow keys are free on the ground: up/down tip the disc fore/aft,
      // left/right work the tail rotor (nose yaw).
      if (down('ArrowUp')) pitchCmd += 1;
      if (down('ArrowDown')) pitchCmd -= 1;
      if (down('ArrowLeft')) yawCmd -= 1;
      if (down('ArrowRight')) yawCmd += 1;
    }

    // The collective lever holds its position when released — that is what
    // makes hovering possible. Rate is slow enough to feel like a real lever.
    this.collective = THREE.MathUtils.clamp(this.collective + collectiveCmd * dt * 0.62, 0, 1);

    // Disc tilt: releasing the stick self-levels (stability augmentation).
    const resp = 3.2;
    this.pitch = THREE.MathUtils.damp(this.pitch, -pitchCmd * MAX_TILT, resp, dt);
    this.roll = THREE.MathUtils.damp(this.roll, rollCmd * MAX_TILT, resp, dt);
    this.pitch = THREE.MathUtils.clamp(this.pitch, -MAX_TILT - 0.06, MAX_TILT + 0.06);
    this.roll = THREE.MathUtils.clamp(this.roll, -MAX_TILT - 0.06, MAX_TILT + 0.06);
    this.yaw += yawCmd * dt * 1.25;

    // Rotor thrust follows the tilted "up" axis; the horizontal component is
    // what accelerates the helicopter forward / sideways.
    const fwd = this.forward(_f);
    const right = _r.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    const flatUp = _u.crossVectors(fwd, right).normalize();
    const up = _up.copy(flatUp).multiplyScalar(Math.cos(this.roll))
      .addScaledVector(right, Math.sin(this.roll)).normalize();

    const force = _force.copy(up).multiplyScalar(this.collective * this.maxRotorThrust);
    force.y -= this.mass * GRAVITY;
    // linear drag keeps forward flight and the vertical axis controllable
    force.x -= this.velocity.x * this.mass * 0.38;
    force.z -= this.velocity.z * this.mass * 0.38;
    force.y -= this.velocity.y * this.mass * 1.15;
    this.velocity.addScaledVector(force, dt / this.mass);
    if (this.velocity.length() > 95) this.velocity.setLength(95);

    this.position.addScaledVector(this.velocity, dt);

    // ---- ground contact / skids
    const wasAirborne = !this.onGround;
    if (this.position.y <= 0) {
      this.position.y = 0;
      if (this.velocity.y < 0) {
        const impact = -this.velocity.y;
        this.velocity.y = 0;
        if (impact > 7 && wasAirborne) this._crash(`重着陆 ${impact.toFixed(0)} m/s`);
      }
      this.onGround = true;
      const flat = Math.hypot(this.velocity.x, this.velocity.z);
      if (flat > 0) {
        const k = Math.max(0, 1 - (1.8 * dt) / flat);
        this.velocity.x *= k;
        this.velocity.z *= k;
      }
    } else {
      this.onGround = false;
    }

    // ---- buildings / out of bounds
    if (this.position.y < 20) {
      for (const c of this.colliders) {
        if (this.position.x > c.x0 - 3 && this.position.x < c.x1 + 3 &&
            this.position.z > c.z0 - 3 && this.position.z < c.z1 + 3 &&
            this.position.y < (c.h ?? 3.2) + 4) {
          this.velocity.multiplyScalar(-0.12);
          this.position.y = Math.max(this.position.y, (c.h ?? 3.2) + 4);
          this._crash('撞上建筑');
          break;
        }
      }
    }
    const lim = this.worldLimit;
    if (Math.abs(this.position.x) > lim || Math.abs(this.position.z) > lim) {
      this.resetTo(this.home.x, this.home.z, this.home.yaw);
      this._crash('飞出城区，已返回停机坪');
    }

    this.speed = this.velocity.length();
    if (this._crashCd > 0) this._crashCd -= dt;

    // ---- visuals
    this.group.position.copy(this.position);
    this.group.rotation.set(-this.pitch, this.yaw, -this.roll, 'YXZ');
    this.rotorSpin += dt * (1.2 + this.collective * 21 + this.speed * 0.12);
    this.mainRotor.rotation.y = this.rotorSpin;
    this.tailRotor.rotation.x = this.rotorSpin * 3.1;
    return this.speed;
  }
}

// A marked landing pad so helicopters are visible / findable from the ground.
export function createHelipad(scene, x, z, opts = {}) {
  const group = new THREE.Group();
  group.name = opts.name || 'helipad';
  group.position.set(x, 0, z);
  scene.add(group);
  const pad = new THREE.Mesh(
    new THREE.CylinderGeometry(9, 9.4, 0.22, 32),
    new THREE.MeshStandardMaterial({ color: 0x2a323c, roughness: 0.9, metalness: 0.2 })
  );
  pad.position.y = 0.14;
  pad.receiveShadow = true;
  group.add(pad);
  const ringMat = new THREE.MeshBasicMaterial({ color: 0xf5d76e });
  const ring = new THREE.Mesh(new THREE.RingGeometry(6.6, 7.2, 32), ringMat);
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.26;
  group.add(ring);
  // big H made of three bars
  const hMat = new THREE.MeshBasicMaterial({ color: 0xf7e39a });
  const bar = (w, d, dx, dz) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), hMat);
    m.rotation.x = -Math.PI / 2;
    m.position.set(dx, 0.27, dz);
    group.add(m);
  };
  bar(0.9, 4.6, -1.8, 0);
  bar(0.9, 4.6, 1.8, 0);
  bar(3.6, 0.9, 0, 0);
  const glow = new THREE.PointLight(0xffd76e, 0.55, 26);
  glow.position.set(0, 3, 0);
  group.add(glow);
  return { group, x, z };
}
