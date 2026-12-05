// 目击 / 报警系统。
//
// 玩家在市民面前犯罪时，最近的目击者会停下、
// 面向现场、举起「正在报警」的手，并在头顶显示
// 明显的提示气泡。短暂延迟后报警生效：
// 通缉星级上升、警方进入警戒。玩家也可以自己
// 拨打电话（B 键 / 触屏按钮），把单位派到玩家身边，
// 但不会让玩家变成嫌疑人。
import * as THREE from 'three';

const WITNESS_RADIUS = 42;      // 市民能看到犯罪的距离
const MAX_WITNESSES = 3;        // 限制气泡数量，避免刷屏
const REPORT_DELAY = 2.0;       // 报警姿势持续多少秒后警方响应

let _bubbleTexture = null;
function bubbleTexture() {
  if (_bubbleTexture) return _bubbleTexture;
  const c = document.createElement('canvas');
  c.width = 128; c.height = 128;
  const g = c.getContext('2d');
  // 圆角提示气泡
  g.fillStyle = '#101820';
  g.strokeStyle = '#ff4d5e';
  g.lineWidth = 8;
  const r = 22;
  g.beginPath();
  g.moveTo(r, 4); g.lineTo(128 - r, 4); g.quadraticCurveTo(124, 4, 124, r);
  g.lineTo(124, 104 - r); g.quadraticCurveTo(124, 104, 128 - r, 104);
  g.lineTo(64 + 10, 104); g.lineTo(64, 122); g.lineTo(58, 104);
  g.lineTo(r, 104); g.quadraticCurveTo(4, 104, 4, 104 - r);
  g.lineTo(4, r); g.quadraticCurveTo(4, 4, r, 4); g.closePath();
  g.fill(); g.stroke();
  // 大感叹号
  g.fillStyle = '#ff4d5e';
  g.font = 'bold 70px sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('!', 64, 48);
  // 小电话标签
  g.fillStyle = '#ffd24d';
  g.font = 'bold 22px sans-serif';
  g.fillText('报警', 64, 90);
  _bubbleTexture = new THREE.CanvasTexture(c);
  _bubbleTexture.colorSpace = THREE.SRGBColorSpace;
  return _bubbleTexture;
}

export class ReportSystem {
  constructor(scene, opts = {}) {
    this.scene = scene;
    this.onReport = opts.onReport || (() => {});
    this.onToast = opts.onToast || (() => {});
    this.active = [];          // { entity, marker, t, facing, pos }
    this.batch = null;         // 短时间内合并待处理的报警
    this.reportCount = 0;      // 真正由市民上报的犯罪次数
    this.callCooldown = 0;
    this.toastCd = 0;
    this.playerCalls = 0;
    this.silentWitnesses = 0;   // 目击但被 AI 判定为不报警的人数
  }

