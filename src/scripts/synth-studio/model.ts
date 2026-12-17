// Synth Studio: song model, quantise/snap logic, demo song. Pure TypeScript (no DOM), so it runs in Node checks too.

export type Snap = 'off' | '1/16' | '1/8' | 'beat' | 'bar';
export const SNAPS: Snap[] = ['off', '1/16', '1/8', 'beat', 'bar'];
export const SNAP_LABEL: Record<Snap, string> = { off: 'Off', '1/16': '1/16', '1/8': '1/8', beat: 'Beat', bar: 'Bar' };
export type TrackKind = 'synth' | 'drums' | 'sampler';
export type FilterType = 'lowpass' | 'highpass' | 'bandpass';
export type Wave = 'sine' | 'square' | 'sawtooth' | 'triangle';

export const DRUM_VOICES = ['kick', 'snare', 'clap', 'hat', 'openhat', 'tom', 'rim', 'splash', 'sample'] as const;
export type DrumVoice = (typeof DRUM_VOICES)[number];
export const DRUM_LABEL: Record<DrumVoice, string> = { kick: 'Kick', snare: 'Snare', clap: 'Clap', hat: 'Hi-hat', openhat: 'Open hat', tom: 'Tom', rim: 'Rim', splash: 'Splash', sample: 'Sample' };
/** General MIDI drum notes (channel 10). */
export const GM_DRUM: Record<DrumVoice, number> = { kick: 36, snare: 38, clap: 39, hat: 42, openhat: 46, tom: 45, rim: 37, splash: 55, sample: 56 };
export const MAX_STEPS = 32;
export const PATTERNS = 4;
export const PATTERN_NAMES = ['A', 'B', 'C', 'D'];

export interface Note { t: number; d: number; n: number; v: number } // t, d in beats
export interface Hit { t: number; voice: DrumVoice; v: number }
export interface Clip { id: string; sampleId: string; bar: number; bars: number; offset: number } // offset in seconds into the sample
export type Pattern = Record<DrumVoice, number[]>;
export interface SynthParams { preset: string; wave: Wave; attack: number; decay: number; sustain: number; release: number; detune: number; octave: number }
export interface Track {
  name: string; kind: TrackKind; colour: string;
  volume: number; pan: number; mute: boolean; solo: boolean;
  filter: { type: FilterType; cutoff: number; q: number };
  delay: number; reverb: number;
  synth: SynthParams;
  notes: Note[];
  patterns: Pattern[]; chain: number[]; hits: Hit[]; padSample: string | null;
  sampleId: string | null; root: number; clips: Clip[];
  loopBars: number; // >0: the notes are a loop this many bars long, repeated along the song
}
export interface Section { id: string; name: string; bars: number; on: boolean[] }
export interface Fx { id: string; kind: 'riser' | 'sweep'; bar: number; bars: number; ti: number }
export type ScaleName = 'minor' | 'major';
export interface SampleMeta { name: string; duration: number; trimStart: number; trimEnd: number; normalise: boolean; peak: number }
export interface Song {
  v: 1; name: string; bpm: number; bars: number; beatsPerBar: number;
  loop: { on: boolean; start: number; end: number }; // bars, end exclusive
  snap: Snap; master: number; metronome: boolean; countIn: boolean; autoTrim: boolean;
  tracks: Track[]; samples: Record<string, SampleMeta>;
  sections: Section[]; fx: Fx[];
  key: number; scale: ScaleName; scaleLock: boolean; genre: string; progression: number[];
}

