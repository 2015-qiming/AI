// 哈里发塔 — 1:1 比例：总高 828 米，Y 形三翼布局，26 段螺旋退台
// 退台与外露的中央尖塔。大堂可进入，并配备
// 与其他展示地标相同的 20 层主题内饰 / 电梯面板。
import * as THREE from 'three';
import {
  FLOOR_THEMES, themeForRealFloor, themesForFloors, flushCurvedSlabs,
  FloorDecorator, decorateFloor, floorHeight, labelTexture,
} from './landmarks.js';

export const BURJ_HEIGHT = 828;
export const BURJ_BODY_HEIGHT = 586;          // 混凝土 Y 形结构的顶部
export const BURJ_FLOORS = 163;
export const BURJ_OBSERVATION = 555;          // 148 层「At the Top SKY」观景层
export const BURJ_LOWER_OBSERVATION = 456;    // 125 层「At the Top」观景层
export const BURJ_NAME = '哈里发塔';

const LOBBY_H = 7.2;
const T = 0.55;
const DOOR_W = 3.4;
const DOOR_H = 4.2;
const RAIL_H = 0.8;
const SETBACKS = 26;
const TAU = Math.PI * 2;

// 给定高度处的翼展 / 宽度。阶梯项还原了真实
// 塔楼的 26 段螺旋退台，而不是平滑的圆锥。
export function burjWingAt(y) {
  const t = Math.max(0, Math.min(1, y / BURJ_BODY_HEIGHT));
  const step = Math.floor(t * SETBACKS) / SETBACKS;
  return {
    len: 36 - 24 * t - step * 1.6,
    width: 14 - 8 * t - step * 0.4,
  };
}

export function planBurjKhalifa(layout, R, occupied = [], count = 1) {
  const overlap = (a, b) => a.x0 < b.x1 && a.x1 > b.x0 && a.z0 < b.z1 && a.z1 > b.z0;
  const blocks = layout.blockRects.slice().sort((a, b) =>
    Math.hypot(a.cx, a.cz) - Math.hypot(b.cx, b.cz));
  const specs = [];
  for (const b of blocks) {
    if (specs.length >= count) break;
    const w = 72, d = 72;
    const cx = b.cx, cz = b.cz;
    const foot = { x0: cx - w / 2, x1: cx + w / 2, z0: cz - d / 2, z1: cz + d / 2 };
    if (occupied.some((o) => overlap(foot, o))) continue;
    specs.push({
      ...foot,
      height: BURJ_HEIGHT,
      bodyHeight: BURJ_BODY_HEIGHT,
      floors: BURJ_FLOORS,
      kind: 'burjkhalifa',
      isBurjKhalifa: true,
      isFloorLandmark: true,
      name: BURJ_NAME,
      doorX: cx,
      lobbyH: LOBBY_H,
    });
  }
  return specs;
}

const _m = {};
function mats() {
  if (_m.ready) return _m;
  _m.wall = new THREE.MeshStandardMaterial({ color: 0x8e9aa8, roughness: 0.9 });
  _m.wallDark = new THREE.MeshStandardMaterial({ color: 0x454e5a, roughness: 0.9 });
  _m.floor = new THREE.MeshStandardMaterial({ color: 0x39414d, roughness: 0.62, metalness: 0.16 });
  _m.ceiling = new THREE.MeshStandardMaterial({ color: 0x20242b, roughness: 1 });
  _m.glass = new THREE.MeshStandardMaterial({
    color: 0x0d1b26, emissive: 0x1b3444, emissiveIntensity: 0.85,
    roughness: 0.1, metalness: 0.85,
  });
  // 玻璃幕墙：半透明，让主题楼层从
  // 翼层阳台和塔外都能看见，就像真实的玻璃表皮。
  _m.facade = new THREE.MeshStandardMaterial({
    color: 0xa9bdd0, emissive: 0x243a50, emissiveIntensity: 0.45,
    roughness: 0.24, metalness: 0.62,
    transparent: true, opacity: 0.62, side: THREE.DoubleSide, depthWrite: false,
  });
  _m.facadeAlt = new THREE.MeshStandardMaterial({
    color: 0x8ea6bd, emissive: 0x1c3047, emissiveIntensity: 0.5,
    roughness: 0.26, metalness: 0.58,
    transparent: true, opacity: 0.62, side: THREE.DoubleSide, depthWrite: false,
  });
  _m.core = new THREE.MeshStandardMaterial({
    color: 0xc8b98f, emissive: 0x3a2f18, emissiveIntensity: 0.32,
    roughness: 0.38, metalness: 0.55,
    transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false,
  });
  _m.steel = new THREE.MeshStandardMaterial({ color: 0xd6e0ea, roughness: 0.3, metalness: 0.82 });
  _m.reception = new THREE.MeshStandardMaterial({ color: 0x6d4a30, roughness: 0.7 });
  _m.sofa = new THREE.MeshStandardMaterial({ color: 0x394b5e, roughness: 0.9 });
  _m.deckLight = new THREE.MeshBasicMaterial({ color: 0xffe9b0 });
  _m.cyan = new THREE.MeshBasicMaterial({ color: 0x7ef0ff });
  _m.red = new THREE.MeshBasicMaterial({ color: 0xff5a6e });
  _m.ready = true;
  return _m;
}

