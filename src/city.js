// 程序化城市：道路网格、街区、建筑、公园、路灯、地面
import * as THREE from 'three';

// ------------------------------------------------------------------ 数学工具
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ------------------------------------------------------------------ 城市布局配置
export const CITY = {
  blocks: 27,        // 单轴方向街区数量（是原来 9 的三倍，街道更长）
  block: 66,         // 单个街区大小（建筑区域）
  road: 20,          // 道路宽度
};

// 普通非地标建筑高度为原版天际线的 1.65 倍
// 展示用塔楼 / 一比一地标保持真实比例
export const BUILDING_HEIGHT_SCALE = 1.65;

export function computeLayout() {
  const { blocks, block, road } = CITY;
  const pitch = block + road;
  const total = blocks * pitch + road;
  const start = -total / 2;
  const roadLines = [];   // 每条道路中心线坐标（x 和 z 方向共用）
  for (let i = 0; i <= blocks; i++) roadLines.push(start + road / 2 + i * pitch);
  const blockRects = [];
  for (let i = 0; i < blocks; i++) {
    for (let j = 0; j < blocks; j++) {
      const x0 = start + road + i * pitch;
      const z0 = start + road + j * pitch;
      blockRects.push({ i, j, x0, z0, x1: x0 + block, z1: z0 + block, cx: x0 + block / 2, cz: z0 + block / 2 });
    }
  }
  return { pitch, total, start, roadW: road, blockSize: block, roadLines, blockRects, half: total / 2 };
}

