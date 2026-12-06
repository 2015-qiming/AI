// 室内：少量可进入建筑，带楼层、墙壁、门和陈设。
// 每个室内空间拥有自己的实体列表，玩家进门 / 出门时可以
// 把它加入 / 移出世界碰撞集合。
import * as THREE from 'three';
import { CITY } from './city.js';

const WALL_H = 4.2;
const DOOR_W = 2.4;
const DOOR_H = 3.0;

let uid = 0;
const nextId = () => `interior-${++uid}`;

const _mats = {};
function mats() {
  if (_mats.ready) return _mats;
  _mats.wall = new THREE.MeshStandardMaterial({ color: 0x8e8a84, roughness: 0.95 });
  _mats.wallDark = new THREE.MeshStandardMaterial({ color: 0x5d5a56, roughness: 0.95 });
  _mats.floor = new THREE.MeshStandardMaterial({ color: 0x6d5f4e, roughness: 0.9 });
  _mats.floorTile = new THREE.MeshStandardMaterial({ color: 0x8a8f92, roughness: 0.55, metalness: 0.1 });
  _mats.ceiling = new THREE.MeshStandardMaterial({ color: 0x2c2e33, roughness: 1 });
  _mats.counter = new THREE.MeshStandardMaterial({ color: 0x7b4b2a, roughness: 0.8 });
  _mats.metal = new THREE.MeshStandardMaterial({ color: 0x9aa0a8, roughness: 0.35, metalness: 0.85 });
  _mats.shelf = new THREE.MeshStandardMaterial({ color: 0xb9b2a4, roughness: 0.9 });
  _mats.goods = [
    new THREE.MeshStandardMaterial({ color: 0xc0392b, roughness: 0.85 }),
    new THREE.MeshStandardMaterial({ color: 0x2980b9, roughness: 0.85 }),
    new THREE.MeshStandardMaterial({ color: 0xf1c40f, roughness: 0.85 }),
    new THREE.MeshStandardMaterial({ color: 0x27ae60, roughness: 0.85 }),
    new THREE.MeshStandardMaterial({ color: 0xe67e22, roughness: 0.85 }),
  ];
  _mats.lamp = new THREE.MeshBasicMaterial({ color: 0xfff2d0 });
  _mats.garage = new THREE.MeshStandardMaterial({ color: 0x4a4f57, roughness: 0.9 });
  _mats.restroom = new THREE.MeshStandardMaterial({ color: 0xb8c4c8, roughness: 0.7 });
  // 店面装饰
  _mats.sign = new THREE.MeshStandardMaterial({ color: 0x1b2430, roughness: 0.6, metalness: 0.3 });
  _mats.signGlow = new THREE.MeshStandardMaterial({
    color: 0x0d1b26, emissive: 0x2fd8f0, emissiveIntensity: 0.85, roughness: 0.4,
  });
  // 门口溢出的暖光，让入口在街上就能看清
  _mats.doorGlow = new THREE.MeshBasicMaterial({ color: 0xffdcae });
  _mats.window = new THREE.MeshStandardMaterial({
    color: 0x0e1a24, emissive: 0x223040, emissiveIntensity: 0.9,
    roughness: 0.08, metalness: 0.9,
  });
  _mats.awning = new THREE.MeshStandardMaterial({ color: 0x8f2438, roughness: 0.85 });
  // 卧室装饰
  _mats.bedFrame = new THREE.MeshStandardMaterial({ color: 0x5a3a24, roughness: 0.85 });
  _mats.bedSheet = new THREE.MeshStandardMaterial({ color: 0xdde6ef, roughness: 0.95 });
  _mats.bedBlanket = new THREE.MeshStandardMaterial({ color: 0x2f6f8a, roughness: 0.92 });
  _mats.pillow = new THREE.MeshStandardMaterial({ color: 0xf4f1e8, roughness: 1 });
  _mats.ready = true;
  return _mats;
}

