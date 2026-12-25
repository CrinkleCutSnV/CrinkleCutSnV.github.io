// Lightweight Web Audio rally synth:
// RPM-pitched boxer/rally engine, gravel slide noise, jump landing thump, countdown beeps & lap chime.

import type { CarState } from './physics';

export class RallyAudio {
  private pitchScale = 1;

  /** The FWD Hatch has a perkier, higher-revving engine note. */
  setCarKind(kind: 'awd' | 'hatch'): void {
    this.pitchScale = kind === 'hatch' ? 1.24 : 1;
  }
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private engineOsc1: OscillatorNode | null = null;
  private engineOsc2: OscillatorNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;
  private gravelGain: GainNode | null = null;
  private gravelFilter: BiquadFilterNode | null = null;
  private muted = false;
  private unlocked = false;

  get isMuted(): boolean {
    return this.muted;
  }

  unlock(): void {
    if (this.unlocked) {
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return;
    }
    try {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.28;
      master.connect(ctx.destination);
      this.masterGain = master;

      // Engine: dual detuned sawtooth/triangle through warm lowpass filter (classic rally boxer burble)
      const osc1 = ctx.createOscillator();
      osc1.type = 'sawtooth';
      osc1.frequency.value = 55;

      const osc2 = ctx.createOscillator();
      osc2.type = 'triangle';
      osc2.frequency.value = 110;

      const engFilter = ctx.createBiquadFilter();
      engFilter.type = 'lowpass';
      engFilter.frequency.value = 340;
      engFilter.Q.value = 2.2;

      const engGain = ctx.createGain();
      engGain.gain.value = 0.0;

      osc1.connect(engFilter);
      osc2.connect(engFilter);
      engFilter.connect(engGain);
      engGain.connect(master);

      osc1.start();
      osc2.start();

      this.engineOsc1 = osc1;
      this.engineOsc2 = osc2;
      this.engineFilter = engFilter;
      this.engineGain = engGain;

      // Gravel noise loop (bandpass-filtered white noise)
      const bufLen = ctx.sampleRate * 2;
      const noiseBuf = ctx.createBuffer(1, bufLen, ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < bufLen; i++) {
        data[i] = (Math.random() * 2 - 1) * 0.6;
      }
      const noiseSrc = ctx.createBufferSource();
      noiseSrc.buffer = noiseBuf;
      noiseSrc.loop = true;

      const gravFilter = ctx.createBiquadFilter();
      gravFilter.type = 'bandpass';
      gravFilter.frequency.value = 1200;
      gravFilter.Q.value = 0.9;

      const gravGain = ctx.createGain();
      gravGain.gain.value = 0;

      noiseSrc.connect(gravFilter);
      gravFilter.connect(gravGain);
      gravGain.connect(master);
      noiseSrc.start();

      this.gravelFilter = gravFilter;
      this.gravelGain = gravGain;
      this.unlocked = true;

      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
    } catch {
      // Never break gameplay if audio fails
    }
  }

  setMuted(m: boolean): void {
    this.muted = m;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(m ? 0 : 0.28, this.ctx.currentTime, 0.03);
    }
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  update(car: CarState, throttle: number): void {
    if (!this.unlocked || !this.ctx || !this.engineOsc1 || !this.engineOsc2 || !this.engineFilter || !this.engineGain || !this.gravelGain || !this.gravelFilter) {
      return;
    }
    const now = this.ctx.currentTime;
    const rpmNorm = Math.max(0, Math.min(1, (car.rpm - 1200) / 6400));
    const baseFreq = (46 + rpmNorm * 138) * this.pitchScale;
    this.engineOsc1.frequency.setTargetAtTime(baseFreq, now, 0.04);
    this.engineOsc2.frequency.setTargetAtTime(baseFreq * 1.98, now, 0.04);
    this.engineFilter.frequency.setTargetAtTime(260 + rpmNorm * 820 + throttle * 240, now, 0.05);
    this.engineGain.gain.setTargetAtTime(0.14 + throttle * 0.14 + rpmNorm * 0.06, now, 0.05);

    // Gravel spray / slide hiss
    const gravAmt = car.airborne ? 0 : Math.min(1, car.dustIntensity * (car.handbraking ? 1.25 : 0.85));
    this.gravelGain.gain.setTargetAtTime(gravAmt * 0.22, now, 0.05);
    this.gravelFilter.frequency.setTargetAtTime(900 + Math.min(1, car.speedKmh / 165) * 1400, now, 0.06);

    if (car.justLanded > 0.15) {
      this.playThump(car.justLanded);
    }
    if (car.justHit > 0.2) {
      this.playThump(Math.min(1, car.justHit));
    }
  }

  playBeep(high = false): void {
    if (!this.unlocked || !this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = high ? 880 : 440;
    g.gain.setValueAtTime(0.28, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + (high ? 0.26 : 0.14));
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + (high ? 0.28 : 0.16));
  }

  playLapChime(): void {
    if (!this.unlocked || !this.ctx || !this.masterGain || this.muted) return;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, i) => {
      if (!this.ctx || !this.masterGain) return;
      const t = this.ctx.currentTime + i * 0.075;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = freq;
      g.gain.setValueAtTime(0.24, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.26);
    });
  }

  private playThump(strength: number): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(115, now);
    osc.frequency.exponentialRampToValueAtTime(36, now + 0.14);
    g.gain.setValueAtTime(Math.min(0.48, strength * 0.45), now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.19);
  }
}