// 在这里生成建筑碰撞盒，供玩家查询
export function createCity(scene, layout, R, opts = {}) {
  const onProgress = opts.onProgress || (() => {});
  // 可进入建筑的占地范围，由外部传入；城市生成时这些地块留空
  const interiorSpecs = opts.interiors || [];
  const { roadW, blockSize, half } = layout;

  const colliders = [];   // 碰撞盒数组：{x0,z0,x1,z1}
  const buildings = [];   // 建筑信息：{mesh, x0,z0,x1,z1, h}
  const group = new THREE.Group();
  group.name = 'city';
  scene.add(group);

  // ---------------------------------------------------------------- 颜色调色板
  const facadePalette = [
    0x2b3140, 0x353c4d, 0x3f4657, 0x4a4f60, 0x272c38,
    0x5a5048, 0x6b5f52, 0x39485a, 0x4a3f52, 0x2f3a3a,
    0x7a7268, 0x565a63, 0x68505a, 0x445066,
  ];
  const litPalette = [0xffd9a0, 0xffe9c4, 0xffc48a, 0xcfe8ff, 0xa8c8ff, 0xfff4d6, 0xffb36b];

  // 使用适合实例化的方案：缓存同材质，减少绘制调用
  const facadeMats = facadePalette.map((c) =>
    new THREE.MeshStandardMaterial({ color: c, roughness: 0.85, metalness: 0.08, flatShading: false })
  );
  const windowMat = new THREE.MeshStandardMaterial({
    color: 0x0b1220, roughness: 0.2, metalness: 0.6,
    emissive: 0xffc98a, emissiveIntensity: 0.03,
  });
  windowMat.userData.window = true;
  const windowMatOff = new THREE.MeshStandardMaterial({
    color: 0x0d1626, roughness: 0.15, metalness: 0.7, emissive: 0xffc98a, emissiveIntensity: 0.05,
  });
  windowMatOff.userData.window = true;
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x1b1f28, roughness: 0.95 });
  const curbMat = new THREE.MeshStandardMaterial({ color: 0x8d93a0, roughness: 0.9 });
  const sidewalkMat = new THREE.MeshStandardMaterial({ color: 0x9aa0ab, roughness: 0.92 });
  const parkMat = new THREE.MeshStandardMaterial({ color: 0x2f5d34, roughness: 1 });
  const pathMat = new THREE.MeshStandardMaterial({ color: 0x8a8272, roughness: 1 });
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4a3524, roughness: 1 });
  const leafMats = [0x2e6b35, 0x387a3c, 0x28582f].map(
    (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 1, flatShading: true })
  );

  // 批量列表：几何体+材质 → 实例变换，最后统一烘焙
  const buildList = new Map();   // 近处建筑、屋顶、窗户、树木、路灯
  const farList = new Map();     // 远处无阴影简化建筑
  const wallMats = [0xb8a68c, 0x9fc0b8, 0xd4b8a0, 0xa8a8b8, 0xc8b090].map(
    (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.95 })
  );
  const roofMats = {};
  for (const c of [0x7a3b2e, 0x3d4a5c, 0x5c3a24, 0x4a2f52]) {
    roofMats[c] = new THREE.MeshStandardMaterial({ color: c, roughness: 0.9, flatShading: true });
  }
  const doorMat = new THREE.MeshStandardMaterial({ color: 0x3a2a1e, roughness: 0.9 });
  const buildMats = { list: buildList, wallMats, roofMats, windowMat, doorMat };
  const farLists = { near: buildList, far: farList };

  const buildCtx = {
    R, facadeMats, windowMat, windowMatOff, roofMat, litPalette,
    buildings, colliders, buildMats, farLists,
  };

  // ---------------------------------------------------------------- 地面
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(half * 2 + 5200, half * 2 + 5200),
    new THREE.MeshStandardMaterial({ color: 0x141922, roughness: 1 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.02;
  ground.receiveShadow = true;
  ground.name = 'ground';
  group.add(ground);

  // 沥青路面，略高于底层地面
  const asphalt = new THREE.Mesh(
    new THREE.PlaneGeometry(half * 2 + 8, half * 2 + 8),
    new THREE.MeshStandardMaterial({ color: 0x262b34, roughness: 0.9 })
  );
  asphalt.rotation.x = -Math.PI / 2;
  asphalt.position.y = 0.0;
  asphalt.receiveShadow = true;
  group.add(asphalt);

  // ---------------------------------------------------------------- 道路标线
  const markMat = new THREE.MeshBasicMaterial({ color: 0xd8d8cc, transparent: true, opacity: 0.55 });
  const lines = [];
  const dashGeo = new THREE.PlaneGeometry(0.35, 4.2);
  for (const c of layout.roadLines) {
    for (let t = -half + 6; t < half - 6; t += 11) {
      lines.push({ x: c, z: t, rot: 0 });
      lines.push({ x: t, z: c, rot: Math.PI / 2 });
    }
  }
  const dashes = new THREE.InstancedMesh(dashGeo, markMat, lines.length);
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const one = new THREE.Vector3(1, 1, 1);
  lines.forEach((l, idx) => {
    e.set(-Math.PI / 2, 0, l.rot);
    q.setFromEuler(e);
    m4.compose(new THREE.Vector3(l.x, 0.012, l.z), q, one);
    dashes.setMatrixAt(idx, m4);
  });
  dashes.instanceMatrix.needsUpdate = true;
  group.add(dashes);

  // ---------------------------------------------------------------- 斑马线
  const zebraMat = new THREE.MeshBasicMaterial({ color: 0xcfcfc0, transparent: true, opacity: 0.42 });
  const zebras = []; // 所有斑马线实例矩阵，合并成一个实例网格
  for (const b of layout.blockRects) {
    for (const side of [0, 1, 2, 3]) {
      const z = side === 0 ? b.z0 - roadW / 2 : side === 1 ? b.z1 + roadW / 2 : null;
      const x = side === 2 ? b.x0 - roadW / 2 : side === 3 ? b.x1 + roadW / 2 : null;
      for (let k = 0; k < 6; k++) {
        const g = new THREE.Object3D();
        if (z !== null) g.position.set(b.x0 + 6 + k * 10.5, 0.014, z);
        else g.position.set(x, 0.014, b.z0 + 6 + k * 10.5);
        g.rotation.x = -Math.PI / 2;
        if (z !== null) g.scale.set(1.1, 6.5, 1);
        else g.scale.set(6.5, 1.1, 1);
        g.updateMatrix();
        zebras.push(g.matrix.clone());
      }
    }
  }
  // 全部斑马线放到同一个实例网格
  {
    const zg = new THREE.PlaneGeometry(1, 1);
    const zim = new THREE.InstancedMesh(zg, zebraMat, zebras.length);
    zebras.forEach((m, i) => zim.setMatrixAt(i, m));
    zim.instanceMatrix.needsUpdate = true;
    group.add(zim);
  }

  // ---------------------------------------------------------------- 街区循环
  const sidewalkGeo = new THREE.BoxGeometry(1, 0.22, 1);
  const parkRects = [];
  // 原来 9x9 的地标位置，按比例缩放到大网格，保证公园、低密度区域分布均匀
  const N = CITY.blocks, S = N / 9;
  const scaled = (pairs) => new Set(pairs.map(([i, j]) => `${Math.round(i * S)},${Math.round(j * S)}`));
  const CITY_PARKS = scaled([[2, 2], [6, 5], [4, 7], [1, 7], [7, 1], [5, 3], [3, 6], [7, 7]]);
  const LOW_BLOCKS = scaled([[0, 6], [1, 7], [7, 1], [8, 2], [2, 0], [8, 8], [0, 2]]);
  // 超过这个距离，区块使用简化无阴影版本
  // 近处才渲染窗户细节，否则实例数量爆炸，渲染卡顿
  const FAR_DIST = 300;

  for (const b of layout.blockRects) {
    // 人行道底座：27×27=729 块，改为按空间块批量实例化，
    // 从 729 次绘制降到约 25 次，并随区块一起做距离剔除。
    collect(buildList, sidewalkGeo, sidewalkMat, b.cx, 0.11, b.cz, blockSize + 6, 1, blockSize + 6, 0, false);

    const isPark = CITY_PARKS.has(`${b.i},${b.j}`);
    if (isPark) {
      parkRects.push(b);
      // 草地
      const grass = new THREE.Mesh(new THREE.PlaneGeometry(blockSize - 6, blockSize - 6), parkMat);
      grass.rotation.x = -Math.PI / 2;
      grass.position.set(b.cx, 0.23, b.cz);
      grass.receiveShadow = true;
      group.add(grass);
      // 十字小路
      const p1 = new THREE.Mesh(new THREE.PlaneGeometry(blockSize - 8, 5), pathMat);
      p1.rotation.x = -Math.PI / 2; p1.position.set(b.cx, 0.235, b.cz); group.add(p1);
      const p2 = new THREE.Mesh(new THREE.PlaneGeometry(5, blockSize - 8), pathMat);
      p2.rotation.x = -Math.PI / 2; p2.position.set(b.cx, 0.235, b.cz); group.add(p2);
      // 树木
      const treeCount = 5;
      for (let t = 0; t < treeCount; t++) {
        const tx = b.cx + (R() - 0.5) * (blockSize - 18);
        const tz = b.cz + (R() - 0.5) * (blockSize - 18);
        if (Math.abs(tx - b.cx) < 5 || Math.abs(tz - b.cz) < 5) continue;
        addTree(group, tx, tz, 0.8 + R() * 0.7, trunkMat, leafMats[Math.floor(R() * leafMats.length)], buildList);
      }
      continue;
    }

    // 将街区切分为多个地块（外圈建筑）
    const x0 = b.x0 + 4, x1 = b.x1 - 4, z0 = b.z0 + 4, z1 = b.z1 - 4;
    const lots = [];
    const depth = 15 + R() * 6;

    // 低密度区块：独栋住宅，带屋顶
    if (LOW_BLOCKS.has(`${b.i},${b.j}`)) {
      const nx = 3, nz = 3;
      const cw = (x1 - x0) / nx, ch = (z1 - z0) / nz;
      for (let ci = 0; ci < nx; ci++) {
        for (let ri = 0; ri < nz; ri++) {
          const rx0 = x0 + ci * cw + 3, rx1 = x0 + (ci + 1) * cw - 3;
          const rz0 = z0 + ri * ch + 3, rz1 = z0 + (ri + 1) * ch - 3;
          const w = Math.min(11, rx1 - rx0), d = Math.min(9, rz1 - rz0);
          if (w < 6 || d < 5) continue;
          const cx = (rx0 + rx1) / 2, cz = (rz0 + rz1) / 2;
          if (R() < 0.08) { // 小概率变成前院树木而不是房子
            addTree(group, cx, cz, 0.9 + R() * 0.5, trunkMat, leafMats[Math.floor(R() * leafMats.length)], buildList);
            continue;
          }
          addHouse(group, cx, cz, w, d, R, buildMats, colliders, buildings);
        }
      }
      continue;
    }

    // 北边、南边地块条带
    for (const edge of [0, 1]) {
      let x = x0;
      while (x < x1 - 6) {
        const w = Math.min(12 + R() * 10, x1 - x);
        if (w < 7) break;
        const zz0 = edge === 0 ? z0 : z1 - depth;
        const zz1 = edge === 0 ? z0 + depth : z1;
        lots.push({ x0: x, x1: x + w, z0: zz0, z1: zz1 });
        x += w + 1.2 + R() * 1.6;
      }
    }
    // 西边、东边地块条带（南北条带之间）
    for (const edge of [0, 1]) {
      let z = z0 + depth + 2;
      while (z < z1 - depth - 2 - 6) {
        const w = Math.min(12 + R() * 9, z1 - depth - 2 - z);
        if (w < 7) break;
        const xx0 = edge === 0 ? x0 : x1 - depth;
        const xx1 = edge === 0 ? x0 + depth : x1;
        lots.push({ x0: xx0, x1: xx1, z0: z, z1: z + w });
        z += w + 1.4 + R() * 1.4;
      }
    }
    // 内部填充地块
    const midX0 = x0 + depth + 3, midX1 = x1 - depth - 3;
    const midZ0 = z0 + depth + 3, midZ1 = z1 - depth - 3;
    if (midX1 - midX0 > 10 && midZ1 - midZ0 > 10) {
      const cols = Math.max(1, Math.round((midX1 - midX0) / 16));
      const rows = Math.max(1, Math.round((midZ1 - midZ0) / 16));
      const cw = (midX1 - midX0) / cols, ch = (midZ1 - midZ0) / rows;
      for (let ci = 0; ci < cols; ci++) {
        for (let ri = 0; ri < rows; ri++) {
          const pad2 = 1.2;
          lots.push({
            x0: midX0 + ci * cw + pad2, x1: midX0 + (ci + 1) * cw - pad2,
            z0: midZ0 + ri * ch + pad2, z1: midZ0 + (ri + 1) * ch - pad2,
          });
        }
      }
    }

    // 市中心高度衰减：离中心越近越高
    const distCenter = Math.hypot(b.cx, b.cz) / half;
    const far = Math.hypot(b.cx, b.cz) > FAR_DIST;

    for (const lot of lots) {
      const w = lot.x1 - lot.x0, d = lot.z1 - lot.z0;
      if (w < 4 || d < 4) continue;

      // 可进入建筑：这里不生成实体外壳
      // 用相交判断地块，内部模块自己绘制墙体和碰撞，避免把门堵死
      const overlaps = (a, s) => a.x0 < s.x1 && a.x1 > s.x0 && a.z0 < s.z1 && a.z1 > s.z0;
      const hit = interiorSpecs.find((s) => overlaps(lot, s));
      if (hit) {
        continue;
      }

      if (R() < 0.06) { // 小概率留出空地/庭院
        if (R() < 0.4) addTree(group, (lot.x0 + lot.x1) / 2, (lot.z0 + lot.z1) / 2, 1, trunkMat, leafMats[0], buildList);
        continue;
      }
      const towerChance = Math.max(0, 0.72 - distCenter * 0.95);
      const isTower = R() < towerChance;
      const base = 9 + R() * 12;
      const h = (isTower ? base + 28 + R() * 60 : base + R() * 8) * BUILDING_HEIGHT_SCALE;
      addBuilding(group, lot, h, {
        R, facadeMats, windowMat, windowMatOff, roofMat, litPalette,
        buildings, colliders, far, list: far ? farList : buildList,
      });
    }

    // 街区四个角放置路灯
    // 对角两盏即可照亮街口，少一半灯柱 / 发光点。
    for (const [sx, sz] of [[-1, -1], [1, 1]]) {
      addStreetLamp(group, b.cx + sx * (blockSize / 2 + 1.6), b.cz + sz * (blockSize / 2 + 1.6), sx, sz, buildList);
    }
  }

  // ---------------------------------------------------------------- 外部边界：隐形墙（世界边界）
  const wallTh = 4, W = half + 6;
  // 机场通道在城市北侧，计算通道开口位置，保证对齐
  const taxiFromX = -382, taxiToX = -304;
  const zAir = layout.start - 74, wallZ = -W;
  const crossT = (wallZ - (layout.start + 8)) / (zAir - (layout.start + 8));
  const gateX = taxiFromX + crossT * (taxiToX - taxiFromX), gateHalf = 14;
  const wallSegs = [
    [-W, -W - wallTh, gateX - gateHalf, -W],        // 北墙西侧段
    [gateX + gateHalf, -W - wallTh, W, -W],         // 北墙东侧段
    [-W, W, W, W + wallTh], [-W - wallTh, -W, -W, W],
  ];
  // 东墙：若配置了军营门洞（opts.eastGate），把整面墙拆成门洞南北两段，
  // 让玩家能出城走到城外的霓虹军营；否则保持完整东墙。
  const eastGate = opts.eastGate;
  if (eastGate) {
    const gz = eastGate.z, gh = eastGate.half;
    wallSegs.push([W, -W, W + wallTh, gz - gh]);         // 东墙门洞南段
    wallSegs.push([W, gz + gh, W + wallTh, W]);          // 东墙门洞北段
    // 门洞外到军营平台铺一条引道（视觉上连成一条出城路）
    const roadTo = eastGate.roadToX || W + 60;
    const apron = new THREE.Mesh(
      new THREE.PlaneGeometry(roadTo - W + 8, gh * 2),
      new THREE.MeshStandardMaterial({ color: 0x262b34, roughness: 0.9 })
    );
    apron.rotation.x = -Math.PI / 2;
    apron.position.set((W + roadTo) / 2 + 4, 0.005, gz);
    apron.receiveShadow = true;
    group.add(apron);
  } else {
    wallSegs.push([W, -W, W + wallTh, W]);
  }
  for (const [x0, z0, x1, z1] of wallSegs) {
    colliders.push({ x0, z0, x1, z1, h: 40 });
  }

  onProgress(0.9);

  // 把所有批量物件烘焙成少量实例网格
  const instanced = bake(buildList, group) + bake(farList, group);

  onProgress(1);
  return {
    group, colliders, buildings, parkRects, instanced,
    addTree: (x, z, s) => addTree(group, x, z, s, trunkMat, leafMats[Math.floor(R() * leafMats.length)]),
  };
}


// ------------------------------------------------------------------ 批量辅助函数
// 建筑生成时先存入变换列表，最后统一转为 InstancedMesh，控制绘制调用数量
// 按【材质 + 空间块】分组，方便视锥裁剪整块区域，保证大地图流畅
export const CHUNK = 600;
export function collect(list, geo, mat, x, y, z, sx = 1, sy = 1, sz = 1, rotY = 0, castShadow = true) {
  const cx = Math.floor(x / CHUNK), cz = Math.floor(z / CHUNK);
  const key = `${mat.uuid}|${cx},${cz}`;
  let bucket = list.get(key);
  if (!bucket) {
    bucket = { geo, mat, entries: [], castShadow };
    list.set(key, bucket);
  }
  bucket.entries.push({ x, y, z, sx, sy, sz, rotY });
}

const _bq = new THREE.Quaternion();
const _be = new THREE.Euler();
const _bm = new THREE.Matrix4();
const _bv = new THREE.Vector3();
const _bs = new THREE.Vector3();

export function bake(list, parent) {
  let count = 0;
  for (const bucket of list.values()) {
    if (!bucket.entries.length) continue;
    const im = new THREE.InstancedMesh(bucket.geo, bucket.mat, bucket.entries.length);
    for (let i = 0; i < bucket.entries.length; i++) {
      const e = bucket.entries[i];
      _bq.setFromEuler(_be.set(0, e.rotY, 0));
      _bv.set(e.x, e.y, e.z);
      _bs.set(e.sx, e.sy, e.sz);
      _bm.compose(_bv, _bq, _bs);
      im.setMatrixAt(i, _bm);
    }
    im.instanceMatrix.needsUpdate = true;
    im.castShadow = bucket.castShadow;
    im.receiveShadow = true;
    if (bucket.mat.userData.window) im.castShadow = false;
    // 计算包围球，让 Three.js 可以正确视锥裁剪
    im.computeBoundingSphere();
    im.userData.isChunk = true;
    // 实例级视锥剔除元数据：Three.js 的 InstancedMesh 只按整批包围球剔除，
    // 批内视野外的实例照样进顶点着色器。保存原始矩阵与各实例包围球，
    // 供主循环按需把可见实例紧凑重排到缓冲区前部。
    if (!bucket.geo.boundingSphere) bucket.geo.computeBoundingSphere();
    const bs = bucket.geo.boundingSphere;
    const n = bucket.entries.length;
    const raw = new Float32Array(n * 16);
    const centers = new Float32Array(n * 3);
    const radii = new Float32Array(n);
    const q = new THREE.Quaternion(), eu = new THREE.Euler(), pos = new THREE.Vector3(), scl = new THREE.Vector3();
    const mat = new THREE.Matrix4(), center = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      const e = bucket.entries[i];
      q.setFromEuler(eu.set(0, e.rotY, 0));
      pos.set(e.x, e.y, e.z); scl.set(e.sx, e.sy, e.sz);
      mat.compose(pos, q, scl);
      mat.toArray(raw, i * 16);
      center.copy(bs.center).applyMatrix4(mat);
      centers[i * 3] = center.x; centers[i * 3 + 1] = center.y; centers[i * 3 + 2] = center.z;
      radii[i] = bs.radius * Math.max(e.sx, e.sy, e.sz);
    }
    im.userData.cull = { raw, centers, radii, count: n, baseRadius: im.boundingSphere ? im.boundingSphere.radius : 0,
      bcx: im.boundingSphere ? im.boundingSphere.center.x : 0, bcy: im.boundingSphere ? im.boundingSphere.center.y : 0,
      bcz: im.boundingSphere ? im.boundingSphere.center.z : 0 };
    parent.add(im);
    count += bucket.entries.length;
  }
  list.clear();
  return count;
}

