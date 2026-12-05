// 地铁系统：以高楼为站点的城市轨道交通。
//
// 玩法与航班一致：在高楼门口的地铁站按 E 买票 → 到站台按 F 上车 →
// AI 司机自动驾驶列车，中途每逢高楼站点停靠开门（AI 乘客上下车）→
// 到达目的站后按 F 出站。跨城快线从巨山下方挖隧道穿过，往返两座城。
//
// 每条线还有一列无需买票、自动来回运行的地铁，保证世界本身是活的。
// 本模块不改动车辆物理：列车位姿由这里的状态机直接驱动。
import * as THREE from 'three';
import { WORLD } from './world.js';

const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const damp = (a, b, l, dt) => THREE.MathUtils.damp(a, b, l, dt);
// 角度插值走最短弧，避免 π 附近反向绕圈
function dampAngle(a, b, l, dt) {
  let diff = (b - a) % TAU;
  if (diff > Math.PI) diff -= TAU;
  if (diff < -Math.PI) diff += TAU;
  return a + diff * (1 - Math.exp(-l * dt));
}

// 三条线路。站点 id 对应 main.js 中登记的各地标高楼。
export const SUBWAY_LINES = [
  {
    id: 'M1', name: '1号线 · 主城高楼线', color: 0x4fe1ff, fare: 15, speed: 26,
    stations: ['canton', 'shanghai', 'pearl', 'burj', 'skytree', 'taipei'],
  },
  {
    id: 'S1', name: '2号线 · 山后城线', color: 0xffc857, fare: 15, speed: 26,
    stations: ['petronas', 'wtc', 'kingdom', 'eiffel'],
  },
  {
    id: 'X1', name: '城际快线 · 穿山隧道', color: 0xff7aa2, fare: 45, speed: 34,
    stations: ['canton', 'kingdom'], tunnel: true,
  },
];

const PASSENGER_NAMES = [
  '林晓', '陈宇航', '阿杰', '梅子', '阿豪', '小雪', '志强', '安妮',
  '李航', '文静', '大山', '琪琪', '老周', '阿敏', '子墨', '婷婷',
];
const PASSENGER_LINES = [
  '这站好像是广州塔。', '通勤地铁比开车快多了。', '下一站是上海中心吧？',
  '带着早餐上班，赶时间。', '这列车挺新的。', '我在高楼上班，天天坐这条线。',
  '跨城线从山底下过去，太夸张了。', '到站记得叫我。', '今天人不多。',
  '窗外的灯真好看。', '我坐这趟车去看夜景。', '地铁准点，放心。',
];

// 跨城线在巨山下方钻隧道：越靠近山体中心越低。
function tunnelY(z, line) {
  if (!line.tunnel) return 0.35;
  const M = WORLD.mountain;
  const d = Math.abs(z - M.z);
  const ramp = 170;
  const t = clamp((M.halfD + ramp - d) / ramp, 0, 1);
  return THREE.MathUtils.lerp(0.35, -24, t);
}

// 站牌：用画布画中文，避免依赖外部字体资源。
function makeSign(text, color) {
  const canvas = document.createElement('canvas');
  canvas.width = 512; canvas.height = 96;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#08121c';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = color;
  ctx.lineWidth = 5;
  ctx.strokeRect(4, 4, canvas.width - 8, canvas.height - 8);
  ctx.fillStyle = '#eaffff';
  ctx.font = 'bold 46px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 2);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(10, 1.9),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.FrontSide })
  );
  return mesh;
}

