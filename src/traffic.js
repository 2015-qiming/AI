// Traffic AI (cars follow the road grid) + pedestrians wandering sidewalks.
import * as THREE from 'three';
import { Car } from './car.js';

const AI_COLORS = [0x2e8b7a, 0x8a8f99, 0x24304a, 0xb8860b, 0x6a2c70, 0xd0d0d0, 0x34495e, 0xc0392b, 0x2f6d3a];

export class Traffic {
  constructor(scene, layout, colliders, cars, count = 10, spawnPos = null) {
    this.scene = scene;
    this.layout = layout;
    this.colliders = colliders;
    this.cars = cars;      // shared list (player-owned cars too)
    this.lines = layout.roadLines;
    this.spawnPos = spawnPos || { x: 0, z: 0 };
    this.vehicles = [];
    this.peds = [];

    const lane = layout.roadW * 0.25; // lane offset
    for (let n = 0; n < count; n++) {
      this._spawnCar(lane, n, AI_COLORS);
    }
    this._spawnPeds();
  }

  _spawnCar(lane, n, colors) {
    // pick a road line and direction
    const axis = Math.random() < 0.5 ? 'x' : 'z';
    const lineIdx = Math.floor(Math.random() * this.lines.length);
    const linePos = this.lines[lineIdx];
    const dir = Math.random() < 0.5 ? 1 : -1;
    const offset = dir > 0 ? lane : -lane;
    const t = (Math.random() - 0.5) * (this.layout.total * 0.9);
    let x, z, yaw;
    if (axis === 'x') {
      x = t; z = linePos + offset; yaw = dir > 0 ? Math.PI / 2 : -Math.PI / 2;
    } else {
      z = t; x = linePos + offset; yaw = dir > 0 ? 0 : Math.PI;
    }
    // don't spawn on top of the player start
    if (Math.hypot(x, z) < 14) { x += 40; z += 30; }
    const car = new Car(this.scene, {
      x, z, yaw, color: colors[n % colors.length],
      colliders: this.colliders, maxSpeed: 14 + Math.random() * 6, accel: 9,
    });
    car.isAI = true;
    car.ai = { axis, dir, line: linePos, offset, laneOffset: offset, targetHeading: yaw, stop: false };
    this.vehicles.push(car);
    this.cars.push(car);
    return car;
  }

  _spawnPeds() {
    // Populate the sidewalks: most pedestrians hang around the player's spawn
    // point, the rest scatter across the whole 27×27 grid.
    const rects = this.layout.blockRects;
    if (!rects.length) return;
    const origin = this.spawnPos;
    const byDistance = rects.slice().sort((a, b) =>
      Math.hypot(a.cx - origin.x, a.cz - origin.z) - Math.hypot(b.cx - origin.x, b.cz - origin.z));
    const near = byDistance.slice(0, Math.min(byDistance.length, 14));
    const far = byDistance.slice(near.length);

    const count = 150;
    for (let i = 0; i < count; i++) {
      const nearSpawn = i % 5 !== 0;              // ~80% around the spawn point
      const pool = nearSpawn && near.length ? near : (far.length ? far : near);
      const rect = pool[(i * 37 + (nearSpawn ? 0 : 11)) % pool.length];
      const pad = 2.5;
      const x0 = rect.x0 - pad, x1 = rect.x1 + pad, z0 = rect.z0 - pad, z1 = rect.z1 + pad;
      const t = Math.random();
      let p;
      if (t < 0.25) p = new THREE.Vector3(x0 + Math.random() * (x1 - x0), 0, z0);
      else if (t < 0.5) p = new THREE.Vector3(x0 + Math.random() * (x1 - x0), 0, z1);
      else if (t < 0.75) p = new THREE.Vector3(x0, 0, z0 + Math.random() * (z1 - z0));
      else p = new THREE.Vector3(x1, 0, z0 + Math.random() * (z1 - z0));
      // don't drop a pedestrian right on top of the player
      if (Math.hypot(p.x - origin.x, p.z - origin.z) < 8) {
        p.x = rect.cx; p.z = rect.cz;
      }
      this.peds.push(new Pedestrian(this.scene, this.colliders, p, { x0, x1, z0, z1 }));
    }
  }

