// Synth Studio for beginners: keys and scales, chords, genre templates (house, disco, techno, drum & bass),
// one-tap drum fills, variations, pattern presets and build-ups. Pure TypeScript (no DOM).
import { type Song, type Track, type Note, type Pattern, type DrumVoice, type Section, type ScaleName, MAX_STEPS,
  newSong, makeTrack, emptyPattern, uid, sectionAt, sectionStart, stepsPerBar } from './model';

export const KEY_NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
export const SCALES: Record<ScaleName, number[]> = { minor: [0, 2, 3, 5, 7, 8, 10], major: [0, 2, 4, 5, 7, 9, 11] };
export const keyLabel = (s: Song) => KEY_NAMES[s.key] + ' ' + s.scale;
export function inScale(s: Song, n: number) { return SCALES[s.scale].includes((((n - s.key) % 12) + 12) % 12); }
/** MIDI note of scale degree d (0-based, can go past 7) from a root octave. */
export function degreeNote(s: Song, d: number, base: number) {
  const sc = SCALES[s.scale], o = Math.floor(d / 7), i = ((d % 7) + 7) % 7;
  return base + s.key + sc[i] + 12 * o;
}
/** Triad (or 7th) on a scale degree, voiced around C3–C4. */
export function chordNotes(s: Song, d: number, seventh = false) {
  const base = 48; // keep chords in a comfy register (around C3–E4)
  const ns = [0, 2, 4, ...(seventh ? [6] : [])].map((k) => degreeNote(s, d + k, base));
  return ns.map((n) => (n > 64 ? n - 12 : n)).sort((a, b) => a - b);
}
export function chordName(s: Song, d: number) {
  const ns = chordNotes(s, d), r = degreeNote(s, d, 0) % 12;
  const third = (((degreeNote(s, d + 2, 0) - degreeNote(s, d, 0)) % 12) + 12) % 12, fifth = (((degreeNote(s, d + 4, 0) - degreeNote(s, d, 0)) % 12) + 12) % 12;
  void ns;
  return KEY_NAMES[r] + (fifth === 6 ? 'dim' : third === 3 ? 'm' : '');
}
export const ROMAN_MINOR = ['i', 'ii°', 'III', 'iv', 'v', 'VI', 'VII'], ROMAN_MAJOR = ['I', 'ii', 'iii', 'IV', 'V', 'vi', 'vii°'];
export const roman = (s: Song, d: number) => (s.scale === 'minor' ? ROMAN_MINOR : ROMAN_MAJOR)[((d % 7) + 7) % 7];

export type Genre = 'house' | 'disco' | 'techno' | 'dnb';
export const GENRES: Record<Genre, { name: string; emoji: string; bpm: number; blurb: string; colour: string }> = {
  house: { name: 'House', emoji: '🏠', bpm: 124, blurb: 'Four-on-the-floor kick, claps on 2 and 4, off-beat hats and bass.', colour: '#48cae4' },
  disco: { name: 'Disco', emoji: '🪩', bpm: 118, blurb: 'Bouncy octave bass, strings and a busy hi-hat groove.', colour: '#f15bb5' },
  techno: { name: 'Techno', emoji: '🏭', bpm: 130, blurb: 'Driving 16th hats, rumbling kick and hypnotic stabs.', colour: '#b388eb' },
  dnb: { name: 'Drum & Bass', emoji: '⚡', bpm: 174, blurb: 'Fast two-step breakbeat with a rolling, growling bass.', colour: '#7bd389' },
};
export const PROGRESSIONS: Record<Genre, { name: string; degrees: number[] }[]> = {
  house: [{ name: 'Deep', degrees: [0, 5, 2, 6] }, { name: 'Soulful', degrees: [0, 3, 5, 4] }, { name: 'Two-chord', degrees: [0, 3, 0, 3] }],
  disco: [{ name: 'Classic', degrees: [0, 3, 6, 2] }, { name: 'Groove', degrees: [0, 3, 0, 3] }, { name: 'Uplift', degrees: [5, 6, 0, 0] }],
  techno: [{ name: 'One chord', degrees: [0, 0, 0, 0] }, { name: 'Dark', degrees: [0, 0, 5, 6] }, { name: 'Hypnotic', degrees: [0, 3, 0, 4] }],
  dnb: [{ name: 'Liquid', degrees: [0, 5, 2, 6] }, { name: 'Rolling', degrees: [0, 3, 5, 4] }, { name: 'Dark', degrees: [0, 6, 5, 6] }],
};

