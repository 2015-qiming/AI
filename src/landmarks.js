// 888 米地标，可走进并乘电梯上升 — 每座 20 层。
// 结构与室内空间一致（spec / group / solids / door / outside / inside /
// contains），因此现有的进出、碰撞切换与导航系统无需改动。
// 额外字段（isLandmark / floors / floorY / spotAt）驱动
// 电梯面板，可直达任意 20 层。
import * as THREE from 'three';

export const LANDMARK_HEIGHT = 888;
export const LANDMARK_FLOORS = 20;
export const LANDMARK_NAMES = ['中心大厦', '中心大厦2', '中心大厦3'];

const LOBBY_H = 7.2;          // 一层大堂的天花板高度
const T = 0.75;               // 墙厚
const DOOR_W = 3.2;
const DOOR_H = 4.0;
const RAIL_H = 0.2; // 低矮护栏：防止玩家坠落但不遮挡视野

// 20 层地标的每一层都有不同用途和配色。
// 名称也会显示在电梯面板里，让玩家知道各层有什么。
export const FLOOR_THEMES = [
  { name: '大堂',       kind: 'lobby',       main: 0x5d7388, accent: 0x7ef0ff },
  { name: '咖啡厅',     kind: 'cafe',        main: 0x8a5c3c, accent: 0xffcf7a },
  { name: '中餐厅',     kind: 'dining',      main: 0x9d3b3b, accent: 0xff8a6a },
  { name: '健身中心',   kind: 'gym',         main: 0x3e6b7a, accent: 0x66e0ff },
  { name: '空中泳池',   kind: 'pool',        main: 0x2a7fa8, accent: 0x7ff0ff },
  { name: '会议中心',   kind: 'meeting',     main: 0x4d5a86, accent: 0xa8c8ff },
  { name: '联合办公',   kind: 'office',      main: 0x596f7c, accent: 0x9ee6ff },
  { name: '图书馆',     kind: 'library',     main: 0x6b5a45, accent: 0xffd79a },
  { name: '艺术画廊',   kind: 'gallery',     main: 0x7a5b86, accent: 0xffa8e6 },
  { name: '放映厅',     kind: 'theatre',     main: 0x332b4d, accent: 0xd18cff },
  { name: '交易大厅',   kind: 'trading',     main: 0x2f6d5b, accent: 0x7dffc2 },
  { name: '数据中心',   kind: 'server',      main: 0x273a4a, accent: 0x4de8ff },
  { name: '酒店客房',   kind: 'hotel',       main: 0x6b5566, accent: 0xffb6d8 },
  { name: '水疗中心',   kind: 'spa',         main: 0x4a7f74, accent: 0x9effd8 },
  { name: '儿童乐园',   kind: 'kids',        main: 0xb06a3a, accent: 0xffd24d },
  { name: '空中花园',   kind: 'garden',      main: 0x2f7a4a, accent: 0x9dff8a },
  { name: '科技实验室', kind: 'lab',         main: 0x3d5b8c, accent: 0x8ab4ff },
  { name: '观景餐厅',   kind: 'skybar',      main: 0x8a4b5c, accent: 0xff9fc2 },
  { name: '贵宾休息室', kind: 'lounge',      main: 0x6a5b3d, accent: 0xffd98a },
  { name: '星空酒廊',   kind: 'lounge',      main: 0x5b4b7a, accent: 0xc7a8ff },
  { name: '顶层观景台', kind: 'observation', main: 0x41627f, accent: 0x7ef0ff },
];

// 索引 0 是临街大堂；1..20 层对应条目 1..20。
export const themeForFloor = (n) => FLOOR_THEMES[Math.max(1, Math.min(FLOOR_THEMES.length - 1, n))];

// 真实楼层（最高上百层）循环使用 20 套主题，顶层固定为观景台。
export const themeForRealFloor = (n, total) =>
  n >= total ? FLOOR_THEMES[FLOOR_THEMES.length - 1]
    : FLOOR_THEMES[((n - 1) % (FLOOR_THEMES.length - 1)) + 1];
export const themesForFloors = (total) =>
  Array.from({ length: total }, (_, i) => themeForRealFloor(i + 1, total));