// ------------------------------------------------------------------ 普通建筑
const BOX = new THREE.BoxGeometry(1, 1, 1);
const WIN_GEO = new THREE.PlaneGeometry(1.7, 2.0);

function addBuilding(parent, lot, height, ctx) {
  const { R, facadeMats, windowMat, windowMatOff, roofMat, buildings, colliders, far } = ctx;
  const list = ctx.list;
  const w = lot.x1 - lot.x0, d = lot.z1 - lot.z0;
  const cx = (lot.x0 + lot.x1) / 2, cz = (lot.z0 + lot.z1) / 2;
  const mat = facadeMats[Math.floor(R() * facadeMats.length)];
  const cast = !far;

  // 主体墙体
  collect(list, BOX, mat, cx, height / 2 + 0.22, cz, w, height, d, 0, cast);

  // 塔楼顶部退台结构，低层建筑保持原有轮廓
  if (height > 34 * BUILDING_HEIGHT_SCALE && R() < 0.55) {
    const rw = w * (0.45 + R() * 0.3), rd = d * (0.45 + R() * 0.3);
    const rh = 4 + R() * 9;
    collect(list, BOX, mat, cx, height + rh / 2 + 0.22, cz, rw, rh, rd, 0, cast);
    collect(list, BOX, roofMat, cx, height + rh + 0.4, cz, rw + 1, 0.6, rd + 1, 0, false);
  }

  // 中层建筑屋顶小设备
  if (height <= 34 * BUILDING_HEIGHT_SCALE && R() < 0.7) {
    const n = 1 + Math.floor(R() * 2);
    for (let i = 0; i < n; i++) {
      const bw = 1.6 + R() * 2.4, bh = 0.8 + R() * 1.6, bd = 1.6 + R() * 2.4;
      collect(list, BOX, roofMat,
        cx + (R() - 0.5) * (w - bw - 2), height + bh / 2 + 0.24, cz + (R() - 0.5) * (d - bd - 2),
        bw, bh, bd, 0, cast);
    }
  }

  // 窗户：只在近处生成，远处简化不渲染窗户
  if (!far) {
    const floors = Math.floor((height - 3) / 3.6);
    const facades = [
      { len: w, rot: 0, ox: cx, oz: cz + d / 2 + 0.06, axis: 'x' },
      { len: w, rot: Math.PI, ox: cx, oz: cz - d / 2 - 0.06, axis: 'x' },
      { len: d, rot: Math.PI / 2, ox: cx + w / 2 + 0.06, oz: cz, axis: 'z' },
      { len: d, rot: -Math.PI / 2, ox: cx - w / 2 - 0.06, oz: cz, axis: 'z' },
    ];
    for (const f of facades) {
      const cols = Math.floor((f.len - 2) / 3.0);
      if (cols <= 0) continue;
      const span = (cols - 1) * 3.0;
      // 隔层隔列画窗：窗户是建筑实例里最大的一块开销，
      // 这样减少约 3/4 的实例，夜间仍保留足够灯光点。
      for (let fl = 0; fl < floors; fl += 2) {
        const y = 2.6 + fl * 3.6;
        for (let c = 0; c < cols; c += 2) {
          if (R() < 0.1) continue;
          const lit = R() < 0.4;
          const along = -span / 2 + c * 3.0;
          const px = f.ox + (f.axis === 'x' ? along : 0);
          const pz = f.oz + (f.axis === 'z' ? along : 0);
          collect(list, WIN_GEO, lit ? windowMat : windowMatOff, px, y + 0.22, pz, 1, 1, 1, f.rot, false);
        }
      }
    }
  }

  buildings.push({ x0: lot.x0, z0: lot.z0, x1: lot.x1, z1: lot.z1, h: height });
  colliders.push({ x0: lot.x0, z0: lot.z0, x1: lot.x1, z1: lot.z1, h: height });
}

