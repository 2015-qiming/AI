// 键鼠输入，每帧检测「刚按下」的边沿。
export class Input {
  constructor(canvas) {
    this.down = new Set();
    this.justPressed = new Set();
    this.mouseDown = false;
    this.mouseDownTime = 0;
    this._clickEdge = false;
    this.tapQueue = [];
    // 虚拟摇杆轴（-1..1）。屏幕触屏控件写入这里；
    // 键盘仍通过 `down` 工作，且轴为 0 时优先。
    this.axisX = 0;
    this.axisY = 0;

    // 在聊天框输入时绝不能移动角色或开枪。
    const isTyping = (e) => !!e.target && (
      e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.isContentEditable
    );
    window.addEventListener('keydown', (e) => {
      if (isTyping(e)) return;
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
      if (!this.down.has(e.code)) this.justPressed.add(e.code);
      this.down.add(e.code);
    });
    window.addEventListener('keyup', (e) => {
      if (isTyping(e)) return;
      this.down.delete(e.code);
    });
    window.addEventListener('blur', () => this.down.clear());

    window.addEventListener('mousedown', (e) => {
      if (e.button === 0) { this.mouseDown = true; this.mouseDownTime = 0; }
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) { this.mouseDown = false; this.mouseDownTime = 0; }
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  isDown(code) { return this.down.has(code); }
  pressed(code) { return this.justPressed.has(code); }

  // 合成一帧的按键点击（供自动化测试以及需要表现得像真实按键的 UI 使用）。
  // 按钮，行为应与真实按键完全一致）。
  tap(code) {
    this.down.add(code);
    this.justPressed.add(code);
    this.tapQueue.push(code);
  }

  update(dt) {
    if (this.mouseDown) this.mouseDownTime += dt;
  }

  // 在当帧固定模拟步之后调用。
  beginFrame() {
    this.justPressed.clear();
    // 释放上一帧被点击的按键
    for (const code of this.tapQueue) this.down.delete(code);
    this.tapQueue.length = 0;
  }
}
