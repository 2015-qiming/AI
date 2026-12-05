// 世界级高楼 1:1 通用骨架 — 东京晴空塔 / 台北 101 / 吉隆坡双子塔 / 世贸中心一号。
// 四栋楼共享可进入大堂、真实楼层、批量主题内饰、电梯与碰撞接口；
// 塔身外观由各自的形状绘制函数提供，全部按真实高度比例建模。
// 楼层数取建筑实际地上层数，主题按 20 套循环，顶层固定为观景台。
import * as THREE from 'three';
import { FLOOR_THEMES, FloorDecorator, decorateFloor, labelTexture } from './landmarks.js';

const TAU = Math.PI * 2;
const LOBBY_H = 7.2;
const T = 0.55;
const DOOR_W = 3.4;
const DOOR_H = 4.2;
const RAIL_H = 0.8;

// 四栋楼的真实数据：总高（含天线）、主体高度（可进入楼层顶端）、层数、
// 观景层高度、占地尺寸、配色与导航标识。
export const WORLD_GIANT_CONFIGS = {
  skytree: {
    name: '东京晴空塔', kind: 'tokyoskytree', flag: 'isTokyoSkytree',
    height: 634, bodyHeight: 450, floors: 31, footprint: 74,
    observations: [350, 450],
    colors: { wall: 0x8fa5b8, facade: 0xdfeaf4, facadeAlt: 0xbcd4e6,
      metal: 0xd6e0ea, glow: 0x7ef0ff, accent: 0x56d8ff, sign: '634 m · 世界第一高塔' },
  },
  taipei101: {
    name: '台北101', kind: 'taipei101', flag: 'isTaipei101',
    height: 508, bodyHeight: 448, floors: 101, footprint: 76,
    observations: [382, 448],
    colors: { wall: 0x6f8497, facade: 0x9fb8ca, facadeAlt: 0x87a5bd,
      metal: 0xdfe8f0, glow: 0x7ef0ff, accent: 0x5ad0ff, sign: '508 m · 101 层' },
  },
  petronas: {
    name: '吉隆坡双子塔', kind: 'petronas', flag: 'isPetronas',
    height: 452, bodyHeight: 378, floors: 88, footprint: 106,
    observations: [170, 378],
    colors: { wall: 0x94a6b6, facade: 0xc8d6e2, facadeAlt: 0xa9bfd1,
      metal: 0xe2eaf2, glow: 0x7ef0ff, accent: 0x5ad0ff, sign: '452 m · 88 层 · 空中连桥' },
  },
  onewtc: {
    name: '世贸中心一号', kind: 'onewtc', flag: 'isOneWTC',
    height: 541, bodyHeight: 417, floors: 104, footprint: 82,
    observations: [417],
    colors: { wall: 0x7e93a6, facade: 0xb9d3e4, facadeAlt: 0x9fc0d8,
      metal: 0xe6eef5, glow: 0x7ef0ff, accent: 0x5ad0ff, sign: '541 m · 104 层' },
  },
  kingdomtower: {
    // 吉达塔（王国塔）：规划建筑高度至少 1008 米、167 层，
    // 最高楼层/观景层约 638 米，其余为退台塔冠与天线。
    name: '国王塔', kind: 'kingdomtower', flag: 'isKingdomTower',
    height: 1008, bodyHeight: 638, floors: 167, footprint: 96,
    observations: [630, 638],
    colors: { wall: 0x8a806e, facade: 0xd6c7ab, facadeAlt: 0xbda985,
      metal: 0xe8d9b8, glow: 0xffe2a0, accent: 0xffc96b, sign: '1008 m · 167 层 · 世界第一高楼' },
  },
};

