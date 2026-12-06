// 车辆：街机式驾驶物理 + 精细低多边形车模，支持上下车。
import * as THREE from 'three';

const WHEEL_R = 0.34;

export class Car {
  constructor(scene, opts = {}) {
    this.scene = scene;
    this.color = opts.color ?? 0xd7392f;
    this.kind = opts.kind ?? 'coupe';
    this.position = new THREE.Vector3(opts.x ?? 0, 0, opts.z ?? 0);
    this.yaw = opts.yaw ?? 0;
    this.velocity = new THREE.Vector3();
    this.angleVel = 0;          // 偏航角速度
    this.speed = 0;             // 带符号的前进速度
    this.steer = 0;
    this.occupied = false;
    this.isAI = false;
    this.throttle = 0;
    this.brake = 0;
    this.handbrake = false;
    this.colliders = opts.colliders || [];
    this.wheelSpin = 0;
    this.driftAmount = 0;

    // 物理常量
    this.maxSpeed = opts.maxSpeed ?? 46;      // m/s（约 165 km/h）
    this.maxReverse = 12;
    this.accel = opts.accel ?? 17;
    this.brakeForce = 30;
    this.engineBrake = 5.5;
    this.maxSteerLow = 0.62;
    this.maxSteerHigh = 0.16;

    this.halfW = 1.0;   // 碰撞半尺寸
    this.halfL = 2.3;

    this._buildModel();
    this.group.position.copy(this.position);
    this.group.rotation.y = this.yaw;
    scene.add(this.group);
  }

