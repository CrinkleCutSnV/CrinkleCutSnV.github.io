// Portrait phone-first dual-thumb slide controls + desktop keyboard controls.
// Left pad: slide UP = accelerate, slide STRAIGHT DOWN = brake (reverse when stopped),
//           slide DOWN-RIGHT at an angle into the marked HB notch = handbrake!
// Right pad: slide LEFT / RIGHT = proportional steering.
// Multi-touch PointerEvents track left & right pointerId independently so both thumbs work together.

import type { ControlInput } from './physics';

export interface PadElements {
  leftPad: HTMLElement;
  leftPuck: HTMLElement;
  leftHbZone: HTMLElement;
  rightPad: HTMLElement;
  rightPuck: HTMLElement;
}

export interface ControlCallbacks {
  onFirstInteraction?: () => void;
  onCameraToggle?: () => void;
  onReset?: () => void;
  onMuteToggle?: () => void;
}

/** Pure mapping from normalised left-pad vector (nx, ny in [-1, 1], +ny = down, +nx = right) to pedals. */
export function interpretLeftPad(nx: number, ny: number): { throttle: number; brake: number; handbrake: boolean } {
  const deadzone = 0.08;
  if (ny < -deadzone) {
    const t = Math.min(1, (-ny - deadzone) / (1 - deadzone));
    return { throttle: t, brake: 0, handbrake: false };
  }
  if (ny > deadzone) {
    const downMag = Math.min(1, (ny - deadzone) / (1 - deadzone));
    // Angle from straight down (+y axis) toward right (+x axis)
    const angleRad = Math.atan2(nx, ny);
    const angleDeg = (angleRad * 180) / Math.PI;
    // Angled down-right (> 22° right of straight down, and meaningful pull) engages Handbrake!
    if (angleDeg > 22 && downMag > 0.22 && nx > 0.2) {
      return { throttle: 0, brake: 0, handbrake: true };
    }
    return { throttle: 0, brake: downMag, handbrake: false };
  }
  return { throttle: 0, brake: 0, handbrake: false };
}

/** Pure mapping from normalised right-pad x (nx in [-1, 1]) to steering (-1 left .. +1 right). */
export function interpretRightPad(nx: number): number {
  const deadzone = 0.05;
  if (Math.abs(nx) <= deadzone) return 0;
  const sign = Math.sign(nx);
  const mag = Math.min(1, (Math.abs(nx) - deadzone) / (1 - deadzone));
  // Subtle non-linear curve gives fine control on straights + full lock at edges
  return sign * (0.65 * mag + 0.35 * mag * mag);
}

export class RallyControls {
  private leftPointerId: number | null = null;
  private rightPointerId: number | null = null;
  private leftNormX = 0;
  private leftNormY = 0;
  private rightNormX = 0;

  private keys = new Set<string>();
  private keySteer = 0;
  private overrideInput: Partial<ControlInput> | null = null;

  constructor(
    private els: PadElements,
    private cbs: ControlCallbacks = {}
  ) {
    this.bindLeftPad();
    this.bindRightPad();
    this.bindKeyboard();
  }

  private notifyInteract(): void {
    this.cbs.onFirstInteraction?.();
  }

  private updateLeftFromClient(clientX: number, clientY: number): void {
    const rect = this.els.leftPad.getBoundingClientRect();
    const cx = rect.left + rect.width * 0.42; // centre of vertical throttle/brake spine
    const cy = rect.top + rect.height * 0.5;
    const maxY = Math.max(24, rect.height * 0.38);
    const maxX = Math.max(24, rect.width * 0.42);

    const nx = Math.max(-0.5, Math.min(1.0, (clientX - cx) / maxX));
    const ny = Math.max(-1.0, Math.min(1.0, (clientY - cy) / maxY));
    this.leftNormX = nx;
    this.leftNormY = ny;
    this.renderLeftVisuals();
  }

  private renderLeftVisuals(): void {
    const parsed = interpretLeftPad(this.leftNormX, this.leftNormY);
    const rect = this.els.leftPad.getBoundingClientRect();
    const maxY = rect.height * 0.34;
    const maxX = rect.width * 0.34;

    // Guide puck smoothly along either the vertical slot or into the angled HB notch
    let px = 0;
    let py = this.leftNormY * maxY;
    if (parsed.handbrake) {
      px = Math.max(0.35, this.leftNormX) * maxX;
      py = Math.max(0.42, this.leftNormY) * maxY;
    } else if (this.leftNormY > 0.1 && this.leftNormX > 0.1) {
      px = this.leftNormX * maxX * 0.65;
    }

    this.els.leftPuck.style.transform = `translate(${px.toFixed(1)}px, ${py.toFixed(1)}px)`;
    this.els.leftPad.classList.toggle('is-active', this.leftPointerId !== null);
    this.els.leftPad.classList.toggle('is-gas', parsed.throttle > 0.05);
    this.els.leftPad.classList.toggle('is-brake', parsed.brake > 0.05);
    this.els.leftPad.classList.toggle('is-hb', parsed.handbrake);
    this.els.leftHbZone.classList.toggle('is-engaged', parsed.handbrake);
  }

