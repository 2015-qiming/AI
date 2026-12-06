// 飞机：一架小型螺旋桨飞机，采用半真实飞行物理。
//
// 关键是它必须从地面起飞：推力
// 沿跑道加速机身，升力随动压
// （q = 1/2 rho v^2）和迎角增大，只有当升力超过重量时机翼才会离地。
// 超过临界迎角后机翼失速、升力骤降；压坡度会产生协调转弯
// （偏航角速度 = g tan(坡度)/v）。
import * as THREE from 'three';

const RHO = 1.225;      // 海平面空气密度，单位 kg/m^3
const GRAVITY = 9.81;
const CRITICAL_AOA = 0.34; // 约 19.5 度

// ------------------------------------------------------------------ 机场
// 城市北缘外的一条 660 米跑道，通过一段短滑行道接回
// 道路网。全部用基础几何体绘制，不依赖外部素材。
export function createAirfield(scene, layout, opts = {}) {
  const group = new THREE.Group();
  group.name = opts.name || 'airfield';
  scene.add(group);

  // opts 允许第二座机场独立于主城市布局放置。
  const z = opts.z ?? (layout.start - 74);
  const x0 = opts.x0 ?? -330, x1 = opts.x1 ?? 330;
  const len = x1 - x0, mid = (x0 + x1) / 2, width = 46;

  const dark = new THREE.MeshStandardMaterial({ color: 0x262d36, roughness: 0.95 });
  const asphalt = new THREE.MeshStandardMaterial({ color: 0x333b45, roughness: 0.92 });
  const paint = new THREE.MeshBasicMaterial({ color: 0xe6eadf, transparent: true, opacity: 0.72 });
  const glow = new THREE.MeshBasicMaterial({ color: 0x9fffe0 });
  const redGlow = new THREE.MeshBasicMaterial({ color: 0xff5064 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x6fa8c8, roughness: 0.2, metalness: 0.6 });

  const box = (w, h, d, mat, x, y, zz, parent = group) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, zz);
    m.receiveShadow = true;
    m.castShadow = h > 0.5;
    parent.add(m);
    return m;
  };

  // 跑道道面 + 两侧路肩
  box(len, 0.06, width, asphalt, mid, 0.015, z);
  box(len + 10, 0.04, width + 8, dark, mid, 0.005, z);
  // 中心线虚线
  for (let x = x0 + 22; x < x1 - 18; x += 18) box(8, 0.02, 0.55, paint, x, 0.055, z);
  // 两端的跑道入口标线
  for (const end of [x0 + 12, x1 - 12]) {
    for (let k = -4; k <= 4; k++) box(1.1, 0.02, 4.2, paint, end, 0.055, z + k * 4.6);
  }
  // 跑道边灯
  for (let x = x0 + 10; x <= x1 - 10; x += 30) {
    box(0.55, 0.22, 0.55, glow, x, 0.16, z - width / 2 + 1.2);
    box(0.55, 0.22, 0.55, redGlow, x, 0.16, z + width / 2 - 1.2);
  }
  // 连接跑道与城西道路的滑行道
  const from = new THREE.Vector2(opts.taxiFromX ?? -382, opts.taxiStartZ ?? (layout.start + 8));
  const to = new THREE.Vector2(x0 + 26, z);
  const taxi = box(from.distanceTo(to), 0.05, 13, asphalt,
    (from.x + to.x) / 2, 0.01, (from.y + to.y) / 2);
  taxi.rotation.y = -Math.atan2(to.y - from.y, to.x - from.x);

  // 机库与塔台：返航时有用的视觉地标
  box(46, 13, 34, dark, x0 - 30, 6.5, z - 44);
  box(48, 1.2, 36, new THREE.MeshStandardMaterial({ color: 0x455264, roughness: 0.8 }), x0 - 30, 13.4, z - 44);
  box(9, 26, 9, dark, x0 - 34, 13, z + 38);
  box(11, 3.4, 11, glass, x0 - 34, 27.6, z + 38);
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(1.1, 12, 8), redGlow);
  beacon.position.set(x0 - 34, 30, z + 38);
  group.add(beacon);
  // 高耸的信标桅杆，从城里也能看到，方便找到机场
  box(0.5, 58, 0.5, dark, x0 - 60, 29, z);
  const top = new THREE.Mesh(new THREE.SphereGeometry(1.8, 12, 8), glow);
  top.position.set(x0 - 60, 59, z);
  group.add(top);

  // ---- 机场泛光灯 ------------------------------------------------
  // 自发光灯头在白天也清晰可见；少量真实点光源
  // 在夜间为两条跑道周围投下暖色光池。
  // main.js 通过 userData.day + userData.night 控制 `intensity`。
  const lampHousing = new THREE.MeshStandardMaterial({ color: 0x3b4452, roughness: 0.55, metalness: 0.55 });
  const lampFace = new THREE.MeshBasicMaterial({ color: 0xfff3d2 });
  const lights = [];
  const addLight = (color, day, night, distance, px, py, pz) => {
    const l = new THREE.PointLight(color, day, distance, 2);
    l.position.set(px, py, pz);
    l.userData.day = day;
    l.userData.night = night;
    group.add(l);
    lights.push(l);
    return l;
  };

  // 每条跑道十根灯杆（每侧五根），其中四根带真实光源
  const mastXs = [0.1, 0.3, 0.5, 0.7, 0.9].map((t) => x0 + len * t);
  for (const side of [-1, 1]) {
    const mz = z + side * (width / 2 + 9);
    mastXs.forEach((mx, i) => {
      // 灯杆与灯头带 userData 标记：合批时会跳过它们，
      // 保留独立网格便于按对象识别，也方便日后单独做闪烁动画。
      const mast = box(0.55, 11, 0.55, lampHousing, mx, 5.5, mz);
      mast.userData.floodlight = true;
      const arm = box(5.4, 0.45, 1.5, lampHousing, mx, 11.1, mz - side * 0.7);
      arm.userData.floodlight = true;
      for (let k = -1; k <= 1; k++) {
        const head = box(1.4, 0.2, 1.1, lampFace, mx + k * 1.7, 10.85, mz - side * 1.25);
        head.userData.floodlight = true;
      }
      if (i === 1 || i === 3) {
        addLight(0xffe7b0, 20, 1100, 140, mx, 10.4, mz - side * 2.5);
      }
    });
  }
  // 沿中心线布置的滑行道引导灯（低成本自发光几何体）
  const guideSteps = Math.max(3, Math.floor(from.distanceTo(to) / 24));
  for (let s = 1; s < guideSteps; s++) {
    const t = s / guideSteps;
    const guide = new THREE.Mesh(new THREE.SphereGeometry(0.35, 8, 6), glow);
    guide.position.set(from.x + (to.x - from.x) * t, 0.3, from.y + (to.y - from.y) * t);
    group.add(guide);
  }
  // 机库 / 塔台周围的停机坪照明，以及塔顶红色信标
  addLight(0xffd9a0, 12, 700, 100, x0 - 32, 11, z + 8);
  addLight(0xff5064, 8, 420, 90, x0 - 34, 30, z + 38);

  const planeOffset = opts.planeOffset ?? 0; // X 轴偏移，让飞机正好停在这条跑道上
  return {
    group, z, x0, x1, width, beacon: top, lights, lampCount: mastXs.length * 2,
    start: { x: -248 + planeOffset, z: z - 7, yaw: Math.PI / 2 },
    start2: { x: -284 + planeOffset, z: z + 9, yaw: Math.PI / 2 },
  };
}

