// 静态网格合批：把大型静态组里「同材质」的多个 Mesh 合并成一个 BufferGeometry。
// 地标 / 机场每组有 150~200 个独立网格，逐帧提交这些绘制调用是低配设备卡顿
// 的主因。合并后每组只剩十几个网格，三角形总数不变。
// 注意：只合并没有子节点、没有 userData 标记的纯静态网格，避免动到
// 需要单独动画 / 交互 / 着色器特效的对象。
import * as THREE from 'three';

const _invMatrix = new THREE.Matrix4();
const _localMatrix = new THREE.Matrix4();
const _normalMatrix = new THREE.Matrix3();
const _vec = new THREE.Vector3();

// 把若干 Mesh 的几何体烘焙到 root 的局部坐标系并拼接。
// 只保留 position / normal / uv —— 本项目材质均不使用顶点色等其他属性。
function mergeGeometries(meshes, rootInverse) {
  let total = 0;
  const prepared = [];
  for (const mesh of meshes) {
    const geo = mesh.geometry;
    if (!geo || !geo.attributes.position) continue;
    const indexed = !!geo.index;
    const count = indexed ? geo.index.count : geo.attributes.position.count;
    total += count;
    prepared.push({
      geo, indexed, count,
      matrix: new THREE.Matrix4().copy(rootInverse).multiply(mesh.matrixWorld),
    });
  }
  if (!prepared.length) return null;

  const position = new Float32Array(total * 3);
  const normal = new Float32Array(total * 3);
  const uv = new Float32Array(total * 2);
  let offset = 0;
  for (const item of prepared) {
    const g = item.geo;
    const gp = g.attributes.position;
    const gn = g.attributes.normal;
    const gu = g.attributes.uv;
    const indices = item.indexed ? g.index.array : null;
    _normalMatrix.getNormalMatrix(item.matrix);
    for (let i = 0; i < item.count; i++) {
      const vi = indices ? indices[i] : i;
      const o = (offset + i) * 3;
      _vec.fromBufferAttribute(gp, vi).applyMatrix4(item.matrix);
      position[o] = _vec.x; position[o + 1] = _vec.y; position[o + 2] = _vec.z;
      if (gn) {
        _vec.fromBufferAttribute(gn, vi).applyMatrix3(_normalMatrix).normalize();
        normal[o] = _vec.x; normal[o + 1] = _vec.y; normal[o + 2] = _vec.z;
      } else {
        normal[o + 1] = 1;
      }
      if (gu) {
        uv[(offset + i) * 2] = gu.getX(vi);
        uv[(offset + i) * 2 + 1] = gu.getY(vi);
      }
    }
    offset += item.count;
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(position, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  merged.computeBoundingSphere();
  return merged;
}

// 合并 root 下同材质的静态网格，返回减少的绘制调用数量。
export function batchStaticMeshes(root, minBatch = 3) {
  if (!root || !root.isObject3D) return 0;
  root.updateMatrixWorld(true);
  _invMatrix.copy(root.matrixWorld).invert();

  const buckets = new Map();
  root.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh) return;
    if (!o.geometry || !o.material || Array.isArray(o.material)) return;
    if (o.children && o.children.length) return;
    if (o.userData && Object.keys(o.userData).length) return;
    let bucket = buckets.get(o.material.uuid);
    if (!bucket) { bucket = { mat: o.material, list: [] }; buckets.set(o.material.uuid, bucket); }
    bucket.list.push(o);
  });

  let saved = 0;
  for (const bucket of buckets.values()) {
    if (bucket.list.length < minBatch) continue;
    const merged = mergeGeometries(bucket.list, _invMatrix);
    if (!merged) continue;
    const batched = new THREE.Mesh(merged, bucket.mat);
    batched.name = `batched-${bucket.list.length}`;
    batched.castShadow = bucket.list.some((m) => m.castShadow);
    batched.receiveShadow = bucket.list.some((m) => m.receiveShadow);
    batched.frustumCulled = true;
    root.add(batched);
    for (const mesh of bucket.list) {
      if (mesh.parent) mesh.parent.remove(mesh);
      mesh.geometry.dispose();
    }
    saved += bucket.list.length - 1;
  }
  return saved;
}

// 批量处理场景中所有地标 / 机场静态组。
export function batchWorldStatics(scene) {
  let saved = 0;
  const groups = [];
  scene.traverse((o) => {
    if (o.isGroup && /^(landmark-|airfield)/.test(o.name || '')) groups.push(o);
  });
  for (const g of groups) saved += batchStaticMeshes(g);
  return { groups: groups.length, saved };
}
