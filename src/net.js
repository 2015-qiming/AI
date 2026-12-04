// Multiplayer client: one shared room on the dev server. Every 1/15s we send our
// own transform; remote players are interpolated and drawn as little avatars
// (or a simple car when they are driving). Chat and nicknames ride on the same
// socket. The game's own simulation is untouched by networking.
import * as THREE from 'three';

const PALETTE = [0x4de8ff, 0xff4d9d, 0xffd24d, 0x7dffb0, 0xb18cff, 0xff8a5b, 0x5bd6ff, 0xffe066];
const SEND_HZ = 15;
const NAME_KEY = 'nd_name';
const COLOR_KEY = 'nd_color';

const hex = (c) => '#' + (Number(c) >>> 0).toString(16).padStart(6, '0').slice(-6);
const cleanName = (v) => String(v || '').replace(/[\x00-\x1f\x7f<>]/g, '').trim().slice(0, 16);

function randomName() {
  const a = ['夜枭', '霓虹', '闪电', '孤狼', '街头', '午夜', '疾风', '黑客'];
  const b = ['市民', '车手', '游侠', '旅人', '侦探'];
  return a[Math.floor(Math.random() * a.length)] + b[Math.floor(Math.random() * b.length)] + Math.floor(Math.random() * 90 + 10);
}

function mat(color, extra = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0.1, ...extra });
}

function makeAvatar(color) {
  const g = new THREE.Group();
  const shirt = mat(color), pants = mat(0x283348), skin = mat(0xe8b58f), dark = mat(0x161c28);

  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.23, 0.72, 10), shirt);
  torso.position.y = 1.22; torso.castShadow = true; g.add(torso);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.21, 12, 10), skin);
  head.position.y = 1.8; head.castShadow = true; g.add(head);
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.1, 12), dark);
  cap.position.y = 1.95; g.add(cap);
  const brim = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.035, 0.2), dark);
  brim.position.set(0, 1.9, -0.2); g.add(brim);

  const armL = new THREE.Group(), armR = new THREE.Group();
  armL.position.set(-0.35, 1.55, 0); armR.position.set(0.35, 1.55, 0);
  for (const [group, sign] of [[armL, -1], [armR, 1]]) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.58, 0.17), shirt);
    m.position.y = -0.29; m.castShadow = true; group.add(m);
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.085, 8, 6), skin);
    hand.position.y = -0.6; group.add(hand);
    group.userData.sign = sign;
    g.add(group);
  }
  // a little pistol in the right hand so remote players read as "armed"
  const gun = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.17, 0.28), mat(0x222a36, { metalness: 0.6 }));
  gun.position.set(0, -0.66, -0.11);
  armR.add(gun);

  const legL = new THREE.Group(), legR = new THREE.Group();
  legL.position.set(-0.14, 0.86, 0); legR.position.set(0.14, 0.86, 0);
  for (const group of [legL, legR]) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.82, 0.2), pants);
    m.position.y = -0.41; m.castShadow = true; group.add(m);
    g.add(group);
  }
  g.userData.limbs = { armL, armR, legL, legR };
  return g;
}

function makeRemoteCar(color) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(1.95, 0.52, 4.15), mat(color, { metalness: 0.35 }));
  body.position.y = 0.66; body.castShadow = true; g.add(body);
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.5, 1.95), mat(0x1a2a3a, { metalness: 0.4, roughness: 0.3 }));
  cabin.position.set(0, 1.13, -0.12); g.add(cabin);
  const tire = mat(0x12151b);
  for (const x of [-0.92, 0.92]) {
    for (const z of [-1.32, 1.34]) {
      const w = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.2, 12), tire);
      w.rotation.z = Math.PI / 2; w.position.set(x, 0.37, z); g.add(w);
    }
  }
  for (const z of [-2.05, 2.05]) {
    const light = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.12, 0.06), mat(z < 0 ? 0xfff2c0 : 0xff3b54, { emissive: z < 0 ? 0x554422 : 0x551122 }));
    light.position.set(0, 0.78, z); g.add(light);
  }
  return g;
}

