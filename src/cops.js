// Foot police: uniformed officers who deploy on the wanted level, chase the
// player, fire their sidearms, and show a health bar above their heads. Shooting
// them back drains that bar and eventually takes them down.
import * as THREE from 'three';

const TAU = Math.PI * 2;
const MAX_COPS = 5;
const UNIFORM = 0x1b2a4a;
const UNIFORM_DARK = 0x101828;
const PANTS = 0x141c2e;
const SKIN = 0xc9885a;
const BAR_W = 0.86;

function normalizeAngle(a) {
  while (a > Math.PI) a -= TAU;
  while (a < -Math.PI) a += TAU;
  return a;
}

export class Cop {
  constructor(scene, position, opts = {}) {
    this.scene = scene;
    this.position = position.clone();
    this.yaw = Math.atan2(opts.tx !== undefined ? opts.tx - position.x : 1,
      opts.tz !== undefined ? opts.tz - position.z : 0);
    this.hp = 100;
    this.maxHp = 100;
    this.speed = 3.5;
    this.bulletDamage = 9;
    this.accuracy = 0.62;
    this.fireDelay = 1.45;
    this.fireCd = 0.8 + Math.random() * 0.8;
    this.phase = Math.random() * 10;
    this.downed = false;
    this.downT = 0;
    this.leaving = false;
    this.leaveT = 0;

    this.colliders = opts.colliders || [];
    this.onFire = opts.onFire || (() => {});
    this.onHitPlayer = opts.onHitPlayer || (() => {});
    this.onDown = opts.onDown || (() => {});
    this.camera = opts.camera || null;

    this.group = new THREE.Group();
    this.group.position.copy(this.position);
    this._buildModel();
    scene.add(this.group);
  }

