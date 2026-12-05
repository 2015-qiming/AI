// 航班系统：两座城市之间的商业航线。
//
// 玩家在主城机场 / 山后城机场的售票柜台买票，登机后由 AI 机长
// 自动驾驶：滑行 → 起飞 → 爬升越过巨山 → 巡航 → 下降 → 着陆。
// 机上有多名 AI 乘客，飞行途中会冒出对话；到站后玩家可下机。
//
// 本模块不依赖服务端，也不改动 Aircraft 的物理代码：航班客机复用
// Aircraft 的外观，但飞行由这里的状态机直接驱动，保证航线稳定可测。
import * as THREE from 'three';
import { Aircraft } from './aircraft.js';
import { WORLD } from './world.js';

const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const damp = (a, b, l, dt) => THREE.MathUtils.damp(a, b, l, dt);
// 角度插值走最短弧，避免π附近反转绕远路
function dampAngle(a, b, l, dt) {
  let diff = (b - a) % TAU;
  if (diff > Math.PI) diff -= TAU;
  if (diff < -Math.PI) diff += TAU;
  return a + diff * (1 - Math.exp(-l * dt));
}

// 两条对开航线。跑道的起飞方向与机场定义一致（朝 +X）。
// 主城机场 z=-1245，山后城机场 z=-3420，中间隔着 280 米高的巨山，
// 因此巡航高度定在 430 米，确保越山时不会撞山。
export const ROUTES = [
  {
    id: 'A2B', from: '主城机场', to: '山后城机场', fromCode: 'NDX', toCode: 'SKY',
    fare: 120, cruiseY: 430,
    origin: { x: -248, z: WORLD.airfield1Z, yaw: Math.PI / 2 },
    dest: { x: -220, z: WORLD.airfield2.z, yaw: Math.PI / 2 },
  },
  {
    id: 'B2A', from: '山后城机场', to: '主城机场', fromCode: 'SKY', toCode: 'NDX',
    fare: 120, cruiseY: 430,
    origin: { x: -220, z: WORLD.airfield2.z, yaw: Math.PI / 2 },
    dest: { x: -248, z: WORLD.airfield1Z, yaw: Math.PI / 2 },
  },
];

const PASSENGER_NAMES = [
  '林晓', '陈宇航', '阿杰', '梅子', '阿豪', '小雪', '志强', '安妮',
  '李航', '文静', '大山', '琪琪', '老周', '阿敏', '子墨', '婷婷',
];
const PASSENGER_LINES = [
  '听说山后城的夜景很漂亮。', '这趟航班准点吗？', '我坐靠窗的位置。',
  '飞过雪山的时候叫我一声。', '机上有 Wi-Fi 吗？', '第一次坐飞机，有点紧张。',
  '到那边还要转车吗？', '顺便给大家拍张照。', '今天天气不错。',
  '我盯着窗外看了好久。', '这飞机看起来挺新。', '降落时记得系好安全带。',
];

// 售票柜台：一座带发光招牌的小建筑，安放在每条跑道旁。
function buildCounter(scene, x, z, label) {
  const group = new THREE.Group();
  group.name = 'flight-counter';
  scene.add(group);
  const dark = new THREE.MeshStandardMaterial({ color: 0x1c2634, roughness: 0.7, metalness: 0.3 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x123044, roughness: 0.15, metalness: 0.7, transparent: true, opacity: 0.8 });
  const glow = new THREE.MeshBasicMaterial({ color: 0x6ff0ff });
  const box = (w, h, d, mat, px, py, pz) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(px, py, pz);
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
    return m;
  };
  // 柜台主体 + 半透明雨棚 + 顶部灯带
  box(16, 3.4, 7, dark, x, 1.7, z);
  box(17, 0.3, 8, glass, x, 3.55, z);
  box(17, 0.16, 0.5, glow, x, 3.72, z - 4);
  box(17, 0.16, 0.5, glow, x, 3.72, z + 4);
  // 三台售票终端
  for (let i = -1; i <= 1; i++) {
    box(1.6, 1.1, 0.2, glass, x + i * 4.2, 2.15, z - 3.5);
    box(1.8, 0.14, 0.9, glow, x + i * 4.2, 1.45, z - 3.2);
  }
  // 发光立柱：夜里从跑道就能看到
  box(0.6, 9, 0.6, dark, x - 10, 4.5, z - 4);
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.9, 12, 8), glow);
  beacon.position.set(x - 10, 9.2, z - 4);
  group.add(beacon);
  group.position.set(0, 0, 0);
  return { group, x, z, label, beacon };
}

