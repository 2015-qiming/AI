// AI NPC：有名字的市民，在人行道巡逻、近距离打招呼，
// 按交谈键还会回应。与 traffic.js 中普通游荡行人不同
// （这些有名字、身份、台词和可见姓名牌）。
import * as THREE from 'three';

const TAU = Math.PI * 2;

const NPC_PRESETS = [
  { name: '老陈',   role: '店主', shirt: 0x3f6b9c, pants: 0x2a2a33, hat: 0x274a66,
    lines: ['这条街晚上不太安全，记得早点回家。', '听说市中心新开了一家夜市。'] },
  { name: '小雨',   role: '学生', shirt: 0x9c5b3f, pants: 0x3b3b48, hat: 0x6e3d2a,
    lines: ['你好！你也是出来逛街的吗？', '前面公园的鸽子特别亲人。'] },
  { name: '马克',   role: '司机', shirt: 0x6b3f9c, pants: 0x1f2a3b, hat: 0x452a5e,
    lines: ['刚跑完一趟长途，可把我累坏了。', '想搭车的话，去路边拦出租就行。'] },
  { name: '阿梅',   role: '护士', shirt: 0x3f9c6b, pants: 0x2a2a33, hat: 0x2c6b4c,
    lines: ['记得劳逸结合，别太累着自己。', '医院就在东边那条街。'] },
  { name: '老郑',   role: '摊主', shirt: 0x9c9c3f, pants: 0x3b3b48, hat: 0x6e6e2a,
    lines: ['新鲜出炉的点心，要来一点吗？', '快收摊啦，明天再来吧。'] },
  { name: '维克多', role: '路人', shirt: 0xb0b0b0, pants: 0x2a2a33, hat: 0x555555,
    lines: ['这城市变化可真快啊。', '天气不错，很适合开车兜风。'] },
];

// 增加市民，让 27×27 的城市显得有人气。紧凑排列会展开成
// 上面同样的预设形状；颜色取自轮换调色板。
const EXTRA_PEOPLE = [
  ['小林', '上班族', '赶着打卡，地铁口见。', '这片区房租又涨了。'],
  ['王阿姨', '清洁工', '这街上随手丢垃圾的人真不少。', '扫完这条街就该交班了。'],
  ['老吴', '保安', '夜里这一带要锁好门窗。', '有事去门口岗亭找我。'],
  ['小陈', '快递员', '还有三件快递要送，先走了。', '你的包裹放前台了。'],
  ['李教授', '教师', '大学城在城西，坐公交很方便。', '周末图书馆通常满座。'],
  ['张医生', '医生', '别熬夜，对身体不好。', '医院在东边第二个路口。'],
  ['阿强', '厨师', '新开的那家面馆味道不错。', '收工后去吃夜宵。'],
  ['慧慧', '学生', '放学啦，作业还没写呢。', '公园里那群鸽子好可爱。'],
  ['赵师傅', '修理工', '车抛锚了？前面有修车铺。', '这天气开车得小心。'],
  ['孙奶奶', '退休', '年纪大了，走慢点。', '早市的水果很新鲜。'],
  ['周老板', '商人', '生意难做啊，客人越来越少。', '新商场在城南。'],
  ['小美', '店员', '欢迎光临，随便看看。', '今天的折扣很划算。'],
  ['大刘', '司机', '跑长途最怕堵车。', '收费站前排了好长的队。'],
  ['安宁', '护士', '夜班又开始了。', '记得按时体检。'],
  ['阿文', '程序员', '赶需求，头都大了。', '咖啡已经喝第三杯了。'],
  ['方姐', '摊主', '刚出锅的，趁热吃。', '明天再来，给你留一份。'],
  ['小胖', '学生', '打球去，一起吗？', '这家店的奶茶很好喝。'],
  ['陈导', '导游', '前面那栋楼是地标。', '拍照的好角度在左边。'],
  ['老周', '钓鱼爱好者', '河边今天鱼情不错。', '一上午钓了三条。'],
  ['丽丽', '化妆师', '楼下新开了家美甲店。', '周末有空来店里坐坐。'],
  ['马达', '外卖员', '还有五单，得快点。', '这单在城北，挺远的。'],
  ['晓峰', '健身教练', '坚持锻炼才有精神。', '健身房在二楼。'],
  ['梅姐', '花店老板', '这束玫瑰送人正合适。', '鲜花要每天换水。'],
  ['老韩', '保安', '最近夜里不太平，当心点。', '监控室有人值班。'],
  ['小婷', '学生', '放学后去图书馆复习吧。', '考试快到了，要抓紧。'],
  ['阿亮', '出租车司机', '这条路堵得厉害。', '前面有个施工路段。'],
  ['小芳', '咖啡店员', '新出的拿铁很受欢迎。', '下午茶时间人会很多。'],
  ['老李', '退休', '年轻人要多锻炼身体。', '公园的晨练队伍很热闹。'],
  ['小周', '学生', '图书馆里很安静，适合学习。', '别忘了带上笔记本。'],
  ['阿杰', '快递员', '这单要送到城东。', '快递包裹要小心搬运。'],
  ['小雪', '护士', '医院的夜班很辛苦。', '记得按时吃药。'],
  ['老赵', '商人', '生意越来越难做了。', '新开的商场竞争很激烈。'],
];
const SHIRTS = [0x3f6b9c, 0x9c5b3f, 0x6b3f9c, 0x3f9c6b, 0x9c9c3f, 0xb0b0b0, 0x504a45, 0x2f7d86];
const PANTS = [0x2a2a33, 0x3b3b48, 0x1f2a3b];
const HATS = [0x274a66, 0x6e3d2a, 0x452a5e, 0x2c6b4c, 0x6e6e2a, 0x555555];
for (let i = 0; i < EXTRA_PEOPLE.length; i++) {
  const [name, role, a, b] = EXTRA_PEOPLE[i];
  NPC_PRESETS.push({
    name, role,
    shirt: SHIRTS[i % SHIRTS.length],
    pants: PANTS[i % PANTS.length],
    hat: HATS[i % HATS.length],
    lines: [a, b],
  });
}