const _mats = {};
function matsFor(cfg) {
  const key = cfg.kind;
  if (_mats[key]) return _mats[key];
  const c = cfg.colors;
  const m = {
    wall: new THREE.MeshStandardMaterial({ color: c.wall, roughness: 0.85 }),
    wallDark: new THREE.MeshStandardMaterial({ color: 0x454e5a, roughness: 0.9 }),
    floor: new THREE.MeshStandardMaterial({ color: 0x39414d, roughness: 0.62, metalness: 0.16 }),
    ceiling: new THREE.MeshStandardMaterial({ color: 0x20242b, roughness: 1 }),
    glass: new THREE.MeshStandardMaterial({ color: 0x0d1b26, emissive: 0x1b3444,
      emissiveIntensity: 0.85, roughness: 0.1, metalness: 0.85 }),
    facade: new THREE.MeshStandardMaterial({ color: c.facade, emissive: 0x1c3047,
      emissiveIntensity: 0.35, roughness: 0.3, metalness: 0.65,
      transparent: true, opacity: 0.62, side: THREE.DoubleSide, depthWrite: false }),
    facadeAlt: new THREE.MeshStandardMaterial({ color: c.facadeAlt, emissive: 0x1c3047,
      emissiveIntensity: 0.35, roughness: 0.3, metalness: 0.65,
      transparent: true, opacity: 0.62, side: THREE.DoubleSide, depthWrite: false }),
    metal: new THREE.MeshStandardMaterial({ color: c.metal, roughness: 0.3, metalness: 0.82 }),
    gold: new THREE.MeshStandardMaterial({ color: 0xd9a441, emissive: 0x5a3d12,
      emissiveIntensity: 0.5, roughness: 0.3, metalness: 0.75 }),
    deck: new THREE.MeshStandardMaterial({ color: 0x42566a, roughness: 0.5, metalness: 0.4 }),
    reception: new THREE.MeshStandardMaterial({ color: 0x6d4a30, roughness: 0.7 }),
    sofa: new THREE.MeshStandardMaterial({ color: 0x394b5e, roughness: 0.9 }),
    glow: new THREE.MeshBasicMaterial({ color: c.glow }),
    accent: new THREE.MeshBasicMaterial({ color: c.accent }),
    red: new THREE.MeshBasicMaterial({ color: 0xff5a6e }),
    deckLight: new THREE.MeshBasicMaterial({ color: 0xffe9b0 }),
  };
  _mats[key] = m;
  return m;
}

// 通用选址：在市中心挑一块不与已有展示建筑冲突的街区。
export function planWorldGiant(layout, R, occupied, shape, count = 1, center = { x: 0, z: 0 }) {
  const cfg = WORLD_GIANT_CONFIGS[shape];
  const overlap = (a, b) => a.x0 < b.x1 && a.x1 > b.x0 && a.z0 < b.z1 && a.z1 > b.z0;
  // center 允许在山后城等远离原点的城区选址（默认主城中心）。
  const blocks = layout.blockRects.slice().sort((a, b) =>
    Math.hypot(a.cx - center.x, a.cz - center.z) - Math.hypot(b.cx - center.x, b.cz - center.z));
  const w = cfg.footprint, d = cfg.footprint;
  const specs = [];
  for (const b of blocks) {
    if (specs.length >= count) break;
    const foot = { x0: b.cx - w / 2, x1: b.cx + w / 2, z0: b.cz - d / 2, z1: b.cz + d / 2 };
    if (occupied.some((o) => overlap(foot, o))) continue;
    specs.push({
      ...foot, height: cfg.height, bodyHeight: cfg.bodyHeight, floors: cfg.floors,
      kind: cfg.kind, shape, [cfg.flag]: true, isFloorLandmark: true,
      name: cfg.name, doorX: b.cx, lobbyH: LOBBY_H,
    });
  }
  return specs;
}

// 楼身在给定高度的近似半径，供导航/小地图与测试使用。
export function worldGiantRadiusAt(shape, y) {
  const cfg = WORLD_GIANT_CONFIGS[shape];
  const t = Math.max(0, Math.min(1, y / cfg.bodyHeight));
  const base = shape === 'petronas' ? 21 : shape === 'onewtc' ? 34
    : shape === 'taipei101' ? 26 : shape === 'kingdomtower' ? 30 : 24;
  const top = shape === 'petronas' ? 9 : shape === 'onewtc' ? 17
    : shape === 'taipei101' ? 12 : shape === 'kingdomtower' ? 8 : 5;
  return base * (1 - t) + top * t;
}