function makeNameTag(name, color) {
  const cv = document.createElement('canvas');
  cv.width = 320; cv.height = 72;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = 'rgba(6,12,22,0.8)';
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(6, 6, 308, 60, 12); else ctx.rect(6, 6, 308, 60);
  ctx.fill();
  ctx.strokeStyle = hex(color); ctx.lineWidth = 3; ctx.stroke();
  ctx.fillStyle = '#fff';
  ctx.font = 'bold 34px "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(cleanName(name) || '玩家', 160, 37);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }));
  sp.scale.set(2.8, 0.63, 1);
  sp.position.y = 2.5;
  sp.renderOrder = 20;
  return sp;
}

function lerpAngle(a, b, t) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

export class NetClient {
  constructor({ scene, getLocalState, onChat, onStatus }) {
    this.scene = scene;
    this.getLocalState = getLocalState || (() => null);
    this.onChat = onChat || (() => {});
    this.onStatus = onStatus || (() => {});
    this.peers = new Map();
    this.id = null;
    this.status = 'connecting';
    this.name = cleanName(localStorage.getItem(NAME_KEY)) || randomName();
    const stored = Number(localStorage.getItem(COLOR_KEY));
    this.color = Number.isInteger(stored) && stored >= 0 && stored <= 0xffffff
      ? stored : PALETTE[Math.floor(Math.random() * PALETTE.length)];
    this._acc = 0;
    this._retry = 0;
    this._timer = null;
    this._ws = null;
    this.connect();
  }

  get count() { return this.peers.size + 1; }