  // --------------------------------------------------------------- update
  update(dt, playerPos, playerCar) {
    const lane = this.layout.roadW * 0.25;
    const stopRadius = 7.5;

    for (const car of this.vehicles) {
      if (car.occupied) continue;
      const ai = car.ai;
      const fwdX = Math.sin(car.yaw), fwdZ = Math.cos(car.yaw);

      // ---- waypoint following: drive along the line, turn at intersections
      const line = ai.line;
      const lineIdx = this.lines.indexOf(line);

      // density check: is a car ahead?
      let blocked = false;
      for (const other of this.vehicles) {
        if (other === car) continue;
        const dx = other.position.x - car.position.x;
        const dz = other.position.z - car.position.z;
        const ahead = dx * fwdX + dz * fwdZ;
        const side = Math.abs(dx * fwdZ - dz * fwdX);
        if (ahead > 1.5 && ahead < 9 && side < 2.2) { blocked = true; break; }
      }
      if (!blocked && playerCar !== car) {
        const dx = playerPos.x - car.position.x;
        const dz = playerPos.z - car.position.z;
        const ahead = dx * fwdX + dz * fwdZ;
        const side = Math.abs(dx * fwdZ - dz * fwdX);
        if (playerCar === null && ahead > 1 && ahead < stopRadius && side < 2.4) blocked = true;
      }

      // steering toward lane target
      let tgtX, tgtZ;
      const laneCenter = line + ai.laneOffset;
      if (ai.axis === 'x') {
        tgtX = car.position.x + ai.dir * 15;
        tgtZ = laneCenter;
      } else {
        tgtZ = car.position.z + (ai.dir > 0 ? 15 : -15);
        tgtX = laneCenter;
      }

      // look ahead: only steer at intersections a bit
      const desiredYaw = Math.atan2(tgtX - car.position.x, tgtZ - car.position.z);
      let diff = normalizeAngle(desiredYaw - car.yaw);
      car.aiSteer = THREE.MathUtils.clamp(-diff * 1.6, -0.7, 0.7);

      const speed = Math.abs(car.speed);
      if (blocked && speed < 0.5) car.throttle = 0;
      else car.throttle = blocked ? (speed > 4 ? -0.6 : 0) : 1;

      // at intersection, maybe turn
      const nearIntersection = this.lines.some((l) => Math.abs(car.position.x - l) < 3 || Math.abs(car.position.z - l) < 3);
      if (nearIntersection && !car._turnCooldown && Math.random() < 0.6) {
        // decide turn based on current progress
        car._turnCooldown = 12;
      }
      if (car._turnCooldown > 0) car._turnCooldown -= dt;

      car.update(dt, DUMMY_INPUT, 0);

      // waypoint advance / turn logic: switch axis when reaching an intersection near a corner
      this._maybeTurn(car, lane);
      this._clampToGrid(car);

      // recover if far out
      if (Math.abs(car.position.x) > this.layout.half + 30 || Math.abs(car.position.z) > this.layout.half + 30) {
        this._respawnAI(car, lane);
      }
    }

    for (const ped of this.peds) ped.update(dt, playerPos);
  }

  _maybeTurn(car, lane) {
    const ai = car.ai;
    const pos = car.position;
    // find nearest line intersection ahead
    const fwdX = Math.sin(car.yaw), fwdZ = Math.cos(car.yaw);
    let best = null, bestD = 1e9;
    for (const l of this.lines) {
      // intersection point when driving along axis
      const ix = ai.axis === 'x' ? 0 : l;
      const iz = ai.axis === 'x' ? l : 0;
      const along = ai.axis === 'x' ? (l - pos.x) * ai.dir : (l - pos.z) * (ai.dir > 0 ? 1 : -1);
      if (along > 1 && along < 40 && along < bestD) { bestD = along; best = l; }
    }
    if (best === null) return;
    // are we right at it?
    const targetCoord = ai.axis === 'x' ? pos.x : pos.z;
    const dist = Math.abs(best - targetCoord);
    if (dist > 2.2) return;

    // random turn chance, avoid immediate re-turns
    car._sinceTurn = (car._sinceTurn || 0) + 1 / 60;
    if (car._sinceTurn < 4) return;
    if (Math.random() > 0.28) return;
    // turn 90 deg
    const chooseRight = Math.random() < 0.5;
    const newAxis = ai.axis === 'x' ? 'z' : 'x';
    let newDir;
    if (ai.axis === 'x') newDir = chooseRight ? (ai.dir > 0 ? -1 : 1) : (ai.dir > 0 ? 1 : -1);
    else newDir = chooseRight ? (ai.dir > 0 ? 1 : -1) : (ai.dir > 0 ? -1 : 1);
    // In this layout both axes have positive-going = increasing coordinate.
    // Turning right from +x heading means -z heading, etc. Keep it simple:
    newDir = chooseRight ? (ai.dir > 0 ? 1 : -1) : (ai.dir > 0 ? -1 : 1);
    const newLine = best;
    ai.axis = newAxis;
    ai.dir = newDir;
    ai.line = newLine;
    ai.laneOffset = newDir > 0 ? lane : -lane;
    car.yaw = newAxis === 'x'
      ? (newDir > 0 ? Math.PI / 2 : -Math.PI / 2)
      : (newDir > 0 ? 0 : Math.PI);
    car.position.x = newAxis === 'z' ? newLine + ai.laneOffset : car.position.x;
    car.position.z = newAxis === 'x' ? newLine + ai.laneOffset : car.position.z;
    car._sinceTurn = 0;
  }