  private updateRightFromClient(clientX: number): void {
    const rect = this.els.rightPad.getBoundingClientRect();
    const cx = rect.left + rect.width * 0.5;
    const maxX = Math.max(24, rect.width * 0.38);
    this.rightNormX = Math.max(-1, Math.min(1, (clientX - cx) / maxX));
    this.renderRightVisuals();
  }

  private renderRightVisuals(): void {
    const rect = this.els.rightPad.getBoundingClientRect();
    const maxX = rect.width * 0.34;
    const px = this.rightNormX * maxX;
    this.els.rightPuck.style.transform = `translate(${px.toFixed(1)}px, 0px)`;
    this.els.rightPad.classList.toggle('is-active', this.rightPointerId !== null);
  }

  private bindLeftPad(): void {
    const pad = this.els.leftPad;
    pad.addEventListener('pointerdown', (e) => {
      if (this.leftPointerId !== null) return;
      e.preventDefault();
      this.notifyInteract();
      this.leftPointerId = e.pointerId;
      try { pad.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      this.updateLeftFromClient(e.clientX, e.clientY);
    });
    pad.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.leftPointerId) return;
      e.preventDefault();
      this.updateLeftFromClient(e.clientX, e.clientY);
    });
    const release = (e: PointerEvent) => {
      if (e.pointerId !== this.leftPointerId) return;
      this.leftPointerId = null;
      this.leftNormX = 0;
      this.leftNormY = 0;
      this.renderLeftVisuals();
    };
    pad.addEventListener('pointerup', release);
    pad.addEventListener('pointercancel', release);
    pad.addEventListener('lostpointercapture', release);
  }

  private bindRightPad(): void {
    const pad = this.els.rightPad;
    pad.addEventListener('pointerdown', (e) => {
      if (this.rightPointerId !== null) return;
      e.preventDefault();
      this.notifyInteract();
      this.rightPointerId = e.pointerId;
      try { pad.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      this.updateRightFromClient(e.clientX);
    });
    pad.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.rightPointerId) return;
      e.preventDefault();
      this.updateRightFromClient(e.clientX);
    });
    const release = (e: PointerEvent) => {
      if (e.pointerId !== this.rightPointerId) return;
      this.rightPointerId = null;
      this.rightNormX = 0;
      this.renderRightVisuals();
    };
    pad.addEventListener('pointerup', release);
    pad.addEventListener('pointercancel', release);
    pad.addEventListener('lostpointercapture', release);
  }

  private bindKeyboard(): void {
    window.addEventListener('keydown', (e) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
        e.preventDefault();
      }
      this.notifyInteract();
      if (!e.repeat) {
        if (e.code === 'KeyC') this.cbs.onCameraToggle?.();
        if (e.code === 'KeyR') this.cbs.onReset?.();
        if (e.code === 'KeyM') this.cbs.onMuteToggle?.();
      }
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });
    window.addEventListener('blur', () => {
      this.keys.clear();
    });
  }

  /** Programmatic test helper for automated verification. */
  setTestPad(side: 'left' | 'right', nx: number, ny = 0): void {
    if (side === 'left') {
      this.leftNormX = nx;
      this.leftNormY = ny;
      this.leftPointerId = nx === 0 && ny === 0 ? null : 999;
      this.renderLeftVisuals();
    } else {
      this.rightNormX = nx;
      this.rightPointerId = nx === 0 ? null : 998;
      this.renderRightVisuals();
    }
  }

  setOverride(input: Partial<ControlInput> | null): void {
    this.overrideInput = input;
  }

  sample(dt: number): ControlInput {
    const padLeft = interpretLeftPad(this.leftNormX, this.leftNormY);
    const padSteer = interpretRightPad(this.rightNormX);

    const kGas = this.keys.has('ArrowUp') || this.keys.has('KeyW') ? 1 : 0;
    const kBrake = this.keys.has('ArrowDown') || this.keys.has('KeyS') ? 1 : 0;
    const kHb = this.keys.has('Space');
    const kSteerTarget =
      (this.keys.has('ArrowRight') || this.keys.has('KeyD') ? 1 : 0) -
      (this.keys.has('ArrowLeft') || this.keys.has('KeyA') ? 1 : 0);

    // Smooth keyboard steering slightly so desktop feels great too
    this.keySteer += (kSteerTarget - this.keySteer) * Math.min(1, dt * 11);
    if (Math.abs(this.keySteer) < 0.01 && kSteerTarget === 0) this.keySteer = 0;

    const throttle = Math.max(padLeft.throttle, kGas);
    const brake = Math.max(padLeft.brake, kBrake);
    const handbrake = padLeft.handbrake || kHb;
    const steer = Math.abs(padSteer) > 0.01 ? padSteer : this.keySteer;

    if (this.overrideInput) {
      return {
        throttle: this.overrideInput.throttle ?? throttle,
        brake: this.overrideInput.brake ?? brake,
        steer: this.overrideInput.steer ?? steer,
        handbrake: this.overrideInput.handbrake ?? handbrake,
      };
    }

    return { throttle, brake, steer, handbrake };
  }
}
