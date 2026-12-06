// 地下地铁系统：以高楼与机场为站点的城市轨道交通。
//
// 玩法与航班一致：在地面站厅按 E 买票 → 乘电梯下到 -16 米地下站台 →
// 在站台按 F 上车 → AI 司机驾驶列车在地下隧道中行驶，中途每逢站点停靠开门
// （AI 乘客上下车）→ 到达目的站后按 F 出站，从电梯回到地面。
// 主城机场站与山后城机场站分别接在 1 号线 / 2 号线末端，紧邻航班售票柜台。
//
// 站台、轨道、列车与隧道全部在地下；地面只留下带站牌的入口站厅和发光电梯井。
// 城际快线在巨山下方再下潜到 -40 米，从山体深处穿过。
// 每条线还有一列无需买票、自动来回运行的地铁，保证世界本身是活的。
// 本模块不改动车辆物理：列车位姿由这里的状态机直接驱动。
import * as THREE from 'three';
import { WORLD } from './world.js';

const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const damp = (a, b, l, dt) => THREE.MathUtils.damp(a, b, l, dt);

// 地下层基准高度：站台地面 -15.75m，列车原点 -15.65m，隧道顶约 -10m。
export const SUBWAY_LEVEL = -16;
export const PLATFORM_FLOOR_Y = SUBWAY_LEVEL + 0.25;
export const TRAIN_BASE_Y = SUBWAY_LEVEL + 0.35;
// 玩家购票后下到的站台落点，以及出站回到地面的落点。
export const platformSpot = (st) => new THREE.Vector3(st.x + 5.2, PLATFORM_FLOOR_Y, st.z + 12);
export const groundSpot = (st) => new THREE.Vector3(st.x + 6, 0.12, st.doorZ + 4);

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
    stations: ['canton', 'shanghai', 'pearl', 'burj', 'skytree', 'taipei', 'airport_main'],
  },
  {
    id: 'S1', name: '2号线 · 山后城线', color: 0xffc857, fare: 15, speed: 26,
    stations: ['petronas', 'wtc', 'kingdom', 'eiffel', 'airport_satellite'],
  },
  {
    id: 'S2', name: '3号线 · 深圳市中心线', color: 0x8affc0, fare: 15, speed: 26,
    stations: ['pingan', 'kk100', 'huarun', 'diwang', 'airport_shenzhen'],
  },
  {
    id: 'X1', name: '城际快线 · 穿山隧道', color: 0xff7aa2, fare: 45, speed: 34,
    stations: ['canton', 'kingdom'], tunnel: true,
  },
  {
    id: 'X2', name: '深港快线 · 山后城↔深圳', color: 0xc79bff, fare: 45, speed: 34,
    stations: ['airport_satellite', 'pingan'], tunnel: true,
  },
  {
    id: 'x3', name: '城市快线 · 主城↔深圳', color: 0xc78bff, fare: 45, speed: 45,
    stations: ['canton', 'airport_main', 'pingan', 'airport_shenzhen'], tunnel: true,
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
  '地下站台比地面上凉快。', '等车的时候看了眼电梯口的站牌。',
  '牛逼',
];

// 全线都在地下：普通线路保持 -15.65m，城际快线靠近巨山时继续下潜到 -40m。
function subwayY(z, line) {
  if (!line.tunnel) return TRAIN_BASE_Y;
  const M = WORLD.mountain;
  const d = Math.abs(z - M.z);
  const ramp = 170;
  const t = clamp((M.halfD + ramp - d) / ramp, 0, 1);
  return THREE.MathUtils.lerp(TRAIN_BASE_Y, SUBWAY_LEVEL - 24, t);
}

// 站牌：用画布画中文，避免依赖外部字体资源。
function makeSign(text, color, w = 10, h = 1.9) {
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
  return new THREE.Mesh(
    new THREE.PlaneGeometry(w, h),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.DoubleSide })
  );
}