function wingMesh(bw, bh, bd, mat, cx, cz, angle, y) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd), mat);
  mesh.rotation.y = angle;
  mesh.position.set(cx + Math.sin(angle) * bd / 2, y, cz + Math.cos(angle) * bd / 2);
  mesh.receiveShadow = true;
  return mesh;
}

// 三条外张的翼、26 段退台、六角核心筒、空中大堂与尖塔。
function buildStructure(group, cx, cz, M) {
  const coreBase = 9.5, coreTop = 3.6;
  const core = new THREE.Mesh(
    new THREE.CylinderGeometry(coreTop, coreBase, BURJ_BODY_HEIGHT, 6), M.core);
  core.position.set(cx, BURJ_BODY_HEIGHT / 2, cz);
  group.add(core);

  const segH = BURJ_BODY_HEIGHT / SETBACKS;
  for (let i = 0; i < SETBACKS; i++) {
    const y = (i + 0.5) * segH;
    const { len, width } = burjWingAt(y);
    for (let w = 0; w < 3; w++) {
      const angle = (w / 3) * TAU;
      group.add(wingMesh(width, segH + 0.16, len, i % 2 ? M.facade : M.facadeAlt,
        cx, cz, angle, y));
    }
  }

  // 空中大堂灯带与两层观景层。
  for (const y of [200, 380, BURJ_LOWER_OBSERVATION, BURJ_OBSERVATION]) {
    const r = Math.max(5, burjWingAt(y).len * 0.72);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(r, 0.3, 8, 48), M.cyan);
    ring.rotation.x = Math.PI / 2;
    ring.position.set(cx, y, cz);
    group.add(ring);
  }
  const skySign = new THREE.Mesh(
    new THREE.PlaneGeometry(22, 4.5),
    new THREE.MeshBasicMaterial({
      map: labelTexture('At the Top SKY', '555 m · 148F'), side: THREE.DoubleSide,
    })
  );
  skySign.position.set(cx, BURJ_OBSERVATION + 4, cz + burjWingAt(BURJ_OBSERVATION).len + 0.6);
  group.add(skySign);

  // 从 586 米屋顶延伸到 828 米塔尖的外露尖塔。
  const spire = new THREE.Mesh(
    new THREE.CylinderGeometry(0.22, 2.8, BURJ_HEIGHT - BURJ_BODY_HEIGHT, 12), M.steel);
  spire.position.set(cx, (BURJ_HEIGHT + BURJ_BODY_HEIGHT) / 2, cz);
  group.add(spire);
  for (let i = 0; i < 5; i++) {
    const light = new THREE.Mesh(new THREE.TorusGeometry(1.2 - i * 0.18, 0.12, 6, 16), M.red);
    light.rotation.x = Math.PI / 2;
    light.position.set(cx, BURJ_BODY_HEIGHT + 22 + i * 42, cz);
    group.add(light);
  }
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(1.1, 10, 8), M.red);
  beacon.position.set(cx, BURJ_HEIGHT, cz);
  group.add(beacon);
}