// ---------------------------------------------------------------- 外观
function ring(group, cx, cz, y, r, mat, tube = 0.35, seg = 40) {
  const m = new THREE.Mesh(new THREE.TorusGeometry(r, tube, 6, seg), mat);
  m.rotation.x = Math.PI / 2;
  m.position.set(cx, y, cz);
  group.add(m);
  return m;
}
function spire(group, cx, cz, from, to, r0, r1, mat) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, to - from, 12), mat);
  m.position.set(cx, (from + to) / 2, cz);
  group.add(m);
  return m;
}
function signBoard(group, cx, cz, y, zOffset, text, sub, M) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(26, 5.2),
    new THREE.MeshBasicMaterial({ map: labelTexture(text, sub), side: THREE.DoubleSide }));
  m.position.set(cx, y, cz + zOffset);
  group.add(m);
  return m;
}

// 东京晴空塔：三脚基座 + 锥形网格塔身 + 350m 天望甲板 + 450m 天望回廊 + 天线。
function buildSkytree(group, cx, cz, cfg, M) {
  const body = cfg.bodyHeight;
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * TAU;
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 3.6, 122, 8), M.metal);
    leg.position.set(cx + Math.sin(a) * 11, 61, cz + Math.cos(a) * 11);
    leg.rotation.z = Math.sin(a) * 0.08;
    leg.rotation.x = -Math.cos(a) * 0.08;
    group.add(leg);
  }
  const segs = 16;
  for (let i = 0; i < segs; i++) {
    const y0 = (i / segs) * body, y1 = ((i + 1) / segs) * body;
    const r0 = 24 * (1 - (y0 / body) * 0.82), r1 = 24 * (1 - (y1 / body) * 0.82);
    const seg = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, y1 - y0 + 0.25, 12),
      i % 2 ? M.facade : M.facadeAlt);
    seg.position.set(cx, (y0 + y1) / 2, cz);
    group.add(seg);
  }
  for (let y = 60; y < body; y += 42) {
    ring(group, cx, cz, y, 24 * (1 - (y / body) * 0.82) + 0.6, M.glow, 0.32, 32);
  }
  for (const y of cfg.observations) {
    const r = y === 350 ? 18 : 12;
    const deck = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 5, 24), M.deck);
    deck.position.set(cx, y, cz);
    group.add(deck);
    ring(group, cx, cz, y + 2.8, r + 0.6, M.glow, 0.5, 32);
    signBoard(group, cx, cz, y + 7, r + 1.4, `${y}F 观景台`, `${y} 米 · 天望${y === 350 ? '甲板' : '回廊'}`, M);
  }
  spire(group, cx, cz, body, cfg.height, 2.2, 0.28, M.metal);
  for (let i = 0; i < 4; i++) {
    ring(group, cx, cz, body + 24 + i * 42, 1.5 - i * 0.25, M.red, 0.16, 16);
  }
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(1.1, 10, 8), M.red);
  beacon.position.set(cx, cfg.height, cz);
  group.add(beacon);
}