  _buildModel() {
    const g = new THREE.Group();
    this.group = g;
    const body = new THREE.MeshStandardMaterial({ color: this.color, roughness: 0.28, metalness: 0.75 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x121418, roughness: 0.7, metalness: 0.4 });
    const glass = new THREE.MeshStandardMaterial({ color: 0x0a1620, roughness: 0.05, metalness: 0.9, transparent: true, opacity: 0.82 });
    const chrome = new THREE.MeshStandardMaterial({ color: 0xc8ccd4, roughness: 0.2, metalness: 1 });
    const tire = new THREE.MeshStandardMaterial({ color: 0x14161a, roughness: 0.95 });
    const rim = new THREE.MeshStandardMaterial({ color: 0x9aa3ad, roughness: 0.25, metalness: 1 });
    const headMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff0c8, emissiveIntensity: 2.2, roughness: 0.2 });
    const tailMat = new THREE.MeshStandardMaterial({ color: 0x330000, emissive: 0xff2a2a, emissiveIntensity: 1.4, roughness: 0.3 });

    const box = (w, h, d, mat, x, y, z, parent = g) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      m.castShadow = true;
      m.receiveShadow = true;
      parent.add(m);
      return m;
    };

    // 下半车身
    box(2.0, 0.52, 4.5, body, 0, 0.62, 0);
    // 上层车厢（用缩放的盒体做收窄）
    const cabin = box(1.8, 0.52, 2.15, glass, 0, 1.12, -0.15);
    cabin.scale.set(0.94, 1, 0.9);
    // 驾驶舱相机位于这块玻璃后面；从车内看时要能淡出。
    this.glassMat = glass;
    this.cabinMesh = cabin;
    // 车顶
    box(1.7, 0.1, 1.9, body, 0, 1.42, -0.2).scale.set(0.98, 1, 0.94);
    // 引擎盖进气口 / 车头
    box(1.86, 0.14, 1.1, body, 0, 0.92, 1.55);
    box(1.9, 0.22, 0.24, dark, 0, 0.48, 2.26);        // 前保险杠
    box(1.9, 0.22, 0.24, dark, 0, 0.48, -2.26);       // 后保险杠
    // 进气格栅
    box(1.2, 0.18, 0.06, dark, 0, 0.68, 2.3);
    // 前大灯
    box(0.48, 0.16, 0.08, headMat, -0.68, 0.78, 2.27);
    box(0.48, 0.16, 0.08, headMat, 0.68, 0.78, 2.27);
    // 尾灯
    box(0.5, 0.14, 0.08, tailMat, -0.66, 0.8, -2.27);
    box(0.5, 0.14, 0.08, tailMat, 0.66, 0.8, -2.27);
    // 后视镜
    box(0.16, 0.1, 0.26, body, -1.02, 1.08, 0.72);
    box(0.16, 0.1, 0.26, body, 1.02, 1.08, 0.72);
    // 排气管
    box(0.1, 0.1, 0.2, chrome, -0.5, 0.36, -2.32);
    box(0.1, 0.1, 0.2, chrome, 0.5, 0.36, -2.32);

    // 车轮
    this.wheels = [];
    this.steerWheels = [];
    const wheelGeo = new THREE.CylinderGeometry(WHEEL_R, WHEEL_R, 0.3, 16);
    wheelGeo.rotateZ(Math.PI / 2);
    const rimGeo = new THREE.CylinderGeometry(0.2, 0.2, 0.32, 8);
    rimGeo.rotateZ(Math.PI / 2);
    const positions = [
      [-0.95, WHEEL_R, 1.45, true],
      [0.95, WHEEL_R, 1.45, true],
      [-0.95, WHEEL_R, -1.5, false],
      [0.95, WHEEL_R, -1.5, false],
    ];
    for (const [x, y, z, front] of positions) {
      const wg = new THREE.Group();
      wg.position.set(x, y, z);
      const w = new THREE.Mesh(wheelGeo, tire);
      w.castShadow = true;
      wg.add(w);
      const r = new THREE.Mesh(rimGeo, rim);
      wg.add(r);
      g.add(wg);
      this.wheels.push(wg);
      wg.userData.steer = front;
    }

    // 大灯光锥（夜间可见）
    this.headlightCones = [];
    for (const sx of [-0.68, 0.68]) {
      const cone = new THREE.Mesh(
        new THREE.ConeGeometry(2.4, 13, 10, 1, true),
        new THREE.MeshBasicMaterial({
          color: 0xffe6b0, transparent: true, opacity: 0, blending: THREE.AdditiveBlending,
          depthWrite: false, side: THREE.DoubleSide,
        })
      );
      cone.rotation.x = Math.PI / 2;
      cone.position.set(sx, 0.8, 8.5);
      g.add(cone);
      this.headlightCones.push(cone);
    }

    this._mergeStaticParts();
  }

  // 把共用同一材质的静态车身盒体合并成一个网格。一辆车有
  // 约 30 个盒体；原样保留意味着每辆车约 30 次绘制调用，在软件渲染器上
  // 会占满整帧。合并后只剩约 8 次（每种材质一次）。
  _mergeStaticParts() {
    this.group.updateMatrixWorld(true); // child.matrix 必须是最新的
    const buckets = new Map();
    const toRemove = [];
    for (const child of this.group.children) {
      if (!child.isMesh || !child.geometry || child.geometry.type !== 'BoxGeometry') continue;
      if (!child.material || Array.isArray(child.material) || child.material.transparent) continue;
      const key = child.material.uuid;
      if (!buckets.has(key)) buckets.set(key, { mat: child.material, geoms: [] });
      const geo = child.geometry.clone();
      geo.applyMatrix4(child.matrix);   // 烘焙局部变换
      // 只保留 position + normal 属性（纯色表面不需要 uv）
      for (const name of Object.keys(geo.attributes)) {
        if (name !== 'position' && name !== 'normal') geo.deleteAttribute(name);
      }
      buckets.get(key).geoms.push(geo);
      toRemove.push(child);
    }
    for (const child of toRemove) this.group.remove(child);
    for (const { mat, geoms } of buckets.values()) {
      const pos = [], norm = [];
      for (const g of geoms) {
        const p = g.attributes.position.array;
        const n = g.attributes.normal.array;
        const idx = g.index ? g.index.array : null;
        if (idx) {
          for (let i = 0; i < idx.length; i++) {
            pos.push(p[idx[i] * 3], p[idx[i] * 3 + 1], p[idx[i] * 3 + 2]);
            norm.push(n[idx[i] * 3], n[idx[i] * 3 + 1], n[idx[i] * 3 + 2]);
          }
        } else {
          for (let i = 0; i < p.length; i += 3) {
            pos.push(p[i], p[i + 1], p[i + 2]);
            norm.push(n[i], n[i + 1], n[i + 2]);
          }
        }
        g.dispose();
      }
      const merged = new THREE.BufferGeometry();
      merged.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      merged.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
    }
  }

  setHeadlights(on) {
    for (const c of this.headlightCones) c.material.opacity = on ? 0.032 : 0;
  }

  // --------------------------------------------------------------- 物理
  update(dt, input, camYaw) {
    // 分步推进，避免高速时穿透薄碰撞体
    const steps = Math.max(1, Math.ceil(dt / (1 / 120)));
    for (let s = 0; s < steps; s++) this._step(dt / steps, input, camYaw);
  }

  _step(dt, input, camYaw) {
    if (this.occupied) {
      // 玩家驾驶 — 触屏摇杆提供模拟量油门 / 转向
      let throttle = 0, steerInput = 0;
      if (Math.abs(input.axisX) > 0.01 || Math.abs(input.axisY) > 0.01) {
        throttle = input.axisY;          // 上推 = 加速，下推 = 刹车 / 倒车
        steerInput = -input.axisX;       // 车辆转向符号与摇杆 X 相反
      } else {
        if (input.isDown('KeyW') || input.isDown('ArrowUp')) throttle += 1;
        if (input.isDown('KeyS') || input.isDown('ArrowDown')) throttle -= 1;
        if (input.isDown('KeyA') || input.isDown('ArrowLeft')) steerInput += 1;
        if (input.isDown('KeyD') || input.isDown('ArrowRight')) steerInput -= 1;
      }
      this.throttle = throttle;
      this.handbrake = input.isDown('Space');
      // 打方向更平缓，避免轻点一下就猛拐
      this.steer = THREE.MathUtils.damp(this.steer, steerInput, 6, dt);
    } else if (this.isAI) {
      // AI 在外部设置油门 / 转向
      this.steer = THREE.MathUtils.damp(this.steer, this.aiSteer || 0, 7, dt);
    } else {
      this.throttle = 0;
      this.steer = THREE.MathUtils.damp(this.steer, 0, 8, dt);
      this.handbrake = false;
    }

    const fwd = new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    // 分解速度
    let vF = this.velocity.x * fwd.x + this.velocity.z * fwd.z;
    let latX = this.velocity.x - fwd.x * vF;
    let latZ = this.velocity.z - fwd.z * vF;

    // 发动机 / 制动
    if (this.throttle > 0) {
      if (vF < -0.5) vF += this.brakeForce * dt;
      else vF += this.accel * (1 - Math.min(1, Math.abs(vF) / this.maxSpeed) * 0.75) * dt;
    } else if (this.throttle < 0) {
      if (vF > 0.5) vF -= this.brakeForce * dt;
      else vF -= this.accel * 0.62 * dt;
    } else {
      vF = moveToward(vF, 0, this.engineBrake * dt);
    }
    if (this.handbrake) vF = moveToward(vF, 0, 16 * dt);

    vF = THREE.MathUtils.clamp(vF, -this.maxReverse, this.maxSpeed);

    // 横向抓地力（拉手刹时降低，从而漂移）
    const speedAbs = Math.abs(vF);
    const grip = this.handbrake ? 1.6 : 9.5;
    const latK = Math.min(1, grip * dt);
    latX *= 1 - latK;
    latZ *= 1 - latK;
    this.driftAmount = Math.hypot(latX, latZ);

    this.velocity.x = fwd.x * vF + latX;
    this.velocity.z = fwd.z * vF + latZ;
    this.speed = vF;

    // 转向：随速度变化
    const steerFactor = THREE.MathUtils.lerp(this.maxSteerLow, this.maxSteerHigh, Math.min(1, speedAbs / 30));
    const dir = vF >= 0 ? 1 : -1;
    // 玩家驾驶时转向幅度再收一点；AI 交通与出租车保持原样，避免过不了弯
    const playerScale = this.occupied ? 0.7 : 1;
    const targetAngleVel = this.steer * steerFactor * playerScale * Math.min(1, speedAbs / 4) * dir * (speedAbs * 0.6 + 1.4);
    this.angleVel = THREE.MathUtils.damp(this.angleVel, targetAngleVel, 8, dt);
    this.yaw += this.angleVel * dt;

    this.position.x += this.velocity.x * dt;
    this.position.z += this.velocity.z * dt;

    this._collide(dt);

    // 外观
    this.group.position.set(this.position.x, 0, this.position.z);
    this.group.rotation.y = this.yaw;
    this.wheelSpin += (this.speed * dt) / WHEEL_R;
    for (const w of this.wheels) {
      w.rotation.x = this.wheelSpin;
      if (w.userData.steer) w.rotation.y = this.steer * 0.5;
    }
    // 车身侧倾
    const roll = THREE.MathUtils.clamp(-this.angleVel * speedAbs * 0.006, -0.09, 0.09);
    const pitch = THREE.MathUtils.clamp(-this.throttle * 0.012 * (1 - Math.min(1, speedAbs / 20)), -0.03, 0.03);
    this.group.rotation.z = roll;
    // 俯仰单独处理，避免顺序问题
    this.bodyPitch = pitch;
    return this.speed;
  }

  _collide(dt) {
    const cos = Math.cos(this.yaw), sin = Math.sin(this.yaw);
    const hw = this.halfW, hl = this.halfL;
    // 沿车长取 4 个采样圆来近似有向包围盒
    const samples = [[0, hl * 0.72], [0, 0], [0, -hl * 0.72]];
    let pushX = 0, pushZ = 0, hit = false;
    for (const [sx, sz] of samples) {
      const wx = this.position.x + sx * cos + sz * sin;
      const wz = this.position.z + -sx * sin + sz * cos;
      for (const c of this.colliders) {
        const nx = Math.max(c.x0, Math.min(wx, c.x1));
        const nz = Math.max(c.z0, Math.min(wz, c.z1));
        const dx = wx - nx, dz = wz - nz;
        const r = hw;
        const d2 = dx * dx + dz * dz;
        if (d2 < r * r && d2 > 1e-9) {
          const d = Math.sqrt(d2);
          const p = (r - d);
          pushX += (dx / d) * p;
          pushZ += (dz / d) * p;
          hit = true;
        }
      }
    }
    if (hit) {
      this.position.x += pushX;
      this.position.z += pushZ;
      const len = Math.hypot(pushX, pushZ) || 1;
      const nx = pushX / len, nz = pushZ / len;
      this.lastPush = { x: pushX, z: pushZ };
      this.lastHit = c_debug(this.colliders, this.position);
      const vn = this.velocity.x * nx + this.velocity.z * nz;
      if (vn < 0) {
        // 轻微反弹
        this.velocity.x -= nx * vn * 1.25;
        this.velocity.z -= nz * vn * 1.25;
        this.impact = Math.min(1, Math.abs(vn) / 14);
      }
    }
  }

  getSpeedKmh() { return Math.abs(this.speed) * 3.6; }

  get gear() {
    if (this.speed < -0.5) return 'R';
    if (Math.abs(this.speed) < 0.5) return 'N';
    return String(Math.min(5, 1 + Math.floor(Math.abs(this.speed) / 9.5)));
  }

  // 驾驶座的世界坐标（左右取决于车型，全部为左舵）
  // 在 yaw = atan2(sin, cos) 下的局部轴，前进方向 = (sin(yaw), 0, cos(yaw))：
  //   局部 +X（右）  -> ( cos, 0, -sin)
  //   局部 +Z（前）  -> ( sin, 0,  cos)
  localToWorld(lx, lz, out = new THREE.Vector3()) {
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    return out.set(this.position.x + lx * c + lz * s, 0, this.position.z - lx * s + lz * c);
  }

  doorPosition(out = new THREE.Vector3()) {
    return this.localToWorld(-1.55, 0.1, out); // 左侧（驾驶位）
  }

  isNearDoor(pos, range = 3.4) {
    const d = this.doorPosition(_tmp);
    return Math.hypot(pos.x - d.x, pos.z - d.z) < range;
  }

  // 把车从玩家身上推开（停车时玩家走进车身）
  static pushPlayerOut(car, player) {
    const c = Math.cos(car.yaw), s = Math.sin(car.yaw);
    const dx = player.position.x - car.position.x;
    const dz = player.position.z - car.position.z;
    // 世界坐标 -> 局部坐标（逆旋转）
    const lx = dx * c - dz * s;
    const lz = dx * s + dz * c;
    const ex = car.halfW + player.radius;
    const ez = car.halfL + player.radius;
    if (Math.abs(lx) < ex && Math.abs(lz) < ez) {
      const px = ex - Math.abs(lx);
      const pz = ez - Math.abs(lz);
      let nlx = lx, nlz = lz;
      if (px < pz) nlx = Math.sign(lx || 1) * ex;
      else nlz = Math.sign(lz || 1) * ez;
      player.position.x = car.position.x + nlx * c + nlz * s;
      player.position.z = car.position.z - nlx * s + nlz * c;
    }
  }
}

const _tmp = new THREE.Vector3();

function c_debug(colliders, p) {
  for (const c of colliders) {
    if (p.x > c.x0 - 3 && p.x < c.x1 + 3 && p.z > c.z0 - 3 && p.z < c.z1 + 3) {
      return { x0: +c.x0.toFixed(1), z0: +c.z0.toFixed(1), x1: +c.x1.toFixed(1), z1: +c.z1.toFixed(1), h: c.h };
    }
  }
  return null;
}

function moveToward(v, target, maxDelta) {
  if (v < target) return Math.min(v + maxDelta, target);
  if (v > target) return Math.max(v - maxDelta, target);
  return v;
}




