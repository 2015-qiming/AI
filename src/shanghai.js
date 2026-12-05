// 上海中心大厦 — 1:1 比例：632 米高，120° 扭转双层玻璃幕墙塔楼。
// 可进入的大堂，与其他地标相同的 20 层主题内饰 / 电梯面板。
import * as THREE from 'three';
import {
  FLOOR_THEMES, themeForRealFloor, themesForFloors, flushCurvedSlabs,
  FloorDecorator, decorateFloor, floorHeight, labelTexture,
} from './landmarks.js';

export const SHANGHAI_HEIGHT = 632;
export const SHANGHAI_FLOORS = 127;
export const SHANGHAI_TWIST = (Math.PI * 2) / 3; // 120°，约每真实楼层 1°
export const SHANGHAI_OBSERVATION = 546;         // "上海之巅", 118F
export const SHANGHAI_NAME = '上海中心大厦';

const LOBBY_H = 7.2;
const T = 0.55;
const DOOR_W = 3.4;
const DOOR_H = 4.2;
const RAIL_H = 0.8;
const TAU = Math.PI * 2;

export function shanghaiRadiusAt(y) {
  const t = Math.max(0, Math.min(1, y / SHANGHAI_HEIGHT));
  // 九道轻微退台，表现为真实塔楼层叠的空中大堂区
  const step = Math.floor(t * 9) / 9;
  return 31 - 17 * t - step * 1.1;
}

export function planShanghaiTower(layout, R, occupied = [], count = 1) {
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
      height: SHANGHAI_HEIGHT,
      floors: SHANGHAI_FLOORS,
      kind: 'shanghai',
      isShanghaiTower: true,
      isFloorLandmark: true,
      name: SHANGHAI_NAME,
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
  _m.facade = new THREE.MeshStandardMaterial({
    color: 0x2f5d78, emissive: 0x0d2b3d, emissiveIntensity: 0.4,
    roughness: 0.22, metalness: 0.72, side: THREE.DoubleSide,
  });
  _m.core = new THREE.MeshStandardMaterial({
    color: 0x7fa6bd, emissive: 0x12324a, emissiveIntensity: 0.5,
    roughness: 0.4, metalness: 0.55,
  });
  _m.steel = new THREE.MeshStandardMaterial({ color: 0xc8d6e2, roughness: 0.32, metalness: 0.8 });
  _m.reception = new THREE.MeshStandardMaterial({ color: 0x6d4a30, roughness: 0.7 });
  _m.sofa = new THREE.MeshStandardMaterial({ color: 0x394b5e, roughness: 0.9 });
  _m.deckLight = new THREE.MeshBasicMaterial({ color: 0xffe9b0 });
  _m.cyan = new THREE.MeshBasicMaterial({ color: 0x7ef0ff });
  _m.ready = true;
  return _m;
}

// 螺旋玻璃表皮：11 条扭转边 + 9 道空中大堂环，两次绘制搞定。
function buildSkin(group, cx, cz, M) {
  const corners = 11;
  const steps = 48;
  const point = (j, s) => {
    const t = s / steps;
    const angle = (j / corners) * TAU + t * SHANGHAI_TWIST;
    const r = shanghaiRadiusAt(t * SHANGHAI_HEIGHT) + 0.25;
    return new THREE.Vector3(cx + Math.cos(angle) * r, t * SHANGHAI_HEIGHT, cz + Math.sin(angle) * r);
  };
  const edgePos = [];
  for (let j = 0; j < corners; j++) {
    for (let s = 0; s < steps; s++) {
      const a = point(j, s), b = point(j, s + 1);
      edgePos.push(a.x, a.y, a.z, b.x, b.y, b.z);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(edgePos, 3));
  group.add(new THREE.LineSegments(geo, new THREE.LineBasicMaterial({
    color: 0x7ef0ff, transparent: true, opacity: 0.55,
  })));

  const rings = 9;
  const ringMesh = new THREE.InstancedMesh(
    new THREE.TorusGeometry(1, 0.008, 6, 48), M.cyan, rings);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < rings; i++) {
    const y = ((i + 1) / rings) * SHANGHAI_HEIGHT;
    const r = shanghaiRadiusAt(y) + 0.4;
    dummy.rotation.set(Math.PI / 2, 0, 0);
    dummy.position.set(cx, y, cz);
    dummy.scale.set(r, r, r);
    dummy.updateMatrix();
    ringMesh.setMatrixAt(i, dummy.matrix);
  }
  ringMesh.instanceMatrix.needsUpdate = true;
  group.add(ringMesh);
}