export function createBurjKhalifa(scene, spec) {
  const M = mats();
  const group = new THREE.Group();
  group.name = 'landmark-哈里发塔';
  scene.add(group);

  const { x0, z0, x1, z1, doorX } = spec;
  const total = BURJ_FLOORS;
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const w = x1 - x0, d = z1 - z0;
  const solids = [];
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

  // ---- 可进入的大堂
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
  const sign = new THREE.Mesh(
    new THREE.PlaneGeometry(Math.min(w - 4, 24), 4),
    new THREE.MeshBasicMaterial({
      map: labelTexture(BURJ_NAME, '828 米 · Y 形三翼'), side: THREE.DoubleSide,
    })
  );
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
  box(3.6, 4.0, 0.16, M.steel, elevator.x, 2.0, z0 + T + 0.12);
  box(2.0, 3.4, 0.18, M.glass, elevator.x, 1.7, z0 + T + 0.22);
  box(0.35, 0.55, 0.12, M.cyan, elevator.x + 2.2, 1.4, z0 + T + 0.16);

  buildStructure(group, cx, cz, M);

  // ---- 20 层 Y 形主题楼层
  // 163 层真实楼层：Y 形翼板 / 核心筒 / 灯带全部批量绘制。
  const decorator = new FloorDecorator(group);
  const slabs = [], rings = [], markers = [];
  for (let n = 1; n <= total; n++) {
    const y = floorHeight(n, total, BURJ_BODY_HEIGHT);
    const { len, width } = burjWingAt(y);
    const wingLen = Math.max(6, len - 1);
    const wingW = Math.max(4, width - 0.6);
    const theme = themeForRealFloor(n, total);
    for (let i = 0; i < 3; i++) {
      const angle = (i / 3) * TAU;
      slabs.push({
        x: cx + Math.sin(angle) * wingLen / 2, y: y - 0.17,
        z: cz + Math.cos(angle) * wingLen / 2,
        sx: wingW, sy: 0.34, sz: wingLen, ry: angle, color: theme.main,
      });
      markers.push({
        x: cx + Math.sin(angle) * (wingLen - 0.15), y: y + 0.04,
        z: cz + Math.cos(angle) * (wingLen - 0.15),
        sx: wingW, sy: 0.06, sz: 0.28, ry: angle, color: theme.accent,
      });
    }
    const coreR = Math.max(3.2, 9 - 5 * (y / BURJ_BODY_HEIGHT));
    slabs.push({ x: cx, y: y - 0.17, z: cz, r: coreR, sy: 0.34, color: theme.main });
    markers.push({ x: elevator.x, y: y + 0.05, z: elevator.z,
      sx: 2.4, sy: 0.06, sz: 2.4, color: 0x7ef0ff });

    const inner = Math.max(3.2, coreR - 1);
    decorateFloor({
      n, y,
      x0: cx - inner, x1: cx + inner, z0: cz - inner, z1: cz + inner,
      elevator, decorator, addSolid, theme,
    });
  }
  const slabCount = flushCurvedSlabs(group, slabs, rings, markers);
  const top = burjWingAt(BURJ_BODY_HEIGHT);
  const back = cz + top.len - 0.6;
  addSolid(cx - top.width / 2, back - 0.2, cx + top.width / 2, back + 0.2,
    BURJ_BODY_HEIGHT, RAIL_H);
  addSolid(cx - top.width / 2, cz, cx - top.width / 2 + 0.3, back,
    BURJ_BODY_HEIGHT, RAIL_H);
  addSolid(cx + top.width / 2 - 0.3, cz, cx + top.width / 2, back,
    BURJ_BODY_HEIGHT, RAIL_H);
  const decorCount = decorator.flush() + slabCount;

  const outside = new THREE.Vector3(doorX, 0, z1 + 3.2);
  const inside = new THREE.Vector3(doorX, 0, z1 - 3.4);
  const spotAt = (n) => {
    const y = floorHeight(n, total, BURJ_BODY_HEIGHT);
    return new THREE.Vector3(cx, y, cz + Math.min(burjWingAt(y).len * 0.62, 22));
  };

  return {
    id: group.name, spec, group, solids, beds: [], register: null,
    outside, inside, door: new THREE.Vector3(doorX, 0, z1),
    bounds: { x0, z0, x1, z1 },
    isTower: true, isLandmark: false, isFloorLandmark: true, isBurjKhalifa: true,
    name: BURJ_NAME,
    height: BURJ_HEIGHT, bodyHeight: BURJ_BODY_HEIGHT,
    totalFloors: total, deckY: BURJ_BODY_HEIGHT, railH: RAIL_H,
    observationY: BURJ_OBSERVATION, lowerObservationY: BURJ_LOWER_OBSERVATION,
    floors: Array.from({ length: total }, (_, i) => i + 1),
    floorThemes: themesForFloors(total),
    decorCount,
    floorY: (n) => floorHeight(n, total, BURJ_BODY_HEIGHT),
    elevator,
    roofSpot: spotAt(total),
    spotAt,
    contains(p, pad = 0) {
      return p.x > x0 - pad && p.x < x1 + pad && p.z > z0 - pad && p.z < z1 + pad;
    },
  };
}