// ------------------------------------------------------------------ 飞机
export class Aircraft {
  constructor(scene, opts = {}) {
    this.scene = scene;
    this.name = opts.name || 'SKYHAWK';
    this._color = opts.color ?? 0xdfe6ef;
    this.position = new THREE.Vector3(opts.x ?? 0, 0, opts.z ?? 0);
    this.velocity = new THREE.Vector3();
    this.yaw = opts.yaw ?? Math.PI / 2;   // +PI/2 = 朝向 +X（沿跑道方向）
    this.pitch = 0;                       // 机头抬起为正
    this.roll = 0;                        // 右翼下沉为正
    this.throttle = 0;
    this.speed = 0;
    this.aoa = 0;                         // 迎角，弧度
    this.cl = 0;                          // 当前升力系数
    this.onGround = true;
    this.gearDown = true;
    this.occupied = false;
    this.isAI = false;
    this.isPlane = true;
    this.headlightCones = [];             // 昼夜循环会为每辆车调用 setHeadlights
    this.colliders = opts.colliders || [];
    this.onCrash = opts.onCrash || (() => {});
    // 出生点（由调用方设为该飞机所属机场）以及越界恢复用的
    // 世界半径。默认值保持原来单一机场的行为。
    this.home = opts.home || { x: opts.x ?? 0, z: opts.z ?? 0, yaw: this.yaw };
    this.worldLimit = opts.worldLimit ?? 830;
    this.halfW = 6.6;
    this.halfL = 6.0;

    // 机体参数经过调校：30 m/s（108 km/h）抬轮、约 75 米
    // 滑跑距离手感自然，同时保持物理自洽。
    this.mass = 1150;
    this.wingArea = 17.5;
    this.maxThrust = 9400;
    this.propSpin = 0;
    this.wheelSpin = 0;
    this._crashCd = 0;

    this._buildModel();
    this.group.position.copy(this.position);
    this.group.rotation.set(0, this.yaw, 0, 'YXZ');
    scene.add(this.group);
  }