// 地面入口站厅 + 电梯井 + 地下站台/轨道。
// 站厅在各地标正门外；站台与列车位于其前方 12 米、地下 16 米处。
function buildStation(scene, station, line, solids) {
  const g = new THREE.Group();
  g.name = `subway-station-${station.id}`;
  scene.add(g);
  const color = new THREE.Color(line.color);
  const cssColor = `#${color.getHexString()}`;
  const dark = new THREE.MeshStandardMaterial({
    color: 0x223146, roughness: 0.72, metalness: 0.3,
    emissive: 0x101c2a, emissiveIntensity: 0.55,
  });
  const glow = new THREE.MeshBasicMaterial({ color: line.color });
  const rail = new THREE.MeshStandardMaterial({ color: 0x4a5c6c, roughness: 0.5, metalness: 0.75 });
  const glass = new THREE.MeshStandardMaterial({
    color: 0x24445d, roughness: 0.2, metalness: 0.55,
    transparent: true, opacity: 0.32, side: THREE.DoubleSide,
  });
  const box = (w, h, d, mat, px, py, pz) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(px, py, pz);
    m.castShadow = true; m.receiveShadow = true;
    g.add(m);
    return m;
  };
  const { x, z } = station;
  const pz = z + 12;                       // 地下站台中心
  const uY = SUBWAY_LEVEL;

  // ---------- 地面：入口站厅、发光屋檐、地铁站牌 ----------
  box(11, 3.4, 6, dark, x, 1.7, z);
  box(12, 0.28, 7, glow, x, 3.55, z);
  box(1.0, 6.5, 1.0, dark, x - 8, 3.25, z);
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.85, 12, 8), glow);
  beacon.position.set(x - 8, 6.9, z);
  g.add(beacon);
  const sign = makeSign(`${station.name} · ${line.id}`, cssColor);
  sign.position.set(x, 5.0, z - 2.9);
  sign.rotation.y = Math.PI;               // 朝向从高楼走来的玩家
  g.add(sign);
  const signBack = sign.clone();
  signBack.position.set(x, 5.0, z + 2.9);
  signBack.rotation.y = 0;
  g.add(signBack);

  // ---------- 电梯井：从地面一直通到地下站台 ----------
  const sx = x + 5.4, sz = z + 2;
  box(3.2, 17.2, 3.2, glass, sx, -7.6, sz);
  for (const ex of [-1.75, 1.75]) {
    box(0.12, 17.2, 3.4, glow, sx + ex, -7.6, sz);
  }
  const down = makeSign('↓ B1 站台', cssColor, 6.2, 1.3);
  down.position.set(sx, 4.5, z - 0.1);
  down.rotation.y = Math.PI;
  g.add(down);

  // ---------- 地下：站台、墙体、顶棚、屏蔽门与轨道 ----------
  box(18, 0.6, 31, dark, x, PLATFORM_FLOOR_Y - 0.3, pz);
  box(18, 0.4, 31, dark, x, uY + 5.8, pz);                       // 顶棚
  for (const wx of [x - 8.9, x + 8.9]) {
    box(0.6, 6, 31, dark, wx, uY + 2.9, pz);
    box(0.18, 0.12, 29, glow, wx + (wx < x ? 0.45 : -0.45), uY + 5.3, pz); // 顶灯带
  }
  for (const wz of [pz - 15.4, pz + 15.4]) {
    box(18, 6, 0.6, dark, x, uY + 2.9, wz);
  }
  // 屏蔽门：透明色带，轨道两侧各一条
  const gate = new THREE.MeshBasicMaterial({ color: line.color, transparent: true, opacity: 0.35 });
  for (const gx of [x - 4.7, x + 4.7]) box(0.16, 1.3, 27, gate, gx, uY + 0.9, pz);
  // 双轨（视觉），列车实际沿线路中心线移动
  box(0.22, 0.12, 30, rail, x - 1.7, uY + 0.06, pz);
  box(0.22, 0.12, 30, rail, x + 1.7, uY + 0.06, pz);
  // 地下站牌：正反两面都可读
  const uSign = makeSign(`${station.name} · B1 · ${line.id}`, cssColor, 8, 1.5);
  uSign.position.set(x, uY + 3.9, pz - 14.9);
  uSign.rotation.y = 0;
  g.add(uSign);
  const uSignBack = uSign.clone();
  uSignBack.position.set(x, uY + 3.9, pz + 14.9);
  uSignBack.rotation.y = Math.PI;
  g.add(uSignBack);
  // 站台黄色安全线
  box(0.35, 0.08, 28, glow, x - 6.6, PLATFORM_FLOOR_Y + 0.05, pz);
  box(0.35, 0.08, 28, glow, x + 6.6, PLATFORM_FLOOR_Y + 0.05, pz);
  // 地下站台照明：只亮地下 20 米范围，由主循环的点光源预算统一裁剪
  const lamp = new THREE.PointLight(line.color, 55, 20, 2);
  lamp.position.set(x, uY + 4.4, pz);
  g.add(lamp);

  // 地下站台四壁：只在地下高度生效，地面车辆/行人完全不受影响
  const wall = (x0, x1, z0, z1) => solids.push({ x0, x1, z0, z1, y0: uY, h: 6.2 });
  wall(x - 9.3, x - 8.5, pz - 15.5, pz + 15.5);
  wall(x + 8.5, x + 9.3, pz - 15.5, pz + 15.5);
  wall(x - 9, x + 9, pz - 15.8, pz - 15.0);
  wall(x - 9, x + 9, pz + 15.0, pz + 15.8);
  return { group: g, beacon, sign, down, uSign };
}

