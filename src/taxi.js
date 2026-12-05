// 出租车系统，两种玩法共用同一批车辆：
//
// 1) 自己开车拉客赚钱：路边 AI 乘客招手 → 停车按 E 接客 → 自己驾驶，
//    计价器按真实里程累加 → 到目的地停稳按 E 收款。
// 2) 玩家坐出租（AI 司机）：路边按 E 叫车 → 选目的地 → 最近空闲出租车
//    自动驾驶过来 → 按 F 上车 → AI 司机沿道路图送客 → 到站按 F 下车付费。
//
// 出租车复用 Car 的驾驶物理。AI 司机用 nav 的道路图寻路，逐点转向行驶。
import * as THREE from 'three';
import { Car } from './car.js';

export const FARE = {
  base: 4,          // 起步价（美元）
  perKm: 2.4,       // 每公里
};

const DUMMY_INPUT = {
  axisX: 0, axisY: 0,
  isDown: () => false, pressed: () => false, tap: () => false,
};

const NAMES = [
  '林晓', '陈宇航', '阿杰', '梅子', '阿豪', '小雪', '志强', '安妮',
  '李航', '文静', '大山', '琪琪', '老周', '阿敏', '子墨', '婷婷',
];
const CHATS = [
  '师傅，赶时间，走快一点。', '这城市晚上真漂亮。', '前面路口右转就好。',
  '我每天都坐出租车通勤。', '听说山后城夜景不错。', '到地方我叫你。',
  '刚下班，累死了。', '你这车挺新的。', '别超速啊，安全第一。',
];
const DRIVER_CHATS = [
  '坐稳了，我走主干道。', '前面修路，绕一下。', '这个点路况还行。',
  '空调够不够冷？', '快到了，我找个地方停。', '安全送到，放心。',
];

// 悬浮名牌：画布写中文 + 目的地，避免依赖外部字体。
function makeLabel(text, sub) {
  const canvas = document.createElement('canvas');
  canvas.width = 448; canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'rgba(8,16,26,0.88)';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = '#ffd166';
  ctx.lineWidth = 6;
  ctx.strokeRect(4, 4, canvas.width - 8, canvas.height - 8);
  ctx.fillStyle = '#fff5d6';
  ctx.font = 'bold 46px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(text, canvas.width / 2, 54);
  ctx.fillStyle = '#8fe6ff';
  ctx.font = '32px sans-serif';
  ctx.fillText(sub, canvas.width / 2, 102);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }));
  sprite.scale.set(7.2, 2.1, 1);
  return sprite;
}

// 出租车顶灯
function addRoofSign(car) {
  const g = new THREE.Group();
  const dark = new THREE.MeshStandardMaterial({ color: 0x14171c, roughness: 0.5, metalness: 0.5 });
  const glow = new THREE.MeshBasicMaterial({ color: 0xffd166 });
  const base = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.14, 0.5), dark);
  base.position.y = 1.52;
  g.add(base);
  const sign = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.38, 0.46), glow);
  sign.position.y = 1.78;
  g.add(sign);
  car.group.add(g);
  return sign;
}

// AI 司机：只在接单/载客时显示，坐在左驾驶位
function addDriver(car) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.2, 0.42, 4, 8),
    new THREE.MeshStandardMaterial({ color: 0x2f6f9e, roughness: 0.85 })
  );
  body.position.set(-0.42, 1.12, 0.1);
  g.add(body);
  const head = new THREE.Mesh(
    new THREE.SphereGeometry(0.17, 10, 8),
    new THREE.MeshStandardMaterial({ color: 0xe8c9a8, roughness: 0.9 })
  );
  head.position.set(-0.42, 1.56, 0.1);
  g.add(head);
  g.visible = false;
  car.group.add(g);
  return g;
}