// 构建一个室内空间。`spec.height` 是外观建筑的高度，让玩家
// 能站在城市已经渲染出的同一占地范围内。
export function createInterior(scene, spec) {
  const M = mats();
  const { x0, z0, x1, z1, height } = spec;
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const w = x1 - x0, d = z1 - z0;
  const kind = spec.kind || 'shop';
  const wallH = spec.wallHeight || WALL_H;
  const wallMat = spec.wallColor
    ? new THREE.MeshStandardMaterial({ color: spec.wallColor, roughness: 0.92 })
    : M.wall;
  let recruit = null;   // 军营参军点
  const group = new THREE.Group();
  group.name = nextId();
  scene.add(group);

  const solids = [];      // 仅室内有效的碰撞体 {x0,z0,x1,z1}
  const beds = [];        // 可睡觉的床：{ position, yaw }
  let register = null;    // 商店收银台：{ position, cash, robbed }
  const addSolid = (ax, az, bx, bz) => solids.push({
    x0: Math.min(ax, bx), x1: Math.max(ax, bx),
    z0: Math.min(az, bz), z1: Math.max(az, bz),
  });
  const box = (bw, bh, bd, mat, x, y, z) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd), mat);
    m.position.set(x, y, z);
    m.castShadow = false;
    m.receiveShadow = true;
    group.add(m);
    return m;
  };

  // ---- 外壳：地板、天花板、四面墙（前墙留门洞）
  box(w, 0.12, d, spec.tileFloor ? M.floorTile : M.floor, cx, 0.06, cz);
  box(w, 0.2, d, M.ceiling, cx, wallH, cz);

  const T = 0.4;               // 墙厚
  const doorW = spec.doorWidth || DOOR_W;   // 军营大门更宽，车/人都能进
  const doorHalf = doorW / 2;
  // 侧墙
  box(T, wallH, d, wallMat, x0 + T / 2, wallH / 2, cz);
  box(T, wallH, d, wallMat, x1 - T / 2, wallH / 2, cz);
  addSolid(x0, z0, x0 + T, z1);
  addSolid(x1 - T, z0, x1, z1);
  // 后墙
  box(w, wallH, T, wallMat, cx, wallH / 2, z0 + T / 2);
  addSolid(x0, z0, x1, z0 + T);

  // 前墙（+Z）在门洞处断开
  const doorX = spec.doorX ?? cx;
  const leftW = (doorX - doorHalf) - x0;
  const rightW = x1 - (doorX + doorHalf);
  if (leftW > 0.2) {
    box(leftW, wallH, T, wallMat, x0 + leftW / 2, wallH / 2, z1 - T / 2);
    addSolid(x0, z1 - T, doorX - doorHalf, z1);
  }
  if (rightW > 0.2) {
    box(rightW, wallH, T, wallMat, x1 - rightW / 2, wallH / 2, z1 - T / 2);
    addSolid(doorX + doorHalf, z1 - T, x1, z1);
  }
  // 门楣
  box(doorW, wallH - DOOR_H, T, M.wallDark, doorX, DOOR_H + (wallH - DOOR_H) / 2, z1 - T / 2);

  // ---- 店面：让入口在街上一眼就能认出。发光招牌带
  // 和门两侧的展示橱窗，再加雨棚。军营改用阵营色标识。
  if (kind !== 'barracks') {
    const signY = 3.6;
    const signW = Math.min(w - 1.6, 13);
    box(signW, 1.0, 0.22, M.sign, doorX, signY, z1 + 0.12);
    // 发光招牌面略突出于灯带，夜间也清晰可读
    box(signW - 0.5, 0.62, 0.06, M.signGlow, doorX, signY, z1 + 0.26);
    // 展示橱窗（跳过紧挨门洞的那条）
    const winY = 1.75, winH = 1.9;
    const lw = (doorX - doorHalf - 0.7) - (x0 + 1.0);
    const rw = (x1 - 1.0) - (doorX + doorHalf + 0.7);
    if (lw > 0.8) box(lw, winH, 0.12, M.window, x0 + 1.0 + lw / 2, winY, z1 + 0.06);
    if (rw > 0.8) box(rw, winH, 0.12, M.window, x1 - 1.0 - rw / 2, winY, z1 + 0.06);
    // 门上的雨棚
    const awn = new THREE.Mesh(new THREE.BoxGeometry(DOOR_W + 2.4, 0.16, 1.5), M.awning);
    awn.position.set(doorX, 3.05, z1 + 0.75);
    awn.rotation.x = -0.13;
    group.add(awn);
    // 门内侧的发光面板：没有它，夜晚开门就是一个黑
    // 洞，整栋楼看起来像实心墙。
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(DOOR_W - 0.2, DOOR_H - 0.2), M.doorGlow);
    glow.position.set(doorX, DOOR_H / 2, z1 - T - 1.4);
    group.add(glow);
    // 门前人行道上的光斑
    const spill = new THREE.Mesh(
      new THREE.PlaneGeometry(DOOR_W + 3.2, 3.6),
      new THREE.MeshBasicMaterial({
        color: 0xffd9a0, transparent: true, opacity: 0.16,
        blending: THREE.AdditiveBlending, depthWrite: false,
      })
    );
    spill.rotation.x = -Math.PI / 2;
    spill.position.set(doorX, 0.16, z1 + 1.6);
    group.add(spill);
  } else {
    const accent = new THREE.MeshStandardMaterial({
      color: spec.accentColor ?? 0x4da6ff,
      emissive: spec.accentColor ?? 0x4da6ff, emissiveIntensity: 0.5, roughness: 0.5,
    });
    box(Math.min(w - 2, 11), 0.6, 0.18, accent, doorX, wallH - 0.9, z1 + 0.12);
  }

  // ---- 照明：暖色天花板灯板（不用动态光源；自发光 + 环境
  // 房间光即可保证室内可读，又不占用光源预算）
  const lampGeo = new THREE.BoxGeometry(2.2, 0.06, 0.5);
  const lampCount = Math.max(2, Math.round(w / 9));
  for (let i = 0; i < lampCount; i++) {
    const lx = x0 + 3 + (i + 0.5) * ((w - 6) / lampCount);
    const l = new THREE.Mesh(lampGeo, M.lamp);
    l.position.set(lx, wallH - 0.14, cz);
    group.add(l);
  }

  // ---- 陈设：按类型选择，让不同室内空间各有辨识度
  const inner = {
    x0: x0 + T + 0.6, x1: x1 - T - 0.6,
    z0: z0 + T + 0.6, z1: z1 - T - 1.6,
  };

  if (kind === 'barracks') {
    // 两排营床与武器架；靠门的作战桌就是参军点。
    for (const side of [-1, 1]) {
      const bx = cx + side * (w * 0.26);
      for (let i = 0; i < 3; i++) {
        const bz = inner.z0 + 2.2 + i * 3.2;
        box(2.0, 0.35, 2.6, M.bedFrame, bx, 0.24, bz);
        box(1.86, 0.22, 2.46, M.bedSheet, bx, 0.5, bz);
        box(1.7, 0.12, 1.4, M.bedBlanket, bx, 0.63, bz + 0.3);
        addSolid(bx - 1, bz - 1.3, bx + 1, bz + 1.3);
      }
      const rx = cx + side * (w * 0.44);
      box(0.5, 1.8, 6.0, M.shelf, rx, 0.9, cz);
      addSolid(rx - 0.25, cz - 3, rx + 0.25, cz + 3);
    }
    const deskZ = inner.z1 - 1.8;
    box(4.4, 0.9, 1.2, M.counter, cx, 0.46, deskZ);
    addSolid(cx - 2.2, deskZ - 0.6, cx + 2.2, deskZ + 0.6);
    box(0.8, 0.16, 0.6, M.metal, cx + 1.0, 1.0, deskZ);
    recruit = {
      position: new THREE.Vector3(cx, 0, z1 + 3.0), // 移到门外平台，玩家一走近就能参军
      factionId: spec.factionId || null,
      name: spec.name || '军营',
    };
    // 参军灯柱：门口一根阵营色发光柱 + 地面光环，远远就能看见入口
    const beaconMat = new THREE.MeshStandardMaterial({
      color: spec.accentColor ?? 0x4da6ff, emissive: spec.accentColor ?? 0x4da6ff,
      emissiveIntensity: 0.85, roughness: 0.4,
    });
    box(0.5, 3.2, 0.5, beaconMat, doorX + doorHalf + 1.8, 1.6, z1 + 2.2);
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(3.4, 4.0, 28),
      new THREE.MeshBasicMaterial({
        color: spec.accentColor ?? 0x4da6ff, transparent: true, opacity: 0.5,
        side: THREE.DoubleSide, depthWrite: false,
      })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(doorX, 0.14, z1 + 3.0);
    group.add(ring);
  } else if (kind === 'shop') {
    // 靠门的收银台，后方是货架
    const cw = 4.2, cd = 1.0;
    const ccx = doorX - 3.4;
    box(cw, 1.05, cd, M.counter, ccx, 0.52, inner.z1 - 2.2);
    addSolid(ccx - cw / 2, inner.z1 - 2.7, ccx + cw / 2, inner.z1 - 1.7);
    // 收银机 — 可抢劫的钱箱；站在柜台前即可持枪抢劫
    const rx = ccx + 1.2, rz = inner.z1 - 2.2;
    box(0.5, 0.4, 0.4, M.metal, rx, 1.25, rz);
    register = {
      position: new THREE.Vector3(rx, 0, rz + 1.3), // 收银台前可站立的位置
      cash: 320 + Math.floor(Math.random() * 400),
      robbed: false,
    };
    // 成排货架
    const rows = 2;
    for (let r = 0; r < rows; r++) {
      const rz = inner.z0 + 3 + r * 4.2;
      const sw = w - 8;
      box(sw, 0.1, 0.9, M.shelf, cx, 1.5, rz);
      box(0.12, 1.5, 0.9, M.shelf, cx - sw / 2, 0.75, rz);
      box(0.12, 1.5, 0.9, M.shelf, cx + sw / 2, 0.75, rz);
      addSolid(cx - sw / 2, rz - 0.45, cx + sw / 2, rz + 0.45);
      // 货架上的商品
      for (let g = 0; g < 9; g++) {
        const gx = cx - sw / 2 + 1.2 + g * ((sw - 2.4) / 8);
        const gm = M.goods[(g + r) % M.goods.length];
        box(0.5, 0.7, 0.5, gm, gx, 1.9, rz);
      }
    }
  } else if (kind === 'garage') {
    // 几根柱子和一张工作台；车可以开进来
    const pw = 1.0;
    for (const [px, pz] of [[inner.x0 + 4, inner.z0 + 4], [inner.x1 - 4, inner.z0 + 4],
      [inner.x0 + 4, inner.z1 - 5], [inner.x1 - 4, inner.z1 - 5]]) {
      box(pw, WALL_H, pw, M.wallDark, px, WALL_H / 2, pz);
      addSolid(px - pw / 2, pz - pw / 2, px + pw / 2, pz + pw / 2);
    }
    box(w - 6, 0.9, 1.1, M.counter, cx, 0.46, inner.z0 + 1.4);
    addSolid(x0 + 3, inner.z0 + 0.85, x1 - 3, inner.z0 + 1.95);
    box(0.9, 0.9, 0.9, M.metal, inner.x1 - 2.2, 0.46, inner.z0 + 3);
    addSolid(inner.x1 - 2.65, inner.z0 + 2.55, inner.x1 - 1.75, inner.z0 + 3.45);
  } else if (kind === 'office') {
    // 接待台 + 两道隔断
    box(4.6, 1.1, 1.2, M.counter, cx, 0.56, inner.z1 - 2.6);
    addSolid(cx - 2.3, inner.z1 - 3.2, cx + 2.3, inner.z1 - 2.0);
    for (const dx of [-3.2, 3.2]) {
      box(0.18, 1.7, 5.4, M.restroom, cx + dx, 0.86, cz);
      addSolid(cx + dx - 0.1, cz - 2.7, cx + dx + 0.1, cz + 2.7);
    }
    box(w - 7, 0.9, 0.9, M.counter, cx, 0.46, inner.z0 + 1.2);
    addSolid(x0 + 3.5, inner.z0 + 0.75, x1 - 3.5, inner.z0 + 1.65);
  } else { // '公寓'
    box(3.0, 0.55, 2.0, M.counter, cx - 2.0, 0.28, cz);
    addSolid(cx - 3.5, cz - 1.0, cx - 0.5, cz + 1.0);
    box(1.9, 0.7, 4.0, M.shelf, inner.x1 - 1.5, 0.36, cz);
    addSolid(inner.x1 - 2.45, cz - 2.0, inner.x1 - 0.55, cz + 2.0);
    box(0.2, 1.6, 4.0, M.restroom, cx + 2.4, 0.8, cz + 1.2);
    addSolid(cx + 2.3, cz - 0.8, cx + 2.5, cz + 3.2);
    // 左后角有一张真正的床 — 走过去按 E 睡觉
    const bw = 2.2, bd = 3.0;
    const bx = cx - 2.0, bz = inner.z0 + 2.0;
    box(bw, 0.35, bd, M.bedFrame, bx, 0.24, bz);
    box(bw - 0.14, 0.22, bd - 0.14, M.bedSheet, bx, 0.5, bz);
    box(bw - 0.14, 0.12, bd * 0.55, M.bedBlanket, bx, 0.62, bz + bd * 0.2);
    box(bw - 0.5, 0.16, 0.5, M.pillow, bx, 0.64, bz - bd * 0.36);
    addSolid(bx - bw / 2, bz - bd / 2, bx + bw / 2, bz + bd / 2);
    // 站在床尾旁边睡觉
    beds.push({ position: new THREE.Vector3(bx, 0, bz + bd / 2 + 0.9), yaw: Math.PI });
  }

  // ---- 门框，让入口从街上就很明显
  box(0.24, DOOR_H, T + 0.5, M.wallDark, doorX - doorHalf, DOOR_H / 2, z1 - T / 2);
  box(0.24, DOOR_H, T + 0.5, M.wallDark, doorX + doorHalf, DOOR_H / 2, z1 - T / 2);

  // 标记
  const outside = new THREE.Vector3(doorX, 0, z1 + 2.4);
  const inside = new THREE.Vector3(doorX, 0, z1 - 3.0);

  return {
    id: group.name,
    spec, group, solids, beds, register, recruit, outside, inside,
    door: new THREE.Vector3(doorX, 0, z1),
    bounds: { x0, z0, x1, z1 },
    // 某个世界坐标是否位于本建筑占地内？
    contains(p, pad = 0) {
      return p.x > x0 - pad && p.x < x1 + pad && p.z > z0 - pad && p.z < z1 + pad;
    },
  };
}