// ------------------------------------------------------------------ 可进入建筑外壳
// 三面实墙，正面墙体预留门口；内部由别的模块绘制，这里只做外观匹配
function addEnterableShell(parent, lot, height, ctx, list, doorX) {
  const { R, facadeMats, windowMat, windowMatOff, far } = ctx;
  const w = lot.x1 - lot.x0, d = lot.z1 - lot.z0;
  const cx = (lot.x0 + lot.x1) / 2, cz = (lot.z0 + lot.z1) / 2;
  const mat = facadeMats[Math.floor(R() * facadeMats.length)];
  const cast = !far;
  const T = 0.45;
  const doorW = 2.6, doorH = 3.1;
  if (doorX === undefined) doorX = cx;

  // 门上方楼层主体，保持和普通建筑轮廓一致
  collect(list, BOX, mat, cx, doorH + (height - doorH) / 2 + 0.22, cz, w, height - doorH, d, 0, cast);
  // 一楼：正面门口左右墙体 + 其余三面完整墙体
  const leftW = (doorX - doorW / 2) - lot.x0;
  const rightW = lot.x1 - (doorX + doorW / 2);
  if (leftW > 0.3) collect(list, BOX, mat, lot.x0 + leftW / 2, doorH / 2 + 0.22, lot.z1 - T / 2, leftW, doorH, T, 0, cast);
  if (rightW > 0.3) collect(list, BOX, mat, lot.x1 - rightW / 2, doorH / 2 + 0.22, lot.z1 - T / 2, rightW, doorH, T, 0, cast);
  collect(list, BOX, mat, cx, doorH / 2 + 0.22, lot.z0 + T / 2, w, doorH, T, 0, cast);
  collect(list, BOX, mat, lot.x0 + T / 2, doorH / 2 + 0.22, cz, T, doorH, d, 0, cast);
  collect(list, BOX, mat, lot.x1 - T / 2, doorH / 2 + 0.22, cz, T, doorH, d, 0, cast);

  // 上层窗户，和普通建筑立面逻辑一致
  if (!far) {
    const floors = Math.max(0, Math.floor((height - doorH - 2) / 3.6));
    const facades = [
      { len: w, rot: 0, ox: cx, oz: cz + d / 2 + 0.06, axis: 'x' },
      { len: w, rot: Math.PI, ox: cx, oz: cz - d / 2 - 0.06, axis: 'x' },
      { len: d, rot: Math.PI / 2, ox: cx + w / 2 + 0.06, oz: cz, axis: 'z' },
      { len: d, rot: -Math.PI / 2, ox: cx - w / 2 - 0.06, oz: cz, axis: 'z' },
    ];
    for (const f of facades) {
      const cols = Math.floor((f.len - 2) / 3.0);
      if (cols <= 0) continue;
      const span = (cols - 1) * 3.0;
      for (let fl = 0; fl < floors; fl += 2) {
        const y = doorH + 2.2 + fl * 3.6;
        for (let c = 0; c < cols; c += 2) {
          if (R() < 0.1) continue;
          const along = -span / 2 + c * 3.0;
          const px = f.ox + (f.axis === 'x' ? along : 0);
          const pz = f.oz + (f.axis === 'z' ? along : 0);
          collect(list, WIN_GEO, R() < 0.4 ? windowMat : windowMatOff, px, y + 0.22, pz, 1, 1, 1, f.rot, false);
        }
      }
    }
  }
}