// 路边乘客：胶囊身体 + 头 + 招手手臂 + 脚下光环 + 悬浮名牌。
function buildCustomer(scene, def, rand) {
  const group = new THREE.Group();
  group.position.set(def.x, 0, def.z);
  scene.add(group);
  const shirt = [0xff9f6e, 0x7ee0c0, 0xffd166, 0xc79cff, 0x8ec5ff, 0xff8fb1][Math.floor(rand() * 6)];
  const body = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.28, 0.55, 5, 10),
    new THREE.MeshStandardMaterial({ color: shirt, roughness: 0.8 })
  );
  body.position.y = 0.92;
  body.castShadow = true;
  group.add(body);
  const head = new THREE.Mesh(
    new THREE.SphereGeometry(0.22, 10, 8),
    new THREE.MeshStandardMaterial({ color: 0xe8c9a8, roughness: 0.9 })
  );
  head.position.y = 1.58;
  group.add(head);
  const arm = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.075, 0.4, 4, 8),
    new THREE.MeshStandardMaterial({ color: shirt, roughness: 0.85 })
  );
  arm.position.set(0.34, 1.24, 0);
  arm.rotation.z = -0.55;
  group.add(arm);
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(0.85, 0.07, 8, 24),
    new THREE.MeshBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.85 })
  );
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.06;
  group.add(ring);
  const label = makeLabel(`乘客 · ${def.name}`, `→ ${def.destination.name}`);
  label.position.y = 2.5;
  group.add(label);
  return { group, body, head, arm, ring, label };
}

// 丢掉位于直线上的途经点，避免 AI 司机在路口抖动
function smoothPath(pts) {
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (i > 0 && i < pts.length - 1) {
      const a = pts[i - 1], b = pts[i + 1];
      const v1 = { x: p.x - a.x, z: p.z - a.z };
      const v2 = { x: b.x - p.x, z: b.z - p.z };
      const l1 = Math.hypot(v1.x, v1.z), l2 = Math.hypot(v2.x, v2.z);
      if (l1 > 0.01 && l2 > 0.01) {
        const cross = Math.abs(v1.x * v2.z - v1.z * v2.x) / (l1 * l2);
        if (cross < 0.015 && (v1.x * v2.x + v1.z * v2.z) > 0) continue;
      }
    }
    out.push(p);
  }
  return out;
}

const dist2D = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

// ------------------------------------------------------------------ 出租车系统
export class TaxiSystem {
  constructor(scene, opts = {}) {
    this.scene = scene;
    this.rand = opts.rand || Math.random;
    this.getBalance = opts.getBalance || (() => 0);
    this.addCash = opts.addCash || (() => {});
    this.onMessage = opts.onMessage || (() => {});
    this.onNavigate = opts.onNavigate || (() => {}); // 接客后自动规划导航

    this.nav = opts.nav || null;                     // 道路图（用于 AI 司机寻路）
    this.taxis = [];
    this.customers = [];
    this.activeFare = null;                          // 玩家自己开车拉客的行程
    this.activeRide = null;                          // 玩家坐车（AI 司机）的行程
    this.spots = [];
    this.destinations = [];
    this.trips = 0;
    this.earned = 0;
    this.totalKm = 0;
    this.rideTrips = 0;
    this.spent = 0;
    this.rideKm = 0;
    this.respawns = [];
  }

  setNavigation(nav) { this.nav = nav || null; return this; }

  setDestinations(list) {
    this.destinations = (list || []).filter((p) => Number.isFinite(p.x) && Number.isFinite(p.z));
    return this;
  }

  setSpots(list) {
    this.spots = (list || []).filter((p) => Number.isFinite(p.x) && Number.isFinite(p.z));
    return this;
  }

  // 生成出租车（同时返回车辆，便于 main.js 加入 cars 数组）
  spawnTaxis(defs, colliders = []) {
    const made = [];
    for (const def of defs) {
      const car = new Car(this.scene, {
        x: def.x, z: def.z, yaw: def.yaw || 0, color: 0xf5c518,
        colliders, maxSpeed: 42, accel: 16,
      });
      car.roofSign = addRoofSign(car);
      car.driver = addDriver(car);
      car.isTaxi = true;
      car.name = 'TAXI · 出租车';
      this.taxis.push(car);
      made.push(car);
    }
    return made;
  }

  // 生成路边招手的 AI 乘客
  spawnCustomers(count = 8) {
    for (let i = 0; i < count; i++) this._spawnOne(i);
    return this.customers;
  }

