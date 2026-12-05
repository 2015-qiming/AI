// 警车追捕：通缉时生成的巡逻车，追击并撞击玩家
// （步行或驾车均可），热度消退后撤离。
import * as THREE from 'three';
import { Car } from './car.js';

const BODY_COLOR = 0xe8ecf2;
const DUMMY_INPUT = { isDown: () => false, pressed: () => false, mouseDown: false };
const MAX_UNITS = 5;

export class PoliceSystem {
  constructor(scene, layout, colliders, cars, opts = {}) {
    this.scene = scene;
    this.layout = layout;
    this.colliders = colliders;
    this.cars = cars;              // 共享列表，让车灯 / 射击 / 小地图都能看到警车
    this.units = [];               // { car, life, ramCd, phase, leaving, leaveT }
    this.onToast = opts.onToast || (() => {});
    this.onRam = opts.onRam || (() => {});
    this.spawnCooldown = 0;
    this._v = new THREE.Vector3();
    // 出勤：把单位派往报警地点，但不把报警人
    // 变成嫌疑人（玩家拨打 911 时使用）
    this.calloutPos = null;
    this.calloutT = 0;
    // 警察局：巡逻车从车库出发，追捕结束后返回。
    // 未提供警局时回退到旧的道路生成方式。
    this.station = opts.station || null;
  }

  get count() { return this.units.length; }

  // 派一辆巡逻车在 `duration` 秒内前往 pos。不需要通缉星级。
  callout(pos, duration = 26) {
    this.calloutPos = pos.clone();
    this.calloutT = duration;
  }

  // 缩短生成延迟，让报警后支援立即到达。
  setAlert() {
    this.spawnCooldown = 0;
  }

  // 出勤点：优先选警局车库的空车位，让警车真正
  // 从警察局总部开向案发地。若警局太远 / 车位占满，
  // 则回退到目标附近的道路。
  _spawnSpot(target) {
    if (this.station && this.station.exits) {
      const active = this.units.filter((u) => !u.leaving).map((u) => u.car.position);
      const free = this.station.exits.filter((e) => {
        if (active.some((p) => Math.hypot(p.x - e.x, p.z - e.z) < 7)) return false;
        return !this.colliders.some((c) =>
          e.x > c.x0 - 1.6 && e.x < c.x1 + 1.6 && e.z > c.z0 - 1.6 && e.z < c.z1 + 1.6);
      });
      if (free.length) {
        // 在出生点周边，警局是常规出勤基地。如果
        // 嫌疑人在地图另一端，则回退到其附近的道路，
        // 免得支援要横穿半张地图。
        const hqDist = Math.hypot(this.station.cx - target.x, this.station.cz - target.z);
        if (hqDist < 700) return free[Math.floor(Math.random() * free.length)];
      }
    }
    return this._roadSpot(target);
  }

  // 选一段距离适中的道路，让车从远处「驶来」，
  // 而不是直接出现在玩家眼前。
  // 枚举玩家周围每条车道上的候选点并随机挑一个 —
  // 比在密集网格上拒绝采样可靠得多。
  _roadSpot(target) {
    const lines = this.layout.roadLines;
    const lane = this.layout.roadW * 0.25;
    const candidates = [];
    for (const axis of ['x', 'z']) {
      for (const line of lines) {
        for (const dir of [1, -1]) {
          const offset = dir > 0 ? lane : -lane;
          const along = axis === 'x' ? target.x : target.z;
          const yaw = axis === 'x'
            ? (dir > 0 ? Math.PI / 2 : -Math.PI / 2)
            : (dir > 0 ? 0 : Math.PI);
          for (const delta of [50, 65, 80, 95]) {
            const x = axis === 'x' ? along + dir * delta : line + offset;
            const z = axis === 'z' ? along + dir * delta : line + offset;
            const d = Math.hypot(x - target.x, z - target.z);
            if (d < 45 || d > 110) continue;
            candidates.push({ x, z, yaw });
          }
        }
      }
    }
    // 打乱顺序，让连续出勤来自不同方向
    for (let i = candidates.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
    }
    for (const c of candidates) {
      if (Math.abs(c.x) > this.layout.half - 10 || Math.abs(c.z) > this.layout.half - 10) continue;
      let blocked = false;
      for (const col of this.colliders) {
        if (c.x > col.x0 - 3 && c.x < col.x1 + 3 && c.z > col.z0 - 3 && c.z < col.z1 + 3) {
          blocked = true; break;
        }
      }
      if (!blocked) return c;
    }
    return null;
  }