function normalizeAngle(a) {
  while (a > Math.PI) a -= TAU;
  while (a < -Math.PI) a += TAU;
  return a;
}

// 姓名牌：漂浮在 NPC 头顶的画布贴图精灵。
function makeLabelSprite(text) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = 'rgba(6,12,20,0.62)';
  g.fillRect(20, 12, 216, 40);
  g.font = 'bold 27px "Microsoft YaHei", "Segoe UI", sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = '#ffe9b0';
  g.fillText(text, 128, 34);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(1.8, 0.45, 1);
  return sprite;
}

export class NPC {
  constructor(scene, rect, preset, id = null) {
    this.scene = scene;
    this.rect = rect;
    this.id = id || `npc-${Math.random().toString(36).slice(2, 9)}`;
    this.name = preset.name;
    this.role = preset.role;
    this.lines = preset.lines;
    this.lineIdx = 0;

    // 从街区某条随机人行道边缘出发
    const pad = 2.5;
    const x0 = rect.x0 - pad, x1 = rect.x1 + pad, z0 = rect.z0 - pad, z1 = rect.z1 + pad;
    const t = Math.random();
    let p;
    if (t < 0.25) p = new THREE.Vector3(x0 + Math.random() * (x1 - x0), 0, z0);
    else if (t < 0.5) p = new THREE.Vector3(x0 + Math.random() * (x1 - x0), 0, z1);
    else if (t < 0.75) p = new THREE.Vector3(x0, 0, z0 + Math.random() * (z1 - z0));
    else p = new THREE.Vector3(x1, 0, z0 + Math.random() * (z1 - z0));

    this.position = p;
    this.yaw = Math.random() * TAU;
    this.speed = 0.9 + Math.random() * 0.4;
    this.phase = Math.random() * 10;
    this.state = 'patrol';   // 'patrol' | 'greet'
    this.talkRadius = 4.5;
    this.greetRadius = 7.5;
    // 生命 / 击倒 — 有名的 NPC 也能被射倒
    this.hp = 100;
    this.maxHp = 100;
    this.downed = false;
    this.downT = 0;
    // 抢劫：携带现金，可被劫一次，之后惊慌逃跑
    this.cash = preset.cash ?? (80 + Math.floor(Math.random() * 160));
    this.robbed = false;
    this.flee = 0;
    // 目击犯罪：停下、面向现场、把手机举到耳边
    this.report = 0;
    this.reportFacing = 0;
    this.reportMarker = null;
    // AI 意图：由服务端智谱模型定期给出（rob / patrol）
    this.aiMood = '平静';
    this.aiIntent = 'patrol';
    // 抢劫玩家：接近 → 抢夺 → 逃跑。
    this.mugging = 0;          // 剩余抢劫动作时间
    this.mugCooldown = 4 + Math.random() * 6;
    this.wanted = 0;           // AI 犯罪后的通缉度（被警方追捕）
    this.arrested = false;     // 已被警方带走

    this.group = new THREE.Group();
    this._buildModel(preset);
    this.group.position.copy(this.position);
    scene.add(this.group);

    this.target = this._pickTarget();
  }

