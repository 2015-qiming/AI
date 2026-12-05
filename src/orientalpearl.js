// 东方明珠广播电视塔 — 1:1 比例：468 米高，三根立柱、十一个球体，
// 263 米主观景层和 350 米太空舱 / 468 米天线。
import * as THREE from 'three';
import {
  FLOOR_THEMES, themeForRealFloor, themesForFloors, flushCurvedSlabs,
  FloorDecorator, decorateFloor, floorHeight, labelTexture,
} from './landmarks.js';

export const PEARL_HEIGHT = 468;
export const PEARL_BODY_HEIGHT = 350;
export const PEARL_FLOORS = 114;
export const PEARL_OBSERVATION = 263;
export const PEARL_NAME = '东方明珠';

const LOBBY_H = 7.2;
const T = 0.55;
const DOOR_W = 3.4;
const DOOR_H = 4.2;
const RAIL_H = 0.8;
const TAU = Math.PI * 2;

// 给定楼层高度处可站立的平台半径：底部宽、
// 塔身细，在 263 米球体和 350 米舱体处又变宽。
export function pearlRadiusAt(y) {
  if (y < 90) return 17 - 3 * (y / 90);
  if (y < 240) return 13.5;
  if (y < 300) return 19;
  return 7.2;
}

export function planOrientalPearl(layout, R, occupied = [], count = 1) {
  const overlap = (a, b) => a.x0 < b.x1 && a.x1 > b.x0 && a.z0 < b.z1 && a.z1 > b.z0;
  const blocks = layout.blockRects.slice().sort((a, b) =>
    Math.hypot(a.cx, a.cz) - Math.hypot(b.cx, b.cz));
  const specs = [];
  for (const b of blocks) {
    if (specs.length >= count) break;
    const w = 66, d = 66;
    const cx = b.cx, cz = b.cz;
    const foot = { x0: cx - w / 2, x1: cx + w / 2, z0: cz - d / 2, z1: cz + d / 2 };
    if (occupied.some((o) => overlap(foot, o))) continue;
    specs.push({
      ...foot,
      height: PEARL_HEIGHT,
      bodyHeight: PEARL_BODY_HEIGHT,
      floors: PEARL_FLOORS,
      kind: 'orientalpearl',
      isOrientalPearl: true,
      isFloorLandmark: true,
      name: PEARL_NAME,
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
  _m.concrete = new THREE.MeshStandardMaterial({ color: 0xd7d9de, roughness: 0.75, metalness: 0.12 });
  _m.pearl = new THREE.MeshStandardMaterial({
    color: 0xff6b81, emissive: 0x6a1c30, emissiveIntensity: 0.42,
    roughness: 0.35, metalness: 0.42,
  });
  _m.steel = new THREE.MeshStandardMaterial({ color: 0xc8d6e2, roughness: 0.32, metalness: 0.8 });
  _m.reception = new THREE.MeshStandardMaterial({ color: 0x6d4a30, roughness: 0.7 });
  _m.sofa = new THREE.MeshStandardMaterial({ color: 0x394b5e, roughness: 0.9 });
  _m.deckLight = new THREE.MeshBasicMaterial({ color: 0xffe9b0 });
  _m.cyan = new THREE.MeshBasicMaterial({ color: 0x7ef0ff });
  _m.red = new THREE.MeshBasicMaterial({ color: 0xff5a6e });
  _m.ready = true;
  return _m;
}

function strut(group, a, b, r, mat) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 12), mat);
  mesh.position.copy(a).add(b).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  group.add(mesh);
  return mesh;
}