  _respawnAI(car, lane) {
    const half = this.layout.half;
    const edge = Math.random() < 0.5 ? -half + 4 : half - 4;
    if (Math.random() < 0.5) {
      car.position.set(edge, 0, (Math.random() - 0.5) * half);
      car.yaw = edge < 0 ? Math.PI / 2 : -Math.PI / 2;
    } else {
      car.position.set((Math.random() - 0.5) * half, 0, edge);
      car.yaw = edge < 0 ? 0 : Math.PI;
    }
    car.ai.laneOffset = car.yaw === Math.PI / 2 ? lane : car.yaw === -Math.PI / 2 ? -lane : 0;
    car.velocity.set(0, 0, 0);
  }

  // keep AI cars from wandering off the grid (the nearest road line matters)
  _clampToGrid(car) {
    const limit = this.layout.half - 8;
    if (Math.abs(car.position.x) > limit) car.position.x = Math.sign(car.position.x) * limit;
    if (Math.abs(car.position.z) > limit) car.position.z = Math.sign(car.position.z) * limit;
  }
}

const DUMMY_INPUT = { isDown: () => false, pressed: () => false, mouseDown: false };

function normalizeAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

// ------------------------------------------------------------------ pedestrian
export class Pedestrian {
  constructor(scene, colliders, start, rect) {
    this.colliders = colliders;
    this.rect = rect;
    this.position = start.clone();
    this.speed = 1.1 + Math.random() * 0.5;
    this.phase = Math.random() * 10;
    this.yaw = Math.random() * Math.PI * 2;
    this.flee = 0;
    this.groups = [];
    // health / knockdown — shot pedestrians fall over and stop moving
    this.hp = 100;
    this.maxHp = 100;
    this.downed = false;
    this.downT = 0;
    // robbery: carrying a little cash, can be held up once
    this.cash = 15 + Math.floor(Math.random() * 95);
    this.robbed = false;
    // crime witnessing: stop, face the scene and hold a phone to the ear
    this.report = 0;
    this.reportFacing = 0;
    this.reportMarker = null;

    this.group = new THREE.Group();
    this._buildModel();
    this.group.position.copy(this.position);
    scene.add(this.group);

    this.target = this._pickTarget();
  }

  _buildModel() {
    const skin = new THREE.MeshStandardMaterial({ color: [0xc9885a, 0x8d5a3b, 0xe0b090, 0x5e3a24][Math.floor(Math.random() * 4)], roughness: 0.85 });
    const shirt = new THREE.MeshStandardMaterial({
      color: [0x9c5b3f, 0x3f6b9c, 0x9c9c3f, 0x6b3f9c, 0x3f9c6b, 0xb0b0b0, 0x504a45][Math.floor(Math.random() * 7)],
      roughness: 0.9,
    });
    const pants = new THREE.MeshStandardMaterial({ color: [0x2a2a33, 0x3b3b48, 0x1f2a3b][Math.floor(Math.random() * 3)], roughness: 0.95 });
    const g = this.group;

    const m = (geo, mat, x, y, z, parent = g) => {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      parent.add(mesh);
      return mesh;
    };

    this.torso = new THREE.Group();
    this.torso.position.y = 0.92;
    g.add(this.torso);
    m(new THREE.BoxGeometry(0.46, 0.6, 0.26), shirt, 0, 0.3, 0, this.torso);
    this.head = m(new THREE.BoxGeometry(0.26, 0.3, 0.26), skin, 0, 0.76, 0, this.torso);

    this.armL = new THREE.Group(); this.armL.position.set(-0.3, 0.55, 0); this.torso.add(this.armL);
    m(new THREE.BoxGeometry(0.12, 0.46, 0.13), shirt, 0, -0.23, 0, this.armL);
    this.armR = new THREE.Group(); this.armR.position.set(0.3, 0.55, 0); this.torso.add(this.armR);
    m(new THREE.BoxGeometry(0.12, 0.46, 0.13), shirt, 0, -0.23, 0, this.armR);

    this.legL = new THREE.Group(); this.legL.position.set(-0.12, 0.9, 0); g.add(this.legL);
    m(new THREE.BoxGeometry(0.18, 0.84, 0.2), pants, 0, -0.42, 0, this.legL);
    this.legR = new THREE.Group(); this.legR.position.set(0.12, 0.9, 0); g.add(this.legR);
    m(new THREE.BoxGeometry(0.18, 0.84, 0.2), pants, 0, -0.42, 0, this.legR);
  }

