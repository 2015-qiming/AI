// 地面导航线：把即将行驶的路线画成发光带，铺在路面上，
// 带方向箭头和金色转弯标记。独立于不依赖 three.js 的 nav.js，
// 这样路径规划无需渲染器也能测试。
import * as THREE from 'three';

const MAX_POINTS = 96;
const MAX_ARROWS = 24;
const MAX_TURNS = 8;
const STEP = 5;              // 采样点之间的间距（米）
const MAX_DISTANCE = 240;    // 只绘制前方的道路
const Y = 0.085;             // 略高于路面，低于车辆

function dist(a, b) { return Math.hypot(a.x - b.x, a.z - b.z); }

// 折线上离 `pos` 最近的点：返回线段索引和 t 值。
function nearestOnRoute(pos, route) {
  let bi = 0, bt = 0, bd = Infinity;
  for (let i = 0; i < route.length - 1; i++) {
    const a = route[i], b = route[i + 1];
    const dx = b.x - a.x, dz = b.z - a.z;
    const l2 = dx * dx + dz * dz;
    if (l2 < 1e-6) continue;
    let t = ((pos.x - a.x) * dx + (pos.z - a.z) * dz) / l2;
    t = Math.max(0, Math.min(1, t));
    const px = a.x + dx * t, pz = a.z + dz * t;
    const d = (px - pos.x) ** 2 + (pz - pos.z) ** 2;
    if (d < bd) { bd = d; bi = i; bt = t; }
  }
  return { i: bi, t: bt, d: Math.sqrt(bd) };
}

// 从玩家在路线上的投影开始，向前均匀采样，
// 最多采样 MAX_DISTANCE 米。
function sampleAhead(pos, route) {
  if (!route || route.length < 2) return [];
  const near = nearestOnRoute(pos, route);
  const pts = [{ x: pos.x, z: pos.z }];
  let seg = near.i;
  let a = route[seg], b = route[seg + 1];
  let cur = { x: a.x + (b.x - a.x) * near.t, z: a.z + (b.z - a.z) * near.t };
  let segRemain = dist(cur, b);
  let walked = 0;

  while (pts.length < MAX_POINTS && walked < MAX_DISTANCE) {
    if (segRemain < 1e-4) {
      seg++;
      if (seg >= route.length - 1) break;
      a = route[seg]; b = route[seg + 1];
      cur = { x: a.x, z: a.z };
      segRemain = dist(a, b);
    }
    const take = Math.min(STEP, segRemain, MAX_DISTANCE - walked);
    const dx = b.x - cur.x, dz = b.z - cur.z;
    const len = Math.hypot(dx, dz);
    if (len < 1e-6) { segRemain = 0; continue; }
    cur = { x: cur.x + dx / len * take, z: cur.z + dz / len * take };
    segRemain -= take;
    walked += take;
    pts.push({ x: cur.x, z: cur.z });
  }
  return pts;
}

// 由两个三角形组成的扁平箭头，指向 (dx, dz)。
function writeChevron(arr, at, x, z, dx, dz, size) {
  const rx = -dz, rz = dx;
  const tipX = x + dx * size * 0.95, tipZ = z + dz * size * 0.95;
  const blX = x - dx * size * 0.55 + rx * size, blZ = z - dz * size * 0.55 + rz * size;
  const bcX = x + dx * size * 0.12, bcZ = z + dz * size * 0.12;
  const brX = x - dx * size * 0.55 - rx * size, brZ = z - dz * size * 0.55 - rz * size;
  const v = [tipX, Y + 0.02, tipZ, blX, Y + 0.02, blZ, bcX, Y + 0.02, bcZ,
             tipX, Y + 0.02, tipZ, bcX, Y + 0.02, bcZ, brX, Y + 0.02, brZ];
  for (let i = 0; i < 18; i++) arr[at + i] = v[i];
}