  _spawnOne(seedOffset = 0) {
    if (!this.spots.length || !this.destinations.length) return null;
    const spot = this.spots[Math.floor(this.rand() * this.spots.length)];
    const dest = this.destinations[Math.floor(this.rand() * this.destinations.length)];
    // 不生成离目的地太近的乘客（否则一接客就到站）
    if (Math.hypot(spot.x - dest.x, spot.z - dest.z) < 180) return null;
    const def = {
      name: NAMES[(seedOffset + Math.floor(this.rand() * NAMES.length)) % NAMES.length],
      destination: dest,
      x: spot.x, z: spot.z,
    };
    const visual = buildCustomer(this.scene, def, this.rand);
    const customer = {
      id: `C${String(this.customers.length + 1).padStart(2, '0')}`,
      ...def, ...visual,
      served: false, inTaxi: false, phase: this.rand() * Math.PI * 2,
      chat: CHATS[Math.floor(this.rand() * CHATS.length)],
    };
    this.customers.push(customer);
    return customer;
  }

  customerNear(pos, range = 9) {
    let best = null, bd = range;
    for (const c of this.customers) {
      if (c.served || c.inTaxi) continue;
      const d = Math.hypot(pos.x - c.x, pos.z - c.z);
      if (d < bd) { bd = d; best = c; }
    }
    return best;
  }

  // 乘客目的地是否已在附近（默认 22 米内可停车下客）
  atDestination(pos, range = 22) {
    const fare = this.activeFare;
    if (!fare) return false;
    return Math.hypot(pos.x - fare.customer.destination.x, pos.z - fare.customer.destination.z) <= range;
  }

  // 接客：必须停车、乘客未被接走、出租车上没有其它乘客
  pickup(taxi, customer) {
    if (!taxi || !taxi.isTaxi) return { ok: false, reason: '不是出租车' };
    if (this.activeFare) return { ok: false, reason: '车上已有乘客 · 先送到目的地' };
    if (!customer || customer.served || customer.inTaxi) return { ok: false, reason: '乘客已经离开' };
    if (Math.abs(taxi.speed || 0) > 3) return { ok: false, reason: '请先停车再接客' };
    if (Math.hypot(taxi.position.x - customer.x, taxi.position.z - customer.z) > 12) {
      return { ok: false, reason: '离乘客太远' };
    }
    customer.inTaxi = true;
    customer.group.visible = false;
    this.activeFare = {
      taxi, customer,
      start: taxi.position.clone(), last: taxi.position.clone(),
      distanceKm: 0, fare: FARE.base, elapsed: 0, nextChat: 8 + this.rand() * 6,
    };
    this.onNavigate(customer.destination);
    this.onMessage(`已接客 ${customer.name} · 目的地「${customer.destination.name}」· 起步价 $${FARE.base} · 已自动导航`);
    return { ok: true, customer, destination: customer.destination, fare: FARE.base };
  }

  // 送达收款：必须停在目的地附近
  dropoff(taxi) {
    const fare = this.activeFare;
    if (!fare || !taxi || fare.taxi !== taxi) return { ok: false, reason: '车上没有乘客' };
    if (Math.abs(taxi.speed || 0) > 3) return { ok: false, reason: '请先停稳再下客' };
    const dest = fare.customer.destination;
    const dist = Math.hypot(taxi.position.x - dest.x, taxi.position.z - dest.z);
    if (dist > 22) {
      return { ok: false, reason: `距离目的地还有 ${Math.round(dist)} 米` };
    }
    // 出租车计价器向上取整到整美元（真实计价器同理）
    const amount = Math.ceil(fare.fare);
    this.addCash(amount);
    this.trips++;
    this.earned += amount;
    this.totalKm += fare.distanceKm;
    fare.customer.served = true;
    fare.customer.inTaxi = false;
    this.scene.remove(fare.customer.group);
    this.activeFare = null;
    this.respawns.push(6 + this.rand() * 6);
    this.onMessage(`送达 ${fare.customer.name} · ${fare.distanceKm.toFixed(2)} km · 收入 $${amount} · 谢谢惠顾`);
    return {
      ok: true, amount, distanceKm: fare.distanceKm,
      base: FARE.base, distanceFare: fare.fare - FARE.base,
      customer: fare.customer.name, destination: dest.name,
      earned: this.earned, trips: this.trips,
    };
  }

