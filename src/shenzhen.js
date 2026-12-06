// 深圳市中心：山后城以东的独立城区，深圳河从市中心南北贯通，河上架桥。
// 四座 1:1 深圳地标（平安金融中心 / 京基100 / 地王大厦 / 华润大厦春笋）
// 复用世界级高楼通用骨架，含真实楼层、可进入大堂、电梯与主题内饰。
// 全部用基础几何体绘制，无外部素材。
import * as THREE from 'three';
import { WORLD } from './world.js';
import { BUILDING_HEIGHT_SCALE } from './city.js';
import { planWorldGiant, createWorldGiant, worldGiantRadiusAt } from './worldgiants.js';

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SZ = WORLD.shenzhen;
// 河道占据街区网格第 4 列（居中），两岸是 roadLines[4] / roadLines[5]。
export function riverRect() {
  const pitch = SZ.block + SZ.road;
  const total = SZ.blocks * pitch + SZ.road;
  const start = -total / 2;
  const bx = start + SZ.road + 4 * pitch;
  return {
    x0: SZ.cx + bx, x1: SZ.cx + bx + SZ.block,
    z0: SZ.cz + start, z1: SZ.cz + start + total,
    cx: SZ.cx + bx + SZ.block / 2, cz: SZ.cz,
  };
}

export function shenzhenBlockRects() {
  const pitch = SZ.block + SZ.road;
  const total = SZ.blocks * pitch + SZ.road;
  const start = -total / 2;
  const river = riverRect();
  const rects = [];
  for (let i = 0; i < SZ.blocks; i++) {
    for (let j = 0; j < SZ.blocks; j++) {
      const bx = start + SZ.road + i * pitch;
      const bz = start + SZ.road + j * pitch;
      const r = {
        x0: SZ.cx + bx, z0: SZ.cz + bz,
        x1: SZ.cx + bx + SZ.block, z1: SZ.cz + bz + SZ.block,
        cx: SZ.cx + bx + SZ.block / 2, cz: SZ.cz + bz + SZ.block / 2,
      };
      // 河道街区不生成楼房（河面 + 桥）。
      if (r.x0 < river.x1 && r.x1 > river.x0 && r.z0 < river.z1 && r.z1 > river.z0) continue;
      rects.push(r);
    }
  }
  return rects;
}

// 深圳河：一条南北向的半透明水面，河底、护栏与跨河桥梁。
function createRiver(scene, river) {
  const group = new THREE.Group();
  group.name = 'shenzhen-river';
  scene.add(group);
  const w = river.x1 - river.x0, len = river.z1 - river.z0;
  const midX = (river.x0 + river.x1) / 2, midZ = (river.z0 + river.z1) / 2;
  // 河床（略低于地面）与河面
  const bed = new THREE.Mesh(
    new THREE.PlaneGeometry(w, len),
    new THREE.MeshStandardMaterial({ color: 0x12313d, roughness: 0.95 })
  );
  bed.rotation.x = -Math.PI / 2;
  bed.position.set(midX, -2.4, midZ);
  group.add(bed);
  const water = new THREE.Mesh(
    new THREE.PlaneGeometry(w, len),
    new THREE.MeshStandardMaterial({
      color: 0x1d6f8f, emissive: 0x0d3448, emissiveIntensity: 0.5,
      roughness: 0.12, metalness: 0.45, transparent: true, opacity: 0.9,
    })
  );
  water.rotation.x = -Math.PI / 2;
  water.position.set(midX, -0.55, midZ);
  group.add(water);
  // 两岸石砌堤岸 + 发光护栏
  const stone = new THREE.MeshStandardMaterial({ color: 0x46525c, roughness: 0.9 });
  const rail = new THREE.MeshBasicMaterial({ color: 0x63e6ff });
  for (const sx of [river.x0, river.x1]) {
    const bank = new THREE.Mesh(new THREE.BoxGeometry(2.2, 2.8, len), stone);
    bank.position.set(sx, -0.4, midZ);
    group.add(bank);
    const line = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.25, len), rail);
    line.position.set(sx, 1.05, midZ);
    group.add(line);
  }
  return group;
}