  _buildModel(preset) {
    const skin = new THREE.MeshStandardMaterial({ color: 0xc9885a, roughness: 0.85 });
    const shirt = new THREE.MeshStandardMaterial({ color: preset.shirt, roughness: 0.9 });
    const pants = new THREE.MeshStandardMaterial({ color: preset.pants, roughness: 0.95 });
    const hatMat = new THREE.MeshStandardMaterial({ color: preset.hat, roughness: 0.8 });
    const g = this.group;

    const m = (geo, mat, x, y, z, parent = g) => {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      parent.add(mesh);
      return mesh;
    };

    this.torso = new THREE.Group();
    this.torso.position.y = 0.92;
    g.add(this.torso);
    m(new THREE.BoxGeometry(0.46, 0.6, 0.26), shirt, 0, 0.3, 0, this.torso);
    this.head = m(new THREE.BoxGeometry(0.26, 0.3, 0.26), skin, 0, 0.76, 0, this.torso);
    // 帽檐 + 帽冠，让 NPC 区别于普通行人
    m(new THREE.BoxGeometry(0.34, 0.06, 0.34), hatMat, 0, 0.92, 0, this.torso);
    m(new THREE.BoxGeometry(0.24, 0.12, 0.24), hatMat, 0, 1.0, 0, this.torso);

    this.armL = new THREE.Group(); this.armL.position.set(-0.3, 0.55, 0); this.torso.add(this.armL);
    m(new THREE.BoxGeometry(0.12, 0.46, 0.13), shirt, 0, -0.23, 0, this.armL);
    this.armR = new THREE.Group(); this.armR.position.set(0.3, 0.55, 0); this.torso.add(this.armR);
    m(new THREE.BoxGeometry(0.12, 0.46, 0.13), shirt, 0, -0.23, 0, this.armR);

    this.legL = new THREE.Group(); this.legL.position.set(-0.12, 0.9, 0); g.add(this.legL);
    m(new THREE.BoxGeometry(0.18, 0.84, 0.2), pants, 0, -0.42, 0, this.legL);
    this.legR = new THREE.Group(); this.legR.position.set(0.12, 0.9, 0); g.add(this.legR);
    m(new THREE.BoxGeometry(0.18, 0.84, 0.2), pants, 0, -0.42, 0, this.legR);

    this.label = makeLabelSprite(this.name);
    this.label.position.y = 2.15;
    g.add(this.label);
  }

  _pickTarget() {
    const r = this.rect;
    const t = Math.random();
    if (t < 0.3) return new THREE.Vector3(r.x0 + Math.random() * (r.x1 - r.x0), 0, r.z0);
    if (t < 0.6) return new THREE.Vector3(r.x0 + Math.random() * (r.x1 - r.x0), 0, r.z1);
    if (t < 0.8) return new THREE.Vector3(r.x0, 0, r.z0 + Math.random() * (r.z1 - r.z0));
    return new THREE.Vector3(r.x1, 0, r.z0 + Math.random() * (r.z1 - r.z0));
  }

  // 循环播放台词；返回刚说出的那句。
  talk() {
    const line = this.lines[this.lineIdx % this.lines.length];
    this.lineIdx++;
    return { name: this.name, role: this.role, line };
  }

  get alive() { return !this.downed; }

  damage(amount) {
    if (this.downed) return;
    this.hp = Math.max(0, this.hp - amount);
    if (this.hp <= 0) {
      this.downed = true;
      this.downT = 0;
      this.label.visible = false;
    }
  }

  // 被劫一次：交出现金，然后惊慌地逃离玩家。
  rob(amount = 0) {
    if (this.robbed || !this.alive) return 'flee';
    this.robbed = true;
    this.cash = Math.max(0, this.cash - amount);
    this.flee = 5.5;
    this.state = 'patrol';
    if (this.lineIdx < this.lines.length) this.lineIdx = this.lines.length; // 停止打招呼
    return 'flee';
  }