  _buildModel() {
    const g = new THREE.Group();
    this.group = g;
    const bodyMat = new THREE.MeshStandardMaterial({ color: this.colorOf(), roughness: 0.35, metalness: 0.55 });
    const lightMat = new THREE.MeshStandardMaterial({ color: 0xe7edf5, roughness: 0.4, metalness: 0.4 });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0xd94c56, roughness: 0.45, metalness: 0.3 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x202832, roughness: 0.6, metalness: 0.5 });
    const glassMat = new THREE.MeshStandardMaterial({ color: 0x0d2233, roughness: 0.08, metalness: 0.85, transparent: true, opacity: 0.8 });
    const tireMat = new THREE.MeshStandardMaterial({ color: 0x121418, roughness: 0.95 });

    const box = (w, h, d, mat, x, y, z, parent = g) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      m.castShadow = true;
      m.receiveShadow = true;
      parent.add(m);
      return m;
    };

    // 机身、机头与机尾
    box(1.7, 1.4, 8.4, bodyMat, 0, 1.55, 0);
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.87, 2.3, 10), bodyMat);
    nose.rotation.x = Math.PI / 2;
    nose.position.set(0, 1.55, 5.2);
    nose.castShadow = true;
    g.add(nose);
    box(0.22, 0.08, 7.6, trimMat, 0, 2.26, 0);
    box(1.72, 0.28, 0.5, trimMat, 0, 1.35, -2.6);

    // 带上反角的机翼
    for (const s of [-1, 1]) {
      const wing = box(6.7, 0.24, 2.15, lightMat, s * 3.85, 1.48, 0.35);
      wing.rotation.z = -s * 0.055;
      const tipMat = new THREE.MeshBasicMaterial({ color: s < 0 ? 0xff3b54 : 0x39ff88 });
      box(0.24, 0.16, 0.8, tipMat, s * 7.1, 1.65, 0.35);
    }
    // 水平尾翼 + 垂直尾翼
    box(4.8, 0.18, 1.5, lightMat, 0, 1.66, -4.0);
    const fin = box(0.2, 2.0, 1.6, trimMat, 0, 2.45, -4.1);
    fin.rotation.x = -0.12;
    // 座舱盖
    box(1.18, 0.72, 2.2, glassMat, 0, 2.26, 0.9);
    box(1.22, 0.1, 0.16, darkMat, 0, 2.58, 1.9);

    // 螺旋桨：桨毂 + 两片桨叶，在 update() 中旋转
    this.propeller = new THREE.Group();
    this.propeller.position.set(0, 1.55, 6.35);
    g.add(this.propeller);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.5, 10), darkMat);
    hub.rotation.x = Math.PI / 2;
    this.propeller.add(hub);
    box(0.18, 2.9, 0.09, darkMat, 0, 0, 0, this.propeller);
    box(2.9, 0.18, 0.09, darkMat, 0, 0, 0, this.propeller);
    const disk = new THREE.Mesh(
      new THREE.CircleGeometry(1.5, 18),
      new THREE.MeshBasicMaterial({ color: 0xbfe4ff, transparent: true, opacity: 0.055, depthWrite: false })
    );
    disk.position.z = 0.12;
    this.propeller.add(disk);

    // 前三点式起落架
    const wheelGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.26, 12);
    wheelGeo.rotateZ(Math.PI / 2);
    this.wheels = [];
    for (const [x, z, r] of [[-1.85, 1.5, 0.42], [1.85, 1.5, 0.42], [0, -4.5, 0.32]]) {
      const wg = new THREE.Group();
      wg.position.set(x, r, z);
      const wheel = new THREE.Mesh(r === 0.42 ? wheelGeo : new THREE.CylinderGeometry(0.32, 0.32, 0.22, 10).rotateZ(Math.PI / 2), tireMat);
      wheel.castShadow = true;
      wg.add(wheel);
      g.add(wg);
      this.wheels.push(wg);
      box(0.13, r + 0.5, 0.13, darkMat, x, r + 0.3, z);
    }
  }

  colorOf() {
    return this._color ?? 0xdfe6ef;
  }

  setHeadlights() { /* 飞机改用航行灯代替 */ }

  getSpeedKmh() { return this.velocity.length() * 3.6; }
  get gear() { return `T${String(Math.round(this.throttle * 100)).padStart(2, '0')}`; }
  get altitude() { return Math.max(0, this.position.y); }

  forward(out = new THREE.Vector3()) {
    const cp = Math.cos(this.pitch);
    return out.set(Math.sin(this.yaw) * cp, Math.sin(this.pitch), Math.cos(this.yaw) * cp);
  }

  // 升力沿压坡度后的「上」方向作用，所以压坡度真的能让飞机转弯。
  upVector(out = new THREE.Vector3()) {
    const fwd = this.forward(_f);
    const right = _r.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    const flatUp = _u.crossVectors(fwd, right).normalize();
    return out.copy(flatUp).multiplyScalar(Math.cos(this.roll))
      .addScaledVector(right, Math.sin(this.roll)).normalize();
  }

  localToWorld(lx, lz, out = new THREE.Vector3()) {
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    return out.set(this.position.x + lx * c + lz * s, this.position.y,
      this.position.z - lx * s + lz * c);
  }

  doorPosition(out = new THREE.Vector3()) { return this.localToWorld(-3.4, 0.6, out); }
  cockpitPosition(out = new THREE.Vector3()) {
    out.set(0, 2.3, 1.0);
    this.group.updateMatrixWorld(true);
    this.group.localToWorld(out);
    return out;
  }
  isNearDoor(pos, range = 6) {
    const d = this.doorPosition(_tmp);
    return Math.hypot(pos.x - d.x, pos.z - d.z) < range;
  }

  resetTo(x, z, yaw) {
    this.position.set(x, 0, z);
    this.velocity.set(0, 0, 0);
    this.yaw = yaw;
    this.pitch = 0;
    this.roll = 0;
    this.throttle = 0;
    this.speed = 0;
    this.onGround = true;
    this.group.rotation.set(0, yaw, 0, 'YXZ');
    this.group.position.copy(this.position);
  }

  // --------------------------------------------------------------- 物理
  update(dt, input, camYaw) {
    const steps = Math.min(16, Math.max(1, Math.ceil(dt / (1 / 120))));
    for (let i = 0; i < steps; i++) this._step(dt / steps, input);
  }

  _step(dt, input) {
    const hasInput = input && typeof input.isDown === 'function';
    const down = (code) => (hasInput && input.isDown(code));
    let throttleTarget = 0, pitchCmd = 0, rollCmd = 0, brake = false;

    if (this.occupied && hasInput) {
      const ax = input.axisX || 0, ay = input.axisY || 0;
      if (Math.abs(ax) > 0.08 || Math.abs(ay) > 0.08) {
        // 模拟量：摇杆 Y 是油门杆，X 是滚转 / 前轮转向
        throttleTarget = THREE.MathUtils.clamp(ay, 0, 1);
        rollCmd = THREE.MathUtils.clamp(ax, -1, 1);
      } else {
        if (down('KeyW')) throttleTarget = 1;
        if (down('KeyS')) throttleTarget = 0;
        if (down('KeyA')) rollCmd -= 1;
        if (down('KeyD')) rollCmd += 1;
      }
      // 俯仰独立于油门来源（触屏使用屏幕上的俯仰按钮，
      // 摇杆仍负责油门 / 滚转）
      if (down('ArrowUp')) pitchCmd += 1;
      if (down('ArrowDown')) pitchCmd -= 1;
      brake = down('Space');
    }
    // 发动机转速上升 / 下降：推力不会瞬间变化
    const rate = throttleTarget > this.throttle ? 0.65 : 1.1;
    this.throttle += THREE.MathUtils.clamp(throttleTarget - this.throttle, -dt * rate, dt * rate);
    this.throttle = THREE.MathUtils.clamp(this.throttle, 0, 1);

    const fwd = this.forward(_f);
    const right = _r.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    const flatUp = _u.crossVectors(fwd, right).normalize();
    const up = _up.copy(flatUp).multiplyScalar(Math.cos(this.roll))
      .addScaledVector(right, Math.sin(this.roll)).normalize();

    let speed = this.velocity.length();
    // 迎角 = 机头姿态减去航迹角。为正表示
    // 气流从下方吹向机翼，这正是产生升力的原因。
    let aoa = 0;
    if (speed > 2) aoa = THREE.MathUtils.clamp(-Math.asin(THREE.MathUtils.clamp(this.velocity.dot(up) / speed, -1, 1)), -0.7, 0.7);

    let cl = 0.22 + 4.6 * aoa;
    if (aoa > CRITICAL_AOA) cl = Math.max(0.25, cl * Math.max(0.18, 1 - (aoa - CRITICAL_AOA) * 4.2));
    if (aoa < -CRITICAL_AOA) cl = Math.min(0.25, cl * Math.max(0.18, 1 - (-aoa - CRITICAL_AOA) * 4.2));
    cl = THREE.MathUtils.clamp(cl, -1.2, 1.65);
    this.aoa = aoa;
    this.cl = cl;

    const q = 0.5 * RHO * speed * speed;
    const cd = 0.042 + 0.055 * cl * cl + (this.gearDown ? 0.035 : 0) + (brake && this.onGround ? 0.08 : 0) + (brake ? 0.06 : 0);
    const force = _force.copy(fwd).multiplyScalar(this.throttle * this.maxThrust);
    force.addScaledVector(up, q * this.wingArea * cl);
    if (speed > 0.5) force.addScaledVector(_dir.copy(this.velocity).divideScalar(speed), -q * this.wingArea * cd);
    force.y -= this.mass * GRAVITY;
    this.velocity.addScaledVector(force, dt / this.mass);
    // 严重撞击后让模拟保持可控
    const vmax = 150;
    if (this.velocity.length() > vmax) this.velocity.setLength(vmax);

    // ---- 姿态控制
    if (this.onGround) {
      // 前轮转向只在滚动时有效；跑道上不能做空中滚转
      const steerRate = 0.85 * Math.min(1, speed / 8);
      this.yaw += rollCmd * steerRate * dt;
      this.roll = THREE.MathUtils.damp(this.roll, 0, 8, dt);
      // 抬轮：先压住机头，等机翼真正能飞起来
      const canRotate = speed > 27;
      const targetPitch = (canRotate && pitchCmd > 0) ? 0.24 : 0;
      this.pitch = THREE.MathUtils.damp(this.pitch, targetPitch, 3.2, dt);
    } else {
      if (rollCmd) this.roll = THREE.MathUtils.clamp(this.roll + rollCmd * dt * 1.15, -1.0, 1.0);
      else this.roll = THREE.MathUtils.damp(this.roll, 0, 0.55, dt);
      if (pitchCmd) this.pitch = THREE.MathUtils.clamp(this.pitch + pitchCmd * dt * 0.62, -0.45, 0.52);
      else this.pitch = THREE.MathUtils.damp(this.pitch, 0, 0.3, dt);
      // 协调转弯：转弯率由坡度决定，而不是方向舵输入
      this.yaw += (GRAVITY * Math.tan(this.roll) / Math.max(speed, 12)) * dt;
    }
    // 绝不让机体翻滚到倒飞之后
    this.pitch = THREE.MathUtils.clamp(this.pitch, -0.6, 0.6);
    this.roll = THREE.MathUtils.clamp(this.roll, -1.05, 1.05);

    this.position.addScaledVector(this.velocity, dt);

    // ---- 地面接触 / 车轮
    const wasAirborne = !this.onGround;
    if (this.position.y <= 0) {
      this.position.y = 0;
      if (this.velocity.y < 0) {
        const impact = -this.velocity.y;
        this.velocity.y = 0;
        if (impact > 11 && wasAirborne) this._crash(`重着陆 ${impact.toFixed(0)} m/s`);
      }
      this.onGround = true;
      const flat = Math.hypot(this.velocity.x, this.velocity.z);
      if (flat > 0) {
        const friction = (brake ? 5.2 : 0.28) * dt;
        const k = Math.max(0, 1 - friction / flat);
        this.velocity.x *= k;
        this.velocity.z *= k;
      }
      // 回到跑道后把机头放平、机翼摆正
      if (this.pitch > 0 && this.velocity.length() < 24) this.pitch = THREE.MathUtils.damp(this.pitch, 0, 4, dt);
    } else {
      this.onGround = false;
    }

    // ---- 建筑 / 越界
    if (this.position.y < 22) {
      for (const c of this.colliders) {
        if (this.position.x > c.x0 - 3 && this.position.x < c.x1 + 3 &&
            this.position.z > c.z0 - 3 && this.position.z < c.z1 + 3 &&
            this.position.y < (c.h ?? 3.2) + 3) {
          this.velocity.multiplyScalar(-0.15);
          this.position.y = Math.max(this.position.y, (c.h ?? 3.2) + 3);
          this._crash('撞上建筑');
          break;
        }
      }
    }
    const lim = this.worldLimit;
    if (Math.abs(this.position.x) > lim || Math.abs(this.position.z) > lim) {
      this.resetTo(this.home.x, this.home.z, this.home.yaw);
      this._crash('飞出城区，已返回机场');
    }

    this.speed = this.velocity.length();
    if (this._crashCd > 0) this._crashCd -= dt;

    // ---- 外观
    this.group.position.copy(this.position);
    this.group.rotation.set(-this.pitch, this.yaw, -this.roll, 'YXZ');
    this.propSpin += dt * (7 + this.throttle * 46 + this.speed * 0.25);
    this.propeller.rotation.z = this.propSpin;
    const spin = (this.onGround ? this.speed : this.speed * 0.3) * dt / 0.42;
    for (const w of this.wheels) w.rotation.x += spin;
    return this.speed;
  }

  _crash(reason) {
    if (this._crashCd > 0) return;
    this._crashCd = 2.5;
    this.throttle = 0;
    this.onCrash(reason, this.speed);
  }
}

const _f = new THREE.Vector3();
const _r = new THREE.Vector3();
const _u = new THREE.Vector3();
const _up = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _force = new THREE.Vector3();
const _tmp = new THREE.Vector3();