// ---------- drums ----------
type Row = Partial<Record<DrumVoice, number[] | [number, number][]>>;
function fill(p: Pattern, row: Row) {
  for (const [v, steps] of Object.entries(row) as [DrumVoice, (number | [number, number])[]][]) for (const st of steps) { const [i, vel] = Array.isArray(st) ? st : [st, 1]; if (i < MAX_STEPS) p[v][i] = vel; }
}
const ALL16 = Array.from({ length: 16 }, (_, i) => i);
const soft16 = (vel = 0.45, accent = 0.8): [number, number][] => ALL16.map((i) => [i, i % 4 === 2 ? accent : vel]);
export const DRUM_PRESETS: { group: string; voices: DrumVoice[]; options: { name: string; row: Row }[] }[] = [
  { group: 'Kick', voices: ['kick'], options: [
    { name: 'Four-on-the-floor', row: { kick: [0, 4, 8, 12] } }, { name: 'Two-step', row: { kick: [0, 10] } },
    { name: 'Broken', row: { kick: [0, 6, 10] } }, { name: 'Off', row: {} }] },
  { group: 'Snare & clap', voices: ['snare', 'clap', 'rim'], options: [
    { name: 'Claps on 2 & 4', row: { clap: [4, 12] } }, { name: 'Snare on 2 & 4', row: { snare: [4, 12] } },
    { name: 'Snare + ghosts', row: { snare: [4, 12], rim: [[7, 0.5], [9, 0.4], [15, 0.5]] } }, { name: 'Off', row: {} }] },
  { group: 'Hi-hats', voices: ['hat', 'openhat'], options: [
    { name: 'Off-beat open', row: { openhat: [2, 6, 10, 14] } }, { name: '8ths', row: { hat: [0, 2, 4, 6, 8, 10, 12, 14] } },
    { name: '16ths', row: { hat: soft16() } }, { name: 'Shuffle', row: { hat: [0, 3, 4, 7, 8, 11, 12, 15] } }, { name: 'Off', row: {} }] },
];
export function applyDrumPreset(p: Pattern, group: number, option: number) {
  const g = DRUM_PRESETS[group];
  for (const v of g.voices) p[v] = new Array(MAX_STEPS).fill(0);
  fill(p, g.options[option].row);
}
export function fillPattern(base: Pattern | null): Pattern {
  const p = emptyPattern();
  if (base) { p.kick = base.kick.slice(); for (let i = 8; i < 16; i++) p.kick[i] = 0; p.kick[8] = 1; p.hat = base.hat.slice(0, MAX_STEPS); for (let i = 8; i < 16; i++) p.hat[i] = 0; }
  fill(p, { snare: [[8, 0.5], [10, 0.6], [12, 0.7], [13, 0.75], [14, 0.85], [15, 1]], tom: [[11, 0.8], [14, 0.9]], openhat: [[15, 0.7]] });
  return p;
}
let seed = 1;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
/** A variation on a pattern: a few ghost hats, an extra kick or snare and an open hat lift. */
export function varyPattern(p: Pattern, s = Date.now()): Pattern {
  seed = s >>> 0 || 1;
  const v: Pattern = JSON.parse(JSON.stringify(p));
  const empty = (x: DrumVoice, i: number) => !v[x][i];
  const has = (x: DrumVoice) => v[x].some((y) => y > 0);
  if (has('hat')) for (let k = 0; k < 3; k++) { const i = Math.floor(rnd() * 16); if (empty('hat', i)) v.hat[i] = 0.4; }
  else v.hat = new Array(MAX_STEPS).fill(0).map((_, i) => (i < 16 && i % 2 === 1 ? 0.35 : 0));
  if (has('kick')) { const i = [14, 7, 11, 3][Math.floor(rnd() * 4)]; if (empty('kick', i)) v.kick[i] = 0.8; }
  if (has('snare') || has('clap')) { const x: DrumVoice = has('snare') ? 'snare' : 'clap'; v[x][15] = 0.7; if (rnd() > 0.5) v[x][13] = 0.5; }
  if (has('openhat')) v.openhat[14] = 0.8;
  if (rnd() > 0.4) v.rim[Math.floor(rnd() * 8) * 2 + 1] = 0.5;
  return v;
}