export class GroundRoute {
  constructor(scene, opts = {}) {
    this.group = new THREE.Group();
    this.group.name = 'ground-nav';
    this.width = opts.width ?? 2.1;
    this.maxDistance = opts.maxDistance ?? MAX_DISTANCE;
    this.points = [];
    this.visible = false;

    const ribbonGeo = new THREE.BufferGeometry();
    this.ribbonPos = new Float32Array(MAX_POINTS * 6);
    const idx = new Uint16Array((MAX_POINTS - 1) * 6);
    for (let i = 0; i < MAX_POINTS - 1; i++) {
      idx[i * 6] = i * 2; idx[i * 6 + 1] = i * 2 + 1; idx[i * 6 + 2] = i * 2 + 2;
      idx[i * 6 + 3] = i * 2 + 2; idx[i * 6 + 4] = i * 2 + 1; idx[i * 6 + 5] = i * 2 + 3;
    }
    ribbonGeo.setAttribute('position', new THREE.BufferAttribute(this.ribbonPos, 3));
    ribbonGeo.setIndex(new THREE.BufferAttribute(idx, 1));
    ribbonGeo.setDrawRange(0, 0);
    const ribbon = new THREE.Mesh(ribbonGeo, new THREE.MeshBasicMaterial({
      color: opts.color ?? 0x4de8ff, transparent: true, opacity: 0.42,
      depthWrite: false, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    }));
    ribbon.renderOrder = 3;
    ribbon.frustumCulled = false;
    this.ribbon = ribbon;
    this.group.add(ribbon);

    const makeChevrons = (color, opacity, size) => {
      const geo = new THREE.BufferGeometry();
      const arr = new Float32Array(size * 18);
      geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
      geo.setDrawRange(0, 0);
      const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
        color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide,
        polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
      }));
      mesh.renderOrder = 4;
      mesh.frustumCulled = false;
      this.group.add(mesh);
      return { mesh, geo, arr };
    };
    this.chevrons = makeChevrons(0xa6f6ff, 0.92, MAX_ARROWS);
    this.turns = makeChevrons(0xffd24d, 1.0, MAX_TURNS);

    scene.add(this.group);
    this.hide();
  }

  update(pos, route) {
    const pts = sampleAhead(pos, route);
    this.points = pts;
    if (pts.length < 2) { this.hide(); return 0; }
    this.visible = true;
    this.group.visible = true;

    // 光带：每个采样点两个顶点，沿路径法线偏移
    const half = this.width / 2;
    for (let i = 0; i < pts.length; i++) {
      const prev = pts[Math.max(0, i - 1)], next = pts[Math.min(pts.length - 1, i + 1)];
      let dx = next.x - prev.x, dz = next.z - prev.z;
      const l = Math.hypot(dx, dz) || 1;
      dx /= l; dz /= l;
      const nx = -dz * half, nz = dx * half;
      const o = i * 6;
      this.ribbonPos[o] = pts[i].x + nx;     this.ribbonPos[o + 1] = Y; this.ribbonPos[o + 2] = pts[i].z + nz;
      this.ribbonPos[o + 3] = pts[i].x - nx; this.ribbonPos[o + 4] = Y; this.ribbonPos[o + 5] = pts[i].z - nz;
    }
    this.ribbon.geometry.setDrawRange(0, (pts.length - 1) * 6);
    this.ribbon.geometry.attributes.position.needsUpdate = true;

    // 大约每 20 米画一个方向箭头
    let na = 0;
    for (let i = 3; i < pts.length - 1 && na < MAX_ARROWS; i += 4) {
      let dx = pts[i + 1].x - pts[i - 1].x, dz = pts[i + 1].z - pts[i - 1].z;
      const l = Math.hypot(dx, dz) || 1;
      writeChevron(this.chevrons.arr, na * 18, pts[i].x, pts[i].z, dx / l, dz / l, 1.55);
      na++;
    }
    this.chevrons.geo.setDrawRange(0, na * 6);
    this.chevrons.geo.attributes.position.needsUpdate = true;

    // 转弯处的金色箭头（平滑后的路径会把一个弯分散到多个
    // 采样点，因此标记之间至少保留 25 米）
    let nt = 0, lastTurn = -100;
    for (let i = 1; i < pts.length - 1 && nt < MAX_TURNS; i++) {
      const a = pts[i - 1], b = pts[i], c = pts[i + 1];
      const v1x = b.x - a.x, v1z = b.z - a.z, v2x = c.x - b.x, v2z = c.z - b.z;
      const l1 = Math.hypot(v1x, v1z), l2 = Math.hypot(v2x, v2z);
      if (l1 < 0.01 || l2 < 0.01) continue;
      const dot = (v1x * v2x + v1z * v2z) / (l1 * l2);
      const angle = Math.acos(Math.max(-1, Math.min(1, dot)));
      const travelled = i * STEP;
      if (angle > 0.32 && travelled - lastTurn > 25) {
        writeChevron(this.turns.arr, nt * 18, b.x, b.z, v2x / l2, v2z / l2, 2.3);
        nt++;
        lastTurn = travelled;
      }
    }
    this.turns.geo.setDrawRange(0, nt * 6);
    this.turns.geo.attributes.position.needsUpdate = true;
    this.turnCount = nt;
    return pts.length;
  }

  hide() {
    this.visible = false;
    this.group.visible = false;
    this.points = [];
    this.turnCount = 0;
    if (this.ribbon) this.ribbon.geometry.setDrawRange(0, 0);
    if (this.chevrons) this.chevrons.geo.setDrawRange(0, 0);
    if (this.turns) this.turns.geo.setDrawRange(0, 0);
  }
}
