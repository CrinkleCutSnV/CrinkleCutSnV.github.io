// Synth Studio file formats: WAV, ZIP (stored) and Standard MIDI File. Pure TypeScript (no DOM).
import { type Song, PRESETS, compileEvents, songBeats } from './model';

/** 16-bit PCM WAV from planar float channels. */
export function encodeWav(channels: Float32Array[], sampleRate: number): Uint8Array {
  const nc = channels.length, len = channels[0]?.length ?? 0;
  const dataBytes = len * nc * 2;
  const buf = new ArrayBuffer(44 + dataBytes);
  const dv = new DataView(buf);
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); dv.setUint32(4, 36 + dataBytes, true); str(8, 'WAVE');
  str(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, nc, true);
  dv.setUint32(24, sampleRate, true); dv.setUint32(28, sampleRate * nc * 2, true); dv.setUint16(32, nc * 2, true); dv.setUint16(34, 16, true);
  str(36, 'data'); dv.setUint32(40, dataBytes, true);
  let o = 44;
  for (let i = 0; i < len; i++) for (let c = 0; c < nc; c++) {
    const x = Math.max(-1, Math.min(1, channels[c][i]));
    dv.setInt16(o, x < 0 ? Math.round(x * 0x8000) : Math.round(x * 0x7fff), true); o += 2;
  }
  return new Uint8Array(buf);
}
/** Read a 16-bit PCM WAV back (used by checks). */
export function decodeWav16(bytes: Uint8Array) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (o: number) => String.fromCharCode(bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]);
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('not a WAV');
  let o = 12, sr = 0, nc = 0, bits = 0, data: [number, number] | null = null;
  while (o + 8 <= bytes.length) {
    const id = tag(o), size = dv.getUint32(o + 4, true);
    if (id === 'fmt ') { nc = dv.getUint16(o + 10, true); sr = dv.getUint32(o + 12, true); bits = dv.getUint16(o + 22, true); }
    if (id === 'data') { data = [o + 8, size]; break; }
    o += 8 + size + (size & 1);
  }
  if (!data || bits !== 16) throw new Error('unsupported WAV');
  const frames = Math.floor(data[1] / (2 * nc));
  const ch = Array.from({ length: nc }, () => new Float32Array(frames));
  for (let i = 0; i < frames; i++) for (let c = 0; c < nc; c++) ch[c][i] = dv.getInt16(data[0] + (i * nc + c) * 2, true) / 32768;
  return { sampleRate: sr, channels: ch, frames };
}