  _buildModel() {
    const g = this.group;
    const mat = (color, rough = 0.9) => new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0.08 });
    const shirt = mat(UNIFORM), dark = mat(UNIFORM_DARK), pants = mat(PANTS), skin = mat(SKIN, 0.8);
    const gold = new THREE.MeshStandardMaterial({ color: 0xffd24d, roughness: 0.45, metalness: 0.6 });
    const gunMat = new THREE.MeshStandardMaterial({ color: 0x20242c, roughness: 0.4, metalness: 0.7 });

    const m = (geo, material, x, y, z, parent = g) => {
      const mesh = new THREE.Mesh(geo, material);
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      parent.add(mesh);
      return mesh;
    };

    this.torso = new THREE.Group();
    this.torso.position.y = 0.92;
    g.add(this.torso);
    m(new THREE.BoxGeometry(0.5, 0.62, 0.28), shirt, 0, 0.31, 0, this.torso);
    // utility belt + badge make the uniform readable at a distance
    m(new THREE.BoxGeometry(0.52, 0.08, 0.3), dark, 0, 0.03, 0, this.torso);
    m(new THREE.BoxGeometry(0.08, 0.08, 0.02), gold, -0.12, 0.42, 0.15, this.torso);
    this.head = m(new THREE.BoxGeometry(0.27, 0.3, 0.27), skin, 0, 0.78, 0, this.torso);
    // peaked police cap
    m(new THREE.BoxGeometry(0.32, 0.14, 0.32), dark, 0, 0.98, 0, this.torso);
    m(new THREE.BoxGeometry(0.3, 0.04, 0.16), dark, 0, 0.93, 0.16, this.torso);
    m(new THREE.BoxGeometry(0.07, 0.04, 0.02), gold, 0, 0.99, 0.16, this.torso);

    this.armL = new THREE.Group(); this.armL.position.set(-0.33, 0.56, 0); this.torso.add(this.armL);
    m(new THREE.BoxGeometry(0.13, 0.46, 0.14), shirt, 0, -0.23, 0, this.armL);
    this.armR = new THREE.Group(); this.armR.position.set(0.33, 0.56, 0); this.torso.add(this.armR);
    m(new THREE.BoxGeometry(0.13, 0.46, 0.14), shirt, 0, -0.23, 0, this.armR);

    // Sidearm held in the right hand; the barrel points along +Z (model forward).
    this.gun = new THREE.Group();
    this.gun.position.set(0.33, 1.2, 0.16);
    g.add(this.gun);
    m(new THREE.BoxGeometry(0.09, 0.12, 0.22), gunMat, 0, 0, 0, this.gun);
    m(new THREE.BoxGeometry(0.05, 0.05, 0.2), gunMat, 0, 0.03, 0.17, this.gun);
    m(new THREE.BoxGeometry(0.06, 0.12, 0.07), dark, 0, -0.1, -0.06, this.gun);

    this.legL = new THREE.Group(); this.legL.position.set(-0.13, 0.9, 0); g.add(this.legL);
    m(new THREE.BoxGeometry(0.19, 0.84, 0.21), pants, 0, -0.42, 0, this.legL);
    this.legR = new THREE.Group(); this.legR.position.set(0.13, 0.9, 0); g.add(this.legR);
    m(new THREE.BoxGeometry(0.19, 0.84, 0.21), pants, 0, -0.42, 0, this.legR);

    // Health bar: two camera-facing quads, fill stays left-aligned as it shrinks.
    this.bar = new THREE.Group();
    this.bar.position.y = 2.16;
    const bgMat = new THREE.MeshBasicMaterial({ color: 0x070b12, transparent: true, opacity: 0.82, depthTest: false });
    this.fillMat = new THREE.MeshBasicMaterial({ color: 0x3dff88, depthTest: false });
    const bg = new THREE.Mesh(new THREE.PlaneGeometry(BAR_W + 0.08, 0.15), bgMat);
    this.fill = new THREE.Mesh(new THREE.PlaneGeometry(BAR_W, 0.085), this.fillMat);
    this.fill.position.z = 0.01;
    bg.renderOrder = 20; this.fill.renderOrder = 21;
    this.bar.add(bg, this.fill);
    g.add(this.bar);
  }

  get alive() { return !this.downed && !this.leaving; }

  _blocked(x, z) {
    for (const c of this.colliders) {
      if (x > c.x0 - 0.4 && x < c.x1 + 0.4 && z > c.z0 - 0.4 && z < c.z1 + 0.4) return true;
    }
    return false;
  }

  damage(amount) {
    if (this.downed || this.leaving) return;
    this.hp = Math.max(0, this.hp - amount);
    const f = this.hp / this.maxHp;
    this.fill.scale.x = f;
    this.fill.position.x = -(BAR_W * (1 - f)) / 2;
    this.fillMat.color.setHex(f > 0.5 ? 0x3dff88 : f > 0.25 ? 0xffd24d : 0xff3b54);
    if (this.hp <= 0) {
      this.downed = true;
      this.downT = 0;
      this.bar.visible = false;
      this.onDown(this);
    }
  }

  _fire(targetPos) {
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    const from = new THREE.Vector3(this.position.x + fx * 0.4, 1.25, this.position.z + fz * 0.4);
    const dx = targetPos.x - from.x, dz = targetPos.z - from.z;
    const dist = Math.hypot(dx, dz) || 1;
    const hit = Math.random() < this.accuracy;
    const end = hit
      ? new THREE.Vector3(targetPos.x, 1.05, targetPos.z)
      : from.clone().add(new THREE.Vector3(dx / dist, 0, dz / dist).multiplyScalar(dist * (0.75 + Math.random() * 0.5)))
        .add(new THREE.Vector3((Math.random() - 0.5) * 5, (Math.random() - 0.5) * 3, (Math.random() - 0.5) * 5));
    this.onFire(from, end);
    if (hit) this.onHitPlayer(this.bulletDamage, dx / dist, dz / dist);
  }

  // Returns true when this officer should be removed from the scene.
  update(dt, targetPos, wanted) {
    if (this.downed) {
      this.downT += dt;
      const t = Math.min(1, this.downT * 3);
      this.torso.rotation.x = -t * 1.35;
      this.gun.rotation.x = -t * 1.35;
      this.group.position.y = -t * 0.35;
      return this.downT > 2.6;
    }

    this.phase += dt * 8;
    const dx = targetPos.x - this.position.x, dz = targetPos.z - this.position.z;
    const dist = Math.hypot(dx, dz) || 1;
    const nx = dx / dist, nz = dz / dist;
    const desired = Math.atan2(nx, nz);
    this.yaw += normalizeAngle(desired - this.yaw) * Math.min(1, dt * 7);

    if (this.leaving) {
      this.leaveT += dt;
      const sx = -nx * this.speed * 0.8 * dt, sz = -nz * this.speed * 0.8 * dt;
      if (!this._blocked(this.position.x + sx, this.position.z)) this.position.x += sx;
      if (!this._blocked(this.position.x, this.position.z + sz)) this.position.z += sz;
      const s = Math.sin(this.phase * 0.6);
      this.legL.rotation.x = s * 0.4; this.legR.rotation.x = -s * 0.4;
      this.armL.rotation.x = -s * 0.3; this.armR.rotation.x = s * 0.15;
      this.torso.rotation.x = 0;
      this.gun.rotation.x = 0;
      this.group.position.copy(this.position);
      this.group.rotation.y = this.yaw;
      return this.leaveT > 5;
    }

    // Keep a firing distance: walk in until ~17 m, never shoot through a wall.
    if (dist > 17) {
      const step = this.speed * dt;
      const sx = nx * step, sz = nz * step;
      if (!this._blocked(this.position.x + sx, this.position.z)) this.position.x += sx;
      if (!this._blocked(this.position.x, this.position.z + sz)) this.position.z += sz;
      const s = Math.sin(this.phase);
      this.legL.rotation.x = s * 0.55; this.legR.rotation.x = -s * 0.55;
      this.armL.rotation.x = -s * 0.35;
      this.armR.rotation.x = -0.6 - s * 0.2;
    } else {
      // planted, both hands up, aim at the player
      const breathe = Math.sin(this.phase * 0.35) * 0.012;
      this.legL.rotation.x = 0; this.legR.rotation.x = 0;
      this.armL.rotation.x = -0.5; this.armR.rotation.x = -1.25;
      this.torso.position.y = 0.92 + breathe;
      this.fireCd -= dt;
      if (this.fireCd <= 0 && wanted > 0) {
        this.fireCd = this.fireDelay * (0.8 + Math.random() * 0.5);
        this._fire(targetPos);
      }
    }
    this.torso.rotation.x = 0;
    this.gun.rotation.x = 0;
    this.group.position.copy(this.position);
    this.group.rotation.y = this.yaw;
    if (this.camera) this.bar.quaternion.copy(this.camera.quaternion);
    return false;
  }
}