// 圆形楼板 / 灯环 / 电梯标记批量绘制：上百层也只占三个绘制调用。
export function flushCurvedSlabs(group, slabs, rings, markers) {
  const batches = [
    [slabs, new THREE.CylinderGeometry(1, 1, 1, 24),
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.62, metalness: 0.16 })],
    [rings, new THREE.TorusGeometry(1, 0.006, 6, 24).rotateX(Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xffffff })],
    [markers, new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshBasicMaterial({ color: 0xffffff })],
  ];
  let count = 0;
  const dummy = new THREE.Object3D(), color = new THREE.Color();
  for (const [items, geometry, material] of batches) {
    if (!items.length) continue;
    const mesh = new THREE.InstancedMesh(geometry, material, items.length);
    items.forEach((b, i) => {
      dummy.position.set(b.x, b.y, b.z);
      dummy.rotation.set(0, b.ry ?? 0, 0);
      dummy.scale.set(b.sx ?? b.r ?? 1, b.sy ?? 1, b.sz ?? b.r ?? 1);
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

// 整座塔的家具用两个 InstancedMesh 绘制（实体 +
// 发光部分）。即使 20 层各自布置，在手机上也很便宜：
// 每件陈设不增加绘制调用，且共用一个单位盒体几何体。
export class FloorDecorator {
  constructor(group) {
    this.group = group;
    this.solid = [];
    this.glow = [];
  }
  box(bw, bh, bd, x, y, z, color) {
    this.solid.push({ bw, bh, bd, x, y, z, color });
  }
  glowBox(bw, bh, bd, x, y, z, color) {
    this.glow.push({ bw, bh, bd, x, y, z, color });
  }
  flush() {
    const batches = [
      [this.solid, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.72, metalness: 0.15 })],
      [this.glow, new THREE.MeshBasicMaterial({ color: 0xffffff })],
    ];
    let count = 0;
    for (const [items, material] of batches) {
      if (!items.length) continue;
      const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), material, items.length);
      const dummy = new THREE.Object3D();
      const color = new THREE.Color();
      items.forEach((b, i) => {
        dummy.position.set(b.x, b.y, b.z);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        mesh.setColorAt(i, color.setHex(b.color));
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      this.group.add(mesh);
      count += items.length;
    }
    return count;
  }
}

// 为某一层布置主题室内。`decorator` 批量绘制视觉元素，
// `addSolid` 注册少数需要阻挡玩家的大件。
export function decorateFloor({ n, y, x0, x1, z0, z1, elevator, decorator, addSolid, theme }) {
  const t = theme || themeForFloor(n);
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const halfW = Math.max(3, (x1 - x0) / 2 - 2.4);
  const halfD = Math.max(3, (z1 - z0) / 2 - 2.4);
  const at = (u, v) => ({ x: cx + u * halfW, z: cz + v * halfD });
  // 每一层都要保持电梯出口和传送落点畅通。
  const clear = (x, z, pad = 2.4) =>
    Math.hypot(x - elevator.x, z - elevator.z) > pad &&
    Math.hypot(x - cx, z - (cz + 1.6)) > pad;
  const put = (w, h, d, x, z, color = t.main, solid = true) => {
    if (!clear(x, z, Math.max(w, d) / 2 + 1.4)) return;
    decorator.box(w, h, d, x, y + h / 2, z, color);
    if (solid) addSolid(x - w / 2, z - d / 2, x + w / 2, z + d / 2, y, h);
  };
  const glow = (w, d, x, z, color = t.accent) => {
    decorator.glowBox(w, 0.08, d, x, y + 0.07, z, color);
  };

  // 每层都有天花板灯架和矮隔断，让每一层像一个房间，
  // 而不是塔内空荡荡的一块板。
  glow(x1 - x0 - 3.2, 0.5, cx, z0 + 1.9, t.accent);
  glow(x1 - x0 - 3.2, 0.5, cx, z1 - 1.9, t.accent);
  glow(0.5, z1 - z0 - 3.2, x0 + 1.9, cz, t.accent);
  glow(0.5, z1 - z0 - 3.2, x1 - 1.9, cz, t.accent);
  put(halfW * 1.4, 1.5, 0.32, cx, z0 + 2.6, t.main, true);

  const slots = [
    [-0.62, -0.6], [0.62, -0.6], [-0.62, 0.62], [0.62, 0.62],
    [-0.62, 0], [0.62, 0], [0, -0.62],
  ];
  const forSlots = (fn) => slots.forEach(([u, v]) => { const p = at(u, v); fn(p.x, p.z); });

  switch (t.kind) {
    case 'cafe':
    case 'dining':
    case 'skybar': {
      forSlots((x, z) => {
        put(3.0, 0.95, 3.0, x, z, t.main);
        put(3.4, 0.08, 3.4, x, z, t.accent, false);
        for (const s of [-1, 1]) put(0.8, 0.85, 0.8, x + s * 2.0, z, t.main, false);
      });
      put(6, 1.2, 1.5, cx, z0 + 4.2, t.accent, true);
      break;
    }
    case 'gym':
    case 'kids': {
      forSlots((x, z) => {
        put(4.2, 0.32, 1.6, x, z, t.main);
        put(0.4, 2.2, 0.4, x - 1.6, z, t.accent, false);
        put(0.4, 2.2, 0.4, x + 1.6, z, t.accent, false);
      });
      glow(8, 8, cx, cz - 1, t.accent);
      break;
    }
    case 'pool':
    case 'spa': {
      glow(halfW * 1.5, halfD * 1.2, cx, cz - 0.8, t.accent);
      for (const s of [-1, 1]) {
        put(2.4, 0.5, 5.5, cx + s * halfW * 0.72, cz, t.main);
        put(1.8, 0.16, 2.6, cx + s * halfW * 0.72, cz + 4, t.accent, false);
      }
      break;
    }
    case 'meeting':
    case 'office':
    case 'trading': {
      forSlots((x, z) => {
        put(4.6, 0.85, 2.0, x, z, t.main);
        put(2.4, 0.06, 1.4, x, z, t.accent, false);
        for (const s of [-1, 1]) put(0.9, 1.0, 0.9, x + s * 3.0, z, t.main, false);
      });
      // 交易大厅里由实时屏幕组成的墙
      if (t.kind === 'trading') {
        for (let i = -2; i <= 2; i++) decorator.glowBox(3.2, 2.1, 0.1, cx + i * 4.0, y + 3.4, z0 + 1.4, t.accent);
      }
      break;
    }
    case 'library':
    case 'gallery':
    case 'server': {
      forSlots((x, z) => {
        for (let i = 0; i < 3; i++) {
          put(4.6, 2.6 - i * 0.2, 0.7, x, z - 1.2 + i * 1.2, t.main);
          glow(3.8, 0.12, x, z - 0.8 + i * 1.2, t.accent);
        }
      });
      break;
    }
    case 'theatre': {
      for (let row = 0; row < 4; row++) {
        for (const s of [-1, 1]) put(4.0, 0.7, 1.2, cx + s * halfW * 0.45, cz - 5 + row * 2.6, t.main, row < 2);
      }
      put(halfW * 1.2, 0.3, 2.0, cx, z0 + 4.0, t.accent, true);
      glow(halfW * 1.3, 2.4, cx, z0 + 2.4, t.accent);
      break;
    }
    case 'hotel':
    case 'lounge': {
      forSlots((x, z) => {
        put(3.4, 0.55, 2.6, x, z, t.main);
        put(2.8, 0.9, 0.35, x, z - 1.2, t.main, false);
        put(1.8, 0.12, 1.2, x + 1.0, z, t.accent, false);
      });
      break;
    }
    case 'garden': {
      forSlots((x, z) => {
        decorator.box(2.0, 0.8, 2.0, x, y + 0.4, z, 0x8a5a3c);
        const leaf = decorator.box(3.2, 2.4, 3.2, x, y + 2.0, z, t.main);
        void leaf;
        glow(3.6, 3.6, x, z, t.accent);
      });
      break;
    }
    case 'lab': {
      forSlots((x, z) => {
        put(3.8, 1.0, 2.2, x, z, t.main);
        put(2.2, 0.08, 1.4, x, z, t.accent, false);
        put(0.5, 2.4, 0.5, x + 1.8, z - 0.8, t.accent, false);
      });
      break;
    }
    case 'observation': {
      // 顶层保持开阔：只放几台观景望远镜和发光女儿墙
      for (const s of [-1, 1]) {
        put(0.9, 1.3, 0.9, cx + s * halfW * 0.62, cz - 2, t.main);
        put(0.6, 0.5, 1.6, cx, cz + s * halfD * 0.62, t.accent, false);
      }
      break;
    }
    default: {
      forSlots((x, z) => put(2.8, 0.9, 2.8, x, z, t.main));
    }
  }
}

// ------------------------------------------------------------------ 材质
const _m = {};
function mats() {
  if (_m.ready) return _m;
  _m.wall = new THREE.MeshStandardMaterial({ color: 0x8f9aa6, roughness: 0.9 });
  _m.wallDark = new THREE.MeshStandardMaterial({ color: 0x4a515c, roughness: 0.9 });
  _m.floor = new THREE.MeshStandardMaterial({ color: 0x4c5057, roughness: 0.6, metalness: 0.12 });
  _m.ceiling = new THREE.MeshStandardMaterial({ color: 0x22252b, roughness: 1 });
  _m.facade = new THREE.MeshStandardMaterial({ color: 0x243040, roughness: 0.5, metalness: 0.35 });
  _m.belt = new THREE.MeshStandardMaterial({ color: 0x141a24, roughness: 0.8 });
  _m.roof = new THREE.MeshStandardMaterial({ color: 0x191d24, roughness: 0.9 });
  _m.metal = new THREE.MeshStandardMaterial({ color: 0xc2cad4, roughness: 0.28, metalness: 0.9 });
  _m.reception = new THREE.MeshStandardMaterial({ color: 0x6d4a30, roughness: 0.7 });
  _m.sofa = new THREE.MeshStandardMaterial({ color: 0x394b5e, roughness: 0.9 });
  _m.plant = new THREE.MeshStandardMaterial({ color: 0x2f6b4a, roughness: 0.95 });
  _m.pot = new THREE.MeshStandardMaterial({ color: 0x8a5a3c, roughness: 0.9 });
  _m.glass = new THREE.MeshStandardMaterial({
    color: 0x0d1b26, emissive: 0x1b3444, emissiveIntensity: 0.85,
    roughness: 0.1, metalness: 0.85,
  });
  _m.winLit = new THREE.MeshBasicMaterial({ color: 0xffd98a, side: THREE.DoubleSide });
  _m.winOff = new THREE.MeshBasicMaterial({ color: 0x2c4a63, side: THREE.DoubleSide });
  _m.signGlow = new THREE.MeshBasicMaterial({ color: 0x7ef0ff });
  _m.deckLight = new THREE.MeshBasicMaterial({ color: 0xffe9b0 });
  _m.ready = true;
  return _m;
}

export function labelTexture(text, sub) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 160;
  const g = c.getContext('2d');
  g.fillStyle = '#08161f'; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#7ef0ff';
  g.fillRect(0, c.height - 7, c.width, 7);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.shadowColor = '#7ef0ff'; g.shadowBlur = 18;
  g.fillStyle = '#eafcff';
  g.font = 'bold 62px "Microsoft YaHei", "PingFang SC", sans-serif';
  g.fillText(text, c.width / 2, 58);
  g.shadowBlur = 0; g.fillStyle = '#9fd8ea';
  g.font = '30px "Microsoft YaHei", "PingFang SC", sans-serif';
  g.fillText(sub, c.width / 2, 112);
  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = 4;
  return tex;
}

