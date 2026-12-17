// Synth Studio audio engine: one graph that runs live (AudioContext) or offline (OfflineAudioContext) for export.
import { type Song, type Track, type Clip, type DrumVoice, type Ev, type Fx, trackOn, audible, barSec, beatSec, compileEvents, lowerBound, songBeats, songSeconds } from './model';

export interface SampleData { sr: number; data: Float32Array }
export const TAIL = 2; // seconds of reverb/delay tail on exports
const mtof = (n: number) => 440 * Math.pow(2, (n - 69) / 12);
function prng(seed: number) { return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }; }

interface Strip { input: GainNode; filter: BiquadFilterNode; vol: GainNode; pan: StereoPannerNode; dsend: GainNode; rsend: GainNode }
export interface Voice { stop(at?: number): void }

export class Engine {
  ctx: BaseAudioContext; song: Song; samples: Map<string, SampleData>;
  master: GainNode; bus: GainNode; strips: Strip[] = []; noise: AudioBuffer;
  delay: DelayNode; delayFb: GainNode; reverb: ConvolverNode;
  analyser: AnalyserNode | null = null;
  only: number | null;
  private bufs = new Map<string, AudioBuffer>();
  private live = new Set<{ src: AudioScheduledSourceNode; end: number }>();
  constructor(ctx: BaseAudioContext, song: Song, samples: Map<string, SampleData>, opts: { only?: number } = {}) {
    this.ctx = ctx; this.song = song; this.samples = samples; this.only = opts.only ?? null;
    const sr = ctx.sampleRate, rand = prng(7);
    this.noise = ctx.createBuffer(1, sr, sr);
    const nd = this.noise.getChannelData(0); for (let i = 0; i < nd.length; i++) nd[i] = rand() * 2 - 1;
    this.master = ctx.createGain();
    const comp = ctx.createDynamicsCompressor();
    // a brick-wall-ish limiter so beginners' mixes don't clip
    comp.threshold.value = -3; comp.knee.value = 0; comp.ratio.value = 20; comp.attack.value = 0.001; comp.release.value = 0.12;
    this.master.connect(comp).connect(ctx.destination);
    // visualiser tap: listens after the limiter, never changes the sound or exports
    if ('createAnalyser' in ctx && !(typeof OfflineAudioContext !== 'undefined' && ctx instanceof OfflineAudioContext)) {
      this.analyser = ctx.createAnalyser(); this.analyser.fftSize = 512; this.analyser.smoothingTimeConstant = 0.8;
      comp.connect(this.analyser);
    }
    this.bus = ctx.createGain(); this.bus.connect(this.master);
    // delay (dotted eighth) and a generated plate-ish reverb
    this.delay = ctx.createDelay(2); this.delayFb = ctx.createGain(); this.delayFb.gain.value = 0.38;
    const dTone = ctx.createBiquadFilter(); dTone.type = 'lowpass'; dTone.frequency.value = 3500;
    this.delay.connect(dTone).connect(this.delayFb).connect(this.delay); dTone.connect(this.master);
    this.reverb = ctx.createConvolver();
    const len = Math.floor(sr * 2.4), ir = ctx.createBuffer(2, len, sr);
    for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < len; i++) d[i] = (rand() * 2 - 1) * Math.pow(1 - i / len, 3.2) * 0.6; }
    this.reverb.buffer = ir; this.reverb.connect(this.master);
    for (let i = 0; i < 8; i++) {
      const input = ctx.createGain(), filter = ctx.createBiquadFilter(), vol = ctx.createGain(), pan = ctx.createStereoPanner(), dsend = ctx.createGain(), rsend = ctx.createGain();
      input.connect(filter).connect(vol).connect(pan).connect(this.bus);
      pan.connect(dsend).connect(this.delay); pan.connect(rsend).connect(this.reverb);
      this.strips.push({ input, filter, vol, pan, dsend, rsend });
    }
    this.updateMix();
  }
  getFrequencyData(out: Uint8Array<ArrayBuffer>) { this.analyser?.getByteFrequencyData(out); }
  getWaveformData(out: Uint8Array<ArrayBuffer>) { this.analyser?.getByteTimeDomainData(out); }
  updateMix(song = this.song) {
    this.song = song;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(song.master, t, 0.01);
    this.delay.delayTime.setTargetAtTime(Math.min(2, beatSec(song) * 0.75), t, 0.02);
    song.tracks.forEach((tr, i) => {
      const s = this.strips[i];
      const on = this.only === null ? audible(song, i) : this.only === i;
      s.filter.type = tr.filter.type;
      s.filter.frequency.setTargetAtTime(tr.filter.cutoff, t, 0.01);
      s.filter.Q.setTargetAtTime(tr.filter.q, t, 0.01);
      s.vol.gain.setTargetAtTime(on ? tr.volume * tr.volume : 0, t, 0.01);
      s.pan.pan.setTargetAtTime(tr.pan, t, 0.01);
      s.dsend.gain.setTargetAtTime(tr.delay * 0.8, t, 0.01);
      s.rsend.gain.setTargetAtTime(tr.reverb, t, 0.01);
    });
  }
  buffer(id: string | null): AudioBuffer | null {
    if (!id) return null;
    let b = this.bufs.get(id);
    if (b) return b;
    const s = this.samples.get(id);
    if (!s || !s.data.length) return null;
    b = this.ctx.createBuffer(1, s.data.length, s.sr);
    b.getChannelData(0).set(s.data);
    this.bufs.set(id, b);
    return b;
  }
  forget(id: string) { this.bufs.delete(id); }
  sampleGain(id: string) {
    const m = this.song.samples[id];
    return m && m.normalise && m.peak > 0.0001 ? Math.min(8, 0.95 / m.peak) : 1;
  }
  private track(ti: number): Track { return this.song.tracks[ti]; }
  private keep(src: AudioScheduledSourceNode, end: number) {
    const rec = { src, end }; this.live.add(rec);
    src.onended = () => this.live.delete(rec);
  }
  /** Stop everything that is sounding or scheduled (transport stop). */
  stopAll() {
    const now = this.ctx.currentTime;
    for (const r of this.live) { try { r.src.stop(now + 0.02); } catch { /* already stopped */ } }
    this.live.clear();
    this.strips.forEach((s) => s.filter.frequency.cancelScheduledValues(0));
    this.updateMix();
  }

  /** A synth or sampler note. dur in seconds, or null for a held live note (call stop()). */
  playNote(ti: number, n: number, when: number, dur: number | null, vel = 0.8): Voice {
    const tr = this.track(ti), ctx = this.ctx;
    if (tr.kind === 'sampler') return this.playSampleNote(ti, n, when, dur, vel);
    const p = tr.synth, f = mtof(n + 12 * p.octave);
    const env = ctx.createGain(), rel = ctx.createGain(), peak = 0.28 * vel;
    env.gain.setValueAtTime(0, when);
    env.gain.linearRampToValueAtTime(peak, when + p.attack);
    env.gain.setTargetAtTime(peak * p.sustain, when + p.attack, Math.max(0.005, p.decay / 3));
    env.connect(rel).connect(this.strips[ti].input);
    const oscs: OscillatorNode[] = [];
    const add = (det: number, g: number) => { const o = ctx.createOscillator(); o.type = p.wave; o.frequency.value = f; o.detune.value = det; const gg = ctx.createGain(); gg.gain.value = g; o.connect(gg).connect(env); o.start(when); oscs.push(o); };
    if (p.detune > 0) { add(-p.detune, 0.55); add(p.detune, 0.55); } else add(0, 1);
    const release = (at: number) => {
      const t0 = Math.max(at, when + p.attack * 0.5);
      rel.gain.setValueAtTime(1, t0); rel.gain.setTargetAtTime(0, t0, Math.max(0.005, p.release / 4));
      const end = t0 + p.release * 1.6 + 0.05;
      oscs.forEach((o) => { try { o.stop(end); } catch { /* */ } this.keep(o, end); });
    };
    if (dur !== null) release(when + dur); else oscs.forEach((o) => this.keep(o, Infinity));
    return { stop: (at?: number) => release(at ?? ctx.currentTime) };
  }
  private playSampleNote(ti: number, n: number, when: number, dur: number | null, vel: number): Voice {
    const tr = this.track(ti), ctx = this.ctx, buf = this.buffer(tr.sampleId);
    if (!buf || !tr.sampleId) return { stop() {} };
    const m = this.song.samples[tr.sampleId];
    const src = ctx.createBufferSource(); src.buffer = buf;
    src.playbackRate.value = Math.pow(2, (n - tr.root) / 12);
    const g = ctx.createGain(); g.gain.value = vel * this.sampleGain(tr.sampleId);
    const rel = ctx.createGain();
    src.connect(g).connect(rel).connect(this.strips[ti].input);
    const ts = m ? m.trimStart : 0, te = m ? Math.max(ts + 0.01, m.trimEnd) : buf.duration;
    src.start(when, ts, te - ts);
    const release = (at: number) => { const t0 = Math.max(at, when + 0.005); rel.gain.setValueAtTime(1, t0); rel.gain.setTargetAtTime(0, t0, 0.03); try { src.stop(t0 + 0.2); } catch { /* */ } };
    this.keep(src, when + (te - ts));
    if (dur !== null) release(when + dur);
    return { stop: (at?: number) => release(at ?? ctx.currentTime) };
  }
  /** Synthesised drum hit (or the drum track's sample pad). */
  playDrum(ti: number, voice: DrumVoice, when: number, vel = 1) {
    const ctx = this.ctx, out = this.strips[ti].input;
    const g = ctx.createGain(); g.connect(out);
    const noise = (hp: number, type: BiquadFilterType = 'highpass', q = 0.7) => { const s = ctx.createBufferSource(); s.buffer = this.noise; const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = hp; f.Q.value = q; s.connect(f).connect(g); return s; };
    const env = (a: number, d: number) => { g.gain.setValueAtTime(0.0001, when); g.gain.linearRampToValueAtTime(a * vel, when + 0.002); g.gain.exponentialRampToValueAtTime(0.0001, when + d); return when + d + 0.02; };
    const tone = (type: OscillatorType, f0: number, f1: number, fall: number, end: number) => { const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, when); o.frequency.exponentialRampToValueAtTime(f1, when + fall); o.connect(g); o.start(when); o.stop(end); this.keep(o, end); };
    switch (voice) {
      case 'kick': { const end = env(1, 0.45); tone('sine', 160, 42, 0.13, end); break; }
      case 'snare': { const end = env(0.7, 0.2); const n = noise(1200); n.start(when); n.stop(end); this.keep(n, end); tone('triangle', 220, 160, 0.05, end); break; }
      case 'clap': {
        g.gain.setValueAtTime(0.0001, when);
        [0, 0.012, 0.024].forEach((o) => { g.gain.setValueAtTime(0.6 * vel, when + o); g.gain.exponentialRampToValueAtTime(0.08, when + o + 0.01); });
        g.gain.setValueAtTime(0.5 * vel, when + 0.035); g.gain.exponentialRampToValueAtTime(0.0001, when + 0.25);
        const n = noise(1500, 'bandpass', 1.5); n.start(when); n.stop(when + 0.28); this.keep(n, when + 0.28); break;
      }
      case 'hat': { const end = env(0.35, 0.05); const n = noise(7500); n.start(when); n.stop(end); this.keep(n, end); break; }
      case 'openhat': { const end = env(0.3, 0.32); const n = noise(7000); n.start(when); n.stop(end); this.keep(n, end); break; }
      case 'tom': { const end = env(0.8, 0.35); tone('sine', 210, 95, 0.3, end); break; }
      case 'rim': { const end = env(0.5, 0.04); tone('square', 1700, 1500, 0.03, end); const n = noise(2500, 'bandpass', 3); n.start(when); n.stop(end); this.keep(n, end); break; }
      case 'splash': {
        // bright splash cymbal ("TSSSHHHH"): stick attack, an airy noise wash with a long tail, and filtered bronze shimmer
        const end = when + 1.3, lvl = 0.33; // lvl balances the splash against the rest of the kit
        const loopNoise = (f: BiquadFilterNode, dest: AudioNode) => { const s = ctx.createBufferSource(); s.buffer = this.noise; s.loop = true; s.connect(f).connect(dest); s.start(when); s.stop(end); this.keep(s, end); };
        const filt = (type: BiquadFilterType, f: number, q: number) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b; };
        // 1. stick attack ("ts-"): crisp 7.5 kHz burst, ~25 ms
        {
          const ag = ctx.createGain(); ag.connect(g);
          ag.gain.setValueAtTime(0.0001, when); ag.gain.linearRampToValueAtTime(0.75 * lvl * vel, when + 0.0015); ag.gain.exponentialRampToValueAtTime(0.0001, when + 0.027);
          loopNoise(filt('bandpass', 7500, 1.2), ag);
        }
        // 2. splash wash ("SSHHHH"): high-passed body plus a parallel airy band, blooming fast then rolling off to ~1.15 s
        {
          const wg = ctx.createGain(); wg.connect(g);
          const hp = filt('highpass', 3400, 0.7); hp.connect(wg);
          const air = filt('bandpass', 7600, 1.1); const airG = ctx.createGain(); airG.gain.value = 0.9; air.connect(airG).connect(wg);
          const src = ctx.createBufferSource(); src.buffer = this.noise; src.loop = true; src.connect(hp); src.connect(air);
          src.start(when); src.stop(end); this.keep(src, end);
          const pk = 0.95 * lvl * vel;
          wg.gain.setValueAtTime(0.0001, when);
          wg.gain.linearRampToValueAtTime(pk, when + 0.008);
          wg.gain.setTargetAtTime(pk * 0.38, when + 0.008, 0.16);   // smooth roll-off over the first ~0.35 s
          wg.gain.setTargetAtTime(0.0001, when + 0.36, 0.2);        // natural decay out to ~1.15 s
        }
        // 3. metallic bronze shimmer: TR-808-style inharmonic squares, filtered into a bright ring (~0.75 s)
        {
          const mg = ctx.createGain(); mg.connect(g);
          const hp = filt('highpass', 4800, 0.7), bp = filt('bandpass', 8000, 1.7); hp.connect(bp).connect(mg);
          [587, 845, 1026, 1451, 1500, 2222].forEach((f, i) => {
            const o = ctx.createOscillator(); o.type = 'square'; o.frequency.value = f; o.detune.value = [0, 6, -5, 8, -7, 4][i];
            o.connect(hp); o.start(when); o.stop(end); this.keep(o, end);
          });
          mg.gain.setValueAtTime(0.0001, when);
          mg.gain.linearRampToValueAtTime(0.5 * lvl * vel, when + 0.004);
          mg.gain.exponentialRampToValueAtTime(0.18 * lvl * vel, when + 0.25);
          mg.gain.exponentialRampToValueAtTime(0.0001, when + 0.8);
        }
        break;
      }
      case 'sample': {
        const tr = this.track(ti), buf = this.buffer(tr.padSample);
        if (!buf || !tr.padSample) break;
        const m = this.song.samples[tr.padSample];
        const src = ctx.createBufferSource(); src.buffer = buf;
        g.gain.value = vel * this.sampleGain(tr.padSample);
        src.connect(g);
        const ts = m ? m.trimStart : 0, te = m ? Math.max(ts + 0.01, m.trimEnd) : buf.duration;
        src.start(when, ts, te - ts); this.keep(src, when + te - ts);
        break;
      }
    }
  }
  /** An audio clip on the timeline, optionally starting part-way in. */
  playClip(ti: number, clip: Clip, when: number, into = 0) {
    const buf = this.buffer(clip.sampleId);
    const len = clip.bars * barSec(this.song) - into;
    if (!buf || len <= 0.005) return;
    const src = this.ctx.createBufferSource(); src.buffer = buf;
    const g = this.ctx.createGain(); g.gain.value = this.sampleGain(clip.sampleId);
    g.gain.setValueAtTime(g.gain.value, when + len - 0.01); g.gain.linearRampToValueAtTime(0, when + len);
    src.connect(g).connect(this.strips[ti].input);
    const off = clip.offset + into;
    if (off >= buf.duration) return;
    src.start(when, off, Math.min(len, buf.duration - off)); this.keep(src, when + len);
  }
  /** Build-up FX: a white-noise riser, or a filter sweep opening up a track. */
  playFx(f: Fx, when: number, dur: number) {
    const ctx = this.ctx;
    if (f.kind === 'riser') {
      if (this.only !== null && this.only !== -1) return; // risers are on the mix and the FX stem (only = -1)
      const src = ctx.createBufferSource(); src.buffer = this.noise; src.loop = true;
      const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 1.8;
      bp.frequency.setValueAtTime(300, when); bp.frequency.exponentialRampToValueAtTime(9000, when + dur);
      const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, when); g.gain.exponentialRampToValueAtTime(0.22, when + dur * 0.97); g.gain.linearRampToValueAtTime(0, when + dur);
      src.connect(bp).connect(g); g.connect(this.bus); g.connect(this.reverb);
      src.start(when); src.stop(when + dur + 0.05); this.keep(src, when + dur);
    } else if (f.ti >= 0 && f.ti < 8) {
      const fq = this.strips[f.ti].filter.frequency, top = this.song.tracks[f.ti].filter.cutoff;
      fq.cancelScheduledValues(when); fq.setValueAtTime(Math.min(250, top), when); fq.exponentialRampToValueAtTime(Math.max(260, top), when + dur);
    }
  }
  /** Metronome tick, straight to the speakers (never in exports). */
  click(when: number, accent: boolean) {
    const ctx = this.ctx, o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.value = accent ? 1760 : 1175; o.type = 'square';
    g.gain.setValueAtTime(0.0001, when); g.gain.linearRampToValueAtTime(0.18, when + 0.001); g.gain.exponentialRampToValueAtTime(0.0001, when + 0.05);
    o.connect(g).connect(ctx.destination); o.start(when); o.stop(when + 0.06); this.keep(o, when + 0.06);
  }
}