// 三条外张的腿 + 三根塔身 + 十一颗真实高度线上的「珠子」。
function buildTower(group, cx, cz, M) {
  const legBase = [];
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * TAU + Math.PI / 2;
    legBase.push(new THREE.Vector3(cx + Math.cos(a) * 19, 0, cz + Math.sin(a) * 19));
  }
  for (const p of legBase) {
    strut(group, p, new THREE.Vector3(cx + (p.x - cx) * 0.25, 92, cz + (p.z - cz) * 0.25), 4.2, M.concrete);
    strut(group, new THREE.Vector3(cx + (p.x - cx) * 0.25, 92, cz + (p.z - cz) * 0.25),
      new THREE.Vector3(cx + (p.x - cx) * 0.12, PEARL_BODY_HEIGHT, cz + (p.z - cz) * 0.12), 3.6, M.concrete);
  }
  // 在下球体和中部高度把三条腿连起来的环梁
  for (const y of [92, 180, 280]) {
    const r = y === 92 ? 12 : y === 180 ? 6 : 5;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(r, 0.5, 6, 32), M.steel);
    ring.rotation.x = Math.PI / 2;
    ring.position.set(cx, y, cz);
    group.add(ring);
  }

  const pearls = [
    [100, 25], [132, 7], [160, 7], [188, 7], [216, 7], [238, 7],
    [263, 22.5], [305, 6.5], [325, 6.5],
    [350, 8], [386, 4],
  ];
  pearls.forEach(([y, r], i) => {
    const s = new THREE.Mesh(new THREE.SphereGeometry(r, 20, 14), M.pearl);
    s.position.set(cx, y, cz);
    group.add(s);
    if (r >= 20) {
      const deck = new THREE.Mesh(new THREE.TorusGeometry(r + 0.6, 0.32, 8, 48), M.cyan);
      deck.rotation.x = Math.PI / 2;
      deck.position.set(cx, y, cz);
      group.add(deck);
    }
    if (i === 9) {
      const lab = new THREE.Mesh(new THREE.TorusGeometry(r + 0.4, 0.22, 6, 32), M.red);
      lab.rotation.x = Math.PI / 2;
      lab.position.set(cx, y, cz);
      group.add(lab);
    }
  });

  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 2.0, PEARL_HEIGHT - PEARL_BODY_HEIGHT, 12), M.steel);
  mast.position.set(cx, (PEARL_HEIGHT + PEARL_BODY_HEIGHT) / 2, cz);
  group.add(mast);
  for (let i = 0; i < 5; i++) {
    const light = new THREE.Mesh(new THREE.TorusGeometry(0.9 - i * 0.1, 0.13, 6, 16), M.red);
    light.rotation.x = Math.PI / 2;
    light.position.set(cx, PEARL_BODY_HEIGHT + 22 + i * 22, cz);
    group.add(light);
  }
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(1.1, 10, 8), M.red);
  beacon.position.set(cx, PEARL_HEIGHT, cz);
  group.add(beacon);
}

export function createOrientalPearl(scene, spec) {
  const M = mats();
  const group = new THREE.Group();
  group.name = 'landmark-东方明珠';
  scene.add(group);

  const { x0, z0, x1, z1, doorX } = spec;
  const height = PEARL_HEIGHT;
  const body = PEARL_BODY_HEIGHT;
  const total = PEARL_FLOORS;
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

  // ---- 可进入的裙楼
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
      map: labelTexture(PEARL_NAME, '468 米 · 11 个球体'), side: THREE.DoubleSide,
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

  buildTower(group, cx, cz, M);

  // ---- 20 层主题楼层；15F 位于 263 米球体，20F 在太空舱
  // 114 层真实楼层：楼板/灯环/电梯标记批量绘制，主题循环使用。
  const decorator = new FloorDecorator(group);
  const slabs = [], rings = [], markers = [];
  for (let n = 1; n <= total; n++) {
    const y = floorHeight(n, total, body);
    const r = pearlRadiusAt(y) - 1.1;
    const theme = themeForRealFloor(n, total);
    slabs.push({ x: cx, y: y - 0.17, z: cz, r, sy: 0.34, color: theme.main });
    rings.push({ x: cx, y: y + 0.05, z: cz, r: r - 0.3, color: theme.accent });
    markers.push({ x: elevator.x, y: y + 0.05, z: cz, sx: 2.6, sy: 0.06, sz: 2.6, color: 0x7ef0ff });

    const inner = Math.max(3.4, r - 2.8);
    decorateFloor({
      n, y,
      x0: cx - inner, x1: cx + inner, z0: cz - inner, z1: cz + inner,
      elevator, decorator, addSolid, theme,
    });
  }
  const slabCount = flushCurvedSlabs(group, slabs, rings, markers);
  const topR = pearlRadiusAt(body) - 0.4;
  for (const h of [0.35, RAIL_H]) {
    const rail = new THREE.Mesh(new THREE.TorusGeometry(topR, 0.12, 6, 40), M.steel);
    rail.rotation.x = Math.PI / 2;
    rail.position.set(cx, body + h, cz);
    group.add(rail);
  }
  const edge = topR - 0.25;
  addSolid(cx - edge, cz - 0.2, cx + edge, cz + 0.2, body, RAIL_H);
  addSolid(cx - edge, cz - edge, cx - edge + 0.4, cz + edge, body, RAIL_H);
  addSolid(cx + edge - 0.4, cz - edge, cx + edge, cz + edge, body, RAIL_H);
  const decorCount = decorator.flush() + slabCount;

  const outside = new THREE.Vector3(doorX, 0, z1 + 3.2);
  const inside = new THREE.Vector3(doorX, 0, z1 - 3.4);
  const spotAt = (n) => new THREE.Vector3(cx, floorHeight(n, total, body), cz + 1.6);

  return {
    id: group.name, spec, group, solids, beds: [], register: null,
    outside, inside, door: new THREE.Vector3(doorX, 0, z1),
    bounds: { x0, z0, x1, z1 },
    isTower: true, isLandmark: false, isFloorLandmark: true, isOrientalPearl: true,
    name: PEARL_NAME,
    height, bodyHeight: body, totalFloors: total, deckY: body, railH: RAIL_H,
    observationY: PEARL_OBSERVATION,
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