// 楼层中心高度：0 = 大堂临街层，20 = 888 米顶层
export function floorHeight(n, total = LANDMARK_FLOORS, height = LANDMARK_HEIGHT) {
  if (n <= 0) return 0;
  if (n >= total) return height;
  return (n / total) * height;
}

// ------------------------------------------------------------------ 选址
// 在市中心附近挑几个不与高楼 / 室内建筑冲突的街区。
// `occupied` 是占地数组 {x0,z0,x1,z1}。
export function planLandmarks(layout, R, occupied = [], count = 3) {
  const overlap = (a, b) => a.x0 < b.x1 && a.x1 > b.x0 && a.z0 < b.z1 && a.z1 > b.z0;
  const blocks = layout.blockRects.slice().sort((a, b) =>
    Math.hypot(a.cx, a.cz) - Math.hypot(b.cx, b.cz));
  const specs = [];
  const used = [];
  const gap = 60; // 把三座 888 米大厦分散布置在市中心天际线中
  for (const b of blocks) {
    if (specs.length >= count) break;
    const w = 46 + R() * 6, d = 44 + R() * 6;
    const cx = b.cx, cz = b.cz;
    const foot = { x0: cx - w / 2, x1: cx + w / 2, z0: cz - d / 2, z1: cz + d / 2 };
    if (occupied.some((o) => overlap(foot, o)) || used.some((o) => overlap(foot, o))) continue;
    used.push({ x0: foot.x0 - gap, x1: foot.x1 + gap, z0: foot.z0 - gap, z1: foot.z1 + gap });
    specs.push({
      ...foot,
      height: LANDMARK_HEIGHT,
      floors: LANDMARK_FLOORS,
      kind: 'landmark', isLandmark: true,
      name: LANDMARK_NAMES[specs.length % LANDMARK_NAMES.length],
      doorX: cx, lobbyH: LOBBY_H,
    });
  }
  return specs;
}