export const COLOURS = ['#ff7a59', '#48cae4', '#7bd389', '#f2c94c', '#b388eb', '#f15bb5', '#ffadad', '#a0c4ff'];
export const PRESETS: Record<string, Omit<SynthParams, 'preset'> & { label: string; gm: number }> = {
  bass: { label: 'Bass', wave: 'sawtooth', attack: 0.005, decay: 0.18, sustain: 0.55, release: 0.08, detune: 0, octave: -1, gm: 38 },
  lead: { label: 'Lead', wave: 'square', attack: 0.01, decay: 0.2, sustain: 0.7, release: 0.15, detune: 8, octave: 0, gm: 80 },
  pad: { label: 'Pad', wave: 'sawtooth', attack: 0.6, decay: 0.8, sustain: 0.8, release: 1.2, detune: 14, octave: 0, gm: 88 },
  pluck: { label: 'Pluck', wave: 'triangle', attack: 0.002, decay: 0.25, sustain: 0, release: 0.2, detune: 0, octave: 0, gm: 45 },
  keys: { label: 'Keys', wave: 'sine', attack: 0.004, decay: 0.6, sustain: 0.35, release: 0.3, detune: 5, octave: 0, gm: 4 },
  stab: { label: 'Stab', wave: 'sawtooth', attack: 0.002, decay: 0.16, sustain: 0.05, release: 0.12, detune: 10, octave: 0, gm: 62 },
  organ: { label: 'Organ', wave: 'square', attack: 0.003, decay: 0.12, sustain: 0.25, release: 0.08, detune: 4, octave: 0, gm: 16 },
  strings: { label: 'Strings', wave: 'sawtooth', attack: 0.35, decay: 0.5, sustain: 0.85, release: 0.6, detune: 12, octave: 0, gm: 48 },
  reese: { label: 'Reese', wave: 'sawtooth', attack: 0.01, decay: 0.3, sustain: 0.9, release: 0.12, detune: 22, octave: -1, gm: 39 },
  rumble: { label: 'Rumble', wave: 'sine', attack: 0.004, decay: 0.15, sustain: 0.2, release: 0.15, detune: 0, octave: -1, gm: 38 },
};
export const PRESET_IDS = Object.keys(PRESETS);

export const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
export const songBeats = (s: Song) => s.bars * s.beatsPerBar;
export const beatSec = (s: Song) => 60 / s.bpm;
export const barSec = (s: Song) => beatSec(s) * s.beatsPerBar;
export const songSeconds = (s: Song) => songBeats(s) * beatSec(s);
export const stepsPerBar = (s: Song) => s.beatsPerBar * 4;
export const uid = () => Math.random().toString(36).slice(2, 10);

// ---------- snap & quantise ----------
/** Grid size in beats for a snap setting (0 = off). */
export function snapBeats(snap: Snap, beatsPerBar: number): number {
  return snap === '1/16' ? 0.25 : snap === '1/8' ? 0.5 : snap === 'beat' ? 1 : snap === 'bar' ? beatsPerBar : 0;
}
/** Round a time (beats) to the nearest grid line. */
export function quantise(t: number, grid: number): number {
  if (!(grid > 0)) return t;
  return Math.round(t / grid + 1e-9) * grid;
}
/** Quantise a recorded note: start to the grid, length to whole grid steps (at most a beat per step), wrapping at the end of the region. */
export function quantiseNote(n: Note, grid: number, regionStart: number, regionEnd: number): Note {
  if (!(grid > 0)) return { ...n };
  let t = quantise(n.t, grid);
  if (t >= regionEnd - 1e-9) t = regionStart + (t - regionEnd);
  const dg = Math.min(grid, 1);
  const d = Math.max(dg, Math.round(n.d / dg) * dg);
  return { ...n, t: Math.max(0, t), d };
}
export function quantiseHit(h: Hit, grid: number, regionStart: number, regionEnd: number): Hit {
  if (!(grid > 0)) return { ...h };
  let t = quantise(h.t, grid);
  if (t >= regionEnd - 1e-9) t = regionStart + (t - regionEnd);
  return { ...h, t: Math.max(0, t) };
}
/** Re-quantise every recorded note and pad hit on a track to the song's snap. */
export function requantiseTrack(tr: Track, song: Song): number {
  const grid = snapBeats(song.snap, song.beatsPerBar);
  if (!grid) return 0;
  const end = songBeats(song);
  let moved = 0;
  tr.notes = dedupeNotes(tr.notes.map((n) => { const q = quantiseNote(n, grid, 0, end); if (q.t !== n.t || q.d !== n.d) moved++; return q; }));
  tr.hits = dedupeHits(tr.hits.map((h) => { const q = quantiseHit(h, grid, 0, end); if (q.t !== h.t) moved++; return q; }));
  return moved;
}
export function dedupeNotes(ns: Note[]) {
  const seen = new Set<string>();
  return ns.filter((n) => { const k = n.n + '@' + n.t.toFixed(4); if (seen.has(k)) return false; seen.add(k); return true; }).sort((a, b) => a.t - b.t);
}
export function dedupeHits(hs: Hit[]) {
  const seen = new Set<string>();
  return hs.filter((h) => { const k = h.voice + '@' + h.t.toFixed(4); if (seen.has(k)) return false; seen.add(k); return true; }).sort((a, b) => a.t - b.t);
}
/** Where a live take lands: wraps a song beat into the loop (or song). */
export function wrapBeat(t: number, start: number, end: number) {
  const len = end - start;
  if (len <= 0) return t;
  while (t >= end) t -= len;
  while (t < start) t += len;
  return t;
}
/** Snap a dragged clip/region start to a whole bar, kept inside the song. */
export function snapClipBar(barFloat: number, lengthBars: number, songBars: number) {
  return clamp(Math.round(barFloat), 0, Math.max(0, songBars - lengthBars));
}
/** Snap a trimmed clip length to whole bars (at least one, not past the song end or the audio). */
export function snapClipLength(barsFloat: number, clip: Clip, songBars: number, maxBars: number) {
  return clamp(Math.round(barsFloat), 1, Math.max(1, Math.min(songBars - clip.bar, maxBars)));
}
/** Loop region snapped to bars from two (unordered) bar positions. */
export function snapLoop(a: number, b: number, songBars: number) {
  const s = clamp(Math.floor(Math.min(a, b)), 0, songBars - 1);
  const e = clamp(Math.floor(Math.max(a, b)) + 1, s + 1, songBars);
  return { start: s, end: e };
}
/** Whole bars for an auto-trimmed recording. */
export function wholeBars(seconds: number, bar: number) { return Math.max(1, Math.round(seconds / bar)); }