// 地下隧道：沿两站之间的真实路径生成管状隧道，靠近巨山时跟着列车继续下潜。
// 两端各留出 14 米给地下站厅，避免管壁穿过站台。
function buildTunnel(scene, line, a, b) {
  const dx = b.x - a.x, dz = b.z - a.z;
  const len = Math.hypot(dx, dz);
  if (len < 40) return null;
  const trim = Math.min(14, len * 0.18);
  const n = Math.max(16, Math.ceil((len - trim * 2) / 10));
  const pts = [];
  for (let k = 0; k <= n; k++) {
    const along = trim + (len - 2 * trim) * (k / n);
    const z = a.z + dz * (along / len);
    pts.push(new THREE.Vector3(a.x + dx * (along / len), subwayY(z, line), z));
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  const geo = new THREE.TubeGeometry(curve, n * 2, 4.7, 10, false);
  const mat = new THREE.MeshStandardMaterial({
    color: 0x1d2a38, roughness: 0.96, metalness: 0.05, side: THREE.BackSide,
  });
  const tube = new THREE.Mesh(geo, mat);
  tube.name = `subway-tunnel-${line.id}`;
  scene.add(tube);
  // 隧道顶灯：沿中心线等距排布的小灯珠
  const count = Math.max(3, Math.floor(len / 18));
  const lights = new THREE.InstancedMesh(
    new THREE.SphereGeometry(0.2, 8, 6),
    new THREE.MeshBasicMaterial({ color: line.color }), count
  );
  const dummy = new THREE.Object3D();
  for (let i = 0; i < count; i++) {
    const p = curve.getPointAt(count === 1 ? 0 : i / (count - 1));
    dummy.position.set(p.x, p.y + 3.1, p.z);
    dummy.updateMatrix();
    lights.setMatrixAt(i, dummy.matrix);
  }
  lights.instanceMatrix.needsUpdate = true;
  lights.name = `subway-tunnel-lights-${line.id}`;
  scene.add(lights);
  return tube;
}

// 三节编组列车：车身、侧窗、线路色带、车灯与车厢里的 AI 乘客。
function buildTrain(group, line, id) {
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
  // 车头灯：照亮地下隧道管壁（由主循环按距离裁剪）
  const headlight = new THREE.PointLight(0xfff0d0, 38, 24, 2);
  headlight.position.set(0, 2.2, 5.4);
  group.add(headlight);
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
    this.solids = [];        // 地下站台四壁（只影响地下的玩家）
    this.trainsBuilt = 0;
    this.arrivals = 0;
    this.totalFare = 0;
    this.activeTrain = null;
    this.nearStation = null; // 玩家当前所在的地面站厅
  }

  // 由 main.js 传入以高楼门口为基准的站点：{id, name, x, z(入口), doorZ}
  setStations(defs) {
    this.stations = defs.map((s) => ({
      ...s,
      platform: new THREE.Vector3(s.x, TRAIN_BASE_Y, s.z + 12),
      lineIds: SUBWAY_LINES.filter((l) => l.stations.includes(s.id)).map((l) => l.id),
    }));
    // 地面站厅 + 电梯井 + 地下站台
    for (const st of this.stations) {
      const line = SUBWAY_LINES.find((l) => l.stations.includes(st.id));
      if (!line) continue;
      st.visual = buildStation(this.scene, st, line, this.solids);
    }
    // 地下隧道连线：相邻站点之间挖一条管状隧道
    for (const line of SUBWAY_LINES) {
      const pts = line.stations
        .map((id) => this.stations.find((s) => s.id === id))
        .filter(Boolean)
        .map((s) => s.platform);
      for (let i = 0; i < pts.length - 1; i++) buildTunnel(this.scene, line, pts[i], pts[i + 1]);
    }
    // 每条线先放一列自动往返的地铁
    for (const line of SUBWAY_LINES) {
      const from = this.stations.find((s) => s.id === line.stations[0]);
      const to = this.stations.find((s) => s.id === line.stations[line.stations.length - 1]);
      if (from && to) this._createTrain(line, from, to, null, true);
    }
    return this;
  }

  // 玩家附近的高楼地铁站地面入口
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

  // 购票后乘电梯下到地下站台：返回玩家落地位置
  enterPlatform(station) {
    if (!station) return null;
    this.nearStation = station;
    return platformSpot(station);
  }

  // 从地下站台乘电梯回到地面高楼门口
  exitPlatform(station) {
    if (!station) return null;
    this.nearStation = station;
    return groundSpot(station);
  }

  // 买票：扣款成功则出票并在地下站台生成一列地铁。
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
    this.onMessage(`已出票 ${ticket.id} · ${line.name} · ${from.name} → ${to.name} · 请下到 B1 站台候车`);
    return { ok: true, ticket, train, fare: line.fare, balance: this.getBalance(), platform: platformSpot(from) };
  }

  _createTrain(line, from, to, ticket, auto) {
    const id = `TR${String(++this.trainsBuilt).padStart(3, '0')}`;
    const group = new THREE.Group();
    this.scene.add(group);
    buildTrain(group, line, id);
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
    start.y = subwayY(start.z, line);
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

  // 玩家在地下站台按 F 上车（须持有效车票）
  board(train) {
    if (!train || !train.ticket || train.ticket.used) return false;
    if (!['boarding', 'dwell'].includes(train.phase)) return false;
    train.boarded = true;
    train.ticket.used = true;
    this.activeTrain = train;
    this.onMessage(`已上车 ${train.id} · AI 司机驾驶 · ${train.ticket.from} → ${train.ticket.to}`);
    return true;
  }

  // 地下站台附近可登车的列车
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

  // 到站下车：返回目标高楼门口附近的地面落点（乘电梯出站）
  deboard(train) {
    if (!train || train.phase !== 'arrived') return null;
    train.boarded = false;
    this.activeTrain = null;
    train.occupied = false;
    const st = train.route[train.route.length - 1];
    this.nearStation = st;
    return groundSpot(st);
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
        // 地下起点站开门候车；无人购票也按时发车
        const st = t.route[0];
        t.position.set(st.x, subwayY(st.z + 12, line), st.z + 12);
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
        // 车体高度始终贴合隧道中心线（城际线在山底继续下潜）
        t.position.y = damp(t.position.y, subwayY(t.position.z, line), 4.5, dt);
        if (remain < Math.max(1.5, move)) {
          t.position.set(next.x, subwayY(next.z + 12, line), next.z + 12);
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
            this.onMessage(`${line.id} 次列车已抵达终点 ${t.currentStop.name} · 按 F 出站`);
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
