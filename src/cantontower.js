// 广州塔 / Canton Tower — 1:1 比例地标：总高 600 米，主体 454 米
// 以及 146 米天线桅杆。沙漏形网格随高度扭转，
// 可进入大堂，电梯面板与 888 米中心大厦一致。
import * as THREE from 'three';
import {
  FLOOR_THEMES, themeForRealFloor, themesForFloors, flushCurvedSlabs,
  FloorDecorator, decorateFloor, floorHeight, labelTexture,
} from './landmarks.js';

export const CANTON_HEIGHT = 600;
export const CANTON_BODY_HEIGHT = 454;
export const CANTON_FLOORS = 112;
export const CANTON_NAME = '广州塔';

const LOBBY_H = 7.2;
const T = 0.55;
const DOOR_W = 3.2;
const DOOR_H = 4.0;
const RAIL_H = 0.8;
const TAU = Math.PI * 2;

// 著名的「小蛮腰」：底部半径约 22 米，62% 高度处约 10 米，
// 到 454 米观景台处又放宽到约 15 米。
export function cantonRadiusAt(y) {
  const t = Math.max(0, Math.min(1, y / CANTON_BODY_HEIGHT));
  const waist = 0.62;
  if (t < waist) return 22 - 12 * (t / waist);
  return 10 + 5 * ((t - waist) / (1 - waist));
}

// 为塔挑选一个空闲的市中心街区。城市生成也会收到这个
// 占地范围，避免普通建筑长进塔基。
export function planCantonTower(layout, R, occupied = [], count = 1) {
  const overlap = (a, b) => a.x0 < b.x1 && a.x1 > b.x0 && a.z0 < b.z1 && a.z1 > b.z0;
  const blocks = layout.blockRects.slice().sort((a, b) =>
    Math.hypot(a.cx, a.cz) - Math.hypot(b.cx, b.cz));
  const specs = [];
  for (const b of blocks) {
    if (specs.length >= count) break;
    const w = 52, d = 52;
    const cx = b.cx, cz = b.cz;
    const foot = { x0: cx - w / 2, x1: cx + w / 2, z0: cz - d / 2, z1: cz + d / 2 };
    if (occupied.some((o) => overlap(foot, o))) continue;
    specs.push({
      ...foot,
      height: CANTON_HEIGHT,
      bodyHeight: CANTON_BODY_HEIGHT,
      floors: CANTON_FLOORS,
      kind: 'cantontower',
      isCantonTower: true,
      name: CANTON_NAME,
      doorX: cx,
      lobbyH: LOBBY_H,
    });
  }
  return specs;
}

// ------------------------------------------------------------------ 材质
const _m = {};
function mats() {
  if (_m.ready) return _m;
  _m.wall = new THREE.MeshStandardMaterial({ color: 0x8e9aa8, roughness: 0.9 });
  _m.wallDark = new THREE.MeshStandardMaterial({ color: 0x454e5a, roughness: 0.9 });
  _m.floor = new THREE.MeshStandardMaterial({ color: 0x39414d, roughness: 0.62, metalness: 0.16 });
  _m.ceiling = new THREE.MeshStandardMaterial({ color: 0x20242b, roughness: 1 });
  _m.steel = new THREE.MeshStandardMaterial({ color: 0xd8e4ee, roughness: 0.3, metalness: 0.78 });
  _m.glass = new THREE.MeshStandardMaterial({
    color: 0x0d1b26, emissive: 0x1b3444, emissiveIntensity: 0.85,
    roughness: 0.1, metalness: 0.85,
  });
  _m.reception = new THREE.MeshStandardMaterial({ color: 0x6d4a30, roughness: 0.7 });
  _m.sofa = new THREE.MeshStandardMaterial({ color: 0x394b5e, roughness: 0.9 });
  _m.deckLight = new THREE.MeshBasicMaterial({ color: 0xffe9b0 });
  _m.red = new THREE.MeshBasicMaterial({ color: 0xff4d88 });
  _m.cyan = new THREE.MeshBasicMaterial({ color: 0x7ef0ff });
  _m.spine = new THREE.MeshStandardMaterial({
    color: 0x8ca4b8, emissive: 0x102532, emissiveIntensity: 0.4,
    roughness: 0.5, metalness: 0.5,
  });
  _m.ready = true;
  return _m;
}