// ---------- bar range edits (copy / move / clear), always on bar lines ----------
function inRange(t: number, a: number, b: number) { return t >= a - 1e-9 && t < b - 1e-9; }
export function rangeEdit(tr: Track, song: Song, from: number, to: number, op: 'copy' | 'left' | 'right' | 'clear') {
  unrollTrack(song, tr);
  const bpb = song.beatsPerBar, len = to - from;
  const a = from * bpb, b = to * bpb, end = songBeats(song);
  const shift = op === 'copy' ? len : op === 'left' ? -1 : op === 'right' ? 1 : 0; // bars
  const sb = shift * bpb;
  const keepN = tr.notes.filter((n) => !inRange(n.t, a, b));
  const keepH = tr.hits.filter((h) => !inRange(h.t, a, b));
  const selN = tr.notes.filter((n) => inRange(n.t, a, b));
  const selH = tr.hits.filter((h) => inRange(h.t, a, b));
  if (op === 'clear') {
    tr.notes = keepN; tr.hits = keepH;
    tr.clips = tr.clips.filter((c) => c.bar < from || c.bar >= to);
    for (let i = from; i < to; i++) if (tr.kind === 'drums') tr.chain[i] = -1;
    return;
  }
  const da = a + sb, db = b + sb; // destination beats
  const movedN = selN.map((n) => ({ ...n, t: n.t + sb })).filter((n) => n.t >= 0 && n.t < end);
  const movedH = selH.map((h) => ({ ...h, t: h.t + sb })).filter((h) => h.t >= 0 && h.t < end);
  const base = op === 'copy' ? tr.notes : keepN, baseH = op === 'copy' ? tr.hits : keepH;
  tr.notes = dedupeNotes([...base.filter((n) => !inRange(n.t, da, db)), ...movedN]);
  tr.hits = dedupeHits([...baseH.filter((h) => !inRange(h.t, da, db)), ...movedH]);
  const selC = tr.clips.filter((c) => c.bar >= from && c.bar < to);
  const movedC = selC.map((c) => ({ ...c, id: op === 'copy' ? uid() : c.id, bar: c.bar + shift })).filter((c) => c.bar >= 0 && c.bar + c.bars <= song.bars);
  const restC = (op === 'copy' ? tr.clips : tr.clips.filter((c) => !selC.includes(c))).filter((c) => c.bar < from + shift || c.bar >= to + shift);
  tr.clips = [...restC, ...movedC].sort((x, y) => x.bar - y.bar);
  if (tr.kind === 'drums') {
    const old = tr.chain.slice();
    const seg = old.slice(from, to);
    if (op !== 'copy') for (let i = from; i < to; i++) tr.chain[i] = -1;
    seg.forEach((p, i) => { const k = from + shift + i; if (k >= 0 && k < song.bars) tr.chain[k] = p; });
  }
}

