// 抢劫系统：抢劫行人、有名的市民、商店收银台和
// 停放的车辆。纯逻辑模块 — three.js 对象通过 `ctx` 传入，
// 便于单元测试，也不会自行创建场景对象。
//
// 目标类型：
//   'shop'  — 便利店收银台（收益高，通缉重）
//   'npc'   — 有名的市民（收益中等，会惊慌逃跑）
//   'ped'   — 普通行人（收益少，会跑开）
//   'car'   — 直接劫停放的车辆（没有现金，但得到赃车）

export const ROBBERY = {
  shop: { label: '便利店收银台', cash: [320, 720], wanted: 1.5, timer: 42 },
  npc:  { label: '路人',         cash: [90, 240],  wanted: 0.6, timer: 28 },
  ped:  { label: '行人',         cash: [25, 110],  wanted: 0.4, timer: 22 },
  car:  { label: '车辆',         cash: [0, 0],     wanted: 0.8, timer: 32 },
};

// 各类目标可被抢劫的距离（米）。
const REACH = { shop: 3.6, npc: 4.5, ped: 4.5, car: 4.2 };

function dist2D(a, b) {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

// 车门在左侧（局部 -1.55, +0.1）。不导入 three.js，
// 直接换算到世界坐标。
function doorPos(car) {
  const c = Math.cos(car.yaw), s = Math.sin(car.yaw);
  const lx = -1.55, lz = 0.1;
  return { x: car.position.x + lx * c + lz * s, z: car.position.z - lx * s + lz * c };
}

export class RobberySystem {
  constructor() {
    // 运行时统计 — main.js 也会镜像到 window.__ROBBERIES__。
    this.count = 0;
    this.totalCash = 0;
    this.log = [];
  }

  // 找玩家附近最合适的可抢目标。
  // ctx = { pos, interior, npcMgr, traffic, cars, state }
  findTarget(ctx) {
    const { pos, interior, npcMgr, traffic, cars, state } = ctx;
    const candidates = [];

    // 商店收银台：必须在店内并站在收银机旁。
    if (interior && interior.spec && interior.spec.kind === 'shop' &&
        interior.register && !interior.register.robbed && interior.register.position) {
      const d = dist2D(pos, interior.register.position);
      if (d < REACH.shop) {
        candidates.push({ type: 'shop', entity: interior, distance: d, priority: 0 });
      }
    }

    // 有名的 NPC（现金更多，但罪过更大）。
    if (npcMgr && npcMgr.list) {
      for (const npc of npcMgr.list) {
        if (!npc.alive || npc.robbed) continue;
        const d = dist2D(pos, npc.position);
        if (d < REACH.npc) {
          candidates.push({ type: 'npc', entity: npc, distance: d, priority: 1 });
        }
      }
    }

    // 普通行人。
    if (traffic && traffic.peds) {
      for (const ped of traffic.peds) {
        if (!ped.alive || ped.robbed) continue;
        const d = dist2D(pos, ped.position);
        if (d < REACH.ped) {
          candidates.push({ type: 'ped', entity: ped, distance: d, priority: 1 });
        }
      }
    }

    // 停放的车辆 — 排除警车、飞机和玩家已乘坐的车。
    if (cars) {
      for (const car of cars) {
        if (car.isPolice || car.isPlane || car === (state && state.currentCar)) continue;
        const d = dist2D(pos, doorPos(car));
        if (d < REACH.car) {
          candidates.push({ type: 'car', entity: car, distance: d, priority: 2 });
        }
      }
    }

    if (!candidates.length) return null;
    candidates.sort((a, b) => (a.priority - b.priority) || (a.distance - b.distance));
    return candidates[0];
  }

  // 对 findTarget() 返回的目标执行抢劫。
  // 返回 { ok, type, amount, wanted, timer, reaction, label }。
  execute(target) {
    if (!target) return { ok: false };
    const cfg = ROBBERY[target.type];
    if (!cfg) return { ok: false };

    let amount = 0;
    let reaction = 'flee';

    if (target.type === 'shop') {
      const reg = target.entity.register;
      if (!reg || reg.robbed) return { ok: false };
      reg.robbed = true;
      amount = this._roll(cfg.cash);
      reaction = 'alarm';
    } else if (target.type === 'npc') {
      const npc = target.entity;
      if (npc.robbed || !npc.alive) return { ok: false };
      amount = this._roll(cfg.cash);
      // rob() 会标记目标并启动逃跑 — 不要提前设置 `robbed`，
      // 否则守卫判断会提前返回，逃跑状态就没了。
      reaction = typeof npc.rob === 'function' ? npc.rob(amount) : (npc.robbed = true, 'flee');
    } else if (target.type === 'ped') {
      const ped = target.entity;
      if (ped.robbed || !ped.alive) return { ok: false };
      amount = this._roll(cfg.cash);
      reaction = typeof ped.rob === 'function' ? ped.rob(amount) : (ped.robbed = true, 'flee');
    } else if (target.type === 'car') {
      // 劫车本身没钱 — 奖励是逃跑用的车。
      amount = 0;
      reaction = 'carjack';
    }

    this.count++;
    this.totalCash += amount;
    const record = { type: target.type, amount, wanted: cfg.wanted, t: Date.now() };
    this.log.push(record);
    if (this.log.length > 50) this.log.shift();

    return {
      ok: true,
      type: target.type,
      amount,
      wanted: cfg.wanted,
      timer: cfg.timer,
      reaction,
      label: cfg.label,
      name: target.entity && target.entity.name,
    };
  }

  _roll([min, max]) {
    return Math.round(min + Math.random() * (max - min));
  }
}