  // 中途放弃（被捕等）：不收款，乘客离开
  cancelFare(reason = '行程取消') {
    const fare = this.activeFare;
    if (!fare) return false;
    fare.customer.inTaxi = false;
    this.scene.remove(fare.customer.group);
    this.activeFare = null;
    this.respawns.push(5 + this.rand() * 5);
    this.onMessage(`${reason} · ${fare.customer.name} 已下车（未收款）`);
    return true;
  }

  // ------------------------------------------------------------ 玩家坐出租（AI 司机）
  // 用道路图规划从 from 到 to 的行驶路线；没有道路图时退化为直线。
  _planRoute(from, to) {
    if (this.nav && this.nav.nearestNode && this.nav.findPath && this.nav.nodes) {
      const s = this.nav.nearestNode(from);
      const e = this.nav.nearestNode(to);
      const keys = s && e ? this.nav.findPath(s.key, e.key) : null;
      if (keys && keys.length) {
        const pts = keys.map((k) => {
          const n = this.nav.nodes.get(k);
          return { x: n.x, z: n.z };
        });
        return smoothPath([{ x: from.x, z: from.z }, ...pts, { x: to.x, z: to.z }]);
      }
    }
    return [{ x: from.x, z: from.z }, { x: to.x, z: to.z }];
  }

  // 叫车：派最近的空闲出租车来接，AI 司机开始自动驾驶
  callTaxi(pos, destination) {
    if (!destination || !Number.isFinite(destination.x) || !Number.isFinite(destination.z)) {
      return { ok: false, reason: '请先选择目的地' };
    }
    if (this.getBalance() < FARE.base) {
      return { ok: false, reason: `余额不足 $${FARE.base} 起步价` };
    }
    if (this.activeRide) return { ok: false, reason: '你已在出租车行程中' };
    let best = null, bd = Infinity;
    for (const t of this.taxis) {
      if (t.aiTrip || t.occupied) continue;
      const d = Math.hypot(t.position.x - pos.x, t.position.z - pos.z);
      if (d < bd) { bd = d; best = t; }
    }
    if (!best) return { ok: false, reason: '附近没有空闲出租车 · 请稍后再试' };
    best.occupied = false;
    best.isAI = true;
    best.ai = null;
    best.throttle = 0;
    const dest = { name: destination.name || '目的地', x: destination.x, z: destination.z };
    best.aiTrip = {
      phase: 'pickup',
      pickup: { x: pos.x, z: pos.z },
      destination: dest,
      route: this._planRoute(best.position, pos),
      wpIndex: 0,
      stuck: 0, lastX: best.position.x, lastZ: best.position.z, reverse: 0,
      chatTimer: 16 + this.rand() * 8,
    };
    if (best.driver) best.driver.visible = true;
    this.onMessage(`已叫车 · 最近出租车正在驶来（约 ${Math.round(bd)} 米）· 目的地「${dest.name}」`);
    return { ok: true, taxi: best, destination: dest, distance: bd };
  }

  // 已经到达身边、等待玩家上车的出租车
  rideNear(pos, range = 14) {
    let best = null, bd = range;
    for (const t of this.taxis) {
      if (!t.aiTrip || t.aiTrip.phase !== 'waiting') continue;
      const d = Math.hypot(t.position.x - pos.x, t.position.z - pos.z);
      if (d < bd) { bd = d; best = t; }
    }
    return best;
  }

  // 上车：交给 AI 司机，开始按里程计费
  boardRide(taxi) {
    const trip = taxi && taxi.aiTrip;
    if (!trip || trip.phase !== 'waiting') return { ok: false, reason: '出租车还未到达 · 请稍候' };
    if (this.getBalance() < FARE.base) return { ok: false, reason: `余额不足 $${FARE.base} 起步价` };
    trip.phase = 'onboard';
    trip.route = this._planRoute(taxi.position, trip.destination);
    trip.wpIndex = 0;
    trip.stuck = 0;
    this.activeRide = {
      taxi, destination: trip.destination,
      start: taxi.position.clone(), last: taxi.position.clone(),
      distanceKm: 0, fare: FARE.base, elapsed: 0,
    };
    this.onMessage(`已上车 · AI 司机驾驶 · 前往「${trip.destination.name}」· 起步价 $${FARE.base} + $${FARE.perKm}/km`);
    return { ok: true, taxi, destination: trip.destination };
  }