export function createShanghaiTower(scene, spec) {
  const M = mats();
  const group = new THREE.Group();
  group.name = 'landmark-上海中心大厦';
  scene.add(group);

  const { x0, z0, x1, z1, doorX } = spec;
  const height = SHANGHAI_HEIGHT;
  const total = SHANGHAI_FLOORS;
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

  // ---- 大堂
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
      map: labelTexture(SHANGHAI_NAME, '632 米 · 120° 扭转'), side: THREE.DoubleSide,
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

  // ---- 扭转玻璃外壳（40 段，八边形，近似真实的圆角三角形）
  const slices = 50;
  for (let i = 0; i < slices; i++) {
    const y0 = (i / slices) * height;
    const y1 = ((i + 1) / slices) * height;
    const geo = new THREE.CylinderGeometry(
      shanghaiRadiusAt(y1), shanghaiRadiusAt(y0), y1 - y0 + 0.08, 8, 1, false);
    const slice = new THREE.Mesh(geo, M.facade);
    slice.position.set(cx, (y0 + y1) / 2, cz);
    slice.rotation.y = ((i + 0.5) / slices) * SHANGHAI_TWIST;
    group.add(slice);
  }
  const core = new THREE.Mesh(
    new THREE.CylinderGeometry(shanghaiRadiusAt(height) * 0.45, shanghaiRadiusAt(0) * 0.5, height, 12),
    M.core);
  core.position.set(cx, height / 2, cz);
  group.add(core);
  buildSkin(group, cx, cz, M);

  // 546 米处的「上海之巅」观景灯带，以及 632 米塔冠信标。
  const obsR = shanghaiRadiusAt(SHANGHAI_OBSERVATION) + 0.6;
  const obsRing = new THREE.Mesh(new THREE.TorusGeometry(obsR, 0.32, 8, 48), M.cyan);
  obsRing.rotation.x = Math.PI / 2;
  obsRing.position.set(cx, SHANGHAI_OBSERVATION, cz);
  group.add(obsRing);
  const obsSign = new THREE.Mesh(
    new THREE.PlaneGeometry(20, 4),
    new THREE.MeshBasicMaterial({
      map: labelTexture('上海之巅', '546 m · 118F'), side: THREE.DoubleSide,
    })
  );
  obsSign.position.set(cx, SHANGHAI_OBSERVATION + 4, cz + obsR + 0.4);
  group.add(obsSign);
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(1.1, 10, 8), M.cyan);
  beacon.position.set(cx, height + 1, cz);
  group.add(beacon);

  // ---- 20 层主题楼层
  // 127 层真实楼层：楼板/灯环/电梯标记批量绘制，主题循环使用。
  const decorator = new FloorDecorator(group);
  const slabs = [], rings = [], markers = [];
  for (let n = 1; n <= total; n++) {
    const y = floorHeight(n, total, height);
    const r = shanghaiRadiusAt(y) - 1.6;
    const theme = themeForRealFloor(n, total);
    slabs.push({ x: cx, y: y - 0.17, z: cz, r, sy: 0.34, color: theme.main });
    rings.push({ x: cx, y: y + 0.05, z: cz, r: r - 0.35, color: theme.accent });
    markers.push({ x: elevator.x, y: y + 0.05, z: cz, sx: 2.6, sy: 0.06, sz: 2.6, color: 0x7ef0ff });

    const inner = Math.max(3.4, r - 2.8);
    decorateFloor({
      n, y,
      x0: cx - inner, x1: cx + inner, z0: cz - inner, z1: cz + inner,
      elevator, decorator, addSolid, theme,
    });
  }
  const slabCount = flushCurvedSlabs(group, slabs, rings, markers);
  const topR = shanghaiRadiusAt(height) - 0.5;
  const rail = new THREE.Mesh(new THREE.TorusGeometry(topR, 0.12, 6, 40), M.steel);
  rail.rotation.x = Math.PI / 2;
  rail.position.set(cx, height + RAIL_H / 2, cz);
  group.add(rail);
  const edge = topR - 0.25;
  addSolid(cx - edge, cz - 0.2, cx + edge, cz + 0.2, height, RAIL_H);
  addSolid(cx - edge, cz - edge, cx - edge + 0.4, cz + edge, height, RAIL_H);
  addSolid(cx + edge - 0.4, cz - edge, cx + edge, cz + edge, height, RAIL_H);
  const decorCount = decorator.flush() + slabCount;

  const outside = new THREE.Vector3(doorX, 0, z1 + 3.2);
  const inside = new THREE.Vector3(doorX, 0, z1 - 3.4);
  const spotAt = (n) => new THREE.Vector3(cx, floorHeight(n, total, height), cz + 1.6);

  return {
    id: group.name, spec, group, solids, beds: [], register: null,
    outside, inside, door: new THREE.Vector3(doorX, 0, z1),
    bounds: { x0, z0, x1, z1 },
    isTower: true, isLandmark: false, isFloorLandmark: true, isShanghaiTower: true,
    name: SHANGHAI_NAME,
    height, totalFloors: total, deckY: height, railH: RAIL_H,
    observationY: SHANGHAI_OBSERVATION,
    floors: Array.from({ length: total }, (_, i) => i + 1),
    floorThemes: themesForFloors(total),
    decorCount,
    floorY: (n) => floorHeight(n, total, height),
    elevator,
    roofSpot: spotAt(total),
    spotAt,
    contains(p, pad = 0) {
      return p.x > x0 - pad && p.x < x1 + pad && p.z > z0 - pad && p.z < z1 + pad;
    },
  };
}
