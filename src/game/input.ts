import { emptyInput, type InputState } from './physics';

// Keyboard + gamepad. Edge-triggered buttons are latched until consumed so a
// quick tap between two frames is never lost.
const KEYS = {
  left: ['ArrowLeft', 'KeyA'],
  right: ['ArrowRight', 'KeyD'],
  up: ['ArrowUp', 'KeyW'],
  down: ['ArrowDown', 'KeyS'],
  jump: ['Space', 'KeyZ', 'KeyK'],
  shoot: ['KeyX', 'KeyJ'],
  perk: ['KeyC', 'KeyL', 'ShiftLeft', 'ShiftRight'],
};

export class Input {
  private down = new Set<string>();
  private latched = { jump: false, shoot: false, perk: false };
  private use = -1;
  private prevPad = { jump: false, shoot: false, perk: false };
  enabled = true;

  constructor() {
    window.addEventListener('keydown', (e) => {
      if (isTyping(e)) return;
      if (Object.values(KEYS).some((k) => k.includes(e.code))) e.preventDefault();
      if (e.repeat) return;
      this.press(e.code, true);
    });
    window.addEventListener('keyup', (e) => this.down.delete(e.code));
    window.addEventListener('blur', () => this.down.clear());
  }

  /** Keyboard and on-screen touch buttons both end up here. */
  press(code: string, down: boolean) {
    if (!down) {
      this.down.delete(code);
      return;
    }
    if (this.down.has(code)) return;
    this.down.add(code);
    if (KEYS.jump.includes(code)) this.latched.jump = true;
    if (KEYS.shoot.includes(code)) this.latched.shoot = true;
    if (KEYS.perk.includes(code)) this.latched.perk = true;
    if (code === 'Digit1' || code === 'KeyQ') this.use = 0;
    if (code === 'Digit2') this.use = 1;
    if (code === 'Digit3') this.use = 2;
  }

  /** Inventory slot requested since last call (1/2/3 or Q), or -1. */
  takeUse() {
    const u = this.enabled ? this.use : -1;
    this.use = -1;
    return u;
  }

  private any(codes: string[]) {
    return codes.some((c) => this.down.has(c));
  }

  read(): InputState {
    const s = emptyInput();
    if (!this.enabled) {
      this.latched = { jump: false, shoot: false, perk: false };
      return s;
    }
    s.left = this.any(KEYS.left);
    s.right = this.any(KEYS.right);
    s.up = this.any(KEYS.up);
    s.down = this.any(KEYS.down);
    s.jump = this.any(KEYS.jump);
    s.shoot = this.any(KEYS.shoot);
    s.jumpPressed = this.latched.jump;
    s.shootPressed = this.latched.shoot;
    s.perkPressed = this.latched.perk;
    this.latched = { jump: false, shoot: false, perk: false };

    const pad = navigator.getGamepads?.().find((p) => p && p.connected);
    if (pad) {
      const ax = pad.axes[0] ?? 0, ay = pad.axes[1] ?? 0;
      const b = (i: number) => !!pad.buttons[i]?.pressed;
      s.left ||= ax < -0.4 || b(14);
      s.right ||= ax > 0.4 || b(15);
      s.up ||= ay < -0.5 || b(12);
      s.down ||= ay > 0.5 || b(13);
      const jump = b(0), shoot = b(2) || b(7), perk = b(1) || b(5);
      s.jump ||= jump;
      s.shoot ||= shoot;
      s.jumpPressed ||= jump && !this.prevPad.jump;
      s.shootPressed ||= shoot && !this.prevPad.shoot;
      s.perkPressed ||= perk && !this.prevPad.perk;
      this.prevPad = { jump, shoot, perk };
    }
    return s;
  }
}

export function isTyping(e: Event) {
  const t = e.target as HTMLElement | null;
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
}