// 24 根扭转钢管柱 + 36 道环梁 + 斜撑：全部用
// 三批绘制，让网格渲染开销保持很低。
function buildLattice(group, cx, cz, M) {
  const columns = 24;
  const segments = 26;
  const up = new THREE.Vector3(0, 1, 0);
  const point = (j, s) => {
    const t = s / segments;
    const angle = (j / columns) * TAU + t * 0.85;
    const r = cantonRadiusAt(t * CANTON_BODY_HEIGHT);
    return new THREE.Vector3(cx + Math.cos(angle) * r, t * CANTON_BODY_HEIGHT, cz + Math.sin(angle) * r);
  };

  const struts = [];
  for (let j = 0; j < columns; j++) {
    for (let s = 0; s < segments; s++) struts.push([point(j, s), point(j, s + 1)]);
  }
  const columnMesh = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(1, 1, 1, 6), M.steel, struts.length);
  const dummy = new THREE.Object3D();
  const dir = new THREE.Vector3();
  struts.forEach(([a, b], i) => {
    dir.subVectors(b, a);
    const len = dir.length();
    dummy.position.copy(a).add(b).multiplyScalar(0.5);
    dummy.quaternion.setFromUnitVectors(up, dir.normalize());
    dummy.scale.set(0.42, len, 0.42);
    dummy.updateMatrix();
    columnMesh.setMatrixAt(i, dummy.matrix);
  });
  columnMesh.instanceMatrix.needsUpdate = true;
  group.add(columnMesh);

  const bracePos = [];
  for (let j = 0; j < columns; j++) {
    for (let s = 0; s < segments; s++) {
      const a = point(j, s), b = point((j + 1) % columns, s + 1);
      bracePos.push(a.x, a.y, a.z, b.x, b.y, b.z);
    }
  }
  const braceGeo = new THREE.BufferGeometry();
  braceGeo.setAttribute('position', new THREE.Float32BufferAttribute(bracePos, 3));
  group.add(new THREE.LineSegments(braceGeo, new THREE.LineBasicMaterial({
    color: 0x9fd8ea, transparent: true, opacity: 0.5,
  })));

  const rings = 36;
  const ringMesh = new THREE.InstancedMesh(
    new THREE.TorusGeometry(1, 0.006, 6, 40), M.steel, rings);
  for (let i = 0; i < rings; i++) {
    const y = ((i + 1) / rings) * CANTON_BODY_HEIGHT;
    const r = cantonRadiusAt(y);
    dummy.rotation.set(Math.PI / 2, 0, 0);
    dummy.position.set(cx, y, cz);
    dummy.scale.set(r, r, r);
    dummy.updateMatrix();
    ringMesh.setMatrixAt(i, dummy.matrix);
  }
  ringMesh.instanceMatrix.needsUpdate = true;
  group.add(ringMesh);

  // 塔基、细腰和观景舱处的标志性红色照明。
  const bands = [80, 280, 420, 450];
  const bandMesh = new THREE.InstancedMesh(
    new THREE.TorusGeometry(1, 0.012, 6, 48), M.red, bands.length);
  bands.forEach((y, i) => {
    dummy.rotation.set(Math.PI / 2, 0, 0);
    dummy.position.set(cx, y, cz);
    const r = cantonRadiusAt(y) + 0.35;
    dummy.scale.set(r, r, r);
    dummy.updateMatrix();
    bandMesh.setMatrixAt(i, dummy.matrix);
  });
  bandMesh.instanceMatrix.needsUpdate = true;
  group.add(bandMesh);

  const spine = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.5, CANTON_BODY_HEIGHT, 12), M.spine);
  spine.position.set(cx, CANTON_BODY_HEIGHT / 2, cz);
  group.add(spine);
}

function buildAntenna(group, cx, cz, M) {
  const mast = new THREE.Mesh(
    new THREE.CylinderGeometry(0.6, 2.4, 146, 12), M.steel);
  mast.position.set(cx, CANTON_BODY_HEIGHT + 73, cz);
  group.add(mast);
  for (let i = 0; i < 6; i++) {
    const y = CANTON_BODY_HEIGHT + 18 + i * 22;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.15 - i * 0.12, 0.13, 6, 16), M.red);
    ring.rotation.x = Math.PI / 2;
    ring.position.set(cx, y, cz);
    group.add(ring);
  }
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(1.1, 10, 8), M.red);
  beacon.position.set(cx, CANTON_HEIGHT, cz);
  group.add(beacon);
}