  _makeCar(spot) {
    const car = new Car(this.scene, {
      x: spot.x, z: spot.z, yaw: spot.yaw, color: BODY_COLOR,
      colliders: this.colliders, maxSpeed: 31, accel: 22,
    });
    car.isPolice = true;
    car.isAI = true;
    car.ai = { targetHeading: spot.yaw, stop: false };
    this._dress(car);
    this.cars.push(car);
    return car;
  }

  // 在基础 Car 模型上添加黑白涂装细节和车顶警灯。
  // 构造后添加的盒体不会合并，这没关系：
  // 警车最多五辆。
  _dress(car) {
    const g = car.group;
    const dark = new THREE.MeshStandardMaterial({ color: 0x151a24, roughness: 0.55, metalness: 0.45 });
    const box = (w, h, d, mat, x, y, z, parent = g) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      m.castShadow = true;
      parent.add(m);
      return m;
    };
    // 白色车身上的深色门板 + 引擎盖条纹
    box(2.04, 0.30, 2.0, dark, 0, 0.74, -0.15);
    box(1.7, 0.04, 0.9, dark, 0, 0.895, 1.75);
    // 车顶警灯条
    const bar = new THREE.Group();
    bar.position.set(0, 1.52, -0.15);
    g.add(bar);
    box(1.5, 0.07, 0.3, dark, 0, 0, 0, bar);
    const redMat = new THREE.MeshStandardMaterial({ color: 0x7a0d18, emissive: 0xff1030, emissiveIntensity: 3 });
    const blueMat = new THREE.MeshStandardMaterial({ color: 0x0d247a, emissive: 0x2060ff, emissiveIntensity: 0.15 });
    const red = box(0.66, 0.18, 0.28, redMat, -0.37, 0.13, 0, bar);
    const blue = box(0.66, 0.18, 0.28, blueMat, 0.37, 0.13, 0, bar);
    const light = new THREE.PointLight(0xff2040, 18, 22, 2);
    light.position.set(0, 1.95, 0);
    g.add(light);
    car.policeLights = { red, blue, redMat, blueMat, light };
  }

  // 让现有单位淡出：切到「撤离」状态，开走几秒后
  // 移除。避免最后一颗通缉星消退时警车瞬间消失。
  // 最后一颗通缉星消退时。
  _retire(u) {
    if (u.leaving) return;
    u.leaving = true;
    u.leaveT = 0;
  }

  // 抓到嫌疑人 / 报警处理完毕：所有单位返回警局，
  // 而不是原地消失。
  sendAllHome() {
    for (const u of this.units) this._retire(u);
  }

  _remove(u) {
    const idx = this.units.indexOf(u);
    if (idx >= 0) this.units.splice(idx, 1);
    this.scene.remove(u.car.group);
    const ci = this.cars.indexOf(u.car);
    if (ci >= 0) this.cars.splice(ci, 1);
  }

  clear() {
    for (const u of this.units.slice()) this._remove(u);
    this.spawnCooldown = 0;
    this.calloutPos = null;
    this.calloutT = 0;
  }

  // targetPos = 玩家位置（驾车时是玩家的车）。
  // 没有通缉时，911 报警会覆盖目标。
  update(dt, targetPos, wanted, targetIsPlayer = true) {
    // 追捕 NPC 嫌疑人时不撞击受害玩家（玩家常在嫌疑人旁边）。
    this.targetIsPlayer = targetIsPlayer !== false;
    this.calloutT = Math.max(0, this.calloutT - dt);
    const onCallout = this.calloutT > 0 && this.calloutPos;
    const goal = onCallout && wanted <= 0 ? this.calloutPos : targetPos;
    const desired = wanted > 0
      ? Math.min(MAX_UNITS, Math.max(1, Math.ceil(wanted)))
      : (onCallout ? 1 : 0);
    this.spawnCooldown -= dt;

    // 逐步生成，让高通缉星级在几秒内逐渐凑齐
    if (desired > this.units.length && this.spawnCooldown <= 0) {
      const spot = this._spawnSpot(goal);
      if (spot) {
        const car = this._makeCar(spot);
        this.units.push({ car, life: 0, ramCd: 0, phase: Math.random() * 6, leaving: false, leaveT: 0 });
        this.spawnCooldown = 1.3;
        this.onToast(desired >= 3 ? '警方大规模出动！' : '警方已出动', 'bad');
      } else {
        this.spawnCooldown = 0.4;
      }
    }
    // 星比车多？让最早的多余单位撤离
    if (desired < this.units.length) {
      const active = this.units.filter((u) => !u.leaving);
      for (let i = 0; i < active.length - desired; i++) this._retire(active[i]);
    }

    for (const u of this.units.slice()) {
      const car = u.car;
      u.life += dt;
      u.ramCd = Math.max(0, u.ramCd - dt);
      if (u.leaving) u.leaveT += dt;

      // 撤离的单位开回警察局，而不是原地消失。
      // 没有警局时，仍像以前一样远离嫌疑人。
      const home = this.station?.returnSpot || null;
      const returningHome = u.leaving && home;
      const goalPos = returningHome ? home : goal;
      const tx = goalPos.x, tz = goalPos.z;
      const rawDx = tx - car.position.x, rawDz = tz - car.position.z;
      const dist = Math.hypot(rawDx, rawDz) || 1;
      const away = u.leaving && !home;
      const dx = away ? -rawDx : rawDx;
      const dz = away ? -rawDz : rawDz;
      const desiredYaw = Math.atan2(dx, dz);
      const diff = normalizeAngle(desiredYaw - car.yaw);
      // 车头方向是 (sin yaw, cos yaw)；正转向是左转（朝 +Z
      // 时转向 +X）。直接朝目标转向对应这里的 +diff。
      car.aiSteer = THREE.MathUtils.clamp(diff * 2.2, -0.8, 0.8);
      const speed = Math.abs(car.speed);
      // 提前刹车，才能真正停进车位而不是绕着它转圈。
      const parkedAtHQ = returningHome && dist < 24;
      car.throttle = parkedAtHQ ? 0 : ((u.leaving || dist > 6 || speed < 10) ? 1 : 0);
      car.brake = parkedAtHQ ? 1 : 0;
      car.handbrake = false;
      car.update(dt, DUMMY_INPUT, 0);

      // 红蓝闪烁警灯
      u.phase += dt * 9;
      const redOn = Math.sin(u.phase) > 0;
      const pl = car.policeLights;
      pl.redMat.emissiveIntensity = redOn ? 3.2 : 0.12;
      pl.blueMat.emissiveIntensity = redOn ? 0.12 : 3.2;
      pl.light.color.setHex(redOn ? 0xff2040 : 0x2060ff);
      pl.light.intensity = (u.leaving ? 6 : 20);

      // 近距离且高速时撞击目标；仅当目标是玩家时才扣血。
      if (this.targetIsPlayer && wanted > 0 && !u.leaving && dist < 2.9 && speed > 4 && u.ramCd <= 0) {
        u.ramCd = 1.3;
        this.onRam(rawDx / dist, rawDz / dist, speed);
      }

      // 移除条件：在勤单位可以追很远；
      // 撤离单位到达警局车库后移除。
      const tooFar = !u.leaving && dist > 900;
      const arrivedHome = returningHome && dist < 20;
      const leftWithoutHome = u.leaving && !home && u.leaveT > 4;
      const homeTimeout = returningHome && u.leaveT > 8;
      if (arrivedHome || leftWithoutHome || homeTimeout || tooFar || (u.life > 210 && !u.leaving)) {
        this._remove(u);
      }
    }
  }
}

function normalizeAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}