// 地铁站厅 + 站台 + 轨道。入口在高楼正门外，站台再往前 12 米。
function buildStation(scene, station, line) {
  const g = new THREE.Group();
  g.name = `subway-station-${station.id}`;
  scene.add(g);
  const color = new THREE.Color(line.color);
  const cssColor = `#${color.getHexString()}`;
  const dark = new THREE.MeshStandardMaterial({ color: 0x182231, roughness: 0.72, metalness: 0.3 });
  const glow = new THREE.MeshBasicMaterial({ color: line.color });
  const rail = new THREE.MeshStandardMaterial({ color: 0x4a5c6c, roughness: 0.5, metalness: 0.75 });
  const box = (w, h, d, mat, px, py, pz) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(px, py, pz);
    m.castShadow = true; m.receiveShadow = true;
    g.add(m);
    return m;
  };
  const { x, z } = station;
  const pz = z + 12;                       // 站台中心
  // 地面站厅：低矮入口、发光屋檐、地铁站牌
  box(11, 3.4, 6, dark, x, 1.7, z);
  box(12, 0.28, 7, glow, x, 3.55, z);
  box(1.0, 6.5, 1.0, dark, x - 8, 3.25, z);
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.85, 12, 8), glow);
  beacon.position.set(x - 8, 6.9, z);
  g.add(beacon);
  // 正反两面各一块站牌：从高楼或从轨道方向走来都能读到正确文字。
  const sign = makeSign(`${station.name} · ${line.id}`, cssColor);
  sign.position.set(x, 5.0, z - 2.9);
  sign.rotation.y = Math.PI;               // 朝向从高楼走来的玩家
  g.add(sign);
  const signBack = sign.clone();
  signBack.position.set(x, 5.0, z + 2.9);
  signBack.rotation.y = 0;
  g.add(signBack);
  // 通往站台的台阶与站台本体
  box(9, 0.35, 9, dark, x, 0.18, z + 5.5);
  box(16, 0.55, 28, dark, x, 0.25, pz);
  box(0.5, 0.12, 28, glow, x - 7.7, 0.58, pz);
  box(0.5, 0.12, 28, glow, x + 7.7, 0.58, pz);
  // 双轨（视觉），列车实际沿线路中心线移动
  box(0.22, 0.12, 28, rail, x - 1.7, 0.06, pz);
  box(0.22, 0.12, 28, rail, x + 1.7, 0.06, pz);
  return { group: g, beacon, sign };
}

// 三节编组列车：车身、侧窗、线路色带、车灯与车厢里的 AI 乘客。
function buildTrain(group, line, id, rand) {
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0xe7f0f7, roughness: 0.38, metalness: 0.55 });
  const stripeMat = new THREE.MeshBasicMaterial({ color: line.color });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x15394a, roughness: 0.14, metalness: 0.7,
    emissive: line.color, emissiveIntensity: 0.4,
  });
  const lampMat = new THREE.MeshBasicMaterial({ color: 0xfff4cf });
  for (let i = 0; i < 3; i++) {
    const cz = -i * 12.4;
    const car = new THREE.Mesh(new THREE.BoxGeometry(3.2, 3.0, 11.6), bodyMat);
    car.position.set(0, 1.95, cz);
    car.castShadow = true;
    group.add(car);
    for (const sx of [-1, 1]) {
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.34, 11.2), stripeMat);
      stripe.position.set(sx * 1.63, 1.0, cz);
      group.add(stripe);
      for (let w = -2; w <= 2; w++) {
        const win = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.9, 1.35), glassMat);
        win.position.set(sx * 1.64, 2.35, cz + w * 1.9);
        group.add(win);
      }
    }
    // 车顶线路色灯带
    const roof = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.08, 10.8), stripeMat);
    roof.position.set(0, 3.48, cz);
    group.add(roof);
  }
  for (const sx of [-1, 1]) {
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 8), lampMat);
    lamp.position.set(sx * 0.9, 1.9, 5.86);
    group.add(lamp);
  }
  group.name = `subway-train-${id}`;
}

function makePassenger(rand, line) {
  const colors = [0xff9f6e, 0x7ee0c0, 0xffd166, 0xc79cff, 0x8ec5ff, 0xff8fb1];
  const color = colors[Math.floor(rand() * colors.length)];
  const body = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.19, 0.28, 4, 8),
    new THREE.MeshStandardMaterial({ color, roughness: 0.8 })
  );
  const head = new THREE.Mesh(
    new THREE.SphereGeometry(0.14, 8, 6),
    new THREE.MeshStandardMaterial({ color: 0xe8c9a8, roughness: 0.9 })
  );
  return {
    name: PASSENGER_NAMES[Math.floor(rand() * PASSENGER_NAMES.length)],
    line: PASSENGER_LINES[Math.floor(rand() * PASSENGER_LINES.length)],
    meshes: [body, head],
  };
}