// ---------- ZIP (stored, no compression) ----------
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export function crc32(d: Uint8Array) { let c = 0xffffffff; for (let i = 0; i < d.length; i++) c = CRC[(c ^ d[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
export function makeZip(files: { name: string; data: Uint8Array }[]): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [], central: Uint8Array[] = [];
  let offset = 0;
  const time = (12 << 11), date = ((2026 - 1980) << 9) | (12 << 5) | 1;
  for (const f of files) {
    const name = enc.encode(f.name), crc = crc32(f.data), size = f.data.length;
    const lh = new Uint8Array(30 + name.length), l = new DataView(lh.buffer);
    l.setUint32(0, 0x04034b50, true); l.setUint16(4, 20, true); l.setUint16(6, 0x0800, true); l.setUint16(8, 0, true);
    l.setUint16(10, time, true); l.setUint16(12, date, true); l.setUint32(14, crc, true); l.setUint32(18, size, true); l.setUint32(22, size, true);
    l.setUint16(26, name.length, true); l.setUint16(28, 0, true); lh.set(name, 30);
    const ch = new Uint8Array(46 + name.length), c = new DataView(ch.buffer);
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
    c.setUint16(12, time, true); c.setUint16(14, date, true); c.setUint32(16, crc, true); c.setUint32(20, size, true); c.setUint32(24, size, true);
    c.setUint16(28, name.length, true); c.setUint32(42, offset, true); ch.set(name, 46);
    parts.push(lh, f.data); central.push(ch);
    offset += lh.length + size;
  }
  const cdSize = central.reduce((a, b) => a + b.length, 0);
  const end = new Uint8Array(22), e = new DataView(end.buffer);
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, cdSize, true); e.setUint32(16, offset, true);
  const all = [...parts, ...central, end];
  const out = new Uint8Array(all.reduce((a, b) => a + b.length, 0));
  let o = 0; for (const p of all) { out.set(p, o); o += p.length; }
  return out;
}
/** List the files in a stored ZIP (used by checks). */
export function readZip(z: Uint8Array) {
  const dv = new DataView(z.buffer, z.byteOffset, z.byteLength), dec = new TextDecoder();
  const out: { name: string; data: Uint8Array; crcOk: boolean }[] = [];
  let o = 0;
  while (o + 30 <= z.length && dv.getUint32(o, true) === 0x04034b50) {
    const crc = dv.getUint32(o + 14, true), size = dv.getUint32(o + 18, true), nl = dv.getUint16(o + 26, true), xl = dv.getUint16(o + 28, true);
    const name = dec.decode(z.subarray(o + 30, o + 30 + nl)), data = z.subarray(o + 30 + nl + xl, o + 30 + nl + xl + size);
    out.push({ name, data, crcOk: crc32(data) === crc });
    o += 30 + nl + xl + size;
  }
  return out;
}

// ---------- Standard MIDI File (type 1) ----------
export const PPQ = 480;
function vlq(n: number) { const b = [n & 0x7f]; while ((n >>= 7)) b.unshift((n & 0x7f) | 0x80); return b; }
function chunk(id: string, body: number[]) { const l = body.length; return [...id].map((c) => c.charCodeAt(0)).concat([(l >>> 24) & 255, (l >>> 16) & 255, (l >>> 8) & 255, l & 255], body); }
function textMeta(type: number, s: string) { const b = Array.from(new TextEncoder().encode(s)); return [0xff, type, ...vlq(b.length), ...b]; }
/** One MIDI track per synth/sampler/drum track with notes; drums on channel 10 with GM drum notes. */
export function writeMidi(song: Song): Uint8Array {
  const tracks: number[][] = [];
  const us = Math.round(60000000 / song.bpm);
  tracks.push([0, ...textMeta(0x03, song.name || 'Synth Studio'), 0, 0xff, 0x51, 3, (us >> 16) & 255, (us >> 8) & 255, us & 255,
    0, 0xff, 0x58, 4, song.beatsPerBar, 2, 24, 8, 0, 0xff, 0x2f, 0]);
  const evs = compileEvents(song), end = songBeats(song);
  let ch = 0;
  song.tracks.forEach((tr, ti) => {
    const mine = evs.filter((e) => e.ti === ti);
    if (!mine.length) return;
    const drums = tr.kind === 'drums';
    const channel = drums ? 9 : ch;
    if (!drums) { ch++; if (ch === 9) ch++; if (ch > 15) ch = 15; }
    const raw: { tick: number; bytes: number[]; off: boolean }[] = [];
    for (const e of mine) {
      const on = Math.round(e.t * PPQ), off = Math.max(on + 1, Math.round(Math.min(end, e.t + e.d) * PPQ) - (drums ? 0 : 1));
      const note = Math.max(0, Math.min(127, Math.round(e.n))), vel = Math.max(1, Math.min(127, Math.round(e.v * 110)));
      raw.push({ tick: on, bytes: [0x90 | channel, note, vel], off: false }, { tick: off, bytes: [0x80 | channel, note, 0], off: true });
    }
    raw.sort((a, b) => a.tick - b.tick || Number(b.off) - Number(a.off));
    const body: number[] = [0, ...textMeta(0x03, tr.name)];
    if (!drums) body.push(0, 0xc0 | channel, PRESETS[tr.synth.preset]?.gm ?? 0);
    let last = 0;
    for (const r of raw) { body.push(...vlq(r.tick - last), ...r.bytes); last = r.tick; }
    body.push(0, 0xff, 0x2f, 0);
    tracks.push(body);
  });
  const header = chunk('MThd', [0, 1, 0, tracks.length, (PPQ >> 8) & 255, PPQ & 255]);
  return new Uint8Array([...header, ...tracks.flatMap((t) => chunk('MTrk', t))]);
}
/** Minimal SMF reader (used by checks): format, tracks, PPQ, tempo and note-on count. */
export function readMidi(b: Uint8Array) {
  const s = (o: number) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
  const u32 = (o: number) => (b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3];
  if (s(0) !== 'MThd') throw new Error('not MIDI');
  const format = (b[8] << 8) | b[9], ntrks = (b[10] << 8) | b[11], ppq = (b[12] << 8) | b[13];
  let o = 14, noteOns = 0, tempo = 0, drumNotes = 0; const names: string[] = [];
  for (let t = 0; t < ntrks; t++) {
    if (s(o) !== 'MTrk') throw new Error('bad track');
    const len = u32(o + 4), endT = o + 8 + len; let p = o + 8, status = 0;
    while (p < endT) {
      while (b[p++] & 0x80); // delta
      let st = b[p];
      if (st & 0x80) p++; else st = status;
      if (st === 0xff) { const type = b[p++]; let l = 0, c; do { c = b[p++]; l = (l << 7) | (c & 0x7f); } while (c & 0x80);
        if (type === 0x51) tempo = (b[p] << 16) | (b[p + 1] << 8) | b[p + 2];
        if (type === 0x03) names.push(new TextDecoder().decode(b.subarray(p, p + l)));
        p += l; continue; }
      status = st; const hi = st & 0xf0;
      if (hi === 0x90) { if (b[p + 1] > 0) { noteOns++; if ((st & 15) === 9) drumNotes++; } p += 2; }
      else if (hi === 0xc0 || hi === 0xd0) p += 1; else p += 2;
    }
    o = endT;
  }
  return { format, ntrks, ppq, bpm: tempo ? 60000000 / tempo : 0, noteOns, drumNotes, names };
}

// ---------- base64 PCM (project files) ----------
export function floatToB64(d: Float32Array) {
  const i16 = new Int16Array(d.length); for (let i = 0; i < d.length; i++) i16[i] = Math.max(-32768, Math.min(32767, Math.round(d[i] * 32767)));
  const u8 = new Uint8Array(i16.buffer); let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(s);
}
export function b64ToFloat(b64: string) {
  const s = atob(b64), u8 = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i);
  const i16 = new Int16Array(u8.buffer, 0, u8.length >> 1), f = new Float32Array(i16.length); for (let i = 0; i < i16.length; i++) f[i] = i16[i] / 32767;
  return f;
}