/** Schedule everything in song beats [s, e). toCtx maps a song beat to context time. jump = playback starts or wraps here (start clips part-way). */
export function scheduleSegment(eng: Engine, song: Song, evs: Ev[], s: number, e: number, toCtx: (beat: number) => number, jump: boolean, metronome = false) {
  const bs = beatSec(song), bpb = song.beatsPerBar;
  for (let i = lowerBound(evs, s); i < evs.length && evs[i].t < e - 1e-9; i++) {
    const ev = evs[i];
    if (ev.kind === 'drum') eng.playDrum(ev.ti, ev.voice!, toCtx(ev.t), ev.v);
    else eng.playNote(ev.ti, ev.n, toCtx(ev.t), ev.d * bs, ev.v);
  }
  for (const f of song.fx ?? []) { const fs = f.bar * bpb; if (fs >= s - 1e-9 && fs < e - 1e-9) eng.playFx(f, toCtx(fs), f.bars * bpb * bs); }
  song.tracks.forEach((tr, ti) => {
    for (const c of tr.clips) {
      if (!trackOn(song, ti, c.bar)) continue;
      const cs = c.bar * bpb, ce = cs + c.bars * bpb;
      if (cs >= s - 1e-9 && cs < e - 1e-9) eng.playClip(ti, c, toCtx(cs), 0);
      else if (jump && cs < s && ce > s + 1e-6) eng.playClip(ti, c, toCtx(s), (s - cs) * bs);
    }
  });
  if (metronome) for (let b = Math.ceil(s - 1e-9); b < e - 1e-9; b++) eng.click(toCtx(b), b % bpb === 0);
}