// 跨河桥梁：沿每条东西向道路架设，连通两岸。
function createBridges(scene, river) {
  const group = new THREE.Group();
  group.name = 'shenzhen-bridges';
  scene.add(group);
  const pitch = SZ.block + SZ.road;
  const total = SZ.blocks * pitch + SZ.road;
  const start = -total / 2;
  const deckMat = new THREE.MeshStandardMaterial({ color: 0x3b4654, roughness: 0.85 });
  const glow = new THREE.MeshBasicMaterial({ color: 0x9ff5ff });
  const w = river.x1 - river.x0 + 26;
  const midX = (river.x0 + river.x1) / 2;
  const bridges = [];
  for (let i = 0; i <= SZ.blocks; i++) {
    const z = SZ.cz + start + SZ.road / 2 + i * pitch;
    const deck = new THREE.Mesh(new THREE.BoxGeometry(w, 0.7, 15), deckMat);
    deck.position.set(midX, 0.05, z);
    group.add(deck);
    for (const s of [-1, 1]) {
      const edge = new THREE.Mesh(new THREE.BoxGeometry(w, 0.22, 0.4), glow);
      edge.position.set(midX, 0.5, z + s * 7.3);
      group.add(edge);
    }
    bridges.push(z);
  }
  return { group, bridges };
}

// 深圳市中心城市场景：街区建筑 + 河流 + 桥梁 + 路灯。
export function createShenzhen(scene, reserve = []) {
  const group = new THREE.Group();
  group.name = 'shenzhen-city';
  scene.add(group);
  const R = rng(20261206);
  const pitch = SZ.block + SZ.road;
  const total = SZ.blocks * pitch + SZ.road;
  const start = -total / 2;
  const half = total / 2;
  const roadLines = [];
  for (let i = 0; i <= SZ.blocks; i++) roadLines.push(start + SZ.road / 2 + i * pitch);

  const slab = new THREE.Mesh(
    new THREE.PlaneGeometry(total + 40, total + 40),
    new THREE.MeshStandardMaterial({ color: 0x1e2730, roughness: 1 })
  );
  slab.rotation.x = -Math.PI / 2;
  slab.position.set(SZ.cx, -0.02, SZ.cz);
  slab.receiveShadow = true;
  group.add(slab);

  // 道路虚线
  const dash = [];
  for (const l of roadLines) {
    for (let t = start + 6; t < start + total - 6; t += 12) {
      dash.push([SZ.cx + l, SZ.cz + t, 0], [SZ.cx + t, SZ.cz + l, Math.PI / 2]);
    }
  }
  {
    const im = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(0.4, 4.5),
      new THREE.MeshBasicMaterial({ color: 0xc9cfc2, transparent: true, opacity: 0.5 }),
      dash.length
    );
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), one = new THREE.Vector3(1, 1, 1);
    dash.forEach((d, i) => {
      e.set(-Math.PI / 2, 0, d[2]); q.setFromEuler(e);
      m.compose(new THREE.Vector3(d[0], 0.02, d[1]), q, one);
      im.setMatrixAt(i, m);
    });
    im.instanceMatrix.needsUpdate = true;
    group.add(im);
  }

  const colliders = [];
  const buildings = [];
  const palette = [0x46566b, 0x55657a, 0x3d4a5b, 0x6a6253, 0x3f5a63];
  const buckets = new Map();
  const blockRects = shenzhenBlockRects();
  const reserved = (rect) => reserve.some((r) =>
    rect.x0 < r.x1 && rect.x1 > r.x0 && rect.z0 < r.z1 && rect.z1 > r.z0);
  for (let i = 0; i < SZ.blocks; i++) {
    for (let j = 0; j < SZ.blocks; j++) {
      const bx = start + SZ.road + i * pitch;
      const bz = start + SZ.road + j * pitch;
      const rect = { x0: SZ.cx + bx, z0: SZ.cz + bz, x1: SZ.cx + bx + SZ.block, z1: SZ.cz + bz + SZ.block };
      if (reserved(rect)) continue;
      let x = rect.x0 + 3;
      while (x < rect.x1 - 6) {
        const w = Math.min(14 + R() * 10, rect.x1 - 3 - x);
        if (w < 7) break;
        const d = 12 + R() * 14;
        const h = (10 + R() * 46) * BUILDING_HEIGHT_SCALE;
        const wx = x + w / 2, wz = rect.z0 + SZ.block / 2;
        const col = palette[Math.floor(R() * palette.length)];
        if (!buckets.has(col)) buckets.set(col, []);
        buckets.get(col).push({ x: wx, z: wz, w: w - 1.2, d, h });
        colliders.push({ x0: wx - (w - 1.2) / 2, z0: wz - d / 2, x1: wx + (w - 1.2) / 2, z1: wz + d / 2, h });
        buildings.push({ x0: wx - (w - 1.2) / 2, z0: wz - d / 2, x1: wx + (w - 1.2) / 2, z1: wz + d / 2, h });
        x += w + 1.5 + R() * 1.5;
      }
    }
  }
  for (const [col, list] of buckets) {
    const im = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({ color: col, roughness: 0.85 }), list.length
    );
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1);
    list.forEach((b, i) => {
      m.compose(new THREE.Vector3(b.x, b.h / 2, b.z), q, new THREE.Vector3(b.w, b.h, b.d));
      im.setMatrixAt(i, m);
    });
    im.instanceMatrix.needsUpdate = true;
    im.castShadow = true; im.receiveShadow = true;
    group.add(im);
  }

  const river = riverRect();
  createRiver(group, river);
  const { bridges } = createBridges(group, river);

  // 路灯（实例化）
  const lampSpots = [];
  for (const l of roadLines) {
    for (let t = start + SZ.road + 12; t < start + total - SZ.road - 12; t += 46) {
      lampSpots.push([SZ.cx + l, SZ.cz + t], [SZ.cx + t, SZ.cz + l]);
    }
  }
  if (lampSpots.length) {
    const poles = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.13, 0.18, 7, 6),
      new THREE.MeshStandardMaterial({ color: 0x39404d, roughness: 0.6, metalness: 0.6 }), lampSpots.length);
    const heads = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.8, 0.24, 1.2),
      new THREE.MeshStandardMaterial({ color: 0x30363f, emissive: 0xffd9a0, emissiveIntensity: 1.8 }), lampSpots.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1);
    lampSpots.forEach(([x, z], i) => {
      m.compose(new THREE.Vector3(x, 3.5, z), q, one); poles.setMatrixAt(i, m);
      m.compose(new THREE.Vector3(x, 6.9, z), q, one); heads.setMatrixAt(i, m);
    });
    poles.instanceMatrix.needsUpdate = true;
    heads.instanceMatrix.needsUpdate = true;
    group.add(poles, heads);
  }
  const lights = [];
  for (const [dx, dz] of [[-pitch * 2, -pitch * 2], [pitch * 2, -pitch * 2], [-pitch * 2, pitch * 2], [pitch * 2, pitch * 2]]) {
    const light = new THREE.PointLight(0x9fe8ff, 0, 260, 2);
    light.position.set(SZ.cx + dx, 9, SZ.cz + dz);
    light.userData = { day: 0, night: 60 };
    group.add(light);
    lights.push(light);
  }

  return {
    group, colliders, buildings, blockRects, roadLines, lights, river, bridges,
    start, half, total, cx: SZ.cx, cz: SZ.cz, center: { x: SZ.cx, z: SZ.cz },
  };
}