// 台北 101：八段倒梯形模块 + 风阻尼球 + 尖顶。
function buildTaipei101(group, cx, cz, cfg, M) {
  const body = cfg.bodyHeight;
  const modules = 8, mh = body / modules;
  for (let i = 0; i < modules; i++) {
    const y0 = i * mh, y1 = (i + 1) * mh;
    const rB = 25 - i * 1.7, rT = 25 - (i + 1) * 1.7 + 2.4;
    const seg = new THREE.Mesh(new THREE.CylinderGeometry(rT, rB, mh, 4),
      i % 2 ? M.facade : M.facadeAlt);
    seg.rotation.y = Math.PI / 4;
    seg.position.set(cx, (y0 + y1) / 2, cz);
    group.add(seg);
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(rT + 1.2, rT + 1.2, 0.9, 4), M.metal);
    rim.rotation.y = Math.PI / 4;
    rim.position.set(cx, y1, cz);
    group.add(rim);
  }
  // 风阻尼球：真实建筑 87–92 层的金色调谐质量阻尼器。
  const damper = new THREE.Mesh(new THREE.SphereGeometry(5.4, 20, 12), M.gold);
  damper.position.set(cx, 392, cz);
  group.add(damper);
  for (const y of [350, 382]) {
    ring(group, cx, cz, y, 15 - (y - 350) * 0.12, M.glow, 0.4, 32);
  }
  signBoard(group, cx, cz, 388, 18, '台北101', '382 m · 观景台', M);
  spire(group, cx, cz, body, cfg.height, 3.2, 0.3, M.metal);
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 8), M.red);
  beacon.position.set(cx, cfg.height, cz);
  group.add(beacon);
}

// 吉隆坡双子塔：两座八角塔 + 170m 空中连桥 + 尖顶。
function buildPetronas(group, cx, cz, cfg, M) {
  const body = cfg.bodyHeight;
  const gap = 46;
  const xs = [cx - gap / 2, cx + gap / 2];
  for (const tx of xs) {
    const segs = 12, sh = body / segs;
    for (let i = 0; i < segs; i++) {
      const r0 = 18 - i * 0.72, r1 = 18 - (i + 1) * 0.72;
      const seg = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, sh + 0.12, 8),
        i % 2 ? M.facade : M.facadeAlt);
      seg.position.set(tx, (i + 0.5) * sh, cz);
      group.add(seg);
    }
    ring(group, tx, cz, 170, 10.5, M.glow, 0.4, 32);
    spire(group, tx, cz, body, cfg.height, 2.4, 0.25, M.metal);
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.9, 10, 8), M.red);
    tip.position.set(tx, cfg.height, cz);
    group.add(tip);
  }
  // 空中连桥：两塔 41–42 层之间，约 170 米高。
  const bridge = new THREE.Mesh(new THREE.BoxGeometry(gap + 10, 6, 8), M.glass);
  bridge.position.set(cx, 170, cz);
  group.add(bridge);
  const bridgeLight = new THREE.Mesh(new THREE.BoxGeometry(gap + 12, 0.25, 8.4), M.accent);
  bridgeLight.position.set(cx, 173.2, cz);
  group.add(bridgeLight);
  signBoard(group, cx, cz, 180, 6, '吉隆坡双子塔', '170 m · 空中连桥', M);
}

// 世贸中心一号：切角八边形塔身 + 玻璃塔冠 + 541m 天线。
function buildOneWTC(group, cx, cz, cfg, M) {
  const body = cfg.bodyHeight;
  const segs = 16, sh = body / segs;
  for (let i = 0; i < segs; i++) {
    const r0 = 34 - i * 1.05, r1 = 34 - (i + 1) * 1.05;
    const seg = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, sh + 0.12, 8),
      i % 2 ? M.facade : M.facadeAlt);
    seg.rotation.y = Math.PI / 8;
    seg.position.set(cx, (i + 0.5) * sh, cz);
    group.add(seg);
  }
  const crown = new THREE.Mesh(new THREE.CylinderGeometry(17, 14, 20, 8), M.glass);
  crown.rotation.y = Math.PI / 8;
  crown.position.set(cx, body - 10, cz);
  group.add(crown);
  ring(group, cx, cz, body, 18, M.glow, 0.6, 48);
  signBoard(group, cx, cz, body + 8, 20, '世贸中心一号', '417 m · 104 层', M);
  spire(group, cx, cz, body, cfg.height, 2.6, 0.3, M.metal);
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 8), M.red);
  beacon.position.set(cx, cfg.height, cz);
  group.add(beacon);
}