// ------------------------------------------------------------------ 地铁系统
export class SubwaySystem {
  constructor(scene, opts = {}) {
    this.scene = scene;
    this.getBalance = opts.getBalance || (() => 0);
    this.setBalance = opts.setBalance || (() => {});
    this.onMessage = opts.onMessage || (() => {});
    this.rand = opts.rand || Math.random;
    this.timeScale = opts.timeScale || 1;   // 测试可加速

    this.stations = [];
    this.trains = [];
    this.tickets = [];
    this.trainsBuilt = 0;
    this.arrivals = 0;
    this.totalFare = 0;
    this.activeTrain = null;
  }

  // 由 main.js 传入以高楼门口为基准的站点：{id, name, x, z(入口), doorZ}
  setStations(defs) {
    this.stations = defs.map((s) => ({
      ...s,
      platform: new THREE.Vector3(s.x, 0.35, s.z + 12),
      lineIds: SUBWAY_LINES.filter((l) => l.stations.includes(s.id)).map((l) => l.id),
    }));
    // 站厅、站台与轨道
    for (const st of this.stations) {
      const line = SUBWAY_LINES.find((l) => l.stations.includes(st.id));
      if (!line) continue;
      st.visual = buildStation(this.scene, st, line);
    }
    // 轨道连线（跨城线画到山脚；真正的穿山段在地下）
    for (const line of SUBWAY_LINES) {
      const pts = line.stations
        .map((id) => this.stations.find((s) => s.id === id))
        .filter(Boolean)
        .map((s) => new THREE.Vector3(s.x, 0.28, s.z + 12));
      if (pts.length < 2) continue;
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const mat = new THREE.LineBasicMaterial({ color: line.color, transparent: true, opacity: 0.7 });
      const path = new THREE.Line(geo, mat);
      path.name = `subway-track-${line.id}`;
      this.scene.add(path);
    }
    // 每条线先放一列自动往返的地铁
    for (const line of SUBWAY_LINES) {
      const from = this.stations.find((s) => s.id === line.stations[0]);
      const to = this.stations.find((s) => s.id === line.stations[line.stations.length - 1]);
      if (from && to) this._createTrain(line, from, to, null, true);
    }
    return this;
  }

  // 玩家附近的高楼地铁站入口
  stationNear(pos, range = 14) {
    let best = null, bd = range;
    for (const s of this.stations) {
      const d = Math.hypot(pos.x - s.x, pos.z - s.z);
      if (d < bd) { bd = d; best = s; }
    }
    return best;
  }

  stationsNear(pos, range = 160) {
    return this.stations
      .map((s) => ({ station: s, dist: Math.hypot(pos.x - s.x, pos.z - s.z) }))
      .filter((e) => e.dist <= range)
      .sort((a, b) => a.dist - b.dist);
  }

  // 本站可乘坐的线路
  linesAt(station) {
    if (!station) return [];
    return SUBWAY_LINES.filter((l) => l.stations.includes(station.id));
  }

  // 某条线从本站出发可以买到的目的站（不含起点）
  destinationsAt(station, lineId) {
    const line = SUBWAY_LINES.find((l) => l.id === lineId);
    if (!station || !line || !line.stations.includes(station.id)) return [];
    const i = line.stations.indexOf(station.id);
    return line.stations
      .map((id, idx) => this.stations.find((s) => s.id === id) && { station: this.stations.find((s) => s.id === id), idx })
      .filter((e) => e && e.idx !== i);
  }

  // 买票：扣款成功则出票并在站台上生成一列地铁。
  // fromId 可省略（由 main.js 传入玩家所在站）；lineId/toId 必填。
  buyTicket(lineId, toId, fromId = null) {
    const line = SUBWAY_LINES.find((l) => l.id === lineId);
    if (!line) return { ok: false, reason: '线路不存在' };
    const from = fromId
      ? this.stations.find((s) => s.id === fromId)
      : (this.nearStation || null);
    if (!from || !line.stations.includes(from.id)) return { ok: false, reason: '当前不在该线路的站点' };
    const to = this.stations.find((s) => s.id === toId);
    if (!to || !line.stations.includes(to.id) || to.id === from.id) {
      return { ok: false, reason: '目的站不存在' };
    }
    const balance = this.getBalance();
    if (balance < line.fare) return { ok: false, reason: `余额不足，需要 $${line.fare}`, fare: line.fare };
    this.setBalance(balance - line.fare);
    const ticket = {
      id: `MT${String(this.tickets.length + 1).padStart(3, '0')}`,
      lineId, from: from.name, to: to.name, fromId: from.id, toId: to.id,
      fare: line.fare, boughtAt: Date.now(), used: false,
    };
    this.tickets.push(ticket);
    this.totalFare += line.fare;
    const train = this._createTrain(line, from, to, ticket, false);
    ticket.trainId = train.id;
    this.onMessage(`已出票 ${ticket.id} · ${line.name} · ${from.name} → ${to.name} · 到站台候车`);
    return { ok: true, ticket, train, fare: line.fare, balance: this.getBalance() };
  }