// ------------------------------------------------------------------ 独栋住宅
const ROOF_GEO = new THREE.ConeGeometry(0.72, 1, 4);
const ROOF_MATS = [0x7a3b2e, 0x3d4a5c, 0x5c3a24, 0x4a2f52];

function addHouse(parent, cx, cz, w, d, R, mats, colliders, buildings) {
  const list = mats.list;
  const h = (3.4 + R() * 1.4) * BUILDING_HEIGHT_SCALE;
  const wall = mats.wallMats[Math.floor(R() * mats.wallMats.length)];
  collect(list, BOX, wall, cx, h / 2 + 0.22, cz, w, h, d, 0, true);
  // 四坡屋顶，缩放适配房屋占地
  const roofMat = ROOF_MATS[Math.floor(R() * ROOF_MATS.length)];
  collect(list, ROOF_GEO, mats.roofMats[roofMat], cx, h + 0.22 + 1.1, cz, w / 0.72 * 0.78, 2.2, d / 0.72 * 0.78, Math.PI / 4, true);
  // 临街面：门 + 两扇窗
  collect(list, WIN_GEO, mats.windowMat, cx - w * 0.22, 1.9, cz + d / 2 + 0.04, 1, 1, 1, 0, false);
  collect(list, WIN_GEO, mats.windowMat, cx + w * 0.22, 1.9, cz + d / 2 + 0.04, 1, 1, 1, 0, false);
  collect(list, BOX, mats.doorMat, cx, 1.25, cz + d / 2 + 0.05, 1.1, 2.1, 0.12, 0, false);
  // 小烟囱
  if (R() < 0.5) collect(list, BOX, mats.roofMats[roofMat], cx + w * 0.2, h + 2.0, cz - d * 0.2, 0.6, 1.2, 0.6, 0, false);

  colliders.push({ x0: cx - w / 2 + 1, z0: cz - d / 2, x1: cx + w / 2 - 1, z1: cz + d / 2 + 0.35, h });
  buildings.push({ x0: cx - w / 2 + 1, z0: cz - d / 2, x1: cx + w / 2 - 1, z1: cz + d / 2, h });
}

