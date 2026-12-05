// 绑架系统：玩家挟持普通路人当人质，并可对其「灭口」。
// 与抢劫系统一样是纯逻辑模块 —— three.js 对象通过 ctx 传入，
// 方便单元测试，也不自行创建场景对象。
//
// 规则：
//   绑架只针对 traffic.js 里的普通路人（路人独享），具名 NPC 不可绑架；
//   一名玩家同一时刻只能挟持一个人质，绑架新的会自动释放旧的；
//   灭口只能对当前人质执行，会将其击倒（死亡）并留下血迹。
//
// 状态字段写在路人对象上：
//   kidnapped  — 是否正被挟持（人质会跟随玩家）
//   downed     — 已倒地（灭口 / 被击倒）
//   silenced   — 是否已被灭口（仅统计 / 剧情用）

export const KIDNAP = {
  reach: 4.0,          // 可绑架的距离（米）
  wanted: 1.6,         // 绑架升高的通缉
  silenceWanted: 3.0,  // 灭口升高的通缉（更重）
  timer: 44,           // 通缉热度持续时间
};

function dist2D(a, b) {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

export class KidnapSystem {
  constructor() {
    this.hostage = null;     // 当前人质（路人对象）
    this.count = 0;          // 累计绑架次数
    this.silences = 0;       // 累计灭口次数
    this.log = [];
  }

  // 找玩家附近最近的可绑架路人。
  // ctx = { pos, traffic }
  findTarget(ctx) {
    const { pos, traffic } = ctx;
    const peds = traffic && traffic.peds ? traffic.peds : [];
    let best = null, bestD = KIDNAP.reach;
    for (const ped of peds) {
      if (!ped.alive || ped.downed || ped.arrested || ped.kidnapped) continue;
      const d = dist2D(pos, ped.position);
      if (d < bestD) { bestD = d; best = ped; }
    }
    return best ? { type: 'ped', entity: best, distance: bestD } : null;
  }

  // 绑架目标：释放旧人质，标记新人质。
  // 返回 { ok, wanted, timer, name, released }。
  bind(target) {
    if (!target || !target.entity) return { ok: false };
    const ped = target.entity;
    if (!ped.alive || ped.downed || ped.kidnapped || ped.arrested) return { ok: false };
    const released = this.release();
    ped.kidnapped = true;
    ped.report = 0;          // 被挟持者不会自己报警
    ped.flee = 0;
    ped.aiIntent = 'patrol';
    ped.mugging = 0;
    this.hostage = ped;
    this.count++;
    this.log.push({ action: 'bind', name: ped.name || '路人', t: Date.now() });
    if (this.log.length > 50) this.log.shift();
    return { ok: true, wanted: KIDNAP.wanted, timer: KIDNAP.timer, name: ped.name || '路人', released };
  }

  // 灭口当前人质：击倒（死亡）并从人质名单移除。
  // 返回 { ok, wanted, timer, name, position }。
  silence() {
    const ped = this.hostage;
    if (!ped || ped.downed || !ped.kidnapped) return { ok: false };
    const pos = { x: ped.position.x, y: ped.position.y, z: ped.position.z };
    ped.kidnapped = false;
    ped.silenced = true;
    // 优先走对象自带的 damage（会正确进入倒地姿势），否则直接置位。
    if (typeof ped.damage === 'function') ped.damage(1000);
    else { ped.hp = 0; ped.downed = true; }
    this.hostage = null;
    this.silences++;
    this.log.push({ action: 'silence', name: ped.name || '路人', t: Date.now() });
    if (this.log.length > 50) this.log.shift();
    return { ok: true, wanted: KIDNAP.silenceWanted, timer: KIDNAP.timer, name: ped.name || '路人', position: pos };
  }

  // 释放当前人质（人质惊慌逃走）。返回被释放的对象或 null。
  release() {
    const ped = this.hostage;
    this.hostage = null;
    if (!ped) return null;
    ped.kidnapped = false;
    if (!ped.downed) {
      ped.flee = 5.5;                 // 获释后惊慌逃跑
      ped.mugCooldown = 30;
      if (ped.reportMarker) ped.report = 0;
    }
    return ped;
  }

  // 逮捕 / 睡觉时清空全部人质状态。
  clear() {
    const ped = this.hostage;
    this.hostage = null;
    if (ped) {
      ped.kidnapped = false;
      if (!ped.downed) ped.flee = 6;
    }
  }
}
