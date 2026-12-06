// 交通 AI（车辆沿道路网格行驶）+ 在人行道游荡的行人。
import * as THREE from 'three';
import { Car } from './car.js';

const AI_COLORS = [0x2e8b7a, 0x8a8f99, 0x24304a, 0xb8860b, 0x6a2c70, 0xd0d0d0, 0x34495e, 0xc0392b, 0x2f6d3a];

export class Traffic {
  constructor(scene, layout, colliders, cars, count = 10, spawnPos = null, extraRects = [], shenzhenRects = []) {
    this.scene = scene;
    this.layout = layout;
    this.colliders = colliders;
    this.cars = cars;      // 共享列表（也包括玩家拥有的车）
    this.lines = layout.roadLines;
    this.spawnPos = spawnPos || { x: 0, z: 0 };
    this.extraRects = extraRects;      // 山后城街区：独立于深圳分配，避免相互稀释人气
    this.shenzhenRects = shenzhenRects; // 深圳市中心街区：单独一批行人，新城也有人走动
    this.vehicles = [];
    this.peds = [];

    const lane = layout.roadW * 0.25; // 车道偏移
    for (let n = 0; n < count; n++) {
      this._spawnCar(lane, n, AI_COLORS);
    }
    this._spawnPeds();
  }

  _spawnCar(lane, n, colors) {
    // 选一条道路线和行驶方向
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
    // 不要生成在玩家起点上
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
    // 填充人行道：大多数行人聚集在玩家出生点
    // 附近，其余散布在整个 27×27 网格中。
    const rects = this.layout.blockRects;
    if (!rects.length) return;
    const origin = this.spawnPos;
    const byDistance = rects.slice().sort((a, b) =>
      Math.hypot(a.cx - origin.x, a.cz - origin.z) - Math.hypot(b.cx - origin.x, b.cz - origin.z));
    const near = byDistance.slice(0, Math.min(byDistance.length, 14));
    const far = byDistance.slice(near.length);

    const count = 150;
    for (let i = 0; i < count; i++) {
      const nearSpawn = i % 5 !== 0;              // 约 80% 集中在出生点附近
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
      // 不要把行人直接生成在玩家身上
      if (Math.hypot(p.x - origin.x, p.z - origin.z) < 8) {
        p.x = rect.cx; p.z = rect.cz;
      }
      this.peds.push(new Pedestrian(this.scene, this.colliders, p, { x0, x1, z0, z1 }));
    }

    // 卫星城区单独布置行人：按街区均匀散布，让塔楼/新城周边有人气。
    // 山后城与深圳各自独立配额，避免深圳街区并入后把山后城的行人稀释掉。
    this._spawnExtraPeds(this.extraRects, 60);
    this._spawnExtraPeds(this.shenzhenRects, 16);
  }

  // 在给定街区集合里布置一批行人（每个城区独立调用，互不摊薄）。
  _spawnExtraPeds(rects, count) {
    if (!rects || !rects.length) return;
    const pad = 3.2;
    for (let i = 0; i < count; i++) {
      const rect = rects[(i * 17 + 5) % rects.length];
      const x0 = rect.x0 - pad, x1 = rect.x1 + pad, z0 = rect.z0 - pad, z1 = rect.z1 + pad;
      const t = Math.random();
      let p;
      if (t < 0.25) p = new THREE.Vector3(x0 + Math.random() * (x1 - x0), 0, z0);
      else if (t < 0.5) p = new THREE.Vector3(x0 + Math.random() * (x1 - x0), 0, z1);
      else if (t < 0.75) p = new THREE.Vector3(x0, 0, z0 + Math.random() * (z1 - z0));
      else p = new THREE.Vector3(x1, 0, z0 + Math.random() * (z1 - z0));
      this.peds.push(new Pedestrian(this.scene, this.colliders, p, { x0, x1, z0, z1 }));
    }
  }