// ---------- events ----------
export interface Ev { t: number; ti: number; kind: 'note' | 'drum'; n: number; d: number; v: number; voice?: DrumVoice }
export function expandDrums(song: Song, tr: Track): Hit[] {
  const out: Hit[] = [];
  if (tr.kind !== 'drums') return out;
  const spb = stepsPerBar(song);
  for (let bar = 0; bar < song.bars; bar++) {
    const pi = tr.chain[bar] ?? -1;
    const p = tr.patterns[pi];
    if (!p) continue;
    for (const voice of DRUM_VOICES) for (let i = 0; i < spb; i++) { const v = p[voice][i] || 0; if (v > 0) out.push({ t: bar * song.beatsPerBar + i * 0.25, voice, v }); }
  }
  const end = songBeats(song);
  for (const h of tr.hits) if (h.t < end) out.push(h);
  return out.sort((a, b) => a.t - b.t);
}
/** Notes as they play along the song (loops unrolled). */
export function expandNotes(song: Song, tr: Track): Note[] {
  const end = songBeats(song);
  if (!(tr.loopBars > 0)) return tr.notes.filter((n) => n.t < end);
  const L = tr.loopBars * song.beatsPerBar, out: Note[] = [];
  for (let o = 0; o < end; o += L) for (const n of tr.notes) if (n.t < L && n.t + o < end) out.push({ ...n, t: n.t + o });
  return out.sort((a, b) => a.t - b.t);
}
/** Section index for a bar (or -1). */
export function sectionAt(song: Song, bar: number) {
  let s = 0;
  for (let i = 0; i < song.sections.length; i++) { s += song.sections[i].bars; if (bar < s) return i; }
  return -1;
}
export function sectionStart(song: Song, i: number) { let s = 0; for (let k = 0; k < i; k++) s += song.sections[k].bars; return s; }
/** Does a track play in this bar? (arranger on/off per section) */
export function trackOn(song: Song, ti: number, bar: number) {
  if (!song.sections.length) return true;
  const i = sectionAt(song, bar);
  return i < 0 ? true : song.sections[i].on[ti] !== false;
}
export function compileEvents(song: Song): Ev[] {
  const out: Ev[] = [];
  const bpb = song.beatsPerBar;
  song.tracks.forEach((tr, ti) => {
    if (tr.kind === 'drums') { for (const h of expandDrums(song, tr)) if (trackOn(song, ti, Math.floor(h.t / bpb + 1e-9))) out.push({ t: h.t, ti, kind: 'drum', n: GM_DRUM[h.voice], d: 0.25, v: h.v, voice: h.voice }); }
    else for (const n of expandNotes(song, tr)) if (trackOn(song, ti, Math.floor(n.t / bpb + 1e-9))) out.push({ t: n.t, ti, kind: 'note', n: n.n, d: n.d, v: n.v });
  });
  return out.sort((a, b) => a.t - b.t);
}
/** Unroll a looped track so it can be edited bar by bar. */
export function unrollTrack(song: Song, tr: Track) { if (tr.loopBars > 0) { tr.notes = expandNotes(song, tr); tr.loopBars = 0; } }
export function syncBars(song: Song) { if (song.sections.length) song.bars = song.sections.reduce((a, s) => a + s.bars, 0); }
/**
 * Re-arrange sections. Each new section may name the old section it came from (src); its bar-by-bar content
 * (drum pattern choices, pad hits, unlooped notes, clips and FX) moves with it, repeating if it got longer.
 */