// ------------------------------------------------------------------ 场景道具
const TRUNK_GEO = new THREE.CylinderGeometry(0.24, 0.34, 1, 6);
const LEAF_GEO = new THREE.IcosahedronGeometry(1, 0);

function addTree(parent, x, z, s, trunkMat, leafMat, list) {
  if (!list) {
    list = new Map();
    collect(list, TRUNK_GEO, trunkMat, x, 0.22 + 1.2 * s, z, s, 2.4 * s, s, 0, true);
    collect(list, LEAF_GEO, leafMat, x, 0.22 + 3.4 * s, z, 1.9 * s, 1.9 * s, 1.9 * s, 0, true);
    collect(list, LEAF_GEO, leafMat, x + 0.9 * s, 0.22 + 4.3 * s, z + 0.5 * s, 1.35 * s, 1.35 * s, 1.35 * s, 0, true);
    bake(list, parent);
    return;
  }
  collect(list, TRUNK_GEO, trunkMat, x, 0.22 + 1.2 * s, z, s, 2.4 * s, s, 0, true);
  collect(list, LEAF_GEO, leafMat, x, 0.22 + 3.4 * s, z, 1.9 * s, 1.9 * s, 1.9 * s, 0, true);
  collect(list, LEAF_GEO, leafMat, x + 0.9 * s, 0.22 + 4.3 * s, z + 0.5 * s, 1.35 * s, 1.35 * s, 1.35 * s, 0, true);
}