/** Live transport: lookahead scheduler on the AudioContext clock. */
export class Transport {
  playing = false; startCtx = 0; startBeat = 0; nextLin = 0; countIn = 0;
  private timer = 0; evs: Ev[] = [];
  onEnd: () => void = () => {};
  constructor(public eng: Engine, public getSong: () => Song) {}
  get song() { return this.getSong(); }
  bounds() { const s = this.song; return s.loop.on ? { a: s.loop.start * s.beatsPerBar, b: s.loop.end * s.beatsPerBar, loop: true } : { a: 0, b: songBeats(s), loop: false }; }
  /** Linear beats since the start -> song beat (loops wrap). */
  pos(lin: number) {
    const { a, b, loop } = this.bounds(); let p = this.startBeat + lin;
    if (loop && p >= b - 1e-9) p = a + ((p - b) % (b - a));
    return p;
  }
  linAt(ctxTime: number) { return (ctxTime - this.startCtx) / beatSec(this.song); }
  /** Song beat being heard at a context time (negative during the count-in). */
  beatAt(ctxTime: number) { const l = this.linAt(ctxTime); return l < 0 ? l : this.pos(l); }
  start(fromBeat: number, countInBars: number) {
    const s = this.song, { a, b, loop } = this.bounds();
    if (loop && (fromBeat < a || fromBeat >= b)) fromBeat = a;
    if (!loop && fromBeat >= b) fromBeat = 0;
    this.startBeat = fromBeat; this.evs = compileEvents(s);
    this.countIn = countInBars * s.beatsPerBar;
    this.startCtx = this.eng.ctx.currentTime + 0.06 + this.countIn * beatSec(s);
    this.nextLin = -this.countIn; this.playing = true;
    this.tick();
    this.timer = setInterval(() => this.tick(), 25) as unknown as number;
  }
  /** Song changed while playing: pick up the new notes from the next window. */
  refresh() { if (this.playing) this.evs = compileEvents(this.song); }
  stop() { clearInterval(this.timer); this.playing = false; this.eng.stopAll(); }
  tick() {
    if (!this.playing) return;
    const s = this.song, bs = beatSec(s), { a, b, loop } = this.bounds();
    const horizon = this.linAt(this.eng.ctx.currentTime + 0.12);
    const toLinCtx = (lin: number) => this.startCtx + lin * bs;
    // count-in clicks
    while (this.nextLin < 0 && this.nextLin < horizon) {
      const beat = Math.round(this.nextLin + this.countIn);
      this.eng.click(toLinCtx(this.nextLin), beat % s.beatsPerBar === 0);
      this.nextLin += 1;
      if (this.nextLin > -1e-9) this.nextLin = 0;
    }
    let guard = 0;
    while (this.nextLin >= 0 && this.nextLin < horizon && guard++ < 16) {
      const lin = this.nextLin, p = this.pos(lin);
      if (!loop && p >= b - 1e-9) { if (this.eng.ctx.currentTime >= toLinCtx(lin)) { this.stop(); this.onEnd(); } return; }
      const room = b - p;
      const len = Math.min(horizon - lin, room);
      const wrapped = loop && lin > 0 && Math.abs(p - a) < 1e-6;
      if (wrapped) this.evs = compileEvents(s); // takes recorded on the last pass join in
      scheduleSegment(this.eng, s, this.evs, p, p + len, (x) => toLinCtx(lin + (x - p)), lin === 0 || wrapped, s.metronome);
      this.nextLin = lin + len;
      if (room - len < 1e-9 && loop) this.nextLin = lin + room; // exactly at the loop end: next pass starts at a
    }
  }
}

/** Render the whole song (or one track as a stem) offline. Every render is the same length. */
export async function renderSong(song: Song, samples: Map<string, SampleData>, only: number | null = null, sampleRate = 44100): Promise<AudioBuffer> {
  const length = Math.ceil((songSeconds(song) + TAIL) * sampleRate);
  const Ctx = (globalThis as unknown as { OfflineAudioContext: typeof OfflineAudioContext; webkitOfflineAudioContext?: typeof OfflineAudioContext }).OfflineAudioContext
    ?? (globalThis as unknown as { webkitOfflineAudioContext: typeof OfflineAudioContext }).webkitOfflineAudioContext;
  const ctx = new Ctx(2, length, sampleRate);
  const eng = new Engine(ctx, song, samples, only === null ? {} : { only });
  const bs = beatSec(song);
  scheduleSegment(eng, song, compileEvents(song).filter((e) => only === null || e.ti === only), 0, songBeats(song), (b) => b * bs, true);
  return await ctx.startRendering();
}