// 国王塔（吉达塔）：三片弧形扶壁围绕渐收回缩的塔身，
// 638 米为最高楼层/观景层，其上为退台塔冠与 1008 米天线。
function buildKingdomTower(group, cx, cz, cfg, M) {
  const body = cfg.bodyHeight;
  // 中央塔身：18 段逐渐收分，六边形切面呼应实际的三瓣平面。
  const segs = 18, sh = body / segs;
  for (let i = 0; i < segs; i++) {
    const r0 = 28 - i * 1.22, r1 = 28 - (i + 1) * 1.22;
    const seg = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, sh + 0.15, 6),
      i % 2 ? M.facade : M.facadeAlt);
    seg.rotation.y = Math.PI / 6;
    seg.position.set(cx, (i + 0.5) * sh, cz);
    group.add(seg);
  }
  // 三片扶壁在不同高度收尾，形成吉达塔标志性的阶梯式退台。
  const wings = [
    { end: 250, len: 20 },
    { end: 430, len: 16 },
    { end: body, len: 12 },
  ];
  wings.forEach((w, k) => {
    const angle = (k / 3) * TAU;
    const ux = Math.sin(angle), uz = Math.cos(angle);
    const steps = 4, stepH = w.end / steps;
    for (let i = 0; i < steps; i++) {
      const t = (i + 0.5) / steps;
      const r = 28 - t * (w.end / body) * 20;
      const fin = new THREE.Mesh(
        new THREE.BoxGeometry(3.4, stepH + 0.2, w.len * (1 - t * 0.45)),
        i % 2 ? M.metal : M.facadeAlt);
      fin.rotation.y = angle;
      fin.position.set(cx + ux * (r - 3), (i + 0.5) * stepH, cz + uz * (r - 3));
      group.add(fin);
    }
    const cap = new THREE.Mesh(new THREE.BoxGeometry(4, 0.5, w.len * 0.6), M.glow);
    cap.rotation.y = angle;
    cap.position.set(cx + ux * (28 - 20 * (w.end / body) - 3), w.end + 0.3,
      cz + uz * (28 - 20 * (w.end / body) - 3));
    group.add(cap);
  });
  // 630 米天空露台与 638 米最高观景层。
  ring(group, cx, cz, 630, 9.5, M.glow, 0.55, 48);
  ring(group, cx, cz, body, 8, M.accent, 0.6, 48);
  signBoard(group, cx, cz, 600, 22, '国王塔', '1008 m · 167 层', M);
  // 顶部退台塔冠 + 天线：从最高楼层延伸到规划建筑高度。
  const crown = new THREE.Mesh(new THREE.CylinderGeometry(4.5, 8, 60, 6), M.glass);
  crown.position.set(cx, body + 30, cz);
  group.add(crown);
  spire(group, cx, cz, body + 60, cfg.height, 4.5, 0.28, M.metal);
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(1.1, 10, 8), M.red);
  beacon.position.set(cx, cfg.height, cz);
  group.add(beacon);
}

function buildExterior(group, spec, cfg, M) {
  const cx = (spec.x0 + spec.x1) / 2, cz = (spec.z0 + spec.z1) / 2;
  switch (spec.shape) {
    case 'skytree': buildSkytree(group, cx, cz, cfg, M); break;
    case 'taipei101': buildTaipei101(group, cx, cz, cfg, M); break;
    case 'petronas': buildPetronas(group, cx, cz, cfg, M); break;
    case 'onewtc': buildOneWTC(group, cx, cz, cfg, M); break;
    case 'kingdomtower': buildKingdomTower(group, cx, cz, cfg, M); break;
  }
}

// 批量绘制楼板与发光边：几十到上百层也只占两个绘制调用。
function flushSlabs(group, slabs, edges) {
  let count = 0;
  const batches = [
    [slabs, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.62, metalness: 0.16 })],
    [edges, new THREE.MeshBasicMaterial({ color: 0xffffff })],
  ];
  for (const [items, material] of batches) {
    if (!items.length) continue;
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), material, items.length);
    const dummy = new THREE.Object3D(), color = new THREE.Color();
    items.forEach((b, i) => {
      dummy.position.set(b.x, b.y, b.z);
      // 几何体是单位立方体，必须按每项宽/高/深缩放，否则楼板只有 1 米宽。
      dummy.scale.set(b.bw ?? 1, b.bh ?? 1, b.bd ?? 1);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      mesh.setColorAt(i, color.setHex(b.color));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    group.add(mesh);
    count += items.length;
  }
  return count;
}