// ---------- notes ----------
const N = (t: number, d: number, n: number, v = 0.8): Note => ({ t, d, n, v });
/** Bass root note for a chord, in a low register. */
const bassRoot = (s: Song, d: number) => { let n = degreeNote(s, d, 36); while (n > 45) n -= 12; while (n < 33) n += 12; return n; };
export type BassStyle = 'offbeat' | 'octave' | 'rumble' | 'rolling';
export const BASS_FOR: Record<Genre, BassStyle> = { house: 'offbeat', disco: 'octave', techno: 'rumble', dnb: 'rolling' };
export function bassline(s: Song, prog: number[], style: BassStyle): Note[] {
  const out: Note[] = [];
  prog.forEach((d, bar) => {
    const r = bassRoot(s, d), t0 = bar * s.beatsPerBar;
    if (style === 'offbeat') { for (let b = 0; b < 4; b++) out.push(N(t0 + b + 0.5, 0.4, r, 0.9)); out.push(N(t0 + 3.75, 0.2, r + 12, 0.6)); }
    else if (style === 'octave') for (let i = 0; i < 8; i++) out.push(N(t0 + i * 0.5, 0.35, r + (i % 2 ? 12 : 0), i % 2 ? 0.75 : 0.95));
    else if (style === 'rumble') for (let b = 0; b < 4; b++) for (const o of [0.25, 0.5, 0.75]) out.push(N(t0 + b + o, 0.2, r, o === 0.5 ? 0.9 : 0.6));
    else { out.push(N(t0, 1.5, r, 0.95), N(t0 + 1.5, 0.5, r + 12, 0.7), N(t0 + 2.5, 1, r, 0.9), N(t0 + 3.5, 0.5, r + 7, 0.7)); }
  });
  return out;
}
export type ChordStyle = 'stabs' | 'offbeat' | 'held' | 'techno';
export function chordPart(s: Song, prog: number[], style: ChordStyle): Note[] {
  const out: Note[] = [];
  prog.forEach((d, bar) => {
    const ns = chordNotes(s, d), t0 = bar * s.beatsPerBar;
    const hits: [number, number][] = style === 'stabs' ? [[0.75, 0.25], [1.5, 0.25], [2.75, 0.5]] : style === 'offbeat' ? [[1, 0.5], [3, 0.5], [3.5, 0.25]]
      : style === 'techno' ? (bar % 2 ? [[1.5, 0.25]] : [[0.5, 0.25], [2.25, 0.25]]) : [[0, s.beatsPerBar]];
    for (const [o, len] of hits) for (const n of ns) out.push(N(t0 + o, len, n, style === 'held' ? 0.55 : 0.7));
  });
  return out;
}

// ---------- templates ----------
const STRUCT: [string, number][] = [['Intro', 8], ['Build', 8], ['Drop', 16], ['Breakdown', 8], ['Drop 2', 16], ['Outro', 8]];
// tracks: 0 Kick, 1 Beat, 2 Bass, 3 Chords, 4 Pad, 5 Lead, 6 Sampler, 7 Vocal
const ON: Record<string, number[]> = { Intro: [0, 1], Build: [1, 3, 4], Drop: [0, 1, 2, 3, 4], Breakdown: [3, 4], 'Drop 2': [0, 1, 2, 3, 4], Outro: [0, 1, 2] };
export function sectionOn(name: string) { const on = ON[name] ?? [0, 1, 2, 3, 4]; return Array.from({ length: 8 }, (_, i) => i >= 5 || on.includes(i)); }
export const SECTION_NAMES = ['Intro', 'Build', 'Drop', 'Breakdown', 'Drop 2', 'Outro', 'Verse', 'Bridge'];

