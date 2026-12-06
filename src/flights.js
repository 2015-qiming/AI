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

// 真实机场进近参数（沿跑道方向的局部坐标，跑道航向 = dest.yaw）：
// 先截获跑道延长线并下降到五边高度，再沿下滑道稳定进近，
// 到近地时拉平抬机头，接地后沿跑道滑跑到停机点。
const AP = {
  captureBack: 1000,   // 截获点距停机点（跑道延长线上，米）
  touchdownBack: 60,   // 接地点距停机点（米），保证落在跑道内
  glideLen: 940,       // 下滑道长度 = captureBack - touchdownBack
  glideY: 68,          // 五边截获高度（米），约 4° 下滑角
  flareDist: 230,      // 距接地点这一距离内开始拉平（米）
};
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
  // 深圳机场（第三机场）：与主城、山后城对开，跨越山后城东侧城区。
  {
    id: 'A2S', from: '主城机场', to: '深圳机场', fromCode: 'NDX', toCode: 'SZX',
    fare: 160, cruiseY: 460,
    origin: { x: -248, z: WORLD.airfield1Z, yaw: Math.PI / 2 },
    dest: { x: WORLD.airfield3.x1 - 80, z: WORLD.airfield3.z, yaw: Math.PI / 2 },
  },
  {
    id: 'S2A', from: '深圳机场', to: '主城机场', fromCode: 'SZX', toCode: 'NDX',
    fare: 160, cruiseY: 460,
    origin: { x: WORLD.airfield3.x1 - 80, z: WORLD.airfield3.z, yaw: Math.PI / 2 },
    dest: { x: -248, z: WORLD.airfield1Z, yaw: Math.PI / 2 },
  },
  {
    id: 'B2S', from: '山后城机场', to: '深圳机场', fromCode: 'SKY', toCode: 'SZX',
    fare: 90, cruiseY: 440,
    origin: { x: -220, z: WORLD.airfield2.z, yaw: Math.PI / 2 },
    dest: { x: WORLD.airfield3.x1 - 80, z: WORLD.airfield3.z, yaw: Math.PI / 2 },
  },
  {
    id: 'S2B', from: '深圳机场', to: '山后城机场', fromCode: 'SZX', toCode: 'SKY',
    fare: 90, cruiseY: 440,
    origin: { x: WORLD.airfield3.x1 - 80, z: WORLD.airfield3.z, yaw: Math.PI / 2 },
    dest: { x: -220, z: WORLD.airfield2.z, yaw: Math.PI / 2 },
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
    this.counters.push(buildCounter(this.scene, WORLD.airfield3.x0 + 20, WORLD.airfield3.z + 34, '深圳机场 · 售票处'));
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
        if (atDest() < 1100) { f.phase = 'descend'; f.timer = 0; }
        break;
      }
      case 'descend': {
        // 第五边截获：转向跑道延长线的进场点，下降到五边高度 115m。
        // 进近航向与起飞方向一致（d.yaw ≈ π/2，沿 +X），接地点在停机点后方。
        speed = THREE.MathUtils.damp(a.speed || 88, 56, 0.8, dt);
        const fx = Math.sin(d.yaw), fz = Math.cos(d.yaw);
        const capX = d.x - fx * AP.captureBack, capZ = d.z - fz * AP.captureBack;
        const want = Math.atan2(capX - a.position.x, capZ - a.position.z);
        a.yaw = dampAngle(a.yaw, want, 1.6, dt);
        advance(a.yaw, speed);
        a.position.y = damp(a.position.y, AP.glideY, 1.1, dt);
        a.pitch = damp(a.pitch, -0.07, 2.4, dt);
        if (Math.hypot(capX - a.position.x, capZ - a.position.z) < 70 && a.position.y < AP.glideY + 16) {
          f.phase = 'final'; f.timer = 0;
        }
        break;
      }
      case 'final': {
        // 五边最后进近：沿跑道航向飞行，横向修正把机身压到跑道中线，
        // 高度沿下滑道线性降低（glideY / glideLen）。
        // 进近 forward = (fx, fz) = (sin yaw, cos yaw)，yaw=π/2 时朝 +X。
        speed = THREE.MathUtils.damp(a.speed || 56, 44, 1.0, dt);
        const fx = Math.sin(d.yaw), fz = Math.cos(d.yaw);
        // 接地点 td：停机点沿 -forward 退 touchdownBack 米。
        const tdX = d.x - fx * AP.touchdownBack, tdZ = d.z - fz * AP.touchdownBack;
        // 沿 forward 距接地点的剩余投影（未到接地点为正）。
        // 飞机从截获点(西)朝 +X 飞向接地点(东)，故用 (td - pos)·forward。
        const remain = (tdX - a.position.x) * fx + (tdZ - a.position.z) * fz;
        // 横向偏差：跑道中线为过 (d.x,d.z) 沿 forward 的直线；
        // 右法向 = (fz, -fx)，偏差 = (p - d)·right（右侧为正）。
        const cross = (a.position.x - d.x) * fz - (a.position.z - d.z) * fx;
        // 右偏(cross>0)需向左修：yaw 朝 d.yaw - corr 调整。
        const corr = clamp(cross / 260, -0.22, 0.22);
        a.yaw = dampAngle(a.yaw, d.yaw - corr, 2.8, dt);
        advance(a.yaw, speed);
        const glide = clamp(remain / AP.glideLen, 0, 1) * AP.glideY;
        a.position.y = damp(a.position.y, glide, 3.0, dt);
        a.pitch = damp(a.pitch, -0.05, 2.6, dt);
        if (remain < AP.flareDist || a.position.y < 6) { f.phase = 'flare'; f.timer = 0; }
        break;
      }
      case 'flare': {
        // 拉平：收油门减速、抬头，沿一条平缓的接地斜坡下降，
        // 让主轮在接地点附近以接近水平的姿态轻柔接地。
        speed = THREE.MathUtils.damp(a.speed || 44, 38, 1.2, dt);
        const fx = Math.sin(d.yaw), fz = Math.cos(d.yaw);
        const tdX = d.x - fx * AP.touchdownBack, tdZ = d.z - fz * AP.touchdownBack;
        const remain = (tdX - a.position.x) * fx + (tdZ - a.position.z) * fz;
        const cross = (a.position.x - d.x) * fz - (a.position.z - d.z) * fx;
        const corr = clamp(cross / 260, -0.2, 0.2);
        a.yaw = dampAngle(a.yaw, d.yaw - corr, 3.0, dt);
        advance(a.yaw, speed);
        // 接地斜坡：flareDist 处为下滑道高度，接地点降为 0。
        const flareH = (AP.flareDist / AP.glideLen) * AP.glideY;
        const target = clamp(remain / AP.flareDist, 0, 1) * flareH;
        a.position.y = damp(a.position.y, target, 3.5, dt);
        a.pitch = damp(a.pitch, 0.14, 3.2, dt);
        if (a.position.y <= 0.4 || remain <= 0 || f.timer > 10) {
          a.position.y = 0;
          a.onGround = true;
          f.phase = 'land'; f.timer = 0;
        }
        break;
      }
      case 'land': {
        // 着陆滑跑：沿跑道向停机点减速，机头缓缓放下，最后精确停靠。
        speed = THREE.MathUtils.damp(a.speed || 38, 6, 0.9, dt);
        a.yaw = dampAngle(a.yaw, d.yaw, 3.4, dt);
        a.position.y = 0;
        const fx = Math.sin(d.yaw), fz = Math.cos(d.yaw);
        const remain = Math.max(0, (d.x - a.position.x) * fx + (d.z - a.position.z) * fz);
        advance(a.yaw, Math.min(speed, remain / Math.max(dt, 0.001)));
        a.pitch = damp(a.pitch, 0, 3.4, dt);
        a.onGround = true;
        if (remain < 2 || f.timer > 16) {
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

    // 让 Aircraft 的模型变换与自定义位置一致。
    // 直接赋值当前速度，HUD 与轮子动画才能如实反映减速/停车。
    a.speed = speed;
    a.group.position.copy(a.position);
    a.group.rotation.set(-a.pitch, a.yaw, -a.roll, 'YXZ');
  }
}