  _createTrain(line, from, to, ticket, auto) {
    const id = `TR${String(++this.trainsBuilt).padStart(3, '0')}`;
    const group = new THREE.Group();
    this.scene.add(group);
    buildTrain(group, line, id, this.rand);
    const cabin = [];
    const count = 5 + Math.floor(this.rand() * 4);
    for (let i = 0; i < count; i++) {
      const p = makePassenger(this.rand, line);
      const car = i % 3, seat = i % 2 ? 0.68 : -0.68;
      const z = -car * 12.4 + 1.6 - Math.floor(i / 3) * 2.0;
      p.meshes[0].position.set(seat, 1.95, z);
      p.meshes[1].position.set(seat, 2.47, z);
      group.add(p.meshes[0], p.meshes[1]);
      cabin.push(p);
    }
    const start = from.platform.clone();
    start.y = tunnelY(start.z, line);
    group.position.copy(start);
    const train = {
      id, line, ticket, auto, cabin, group, isSubway: true,
      position: start, yaw: 0, speed: 0,
      phase: 'boarding', timer: 0, elapsed: 0, boarded: false, stops: 0,
      nextChat: 8 + this.rand() * 8,
      route: [from, to], legIndex: 1, currentStop: from,
    };
    // 起点不在首位时，按线路顺序补全中间站
    const i0 = line.stations.indexOf(from.id), i1 = line.stations.indexOf(to.id);
    if (i0 >= 0 && i1 >= 0 && Math.abs(i1 - i0) > 1) {
      const step = i1 > i0 ? 1 : -1;
      train.route = [];
      for (let i = i0; i !== i1 + step; i += step) {
        train.route.push(this.stations.find((s) => s.id === line.stations[i]));
      }
    }
    // 车头朝向下一站
    if (train.route[1]) {
      train.yaw = Math.atan2(train.route[1].x - from.x, train.route[1].z - (from.z + 12));
    }
    group.rotation.y = train.yaw;
    this.trains.push(train);
    return train;
  }

  // 玩家在站台按 F 上车（须持有效车票）
  board(train) {
    if (!train || !train.ticket || train.ticket.used) return false;
    if (!['boarding', 'dwell'].includes(train.phase)) return false;
    train.boarded = true;
    train.ticket.used = true;
    this.activeTrain = train;
    this.onMessage(`已上车 ${train.id} · AI 司机驾驶 · ${train.ticket.from} → ${train.ticket.to}`);
    return true;
  }

  // 站台附近可登车的列车
  trainNear(pos, range = 12) {
    let best = null, bd = range;
    for (const t of this.trains) {
      if (!t.ticket || t.ticket.used) continue;
      if (!['boarding', 'dwell'].includes(t.phase)) continue;
      const d = Math.hypot(pos.x - t.position.x, pos.z - t.position.z);
      if (d < bd) { bd = d; best = t; }
    }
    return best;
  }

  isOnSubway(vehicle) {
    return !!(vehicle && vehicle.isSubway && this.activeTrain === vehicle);
  }

  // 到站下车：返回目标高楼门口附近的地面落点
  deboard(train) {
    if (!train || train.phase !== 'arrived') return null;
    train.boarded = false;
    this.activeTrain = null;
    train.occupied = false;
    const st = train.route[train.route.length - 1];
    return new THREE.Vector3(st.x + 6, 0.12, st.doorZ + 4);
  }