const POLE_GEO = new THREE.CylinderGeometry(0.12, 0.16, 7, 6);
const LAMP_HEAD_GEO = new THREE.BoxGeometry(0.7, 0.22, 1.1);
const GLOW_GEO = new THREE.SphereGeometry(2.6, 10, 8);

const lampPoleMat = new THREE.MeshStandardMaterial({ color: 0x2f3540, roughness: 0.6, metalness: 0.6 });
const lampHeadMat = new THREE.MeshStandardMaterial({
  color: 0x30363f, emissive: 0xffd9a0, emissiveIntensity: 1.6, roughness: 0.4,
});
const lampGlowMat = new THREE.MeshBasicMaterial({
  color: 0xffd9a0, transparent: true, opacity: 0.045, blending: THREE.AdditiveBlending, depthWrite: false,
});

function addStreetLamp(parent, x, z, sx, sz, list) {
  collect(list, POLE_GEO, lampPoleMat, x, 3.5, z, 1, 1, 1, 0, true);
  collect(list, BOX, lampPoleMat, x, 6.9, z - sz * 1.0, 0.12, 0.12, 2.2, 0, false);
  collect(list, LAMP_HEAD_GEO, lampHeadMat, x, 6.75, z - sz * 2.0, 1, 1, 1, 0, false);
  collect(list, GLOW_GEO, lampGlowMat, x, 6.6, z - sz * 2.0, 1, 1, 1, 0, false);
}