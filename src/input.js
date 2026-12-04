// Keyboard / mouse input with per-frame "pressed" edge detection.
export class Input {
  constructor(canvas) {
    this.down = new Set();
    this.justPressed = new Set();
    this.mouseDown = false;
    this.mouseDownTime = 0;
    this._clickEdge = false;
    this.tapQueue = [];
    // Virtual joystick axes (-1..1). On-screen touch controls write here;
    // keyboard still works via `down` and takes precedence when an axis is 0.
    this.axisX = 0;
    this.axisY = 0;

    // Typing in the chat box must never move the character or fire the gun.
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

  // Synthesise a key tap for one frame (used by automated tests and by any UI
  // button that should behave exactly like a physical key press).
  tap(code) {
    this.down.add(code);
    this.justPressed.add(code);
    this.tapQueue.push(code);
  }

  update(dt) {
    if (this.mouseDown) this.mouseDownTime += dt;
  }

  // Called after the frame's fixed simulation steps ran.
  beginFrame() {
    this.justPressed.clear();
    // release keys that were tapped during the previous frame
    for (const code of this.tapQueue) this.down.delete(code);
    this.tapQueue.length = 0;
  }
}