  update(dt, playerPos) {
    if (this.downed) {
      this.downT += dt;
      const t = Math.min(1, this.downT * 3.5);
      this.torso.rotation.x = -t * 1.45;
      this.head.rotation.x = -t * 0.3;
      this.group.position.y = -t * 0.32;
      return;
    }
    // 目击犯罪：站定、转向现场、手机贴耳。
    if (this.report > 0) {
      this.yaw += normalizeAngle(this.reportFacing - this.yaw) * Math.min(1, dt * 8);
      this.legL.rotation.x = 0; this.legR.rotation.x = 0;
      this.armL.rotation.x = -0.15;
      this.armR.rotation.x = -2.2;
      this.torso.position.y = 0.92;
      this.group.position.copy(this.position);
      this.group.rotation.y = this.yaw;
      return;
    }
    // AI 抢劫玩家：贴近、伸手、抢走现金后立刻逃跑。
    if (this.mugging > 0) {
      this.mugging = Math.max(0, this.mugging - dt);
      const dx = playerPos.x - this.position.x, dz = playerPos.z - this.position.z;
      const d = Math.hypot(dx, dz) || 1;
      if (d > 1.9) {
        // 冲向玩家
        const nx = dx / d, nz = dz / d;
        this.position.x += nx * this.speed * 2.6 * dt;
        this.position.z += nz * this.speed * 2.6 * dt;
        this.yaw += normalizeAngle(Math.atan2(nx, nz) - this.yaw) * Math.min(1, dt * 8);
        this.phase += dt * 16;
        const s = Math.sin(this.phase);
        this.legL.rotation.x = s * 0.8; this.legR.rotation.x = -s * 0.8;
        this.armL.rotation.x = -s * 0.7; this.armR.rotation.x = s * 0.7;
      } else {
        // 已经贴身：伸手抢夺
        this.yaw += normalizeAngle(Math.atan2(dx, dz) - this.yaw) * Math.min(1, dt * 10);
        this.armR.rotation.x = -1.6;
        this.armL.rotation.x = -0.4;
        this.legL.rotation.x = 0; this.legR.rotation.x = 0;
      }
      this.group.position.copy(this.position);
      this.group.rotation.y = this.yaw;
      return;
    }
    // 被抢后惊慌：快步逃离玩家。
    if (this.flee > 0) {
      this.flee = Math.max(0, this.flee - dt);
      const dx = this.position.x - playerPos.x, dz = this.position.z - playerPos.z;
      const l = Math.hypot(dx, dz) || 1;
      const nx = dx / l, nz = dz / l;
      const spd = this.speed * 3.2;
      this.position.x += nx * spd * dt;
      this.position.z += nz * spd * dt;
      const desired = Math.atan2(nx, nz);
      this.yaw += normalizeAngle(desired - this.yaw) * Math.min(1, dt * 8);
      this.phase += dt * 16;
      const s = Math.sin(this.phase);
      this.legL.rotation.x = s * 0.7; this.legR.rotation.x = -s * 0.7;
      this.armL.rotation.x = -s * 0.6; this.armR.rotation.x = s * 0.6;
      this.group.position.copy(this.position);
      this.group.rotation.y = this.yaw;
      return;
    }
    const distPlayer = Math.hypot(playerPos.x - this.position.x, playerPos.z - this.position.z);
    this.mugCooldown = Math.max(0, this.mugCooldown - dt);
    // AI 决策为「抢劫 / 绑架」时：追向玩家；贴近后由主循环触发对应行为。
    const crimeIntent = this.aiIntent === 'rob' || this.aiIntent === 'kidnap';
    if (crimeIntent && this.mugCooldown <= 0 && distPlayer < 34 && distPlayer > 2.1) {
      const dx = playerPos.x - this.position.x, dz = playerPos.z - this.position.z;
      const d = distPlayer || 1;
      const nx = dx / d, nz = dz / d;
      this.position.x += nx * this.speed * 2.1 * dt;
      this.position.z += nz * this.speed * 2.1 * dt;
      this.yaw += normalizeAngle(Math.atan2(nx, nz) - this.yaw) * Math.min(1, dt * 8);
      this.phase += dt * 14;
      const s = Math.sin(this.phase);
      this.legL.rotation.x = s * 0.75; this.legR.rotation.x = -s * 0.75;
      this.armL.rotation.x = -s * 0.6; this.armR.rotation.x = s * 0.6;
      this.group.position.copy(this.position);
      this.group.rotation.y = this.yaw;
      return;
    }
    if (this.state === 'patrol' && distPlayer < this.talkRadius) this.state = 'greet';
    else if (this.state === 'greet' && distPlayer > this.greetRadius) this.state = 'patrol';

    if (this.state === 'greet') {
      // 停下、转身面向玩家、待机呼吸
      const dx = playerPos.x - this.position.x, dz = playerPos.z - this.position.z;
      const desired = Math.atan2(dx, dz);
      this.yaw += normalizeAngle(desired - this.yaw) * Math.min(1, dt * 6);
      this.phase += dt * 2;
      this.torso.position.y = 0.92 + Math.sin(this.phase) * 0.015;
      this.legL.rotation.x = 0; this.legR.rotation.x = 0;
      this.armL.rotation.x = Math.sin(this.phase) * 0.08;
      this.armR.rotation.x = -Math.sin(this.phase) * 0.08;
    } else {
      const dx = this.target.x - this.position.x;
      const dz = this.target.z - this.position.z;
      const d = Math.hypot(dx, dz);
      if (d < 1.1) {
        this.target = this._pickTarget();
      } else {
        const nx = dx / d, nz = dz / d;
        this.position.x += nx * this.speed * dt;
        this.position.z += nz * this.speed * dt;
        const desired = Math.atan2(nx, nz);
        this.yaw += normalizeAngle(desired - this.yaw) * Math.min(1, dt * 7);
        this.phase += dt * 7;
        const s = Math.sin(this.phase);
        this.legL.rotation.x = s * 0.55;
        this.legR.rotation.x = -s * 0.55;
        this.armL.rotation.x = -s * 0.45;
        this.armR.rotation.x = s * 0.45;
      }
      this.torso.position.y = 0.92;
    }

    this.group.position.copy(this.position);
    this.group.rotation.y = this.yaw;
  }
}