  // ------------------------------------------------------------ AI 驾驶
  update(dt) {
    const step = clamp(dt, 0, 0.1) * this.timeScale;
    for (const t of this.trains) this._updateTrain(t, step);
  }

  _swapPassengers(t) {
    // 到站有人下车、有人上车；对话内容随站名变化。
    if (t.cabin.length && this.rand() < 0.75) {
      const p = t.cabin.splice(Math.floor(this.rand() * t.cabin.length), 1)[0];
      for (const m of p.meshes) t.group.remove(m);
    }
    const fresh = makePassenger(this.rand, t.line);
    fresh.line = `刚在${t.currentStop.name}上车，去下一站看看。`;
    const i = t.cabin.length;
    const car = i % 3, seat = i % 2 ? 0.68 : -0.68;
    const z = -car * 12.4 + 1.6 - Math.floor(i / 3) * 2.0;
    fresh.meshes[0].position.set(seat, 1.95, z);
    fresh.meshes[1].position.set(seat, 2.47, z);
    t.group.add(fresh.meshes[0], fresh.meshes[1]);
    t.cabin.push(fresh);
  }

  _updateTrain(t, dt) {
    t.timer += dt;
    t.elapsed += dt;
    const line = t.line;
    switch (t.phase) {
      case 'boarding': {
        // 起点站开门候车；无人购票也按时发车
        const st = t.route[0];
        t.position.set(st.x, tunnelY(st.z + 12, line), st.z + 12);
        t.speed = 0;
        if (t.timer > (t.boarded ? 8 : 15)) { t.phase = 'travel'; t.timer = 0; }
        break;
      }
      case 'travel': {
        const next = t.route[t.legIndex];
        if (!next) { t.phase = 'arrived'; t.timer = 0; break; }
        const dx = next.x - t.position.x;
        const dz = next.z + 12 - t.position.z;
        const remain = Math.hypot(dx, dz);
        const want = Math.atan2(dx, dz);
        t.yaw = dampAngle(t.yaw, want, 2.2, dt);
        t.speed = damp(t.speed || 0, line.speed, 1.4, dt);
        const move = Math.min(t.speed * dt, Math.max(remain, 0));
        if (remain > 0.001) {
          t.position.x += dx / remain * move;
          t.position.z += dz / remain * move;
        }
        t.position.y = damp(t.position.y, tunnelY(t.position.z, line), 2.4, dt);
        if (remain < Math.max(1.5, move)) {
          t.position.set(next.x, tunnelY(next.z + 12, line), next.z + 12);
          t.speed = 0;
          t.phase = 'dwell';
          t.timer = 0;
          t.currentStop = next;
          t.stops++;
          t.legIndex++;
          this._swapPassengers(t);
          this.onMessage(`${line.id} 次列车到达 ${next.name} · 车门开启`);
        }
        break;
      }
      case 'dwell': {
        // 中间站停靠开门 6 秒，然后继续驶向下一站
        t.speed = 0;
        if (t.timer > (t.auto ? 3 : 6)) {
          if (t.legIndex < t.route.length) { t.phase = 'travel'; t.timer = 0; }
          else {
            t.phase = 'arrived';
            t.timer = 0;
            this.arrivals++;
            this.onMessage(`${line.id} 次列车已抵达终点 ${t.currentStop.name} · 按 F 下车`);
          }
        }
        break;
      }
      case 'arrived': {
        // 自动列车折返继续运行；载客列车停在终点等待玩家下车
        t.speed = 0;
        if (t.auto && t.timer > 8) {
          t.route = t.route.slice().reverse();
          t.legIndex = 1;
          t.currentStop = t.route[0];
          t.phase = 'boarding';
          t.timer = 0;
        }
        break;
      }
    }

    // AI 乘客闲聊（玩家在车上时才有提示）
    if (t.boarded && t.phase === 'travel') {
      t.nextChat -= dt;
      if (t.nextChat <= 0 && t.cabin.length) {
        const p = t.cabin[Math.floor(this.rand() * t.cabin.length)];
        this.onMessage(`乘客 ${p.name}：${p.line}`);
        t.nextChat = 10 + this.rand() * 10;
      }
    }
    t.group.position.copy(t.position);
    t.group.rotation.y = t.yaw;
  }
}