// -------------------------------------------------------------- 航班系统
export class FlightSystem {
  constructor(scene, opts = {}) {
    this.scene = scene;
    this.getBalance = opts.getBalance || (() => 0);
    this.setBalance = opts.setBalance || (() => {});
    this.onMessage = opts.onMessage || (() => {});
    this.colliders = opts.colliders || [];
    this.rand = opts.rand || Math.random;
    this.timeScale = opts.timeScale || 1;   // 测试可加速飞行

    this.counters = [];
    this.flights = [];
    this.tickets = [];
    this.passengers = [];
    this.arrivals = 0;
    this.totalFare = 0;
    this.activeFlight = null;

    // 两座机场的售票柜台，放在跑道内侧、滑行道入口附近。
    this._buildCounters();
  }

  _buildCounters() {
    const a = WORLD.airfield1Z, b = WORLD.airfield2.z;
    this.counters.push(buildCounter(this.scene, -150, a + 34, '主城机场 · 售票处'));
    this.counters.push(buildCounter(this.scene, -130, b + 34, '山后城机场 · 售票处'));
  }

  // 找出玩家附近的柜台（range 米内）
  counterNear(pos, range = 12) {
    let best = null, bd = range;
    for (const c of this.counters) {
      const d = Math.hypot(pos.x - c.x, pos.z - c.z);
      if (d < bd) { bd = d; best = c; }
    }
    return best;
  }

  // 由柜台推断可买的航线：站在主城柜台买 A2B，山后城柜台买 B2A
  routesAt(counter) {
    if (!counter) return [];
    return ROUTES.filter((r) => r.from === counter.label.split(' · ')[0]);
  }

  // 买票：扣款成功则出票并安排一架航班。返回结构化结果供 HUD / 测试使用。
  buyTicket(routeId) {
    const route = ROUTES.find((r) => r.id === routeId);
    if (!route) return { ok: false, reason: '航线不存在' };
    const balance = this.getBalance();
    if (balance < route.fare) return { ok: false, reason: `余额不足，需要 $${route.fare}`, fare: route.fare };
    this.setBalance(balance - route.fare);
    const ticket = {
      id: `TK${String(this.tickets.length + 1).padStart(3, '0')}`,
      routeId, from: route.from, to: route.to, fare: route.fare,
      boughtAt: Date.now(), used: false,
    };
    this.tickets.push(ticket);
    this.totalFare += route.fare;
    const flight = this._createFlight(route, ticket);
    ticket.flightId = flight.id;
    this.onMessage(`已出票 ${ticket.id} · ${route.from} → ${route.to} · 前往客机登机口`);
    return { ok: true, ticket, flight, fare: route.fare, balance: this.getBalance() };
  }