export function createCantonTower(scene, spec) {
  const M = mats();
  const group = new THREE.Group();
  group.name = 'landmark-广州塔';
  scene.add(group);

  const { x0, z0, x1, z1, doorX } = spec;
  const height = CANTON_HEIGHT;
  const body = CANTON_BODY_HEIGHT;
  const total = CANTON_FLOORS;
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

  // ---- 可进入的大堂（与其他可进入建筑接口一致）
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
    new THREE.PlaneGeometry(Math.min(w - 4, 22), 4),
    new THREE.MeshBasicMaterial({
      map: labelTexture(CANTON_NAME, '600 米 · 1:1'), side: THREE.DoubleSide,
    })
  );
  sign.position.set(doorX, DOOR_H + 2, z1 + 0.16);
  group.add(sign);
  box(DOOR_W - 0.3, DOOR_H - 0.2, 0.1, M.glass, doorX, DOOR_H / 2, z1 + 0.05);
  for (const s of [-1, 1]) {
    box(0.22, DOOR_H, T + 0.4, M.wallDark, doorX + s * doorHalf, DOOR_H / 2, z1 - T / 2);
  }
  const recvZ = z0 + T + 2.8;
  box(7.5, 1.1, 1.5, M.reception, cx, 0.55, recvZ);
  addSolid(cx - 3.75, recvZ - 0.75, cx + 3.75, recvZ + 0.75);
  for (const s of [-1, 1]) {
    const sx = cx + s * (w / 2 - 3.3);
    box(2.6, 0.5, 3.4, M.sofa, sx, 0.3, cz + 1.5);
    addSolid(sx - 1.3, cz - 0.2, sx + 1.3, cz + 3.2);
  }

  const elevator = new THREE.Vector3(cx, 0, z0 + T + 1.2);
  box(3.6, 4.0, 0.16, M.steel, elevator.x, 2.0, z0 + T + 0.12);
  box(2.0, 3.4, 0.18, M.glass, elevator.x, 1.7, z0 + T + 0.22);
  box(0.35, 0.55, 0.12, M.cyan, elevator.x + 2.2, 1.4, z0 + T + 0.16);

  // ---- 塔身本体
  buildLattice(group, cx, cz, M);
  buildAntenna(group, cx, cz, M);

  // 112 层真实楼层：楼板/灯环/电梯标记批量绘制，主题循环使用。
  const decorator = new FloorDecorator(group);
  const slabs = [], rings = [], markers = [];
  for (let n = 1; n <= total; n++) {
    const y = floorHeight(n, total, body);
    const r = cantonRadiusAt(y) - 1.1;
    const theme = themeForRealFloor(n, total);
    slabs.push({ x: cx, y: y - 0.17, z: cz, r, sy: 0.34, color: theme.main });
    rings.push({ x: cx, y: y + 0.05, z: cz, r: r - 0.35, color: theme.accent });
    markers.push({ x: elevator.x, y: y + 0.05, z: cz, sx: 2.6, sy: 0.06, sz: 2.6, color: 0x7ef0ff });

    const inner = Math.max(3.4, r - 2.6);
    decorateFloor({
      n, y,
      x0: cx - inner, x1: cx + inner, z0: cz - inner, z1: cz + inner,
      elevator, decorator, addSolid, theme,
    });
  }
  const slabCount = flushCurvedSlabs(group, slabs, rings, markers);

  // 454 米观景台边缘的矮护栏
  const topY = body;
  const topR = cantonRadiusAt(body) - 0.5;
  for (const h of [0.35, RAIL_H]) {
    const rail = new THREE.Mesh(new THREE.TorusGeometry(topR, 0.12, 6, 48), M.steel);
    rail.rotation.x = Math.PI / 2;
    rail.position.set(cx, topY + h, cz);
    group.add(rail);
  }
  const edge = topR - 0.25;
  addSolid(cx - edge, cz - 0.2, cx + edge, cz + 0.2, topY, RAIL_H);
  addSolid(cx - edge, cz - edge, cx - edge + 0.4, cz + edge, topY, RAIL_H);
  addSolid(cx + edge - 0.4, cz - edge, cx + edge, cz + edge, topY, RAIL_H);
  const decorCount = decorator.flush() + slabCount;

  const outside = new THREE.Vector3(doorX, 0, z1 + 3.2);
  const inside = new THREE.Vector3(doorX, 0, z1 - 3.4);
  const spotAt = (n) => new THREE.Vector3(cx, floorHeight(n, total, body), cz + 1.6);

  return {
    id: group.name, spec, group, solids, beds: [], register: null,
    outside, inside, door: new THREE.Vector3(doorX, 0, z1),
    bounds: { x0, z0, x1, z1 },
    isTower: true, isLandmark: false, isFloorLandmark: true, isCantonTower: true,
    name: CANTON_NAME,
    height, bodyHeight: body, totalFloors: total, deckY: body, railH: RAIL_H,
    floors: Array.from({ length: total }, (_, i) => i + 1),
    floorThemes: themesForFloors(total),
    decorCount,
    floorY: (n) => floorHeight(n, total, body),
    elevator,
    roofSpot: spotAt(total),
    spotAt,
    contains(p, pad = 0) {
      return p.x > x0 - pad && p.x < x1 + pad && p.z > z0 - pad && p.z < z1 + pad;
    },
  };
}