export function genreSong(genre: Genre | 'empty'): Song {
  const s = newSong();
  if (genre === 'empty') { s.name = 'My song'; s.tracks[0].chain = new Array(s.bars).fill(0); return s; }
  const G = GENRES[genre];
  s.genre = genre; s.name = 'My ' + G.name.toLowerCase() + ' track'; s.bpm = G.bpm; s.key = 9; s.scale = 'minor'; s.snap = '1/16';
  const prog = PROGRESSIONS[genre][0].degrees; s.progression = prog.slice();
  const tracks: Track[] = [
    makeTrack(0, 'drums', 'keys', 'Kick'), makeTrack(1, 'drums', 'keys', 'Beat'),
    makeTrack(2, 'synth', genre === 'dnb' ? 'reese' : genre === 'techno' ? 'rumble' : 'bass', 'Bass'),
    makeTrack(3, 'synth', genre === 'house' ? 'organ' : genre === 'disco' ? 'keys' : genre === 'techno' ? 'stab' : 'keys', genre === 'techno' ? 'Stabs' : 'Chords'),
    makeTrack(4, 'synth', genre === 'disco' ? 'strings' : 'pad', genre === 'disco' ? 'Strings' : 'Pad'),
    makeTrack(5, 'synth', genre === 'dnb' ? 'pluck' : 'lead', 'Lead'),
    makeTrack(6, 'sampler', 'keys', 'Sampler'), makeTrack(7, 'sampler', 'keys', 'Vocal'),
  ];
  s.tracks = tracks;
  const [kick, beat, bass, chords, pad] = tracks;
  const K = kick.patterns[0], B = beat.patterns[0];
  if (genre === 'house') { fill(K, { kick: [0, 4, 8, 12] }); fill(B, { clap: [4, 12], openhat: [2, 6, 10, 14], hat: [[0, 0.3], [4, 0.3], [8, 0.3], [12, 0.3], [7, 0.35], [15, 0.35]], rim: [[11, 0.4]] }); }
  if (genre === 'disco') { fill(K, { kick: [0, 4, 8, 12] }); fill(B, { clap: [4, 12], snare: [[4, 0.6], [12, 0.6]], openhat: [2, 6, 10, 14], hat: soft16(0.35, 0.35) }); }
  if (genre === 'techno') { fill(K, { kick: [0, 4, 8, 12] }); fill(B, { hat: soft16(0.4, 0.85), openhat: [[2, 0.6], [6, 0.6], [10, 0.6], [14, 0.6]], clap: [4, 12], rim: [[3, 0.5], [11, 0.5], [13, 0.4]] }); }
  if (genre === 'dnb') { fill(K, { kick: [0, 10] }); fill(B, { snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14].map((i) => [i, i % 4 === 2 ? 0.7 : 0.4] as [number, number]), rim: [[7, 0.4], [15, 0.4]], openhat: [[14, 0.5]] }); }
  kick.patterns[1] = varyPattern(K, 11); beat.patterns[1] = varyPattern(B, 7);
  beat.patterns[3] = fillPattern(B);
  bass.notes = bassline(s, prog, BASS_FOR[genre]); bass.loopBars = 4;
  chords.notes = chordPart(s, prog, genre === 'house' ? 'stabs' : genre === 'disco' ? 'offbeat' : genre === 'techno' ? 'techno' : 'held'); chords.loopBars = 4;
  pad.notes = chordPart(s, prog, 'held'); pad.loopBars = 4;
  // levels so the mix sits under the limiter
  kick.volume = 0.9; beat.volume = 0.72; bass.volume = 0.74; chords.volume = 0.55; pad.volume = 0.42; tracks[5].volume = 0.55;
  kick.reverb = 0; beat.reverb = 0.1; beat.pan = 0; chords.delay = 0.22; chords.reverb = 0.25; pad.reverb = 0.45; tracks[5].delay = 0.25; tracks[5].reverb = 0.3;
  bass.filter = { type: 'lowpass', cutoff: genre === 'dnb' ? 700 : genre === 'techno' ? 320 : 1100, q: genre === 'dnb' ? 5 : 2 };
  if (genre === 'techno') { bass.reverb = 0.45; chords.delay = 0.45; chords.filter = { type: 'lowpass', cutoff: 2600, q: 6 }; pad.volume = 0.3; }
  if (genre === 'dnb') { beat.volume = 0.78; pad.filter = { type: 'lowpass', cutoff: 3000, q: 1 }; chords.filter = { type: 'lowpass', cutoff: 4000, q: 1 }; chords.volume = 0.45; }
  if (genre === 'disco') { pad.volume = 0.36; chords.pan = -0.2; pad.pan = 0.2; }
  pad.filter = pad.filter.cutoff > 17000 ? { type: 'lowpass', cutoff: 5000, q: 0.8 } : pad.filter;
  chords.pan = chords.pan || -0.15; tracks[5].pan = 0.15;
  // arrangement
  s.sections = STRUCT.map(([name, bars]) => ({ id: uid(), name, bars, on: sectionOn(name) }));
  s.bars = s.sections.reduce((a, x) => a + x.bars, 0);
  kick.chain = new Array(s.bars).fill(0); beat.chain = new Array(s.bars).fill(0);
  for (let b = 3; b < s.bars; b += 4) { beat.chain[b] = 1; }
  s.fx = [];
  s.sections.forEach((sec, i) => {
    const st = sectionStart(s, i);
    if (sec.name === 'Build') makeBuild(s, i);
    if (sec.name === 'Breakdown') s.fx.push({ id: uid(), kind: 'riser', bar: st + sec.bars - 4, bars: 4, ti: -1 });
    if (sec.name === 'Drop' || sec.name === 'Drop 2') addFill(s, 1, st + sec.bars - 1);
  });
  s.loop = { on: false, start: 0, end: 4 };
  return s;
}
/** One-tap build: riser over the last 4 bars, a filter sweep on the chords and a fill in the last bar. */
export function makeBuild(s: Song, si: number) {
  const st = sectionStart(s, si), sec = s.sections[si];
  s.fx = s.fx.filter((f) => f.bar < st || f.bar >= st + sec.bars);
  const n = Math.min(4, sec.bars);
  s.fx.push({ id: uid(), kind: 'riser', bar: st + sec.bars - n, bars: n, ti: -1 });
  const chordTi = s.tracks.findIndex((t, i) => t.kind === 'synth' && i !== 2 && t.notes.length && sec.on[i]);
  if (chordTi >= 0) s.fx.push({ id: uid(), kind: 'sweep', bar: st, bars: sec.bars, ti: chordTi });
  const beat = s.tracks.findIndex((t, i) => t.kind === 'drums' && sec.on[i] && t.name !== 'Kick');
  if (beat >= 0) addFill(s, beat, st + sec.bars - 1);
}
/** Drop a drum fill into one bar (uses pattern D). */
export function addFill(s: Song, ti: number, bar: number) {
  const t = s.tracks[ti]; if (!t || t.kind !== 'drums') return;
  const spb = stepsPerBar(s);
  if (!t.patterns[3][('snare' as DrumVoice)].slice(0, spb).some((x) => x > 0)) t.patterns[3] = fillPattern(t.patterns[0]);
  while (t.chain.length < s.bars) t.chain.push(t.chain[t.chain.length - 1] ?? 0);
  t.chain[bar] = 3;
}
export function sectionOfBar(s: Song, bar: number) { return sectionAt(s, bar); }
export function newSection(s: Song, name: string, bars: number): Section & { src: null } { void s; return { id: uid(), name, bars, on: sectionOn(name), src: null }; }