// 1:1 深圳地标：按真实高度与真实地上层数建模。
export const SHENZHEN_LANDMARKS = [
  { shape: 'pingan', name: '平安金融中心', height: 599, bodyHeight: 547, floors: 115, observations: [547] },
  { shape: 'kk100', name: '京基100', height: 441.6, bodyHeight: 431, floors: 98, observations: [431] },
  { shape: 'huarun', name: '华润大厦', height: 392.5, bodyHeight: 392.5, floors: 66, observations: [392] },
  { shape: 'diwang', name: '地王大厦', height: 384, bodyHeight: 384, floors: 69, observations: [384] },
];

export function planShenzhenLandmarks(R, occupied = []) {
  const layout = { blockRects: shenzhenBlockRects() };
  const center = { x: SZ.cx, z: SZ.cz };
  const specs = [];
  const taken = [...occupied];
  for (const lm of SHENZHEN_LANDMARKS) {
    const spec = planWorldGiant(layout, R, taken, lm.shape, 1, center)[0];
    if (!spec) continue;
    spec.height = lm.height;
    spec.bodyHeight = lm.bodyHeight;
    spec.floors = lm.floors;
    spec.isShenzhen = true;
    taken.push({ x0: spec.x0 - 28, x1: spec.x1 + 28, z0: spec.z0 - 28, z1: spec.z1 + 28 });
    specs.push(spec);
  }
  return specs;
}

export function createShenzhenLandmark(scene, spec) {
  return createWorldGiant(scene, spec);
}

export function shenzhenRadiusAt(shape, y) {
  return worldGiantRadiusAt(shape, y);
}