  // --------------------------------------------------------------- 更新
  update(dt, playerPos, playerCar) {
    const lane = this.layout.roadW * 0.25;
    const stopRadius = 7.5;

    for (const car of this.vehicles) {
      if (car.occupied) continue;
      const ai = car.ai;
      const fwdX = Math.sin(car.yaw), fwdZ = Math.cos(car.yaw);

      // ---- 沿路点行驶：沿直线前进，在路口转弯
      const line = ai.line;
      const lineIdx = this.lines.indexOf(line);

      // 密度检查：前方有车吗？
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

      // 朝车道目标转向
      let tgtX, tgtZ;
      const laneCenter = line + ai.laneOffset;
      if (ai.axis === 'x') {
        tgtX = car.position.x + ai.dir * 15;
        tgtZ = laneCenter;
      } else {
        tgtZ = car.position.z + (ai.dir > 0 ? 15 : -15);
        tgtX = laneCenter;
      }

      // 前瞻：只在路口稍作转向
      const desiredYaw = Math.atan2(tgtX - car.position.x, tgtZ - car.position.z);
      let diff = normalizeAngle(desiredYaw - car.yaw);
      car.aiSteer = THREE.MathUtils.clamp(-diff * 1.6, -0.7, 0.7);

      const speed = Math.abs(car.speed);
      if (blocked && speed < 0.5) car.throttle = 0;
      else car.throttle = blocked ? (speed > 4 ? -0.6 : 0) : 1;

      // 在路口可能转弯
      const nearIntersection = this.lines.some((l) => Math.abs(car.position.x - l) < 3 || Math.abs(car.position.z - l) < 3);
      if (nearIntersection && !car._turnCooldown && Math.random() < 0.6) {
        // 根据当前进度决定转向
        car._turnCooldown = 12;
      }
      if (car._turnCooldown > 0) car._turnCooldown -= dt;

      car.update(dt, DUMMY_INPUT, 0);

      // 路点推进 / 转向逻辑：靠近拐角的路口时切换轴
      this._maybeTurn(car, lane);
      this._clampToGrid(car);

      // 偏离太远时恢复
      if (Math.abs(car.position.x) > this.layout.half + 30 || Math.abs(car.position.z) > this.layout.half + 30) {
        this._respawnAI(car, lane);
      }
    }

    for (const ped of this.peds) ped.update(dt, playerPos);
  }