// 通用创建：大堂 → 外观 → 真实楼层内饰 → 顶层观景台护栏。
export function createWorldGiant(scene, spec) {
  const cfg = WORLD_GIANT_CONFIGS[spec.shape];
  const M = matsFor(cfg);
  const group = new THREE.Group();
  group.name = `landmark-${cfg.name}`;
  scene.add(group);

  const { x0, z0, x1, z1, doorX } = spec;
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const w = x1 - x0, d = z1 - z0;
  const total = cfg.floors;
  const body = cfg.bodyHeight;
  const solids = [];
  const addSolid = (ax, az, bx, bz, y0, h) => {
    const s = { x0: Math.min(ax, bx), x1: Math.max(ax, bx),
      z0: Math.min(az, bz), z1: Math.max(az, bz) };
    if (y0 !== undefined) s.y0 = y0;
    if (h !== undefined) s.h = h;
    solids.push(s);
  };
  const box = (bw, bh, bd, mat, x, y, z) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd), mat);
    mesh.position.set(x, y, z);
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };

  // ---- 可进入大堂
  box(w, 0.18, d, M.floor, cx, 0.09, cz);
  box(w, 0.3, d, M.ceiling, cx, LOBBY_H, cz);
  box(T, LOBBY_H, d, M.wall, x0 + T / 2, LOBBY_H / 2, cz);
  box(T, LOBBY_H, d, M.wall, x1 - T / 2, LOBBY_H / 2, cz);
  addSolid(x0, z0, x0 + T, z1);
  addSolid(x1 - T, z0, x1, z1);
  box(w, LOBBY_H, T, M.wall, cx, LOBBY_H / 2, z0 + T / 2);
  addSolid(x0, z0, x1, z0 + T);
  const doorHalf = DOOR_W / 2;
  const leftW = (doorX - doorHalf) - x0;
  const rightW = x1 - (doorX + doorHalf);
  if (leftW > 0.2) {
    box(leftW, LOBBY_H, T, M.wall, x0 + leftW / 2, LOBBY_H / 2, z1 - T / 2);
    addSolid(x0, z1 - T, doorX - doorHalf, z1);
  }
  if (rightW > 0.2) {
    box(rightW, LOBBY_H, T, M.wall, x1 - rightW / 2, LOBBY_H / 2, z1 - T / 2);
    addSolid(doorX + doorHalf, z1 - T, x1, z1);
  }
  box(DOOR_W, LOBBY_H - DOOR_H, T, M.wallDark, doorX,
    DOOR_H + (LOBBY_H - DOOR_H) / 2, z1 - T / 2);
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(Math.min(w - 4, 26), 4),
    new THREE.MeshBasicMaterial({ map: labelTexture(cfg.name, cfg.colors.sign), side: THREE.DoubleSide }));
  sign.position.set(doorX, DOOR_H + 2, z1 + 0.16);
  group.add(sign);
  box(DOOR_W - 0.3, DOOR_H - 0.2, 0.1, M.glass, doorX, DOOR_H / 2, z1 + 0.05);
  for (const s of [-1, 1]) {
    box(0.22, DOOR_H, T + 0.4, M.wallDark, doorX + s * doorHalf, DOOR_H / 2, z1 - T / 2);
  }
  const recvZ = z0 + T + 3;
  box(8, 1.1, 1.5, M.reception, cx, 0.55, recvZ);
  addSolid(cx - 4, recvZ - 0.75, cx + 4, recvZ + 0.75);
  for (const s of [-1, 1]) {
    const sx = cx + s * (w / 2 - 3.5);
    box(2.6, 0.5, 3.4, M.sofa, sx, 0.3, cz + 1.5);
    addSolid(sx - 1.3, cz - 0.2, sx + 1.3, cz + 3.2);
  }
  const elevator = new THREE.Vector3(cx, 0, z0 + T + 1.2);
  box(3.6, 4.0, 0.16, M.metal, elevator.x, 2.0, z0 + T + 0.12);
  box(2.0, 3.4, 0.18, M.glass, elevator.x, 1.7, z0 + T + 0.22);
  box(0.35, 0.55, 0.12, M.accent, elevator.x + 2.2, 1.4, z0 + T + 0.16);

  buildExterior(group, spec, cfg, M);

  // ---- 真实楼层：主题按 20 套循环，顶层固定观景台。
  const decorator = new FloorDecorator(group);
  const slabs = [], edges = [], themes = [];
  for (let n = 1; n <= total; n++) {
    const y = (n / total) * body;
    const theme = n === total ? FLOOR_THEMES[FLOOR_THEMES.length - 1]
      : FLOOR_THEMES[((n - 1) % (FLOOR_THEMES.length - 1)) + 1];
    themes.push(theme);
    const rw = Math.max(10, Math.min(w - 4, 26));
    const rd = Math.max(10, Math.min(d - 4, 26));
    slabs.push({ x: cx, y: y - 0.17, z: cz, bw: rw, bh: 0.34, bd: rd, color: theme.main });
    edges.push({ x: cx, y: y + 0.03, z: cz + rd / 2 - 0.2, bw: rw, bh: 0.06, bd: 0.3, color: theme.accent });
    edges.push({ x: elevator.x, y: y + 0.05, z: elevator.z, bw: 2.2, bh: 0.06, bd: 2.2, color: cfg.colors.glow });
    decorateFloor({
      n, y,
      x0: cx - rw / 2, x1: cx + rw / 2, z0: cz - rd / 2, z1: cz + rd / 2,
      elevator, decorator, addSolid, theme,
    });
  }
  const slabCount = flushSlabs(group, slabs, edges);
  const decorCount = decorator.flush();

  // 顶层观景台：低矮护栏防坠落但不挡视野，设备放角落。
  const back = cz + Math.min(d - 4, 26) / 2 - 0.6;
  const half = Math.max(10, Math.min(w - 4, 26)) / 2;
  addSolid(cx - half, back - 0.2, cx + half, back + 0.2, body, RAIL_H);
  addSolid(cx - half, cz, cx - half + 0.3, back, body, RAIL_H);
  addSolid(cx + half - 0.3, cz, cx + half, back, body, RAIL_H);

  const outside = new THREE.Vector3(doorX, 0, z1 + 3.2);
  const inside = new THREE.Vector3(doorX, 0, z1 - 3.4);
  const spotAt = (n) => {
    const y = n <= 0 ? 0 : (n / total) * body;
    return new THREE.Vector3(cx, y, cz + 1.6);
  };

  return {
    id: group.name, spec, group, solids, beds: [], register: null,
    outside, inside, door: new THREE.Vector3(doorX, 0, z1),
    bounds: { x0, z0, x1, z1 },
    isTower: true, isLandmark: false, isFloorLandmark: true,
    [cfg.flag]: true,
    name: cfg.name, height: cfg.height, bodyHeight: body,
    totalFloors: total, deckY: body, railH: RAIL_H,
    observationY: cfg.observations[cfg.observations.length - 1],
    floors: Array.from({ length: total }, (_, i) => i + 1),
    floorThemes: themes,
    decorCount: decorCount + slabCount,
    floorY: (n) => (n <= 0 ? 0 : n >= total ? body : (n / total) * body),
    elevator, roofSpot: spotAt(total), spotAt,
    contains(p, pad = 0) {
      return p.x > x0 - pad && p.x < x1 + pad && p.z > z0 - pad && p.z < z1 + pad;
    },
  };
}