export function rearrange(song: Song, next: (Section & { src?: string | null })[]) {
  const bpb = song.beatsPerBar, old = new Map<string, { start: number; bars: number }>();
  let s0 = 0; for (const s of song.sections) { old.set(s.id, { start: s0, bars: s.bars }); s0 += s.bars; }
  const total = next.reduce((a, s) => a + s.bars, 0);
  const maps: { from: number; to: number; bars: number }[] = []; // copy old bars [from, from+bars) to [to, ...)
  let pos = 0;
  for (const ns of next) {
    const o = ns.src ? old.get(ns.src) : undefined;
    if (o) for (let k = 0; k * o.bars < ns.bars; k++) maps.push({ from: o.start, to: pos + k * o.bars, bars: Math.min(o.bars, ns.bars - k * o.bars) });
    pos += ns.bars;
  }
  const moveT = <T extends { t: number }>(xs: T[]) => maps.flatMap((m) => xs.filter((x) => x.t >= m.from * bpb - 1e-9 && x.t < (m.from + m.bars) * bpb - 1e-9).map((x) => ({ ...x, t: x.t + (m.to - m.from) * bpb })));
  for (const tr of song.tracks) {
    if (!(tr.loopBars > 0)) tr.notes = moveT(tr.notes).sort((a, b) => a.t - b.t);
    tr.hits = moveT(tr.hits).sort((a, b) => a.t - b.t);
    tr.clips = maps.flatMap((m) => tr.clips.filter((c) => c.bar >= m.from && c.bar < m.from + m.bars).map((c) => ({ ...c, id: uid(), bar: c.bar + m.to - m.from, bars: Math.min(c.bars, m.to + m.bars - (c.bar + m.to - m.from)) }))).filter((c) => c.bars > 0);
    if (tr.kind === 'drums') {
      const ch = new Array(total).fill(tr.chain.find((x) => x >= 0) ?? 0);
      // blank new sections get pattern A; copied ones keep their bars
      for (const m of maps) for (let b = 0; b < m.bars; b++) ch[m.to + b] = tr.chain[m.from + b] ?? -1;
      tr.chain = ch;
    }
  }
  song.fx = maps.flatMap((m) => song.fx.filter((f) => f.bar >= m.from && f.bar < m.from + m.bars).map((f) => ({ ...f, id: uid(), bar: f.bar + m.to - m.from })));
  song.sections = next.map(({ src: _src, ...s }) => ({ ...s, on: s.on.slice() }));
  song.bars = total;
  if (song.loop.end > total) song.loop = { on: false, start: 0, end: Math.min(4, total) };
}
/** First index with t >= x. */
export function lowerBound(evs: { t: number }[], x: number) {
  let lo = 0, hi = evs.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (evs[m].t < x - 1e-9) lo = m + 1; else hi = m; }
  return lo;
}
export function trackHasContent(song: Song, tr: Track) {
  const ti = song.tracks.indexOf(tr);
  if (ti >= 0 && song.sections.length && !song.sections.some((s) => s.on[ti] !== false)) return false;
  return tr.notes.length > 0 || tr.clips.length > 0 || (tr.kind === 'drums' && expandDrums(song, tr).length > 0);
}
export const audible = (song: Song, ti: number) => {
  const anySolo = song.tracks.some((t) => t.solo);
  const t = song.tracks[ti];
  return !t.mute && (!anySolo || t.solo);
};

