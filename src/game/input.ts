// Keyboard + touch (drag to steer, second finger to boost) + gamepad.

export type Action = 'confirm' | 'pause' | 'restart' | 'mute';

function clamp(v: number, a: number, b: number): number {
  return v < a ? a : v > b ? b : v;
}

export class Input {
  steer = 0;
  boost = false;

  // Touch steering indicator (CSS pixels).
  steerActive = false;
  steerOriginX = 0;
  steerX = 0;
  steerY = 0;
  steerRange = 90;

  onAction: (a: Action) => void = () => {};
  onTouch: () => void = () => {};

  private el: HTMLElement;
  private left = false;
  private right = false;
  private keyBoost = false;
  private steerId: number | null = null;
  private touchSteer = 0;
  private boostIds = new Set<number>();
  private btnBoost = false;
  private mouseBoost = false;
  private padBoost = false;
  private padStart = false;
  private padA = false;

  constructor(el: HTMLElement) {
    this.el = el;
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.reset);
    el.addEventListener('pointerdown', this.onPointerDown);
    el.addEventListener('pointermove', this.onPointerMove);
    el.addEventListener('pointerup', this.onPointerUp);
    el.addEventListener('pointercancel', this.onPointerUp);
    el.addEventListener('lostpointercapture', this.onPointerUp);
    el.addEventListener('contextmenu', this.onContext);
    el.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.reset);
    this.el.removeEventListener('pointerdown', this.onPointerDown);
    this.el.removeEventListener('pointermove', this.onPointerMove);
    this.el.removeEventListener('pointerup', this.onPointerUp);
    this.el.removeEventListener('pointercancel', this.onPointerUp);
    this.el.removeEventListener('lostpointercapture', this.onPointerUp);
    this.el.removeEventListener('contextmenu', this.onContext);
    this.el.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mouseup', this.onMouseUp);
  }

  /** On-screen BOOST button. */
  setButtonBoost(on: boolean): void {
    this.btnBoost = on;
  }

  reset = (): void => {
    this.left = false;
    this.right = false;
    this.keyBoost = false;
    this.steerId = null;
    this.touchSteer = 0;
    this.steerActive = false;
    this.boostIds.clear();
    this.btnBoost = false;
    this.mouseBoost = false;
  };

  /** Call once per frame. */
  poll(): void {
    let s = (this.right ? 1 : 0) - (this.left ? 1 : 0);
    if (this.steerId !== null) s += this.touchSteer;
    s += this.readPad();
    this.steer = clamp(s, -1, 1);
    this.boost = this.keyBoost || this.boostIds.size > 0 || this.btnBoost || this.mouseBoost || this.padBoost;
  }

  private readPad(): number {
    this.padBoost = false;
    let s = 0;
    const pads = typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : [];
    for (const p of pads) {
      if (!p || !p.connected) continue;
      const ax = p.axes[0] ?? 0;
      if (Math.abs(ax) > 0.18) s += ax;
      if (p.buttons[14]?.pressed) s -= 1;
      if (p.buttons[15]?.pressed) s += 1;
      const a = !!p.buttons[0]?.pressed;
      if (a || p.buttons[7]?.pressed || p.buttons[5]?.pressed) this.padBoost = true;
      const start = !!p.buttons[9]?.pressed;
      if (start && !this.padStart) this.onAction('pause');
      this.padStart = start;
      if (a && !this.padA) this.onAction('confirm');
      this.padA = a;
      break;
    }
    return s;
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    const tgt = e.target as HTMLElement | null;
    if (tgt && (tgt.tagName === 'INPUT' || tgt.tagName === 'TEXTAREA')) {
      if (e.code === 'Enter' || e.code === 'Escape') tgt.blur();
      return;
    }
    switch (e.code) {
      case 'ArrowLeft':
      case 'KeyA':
        this.left = true;
        break;
      case 'ArrowRight':
      case 'KeyD':
        this.right = true;
        break;
      case 'Space':
        this.keyBoost = true;
        if (!e.repeat) this.onAction('confirm');
        break;
      case 'ArrowUp':
      case 'KeyW':
      case 'ShiftLeft':
      case 'ShiftRight':
        this.keyBoost = true;
        break;
      case 'Enter':
      case 'NumpadEnter':
        if (!e.repeat) this.onAction('confirm');
        break;
      case 'Escape':
      case 'KeyP':
        if (!e.repeat) this.onAction('pause');
        break;
      case 'KeyR':
        if (!e.repeat) this.onAction('restart');
        break;
      case 'KeyM':
        if (!e.repeat) this.onAction('mute');
        break;
      default:
        return;
    }
    e.preventDefault();
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    switch (e.code) {
      case 'ArrowLeft':
      case 'KeyA':
        this.left = false;
        break;
      case 'ArrowRight':
      case 'KeyD':
        this.right = false;
        break;
      case 'Space':
      case 'ArrowUp':
      case 'KeyW':
      case 'ShiftLeft':
      case 'ShiftRight':
        this.keyBoost = false;
        break;
      default:
        return;
    }
    e.preventDefault();
  };

  private onPointerDown = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    if (e.pointerType !== 'mouse') this.onTouch();
    try {
      this.el.setPointerCapture(e.pointerId);
    } catch {
      /* capture is best-effort */
    }
    if (this.steerId === null) {
      this.steerId = e.pointerId;
      this.steerOriginX = e.clientX;
      this.steerX = e.clientX;
      this.steerY = e.clientY;
      this.steerRange = clamp(window.innerWidth * 0.14, 56, 120);
      this.steerActive = true;
      this.touchSteer = 0;
    } else {
      this.boostIds.add(e.pointerId);
    }
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (e.pointerId !== this.steerId) return;
    const range = this.steerRange;
    // Floating origin: dragging past full lock keeps the stick pinned.
    if (e.clientX - this.steerOriginX > range) this.steerOriginX = e.clientX - range;
    if (e.clientX - this.steerOriginX < -range) this.steerOriginX = e.clientX + range;
    this.steerX = e.clientX;
    const v = (e.clientX - this.steerOriginX) / range;
    const dead = 0.06;
    this.touchSteer = Math.abs(v) < dead ? 0 : (v - Math.sign(v) * dead) / (1 - dead);
  };

  private onPointerUp = (e: PointerEvent): void => {
    if (e.pointerId === this.steerId) {
      this.steerId = null;
      this.touchSteer = 0;
      this.steerActive = false;
    }
    this.boostIds.delete(e.pointerId);
  };

  private onContext = (e: Event): void => {
    e.preventDefault();
  };

  private onMouseDown = (e: MouseEvent): void => {
    if (e.button === 2) this.mouseBoost = true;
  };

  private onMouseUp = (e: MouseEvent): void => {
    if (e.button === 2) this.mouseBoost = false;
  };
}