// ------------------------------------------------------------------ 建造
export function createLandmark(scene, spec) {
  const M = mats();
  const group = new THREE.Group();
  group.name = `landmark-${spec.name}`;
  scene.add(group);

  const { x0, z0, x1, z1, doorX } = spec;
  const height = spec.height || LANDMARK_HEIGHT;
  const total = spec.floors || LANDMARK_FLOORS;
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const w = x1 - x0, d = z1 - z0;
  const deckY = height;

  const solids = [];
  const beds = [];
  const addSolid = (ax, az, bx, bz, y0, h) => {
    const s = {
      x0: Math.min(ax, bx), x1: Math.max(ax, bx),
      z0: Math.min(az, bz), z1: Math.max(az, bz),
    };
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

  // ---- 一层大堂：地板、天花板、在门洞处断开的四面墙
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
  box(DOOR_W, LOBBY_H - DOOR_H, T, M.wallDark, doorX, DOOR_H + (LOBBY_H - DOOR_H) / 2, z1 - T / 2);

  // ---- 888 米塔身，分为 20 层并带发光窗带
  const upperH = height - LOBBY_H;
  box(w, upperH, d, M.facade, cx, LOBBY_H + upperH / 2, cz);
  const storeyH = upperH / total;
  // 实例化点亮 / 未点亮的窗户，每层在四个面各布一张网格
  const winPos = [];
  for (let f = 0; f < total; f++) {
    const y = LOBBY_H + f * storeyH + storeyH * 0.5;
    // 层间的水平腰线，从地面看也清晰可辨
    box(w + 0.5, 0.32, d + 0.5, M.belt, cx, LOBBY_H + f * storeyH, cz);
    const faces = [
      { len: w, axis: 'x', ox: cx, oz: z1 + 0.1, rot: 0 },
      { len: w, axis: 'x', ox: cx, oz: z0 - 0.1, rot: Math.PI },
      { len: d, axis: 'z', ox: x1 + 0.1, oz: cz, rot: Math.PI / 2 },
      { len: d, axis: 'z', ox: x0 - 0.1, oz: cz, rot: -Math.PI / 2 },
    ];
    for (const face of faces) {
      const cols = Math.max(3, Math.floor((face.len - 2) / 3.4));
      const span = (cols - 1) * 3.4;
      for (let cI = 0; cI < cols; cI++) {
        const along = -span / 2 + cI * 3.4;
        winPos.push({
          x: face.ox + (face.axis === 'x' ? along : 0), y,
          z: face.oz + (face.axis === 'z' ? along : 0),
          rot: face.rot, lit: Math.random() < 0.5,
        });
      }
    }
  }
  const winGeo = new THREE.PlaneGeometry(1.7, Math.min(4.2, storeyH * 0.55));
  for (const lit of [false, true]) {
    const cells = winPos.filter((p) => p.lit === lit);
    if (!cells.length) continue;
    const inst = new THREE.InstancedMesh(winGeo, lit ? M.winLit : M.winOff, cells.length);
    const dummy = new THREE.Object3D();
    cells.forEach((p, i) => {
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(0, p.rot, 0);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    });
    inst.instanceMatrix.needsUpdate = true;
    group.add(inst);
  }

  // ---- 塔冠：屋顶板、边缘发光环、角落设备层和中央尖顶。
  // 观景台需要开阔视野：屋顶板顶面与地板齐平，发光环改为沿四边的
  // 细灯带（原先铺满屋顶，会挡住玩家与相机），设备层挪到屋顶一角，
  // 中央只留很细的尖顶，不再遮挡落脚点。
  box(w + 1.4, 0.5, d + 1.4, M.roof, cx, height - 0.25, cz);
  const crownT = 0.5;
  box(w - 3, 0.12, crownT, M.signGlow, cx, height + 0.06, z0 + 1.6);
  box(w - 3, 0.12, crownT, M.signGlow, cx, height + 0.06, z1 - 1.6);
  box(crownT, 0.12, d - 3, M.signGlow, x0 + 1.6, height + 0.06, cz);
  box(crownT, 0.12, d - 3, M.signGlow, x1 - 1.6, height + 0.06, cz);
  // 设备层放在屋顶一角，远离中央落脚点（cx, cz + 1.6）
  const utilX = x0 + 6, utilZ = z0 + 6;
  box(9, 5, 8, M.wallDark, utilX, height + 2.5, utilZ);
  addSolid(utilX - 4.5, utilZ - 4, utilX + 4.5, utilZ + 4, height, height + 5);
  // 尖顶与信标也立在角落设备层上，不占观景台中央视线
  const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.42, 30, 8), M.metal);
  spire.position.set(utilX, height + 18, utilZ);
  group.add(spire);
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.9, 10, 8),
    new THREE.MeshBasicMaterial({ color: 0xff5a6e }));
  beacon.position.set(utilX, height + 34, utilZ);
  group.add(beacon);

  // ---- 店面：入口处的发光招牌 + 玻璃门
  const sign = new THREE.Mesh(
    new THREE.PlaneGeometry(Math.min(w - 4, 22), 4),
    new THREE.MeshBasicMaterial({ map: labelTexture(spec.name, `${height} 米 · ${total} 层`), side: THREE.DoubleSide })
  );
  sign.position.set(doorX, DOOR_H + 2.0, z1 + 0.16);
  group.add(sign);
  box(DOOR_W - 0.3, DOOR_H - 0.2, 0.1, M.glass, doorX, DOOR_H / 2, z1 + 0.05);
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(DOOR_W - 0.4, DOOR_H - 0.3), M.signGlow);
  glow.position.set(doorX, DOOR_H / 2, z1 - T - 1.6);
  group.add(glow);
  box(0.22, DOOR_H, T + 0.4, M.wallDark, doorX - doorHalf, DOOR_H / 2, z1 - T / 2);
  box(0.22, DOOR_H, T + 0.4, M.wallDark, doorX + doorHalf, DOOR_H / 2, z1 - T / 2);

  // ---- 大堂陈设
  const innerZ0 = z0 + T + 1, innerZ1 = z1 - T - 1.4;
  const recvZ = innerZ0 + 2.4;
  box(7.5, 1.1, 1.5, M.reception, cx, 0.55, recvZ);
  addSolid(cx - 3.75, recvZ - 0.75, cx + 3.75, recvZ + 0.75);
  box(2.8, 0.5, 0.5, M.metal, cx, 1.35, recvZ);
  for (const sx of [-1, 1]) {
    const sxPos = cx + sx * (w / 2 - 3.3);
    box(2.6, 0.5, 3.4, M.sofa, sxPos, 0.3, cz + 1.5);
    box(2.6, 1.0, 0.3, M.sofa, sxPos, 0.85, cz + 3.1);
    addSolid(sxPos - 1.3, cz - 0.2, sxPos + 1.3, cz + 3.2);
    const potX = cx + sx * (w / 2 - 2.5);
    box(1.0, 0.8, 1.0, M.pot, potX, 0.4, innerZ1 - 1.2);
    const leaf = new THREE.Mesh(new THREE.SphereGeometry(1.1, 8, 6), M.plant);
    leaf.position.set(potX, 1.7, innerZ1 - 1.2);
    group.add(leaf);
  }
  for (let i = 0; i < 3; i++) {
    box(w - 8, 0.08, 0.6, M.deckLight, cx, LOBBY_H - 0.2, innerZ0 + 4 + i * 6);
  }

  // ---- 电梯井（所有楼层共用同一 xz，方便找到呼叫按钮）
  const elevator = new THREE.Vector3(cx, 0, innerZ0 + 1.2);
  box(3.6, 4.0, 0.16, M.metal, elevator.x, 2.0, z0 + T + 0.12);
  box(2.0, 3.4, 0.18, M.glass, elevator.x, 1.7, z0 + T + 0.22);
  box(0.35, 0.55, 0.12, M.signGlow, elevator.x + 2.2, 1.4, z0 + T + 0.16);

  // ---- 大堂之上 19 层各自布置 + 顶层
  const floors = [];
  const decorator = new FloorDecorator(group);
  for (let n = 1; n <= total; n++) {
    const y = floorHeight(n, total, height);
    floors.push(n);
    if (n === total) continue; // 顶层由下方的塔冠绘制
    // 楼板 + 周边护栏（护栏是唯一抬高的碰撞体）
    box(w - 1.6, 0.35, d - 1.6, M.floor, cx, y - 0.18, cz);
    box(w - 1.6, 0.06, d - 1.6, M.deckLight, cx, y + 0.02, cz);
    const rT = 0.32;
    box(w - 1.6, RAIL_H, rT, M.metal, cx, y + RAIL_H / 2, z0 + 0.8 + rT / 2);
    box(w - 1.6, RAIL_H, rT, M.metal, cx, y + RAIL_H / 2, z1 - 0.8 - rT / 2);
    box(rT, RAIL_H, d - 1.6, M.metal, x0 + 0.8 + rT / 2, y + RAIL_H / 2, cz);
    box(rT, RAIL_H, d - 1.6, M.metal, x1 - 0.8 - rT / 2, y + RAIL_H / 2, cz);
    const ry0 = y, ry1 = y + RAIL_H;
    addSolid(x0, z0 + 0.8, x1, z0 + 0.8 + rT, ry0, ry1);
    addSolid(x0, z1 - 0.8 - rT, x1, z1, ry0, ry1);
    addSolid(x0 + 0.8, z0, x0 + 0.8 + rT, z1, ry0, ry1);
    addSolid(x1 - 0.8 - rT, z0, x1, z1, ry0, ry1);
    // 该层电梯出口的发光标记
    box(2.6, 0.06, 2.6, M.signGlow, elevator.x, y + 0.05, cz);
    const theme = themeForFloor(n);
    decorateFloor({
      n, y, x0, x1, z0, z1, elevator, decorator, addSolid, theme,
    });
  }

  // ---- 顶层观景台（20 层）：明亮地板 + 周边护栏
  box(w - 1.4, 0.14, d - 1.4, M.floor, cx, deckY - 0.07, cz);
  const railT = 0.35;
  box(w, RAIL_H, railT, M.metal, cx, deckY + RAIL_H / 2, z0 + railT / 2);
  box(w, RAIL_H, railT, M.metal, cx, deckY + RAIL_H / 2, z1 - railT / 2);
  box(railT, RAIL_H, d, M.metal, x0 + railT / 2, deckY + RAIL_H / 2, cz);
  box(railT, RAIL_H, d, M.metal, x1 - railT / 2, deckY + RAIL_H / 2, cz);
  addSolid(x0, z0, x1, z0 + railT, deckY, deckY + RAIL_H);
  addSolid(x0, z1 - railT, x1, z1, deckY, deckY + RAIL_H);
  addSolid(x0, z0, x0 + railT, z1, deckY, deckY + RAIL_H);
  addSolid(x1 - railT, z0, x1, z1, deckY, deckY + RAIL_H);
  box(3.2, 0.1, 3.2, M.signGlow, elevator.x, deckY + 0.02, cz);
  decorateFloor({
    n: total, y: deckY, x0, x1, z0, z1, elevator, decorator, addSolid,
    theme: themeForFloor(total),
  });
  const decorCount = decorator.flush();

  const outside = new THREE.Vector3(doorX, 0, z1 + 3.2);
  const inside = new THREE.Vector3(doorX, 0, z1 - 3.4);
  const spotAt = (n) => {
    const y = floorHeight(n, total, height);
    return new THREE.Vector3(elevator.x, y, cz + 1.6);
  };

  return {
    id: group.name, spec, group, solids, beds, register: null,
    outside, inside, door: new THREE.Vector3(doorX, 0, z1),
    bounds: { x0, z0, x1, z1 },
    isTower: true, isLandmark: true,
    name: spec.name,
    height, totalFloors: total, deckY, railH: RAIL_H,
    floors,
    floorThemes: FLOOR_THEMES.slice(1, total + 1),
    decorCount,
    floorY: (n) => floorHeight(n, total, height),
    elevator,                 // 站在大堂的这个位置呼叫电梯
    roofSpot: spotAt(total),  // 与电梯相同的 xz，位于顶层
    spotAt,
    contains(p, pad = 0) {
      return p.x > x0 - pad && p.x < x1 + pad && p.z > z0 - pad && p.z < z1 + pad;
    },
  };
}