// ---------- building songs ----------
export function emptyPattern(): Pattern {
  return Object.fromEntries(DRUM_VOICES.map((v) => [v, new Array(MAX_STEPS).fill(0)])) as Pattern;
}
export function makeTrack(i: number, kind: TrackKind, preset = 'keys', name?: string): Track {
  const p = PRESETS[preset] ?? PRESETS.keys;
  return {
    name: name ?? (kind === 'drums' ? 'Drums' : kind === 'sampler' ? 'Sampler' : p.label), kind, colour: COLOURS[i % COLOURS.length],
    volume: 0.8, pan: 0, mute: false, solo: false,
    filter: { type: 'lowpass', cutoff: 18000, q: 0.7 }, delay: 0, reverb: 0.1,
    synth: { preset, wave: p.wave, attack: p.attack, decay: p.decay, sustain: p.sustain, release: p.release, detune: p.detune, octave: p.octave },
    notes: [], patterns: Array.from({ length: PATTERNS }, emptyPattern), chain: [], hits: [], padSample: null,
    sampleId: null, root: 60, clips: [], loopBars: 0,
  };
}
export function newSong(): Song {
  const kinds: [TrackKind, string][] = [['drums', 'keys'], ['synth', 'bass'], ['synth', 'keys'], ['synth', 'lead'], ['synth', 'pad'], ['synth', 'pluck'], ['sampler', 'keys'], ['sampler', 'keys']];
  const s: Song = {
    v: 1, name: 'My song', bpm: 112, bars: 8, beatsPerBar: 4, loop: { on: false, start: 0, end: 4 },
    snap: '1/16', master: 0.85, metronome: false, countIn: true, autoTrim: true,
    tracks: kinds.map(([k, p], i) => makeTrack(i, k, p)), samples: {},
    sections: [{ id: uid(), name: 'Section 1', bars: 8, on: new Array(8).fill(true) }], fx: [],
    key: 9, scale: 'minor', scaleLock: true, genre: 'empty', progression: [0, 5, 2, 6],
  };
  s.tracks[0].chain = new Array(s.bars).fill(0);
  return s;
}
const NOTE: Record<string, number> = { C: 0, 'C#': 1, D: 2, 'D#': 3, E: 4, F: 5, 'F#': 6, G: 7, 'G#': 8, A: 9, 'A#': 10, B: 11 };
const midi = (name: string) => { const m = /^([A-G]#?)(-?\d)$/.exec(name)!; return NOTE[m[1]] + (Number(m[2]) + 1) * 12; };
export function demoSong(): Song {
  const s = newSong();
  s.name = 'Crinkle groove'; s.bpm = 112; s.bars = 8;
  const set = (p: Pattern, voice: DrumVoice, steps: number[]) => steps.forEach((i) => (p[voice][i] = 1));
  const dr = s.tracks[0];
  const A = dr.patterns[0], B = dr.patterns[1];
  set(A, 'kick', [0, 4, 8, 12]); set(A, 'snare', [4, 12]); set(A, 'hat', [2, 6, 10, 14]); set(A, 'openhat', [15]); set(A, 'clap', [12]);
  set(B, 'kick', [0, 4, 8, 10, 12]); set(B, 'snare', [4, 12, 13, 14, 15]); set(B, 'hat', [0, 2, 4, 6, 8, 10]); set(B, 'tom', [11, 14]);
  dr.chain = [0, 0, 0, 1, 0, 0, 0, 1];
  dr.volume = 0.85; dr.reverb = 0.08;
  const chords = [['A2', 'A3', 'C4', 'E4'], ['F2', 'F3', 'A3', 'C4'], ['C3', 'G3', 'C4', 'E4'], ['G2', 'G3', 'B3', 'D4']];
  const bass = s.tracks[1], pad = s.tracks[4], keys = s.tracks[2], lead = s.tracks[3], pluck = s.tracks[5];
  for (let bar = 0; bar < 8; bar++) {
    const c = chords[bar % 4], t0 = bar * 4, root = midi(c[0]);
    [0, 1.5, 2, 3, 3.5].forEach((o, k) => bass.notes.push({ t: t0 + o, d: k === 0 ? 1 : 0.5, n: root + 12 + (k === 4 ? 12 : 0), v: 0.9 }));
    c.slice(1).forEach((nm) => pad.notes.push({ t: t0, d: 4, n: midi(nm), v: 0.6 }));
    if (bar >= 4) c.slice(1).forEach((nm, k) => { for (let i = 0; i < 4; i++) pluck.notes.push({ t: t0 + i + k * 0.25, d: 0.25, n: midi(nm) + 12, v: 0.7 }); });
    [1, 2.5].forEach((o) => c.slice(1).forEach((nm) => keys.notes.push({ t: t0 + o, d: 0.5, n: midi(nm), v: 0.5 })));
  }
  const tune: [number, string, number][] = [[16, 'E5', 1], [17, 'D5', 0.5], [17.5, 'C5', 0.5], [18, 'A4', 1.5], [20, 'C5', 1], [21, 'D5', 1], [22, 'E5', 2], [24, 'G5', 1], [25, 'E5', 1], [26, 'D5', 1.5], [28, 'B4', 1], [29, 'D5', 1], [30, 'G4', 2]];
  for (const [t, nm, d] of tune) lead.notes.push({ t, d, n: midi(nm), v: 0.8 });
  bass.filter = { type: 'lowpass', cutoff: 900, q: 4 }; bass.volume = 0.75;
  pad.volume = 0.45; pad.reverb = 0.45; pad.filter = { type: 'lowpass', cutoff: 2400, q: 1 };
  keys.volume = 0.5; keys.pan = -0.3; keys.delay = 0.15;
  lead.volume = 0.55; lead.delay = 0.3; lead.reverb = 0.3; lead.pan = 0.15; lead.filter = { type: 'lowpass', cutoff: 5000, q: 2 };
  pluck.volume = 0.45; pluck.pan = 0.35; pluck.delay = 0.25;
  s.loop = { on: false, start: 0, end: 4 };
  return s;
}

/** Fill in anything missing from a loaded/imported song. */
export function sanitiseSong(raw: unknown): Song {
  const base = newSong();
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Song>;
  const num = (x: unknown, d: number, a: number, b: number) => (typeof x === 'number' && isFinite(x) ? clamp(x, a, b) : d);
  const s: Song = {
    ...base,
    name: typeof r.name === 'string' ? r.name.slice(0, 40) : base.name,
    bpm: num(r.bpm, base.bpm, 40, 240), bars: Math.round(num(r.bars, base.bars, 1, 128)), beatsPerBar: Math.round(num(r.beatsPerBar, 4, 2, 7)),
    snap: SNAPS.includes(r.snap as Snap) ? (r.snap as Snap) : base.snap, master: num(r.master, base.master, 0, 1),
    metronome: !!r.metronome, countIn: r.countIn !== false, autoTrim: r.autoTrim !== false,
    samples: r.samples && typeof r.samples === 'object' ? r.samples : {},
    key: Math.round(num(r.key, 9, 0, 11)), scale: r.scale === 'major' ? 'major' : 'minor', scaleLock: r.scaleLock !== false,
    genre: typeof r.genre === 'string' ? r.genre : 'empty', progression: Array.isArray(r.progression) ? r.progression.filter((x) => Number.isInteger(x)).slice(0, 16) : base.progression,
    fx: Array.isArray(r.fx) ? r.fx.filter((f) => f && (f.kind === 'riser' || f.kind === 'sweep') && isFinite(f.bar)) : [],
    sections: Array.isArray(r.sections) ? r.sections.filter((x) => x && isFinite(x.bars) && x.bars > 0).map((x) => ({ id: String(x.id || uid()), name: String(x.name || 'Section').slice(0, 20), bars: Math.round(clamp(x.bars, 1, 64)), on: Array.from({ length: 8 }, (_, i) => x.on?.[i] !== false) })) : [],
  };
  if (s.sections.length) syncBars(s); else if (!Array.isArray(r.sections)) s.sections = [{ id: uid(), name: 'Section 1', bars: s.bars, on: new Array(8).fill(true) }];
  s.loop = { on: !!r.loop?.on, start: 0, end: 4 };
  if (r.loop) { const l = snapLoop(num(r.loop.start, 0, 0, 64), num(r.loop.end, 4, 1, 64) - 1, s.bars); s.loop.start = l.start; s.loop.end = l.end; }
  s.tracks = base.tracks.map((d, i) => {
    const t = (Array.isArray(r.tracks) ? r.tracks[i] : undefined) as Partial<Track> | undefined;
    if (!t) return d;
    const kind: TrackKind = (['synth', 'drums', 'sampler'] as const).includes(t.kind as TrackKind) ? (t.kind as TrackKind) : d.kind;
    const tr: Track = { ...makeTrack(i, kind, t.synth?.preset ?? d.synth.preset), ...t, kind } as Track;
    tr.synth = { ...makeTrack(i, kind, t.synth?.preset ?? 'keys').synth, ...(t.synth ?? {}) };
    tr.filter = { ...d.filter, ...(t.filter ?? {}) };
    tr.patterns = Array.from({ length: PATTERNS }, (_, k) => { const p = emptyPattern(); const src = t.patterns?.[k]; if (src) for (const v of DRUM_VOICES) if (Array.isArray(src[v])) src[v].forEach((x, j) => { if (j < MAX_STEPS) p[v][j] = Number(x) || 0; }); return p; });
    tr.notes = Array.isArray(t.notes) ? t.notes.filter((n) => n && isFinite(n.t) && isFinite(n.n)) : [];
    tr.hits = Array.isArray(t.hits) ? t.hits.filter((h) => h && isFinite(h.t) && DRUM_VOICES.includes(h.voice)) : [];
    tr.clips = Array.isArray(t.clips) ? t.clips.filter((c) => c && typeof c.sampleId === 'string') : [];
    tr.chain = Array.isArray(t.chain) ? t.chain.map((x) => (typeof x === 'number' ? x : -1)) : [];
    tr.loopBars = typeof t.loopBars === 'number' && t.loopBars > 0 ? Math.round(t.loopBars) : 0;
    return tr;
  });
  return s;
}