  // 犯罪现场附近的市民举手报警。返回目击者人数。
  // decide 可选：(entity) => boolean|null —— AI 决定此人是否报警；
  //   返回 false 表示选择冷眼旁观（不报警），true / null 则由默认规则报警。
  // offender 可选：犯罪主体实体。传 null（默认）表示「玩家犯罪」，
  //   会升玩家通缉；传入 NPC 实体（路人抢玩家）则只报警、不升玩家通缉。
  // 不传 decide 时保持旧行为（所有目击者都报警），便于单元测试。
  witness(crimePos, severity = 1, crowd = [], decide = null, offender = null) {
    const nearby = [];
    for (const e of crowd) {
      if (!e || e.alive === false || e.downed) continue;
      const d = Math.hypot(e.position.x - crimePos.x, e.position.z - crimePos.z);
      if (d <= WITNESS_RADIUS) nearby.push({ e, d });
    }
    nearby.sort((a, b) => a.d - b.d);
    let count = 0;
    for (const { e } of nearby) {
      if (count >= MAX_WITNESSES) break;
      if (e.report > 0) continue;               // 已经在报警
      // AI 判断此人是否愿意报警：false = 冷漠旁观。
      if (decide && decide(e) === false) {
        this.silentWitnesses = (this.silentWitnesses || 0) + 1;
        if (this.toastCd <= 0) {
          this.toastCd = 5;
          this.onToast('有人目击了犯罪，却选择不报警', 'warn', 2200);
        }
        continue;
      }
      const dx = crimePos.x - e.position.x, dz = crimePos.z - e.position.z;
      e.report = REPORT_DELAY + Math.random() * 0.5;
      e.reportFacing = Math.atan2(dx, dz);
      e.reportPos = new THREE.Vector3(crimePos.x, 0, crimePos.z);
      // 立即设置姿势，让报警发生的一瞬间就能看见
      if (e.armR) e.armR.rotation.x = -2.2;
      if (e.armL) e.armL.rotation.x = -0.15;
      const marker = new THREE.Sprite(new THREE.SpriteMaterial({
        map: bubbleTexture(), transparent: true, depthTest: false, depthWrite: false,
      }));
      marker.scale.set(2.3, 2.3, 1);
      marker.position.set(0, 2.65, 0);
      marker.renderOrder = 40;
      e.group.add(marker);
      e.reportMarker = marker;
      this.active.push({ entity: e, marker, t: e.report, pos: e.reportPos, severity, offender });
      count++;
    }
    if (count > 0) this.reportCount += count;
    return count;
  }

  // 玩家拨打 911：单位派往玩家处，不加通缉星级。
  callPolice(pos) {
    if (this.callCooldown > 0) {
      this.onToast(`报警电话繁忙 · ${Math.ceil(this.callCooldown)} 秒后重试`, 'bad', 1500);
      return false;
    }
    this.callCooldown = 14;
    this.playerCalls++;
    this.onToast('你报警了 · 警方正在赶来', 'good', 2600);
    window.__POLICE_CALLS__ = this.playerCalls;
    return true;
  }

  update(dt) {
    this.callCooldown = Math.max(0, this.callCooldown - dt);
    this.toastCd = Math.max(0, this.toastCd - dt);
    // 多个市民为同一起犯罪报警时视为一次，
    // 这样提示不会刷屏，通缉星级也不会涨得太快。
    // 短时间窗口把落在不同帧的报警合并。
    for (let i = this.active.length - 1; i >= 0; i--) {
      const a = this.active[i];
      const e = a.entity;
      a.t -= dt;
      e.report = Math.max(0, a.t);   // entity 读取这个状态来保持打电话姿势
      // 标记：轻微浮动 + 脉动，远处也清晰
      if (a.marker && e.group) {
        a.marker.position.y = 2.65 + Math.sin(performance.now() * 0.008 + i) * 0.12;
        a.marker.material.opacity = 0.75 + Math.sin(performance.now() * 0.012 + i) * 0.25;
      }
      if (a.t <= 0 || e.downed || e.alive === false) {
        this._clear(e, a.marker);
        this.active.splice(i, 1);
        if (a.t <= 0) {
          if (!this.batch) this.batch = { t: 0.5, severity: a.severity, pos: a.pos, entity: e, offender: a.offender };
          else if (a.severity > this.batch.severity) {
            this.batch.severity = a.severity; this.batch.pos = a.pos; this.batch.entity = e; this.batch.offender = a.offender;
          }
        }
      }
    }
    if (this.batch) {
      this.batch.t -= dt;
      if (this.batch.t <= 0) {
        const b = this.batch;
        this.batch = null;
        this.onReport(b.pos, b.severity, b.entity, b.offender);
      }
    }
  }

  _clear(e, marker) {
    e.report = 0;
    if (marker) {
      if (e.group) e.group.remove(marker);
      marker.material.dispose();
    }
    if (e.reportMarker === marker) e.reportMarker = null;
  }

  clear() {
    for (const a of this.active) this._clear(a.entity, a.marker);
    this.active.length = 0;
    this.batch = null;
  }
}