  get alive() { return !this.downed; }

  damage(amount) {
    if (this.downed) return;
    this.hp = Math.max(0, this.hp - amount);
    if (this.hp <= 0) { this.downed = true; this.downT = 0; }
  }

  // Held up once: hand over the cash, then run away in panic.
  rob(amount = 0) {
    if (this.robbed || !this.alive) return 'flee';
    this.robbed = true;
    this.cash = Math.max(0, this.cash - amount);
    this.flee = 4.5;
    return 'flee';
  }

  _pickTarget() {
    const r = this.rect;
    const t = Math.random();
    if (t < 0.3) return new THREE.Vector3(r.x0 + Math.random() * (r.x1 - r.x0), 0, r.z0);
    if (t < 0.6) return new THREE.Vector3(r.x0 + Math.random() * (r.x1 - r.x0), 0, r.z1);
    if (t < 0.8) return new THREE.Vector3(r.x0, 0, r.z0 + Math.random() * (r.z1 - r.z0));
    return new THREE.Vector3(r.x1, 0, r.z0 + Math.random() * (r.z1 - r.z0));
  }

  update(dt, playerPos) {
    if (this.downed) {
      // stay collapsed on the ground — "卡死" until the world resets
      this.downT += dt;
      const t = Math.min(1, this.downT * 3.5);
      this.torso.rotation.x = -t * 1.45;
      this.head.rotation.x = -t * 0.3;
      this.group.position.y = -t * 0.32;
      return;
    }
    // Witnessing a crime: stand still, turn to the scene, phone to the ear.
    // The visible bubble is attached by ReportSystem and animated there.
    if (this.report > 0) {
      this.yaw += normalizeAngle(this.reportFacing - this.yaw) * Math.min(1, dt * 8);
      this.legL.rotation.x = 0; this.legR.rotation.x = 0;
      this.armL.rotation.x = -0.15;
      this.armR.rotation.x = -2.2;                 // raised hand against the ear
      this.group.position.copy(this.position);
      this.group.rotation.y = this.yaw;
      return;
    }

    const distPlayer = Math.hypot(playerPos.x - this.position.x, playerPos.z - this.position.z);
    if (distPlayer < 6) this.flee = Math.max(this.flee, 0.8);
    this.flee = Math.max(0, this.flee - dt * 0.5);

    let target = this.target;
    let spd = this.speed;
    if (this.flee > 0) {
      // run away from player
      const dx = this.position.x - playerPos.x, dz = this.position.z - playerPos.z;
      const l = Math.hypot(dx, dz) || 1;
      target = new THREE.Vector3(this.position.x + (dx / l) * 8, 0, this.position.z + (dz / l) * 8);
      spd = 4.4;
    }

    const dx = target.x - this.position.x;
    const dz = target.z - this.position.z;
    const d = Math.hypot(dx, dz);
    if (d < 1.2) { this.target = this._pickTarget(); return; }

    const nx = dx / d, nz = dz / d;
    this.position.x += nx * spd * dt;
    this.position.z += nz * spd * dt;
    const desiredYaw = Math.atan2(nx, nz);
    let diff = normalizeAngle(desiredYaw - this.yaw);
    this.yaw += diff * Math.min(1, dt * 7);

    this.phase += dt * (spd > 3 ? 14 : 7);
    const s = Math.sin(this.phase);
    this.legL.rotation.x = s * 0.6;
    this.legR.rotation.x = -s * 0.6;
    this.armL.rotation.x = -s * 0.5;
    this.armR.rotation.x = s * 0.5;

    this.group.position.copy(this.position);
    this.group.rotation.y = this.yaw;
  }
}