  _createFlight(route, ticket) {
    const o = route.origin;
    const aircraft = new Aircraft(this.scene, {
      x: o.x, z: o.z, yaw: o.yaw, colliders: [],
      home: { x: o.x, z: o.z, yaw: o.yaw },
      worldLimit: WORLD.worldLimit + 500,
      color: 0xf2f6fb,
      name: `ND${route.id} ${ticket.id}`,
      onCrash: () => {},   // AI 机长不会触发玩家的事故提示
    });
    aircraft.isAirliner = true;
    aircraft.isFlight = true;
    // 舷窗与涂装：让客机明显区别于私人小飞机
    const decoMat = new THREE.MeshBasicMaterial({ color: 0x49d8ff });
    for (let i = -2; i <= 2; i++) {
      const win = new THREE.Mesh(new THREE.SphereGeometry(0.17, 8, 6), decoMat);
      win.position.set(-0.87, 1.75, i * 1.1);
      aircraft.group.add(win);
      const win2 = win.clone();
      win2.position.x = 0.87;
      aircraft.group.add(win2);
    }
    // AI 乘客：坐在机舱内的彩色小人
    const count = 6 + Math.floor(this.rand() * 5);
    const cabin = [];
    const seatColors = [0xff9f6e, 0x7ee0c0, 0xffd166, 0xc79cff, 0x8ec5ff, 0xff8fb1];
    for (let i = 0; i < count; i++) {
      const color = seatColors[i % seatColors.length];
      const body = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.22, 0.32, 4, 8),
        new THREE.MeshStandardMaterial({ color, roughness: 0.8 })
      );
      const head = new THREE.Mesh(
        new THREE.SphereGeometry(0.15, 8, 6),
        new THREE.MeshStandardMaterial({ color: 0xe8c9a8, roughness: 0.9 })
      );
      const seat = i % 2 === 0 ? -0.42 : 0.42;
      const row = Math.floor(i / 2);
      body.position.set(seat, 1.72, 1.1 - row * 1.05);
      head.position.set(seat, 2.12, 1.1 - row * 1.05);
      aircraft.group.add(body, head);
      const p = {
        name: PASSENGER_NAMES[Math.floor(this.rand() * PASSENGER_NAMES.length)],
        seat: `${row + 1}${seat < 0 ? 'A' : 'F'}`,
        line: PASSENGER_LINES[Math.floor(this.rand() * PASSENGER_LINES.length)],
        flightId: null,
        meshes: [body, head],
      };
      cabin.push(p);
      this.passengers.push(p);
    }

    const flight = {
      id: `FL${String(this.flights.length + 1).padStart(3, '0')}`,
      route, ticket, aircraft, cabin,
      phase: 'boarding',   // boarding → taxi → takeoff → climb → cruise → descend → land → arrived
      timer: 0,
      elapsed: 0,
      boarded: false,
      nextChat: 6 + this.rand() * 6,
      waypoint: new THREE.Vector3(),
    };
    this.flights.push(flight);
    for (const p of cabin) p.flightId = flight.id;
    return flight;
  }

  // 玩家登机（由 main.js 在 F 键登机时调用）
  board(flight) {
    if (!flight || flight.phase !== 'boarding' && flight.phase !== 'taxi') return false;
    if (flight.ticket && flight.ticket.used) return false;
    flight.boarded = true;
    if (flight.ticket) flight.ticket.used = true;
    this.activeFlight = flight;
    this.onMessage(`已登机 ${flight.id} · AI 机长接管 · ${flight.route.from} → ${flight.route.to}`);
    return true;
  }

  // 找玩家附近的航班客机（登机口）
  flightNear(pos, range = 9) {
    let best = null, bd = range;
    for (const f of this.flights) {
      if (f.phase !== 'boarding' && f.phase !== 'taxi') continue;
      const d = Math.hypot(pos.x - f.aircraft.position.x, pos.z - f.aircraft.position.z);
      if (d < bd) { bd = d; best = f; }
    }
    return best;
  }

  // 玩家是否在航班客机上
  isOnFlight(craft) {
    return !!(craft && craft.isFlight && this.activeFlight && this.activeFlight.aircraft === craft);
  }

  // 下机：返回到站机场的落点
  deplane(flight) {
    if (!flight || flight.phase !== 'arrived') return null;
    flight.boarded = false;
    this.activeFlight = null;
    flight.aircraft.occupied = false;
    const d = flight.route.dest;
    return new THREE.Vector3(d.x - 6, 0.12, d.z - 10);
  }

  _log(msg) { this.onMessage(msg); }

  // ---------------------------------------------------------- AI 自动驾驶
  update(dt) {
    const step = clamp(dt, 0, 0.1) * this.timeScale;
    for (const f of this.flights) {
      if (f.phase === 'arrived') continue;
      this._updateFlight(f, step);
    }
  }

  _updateFlight(f, dt) {
    const a = f.aircraft;
    const r = f.route;
    f.timer += dt;
    f.elapsed += dt;
    const o = r.origin, d = r.dest;
    // 机场的 forward 定义：x = sin(yaw), z = cos(yaw)
    const takeoffYaw = o.yaw;                          // 沿跑道起飞
    const cruiseYaw = Math.atan2(d.x - o.x, d.z - o.z); // 航向：起点 → 终点
    const atDest = () => Math.hypot(d.x - a.position.x, d.z - a.position.z);
    const advance = (yaw, speed) => {
      a.position.x += Math.sin(yaw) * speed * dt;
      a.position.z += Math.cos(yaw) * speed * dt;
    };

    let speed = 0;
    switch (f.phase) {
      case 'boarding':
        // 登机窗口：没登机也按时起飞（AI 航班照常运行），有人登机则多等一会儿
        a.position.set(o.x, 0, o.z);
        a.yaw = takeoffYaw;
        a.pitch = 0;
        if (f.timer > (f.boarded ? 10 : 24)) { f.phase = 'takeoff'; f.timer = 0; }
        break;
      case 'takeoff': {
        // 沿跑道加速、抬轮离地，再逐渐转向城市方向
        speed = THREE.MathUtils.damp(a.speed || 20, 64, 0.75, dt);
        a.yaw = dampAngle(a.yaw, takeoffYaw, 0.2, dt);
        advance(a.yaw, speed);
        a.position.y += clamp((f.timer - 2.2) * 18, 0, 30) * dt;
        a.pitch = damp(a.pitch, 0.2, 3, dt);
        a.onGround = a.position.y < 0.25;
        if (a.position.y > 60) { f.phase = 'climb'; f.timer = 0; }
        break;
      }
      case 'climb': {
        speed = 82;
        a.yaw = dampAngle(a.yaw, cruiseYaw, 0.5, dt);
        advance(a.yaw, speed);
        a.position.y = damp(a.position.y, r.cruiseY, 0.7, dt);
        a.pitch = damp(a.pitch, 0.09, 2.4, dt);
        if (a.position.y > r.cruiseY - 12) { f.phase = 'cruise'; f.timer = 0; }
        break;
      }
      case 'cruise': {
        speed = 88;
        a.yaw = dampAngle(a.yaw, cruiseYaw, 1.6, dt);
        advance(a.yaw, speed);
        a.position.y = damp(a.position.y, r.cruiseY, 1.4, dt);
        a.pitch = damp(a.pitch, 0, 3, dt);
        if (atDest() < 520) { f.phase = 'descend'; f.timer = 0; }
        break;
      }
      case 'descend': {
        const remain = Math.max(1, atDest());
        speed = THREE.MathUtils.damp(a.speed || 88, 48, 0.6, dt);
        const want = Math.atan2(d.x - a.position.x, d.z - a.position.z);
        a.yaw = dampAngle(a.yaw, want, 1.8, dt);
        advance(a.yaw, speed);
        // 越接近机场越低，最后对齐跑道 12 米高度
        a.position.y = damp(a.position.y, clamp((remain / 520) * 160, 12, r.cruiseY), 1.3, dt);
        a.pitch = damp(a.pitch, -0.06, 2.4, dt);
        if (remain < 40 && a.position.y < 20) { f.phase = 'land'; f.timer = 0; }
        break;
      }
      case 'land': {
        const remain = Math.max(1, atDest());
        speed = THREE.MathUtils.damp(a.speed || 48, 10, 1.3, dt);
        const want = Math.atan2(d.x - a.position.x, d.z - a.position.z);
        a.yaw = dampAngle(a.yaw, want, 2, dt);
        a.position.y = Math.max(0, damp(a.position.y, 0, 4, dt) - 4 * dt);
        advance(a.yaw, Math.min(speed, remain / Math.max(dt, 0.001)));
        a.pitch = damp(a.pitch, 0, 4, dt);
        a.onGround = a.position.y < 0.25;
        if (remain < 6 || f.timer > 12) {
          a.position.set(d.x, 0, d.z);
          a.yaw = d.yaw;
          a.pitch = 0;
          a.velocity.set(0, 0, 0);
          a.speed = 0;
          a.onGround = true;
          f.phase = 'arrived';
          this.arrivals++;
          this._log(`${r.from} → ${r.to} 航班 ${f.id} 已抵达，按 F 下机`);
        }
        break;
      }
    }

    // AI 乘客闲聊
    if (f.boarded && (f.phase === 'climb' || f.phase === 'cruise')) {
      f.nextChat -= dt;
      if (f.nextChat <= 0 && f.cabin.length) {
        const p = f.cabin[Math.floor(this.rand() * f.cabin.length)];
        this._log(`乘客 ${p.name}（${p.seat}）：${p.line}`);
        f.nextChat = 14 + this.rand() * 12;
      }
    }

    // 让 Aircraft 的模型变换与自定义位置一致
    a.speed = Math.max(a.speed || 0, speed);
    a.group.position.copy(a.position);
    a.group.rotation.set(-a.pitch, a.yaw, -a.roll, 'YXZ');
  }
}
