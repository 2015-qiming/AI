// Witness / crime-reporting system.
//
// When the player commits a crime in view of a citizen, the nearest witnesses
// stop, face the scene, raise a "calling the police" hand and show a visible
// alert bubble above their head. After a short delay the report goes through:
// the wanted level rises and the police are alerted. The player can also place
// a call (B key / touch button) which dispatches units to the player without
// making the player a suspect.
import * as THREE from 'three';

const WITNESS_RADIUS = 42;      // how far a citizen can witness a crime
const MAX_WITNESSES = 3;        // cap the bubble spam
const REPORT_DELAY = 2.0;       // seconds of visible "calling" before police react

let _bubbleTexture = null;
function bubbleTexture() {
  if (_bubbleTexture) return _bubbleTexture;
  const c = document.createElement('canvas');
  c.width = 128; c.height = 128;
  const g = c.getContext('2d');
  // rounded alert bubble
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
  // big exclamation mark
  g.fillStyle = '#ff4d5e';
  g.font = 'bold 70px sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('!', 64, 48);
  // little phone label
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
    this.batch = null;         // pending reports merged over a short window
    this.reportCount = 0;      // crimes actually reported by citizens
    this.callCooldown = 0;
    this.toastCd = 0;
    this.playerCalls = 0;
  }

  // Citizens near a crime raise the alarm. Returns how many witnesses saw it.
  witness(crimePos, severity = 1, crowd = []) {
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
      if (e.report > 0) continue;               // already calling
      const dx = crimePos.x - e.position.x, dz = crimePos.z - e.position.z;
      e.report = REPORT_DELAY + Math.random() * 0.5;
      e.reportFacing = Math.atan2(dx, dz);
      e.reportPos = new THREE.Vector3(crimePos.x, 0, crimePos.z);
      // pose immediately so the call is visible the instant it happens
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
      this.active.push({ entity: e, marker, t: e.report, pos: e.reportPos, severity });
      count++;
    }
    if (count > 0) this.reportCount += count;
    return count;
  }

  // Player dials 911: units are sent to the player, no wanted level is added.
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
    // Several citizens calling about the same crime are treated as one report,
    // so the toast does not spam and the wanted level does not jump too fast.
    // A short time window groups witnesses whose calls land on different frames.
    for (let i = this.active.length - 1; i >= 0; i--) {
      const a = this.active[i];
      const e = a.entity;
      a.t -= dt;
      e.report = Math.max(0, a.t);   // entity reads this to hold the phone pose
      // marker: gentle bob + pulse so it reads clearly from a distance
      if (a.marker && e.group) {
        a.marker.position.y = 2.65 + Math.sin(performance.now() * 0.008 + i) * 0.12;
        a.marker.material.opacity = 0.75 + Math.sin(performance.now() * 0.012 + i) * 0.25;
      }
      if (a.t <= 0 || e.downed || e.alive === false) {
        this._clear(e, a.marker);
        this.active.splice(i, 1);
        if (a.t <= 0) {
          if (!this.batch) this.batch = { t: 0.5, severity: a.severity, pos: a.pos, entity: e };
          else if (a.severity > this.batch.severity) {
            this.batch.severity = a.severity; this.batch.pos = a.pos; this.batch.entity = e;
          }
        }
      }
    }
    if (this.batch) {
      this.batch.t -= dt;
      if (this.batch.t <= 0) {
        const b = this.batch;
        this.batch = null;
        this.onReport(b.pos, b.severity, b.entity);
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