// ---------- tips ----------
export function tipsFor(s: Song, si: number, cur: number): string[] {
  const out: string[] = [];
  const sec = s.sections[si];
  if (sec) {
    const st = sectionStart(s, si);
    const kick = s.tracks.findIndex((t) => t.name === 'Kick');
    if (/break/i.test(sec.name) && kick >= 0 && sec.on[kick]) out.push('Try muting the kick in the breakdown: tap its square so the drop hits harder.');
    if (/build/i.test(sec.name) && !s.fx.some((f) => f.kind === 'riser' && f.bar >= st && f.bar < st + sec.bars)) out.push('Add a riser in the last 4 bars of the build: tap “✨ Make it a build”.');
    if (/drop/i.test(sec.name) && !sec.on[2]) out.push('Drops usually have the bass in: switch on the Bass square.');
    if (/intro|outro/i.test(sec.name) && sec.on.slice(2, 5).every(Boolean)) out.push('DJs like intros and outros with just drums, so they can mix them in.');
  }
  const lead = s.tracks.findIndex((t) => t.name === 'Lead');
  if (lead >= 0 && !s.tracks[lead].notes.length) out.push('Pick the Lead track and press ● to play a tune: with the key lock on, every note fits.');
  if (s.tracks[cur]?.kind === 'drums') out.push('In Drums, tap “Variation” to make a pattern that changes things up every 4th bar.');
  out.push('Snap keeps what you play in time. 1/16 is tight; Beat is very forgiving.');
  out.push('Happy with it? The Song tab exports a WAV to share, or stems and MIDI for other music apps.');
  return out;
}