  // 到站下车付款（余额不足时只扣可用现金，不会变成负数）
  finishRide() {
    const ride = this.activeRide;
    if (!ride) return { ok: false, reason: '当前没有打车行程' };
    if (!ride.taxi.aiTrip || ride.taxi.aiTrip.phase !== 'arrived') {
      return { ok: false, reason: '车辆行驶中 · 到达目的地后才能下车' };
    }
    const amount = Math.ceil(ride.fare);
    const paid = Math.min(amount, Math.max(0, this.getBalance()));
    this.addCash(-paid);
    this.rideTrips++;
    this.spent += paid;
    this.rideKm += ride.distanceKm;
    this._releaseTaxi(ride.taxi);
    this.activeRide = null;
    this.onMessage(`已到达 ${ride.destination.name} · ${ride.distanceKm.toFixed(2)} km · 车费 $${amount}${paid < amount ? `（余额不足，实付 $${paid}）` : ''} · 谢谢乘坐`);
    return {
      ok: true, amount, paid, distanceKm: ride.distanceKm,
      destination: ride.destination.name, spent: this.spent, rides: this.rideTrips,
    };
  }

  // 取消正在进行的打车行程（被捕等）：不收费，车辆恢复空闲
  cancelRide(reason = '行程取消') {
    const r = this.activeRide;
    if (!r) return false;
    this._releaseTaxi(r.taxi);
    this.activeRide = null;
    this.onMessage(`${reason} · 打车行程取消，未收费`);
    return true;
  }

  // 取消叫车（玩家改变主意）
  cancelCall(taxi) {
    let t = taxi;
    if (!t) {
      for (const c of this.taxis) if (c.aiTrip && c.aiTrip.phase === 'pickup' || c.aiTrip && c.aiTrip.phase === 'waiting') { t = c; break; }
    }
    if (!t || !t.aiTrip) return false;
    this._releaseTaxi(t);
    this.onMessage('已取消叫车');
    return true;
  }

  _releaseTaxi(taxi) {
    taxi.aiTrip = null;
    taxi.isAI = false;
    taxi.occupied = false;
    taxi.throttle = 0;
    taxi.aiSteer = 0;
    taxi.velocity.multiplyScalar(0.15);
    if (taxi.driver) taxi.driver.visible = false;
    if (taxi.roofSign) taxi.roofSign.material.color.setHex(0xffd166);
  }

  // AI 司机转向 / 油门 + 到站判定
  _driveAI(taxi, dt) {
    const trip = taxi.aiTrip;
    const p = taxi.position;
    let target = null, stopRange = 14;
    if (trip.phase === 'pickup') { target = trip.pickup; stopRange = 10; }
    else if (trip.phase === 'onboard') { target = trip.destination; stopRange = 13; }

    if (target) {
      const moved = Math.hypot(p.x - trip.lastX, p.z - trip.lastZ);
      trip.lastX = p.x; trip.lastZ = p.z;
      if (trip.reverse > 0) {
        // 卡住时短暂倒车脱困
        trip.reverse -= dt;
        taxi.throttle = -0.75;
        taxi.aiSteer = 0;
      } else {
        if (moved < 0.05 && Math.abs(taxi.speed || 0) < 2) trip.stuck += dt;
        else trip.stuck = Math.max(0, trip.stuck - dt * 2);
        if (trip.stuck > 2.5) { trip.reverse = 0.9; trip.stuck = 0; }
        else {
          const route = trip.route || [];
          if (route.length) {
            while (trip.wpIndex < route.length - 1 && dist2D(p, route[trip.wpIndex]) < 16) trip.wpIndex++;
          }
          // 最后 60 米不再吸附路网节点，直接开到目的地门口
          const finalDist = dist2D(p, target);
          const wp = finalDist < 60 ? target : (route[trip.wpIndex] || target);
          const dx = wp.x - p.x, dz = wp.z - p.z;
          const desired = Math.atan2(dx, dz);
          let diff = desired - taxi.yaw;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          // yaw 增大 = 车头从 +Z 转向 +X（右转），所以转向与方位差同号
          taxi.aiSteer = THREE.MathUtils.clamp(diff * 2.2, -0.85, 0.85);
          const speed = Math.abs(taxi.speed || 0);
          const finalD = dist2D(p, target);
          if (finalD < stopRange + 6) taxi.throttle = speed > 4 ? -0.9 : 0;
          else taxi.throttle = speed > 24 ? 0.25 : 0.95;
        }
      }
    } else {
      // 等待上车 / 已到站：停稳
      const speed = Math.abs(taxi.speed || 0);
      taxi.throttle = speed > 0.8 ? -0.9 : 0;
      taxi.aiSteer = 0;
    }

    if (trip.phase === 'pickup' && dist2D(p, trip.pickup) < 14 && Math.abs(taxi.speed || 0) < 1.5) {
      trip.phase = 'waiting';
      taxi.throttle = 0;
      this.onMessage(`出租车已到达 · 按 F 上车 · 前往「${trip.destination.name}」`);
    }
    if (trip.phase === 'onboard' && dist2D(p, trip.destination) < 22 && Math.abs(taxi.speed || 0) < 1.5) {
      trip.phase = 'arrived';
      taxi.throttle = 0;
      this.onMessage(`已到达 ${trip.destination.name} · 按 F 下车付款`);
    }
  }