export class CopManager {
  constructor(scene, layout, colliders, camera, opts = {}) {
    this.scene = scene;
    this.layout = layout;
    this.colliders = colliders;
    this.camera = camera;
    this.list = [];
    this.spawnCd = 0;
    this.onFire = opts.onFire || (() => {});
    this.onHitPlayer = opts.onHitPlayer || (() => {});
    this.onDown = opts.onDown || (() => {});
    this.onToast = opts.onToast || (() => {});
    // 911 callout: officers walk to a reported spot without shooting
    this.calloutPos = null;
    this.calloutT = 0;
  }

  get count() { return this.list.filter((c) => c.alive).length; }

  callout(pos, duration = 26) {
    this.calloutPos = pos.clone();
    this.calloutT = duration;
  }

  clear() {
    for (const c of this.list.slice()) this._remove(c);
    this.spawnCd = 0;
    this.calloutPos = null;
    this.calloutT = 0;
  }

  _remove(c) {
    const i = this.list.indexOf(c);
    if (i >= 0) this.list.splice(i, 1);
    this.scene.remove(c.group);
  }

  // Sidewalk spot 28–70 m away, clear of buildings, so officers arrive from
  // down the street rather than materialising on top of the player.
  _spawnSpot(target) {
    const lines = this.layout.roadLines;
    const edge = this.layout.roadW * 0.5 + 1.8;
    const candidates = [];
    for (const axis of ['x', 'z']) {
      for (const line of lines) {
        for (const side of [1, -1]) {
          const off = edge * side;
          for (const delta of [32, 45, 58, 70]) {
            for (const sign of [1, -1]) {
              const x = axis === 'x' ? target.x + sign * delta : line + off;
              const z = axis === 'z' ? target.z + sign * delta : line + off;
              const d = Math.hypot(x - target.x, z - target.z);
              if (d < 25 || d > 80) continue;
              if (Math.abs(x) > this.layout.half - 8 || Math.abs(z) > this.layout.half - 8) continue;
              let blocked = false;
              for (const c of this.colliders) {
                if (x > c.x0 - 1.5 && x < c.x1 + 1.5 && z > c.z0 - 1.5 && z < c.z1 + 1.5) { blocked = true; break; }
              }
              if (!blocked) candidates.push({ x, z });
            }
          }
        }
      }
    }
    for (let i = candidates.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
    }
    return candidates[0] || null;
  }

  update(dt, targetPos, wanted) {
    this.calloutT = Math.max(0, this.calloutT - dt);
    const onCallout = this.calloutT > 0 && this.calloutPos;
    const goal = onCallout && wanted <= 0 ? this.calloutPos : targetPos;
    const desired = wanted > 0
      ? Math.min(MAX_COPS, Math.max(1, Math.ceil(wanted)))
      : (onCallout ? 1 : 0);
    this.spawnCd -= dt;
    if (desired > this.count && this.spawnCd <= 0) {
      const spot = this._spawnSpot(goal);
      if (spot) {
        this.list.push(new Cop(this.scene, new THREE.Vector3(spot.x, 0, spot.z), {
          tx: goal.x, tz: goal.z,
          colliders: this.colliders, camera: this.camera,
          onFire: this.onFire, onHitPlayer: this.onHitPlayer, onDown: this.onDown,
        }));
        this.spawnCd = 1.6;
        this.onToast(desired >= 3 ? '武装警察赶到了！' : '警察正在靠近', 'bad');
      } else {
        this.spawnCd = 0.5;
      }
    }
    if (desired < this.count) {
      const active = this.list.filter((c) => c.alive);
      for (let i = 0; i < active.length - desired; i++) active[i].leaving = true;
    }
    for (const c of this.list.slice()) {
      if (c.update(dt, goal, wanted)) this._remove(c);
    }
  }
}