  connect() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${location.host}/ws`;
    let ws;
    try { ws = new WebSocket(url); } catch { this._retryLater(); return; }
    this._ws = ws;
    ws.onopen = () => {
      this.status = 'connected';
      this._retry = 0;
      this._send({ t: 'hello', name: this.name, color: this.color });
      this._emitStatus();
    };
    ws.onmessage = (e) => { try { this._onMessage(JSON.parse(e.data)); } catch { /*ignore*/ } };
    ws.onerror = () => { try { ws.close(); } catch { /*ignore*/ } };
    ws.onclose = () => {
      if (this._ws !== ws) return;
      this._ws = null;
      this.id = null;
      this._clearPeers();
      this.status = 'disconnected';
      this._emitStatus();
      this._retryLater();
    };
  }

  _retryLater() {
    if (this._timer) return;
    this._retry += 1;
    this._timer = setTimeout(() => { this._timer = null; this.connect(); }, Math.min(600 * this._retry, 5000));
  }

  _send(obj) {
    if (!this._ws || this._ws.readyState !== WebSocket.OPEN) return;
    try { this._ws.send(JSON.stringify(obj)); } catch { /*ignore*/ }
  }

  _emitStatus() { this.onStatus(this.status, this.count); }

  _onMessage(m) {
    if (!m || typeof m !== 'object') return;
    switch (m.t) {
      case 'welcome': {
        this.id = m.id;
        if (m.name) { this.name = m.name; localStorage.setItem(NAME_KEY, this.name); }
        if (Number.isInteger(m.color)) this.color = m.color;
        this._clearPeers();
        for (const p of (m.peers || [])) if (p.id !== this.id) this._addPeer(p);
        this._emitStatus();
        break;
      }
      case 'join':
        if (m.peer && m.peer.id !== this.id) { this._addPeer(m.peer); this._emitStatus(); }
        break;
      case 'leave':
        this._removePeer(m.id);
        this._emitStatus();
        break;
      case 'name': {
        const p = this.peers.get(m.id);
        if (p && p.id !== this.id) {
          if (m.name && m.name !== p.name) { p.name = m.name; p.tag = this._retag(p, m.name, m.color); }
          p.color = m.color ?? p.color;
        }
        break;
      }
      case 'state': {
        const p = this.peers.get(m.id);
        if (p && m.s) p.target = m.s;
        break;
      }
      case 'chat':
        this.onChat({ name: m.name, color: m.color, text: m.text, self: m.id === this.id });
        break;
    }
  }

  _addPeer(data) {
    if (this.peers.has(data.id)) return;
    const color = Number.isInteger(data.color) ? data.color : PALETTE[0];
    const group = new THREE.Group();
    const walker = makeAvatar(color);
    const car = makeRemoteCar(color);
    const tag = makeNameTag(data.name || '玩家', color);
    car.visible = false;
    group.add(walker, car, tag);
    group.position.set(data.state?.x || 0, 0, data.state?.z || 0);
    this.scene.add(group);
    const p = {
      id: data.id, name: data.name || '玩家', color,
      group, walker, car, tag,
      target: data.state || { x: 0, y: 0, z: 0, yaw: 0, phase: 0, moving: false, mode: 'foot', car: null },
      phase: 0,
    };
    this.peers.set(p.id, p);
    return p;
  }

  _retag(p, name, color) {
    p.group.remove(p.tag);
    p.tag.material.map.dispose();
    p.tag.material.dispose();
    const tag = makeNameTag(name, color ?? p.color);
    p.group.add(tag);
    return tag;
  }

  _removePeer(id) {
    const p = this.peers.get(id);
    if (!p) return;
    this.scene.remove(p.group);
    p.tag.material.map.dispose();
    p.tag.material.dispose();
    this.peers.delete(id);
  }

  _clearPeers() {
    for (const id of [...this.peers.keys()]) this._removePeer(id);
  }

  update(dt) {
    if (!this._ws || this._ws.readyState !== WebSocket.OPEN) return;
    this._acc += dt;
    if (this._acc >= 1 / SEND_HZ) {
      this._acc = 0;
      const s = this.getLocalState();
      if (s) this._send({ t: 'state', s });
    }
    const k = Math.min(1, dt * 12);
    for (const p of this.peers.values()) {
      const s = p.target;
      if (!s) continue;
      const x = s.mode === 'driving' && s.car ? s.car.x : s.x;
      const z = s.mode === 'driving' && s.car ? s.car.z : s.z;
      p.group.position.x += (x - p.group.position.x) * k;
      p.group.position.z += (z - p.group.position.z) * k;
      p.group.position.y = s.y || 0;
      const yaw = s.mode === 'driving' && s.car ? s.car.yaw : s.yaw;
      p.group.rotation.y = lerpAngle(p.group.rotation.y, yaw || 0, k);
      const driving = s.mode === 'driving';
      p.walker.visible = !driving;
      p.car.visible = driving;
      p.tag.position.y = driving ? 2.75 : 2.5;
      // walk cycle: remote phase is the sender's walkPhase, already advanced there
      p.phase = s.phase || 0;
      const swing = s.moving && !driving ? Math.sin(p.phase * 2) * 0.55 : 0;
      const limbs = p.walker.userData.limbs;
      limbs.legL.rotation.x = swing;
      limbs.legR.rotation.x = -swing;
      limbs.armL.rotation.x = -swing * 0.7;
      limbs.armR.rotation.x = swing * 0.35;
    }
  }

  getMarkers() {
    const out = [];
    for (const p of this.peers.values()) {
      out.push({ x: p.group.position.x, z: p.group.position.z, color: p.color, name: p.name, mode: p.target?.mode || 'foot' });
    }
    return out;
  }

  sendChat(text) {
    const t = String(text || '').replace(/[\x00-\x1f\x7f<>]/g, ' ').trim().slice(0, 120);
    if (!t) return false;
    if (/^\/name\s+/i.test(t)) {
      const name = cleanName(t.replace(/^\/name\s+/i, ''));
      if (!name) return false;
      this.name = name;
      localStorage.setItem(NAME_KEY, name);
      this._send({ t: 'name', name, color: this.color });
      this.onChat({ system: true, text: `你的昵称已改为 ${name}`, self: true });
      return true;
    }
    this._send({ t: 'chat', text: t });
    return true;
  }

  setName(name) {
    const n = cleanName(name);
    if (!n) return false;
    this.name = n;
    localStorage.setItem(NAME_KEY, n);
    this._send({ t: 'name', name: n, color: this.color });
    return true;
  }
}