  // 供测试 / UI 查询打车状态
  rideState() {
    const r = this.activeRide;
    const t = r && r.taxi;
    return {
      rides: this.rideTrips, spent: this.spent, rideKm: this.rideKm,
      active: !!r,
      phase: t && t.aiTrip ? t.aiTrip.phase : null,
      destination: r ? r.destination.name : null,
      distanceKm: r ? r.distanceKm : 0,
      fare: r ? Math.ceil(r.fare) : 0,
      waiting: this.taxis.filter((x) => x.aiTrip && x.aiTrip.phase === 'waiting').length,
      driving: this.taxis.filter((x) => x.aiTrip).length,
    };
  }

  update(dt) {
    // 乘客招手动画
    for (const c of this.customers) {
      if (c.served || c.inTaxi) continue;
      c.phase += dt * 3.2;
      c.arm.rotation.z = -0.55 + Math.sin(c.phase) * 0.32;
      c.ring.material.opacity = 0.55 + Math.abs(Math.sin(c.phase * 0.6)) * 0.4;
      c.label.position.y = 2.5 + Math.sin(c.phase * 0.5) * 0.12;
    }
    // 计价器：只算载客后的真实位移，倒车也算里程
    const f = this.activeFare;
    if (f) {
      const p = f.taxi.position;
      const moved = Math.hypot(p.x - f.last.x, p.z - f.last.z);
      f.last.copy(p);
      f.distanceKm += moved / 1000;
      f.fare = FARE.base + FARE.perKm * f.distanceKm;
      f.elapsed += dt;
      f.nextChat -= dt;
      if (f.nextChat <= 0) {
        this.onMessage(`乘客 ${f.customer.name}：${f.customer.chat}`);
        f.nextChat = 14 + this.rand() * 10;
      }
    }

    // AI 出租车：全部由本模块统一驱动物理（玩家乘坐的那辆也一样）
    for (const t of this.taxis) {
      if (!t.aiTrip) continue;
      this._driveAI(t, dt);
      t.update(dt, DUMMY_INPUT, 0);
      const trip = t.aiTrip;
      if (trip && trip.phase === 'onboard' && trip.chatTimer > 0) {
        trip.chatTimer -= dt;
        if (trip.chatTimer <= 0) {
          this.onMessage(`AI 司机：${DRIVER_CHATS[Math.floor(this.rand() * DRIVER_CHATS.length)]}`);
          trip.chatTimer = 20 + this.rand() * 12;
        }
      }
    }

    // 玩家坐出租的计价器：按 AI 司机真实行驶里程累加
    const r = this.activeRide;
    if (r) {
      const p = r.taxi.position;
      const moved = Math.hypot(p.x - r.last.x, p.z - r.last.z);
      r.last.copy(p);
      r.distanceKm += moved / 1000;
      r.fare = FARE.base + FARE.perKm * r.distanceKm;
      r.elapsed += dt;
    }

    // 延时补充新乘客，让城市一直有人打车
    for (let i = this.respawns.length - 1; i >= 0; i--) {
      this.respawns[i] -= dt;
      if (this.respawns[i] <= 0) {
        this.respawns.splice(i, 1);
        this._spawnOne();
      }
    }
  }
}
