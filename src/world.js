// 世界扩展：第一座机场之外的巨山，以及山后的第二座
// 城市和机场。全部用基础几何体绘制（无外部素材）。
// 所有地标坐标都放在 WORLD 中，测试可以据此推理。
import * as THREE from 'three';
import { BUILDING_HEIGHT_SCALE } from './city.js';

export const WORLD = {
  // 主城为 27×27 街区：总宽 2342，半宽 1171。
  mainHalf: 1171,
  airfield1Z: -1245,          // layout.start - 74
  mountain: { x: 0, z: -1750, halfW: 660, halfD: 210, height: 280 },
  city2: { cx: 0, cz: -2700, blocks: 11, block: 88, road: 20 },
  airfield2: { z: -3420, x0: -300, x1: 300, taxiStartZ: -3296 },
  // 深圳市中心：山后城以东的独立街区，中间有深圳河贯通。
  shenzhen: { cx: 1500, cz: -2900, blocks: 9, block: 88, road: 20 },
  airfield3: { z: -3620, x0: 1240, x1: 1840, taxiStartZ: -3480 },
  worldLimit: 4200,
};

// 确定性随机数，让卫星城在多次加载后保持一致。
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

// ---------------------------------------------------------------- 巨山
// 一整座锥形山体，顶点颜色分层（草地 -> 岩石 -> 积雪）。
// 地面交通被矩形占地碰撞体挡住；飞机可以从上方飞过。
export function createMountain(scene) {
  const M = WORLD.mountain;
  const group = new THREE.Group();
  group.name = 'giant-mountain';
  scene.add(group);

  const segX = 72, segZ = 40;
  const geo = new THREE.PlaneGeometry(M.halfW * 2, M.halfD * 2, segX, segZ);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const colors = [];
  const cLow = new THREE.Color(0x2f4436);   // 草地 / 森林基座
  const cMid = new THREE.Color(0x585652);   // 岩石
  const cHigh = new THREE.Color(0xdfe7ee);  // 雪顶
  const tmp = new THREE.Color();
  // 确定性的脊状噪声
  const R = rng(881231);
  const bumps = Array.from({ length: 26 }, () => ({ x: R() * 2 - 1, z: R() * 2 - 1, a: 0.5 + R() * 0.5, s: 0.12 + R() * 0.3 }));

  for (let i = 0; i < pos.count; i++) {
    const lx = pos.getX(i), lz = pos.getZ(i);
    const u = lx / M.halfW, v = lz / M.halfD;
    const r = Math.min(1, Math.hypot(u, v));
    let h = 0;
    if (r < 1) {
      // 平滑的钟形轮廓，峰顶略尖
      h = Math.pow(1 - r, 1.45);
      let ridge = 0;
      for (const b of bumps) {
        const d = Math.hypot(u - b.x, v - b.z);
        ridge += b.a * Math.max(0, 1 - d / b.s);
      }
      h *= 0.86 + 0.14 * Math.min(1.4, ridge);
    }
    pos.setY(i, h * M.height);
    const t = h;
    if (t < 0.45) tmp.copy(cLow).lerp(cMid, t / 0.45);
    else tmp.copy(cMid).lerp(cHigh, Math.min(1, (t - 0.45) / 0.4));
    colors.push(tmp.r, tmp.g, tmp.b);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(M.x, 0, M.z);
  mesh.receiveShadow = true;
  mesh.castShadow = true;
  mesh.name = 'mountain-surface';
  group.add(mesh);

  // 占地碰撞体：在山脚挡住汽车 / 行人（他们从两侧绕过），
  // 但低于巡航高度，飞机很容易越过。
  const baseCollider = {
    x0: M.x - M.halfW * 0.82, x1: M.x + M.halfW * 0.82,
    z0: M.z - M.halfD * 0.82, z1: M.z + M.halfD * 0.82,
    h: M.height,
  };

  return { group, mesh, collider: baseCollider, ...M };
}

// 山后城的街区矩形（世界坐标）。选址、行人生成与路灯共用，
// 保证塔楼地块与普通建筑不会重叠。
export function satelliteBlockRects() {
  const C = WORLD.city2;
  const pitch = C.block + C.road;
  const total = C.blocks * pitch + C.road;
  const start = -total / 2;
  const rects = [];
  for (let i = 0; i < C.blocks; i++) {
    for (let j = 0; j < C.blocks; j++) {
      const bx = start + C.road + i * pitch;
      const bz = start + C.road + j * pitch;
      rects.push({
        x0: C.cx + bx, z0: C.cz + bz,
        x1: C.cx + bx + C.block, z1: C.cz + bz + C.block,
        cx: C.cx + bx + C.block / 2, cz: C.cz + bz + C.block / 2,
      });
    }
  }
  return rects;
}

// ---------------------------------------------------------------- 卫星城
// 山后一座较小的城市（11×11 街区），有自己的道路网、
// 建筑与世界碰撞体。使用实例化网格保持绘制调用低。
// reserve 为预留地块（例如迁来的地标塔），这些街区不再生成普通建筑。
export function createSatelliteCity(scene, reserve = []) {
  const C = WORLD.city2;
  const R = rng(20261129);
  const group = new THREE.Group();
  group.name = 'satellite-city';
  scene.add(group);

  const pitch = C.block + C.road;
  const total = C.blocks * pitch + C.road;
  const start = C.start = -total / 2;
  const half = total / 2;
  const roadLines = [];
  for (let i = 0; i <= C.blocks; i++) roadLines.push(start + C.road / 2 + i * pitch);

  const colliders = [];
  const buildings = [];
  const parkRects = [];
  const PARK = new Set(['2,3', '7,6', '4,8']);
  const blockRects = satelliteBlockRects();
  const reserved = (rect) => reserve.some((r) =>
    rect.x0 < r.x1 && rect.x1 > r.x0 && rect.z0 < r.z1 && rect.z1 > r.z0);

  // 卫星城的地面板
  const slab = new THREE.Mesh(
    new THREE.PlaneGeometry(total + 40, total + 40),
    new THREE.MeshStandardMaterial({ color: 0x222832, roughness: 1 })
  );
  slab.rotation.x = -Math.PI / 2;
  slab.position.set(C.cx, -0.01, C.cz);
  slab.receiveShadow = true;
  group.add(slab);

  // 道路虚线（实例化）
  const dashLines = [];
  for (const l of roadLines) {
    for (let t = start + 6; t < start + total - 6; t += 12) {
      dashLines.push([C.cx + l, C.cz + t, 0], [C.cx + t, C.cz + l, Math.PI / 2]);
    }
  }
  {
    const g = new THREE.PlaneGeometry(0.4, 4.5);
    const im = new THREE.InstancedMesh(g, new THREE.MeshBasicMaterial({ color: 0xc9cfc2, transparent: true, opacity: 0.5 }), dashLines.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), one = new THREE.Vector3(1, 1, 1);
    dashLines.forEach((d, i) => {
      e.set(-Math.PI / 2, 0, d[2]); q.setFromEuler(e);
      m.compose(new THREE.Vector3(d[0], 0.02, d[1]), q, one);
      im.setMatrixAt(i, m);
    });
    im.instanceMatrix.needsUpdate = true;
    group.add(im);
  }

  // 建筑按颜色分组到少数实例化网格中
  const colourBuckets = new Map();
  const palette = [0x4b5568, 0x5b6477, 0x3f4859, 0x6a5f57, 0x455a63];
  for (let i = 0; i < C.blocks; i++) {
    for (let j = 0; j < C.blocks; j++) {
      const bx = start + C.road + i * pitch;
      const bz = start + C.road + j * pitch;
      if (PARK.has(`${i},${j}`)) {
        parkRects.push({ cx: C.cx + bx + C.block / 2, cz: C.cz + bz + C.block / 2 });
        continue;
      }
      // 预留给地标塔的街区保持空地，避免建筑穿模。
      if (reserved(blockRects[i * C.blocks + j])) continue;
      const cx0 = C.cx + bx, cz0 = C.cz + bz;
      let x = cx0 + 3;
      while (x < cx0 + C.block - 6) {
        const w = Math.min(14 + R() * 10, cx0 + C.block - 3 - x);
        if (w < 7) break;
        const d = 12 + R() * 14;
        // 卫星城建筑与主城一样采用 65% 的高度提升。
        const h = (10 + R() * 46) * BUILDING_HEIGHT_SCALE;
        const wx = x + w / 2, wz = cz0 + C.block / 2;
        const ci = Math.floor(R() * palette.length);
        const col = palette[ci];
        if (!colourBuckets.has(col)) colourBuckets.set(col, []);
        colourBuckets.get(col).push({ x: wx, z: wz, w: w - 1.2, d: d, h: h });
        const bb = { x0: wx - (w - 1.2) / 2, z0: wz - d / 2, x1: wx + (w - 1.2) / 2, z1: wz + d / 2 };
        colliders.push({ ...bb, h });
        buildings.push({ ...bb, h });
        x += w + 1.5 + R() * 1.5;
      }
    }
  }
  for (const [col, list] of colourBuckets) {
    const g = new THREE.BoxGeometry(1, 1, 1);
    const im = new THREE.InstancedMesh(g, new THREE.MeshStandardMaterial({ color: col, roughness: 0.85 }), list.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1);
    list.forEach((b, i) => {
      m.compose(new THREE.Vector3(b.x, b.h / 2, b.z), q, new THREE.Vector3(b.w, b.h, b.d));
      im.setMatrixAt(i, m);
    });
    im.instanceMatrix.needsUpdate = true;
    im.castShadow = true; im.receiveShadow = true;
    group.add(im);
  }

  // ---- 街道照明：灯柱与灯头用实例化网格绘制，真实点光源只放少量，
  // 并纳入主循环的可见光预算，避免远处路灯拖垮帧率。
  const lampSpots = [];
  for (const l of roadLines) {
    // 每条道路两侧交替布置灯柱（跳过边缘几条避免过密）。
    for (let t = start + C.road + 12; t < start + total - C.road - 12; t += 46) {
      lampSpots.push([C.cx + l, C.cz + t]);
      lampSpots.push([C.cx + t, C.cz + l]);
    }
  }
  if (lampSpots.length) {
    const poleGeo = new THREE.CylinderGeometry(0.13, 0.18, 7, 6);
    const headGeo = new THREE.BoxGeometry(0.8, 0.24, 1.2);
    const glowGeo = new THREE.SphereGeometry(2.8, 10, 8);
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x39404d, roughness: 0.6, metalness: 0.6 });
    const headMat = new THREE.MeshStandardMaterial({
      color: 0x30363f, emissive: 0xffd9a0, emissiveIntensity: 1.8, roughness: 0.4,
    });
    // 半透明光晕始终可见，夜里叠加暖色点光源照亮路面。
    const glowMat = new THREE.MeshBasicMaterial({
      color: 0xffd9a0, transparent: true, opacity: 0.12,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const poles = new THREE.InstancedMesh(poleGeo, poleMat, lampSpots.length);
    const heads = new THREE.InstancedMesh(headGeo, headMat, lampSpots.length);
    const glows = new THREE.InstancedMesh(glowGeo, glowMat, lampSpots.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1);
    lampSpots.forEach(([x, z], i) => {
      m.compose(new THREE.Vector3(x, 3.5, z), q, one);
      poles.setMatrixAt(i, m);
      m.compose(new THREE.Vector3(x, 6.9, z), q, one);
      heads.setMatrixAt(i, m);
      glows.setMatrixAt(i, m);
    });
    poles.instanceMatrix.needsUpdate = true;
    heads.instanceMatrix.needsUpdate = true;
    glows.instanceMatrix.needsUpdate = true;
    group.add(poles, heads, glows);
  }
  // 少数路口放真实点光源，白天微弱、夜间明亮（由 main.js 更新）。
  const lights = [];
  for (const [x, z] of [
    [C.cx - pitch * 2, C.cz - pitch * 2], [C.cx + pitch * 2, C.cz - pitch * 2],
    [C.cx - pitch * 2, C.cz + pitch * 2], [C.cx + pitch * 2, C.cz + pitch * 2],
  ]) {
    const light = new THREE.PointLight(0xffd9a0, 0, 260, 2);
    light.position.set(x, 9, z);
    light.userData = { day: 0, night: 60 };
    group.add(light);
    lights.push(light);
  }

  return {
    group, colliders, buildings, parkRects, roadLines, blockRects, lights,
    lampCount: lampSpots.length,
    start, half, total, cx: C.cx, cz: C.cz,
    center: { x: C.cx, z: C.cz },
  };
}
