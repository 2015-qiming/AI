// 出租车系统：玩家自己开车拉客赚钱。
//
// 路边有具名 AI 乘客招手（悬浮名牌写着目的地）→ 停在乘客旁按 E 接客 →
// 自动把目的地设为导航目标 → 自己驾驶，计价器按真实行驶里程累加 →
// 到达目的地附近停稳后按 E 下车收款。送达前不能甩客下车。
//
// 出租车复用 Car 的驾驶物理，只是多一个顶灯和计价状态。
// 本模块负责：车辆、乘客、计费状态机、乘客对话与再生成。
import * as THREE from 'three';
import { Car } from './car.js';

export const FARE = {
  base: 4,          // 起步价（美元）
  perKm: 2.4,       // 每公里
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

// ------------------------------------------------------------------ 出租车系统
export class TaxiSystem {
  constructor(scene, opts = {}) {
    this.scene = scene;
    this.rand = opts.rand || Math.random;
    this.getBalance = opts.getBalance || (() => 0);
    this.addCash = opts.addCash || (() => {});
    this.onMessage = opts.onMessage || (() => {});
    this.onNavigate = opts.onNavigate || (() => {}); // 接客后自动规划导航

    this.taxis = [];
    this.customers = [];
    this.activeFare = null;
    this.spots = [];
    this.destinations = [];
    this.trips = 0;
    this.earned = 0;
    this.totalKm = 0;
    this.respawns = [];
  }

  setDestinations(list) {
    this.destinations = (list || []).filter((p) => Number.isFinite(p.x) && Number.isFinite(p.z));
    return this;
  }

  setSpots(list) {
    this.spots = (list || []).filter((p) => Number.isFinite(p.x) && Number.isFinite(p.z));
    return this;
  }

  // 生成玩家可驾驶的出租车（同时返回车辆，便于 main.js 加入 cars 数组）
  spawnTaxis(defs, colliders = []) {
    const made = [];
    for (const def of defs) {
      const car = new Car(this.scene, {
        x: def.x, z: def.z, yaw: def.yaw || 0, color: 0xf5c518,
        colliders, maxSpeed: 42, accel: 16,
      });
      addRoofSign(car);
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
