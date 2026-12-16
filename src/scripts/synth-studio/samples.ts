// Synth Studio samples: IndexedDB storage, file decoding, trimming/normalising and microphone capture.
import type { SampleData } from './engine';

const DB = 'crinklecut-synth-studio', STORE = 'samples';
let dbp: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  return dbp;
}
function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return db().then((d) => new Promise<T>((res, rej) => { const r = fn(d.transaction(STORE, mode).objectStore(STORE)); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }));
}
export const putSample = (id: string, s: SampleData) => tx('readwrite', (st) => st.put({ sr: s.sr, data: s.data }, id));
export const getSample = (id: string) => tx<SampleData | undefined>('readonly', (st) => st.get(id) as IDBRequest<SampleData | undefined>);
export const deleteSample = (id: string) => tx('readwrite', (st) => st.delete(id));

/** Decode an audio file to mono (works with the callback-only decodeAudioData on older Safari). */
export function decodeToMono(ctx: BaseAudioContext, bytes: ArrayBuffer): Promise<SampleData> {
  return new Promise((res, rej) => {
    const done = (b: AudioBuffer) => {
      const d = new Float32Array(b.length);
      for (let c = 0; c < b.numberOfChannels; c++) { const x = b.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] += x[i] / b.numberOfChannels; }
      res({ sr: b.sampleRate, data: d });
    };
    const p = ctx.decodeAudioData(bytes, done, (e) => rej(e ?? new Error('Could not decode that audio file')));
    if (p && typeof p.catch === 'function') p.catch(rej);
  });
}
export function peakOf(d: Float32Array, sr: number, t0 = 0, t1 = Infinity) {
  let p = 0; const a = Math.max(0, Math.floor(t0 * sr)), b = Math.min(d.length, Math.ceil(t1 * sr));
  for (let i = a; i < b; i++) { const v = Math.abs(d[i]); if (v > p) p = v; }
  return p;
}
/** Find where the sound actually starts/ends (for a sensible default trim on one-shots). */
export function autoTrim(d: Float32Array, sr: number, thresh = 0.02) {
  const pk = peakOf(d, sr) || 1, th = pk * thresh;
  let a = 0, b = d.length - 1;
  while (a < b && Math.abs(d[a]) < th) a++;
  while (b > a && Math.abs(d[b]) < th) b--;
  return { start: Math.max(0, (a - sr * 0.005) / sr), end: Math.min(d.length / sr, (b + sr * 0.05) / sr) };
}

export type MicError = 'unsupported' | 'denied' | 'nodevice' | 'other';
export function micErrorText(e: MicError) {
  return e === 'unsupported' ? 'This browser can’t record from the microphone here (it needs a secure https page). You can still load an audio file.'
    : e === 'denied' ? 'Microphone access was blocked. To allow it on iPhone: Settings › Apps › Safari › Microphone (or tap “aA” › Website Settings). Or load an audio file instead.'
    : e === 'nodevice' ? 'No microphone was found. You can load an audio file instead.'
    : 'The microphone couldn’t start. Try again, or load an audio file instead.';
}

/** Microphone capture into memory. Each sample index maps back to context time via startCtx. */
export class MicCapture {
  stream: MediaStream | null = null; chunks: Float32Array[] = []; startCtx = -1; total = 0;
  private src: MediaStreamAudioSourceNode | null = null; private proc: ScriptProcessorNode | null = null; private sink: GainNode | null = null;
  constructor(public ctx: AudioContext) {}
  async open(): Promise<MicError | null> {
    if (!navigator.mediaDevices?.getUserMedia) return 'unsupported';
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    } catch (e) {
      const n = (e as DOMException)?.name;
      return n === 'NotAllowedError' || n === 'SecurityError' ? 'denied' : n === 'NotFoundError' || n === 'OverconstrainedError' ? 'nodevice' : 'other';
    }
    return null;
  }
  begin() {
    if (!this.stream) return;
    const ctx = this.ctx;
    this.src = ctx.createMediaStreamSource(this.stream);
    this.proc = ctx.createScriptProcessor(2048, 1, 1);
    this.sink = ctx.createGain(); this.sink.gain.value = 0;
    this.chunks = []; this.total = 0; this.startCtx = -1;
    this.proc.onaudioprocess = (e) => {
      const d = e.inputBuffer.getChannelData(0);
      if (this.startCtx < 0) this.startCtx = ctx.currentTime - d.length / ctx.sampleRate;
      this.chunks.push(new Float32Array(d)); this.total += d.length;
    };
    this.src.connect(this.proc).connect(this.sink).connect(ctx.destination);
  }
  end(): Float32Array {
    this.proc?.disconnect(); this.src?.disconnect(); this.sink?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    const out = new Float32Array(this.total); let o = 0;
    for (const c of this.chunks) { out.set(c, o); o += c.length; }
    this.chunks = []; this.stream = null;
    return out;
  }
}
/** Rough round-trip latency (what you hear vs. when you play/sing), from what the browser reports. */
export function ioLatency(ctx: AudioContext) {
  const l = (ctx.outputLatency || 0) + (ctx.baseLatency || 0);
  return Math.min(0.35, Math.max(0, l));
}