// 为室内空间挑选空地：必须是「自有」建筑，这样玩家进门时
// 不会被外观碰撞体挡住。
export function planInteriors(layout, R, count = 6) {
  const specs = [];
  const kinds = ['shop', 'garage', 'office', 'apartment', 'shop', 'office'];
  const used = [];
  const candidates = layout.blockRects.filter((b) => b.i > 0 && b.i < CITY.blocks - 1 && b.j > 0
    && `${b.i},${b.j}` !== '2,2' && `${b.i},${b.j}` !== '6,5' && `${b.i},${b.j}` !== '4,7');

  // 分散布置：按象限分桶，依次从每个象限取一块。
  const shuffled = candidates.slice().sort(() => R() - 0.5);
  for (const b of shuffled) {
    if (specs.length >= count) break;
    const near = used.some((u) => Math.hypot(u.x - b.cx, u.z - b.cz) < layout.total * 0.28);
    if (near) continue;
    const w = 16 + R() * 6;
    const d = 14 + R() * 5;
    const kind = kinds[specs.length % kinds.length];
    // 面朝街道但远离路缘，避免紧邻人行道的地块
    // 挡住门口。
    const setback = 9;
    const x0 = b.cx - w / 2;
    const z1 = b.z0 + 5 + setback;
    const z0 = z1 - d;
    if (z1 <= z0) continue;
    specs.push({
      x0, z0, x1: x0 + w, z1, kind,
      height: kind === 'garage' ? 7 : 9 + R() * 4,
      tileFloor: kind === 'office' || kind === 'shop',
      doorX: x0 + w / 2,
    });
    used.push({ x: b.cx, z: b.cz });
  }
  return specs;
}