  _maybeTurn(car, lane) {
    const ai = car.ai;
    const pos = car.position;
    // 找前方最近的道路交点
    const fwdX = Math.sin(car.yaw), fwdZ = Math.cos(car.yaw);
    let best = null, bestD = 1e9;
    for (const l of this.lines) {
      // 沿某轴行驶时的交点
      const ix = ai.axis === 'x' ? 0 : l;
      const iz = ai.axis === 'x' ? l : 0;
      const along = ai.axis === 'x' ? (l - pos.x) * ai.dir : (l - pos.z) * (ai.dir > 0 ? 1 : -1);
      if (along > 1 && along < 40 && along < bestD) { bestD = along; best = l; }
    }
    if (best === null) return;
    // 是否已经正好在交点上？
    const targetCoord = ai.axis === 'x' ? pos.x : pos.z;
    const dist = Math.abs(best - targetCoord);
    if (dist > 2.2) return;

    // 随机转弯概率，避免立刻再转回去
    car._sinceTurn = (car._sinceTurn || 0) + 1 / 60;
    if (car._sinceTurn < 4) return;
    if (Math.random() > 0.28) return;
    // 转 90 度
    const chooseRight = Math.random() < 0.5;
    const newAxis = ai.axis === 'x' ? 'z' : 'x';
    let newDir;
    if (ai.axis === 'x') newDir = chooseRight ? (ai.dir > 0 ? -1 : 1) : (ai.dir > 0 ? 1 : -1);
    else newDir = chooseRight ? (ai.dir > 0 ? 1 : -1) : (ai.dir > 0 ? -1 : 1);
    // 在这个布局里两个轴的正向都是坐标增大。
    // 从 +x 朝向右转意味着朝 -z，以此类推。保持简单：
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

  // 防止 AI 车开出网格（最近道路线很重要）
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

// ------------------------------------------------------------------ 行人
export class Pedestrian {
  constructor(scene, colliders, start, rect, id = null) {
    this.colliders = colliders;
    this.rect = rect;
    this.id = id || `ped-${Math.random().toString(36).slice(2, 9)}`;
    this.name = '路人';
    this.role = '路人';
    this.lines = [];
    this.position = start.clone();
    this.speed = 1.1 + Math.random() * 0.5;
    this.phase = Math.random() * 10;
    this.yaw = Math.random() * Math.PI * 2;
    this.flee = 0;
    this.groups = [];
    // 生命 / 击倒 — 被射中的行人会倒地并停止移动
    this.hp = 100;
    this.maxHp = 100;
    this.downed = false;
    this.downT = 0;
    // 抢劫：身上带少量现金，可被抢一次
    this.cash = 15 + Math.floor(Math.random() * 95);
    this.robbed = false;
    // 目击犯罪：停下、面向现场、把手机举到耳边
    this.report = 0;
    this.reportFacing = 0;
    this.reportMarker = null;
    // AI 意图与抢劫玩家状态
    this.aiMood = '平静';
    this.aiIntent = 'patrol';
    this.mugging = 0;
    this.mugCooldown = 6 + Math.random() * 8;
    this.wanted = 0;
    this.arrested = false;
    // 绑架：被挟持后跟随玩家行走；灭口后倒地不起。
    this.kidnapped = false;
    this.silenced = false;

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

  // 被抢一次：交出现金，然后惊慌逃走。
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
      // 保持倒地状态 — 「卡死」直到世界重置
      this.downT += dt;
      const t = Math.min(1, this.downT * 3.5);
      this.torso.rotation.x = -t * 1.45;
      this.head.rotation.x = -t * 0.3;
      this.group.position.y = -t * 0.32;
      return;
    }
    // 被绑架：作为人质紧跟玩家身后约 1.7 米，不再自主巡逻或逃跑。
    if (this.kidnapped) {
      const dx = playerPos.x - this.position.x, dz = playerPos.z - this.position.z;
      const d = Math.hypot(dx, dz);
      if (d > 1.7) {
        const nx = dx / d, nz = dz / d;
        const stop = Math.min(this.speed * 3.4, (d - 1.7) / Math.max(dt, 0.001));
        this.position.x += nx * stop * dt;
        this.position.z += nz * stop * dt;
        this.yaw += normalizeAngle(Math.atan2(nx, nz) - this.yaw) * Math.min(1, dt * 9);
        this.phase += dt * 15;
        const s = Math.sin(this.phase);
        this.legL.rotation.x = s * 0.7; this.legR.rotation.x = -s * 0.7;
        this.armL.rotation.x = -s * 0.5; this.armR.rotation.x = s * 0.5;
      } else {
        this.legL.rotation.x *= 0.8; this.legR.rotation.x *= 0.8;
        this.yaw += normalizeAngle(Math.atan2(dx, dz) - this.yaw) * Math.min(1, dt * 6);
      }
      this.group.position.copy(this.position);
      this.group.rotation.y = this.yaw;
      return;
    }
    // 目击犯罪：站定、转向现场、手机贴耳。
    // 可见气泡由 ReportSystem 挂载并在那里做动画。
    if (this.report > 0) {
      this.yaw += normalizeAngle(this.reportFacing - this.yaw) * Math.min(1, dt * 8);
      this.legL.rotation.x = 0; this.legR.rotation.x = 0;
      this.armL.rotation.x = -0.15;
      this.armR.rotation.x = -2.2;                 // 举起到耳边的手
      this.group.position.copy(this.position);
      this.group.rotation.y = this.yaw;
      return;
    }

    const distPlayer = Math.hypot(playerPos.x - this.position.x, playerPos.z - this.position.z);
    this.mugCooldown = Math.max(0, this.mugCooldown - dt);

    // AI 抢劫 / 绑架玩家：贴近 → 实施犯罪 → 逃跑（由主循环触发 mugging）
    const muggingAI = (this.aiIntent === 'rob' || this.aiIntent === 'kidnap') && this.mugCooldown <= 0 && distPlayer < 32;
    if (this.mugging > 0 || (muggingAI && distPlayer <= 2.0)) {
      this.mugging = Math.max(0, this.mugging - dt);
      this.yaw += normalizeAngle(Math.atan2(playerPos.x - this.position.x, playerPos.z - this.position.z) - this.yaw) * Math.min(1, dt * 10);
      this.armR.rotation.x = -1.6;
      this.armL.rotation.x = -0.4;
      this.legL.rotation.x = 0; this.legR.rotation.x = 0;
      this.group.position.copy(this.position);
      this.group.rotation.y = this.yaw;
      return;
    }
    if (muggingAI && distPlayer > 2.0) {
      const dx = playerPos.x - this.position.x, dz = playerPos.z - this.position.z;
      const l = distPlayer || 1;
      const nx = dx / l, nz = dz / l;
      this.position.x += nx * this.speed * 2.0 * dt;
      this.position.z += nz * this.speed * 2.0 * dt;
      this.yaw += normalizeAngle(Math.atan2(nx, nz) - this.yaw) * Math.min(1, dt * 8);
      this.phase += dt * 14;
      const s = Math.sin(this.phase);
      this.legL.rotation.x = s * 0.75; this.legR.rotation.x = -s * 0.75;
      this.armL.rotation.x = -s * 0.6; this.armR.rotation.x = s * 0.6;
      this.group.position.copy(this.position);
      this.group.rotation.y = this.yaw;
      return;
    }

    if (distPlayer < 6) this.flee = Math.max(this.flee, 0.8);
    this.flee = Math.max(0, this.flee - dt * 0.5);

    let target = this.target;
    let spd = this.speed;
    if (this.flee > 0) {
      // 远离玩家跑开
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
