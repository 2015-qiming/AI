// Player: character model, third-person controller, aim & shooting.
import * as THREE from 'three';

export const PLAYER_HEIGHT = 1.8;
const RADIUS = 0.45;
const GRAVITY = 26;
const WALK_SPEED = 4.4;
const RUN_SPEED = 8.6;
const JUMP_V = 8.4;

export class Player {
  constructor(scene, camera, input, colliders, opts = {}) {
    this.scene = scene;
    this.camera = camera;
    this.input = input;
    this.colliders = colliders;
    this.onShoot = opts.onShoot || (() => {});
    // Weapon stats come from main.js; a plain default keeps this module usable alone.
    this.getWeapon = opts.getWeapon || (() => ({ damage: 34, rate: 0.11, range: 120, splash: 0 }));
    this.bullets = [];
    this.position = new THREE.Vector3(0, 0, 0);
    this.velocity = new THREE.Vector3();
    this.yaw = 0;               // facing
    this.onGround = true;
    this.running = false;
    this.aiming = false;
    this.hp = 100;
    this.radius = RADIUS;
    this.walkPhase = 0;
    this.eye = 1.55;
    this.alive = true;

    this.group = new THREE.Group();
    this._buildModel();
    scene.add(this.group);

    this.gunHits = []; // raycast results handled by main
  }

  _buildModel() {
    const g = this.group;
    const skin = new THREE.MeshStandardMaterial({ color: 0xc9885a, roughness: 0.8 });
    const jacket = new THREE.MeshStandardMaterial({ color: 0x1f6f8b, roughness: 0.7 });
    const pants = new THREE.MeshStandardMaterial({ color: 0x232735, roughness: 0.9 });
    const shoe = new THREE.MeshStandardMaterial({ color: 0xd8d8d8, roughness: 0.8 });
    const hair = new THREE.MeshStandardMaterial({ color: 0x17140f, roughness: 0.9 });
    const gunMat = new THREE.MeshStandardMaterial({ color: 0x2a2d33, metalness: 0.85, roughness: 0.3 });

    const part = (geo, mat, x, y, z, parent) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.castShadow = true;
      (parent || g).add(m);
      return m;
    };

    // torso pivot at hips (y=0.92)
    this.torso = new THREE.Group();
    this.torso.position.y = 0.92;
    g.add(this.torso);
    part(new THREE.BoxGeometry(0.56, 0.66, 0.32), jacket, 0, 0.33, 0, this.torso);
    // shoulders
    part(new THREE.BoxGeometry(0.66, 0.16, 0.34), jacket, 0, 0.6, 0, this.torso);

    this.head = new THREE.Group();
    this.head.position.y = 0.8;
    this.torso.add(this.head);
    part(new THREE.BoxGeometry(0.3, 0.34, 0.3), skin, 0, 0.16, 0, this.head);
    part(new THREE.BoxGeometry(0.32, 0.1, 0.32), hair, 0, 0.32, -0.01, this.head);
    // simple face — dark visor-ish eyes
    part(new THREE.BoxGeometry(0.24, 0.06, 0.02), new THREE.MeshStandardMaterial({ color: 0x101010 }), 0, 0.19, 0.155, this.head);

    // arms
    this.armL = new THREE.Group();
    this.armL.position.set(-0.37, 0.58, 0);
    this.torso.add(this.armL);
    part(new THREE.BoxGeometry(0.15, 0.52, 0.16), jacket, 0, -0.26, 0, this.armL);
    part(new THREE.BoxGeometry(0.14, 0.16, 0.15), skin, 0, -0.56, 0, this.armL);

    this.armR = new THREE.Group();
    this.armR.position.set(0.37, 0.58, 0);
    this.torso.add(this.armR);
    part(new THREE.BoxGeometry(0.15, 0.52, 0.16), jacket, 0, -0.26, 0, this.armR);
    part(new THREE.BoxGeometry(0.14, 0.16, 0.15), skin, 0, -0.56, 0, this.armR);

    // gun in right hand
    this.gun = new THREE.Group();
    this.gun.position.set(0, -0.56, 0.02);
    this.armR.add(this.gun);
    part(new THREE.BoxGeometry(0.07, 0.14, 0.36), gunMat, 0, 0, 0.1, this.gun);
    part(new THREE.BoxGeometry(0.06, 0.2, 0.09), gunMat, 0, -0.13, -0.02, this.gun);
    this.muzzle = new THREE.Object3D();
    this.muzzle.position.set(0, 0.03, 0.3);
    this.gun.add(this.muzzle);

    // legs
    this.legL = new THREE.Group();
    this.legL.position.set(-0.15, 0.92, 0);
    g.add(this.legL);
    part(new THREE.BoxGeometry(0.22, 0.78, 0.24), pants, 0, -0.39, 0, this.legL);
    part(new THREE.BoxGeometry(0.24, 0.12, 0.34), shoe, 0, -0.8, 0.04, this.legL);