export class NPCManager {
  constructor(scene, layout, playerPos = null, extraRects = [], shenzhenRects = []) {
    this.scene = scene;
    this.layout = layout;
    this.extraRects = extraRects;        // 山后城街区：独立配额的具名市民
    this.shenzhenRects = shenzhenRects;  // 深圳市中心街区：单独一批具名市民
    this.list = [];
    this._spawn(playerPos);
  }

  _spawn(playerPos) {
    const rects = this.layout.blockRects;
    if (!rects.length) return;
    const origin = playerPos || { x: 0, z: 0 };
    // 先选离玩家出生点最近的街区。大多数市民就在这些
    // 门口，让出生街道充满生气；其余仍散布在
    // 更大的城市里，避免远处城区像鬼城。
    const byDistance = rects.slice().sort((a, b) =>
      Math.hypot(a.cx - origin.x, a.cz - origin.z) - Math.hypot(b.cx - origin.x, b.cz - origin.z));
    const near = byDistance.slice(0, Math.min(byDistance.length, 10));
    const far = byDistance.slice(near.length);

    const count = Math.min(20, NPC_PRESETS.length, rects.length);
    for (let k = 0; k < count; k++) {
      const nearSpawn = k % 5 !== 0;             // 约 80% 集中在出生点附近
      const pool = nearSpawn && near.length ? near : (far.length ? far : near);
      const rect = pool[(k * 7 + (nearSpawn ? 0 : 3)) % pool.length];
      const preset = NPC_PRESETS[k % NPC_PRESETS.length];
      const npc = new NPC(this.scene, rect, preset);
      // 空出玩家精确的起点，但仍留在同一街区
      if (Math.hypot(npc.position.x - origin.x, npc.position.z - origin.z) < 12) {
        const side = Math.random() < 0.5 ? -1 : 1;
        npc.position.x = rect.cx + side * this.layout.blockSize * 0.4;
        npc.position.z = rect.cz + side * this.layout.blockSize * 0.4;
        npc.target = npc._pickTarget();
        npc.group.position.copy(npc.position);
      }
      this.list.push(npc);
    }

    // 卫星城也安排具名市民（复用预设性格），让塔楼与深圳街区有生气。
    // 山后城与深圳各自独立配额，避免合并街区后相互稀释。
    this._spawnExtraNPCs(this.extraRects, 8);
    this._spawnExtraNPCs(this.shenzhenRects, 2);
  }

  // 在给定街区集合里布置一批具名市民（每个城区独立调用，互不摊薄）。
  _spawnExtraNPCs(rects, count) {
    if (!rects || !rects.length) return;
    const n = Math.min(count, rects.length);
    for (let k = 0; k < n; k++) {
      const rect = rects[(k * 13 + 7) % rects.length];
      const preset = NPC_PRESETS[(k + 3) % NPC_PRESETS.length];
      this.list.push(new NPC(this.scene, rect, preset));
    }
  }

  update(dt, playerPos) {
    for (const npc of this.list) npc.update(dt, playerPos);
  }

  nearest(pos, maxD = 4.5) {
    let best = null, bestD = maxD;
    for (const npc of this.list) {
      if (npc.downed) continue;
      const d = Math.hypot(npc.position.x - pos.x, npc.position.z - pos.z);
      if (d < bestD) { bestD = d; best = npc; }
    }
    return best;
  }
}
