// 手机 / 平板的触屏控件：虚拟摇杆、拖动看向场景、
// 屏幕动作按钮。所有输入都汇入现有的 Input 对象
// （虚拟轴 + 按键点击），因此游戏逻辑与键鼠共用，
// 无需特殊分支。
import * as THREE from 'three';

const DEAD = 0.12;

export function isTouchDevice() {
  return ('ontouchstart' in window) || navigator.maxTouchPoints > 0;
}

export class TouchControls {
  constructor({ input, state, canvas, dom, enabled }) {
    this.input = input;
    this.state = state;
    this.canvas = canvas;
    this.dom = dom;                 // { help, ... } 可选元素映射
    this.enabled = !!enabled;
    this.stickId = null;
    this.lookId = null;
    this.lookX = 0;
    this.lookY = 0;
    this._v = new THREE.Vector3();
    if (this.enabled) this._build();
  }

  _build() {
    const root = document.createElement('div');
    root.id = 'touchControls';
    root.innerHTML = `
      <div id="touchStick" class="tc-stick" aria-label="移动摇杆">
        <div class="tc-stick-ring"></div>
        <div class="tc-stick-knob"></div>
      </div>
      <div id="touchLook" class="tc-look" aria-label="拖动视角"></div>
      <div class="tc-actions">
        <button class="tc-btn tc-fire" data-hold="fire">开火</button>
        <button class="tc-btn" data-tap="jump">跳</button>
        <button class="tc-btn" data-tap="vehicle">上车</button>
        <button class="tc-btn" data-tap="view">视角</button>
        <button class="tc-btn tc-rob" data-tap="rob">抢劫</button>
        <button class="tc-btn tc-kidnap" data-tap="kidnap">绑架</button>
        <button class="tc-btn tc-silence" data-tap="silence">灭口</button>
        <button class="tc-btn" data-tap="report">报警</button>
        <button class="tc-btn" data-tap="interact">交互/E</button>
        <button class="tc-btn" data-tap="weapon">换枪</button>
        <button class="tc-btn tc-sprint" data-hold="sprint">疾跑</button>
        <button class="tc-btn" data-hold="brake">手刹</button>
        <button class="tc-btn" data-hold="pitchup">抬轮</button>
        <button class="tc-btn" data-hold="pitchdown">压头</button>
        <button class="tc-btn" data-hold="yawleft">左转</button>
        <button class="tc-btn" data-hold="yawright">右转</button>
      </div>
      <div class="tc-top">
        <button class="tc-mini" data-tap="chat">聊天</button>
        <button class="tc-mini" data-tap="hud">抬头</button>
        <button class="tc-mini" data-tap="nav">导航</button>
        <button class="tc-mini" data-tap="daynight">昼夜</button>
        <button class="tc-mini" data-tap="help">帮助</button>
      </div>
      <div id="touchHint" class="tc-hint">横屏体验更佳 · 左摇杆移动 · 右侧拖动视角</div>
      <div id="touchHelp" class="tc-help">QMH</div>
    `;
    document.body.appendChild(root);
    this.root = root;
    this.stick = root.querySelector('#touchStick');
    this.knob = root.querySelector('.tc-stick-knob');
    this.lookArea = root.querySelector('#touchLook');
    document.body.classList.add('touch-mode');

    // 在帮助面板加一个开始按钮，让触屏用户能关掉它
    const help = document.getElementById('help');
    if (help && !help.querySelector('.tc-start')) {
      const btn = document.createElement('button');
      btn.className = 'tc-start';
      btn.textContent = '▶ 开始游玩';
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.state.paused = false;
        this.state.hasLockStarted = true;   // 防止指针锁定处理器把我们暂停
        help.classList.remove('show');
      });
      help.appendChild(btn);
    }

    this._bindStick();
    this._bindLook();
    this._bindButtons();
    // 触屏用户永远拿不到指针锁；把锁视为「已开始」可以避免
    // 杂散事件触发通用暂停逻辑把世界冻住。
    this.state.paused = false;
    this.state.hasLockStarted = true;
  }

  _dismissHelp() {
    const help = document.getElementById('help');
    if (help) help.classList.remove('show');
    this.state.paused = false;
    this.state.hasLockStarted = true;
  }

  _bindStick() {
    const set = (e) => {
      const r = this.stick.getBoundingClientRect();
      let dx = (e.clientX - (r.left + r.width / 2)) / (r.width * 0.42);
      let dy = (e.clientY - (r.top + r.height / 2)) / (r.height * 0.42);
      const len = Math.hypot(dx, dy);
      if (len > 1) { dx /= len; dy /= len; }
      if (Math.hypot(dx, dy) < DEAD) { dx = 0; dy = 0; }
      this.input.axisX = dx;
      this.input.axisY = -dy;             // 屏幕向上 = 前进（+Y 轴）
      const k = r.width * 0.42;
      this.knob.style.transform = `translate(${dx * k}px, ${dy * k}px)`;
    };
    const end = (e) => {
      if (e.pointerId !== this.stickId) return;
      this.stickId = null;
      this.input.axisX = 0;
      this.input.axisY = 0;
      this.knob.style.transform = '';
      this.stick.classList.remove('active');
    };
    this.stick.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this._dismissHelp();
      this.stickId = e.pointerId;
      this.stick.setPointerCapture(e.pointerId);
      this.stick.classList.add('active');
      set(e);
    });
    this.stick.addEventListener('pointermove', (e) => { if (e.pointerId === this.stickId) set(e); });
    this.stick.addEventListener('pointerup', end);
    this.stick.addEventListener('pointercancel', end);
  }

  _bindLook() {
    const start = (e) => {
      e.preventDefault();
      if (this.lookId !== null) return;
      this._dismissHelp();
      this.lookId = e.pointerId;
      this.lookX = e.clientX;
      this.lookY = e.clientY;
      this.lookArea.setPointerCapture(e.pointerId);
    };
    const move = (e) => {
      if (e.pointerId !== this.lookId) return;
      const dx = e.clientX - this.lookX, dy = e.clientY - this.lookY;
      this.lookX = e.clientX; this.lookY = e.clientY;
      const first = this.state.viewMode === 'first' && this.state.mode === 'foot';
      this.state.yaw -= dx * 0.0052;
      this.state.pitch = THREE.MathUtils.clamp(
        this.state.pitch + dy * 0.0042,
        first ? -1.35 : -0.42,
        first ? 1.35 : 1.05
      );
    };
    const end = (e) => { if (e.pointerId === this.lookId) this.lookId = null; };
    this.lookArea.addEventListener('pointerdown', start);
    this.lookArea.addEventListener('pointermove', move);
    this.lookArea.addEventListener('pointerup', end);
    this.lookArea.addEventListener('pointercancel', end);
  }

  _bindButtons() {
    const held = {};
    for (const btn of this.root.querySelectorAll('[data-tap], [data-hold]')) {
      const tap = btn.dataset.tap;
      const hold = btn.dataset.hold;
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this._dismissHelp();
        btn.classList.add('active');
        btn.setPointerCapture(e.pointerId);
        if (tap === 'jump') this.input.tap('Space');
        else if (tap === 'interact') this.input.tap('KeyE');
        else if (tap === 'weapon' && this.state.cycleWeapon) this.state.cycleWeapon();
        else if (tap === 'rob' && this.state.rob) this.state.rob();
        else if (tap === 'kidnap' && this.state.kidnap) this.state.kidnap();
        else if (tap === 'silence' && this.state.silence) this.state.silence();
        else if (tap === 'report' && this.state.callPolice) this.state.callPolice();
        else if (tap === 'vehicle' && this.state.toggleVehicle) this.state.toggleVehicle();
        else if (tap === 'view' && this.state.toggleView) this.state.toggleView();
        else if (tap === 'hud' && this.state.toggleHudNav) this.state.toggleHudNav();
        else if (tap === 'nav' && this.state.openNav) this.state.openNav();
        else if (tap === 'daynight') this.input.tap('KeyT');
        else if (tap === 'chat' && this.state.toggleChat) this.state.toggleChat();
        else if (tap === 'help') {
          const help = document.getElementById('help');
          if (help) help.classList.toggle('show');
        } else if (hold === 'fire') {
          this.input.mouseDown = true;
          this.input.mouseDownTime = 0;
        } else if (hold === 'sprint') {
          held.sprint = true; this.input.down.add('ShiftLeft');
        } else if (hold === 'brake') {
          held.brake = true; this.input.down.add('Space');
        } else if (hold === 'pitchup') {
          held.pitchup = true; this.input.down.add('ArrowUp');
        } else if (hold === 'pitchdown') {
          held.pitchdown = true; this.input.down.add('ArrowDown');
        } else if (hold === 'yawleft') {
          held.yawleft = true; this.input.down.add('ArrowLeft');
        } else if (hold === 'yawright') {
          held.yawright = true; this.input.down.add('ArrowRight');
        }
      });
      const release = () => {
        btn.classList.remove('active');
        if (hold === 'fire') { this.input.mouseDown = false; this.input.mouseDownTime = 0; }
        else if (hold === 'sprint' && held.sprint) { held.sprint = false; this.input.down.delete('ShiftLeft'); }
        else if (hold === 'brake' && held.brake) { held.brake = false; this.input.down.delete('Space'); }
        else if (hold === 'pitchup' && held.pitchup) { held.pitchup = false; this.input.down.delete('ArrowUp'); }
        else if (hold === 'pitchdown' && held.pitchdown) { held.pitchdown = false; this.input.down.delete('ArrowDown'); }
        else if (hold === 'yawleft' && held.yawleft) { held.yawleft = false; this.input.down.delete('ArrowLeft'); }
        else if (hold === 'yawright' && held.yawright) { held.yawright = false; this.input.down.delete('ArrowRight'); }
      };
      btn.addEventListener('pointerup', release);
      btn.addEventListener('pointercancel', release);
      btn.addEventListener('lostpointercapture', release);
    }
  }
}