    this.legR = new THREE.Group();
    this.legR.position.set(0.15, 0.92, 0);
    g.add(this.legR);
    part(new THREE.BoxGeometry(0.22, 0.78, 0.24), pants, 0, -0.39, 0, this.legR);
    part(new THREE.BoxGeometry(0.24, 0.12, 0.34), shoe, 0, -0.8, 0.04, this.legR);
  }

  reset(x, z, yaw = 0) {
    this.position.set(x, 0, z);
    this.velocity.set(0, 0, 0);
    this.yaw = yaw;
    this.hp = 100;
    this.alive = true;
    this.group.visible = true;
  }

  // ---------------------------------------------------------------- input dir
  _inputDir(camYaw) {
    const i = this.input;
    let fx = 0, fz = 0;
    // Touch joystick: analogue magnitude, camera-relative like the keyboard.
    // Axis Y is +1 forward, X is +1 right — same convention as W/D below.
    if (Math.abs(i.axisX) > 0.01 || Math.abs(i.axisY) > 0.01) {
      fx = THREE.MathUtils.clamp(i.axisX, -1, 1);
      fz = THREE.MathUtils.clamp(i.axisY, -1, 1);
    } else {
      if (i.isDown('KeyW') || i.isDown('ArrowUp')) fz += 1;
      if (i.isDown('KeyS') || i.isDown('ArrowDown')) fz -= 1;
      if (i.isDown('KeyA') || i.isDown('ArrowLeft')) fx -= 1;
      if (i.isDown('KeyD') || i.isDown('ArrowRight')) fx += 1;
    }
    if (!fx && !fz) return { x: 0, z: 0, mag: 0, fx: 0, fz: 0 };
    const len = Math.hypot(fx, fz);
    fx /= len; fz /= len;
    // Camera-relative movement. The chase camera looks along
    //   L = (-sin(camYaw), -cos(camYaw))   (from the orbit rig toward the player)
    // and its right vector is R = (cos(camYaw), -sin(camYaw)).
    // W/S must travel along L, A/D along R. Getting the sign of the fz*sin term
    // wrong makes forward motion diverge from the view at oblique camera angles.
    const sin = Math.sin(camYaw), cos = Math.cos(camYaw);
    const wx = fx * cos - fz * sin;
    const wz = -fx * sin - fz * cos;
    return { x: wx, z: wz, mag: 1, fx, fz };
  }

  update(dt, camYaw, firstPerson = false) {
    if (!this.alive) { this._animate(dt, 0); return; }
    this.firstPerson = firstPerson;
    const i = this.input;
    const dir = this._inputDir(camYaw);
    this.running = i.isDown('ShiftLeft') || i.isDown('ShiftRight');
    this.aiming = i.mouseDown && this.onGround;
    // In first person the mouse cursor *is* the aim, so the body always faces the
    // camera. Otherwise aim/fire mode turns the body too only while shooting.
    this.faceCamera = firstPerson;

    const target = this.running ? RUN_SPEED : WALK_SPEED;
    // horizontal damped velocity, per axis (ground accelerates fast, air keeps momentum)
    const kX = this.onGround ? 10 : 1.5, kZ = this.onGround ? 10 : 1.5;
    this.velocity.x += (dir.x * target - this.velocity.x) * Math.min(1, kX * dt);
    this.velocity.z += (dir.z * target - this.velocity.z) * Math.min(1, kZ * dt);

    // jump — queue a tap from either source so a single frame always consumes it
    this.jumpQueued = this.jumpQueued || i.pressed('Space');
    if (this.onGround && this.jumpQueued) {
      this.velocity.y = JUMP_V;
      this.onGround = false;
      this.jumpQueued = false;
    }
    // always accumulate gravity, always advance y: the old code only integrated y
    // during the gravity branch, which silently disabled jumping
    this.velocity.y -= GRAVITY * dt;

    // integrate + collide
    this._moveAxis(dt);

    // face movement / aim
    if (firstPerson) {
      this.yaw = angleLerp(this.yaw, camYaw + Math.PI, 1 - Math.exp(-25 * dt));
    } else {
      // 以相机为准：第三人称下身体始终对齐镜头朝向——背后视角看到背影，正面视角看到正脸
      this.yaw = angleLerp(this.yaw, camYaw + Math.PI, 1 - Math.exp(-14 * dt));
    }
    this.group.position.copy(this.position);
    this.group.rotation.y = this.yaw;
    // hide our own body while the camera is inside our head
    this.group.visible = this.alive && !firstPerson;

    this._animate(dt, Math.hypot(this.velocity.x, this.velocity.z), firstPerson);

    // shooting — hold LMB to fire; rate/damage come from the equipped weapon
    const wantFire = i.mouseDown && this.aiming;
    this.fireCooldown = Math.max(0, (this.fireCooldown || 0) - dt);
    if (wantFire && this.fireCooldown <= 0) {
      const weapon = this.getWeapon();
      this.shoot(weapon);
      this.fireCooldown = weapon.rate;
    }
    this._aimK = this.aiming ? 1 : 0;
  }

  _lowSpeed() { return Math.hypot(this.velocity.x, this.velocity.z) < 0.5; }

  _moveAxis(dt) {
    const p = this.position;
    // X
    p.x += this.velocity.x * dt;
    let hit = this._resolve();
    if (hit.x) { p.x -= Math.sign(this.velocity.x) * 0.001; this.velocity.x = 0; }
    // Z
    p.z += this.velocity.z * dt;
    hit = this._resolve();
    if (hit.z) { p.z -= Math.sign(this.velocity.z) * 0.001; this.velocity.z = 0; }
    // Y — the floor height depends on where we are (street level or inside a room)
    p.y += this.velocity.y * dt;
    const floor = this.floorY ? this.floorY(p.x, p.z) : 0;
    if (p.y <= floor) { p.y = floor; this.velocity.y = 0; this.onGround = true; }
  }

  // circle-vs-AABB push out; returns which axes collided
  _resolve() {
    const hit = { x: false, z: false };
    const p = this.position, r = this.radius;
    // Only colliders whose vertical span overlaps the player's body block movement,
    // so a low counter inside a room stops you while the room's own walls are handled
    // by the interior collider set.
    for (const c of this.colliders) {
      const top = c.h || 2.4;
      const base = c.y0 || 0;
      if (p.y >= top || p.y + 1.7 <= base) continue;
      const nx = Math.max(c.x0, Math.min(p.x, c.x1));
      const nz = Math.max(c.z0, Math.min(p.z, c.z1));
      const dx = p.x - nx, dz = p.z - nz;
      const d2 = dx * dx + dz * dz;
      if (d2 < r * r) {
        const d = Math.sqrt(d2) || 0.0001;
        const push = (r - d);
        if (d2 < 1e-8) continue; // center inside — ignore (rare)
        p.x += (dx / d) * push;
        p.z += (dz / d) * push;
        if (Math.abs(dx) > Math.abs(dz)) hit.x = true; else hit.z = true;
      }
    }
    return hit;
  }

  _animate(dt, speed, firstPerson = false) {
    // In first person the body is hidden; skip the work but keep walkPhase alive
    // so the viewmodel bob stays in sync when we come back to third person.
    if (firstPerson) { this.walkPhase += dt * (speed > 6 ? 13 : 9) * (speed > 0.4 ? 1 : 0); return; }
    const moving = speed > 0.4 && this.onGround;
    const rate = speed > 6 ? 13 : 9;
    if (moving) {
      this.walkPhase += dt * rate;
      const s = Math.sin(this.walkPhase);
      const amp = speed > 6 ? 0.95 : 0.62;
      this.legL.rotation.x = s * amp;
      this.legR.rotation.x = -s * amp;
      if (!this.aiming) {
        this.armL.rotation.x = -s * amp * 0.85;
        this.armR.rotation.x = s * amp * 0.85;
      }
      this.torso.position.y = 0.92 + Math.abs(Math.cos(this.walkPhase)) * 0.045;
    } else {
      const k = 1 - Math.exp(-12 * dt);
      const targetLeg = this.onGround ? 0 : 0.4;
      this.legL.rotation.x += (targetLeg - this.legL.rotation.x) * k;
      this.legR.rotation.x += (-targetLeg * 0.6 - this.legR.rotation.x) * k;
      this.torso.position.y += (0.92 - this.torso.position.y) * k;
    }

    // aim pose: right arm forward, left arm supports
    const aimK = 1 - Math.exp(-16 * dt);
    if (this.aiming) {
      this.armR.rotation.x += (-Math.PI / 2 + 0.06 - this.armR.rotation.x) * aimK;
      this.armL.rotation.x += (-Math.PI / 2 + 0.22 - this.armL.rotation.x) * aimK;
      this.armL.rotation.y += (0.55 - this.armL.rotation.y) * aimK;
      this.torso.rotation.x += (0.05 - this.torso.rotation.x) * aimK;
    } else {
      this.armL.rotation.y += (0 - this.armL.rotation.y) * aimK;
      this.torso.rotation.x += (0 - this.torso.rotation.x) * aimK;
    }
    if (!this.onGround) {
      this.legL.rotation.x = 0.5; this.legR.rotation.x = -0.3;
    }
  }

  getEye(out = new THREE.Vector3()) {
    return out.set(this.position.x, this.position.y + this.eye, this.position.z);
  }

  getChest(out = new THREE.Vector3()) {
    return out.set(this.position.x, this.position.y + 1.25, this.position.z);
  }

  muzzleWorld(out = new THREE.Vector3()) {
    this.muzzle.getWorldPosition(out);
    return out;
  }

  shoot(weapon = this.getWeapon()) {
    // Aim along the camera's view ray in both views, so the crosshair is truthful.
    const origin = this.muzzleWorld(new THREE.Vector3());
    this.camera.getWorldDirection(_dir);
    // In first person the muzzle sits inside the camera; firing from the weapon
    // model would put the tracer behind the near plane, so start from eye level.
    if (this.firstPerson) {
      origin.copy(this.camera.position).addScaledVector(_dir, 0.35);
    }
    const targetPoint = origin.clone().addScaledVector(_dir, weapon.range || 120);
    this.onShoot(origin, targetPoint, weapon);
    // muzzle flash
    this._flash = 0.06;
  }
}

const _dir = new THREE.Vector3();

function angleLerp(a, b, t) {
  let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}



