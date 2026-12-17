// Synth Studio UI: phone-first 8-track studio. Audio lives in engine.ts, data in model.ts.
import {
  type Song, type Track, type TrackKind, type DrumVoice, type Snap, type Clip, type SampleMeta,
  DRUM_VOICES, DRUM_LABEL, PRESETS, PRESET_IDS, SNAPS, SNAP_LABEL, PATTERN_NAMES, COLOURS,
  newSong, demoSong, sanitiseSong, makeTrack, songBeats, barSec, beatSec, stepsPerBar, snapBeats, quantiseNote, quantiseHit,
  dedupeNotes, dedupeHits, requantiseTrack, rangeEdit, snapClipBar, snapClipLength, snapLoop, wholeBars, trackHasContent, clamp, uid, expandDrums,
  expandNotes, rearrange, sectionAt, sectionStart, trackOn, type Section,
} from './model';
import { GENRES, PROGRESSIONS, BASS_FOR, DRUM_PRESETS, SECTION_NAMES, KEY_NAMES, type Genre, genreSong, keyLabel, inScale, chordNotes, chordName, roman,
  bassline, chordPart, applyDrumPreset, varyPattern, addFill, makeBuild, newSection, tipsFor } from './genres';
import { Engine, Transport, renderSong, type SampleData, type Voice } from './engine';
import { encodeWav, makeZip, writeMidi, floatToB64, b64ToFloat } from './formats';
import { putSample, getSample, deleteSample, decodeToMono, peakOf, autoTrim, MicCapture, micErrorText, ioLatency } from './samples';

type Panel = 'tracks' | 'keys' | 'drums' | 'sampler' | 'mixer' | 'song';
const PANELS: [Panel, string][] = [['tracks', 'Arrange'], ['keys', 'Keys'], ['drums', 'Drums'], ['sampler', 'Sampler'], ['mixer', 'Mixer'], ['song', 'Song']];
const LS_CUR = 'crinklecut.synthStudio.current', LS_SAVES = 'crinklecut.synthStudio.saves', LS_ADV = 'crinklecut.synthStudio.advanced', LS_TOUR = 'crinklecut.synthStudio.toured', LS_TIPS = 'crinklecut.synthStudio.tipsOff';
const SEC_COLOUR: Record<string, string> = { Intro: '#a0c4ff', Build: '#f2c94c', Drop: '#ff7a59', Breakdown: '#b388eb', 'Drop 2': '#f15bb5', Outro: '#7bd389', Verse: '#48cae4', Bridge: '#ffadad' };
const secColour = (n: string) => SEC_COLOUR[n] ?? '#d3dbe4';
const KIND_ICON: Record<TrackKind, string> = { synth: '🎹', drums: '🥁', sampler: '🎤' };
const KIND_LABEL: Record<TrackKind, string> = { synth: 'Synth', drums: 'Drums', sampler: 'Sampler' };
const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const noteName = (n: number) => NOTE_NAMES[((n % 12) + 12) % 12] + (Math.floor(n / 12) - 1);
const isIOS = () => /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const KEYMAP = 'awsedftgyhujkolp;';

// ---------- appearance themes ----------
type ThemeId = 'paper' | 'cyberpunk' | 'matrix' | 'terminator' | 'studio';
interface TlTheme { ruler: string; rulerFg: string; loop: string; loopInk: string; lane: string; laneAlt: string; laneCur: string; mute: string; off: string; loopLane: string; sel: string; selLine: string; beat: string; bar: string; clipLine: string; wave: string; labelBg: string; labelFg: string; head: string; font: string; scan?: string }
const SANS = 'ui-rounded, system-ui, sans-serif', MONO = 'ui-monospace, Menlo, Consolas, monospace';
const THEMES: { id: ThemeId; label: string; swatch: [string, string, string]; page: string; tl: TlTheme; waveBg: string; waveFg: string; trim: string }[] = [
  { id: 'paper', label: 'Paper', swatch: ['#fffaf0', '#f2c94c', '#ff7a59'], page: '#fffaf0', waveBg: '#2b2d42', waveFg: '#7bd389', trim: '#f2c94c',
    tl: { ruler: '#2b2d42', rulerFg: '#fffaf0', loop: '#f2c94c', loopInk: '#2b2d42', lane: '#fbf7ee', laneAlt: '#f4efe4', laneCur: '#fff3c4', mute: 'rgba(43,45,66,.07)', off: 'rgba(43,45,66,.16)', loopLane: 'rgba(242,201,76,.16)', sel: 'rgba(72,202,228,.28)', selLine: '#1b8fa6', beat: 'rgba(43,45,66,.10)', bar: 'rgba(43,45,66,.35)', clipLine: '#2b2d42', wave: 'rgba(43,45,66,.55)', labelBg: 'rgba(255,250,240,.85)', labelFg: '#2b2d42', head: '#e63946', font: SANS } },
  { id: 'cyberpunk', label: 'Cyberpunk', swatch: ['#0a0820', '#00f0ff', '#ff2bd6'], page: '#0a0820', waveBg: '#0b0824', waveFg: '#00f0ff', trim: '#ff2bd6',
    tl: { ruler: '#120d33', rulerFg: '#d8fbff', loop: '#00f0ff', loopInk: '#06101a', lane: '#110e2c', laneAlt: '#16123a', laneCur: '#2c1f5e', mute: 'rgba(0,0,0,.3)', off: 'rgba(0,0,0,.45)', loopLane: 'rgba(0,240,255,.10)', sel: 'rgba(255,43,214,.30)', selLine: '#ff2bd6', beat: 'rgba(0,240,255,.10)', bar: 'rgba(0,240,255,.40)', clipLine: '#0a0820', wave: 'rgba(10,8,32,.6)', labelBg: 'rgba(10,8,32,.82)', labelFg: '#e8fbff', head: '#ff2bd6', font: SANS } },
  { id: 'matrix', label: 'Matrix', swatch: ['#000000', '#00ff66', '#007a33'], page: '#000000', waveBg: '#001a08', waveFg: '#00ff66', trim: '#b6ffcf',
    tl: { ruler: '#010d04', rulerFg: '#00ff66', loop: '#00ff66', loopInk: '#001a08', lane: '#010a04', laneAlt: '#031408', laneCur: '#063d17', mute: 'rgba(0,0,0,.35)', off: 'rgba(0,0,0,.55)', loopLane: 'rgba(0,255,102,.08)', sel: 'rgba(182,255,207,.22)', selLine: '#b6ffcf', beat: 'rgba(0,255,102,.10)', bar: 'rgba(0,255,102,.40)', clipLine: '#001a08', wave: 'rgba(0,26,8,.6)', labelBg: 'rgba(0,0,0,.8)', labelFg: '#00ff66', head: '#ffffff', font: MONO, scan: 'rgba(0,255,102,.05)' } },
  { id: 'terminator', label: 'Terminator', swatch: ['#0d0d0f', '#ff2a3c', '#ffb000'], page: '#0d0d0f', waveBg: '#0a0a0c', waveFg: '#ffb000', trim: '#ff2a3c',
    tl: { ruler: '#141518', rulerFg: '#ff5a66', loop: '#ffb000', loopInk: '#1a1200', lane: '#16171b', laneAlt: '#1c1d22', laneCur: '#3a1a1e', mute: 'rgba(0,0,0,.3)', off: 'rgba(0,0,0,.45)', loopLane: 'rgba(255,176,0,.10)', sel: 'rgba(255,176,0,.25)', selLine: '#ffb000', beat: 'rgba(255,42,60,.10)', bar: 'rgba(255,42,60,.40)', clipLine: '#0d0d0f', wave: 'rgba(13,13,15,.6)', labelBg: 'rgba(13,13,15,.82)', labelFg: '#ffe3b0', head: '#ff2a3c', font: MONO } },
  { id: 'studio', label: 'Studio Dark', swatch: ['#1a1b1f', '#f0b44a', '#2bb3a3'], page: '#1a1b1f', waveBg: '#111215', waveFg: '#4fd1c5', trim: '#f0b44a',
    tl: { ruler: '#101114', rulerFg: '#f3e9d2', loop: '#f0b44a', loopInk: '#1d1606', lane: '#212329', laneAlt: '#26282e', laneCur: '#3d3526', mute: 'rgba(0,0,0,.25)', off: 'rgba(0,0,0,.4)', loopLane: 'rgba(240,180,74,.10)', sel: 'rgba(79,209,197,.25)', selLine: '#4fd1c5', beat: 'rgba(236,230,218,.08)', bar: 'rgba(236,230,218,.28)', clipLine: '#0e0f12', wave: 'rgba(14,15,18,.6)', labelBg: 'rgba(16,17,20,.82)', labelFg: '#f3e9d2', head: '#ff6b6b', font: SANS } },
];
const LS_THEME = 'crinklecut.synth.theme';
const themeById = (id: string | null) => THEMES.find((t) => t.id === id) ?? THEMES[0];

type Attrs = Record<string, unknown>;
function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...kids: (Node | string | null | undefined | false)[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'class') el.className = String(v);
    else if (k === 'style') el.setAttribute('style', String(v));
    else if (k.includes('-') || !(k in el)) el.setAttribute(k, v === true ? '' : String(v));
    else (el as unknown as Record<string, unknown>)[k] = v;
  }
  for (const c of kids) if (c != null && c !== false) el.append(c);
  return el;
}
const btn = (label: string, onclick: () => void, cls = 'b', attrs: Attrs = {}) => h('button', { type: 'button', class: cls, onclick, ...attrs }, label);

// ---------- knob / fader: vertical drag, double-tap to reset ----------
interface KnobOpts { label: string; min: number; max: number; value: number; def: number; log?: boolean; fader?: boolean; fmt?: (v: number) => string; onChange: (v: number) => void; key?: string }
function knob(o: KnobOpts) {
  const norm = (v: number) => (o.log ? Math.log(v / o.min) / Math.log(o.max / o.min) : (v - o.min) / (o.max - o.min));
  const den = (n: number) => (o.log ? o.min * Math.pow(o.max / o.min, n) : o.min + n * (o.max - o.min));
  const fmt = o.fmt ?? ((v: number) => String(Math.round(v * 100)));
  let v = o.value;
  const val = h('span', { class: 'k-val' });
  const face = h('span', { class: o.fader ? 'k-fader' : 'k-face' }, h('span', { class: 'k-fill' }));
  const el = h('div', { class: 'knob' + (o.fader ? ' knob--fader' : ''), role: 'slider', tabindex: '0', 'aria-label': o.label, 'data-knob': o.key ?? o.label, 'data-noswipe': '' }, face, val, h('span', { class: 'k-lab' }, o.label));
  const paint = () => {
    const n = clamp(norm(v), 0, 1);
    el.style.setProperty('--n', String(n));
    val.textContent = fmt(v);
    el.setAttribute('aria-valuenow', String(Math.round(v * 1000) / 1000)); el.setAttribute('aria-valuetext', fmt(v));
  };
  const set = (nv: number, fire = true) => { v = clamp(nv, Math.min(o.min, o.max), Math.max(o.min, o.max)); paint(); if (fire) o.onChange(v); };
  let sy = 0, sn = 0, moved = false, lastTap = 0, pid = -1;
  el.addEventListener('pointerdown', (e) => { e.preventDefault(); pid = e.pointerId; el.setPointerCapture(pid); sy = e.clientY; sn = norm(v); moved = false; el.classList.add('is-drag'); });
  el.addEventListener('pointermove', (e) => {
    if (e.pointerId !== pid) return;
    const dy = sy - e.clientY;
    if (Math.abs(dy) > 3) moved = true;
    if (moved) set(den(clamp(sn + dy / (o.fader ? 130 : 160) * (e.shiftKey ? 0.2 : 1), 0, 1)));
  });
  const up = (e: PointerEvent) => {
    if (e.pointerId !== pid) return; pid = -1; el.classList.remove('is-drag');
    if (!moved) { const now = performance.now(); if (now - lastTap < 350) { set(o.def); lastTap = 0; } else lastTap = now; }
  };
  el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  el.addEventListener('keydown', (e) => {
    const d = e.key === 'ArrowUp' || e.key === 'ArrowRight' ? 0.02 : e.key === 'ArrowDown' || e.key === 'ArrowLeft' ? -0.02 : 0;
    if (d) { e.preventDefault(); set(den(clamp(norm(v) + d, 0, 1))); }
    if (e.key === 'Enter' || e.key === 'Backspace') set(o.def);
  });
  paint();
  return el;
}

export function initSynthStudio(root: HTMLElement) {
  const $ = <T extends HTMLElement = HTMLElement>(sel: string) => root.querySelector(sel) as T;
  let song: Song = loadCurrent();
  const samples = new Map<string, SampleData>();
  let actx: AudioContext | null = null, eng: Engine | null = null, transport: Transport | null = null;
  let cur = 1, panel: Panel = 'tracks', playhead = 0;
  let rec: null | { kind: 'keys' | 'mic'; ti: number; mic?: MicCapture; startBar?: number; loopWas?: boolean } = null;
  const undo: { ti: number; json: string }[] = [];
  let kbBase = 48, patSel = 0, stepPage = 0, zoom = 0, tlMode: 'edit' | 'scroll' = 'edit', selSample: string | null = null;
  let sel: { ti: number; from: number; to: number } | null = null, selClip: { ti: number; id: string } | null = null;
  let exportBusy = false, saveTimer = 0, raf = 0, selSec = 0, tipIdx = 0;
  const firstVisit = !localStorage.getItem(LS_CUR);
  let theme = themeById((() => { try { return localStorage.getItem(LS_THEME); } catch { return null; } })());
  let themePickOpen = false;
  let adv = localStorage.getItem(LS_ADV) === '1', tipsOff = localStorage.getItem(LS_TIPS) === '1';

  function loadCurrent(): Song {
    try { const s = localStorage.getItem(LS_CUR); if (s) return sanitiseSong(JSON.parse(s)); } catch { /* fall through */ }
    return genreSong('house');
  }
  const save = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { localStorage.setItem(LS_CUR, JSON.stringify(song)); } catch { toast('Couldn’t save to this device (storage full?)'); } }, 250) as unknown as number; };
  const tr = (i = cur) => song.tracks[i];
  const bpb = () => song.beatsPerBar;
  const grid = () => snapBeats(song.snap, song.beatsPerBar);

  // ---------- audio ----------
  function audio(): Engine {
    if (!actx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      actx = new AC({ latencyHint: 'interactive' });
      setSession('playback');
      eng = new Engine(actx, song, samples);
      transport = new Transport(eng, () => song);
      transport.onEnd = () => { finishRec(); renderTransport(); };
      const b = actx.createBuffer(1, 1, 22050), s = actx.createBufferSource(); s.buffer = b; s.connect(actx.destination); s.start(0); // iOS unlock
    }
    if (actx.state !== 'running') void actx.resume();
    return eng!;
  }
  function setSession(type: string) { try { const as = (navigator as unknown as { audioSession?: { type: string } }).audioSession; if (as) as.type = type; } catch { /* not supported */ } }
  root.addEventListener('pointerdown', () => audio(), { capture: true, once: true });

  function changed(o: { quiet?: boolean; mix?: boolean } = {}) {
    if (o.mix) eng?.updateMix(song);
    if (transport?.playing && !rec) transport.refresh();
    save();
    if (!o.quiet) { renderChips(); renderPanel(); }
    else drawTimeline();
  }
  function pushUndo(ti: number) { undo.push({ ti, json: JSON.stringify(song.tracks[ti]) }); if (undo.length > 60) undo.shift(); }
  function undoTrack(ti: number) {
    for (let i = undo.length - 1; i >= 0; i--) if (undo[i].ti === ti) { song.tracks[ti] = JSON.parse(undo[i].json); undo.splice(i, 1); changed({ mix: true }); toast('Undone'); return; }
    toast('Nothing to undo on this track');
  }
  let toastT = 0;
  function toast(msg: string) { const t = $('[data-toast]'); t.textContent = msg; t.classList.add('is-on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('is-on'), 2200) as unknown as number; }

  // ---------- transport ----------
  const playing = () => !!transport?.playing;
  const nowBeat = () => (playing() && actx ? transport!.beatAt(actx.currentTime - ioLatency(actx)) : playhead);
  function play(countIn = false) {
    audio();
    if (audition) stopAudition();
    if (playing()) return;
    transport!.start(playhead, countIn ? 1 : 0);
    renderTransport(); tickUI(); vizStart();
  }
  function stop() { if (!transport) return; if (rec) finishRec(); transport.stop(); renderTransport(); drawTimeline(); }
  function toggleRec() {
    if (audition) stopAudition();
    if (rec) { stop(); return; }
    const t = tr();
    if (t.kind === 'sampler' && !t.sampleId) { toast('This sampler track has no sample yet: load one or use the mic in the Sampler tab'); setPanel('sampler'); return; }
    audio(); pushUndo(cur);
    rec = { kind: 'keys', ti: cur };
    if (!playing()) play(song.countIn);
    renderTransport();
    toast(t.kind === 'drums' ? 'Recording: play the pads' : 'Recording: play the keys');
    if (panel !== 'keys' && panel !== 'drums') setPanel(t.kind === 'drums' ? 'drums' : 'keys');
  }
  function finishRec() {
    if (!rec) return;
    const r = rec; rec = null;
    if (r.kind === 'keys') for (const [id, hn] of held) if (hn.t !== null) { recordRelease(hn); hn.t = null; void id; }
    if (r.kind === 'mic' && r.mic) void finishMic(r as Required<typeof r>);
    transport?.refresh();
    renderTransport(); changed();
  }
  function regionLen() { const b = transport!.bounds(); return b.b - b.a; }

  // ---------- live notes & recording ----------
  interface Held { voice: Voice; n: number; ti: number; t: number | null; v: number }
  const held = new Map<string, Held>();
  function liveBeat(): number | null {
    if (!rec || rec.kind !== 'keys' || !playing() || !actx) return null;
    const b = transport!.beatAt(actx.currentTime - ioLatency(actx));
    if (b < 0) return b > -0.5 ? transport!.startBeat : null;
    return b;
  }
  function noteOn(id: string, n: number, v = 0.8) {
    const e = audio(), ti = cur, t = tr(ti);
    if (t.kind === 'drums') return;
    vizWake();
    noteOff(id);
    const voice = e.playNote(ti, n, actx!.currentTime, null, v);
    held.set(id, { voice, n, ti, t: rec?.ti === ti ? liveBeat() : null, v });
  }
  function noteOff(id: string) {
    const hn = held.get(id); if (!hn) return;
    held.delete(id); hn.voice.stop();
    if (hn.t !== null) recordRelease(hn);
  }
  function recordRelease(hn: Held) {
    if (!actx || !transport) return;
    const end = transport.beatAt(actx.currentTime - ioLatency(actx));
    let d = end - (hn.t as number); if (d <= 0) d += regionLen();
    const { a, b } = transport.bounds();
    const q = quantiseNote({ t: hn.t as number, d: clamp(d, 0.05, 16), n: hn.n, v: hn.v }, grid(), a, b);
    const t = tr(hn.ti);
    if (t.loopBars > 0) { const L = t.loopBars * bpb(); q.t = ((q.t % L) + L) % L; if (q.t > L - 1e-6) q.t = 0; }
    t.notes = dedupeNotes([...t.notes, q]);
    save(); drawTimeline();
  }
  function padHit(voice: DrumVoice, v = 1) {
    const e = audio(), ti = cur;
    if (tr(ti).kind !== 'drums') return;
    e.playDrum(ti, voice, actx!.currentTime, v);
    vizWake();
    const b = rec?.ti === ti ? liveBeat() : null;
    if (b !== null && transport) {
      const { a, b: e2 } = transport.bounds();
      const q = quantiseHit({ t: b, voice, v }, grid(), a, e2);
      tr(ti).hits = dedupeHits([...tr(ti).hits, q]); save(); drawTimeline();
    }
  }

  // ---------- drum pattern loop / audition ----------
  let audition: null | { ti: number; start: number; next: number; timer: number; raf: number } = null;
  const auditioning = () => !!audition;
  function startAudition() {
    const e = audio();
    if (playing()) { if (rec) finishRec(); transport!.stop(); renderTransport(); }
    stopAudition(true);
    if (tr().kind !== 'drums') return;
    audition = { ti: cur, start: actx!.currentTime + 0.06, next: 0, timer: 0, raf: 0 };
    const tick = () => {
      if (!audition) return;
      const t = song.tracks[audition.ti]; if (!t || t.kind !== 'drums') { stopAudition(); return; }
      const bs = beatSec(song), barLen = bpb() * bs, spb = stepsPerBar(song), p = t.patterns[patSel];
      while (audition.start + audition.next * barLen < actx!.currentTime + 0.15) {
        const t0 = audition.start + audition.next * barLen;
        for (const v of DRUM_VOICES) for (let i = 0; i < spb; i++) { const vel = p[v]?.[i] || 0; if (vel > 0) e.playDrum(audition.ti, v, t0 + i * 0.25 * bs, vel); }
        audition.next++;
      }
    };
    tick();
    audition.timer = setInterval(tick, 25) as unknown as number;
    const frame = () => {
      if (!audition) return;
      const bs = beatSec(song), lin = (actx!.currentTime - ioLatency(actx!) - audition.start) / bs;
      const spb = stepsPerBar(song);
      const step = lin >= 0 ? Math.floor(((lin % bpb()) + bpb()) % bpb() / bpb() * spb) : -1;
      root.querySelectorAll('.step.is-loop').forEach((x) => { if (Number((x as HTMLElement).dataset.step!.split(':')[1]) !== step) x.classList.remove('is-loop'); });
      if (step >= 0 && panel === 'drums') root.querySelectorAll('[data-step$=":' + step + '"]').forEach((x) => x.classList.add('is-loop'));
      audition.raf = requestAnimationFrame(frame);
    };
    audition.raf = requestAnimationFrame(frame);
    vizStart(); renderDrums(); renderTransport();
  }
  function stopAudition(quiet = false) {
    if (!audition) return;
    clearInterval(audition.timer); cancelAnimationFrame(audition.raf); audition = null;
    eng?.stopAll();
    root.querySelectorAll('.step.is-loop').forEach((x) => x.classList.remove('is-loop'));
    if (!quiet) { renderDrums(); renderTransport(); }
  }
  function toggleAudition() { if (audition) stopAudition(); else startAudition(); }

  // ---------- sound visualiser ----------
  type VizMode = 'bars' | 'wave' | 'mirror';
  const VIZ_MODES: VizMode[] = ['bars', 'wave', 'mirror'], VIZ_LABEL: Record<VizMode, string> = { bars: 'Bars', wave: 'Wave', mirror: 'Mirror' };
  const LS_VIZ = 'crinklecut.synth.viz';
  let vizMode: VizMode = (() => { try { const m = localStorage.getItem(LS_VIZ) as VizMode; return VIZ_MODES.includes(m) ? m : 'bars'; } catch { return 'bars'; } })();
  let vizRaf = 0, vizLiveUntil = 0, vizPeaks: number[] = [], vizLast = 0;
  const VIZ_STYLE: Record<ThemeId, { bg: string; grid: string; lo: string; hi: string; peak: string; wave: string; glow: number; label: string }> = {
    paper: { bg: '#15161d', grid: 'rgba(255,250,240,.10)', lo: '#48cae4', hi: '#ff7a59', peak: '#f2c94c', wave: '#fffaf0', glow: 0, label: 'rgba(255,250,240,.7)' },
    cyberpunk: { bg: '#07051a', grid: 'rgba(0,240,255,.10)', lo: '#00f0ff', hi: '#ff2bd6', peak: '#ffffff', wave: '#00f0ff', glow: 10, label: 'rgba(255,120,230,.85)' },
    matrix: { bg: '#000a03', grid: 'rgba(0,255,102,.10)', lo: '#007a33', hi: '#00ff66', peak: '#d6ffe4', wave: '#00ff66', glow: 8, label: 'rgba(0,255,102,.8)' },
    terminator: { bg: '#0a0a0c', grid: 'rgba(255,42,60,.12)', lo: '#ff2a3c', hi: '#ffb000', peak: '#ffe3b0', wave: '#ff4d5c', glow: 8, label: 'rgba(255,176,0,.85)' },
    studio: { bg: '#0e0f12', grid: 'rgba(236,230,218,.08)', lo: '#2bb3a3', hi: '#f0b44a', peak: '#fff3d6', wave: '#f0b44a', glow: 4, label: 'rgba(236,230,218,.65)' },
  };
  const vizCanvas = () => $<HTMLCanvasElement>('[data-viz]');
  function vizActive() { return playing() || auditioning() || performance.now() < vizLiveUntil; }
  function vizWake() { vizLiveUntil = performance.now() + 2000; vizStart(); }
  function vizStart() { if (!vizRaf && !document.hidden) vizRaf = requestAnimationFrame(vizFrame); }
  function vizFrame(now: number) {
    vizRaf = 0;
    drawViz(now, vizActive());
    if (vizActive()) vizRaf = requestAnimationFrame(vizFrame);
    else drawViz(now, false); // settle on the idle display
  }
  function drawViz(now: number, active: boolean) {
    const cv = vizCanvas(); if (!cv) return;
    const W = cv.clientWidth, H = cv.clientHeight; if (!W || !H) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    const g = cv.getContext('2d')!; g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const S = VIZ_STYLE[theme.id];
    g.fillStyle = S.bg; g.fillRect(0, 0, W, H);
    g.strokeStyle = S.grid; g.lineWidth = 1; g.beginPath();
    for (let x = 0.5; x < W; x += 16) { g.moveTo(x, 0); g.lineTo(x, H); }
    for (let y = 0.5; y < H; y += 12) { g.moveTo(0, y); g.lineTo(W, y); }
    g.stroke();
    const dt = Math.min(0.1, (now - vizLast) / 1000 || 0.016); vizLast = now;
    const pad = 5, top = 4, bottom = H - 4, innerH = bottom - top;
    const an = eng?.analyser ?? null;
    const grad = g.createLinearGradient(0, bottom, 0, top); grad.addColorStop(0, S.lo); grad.addColorStop(1, S.hi);
    g.shadowColor = S.hi; g.shadowBlur = active ? S.glow : 0;
    if (vizMode === 'wave') {
      const n = an?.fftSize ?? 512, data = new Uint8Array(n);
      if (active && an) eng!.getWaveformData(data); else data.fill(128);
      g.strokeStyle = S.wave; g.lineWidth = 2; g.beginPath();
      for (let i = 0; i < n; i++) { const x = pad + (i / (n - 1)) * (W - pad * 2), y = top + (data[i] / 255) * innerH; if (i) g.lineTo(x, y); else g.moveTo(x, y); }
      g.stroke();
    } else {
      const bins = an?.frequencyBinCount ?? 256, freq = new Uint8Array(bins);
      if (active && an) eng!.getFrequencyData(freq);
      const gap = 2, bars = Math.max(12, Math.min(48, Math.floor((W - pad * 2) / 7))), bw = (W - pad * 2 - gap * (bars - 1)) / bars;
      const mirror = vizMode === 'mirror';
      const half = mirror ? innerH / 2 : innerH, mid = top + innerH / 2;
      const seg = 4;
      if (vizPeaks.length !== bars) vizPeaks = new Array(bars).fill(0);
      const usable = Math.floor(bins * 0.72);
      for (let i = 0; i < bars; i++) {
        const a = Math.floor(Math.pow(i / bars, 1.6) * usable), b = Math.max(a + 1, Math.floor(Math.pow((i + 1) / bars, 1.6) * usable));
        let m = 0; for (let k = a; k < b; k++) m = Math.max(m, freq[k]);
        const v = active ? Math.min(1, Math.pow(m / 255, 1.2) * 1.05) : 0;
        vizPeaks[i] = Math.max(v, vizPeaks[i] - dt * 0.55);
        const x = pad + i * (bw + gap);
        if (!active) {
          g.fillStyle = S.grid; g.fillRect(x, mirror ? mid - 1.5 : bottom - 3, bw, 3);
          continue;
        }
        const lit = Math.round(v * half / seg) * seg;
        g.fillStyle = grad;
        for (let y = 0; y < lit; y += seg) {
          if (mirror) { g.fillRect(x, mid - y - seg + 1, bw, seg - 1); g.fillRect(x, mid + y, bw, seg - 1); }
          else g.fillRect(x, bottom - y - seg + 1, bw, seg - 1);
        }
        // dim unlit segments for the LED look
        g.fillStyle = S.grid;
        for (let y = lit; y < half - seg + 1; y += seg) {
          if (mirror) { g.fillRect(x, mid - y - seg + 1, bw, seg - 1); g.fillRect(x, mid + y, bw, seg - 1); }
          else g.fillRect(x, bottom - y - seg + 1, bw, seg - 1);
        }
        const pk = Math.max(0, vizPeaks[i] * half - 2);
        if (vizPeaks[i] > 0.02) {
          g.fillStyle = S.peak;
          if (mirror) { g.fillRect(x, mid - pk - 2, bw, 2); g.fillRect(x, mid + pk, bw, 2); }
          else g.fillRect(x, bottom - pk - 2, bw, 2);
        }
      }
    }
    g.shadowBlur = 0;
    // mode label
    g.font = '800 9px ui-rounded, system-ui, sans-serif';
    const label = VIZ_LABEL[vizMode] + (active ? '' : ' · idle');
    const lw = g.measureText(label).width + 10;
    g.fillStyle = 'rgba(0,0,0,.55)'; g.beginPath(); g.roundRect(W - lw - 5, 4, lw, 13, 6); g.fill();
    g.fillStyle = S.label; g.textBaseline = 'middle'; g.fillText(label, W - lw, 10.5);
  }
  function cycleViz() {
    vizMode = VIZ_MODES[(VIZ_MODES.indexOf(vizMode) + 1) % VIZ_MODES.length];
    try { localStorage.setItem(LS_VIZ, vizMode); } catch { /* */ }
    vizPeaks = [];
    drawViz(performance.now(), vizActive());
    toast('Visualiser: ' + VIZ_LABEL[vizMode]);
  }

  // ---------- themes & new song ----------
  function applyTheme(id: ThemeId, persist = true) {
    theme = themeById(id);
    const html = document.documentElement;
    html.setAttribute('data-ss-theme', theme.id);
    root.setAttribute('data-ss-theme', theme.id);
    document.body?.setAttribute('data-ss-theme', theme.id);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme.page);
    if (persist) { try { localStorage.setItem(LS_THEME, theme.id); } catch { /* private mode */ } }
    renderThemePickers();
    drawTimeline();
    if (panel === 'sampler') renderPanel();
  }
  function themeButtons() {
    return THEMES.map((t) => h('button', { type: 'button', class: 'theme-opt', 'data-theme': t.id, 'aria-pressed': String(t.id === theme.id),
      onclick: () => { applyTheme(t.id); toast('Theme: ' + t.label); } },
      h('span', { class: 'theme-sw', 'aria-hidden': 'true' }, ...t.swatch.map((c) => h('i', { style: 'background:' + c }))), t.label));
  }
  function renderThemePickers() {
    const pick = $('[data-theme-picker]');
    pick.hidden = !themePickOpen;
    pick.replaceChildren(h('span', { class: 'seg-l plain' }, 'Appearance'), ...themeButtons());
    const tb = root.querySelector('[data-theme-btn]');
    tb?.setAttribute('aria-expanded', String(themePickOpen));
    tb?.setAttribute('aria-pressed', String(themePickOpen));
    root.querySelector('[data-song-themes]')?.replaceChildren(...themeButtons());
  }

  // ---------- top bar ----------
  // ---------- top bar ----------
  function renderTop() {
    const snap = $('[data-snap]'); snap.replaceChildren(h('span', { class: 'seg-l' }, 'Snap'),
      ...SNAPS.map((s) => btn(SNAP_LABEL[s], () => { song.snap = s; changed(); renderTop(); }, 'seg-b', { 'aria-pressed': String(song.snap === s), 'data-snap-v': s })));
    $('[data-loop]').setAttribute('aria-pressed', String(song.loop.on));
    $('[data-loop]').textContent = song.loop.on ? '🔁 Loop ' + (song.loop.start + 1) + '–' + song.loop.end : '🔁 Loop';
    $('[data-metro]').setAttribute('aria-pressed', String(song.metronome));
    $('[data-countin]').setAttribute('aria-pressed', String(song.countIn));
    $('[data-adv]').setAttribute('aria-pressed', String(adv)); root.classList.toggle('is-adv', adv);
    $('[data-bpm]').firstChild!.textContent = String(song.bpm);
    renderTransport();
  }
  function renderTransport() {
    const p = $('[data-play]'), r = $('[data-rec]');
    p.textContent = playing() ? '■' : '▶'; p.setAttribute('aria-label', playing() ? 'Stop' : 'Play'); p.classList.toggle('is-on', playing());
    r.classList.toggle('is-on', !!rec); r.setAttribute('aria-pressed', String(!!rec));
    root.classList.toggle('is-playing', playing()); root.classList.toggle('is-rec', !!rec);
    $('[data-rec-hint]').textContent = rec ? (rec.kind === 'mic' ? '🎙 Mic → track ' : '● Track ') + (rec.ti + 1) : '';
    showPos();
  }
  function showPos() {
    const b = nowBeat();
    $('[data-pos]').textContent = b < 0 ? 'Count-in ' + Math.ceil(-b) : Math.floor(b / bpb()) + 1 + '.' + (Math.floor(b % bpb()) + 1);
  }
  function setBpm(v: number) {
    const was = playing() && actx ? transport!.beatAt(actx.currentTime) : null;
    song.bpm = clamp(Math.round(v), 40, 240);
    if (was !== null && was >= 0) { transport!.stop(); playhead = was; transport!.start(was, 0); }
    changed({ mix: true, quiet: true }); renderTop();
  }
  function bindTop() {
    $('[data-play]').addEventListener('click', () => (playing() ? stop() : play(false)));
    $('[data-rec]').addEventListener('click', () => toggleRec());
    $('[data-home]').addEventListener('click', () => { const was = playing(); if (was) stop(); playhead = song.loop.on ? song.loop.start * bpb() : 0; showPos(); drawTimeline(); if (was) play(); });
    $('[data-loop]').addEventListener('click', () => { song.loop.on = !song.loop.on; changed({ quiet: true }); renderTop(); });
    $('[data-metro]').addEventListener('click', () => { song.metronome = !song.metronome; changed({ quiet: true }); renderTop(); });
    $('[data-countin]').addEventListener('click', () => { song.countIn = !song.countIn; changed({ quiet: true }); renderTop(); });
    $('[data-new-top]').addEventListener('click', () => { showStart(true); window.scrollTo({ top: 0 }); });
    $('[data-theme-btn]').addEventListener('click', () => { themePickOpen = !themePickOpen; renderThemePickers(); });
    $('[data-adv]').addEventListener('click', () => { adv = !adv; localStorage.setItem(LS_ADV, adv ? '1' : '0'); renderTop(); renderPanel(); toast(adv ? 'Advanced controls on' : 'Advanced controls hidden'); });
    $('[data-bpm-down]').addEventListener('click', () => setBpm(song.bpm - 1));
    $('[data-bpm-up]').addEventListener('click', () => setBpm(song.bpm + 1));
    $('[data-bpm]').addEventListener('click', () => { const v = prompt('Tempo (BPM, 40–240)', String(song.bpm)); if (v && isFinite(Number(v))) setBpm(Number(v)); });
    $('[data-tabs]').replaceChildren(...PANELS.map(([p, l]) => btn(l, () => { setPanel(p); if (window.innerWidth < 900 || window.innerHeight < 500) $('[data-tabs]').scrollIntoView({ block: 'start' }); }, 'tab', { role: 'tab', 'data-tab': p })));
  }
  function renderChips() {
    $('[data-chips]').replaceChildren(...song.tracks.map((t, i) => btn('', () => selectTrack(i), 'chip', { 'aria-pressed': String(i === cur), style: '--c:' + t.colour, 'aria-label': 'Track ' + (i + 1) + ': ' + t.name, 'data-chip': String(i) })));
    root.querySelectorAll<HTMLElement>('[data-chip]').forEach((c, i) => { const t = song.tracks[i]; c.append(h('b', {}, String(i + 1)), h('span', {}, KIND_ICON[t.kind]), h('small', {}, t.name)); c.classList.toggle('is-muted', t.mute); });
  }
  function selectTrack(i: number) { if (audition && audition.ti !== i) stopAudition(true); cur = i; sel = null; selClip = null; renderChips(); renderPanel(); }
  function setPanel(p: Panel) {
    panel = p;
    root.querySelectorAll<HTMLElement>('[data-tab]').forEach((t) => t.setAttribute('aria-selected', String(t.dataset.tab === p)));
    root.querySelectorAll<HTMLElement>('[data-panel]').forEach((el) => (el.hidden = el.dataset.panel !== p));
    renderPanel();
  }
  function renderPanel() {
    ({ tracks: renderTracks, keys: renderKeys, drums: renderDrums, sampler: renderSampler, mixer: renderMixer, song: renderSongPanel } as const)[panel]();
  }

  // ---------- Tracks: timeline ----------
  const RULER = 40, LANE = 46, BAND = 16;
  const tlWrap = () => $('[data-tlwrap]'), tlCanvas = () => $<HTMLCanvasElement>('[data-timeline]');
  function layout() { const w = tlWrap().clientWidth || 360; const p = zoom > 0 ? zoom : Math.max(22, w / song.bars); return { p, W: Math.max(w, Math.ceil(p * song.bars)), H: RULER + 8 * LANE }; }
  const peaksCache = new Map<string, Float32Array>();
  function clipPeaks(c: Clip, px: number) {
    const k = c.sampleId + ':' + c.offset + ':' + c.bars + ':' + Math.round(px);
    let pk = peaksCache.get(k); if (pk) return pk;
    const s = samples.get(c.sampleId); pk = new Float32Array(Math.max(1, Math.round(px)));
    if (s) { const a = Math.floor(c.offset * s.sr), len = Math.floor(c.bars * barSec(song) * s.sr), step = Math.max(1, len / pk.length);
      for (let i = 0; i < pk.length; i++) { let m = 0; const i0 = a + Math.floor(i * step); for (let j = 0; j < step; j += Math.max(1, step / 24)) { const x = Math.abs(s.data[i0 + Math.floor(j)] || 0); if (x > m) m = x; } pk[i] = m; } }
    peaksCache.set(k, pk); return pk;
  }
  function drawTimeline() {
    if (panel !== 'tracks') return;
    const cv = tlCanvas(); if (!cv) return;
    const { p, W, H } = layout(), dpr = Math.min(2, window.devicePixelRatio || 1);
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); cv.style.width = W + 'px'; cv.style.height = H + 'px'; }
    const g = cv.getContext('2d')!; g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    const B = bpb(), beatPx = p / B;
    // ruler
    const T = theme.tl;
    g.fillStyle = T.ruler; g.fillRect(0, 0, W, RULER);
    g.textBaseline = 'middle';
    // section band
    let sx0 = 0;
    song.sections.forEach((s, i) => {
      const x = sx0 * p, w = s.bars * p; sx0 += s.bars;
      g.fillStyle = secColour(s.name); g.fillRect(x + 1, 1, w - 2, BAND - 2);
      if (i === selSec) { g.strokeStyle = '#1d1d2b'; g.lineWidth = 2; g.strokeRect(x + 2, 2, w - 4, BAND - 4); }
      g.fillStyle = '#2b2d42'; g.font = '800 10px ' + T.font;
      g.save(); g.beginPath(); g.rect(x, 0, w, BAND); g.clip(); g.fillText(s.name, x + 5, BAND / 2 + 1); g.restore();
    });
    if (song.loop.on) { g.fillStyle = T.loop; g.fillRect(song.loop.start * p, BAND + 3, (song.loop.end - song.loop.start) * p, RULER - BAND - 6); }
    g.font = '700 11px ' + T.font;
    const every = p > 22 ? 1 : p > 11 ? 2 : 4;
    for (let b = 0; b < song.bars; b++) { const inLoop = song.loop.on && b >= song.loop.start && b < song.loop.end; g.fillStyle = inLoop ? T.loopInk : T.rulerFg; if (b % every === 0) g.fillText(String(b + 1), b * p + 4, (BAND + RULER) / 2); }
    for (const f of song.fx) { g.fillStyle = f.kind === 'riser' ? '#ff7a59' : '#48cae4'; g.beginPath(); g.moveTo(f.bar * p, RULER); g.lineTo((f.bar + f.bars) * p, RULER); g.lineTo((f.bar + f.bars) * p, RULER - 7); g.fill(); }
    // lanes
    song.tracks.forEach((t, i) => {
      const y = RULER + i * LANE;
      g.fillStyle = i === cur ? T.laneCur : i % 2 ? T.laneAlt : T.lane; g.fillRect(0, y, W, LANE);
      if (t.mute || (song.tracks.some((x) => x.solo) && !t.solo)) { g.fillStyle = T.mute; g.fillRect(0, y, W, LANE); }
    });
    { let b0 = 0; for (const s of song.sections) { song.tracks.forEach((_, i) => { if (s.on[i] === false) { g.fillStyle = T.off; g.fillRect(b0 * p, RULER + i * LANE, s.bars * p, LANE); } }); b0 += s.bars; } }
    if (song.loop.on) { g.fillStyle = T.loopLane; g.fillRect(song.loop.start * p, RULER, (song.loop.end - song.loop.start) * p, 8 * LANE); }
    if (sel) { g.fillStyle = T.sel; g.fillRect(sel.from * p, RULER + sel.ti * LANE, (sel.to - sel.from) * p, LANE); g.strokeStyle = T.selLine; g.lineWidth = 2; g.strokeRect(sel.from * p + 1, RULER + sel.ti * LANE + 1, (sel.to - sel.from) * p - 2, LANE - 2); }
    // grid: beats, then bars on top
    if (beatPx >= 6) { g.strokeStyle = T.beat; g.lineWidth = 1; g.beginPath(); for (let k = 0; k < song.bars * B; k++) if (k % B) { const x = Math.round(k * beatPx) + 0.5; g.moveTo(x, RULER); g.lineTo(x, H); } g.stroke(); }
    g.strokeStyle = T.bar; g.lineWidth = 1; g.beginPath(); for (let b = 0; b <= song.bars; b++) { const x = Math.round(b * p) + 0.5; g.moveTo(x, RULER); g.lineTo(x, H); } g.stroke();
    // content
    song.tracks.forEach((t, i) => {
      const y = RULER + i * LANE;
      for (const c of t.clips) {
        const x0 = c.bar * p, w = c.bars * p, isSel = selClip?.id === c.id;
        g.fillStyle = t.colour; g.globalAlpha = 0.85; g.beginPath(); g.roundRect(x0 + 1, y + 4, w - 2, LANE - 8, 6); g.fill(); g.globalAlpha = 1;
        const pk = clipPeaks(c, w - 4); g.fillStyle = T.wave;
        for (let k = 0; k < pk.length; k++) { const hh = Math.max(1, pk[k] * (LANE - 14)); g.fillRect(x0 + 2 + k, y + LANE / 2 - hh / 2, 1, hh); }
        g.strokeStyle = T.clipLine; g.lineWidth = isSel ? 3 : 1.5; g.beginPath(); g.roundRect(x0 + 1, y + 4, w - 2, LANE - 8, 6); g.stroke();
        if (isSel) { g.fillStyle = T.clipLine; g.fillRect(x0 + w - 9, y + 12, 5, LANE - 24); }
      }
      if (t.kind === 'drums') {
        const hits = expandDrums(song, t), row = (LANE - 10) / DRUM_VOICES.length;
        g.fillStyle = t.colour;
        for (const ht of hits) g.fillRect(ht.t * beatPx, y + 5 + DRUM_VOICES.indexOf(ht.voice) * row, Math.max(2, beatPx / 4 - 1), Math.max(2, row - 1));
      } else if (t.notes.length) {
        const notes = expandNotes(song, t);
        let lo = 127, hi = 0; for (const n of notes) { lo = Math.min(lo, n.n); hi = Math.max(hi, n.n); }
        lo -= 2; hi += 2; const rng = Math.max(6, hi - lo);
        g.fillStyle = t.colour; g.strokeStyle = T.clipLine; g.lineWidth = 1;
        for (const n of notes) { if (!trackOn(song, i, Math.floor(n.t / B))) continue; const ny = y + 5 + (1 - (n.n - lo) / rng) * (LANE - 14); g.fillRect(n.t * beatPx, ny, Math.max(2, n.d * beatPx - 1), 4); g.strokeRect(n.t * beatPx + 0.5, ny + 0.5, Math.max(2, n.d * beatPx - 1), 4); }
      }
    });
    // lane labels pinned to the left edge of the view
    const sx = tlWrap().scrollLeft;
    song.tracks.forEach((t, i) => {
      const y = RULER + i * LANE, label = i + 1 + ' ' + KIND_ICON[t.kind] + ' ' + t.name;
      g.font = '700 11px ' + T.font; const w = g.measureText(label).width + 10;
      g.fillStyle = T.labelBg; g.fillRect(sx + 2, y + 2, w, 15); g.fillStyle = T.labelFg; g.fillText(label, sx + 7, y + 10);
    });
    // playhead
    const ph = nowBeat();
    if (ph >= 0) { const x = ph * beatPx; g.strokeStyle = T.head; g.lineWidth = 2; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); g.fillStyle = T.head; g.beginPath(); g.moveTo(x - 6, 0); g.lineTo(x + 6, 0); g.lineTo(x, 9); g.fill(); }
    if (T.scan) { g.fillStyle = T.scan; for (let y = RULER; y < H; y += 3) g.fillRect(0, y, W, 1); }
  }
  function bindTimeline() {
    const cv = tlCanvas(), wrap = tlWrap();
    wrap.addEventListener('scroll', () => drawTimeline(), { passive: true });
    let drag: null | { mode: 'ruler' | 'range' | 'move' | 'trim' | 'tap'; x0: number; y0: number; ti: number; bar0: number; clip?: Clip; orig?: number; moved: boolean; pid: number } = null;
    const at = (e: PointerEvent) => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    cv.addEventListener('pointerdown', (e) => {
      const { x, y } = at(e), { p } = layout();
      const ti = y < RULER ? -1 : clamp(Math.floor((y - RULER) / LANE), 0, 7), barF = x / p;
      drag = { mode: 'tap', x0: x, y0: y, ti, bar0: barF, moved: false, pid: e.pointerId };
      if (ti < 0) drag.mode = 'ruler';
      else {
        const c = tr(ti).clips.find((c) => barF >= c.bar && barF < c.bar + c.bars);
        if (c) { drag.clip = c; drag.mode = x > (c.bar + c.bars) * p - 18 ? 'trim' : 'move'; drag.orig = drag.mode === 'trim' ? c.bars : c.bar; }
        else drag.mode = 'range';
      }
      if (tlMode === 'edit') { cv.setPointerCapture(e.pointerId); e.preventDefault(); }
    });
    cv.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.pid) return;
      const { x, y } = at(e), { p } = layout();
      if (Math.hypot(x - drag.x0, y - drag.y0) > 8) drag.moved = true;
      if (!drag.moved || tlMode !== 'edit') return;
      const barF = x / p;
      if (drag.mode === 'ruler') { const l = snapLoop(drag.bar0, barF, song.bars); song.loop = { on: true, ...l }; renderTop(); }
      else if (drag.mode === 'range') { const a = clamp(Math.floor(Math.min(drag.bar0, barF)), 0, song.bars - 1), b = clamp(Math.floor(Math.max(drag.bar0, barF)) + 1, a + 1, song.bars); sel = { ti: drag.ti, from: a, to: b }; selClip = null; }
      else if (drag.clip && drag.mode === 'move') { if (!selClip || selClip.id !== drag.clip.id) { pushUndo(drag.ti); selClip = { ti: drag.ti, id: drag.clip.id }; sel = null; } drag.clip.bar = snapClipBar(drag.orig! + (x - drag.x0) / p, drag.clip.bars, song.bars); }
      else if (drag.clip && drag.mode === 'trim') {
        if (!selClip || selClip.id !== drag.clip.id) { pushUndo(drag.ti); selClip = { ti: drag.ti, id: drag.clip.id }; sel = null; }
        const s = samples.get(drag.clip.sampleId), maxBars = s ? Math.max(1, Math.ceil((s.data.length / s.sr - drag.clip.offset) / barSec(song) - 0.01)) : 64;
        drag.clip.bars = snapClipLength(drag.orig! + (x - drag.x0) / p, drag.clip, song.bars, maxBars);
      }
      drawTimeline();
    });
    const up = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.pid) return;
      const d = drag; drag = null;
      const { p } = layout();
      if (!d.moved) {
        if (d.mode === 'ruler' && d.y0 < BAND) { const si = sectionAt(song, Math.floor(d.x0 / p)); if (si >= 0) { selSec = si; renderTracks(); } return; }
        if (d.mode === 'ruler') { const g2 = grid() || 0.25; playhead = clamp(Math.floor((d.x0 / p) * bpb() / g2) * g2, 0, songBeats(song) - g2); if (playing()) { stop(); play(); } showPos(); }
        else { if (d.ti !== cur) { cur = d.ti; renderChips(); } sel = null; selClip = d.clip ? { ti: d.ti, id: d.clip.id } : null; }
        renderTracks(); return;
      }
      if (tlMode !== 'edit') return;
      changed({ quiet: true }); renderTracks();
    };
    cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', (e) => { if (drag && e.pointerId === drag.pid) drag = null; });
    new ResizeObserver(() => drawTimeline()).observe(wrap);
  }
  // ---------- arranger ----------
  function arrange(next: (Section & { src?: string | null })[], keepSel?: number) {
    if (playing()) stop();
    rearrange(song, next);
    selSec = clamp(keepSel ?? selSec, 0, song.sections.length - 1);
    playhead = Math.min(playhead, songBeats(song) - 1);
    peaksCache.clear(); changed(); renderTop();
  }
  const cloneSecs = () => song.sections.map((s) => ({ ...s, on: s.on.slice(), src: s.id as string | null }));
  function renderArranger() {
    const box = $('[data-arranger]'), secs = song.sections;
    if (!secs.length) { box.replaceChildren(); return; }
    selSec = clamp(selSec, 0, secs.length - 1);
    const sec = secs[selSec];
    const head = secs.map((s, i) => h('button', { type: 'button', class: 'arr-block', style: '--c:' + secColour(s.name), 'aria-pressed': String(i === selSec), 'data-section': String(i), 'aria-label': s.name + ', ' + s.bars + ' bars' }, h('b', {}, s.name), h('small', {}, s.bars + ' bars')));
    const grid = h('div', { class: 'arr-grid', style: '--n:' + secs.length, 'data-noswipe': '', 'data-arr-grid': '' },
      h('span', { class: 'arr-corner' }, 'Tracks ↓  Sections →'), ...head,
      ...song.tracks.flatMap((t, ti) => [
        h('button', { type: 'button', class: 'arr-tl', style: '--c:' + t.colour, onclick: () => selectTrack(ti), 'aria-pressed': String(ti === cur) }, h('b', {}, String(ti + 1)), h('span', { class: 'k-ic' }, ' ' + KIND_ICON[t.kind]), ' ' + t.name),
        ...secs.map((s, si) => h('button', { type: 'button', class: 'arr-cell', 'aria-pressed': String(s.on[ti] !== false), style: '--c:' + t.colour, 'aria-label': t.name + ' in ' + s.name + (s.on[ti] !== false ? ': playing' : ': off'), 'data-cell': si + ':' + ti,
          onclick: () => { s.on[ti] = s.on[ti] === false; selSec = si; changed(); } }, s.on[ti] !== false ? '●' : '')),
      ]));
    // drag a section header sideways to move it (whole sections, so it always lands on a bar line)
    let drag: { from: number; x: number; moved: boolean; pid: number } | null = null;
    grid.addEventListener('pointerdown', (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-section]'); if (!b) return; e.preventDefault(); drag = { from: Number(b.dataset.section), x: e.clientX, moved: false, pid: e.pointerId }; b.setPointerCapture(e.pointerId); });
    grid.addEventListener('pointermove', (e) => { if (drag && e.pointerId === drag.pid && Math.abs(e.clientX - drag.x) > 12) { drag.moved = true; grid.classList.add('is-dragging'); } });
    grid.addEventListener('pointerup', (e) => {
      if (!drag || e.pointerId !== drag.pid) return;
      const d = drag; drag = null; grid.classList.remove('is-dragging');
      if (!d.moved) { selSec = d.from; renderTracks(); return; }
      const cells = [...grid.querySelectorAll<HTMLElement>('[data-section]')].map((c) => c.getBoundingClientRect());
      let to = cells.findIndex((r) => e.clientX < r.left + r.width / 2); if (to < 0) to = cells.length;
      if (to > d.from) to--;
      if (to === d.from) return;
      const next = cloneSecs(); const [m] = next.splice(d.from, 1); next.splice(to, 0, m); arrange(next, to); toast(m.name + ' moved');
    });
    const st = sectionStart(song, selSec);
    const acts = h('div', { class: 'row arr-acts' },
      h('select', { class: 'b', 'aria-label': 'Section name', 'data-sec-name': '', onchange: (ev: Event) => { sec.name = (ev.target as HTMLSelectElement).value; changed(); } }, ...[...new Set([...SECTION_NAMES, sec.name])].map((n) => h('option', { value: n, selected: n === sec.name }, n))),
      h('div', { class: 'seg' }, ...[4, 8, 16].map((n) => btn(n + ' bars', () => { const next = cloneSecs(); next[selSec].bars = n; arrange(next); }, 'seg-b', { 'aria-pressed': String(sec.bars === n), 'data-sec-bars': String(n) }))),
      btn('◂', () => { if (selSec === 0) return; const next = cloneSecs(); const [m] = next.splice(selSec, 1); next.splice(selSec - 1, 0, m); arrange(next, selSec - 1); }, 'b', { 'aria-label': 'Move section earlier' }),
      btn('▸', () => { if (selSec >= secs.length - 1) return; const next = cloneSecs(); const [m] = next.splice(selSec, 1); next.splice(selSec + 1, 0, m); arrange(next, selSec + 1); }, 'b', { 'aria-label': 'Move section later' }),
      btn('📑 Duplicate', () => { const next = cloneSecs(); next.splice(selSec + 1, 0, { ...next[selSec], id: uid(), on: next[selSec].on.slice() }); arrange(next, selSec + 1); toast('Section duplicated'); }, 'b', { 'data-sec-dup': '' }),
      btn('＋ Add', () => { const next = cloneSecs(); next.splice(selSec + 1, 0, newSection(song, 'Drop', 8)); arrange(next, selSec + 1); }, 'b', { 'data-sec-add': '' }),
      btn('🗑', () => { if (secs.length < 2) { toast('A song needs at least one section'); return; } if (!confirm('Delete the ' + sec.name + ' section?')) return; const next = cloneSecs(); next.splice(selSec, 1); arrange(next, selSec - 1); }, 'b b--warn', { 'aria-label': 'Delete section' }),
    );
    const helpers = h('div', { class: 'row arr-acts' },
      btn('▶ Play from here', () => { if (playing()) stop(); playhead = st * bpb(); play(); }, 'b'),
      btn('🔁 Loop it', () => { song.loop = { on: true, start: st, end: st + sec.bars }; changed({ quiet: true }); renderTop(); if (!playing()) { playhead = st * bpb(); play(); } }, 'b', { 'data-sec-loop': '' }),
      btn('✨ Make it a build', () => { makeBuild(song, selSec); changed(); toast('Riser, filter sweep and drum fill added to the ' + sec.name); }, 'b', { 'data-make-build': '' }),
      btn('🥁 Fill at the end', () => { const ti = tr().kind === 'drums' ? cur : song.tracks.findIndex((t, i) => t.kind === 'drums' && sec.on[i] && t.name !== 'Kick'); if (ti < 0) { toast('Switch on a drum track in this section first'); return; } pushUndo(ti); addFill(song, ti, st + sec.bars - 1); changed(); toast('Fill added to bar ' + (st + sec.bars)); }, 'b', { 'data-fill': '' }),
      song.fx.some((f) => f.bar >= st && f.bar < st + sec.bars) ? btn('Remove FX', () => { song.fx = song.fx.filter((f) => f.bar < st || f.bar >= st + sec.bars); changed(); }, 'b b--ghost') : '',
    );
    const tips = tipsFor(song, selSec, cur);
    const tipEl = tipsOff ? btn('💡 Show tips', () => { tipsOff = false; localStorage.setItem(LS_TIPS, '0'); renderTracks(); }, 'b b--ghost tip-show') :
      h('div', { class: 'tip', 'data-tip': '', role: 'note' }, h('span', {}, '💡 ' + tips[tipIdx % tips.length]),
        btn('Next tip', () => { tipIdx++; renderTracks(); }, 'b b--ghost'), btn('✕', () => { tipsOff = true; localStorage.setItem(LS_TIPS, '1'); renderTracks(); }, 'b b--ghost', { 'aria-label': 'Hide tips' }));
    box.replaceChildren(tipEl, h('div', { class: 'arr-scroll' }, grid), h('p', { class: 'small' }, h('b', {}, sec.name), ' · bars ' + (st + 1) + '–' + (st + sec.bars) + '. Tap squares to switch tracks on or off here. Drag a section name to move it.'), acts, helpers);
  }

  // ---------- start screen & walkthrough ----------
  function showStart(canClose: boolean) {
    const el = $('[data-start]');
    el.hidden = false;
    const pick = (g: Genre | 'empty') => { adopt(genreSong(g)); el.hidden = true; setPanel('tracks'); if (!localStorage.getItem(LS_TOUR)) showTour(0); else toast(g === 'empty' ? 'Blank song ready' : GENRES[g as Genre].name + ' template ready: press ▶'); };
    el.replaceChildren(h('div', { class: 'start-card', role: 'dialog', 'aria-label': 'Start a new song' },
      h('h2', {}, 'Start a new song'),
      h('p', { class: 'small' }, 'Pick a style and you’ll get a ready-made track to play with: drums, bass, chords and a full arrangement. Change anything you like.'),
      h('div', { class: 'genres' }, ...(Object.keys(GENRES) as Genre[]).map((g) => h('button', { type: 'button', class: 'genre', style: '--c:' + GENRES[g].colour, 'data-genre': g, onclick: () => pick(g) },
        h('span', { class: 'g-emoji' }, GENRES[g].emoji), h('b', {}, GENRES[g].name), h('small', { class: 'g-bpm' }, GENRES[g].bpm + ' BPM'), h('small', {}, GENRES[g].blurb)))),
      h('div', { class: 'row' }, btn('📄 Blank song (start from scratch)', () => pick('empty'), 'b', { 'data-genre': 'empty' }),
        canClose ? btn('Carry on with “' + (song.name || 'my song') + '”', () => { el.hidden = true; }, 'b b--ghost', { 'data-start-close': '' }) : ''),
    ));
  }
  const TOUR: [string, string, string][] = [
    ['[data-play]', '1 · Press play', 'Tap ▶ to hear your track. ■ stops it. ⏮ goes back to the start.'],
    ['[data-arranger]', '2 · Arrange it', 'Each column is a section of the song. Tap the squares to switch tracks on or off. Try muting the kick in the breakdown.'],
    ['[data-tab="keys"]', '3 · Play along', 'Keys and Drums let you play live. Tap ● to record: the key lock and snap keep you in tune and in time.'],
    ['[data-tab="song"]', '4 · Share it', 'When you’re happy, the Song tab exports a WAV, plus stems and MIDI for other music apps.'],
  ];
  function showTour(i: number) {
    root.querySelectorAll('.tour-hi').forEach((x) => x.classList.remove('tour-hi'));
    const el = $('[data-tour]');
    if (i >= TOUR.length) { el.hidden = true; localStorage.setItem(LS_TOUR, '1'); return; }
    const [sel2, title, text] = TOUR[i];
    root.querySelector(sel2)?.classList.add('tour-hi');
    el.hidden = false;
    el.replaceChildren(h('div', { class: 'tour-card', role: 'dialog', 'aria-label': title },
      h('b', {}, title), h('p', {}, text),
      h('div', { class: 'row' }, btn(i < TOUR.length - 1 ? 'Next ›' : 'Let’s go!', () => showTour(i + 1), 'b', { 'data-tour-next': '' }), btn('Skip', () => showTour(TOUR.length), 'b b--ghost')),
      h('small', {}, (i + 1) + ' of ' + TOUR.length)));
    root.querySelector(sel2)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  function renderTracks() {
    renderArranger();
    const tools = $('[data-tl-tools]');
    tools.replaceChildren(
      h('span', { class: 'seg-l plain' }, 'Timeline'),
      h('div', { class: 'seg adv' }, btn('✏️ Edit', () => { tlMode = 'edit'; renderTracks(); }, 'seg-b', { 'aria-pressed': String(tlMode === 'edit') }), btn('✋ Scroll', () => { tlMode = 'scroll'; renderTracks(); }, 'seg-b', { 'aria-pressed': String(tlMode === 'scroll') })),
      h('div', { class: 'seg' }, btn('−', () => { zoom = Math.max(14, (zoom || layout().p) / 1.5); drawTimeline(); }, 'seg-b', { 'aria-label': 'Zoom out' }), btn('Fit', () => { zoom = 0; drawTimeline(); }, 'seg-b'), btn('+', () => { zoom = Math.min(400, (zoom || layout().p) * 1.5); drawTimeline(); }, 'seg-b', { 'aria-label': 'Zoom in' })),
    );
    tlCanvas().style.touchAction = tlMode === 'edit' ? 'none' : 'pan-x pan-y';
    // selection actions
    const sb = $('[data-selbar]'); sb.replaceChildren();
    const clip = selClip ? tr(selClip.ti).clips.find((c) => c.id === selClip!.id) : null;
    if (clip && selClip) {
      const ti = selClip.ti, t = tr(ti);
      const mv = (d: number) => { pushUndo(ti); clip.bar = snapClipBar(clip.bar + d, clip.bars, song.bars); changed(); };
      sb.append(h('span', { class: 'sel-l' }, '🎤 Clip on track ' + (ti + 1) + ' · bar ' + (clip.bar + 1) + ' · ' + clip.bars + (clip.bars > 1 ? ' bars' : ' bar')),
        btn('Duplicate', () => { const nb = clip.bar + clip.bars; if (nb + clip.bars > song.bars) { toast('No room after it: add bars in the Song tab'); return; } pushUndo(ti); const c2 = { ...clip, id: uid(), bar: nb }; t.clips.push(c2); selClip = { ti, id: c2.id }; changed(); }),
        btn('◂ Bar', () => mv(-1)), btn('Bar ▸', () => mv(1)),
        btn('Delete', () => { pushUndo(ti); t.clips = t.clips.filter((c) => c !== clip); selClip = null; changed(); }, 'b b--warn'));
    } else if (sel) {
      const s = sel;
      const op = (o: 'copy' | 'left' | 'right' | 'clear') => {
        pushUndo(s.ti); rangeEdit(tr(s.ti), song, s.from, s.to, o);
        const n = s.to - s.from;
        if (o === 'copy') sel = { ...s, from: Math.min(song.bars - 1, s.to), to: Math.min(song.bars, s.to + n) };
        if (o === 'left' && s.from > 0) sel = { ...s, from: s.from - 1, to: s.to - 1 };
        if (o === 'right' && s.to < song.bars) sel = { ...s, from: s.from + 1, to: s.to + 1 };
        changed();
      };
      sb.append(h('span', { class: 'sel-l' }, 'Track ' + (s.ti + 1) + ' · bars ' + (s.from + 1) + (s.to - s.from > 1 ? '–' + s.to : '')),
        btn('Copy ▸', () => op('copy'), 'b', { 'data-range': 'copy' }), btn('◂ Move', () => op('left')), btn('Move ▸', () => op('right')), btn('Clear', () => op('clear'), 'b b--warn'), btn('✕', () => { sel = null; renderTracks(); }, 'b b--ghost', { 'aria-label': 'Clear selection' }));
    } else sb.append(h('span', { class: 'sel-hint' }, 'Tap the ruler to move the playhead, or drag along it to set a loop. Drag across a lane to pick whole bars to copy, move or clear. Drag sample clips to move them, or their right edge to trim. Everything snaps to bar lines.'));
    // track settings
    const t = tr();
    $('[data-trackedit]').replaceChildren(
      h('div', { class: 'te-row' },
        h('span', { class: 'te-dot', style: 'background:' + t.colour }, String(cur + 1)),
        h('input', { class: 'te-name', value: t.name, maxLength: 18, 'aria-label': 'Track name', oninput: (e: Event) => { t.name = (e.target as HTMLInputElement).value || 'Track ' + (cur + 1); changed({ quiet: true }); renderChips(); } }),
        h('div', { class: 'seg adv' }, ...(['synth', 'drums', 'sampler'] as TrackKind[]).map((k) => btn(KIND_ICON[k] + ' ' + KIND_LABEL[k], () => setKind(k), 'seg-b', { 'aria-pressed': String(t.kind === k), 'data-kind': k })))),
      h('div', { class: 'te-row' },
        btn('Snap to ' + SNAP_LABEL[song.snap], () => { if (song.snap === 'off') { toast('Pick a snap setting first (top bar)'); return; } pushUndo(cur); const n = requantiseTrack(t, song); changed(); toast(n ? 'Snapped ' + n + ' to ' + SNAP_LABEL[song.snap] : 'Already on the grid'); }, 'b', { 'data-requantise': '' }),
        btn('↶ Undo', () => undoTrack(cur), 'b', { 'data-undo': '' }),
        btn('Clear track', () => { if (!confirm('Clear everything on track ' + (cur + 1) + '? (You can undo.)')) return; pushUndo(cur); t.notes = []; t.hits = []; t.clips = []; t.patterns = makeTrack(cur, t.kind).patterns; changed(); }, 'b b--warn')),
    );
    drawTimeline();
  }
  function setKind(k: TrackKind) {
    const t = tr(); if (t.kind === k) return;
    pushUndo(cur);
    const fresh = makeTrack(cur, k, k === 'synth' ? 'keys' : 'keys');
    Object.assign(t, { kind: k, name: fresh.name, notes: k === 'drums' ? [] : t.notes, hits: [], clips: k === 'sampler' ? t.clips : [] });
    if (k === 'drums' && !t.chain.some((x) => x >= 0)) t.chain = new Array(song.bars).fill(0);
    changed({ mix: true });
  }

  // ---------- Keys ----------
  function notice(el: HTMLElement, text: string, actions: HTMLElement[]) { el.replaceChildren(h('div', { class: 'notice' }, h('p', {}, text), h('div', { class: 'row' }, ...actions))); }
  function firstOf(k: TrackKind) { return song.tracks.findIndex((t) => t.kind === k); }
  function renderKeys() {
    const t = tr(), head = $('[data-keys-head]'), kb = $('[data-keyboard]'), pre = $('[data-presets]'), kn = $('[data-synth-knobs]'), cp = $('[data-chords]');
    if (t.kind === 'drums') {
      const s = firstOf('synth');
      notice(head, 'Track ' + (cur + 1) + ' is a drum track: play it from the Drums tab.', [btn('Go to Drums', () => setPanel('drums')), s >= 0 ? btn('Play track ' + (s + 1) + ' (' + song.tracks[s].name + ')', () => selectTrack(s)) : null].filter(Boolean) as HTMLElement[]);
      kb.replaceChildren(); pre.replaceChildren(); kn.replaceChildren(); cp.replaceChildren(); return;
    }
    head.replaceChildren(h('div', { class: 'row' },
      h('span', { class: 'who', style: '--c:' + t.colour }, KIND_ICON[t.kind] + ' ' + (cur + 1) + ' · ' + t.name),
      h('div', { class: 'seg' }, btn('Oct −', () => { kbBase = Math.max(24, kbBase - 12); renderKeys(); }, 'seg-b', { 'data-oct-down': '' }), h('span', { class: 'seg-l' }, noteName(kbBase)), btn('Oct +', () => { kbBase = Math.min(84, kbBase + 12); renderKeys(); }, 'seg-b', { 'data-oct-up': '' })),
      rec ? h('span', { class: 'rec-tag' }, '● Recording') : btn('● Record', () => toggleRec(), 'b b--rec')),
      h('div', { class: 'row' },
        h('label', { class: 'keysel' }, 'Key ', h('select', { class: 'b', 'data-key': '', onchange: (e: Event) => setKey(Number((e.target as HTMLSelectElement).value), song.scale) }, ...KEY_NAMES.map((k, i) => h('option', { value: String(i), selected: i === song.key }, k)))),
        h('div', { class: 'seg' }, ...(['minor', 'major'] as const).map((sc) => btn(sc === 'minor' ? 'Minor' : 'Major', () => setKey(song.key, sc), 'seg-b', { 'aria-pressed': String(song.scale === sc) }))),
        btn((song.scaleLock ? '🔒 ' : '🔓 ') + 'In-key notes only', () => { song.scaleLock = !song.scaleLock; changed(); }, 'tog', { 'aria-pressed': String(song.scaleLock), 'data-scale-lock': '' })));
    buildKeyboard(kb);
    // chord pad + one-tap chord loops
    const g = (song.genre in GENRES ? song.genre : 'house') as Genre;
    const padBtns = Array.from({ length: 7 }, (_, d) => h('button', { type: 'button', class: 'chord', 'data-chord': String(d) }, h('b', {}, chordName(song, d)), h('small', {}, roman(song, d))));
    cp.replaceChildren(
      h('p', { class: 'mini-h' }, 'Chord pad · ' + keyLabel(song) + ' (hold to play)'),
      h('div', { class: 'chords', 'data-noswipe': '' }, ...padBtns),
      t.kind === 'synth' ? h('div', { class: 'row' },
        h('span', { class: 'seg-l plain' }, 'Chord loops:'),
        ...PROGRESSIONS[g].map((p) => btn(p.name + ' · ' + p.degrees.map((d) => chordName(song, d)).join(' '), () => {
          pushUndo(cur); song.progression = p.degrees.slice();
          const held = /pad|strings/.test(t.synth.preset);
          t.notes = chordPart(song, p.degrees, held ? 'held' : g === 'house' ? 'stabs' : g === 'disco' ? 'offbeat' : g === 'techno' ? 'techno' : 'held'); t.loopBars = 4;
          changed(); toast('Chord loop written to ' + t.name + ' (4 bars, repeating)');
        }, 'b', { 'data-prog': p.name })),
        btn('🎸 Bass follows the chords', () => {
          pushUndo(cur); t.notes = bassline(song, song.progression.length ? song.progression : PROGRESSIONS[g][0].degrees, BASS_FOR[g]); t.loopBars = 4;
          changed(); toast(t.name + ' now plays a ' + GENRES[g].name.toLowerCase() + ' bassline that follows the chords');
        }, 'b', { 'data-bass-follow': '' })) : '',
    );
    if (t.kind === 'sampler') {
      const m = t.sampleId ? song.samples[t.sampleId] : null;
      pre.replaceChildren(h('p', { class: 'small' }, m ? '🎤 Playing “' + m.name + '” across the keys: middle C (C4) is its original pitch.' : 'No sample on this track yet.'), btn(m ? 'Change sample' : 'Load or record a sample', () => setPanel('sampler')));
      kn.replaceChildren(); return;
    }
    pre.replaceChildren(h('span', { class: 'seg-l plain' }, 'Sound:'), ...PRESET_IDS.map((id) => btn(PRESETS[id].label, () => { pushUndo(cur); const p = PRESETS[id]; t.synth = { preset: id, wave: p.wave, attack: p.attack, decay: p.decay, sustain: p.sustain, release: p.release, detune: p.detune, octave: p.octave }; changed(); audio().playNote(cur, 57, actx!.currentTime, 0.4, 0.8); }, 'b', { 'aria-pressed': String(t.synth.preset === id), 'data-preset': id })),
      h('div', { class: 'seg adv' }, ...(['sine', 'triangle', 'square', 'sawtooth'] as const).map((w) => btn(({ sine: '∿ Sine', triangle: '△ Tri', square: '⊓ Square', sawtooth: '◢ Saw' })[w], () => { t.synth.wave = w; changed(); }, 'seg-b', { 'aria-pressed': String(t.synth.wave === w) }))));
    const sp = t.synth, sec = (v: number) => (v < 1 ? Math.round(v * 1000) + 'ms' : v.toFixed(1) + 's');
    const def = PRESETS[sp.preset] ?? PRESETS.keys;
    const advK = (el: HTMLElement) => { el.classList.add('adv'); return el; };
    kn.replaceChildren(
      knob({ label: 'Brightness', key: 'keys-cutoff', min: 60, max: 18000, log: true, value: t.filter.cutoff, def: 18000, fmt: hz, onChange: (v) => { t.filter.cutoff = v; changed({ quiet: true, mix: true }); } }),
      knob({ label: 'Echo', key: 'keys-delay', min: 0, max: 1, value: t.delay, def: 0, onChange: (v) => { t.delay = v; changed({ quiet: true, mix: true }); } }),
      knob({ label: 'Space', key: 'keys-reverb', min: 0, max: 1, value: t.reverb, def: 0.1, onChange: (v) => { t.reverb = v; changed({ quiet: true, mix: true }); } }),
      advK(knob({ label: 'Attack', min: 0.002, max: 2, log: true, value: sp.attack, def: def.attack, fmt: sec, onChange: (v) => { sp.attack = v; changed({ quiet: true }); } })),
      advK(knob({ label: 'Decay', min: 0.01, max: 3, log: true, value: sp.decay, def: def.decay, fmt: sec, onChange: (v) => { sp.decay = v; changed({ quiet: true }); } })),
      advK(knob({ label: 'Sustain', min: 0, max: 1, value: sp.sustain, def: def.sustain, onChange: (v) => { sp.sustain = v; changed({ quiet: true }); } })),
      advK(knob({ label: 'Release', min: 0.01, max: 4, log: true, value: sp.release, def: def.release, fmt: sec, onChange: (v) => { sp.release = v; changed({ quiet: true }); } })),
      advK(knob({ label: 'Detune', min: 0, max: 30, value: sp.detune, def: def.detune, fmt: (v) => Math.round(v) + 'c', onChange: (v) => { sp.detune = v; changed({ quiet: true }); } })),
      advK(knob({ label: 'Octave', min: -2, max: 2, value: sp.octave, def: def.octave, fmt: (v) => (Math.round(v) > 0 ? '+' : '') + Math.round(v), onChange: (v) => { sp.octave = Math.round(v); changed({ quiet: true }); } })),
    );
  }
  /** Change key: notes on synth and sampler tracks move with it (the shortest way). */
  function setKey(key: number, scale: 'minor' | 'major') {
    let d = (((key - song.key) % 12) + 12) % 12; if (d > 6) d -= 12;
    if (d) song.tracks.forEach((t, i) => { if (t.kind !== 'drums' && t.notes.length) { pushUndo(i); t.notes = t.notes.map((n) => ({ ...n, n: clamp(n.n + d, 0, 127) })); } });
    song.key = key; song.scale = scale; changed(); toast('Key: ' + keyLabel(song));
  }
  const hz = (v: number) => (v >= 1000 ? (v / 1000).toFixed(v >= 10000 ? 0 : 1) + 'k' : Math.round(v) + '');
  function buildKeyboard(kb: HTMLElement) {
    const w = kb.clientWidth || root.clientWidth || 360;
    const lock = song.scaleLock;
    kb.classList.toggle('is-scale', lock);
    if (lock) {
      // only notes in the key, as equal-width keys; the key's root is highlighted
      const count = clamp(Math.floor(w / (w < 500 ? 44 : 54)), 7, 22);
      let n = kbBase; while (!inScale(song, n)) n++;
      const notes: number[] = []; while (notes.length < count) { if (inScale(song, n)) notes.push(n); n++; }
      const ww = 100 / count;
      kb.replaceChildren(...notes.map((nn, i) => h('div', { class: 'key key--s' + ((nn - song.key) % 12 === 0 ? ' key--root' : ''), 'data-note': String(nn), style: 'left:' + i * ww + '%;width:' + ww + '%' },
        h('span', {}, NOTE_NAMES[nn % 12]), w >= 600 && i < KEYMAP.length ? h('i', {}, KEYMAP[i].toUpperCase()) : null)));
      return;
    }
    const whites = clamp(Math.floor(w / (w < 500 ? 46 : 52)), 7, 24);
    const keys: { n: number; black: boolean; wi: number }[] = [];
    let wi = 0, n = kbBase;
    while (wi < whites) { const black = [1, 3, 6, 8, 10].includes(n % 12); keys.push({ n, black, wi }); if (!black) wi++; n++; }
    if (keys[keys.length - 1].black) keys.pop();
    const ww = 100 / whites;
    kb.replaceChildren(...keys.map((k) => {
      const ki = k.n - kbBase, label = !k.black && k.n % 12 === 0 ? noteName(k.n) : '', comp = ki < KEYMAP.length && w >= 600 ? KEYMAP[ki].toUpperCase() : '';
      return h('div', { class: 'key' + (k.black ? ' key--b' : '') + (inScale(song, k.n) ? ' key--in' : ''), 'data-note': String(k.n), style: k.black ? 'left:' + (k.wi * ww - ww * 0.3) + '%;width:' + ww * 0.6 + '%' : 'left:' + k.wi * ww + '%;width:' + ww + '%' }, h('span', {}, label), comp ? h('i', {}, comp) : null);
    }));
  }
  /** Computer key i -> note (scale degrees when locked). */
  function compNote(i: number) {
    if (!song.scaleLock) return kbBase + i;
    let n = kbBase, k = -1; while (true) { if (inScale(song, n)) { k++; if (k === i) return n; } n++; }
  }
  function bindChords() {
    const box = $('[data-chords]'), active = new Map<number, number>();
    box.addEventListener('pointerdown', (e) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-chord]'); if (!el) return;
      e.preventDefault(); el.setPointerCapture(e.pointerId); el.classList.add('is-down');
      const d = Number(el.dataset.chord); active.set(e.pointerId, d);
      chordNotes(song, d).forEach((n, k) => noteOn('c' + e.pointerId + ':' + k, n + 12 * (tr().kind === 'sampler' ? 0 : 0), 0.7));
    });
    const up = (e: PointerEvent) => { const d = active.get(e.pointerId); if (d === undefined) return; active.delete(e.pointerId); for (let k = 0; k < 4; k++) noteOff('c' + e.pointerId + ':' + k); box.querySelector('[data-chord="' + d + '"]')?.classList.remove('is-down'); };
    box.addEventListener('pointerup', up); box.addEventListener('pointercancel', up); box.addEventListener('contextmenu', (e) => e.preventDefault());
  }
  function bindKeyboard() {
    const kb = $('[data-keyboard]'), active = new Map<number, number>();
    const keyAt = (x: number, y: number) => { const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-note]'); return el && kb.contains(el) ? el : null; };
    const on = (pid: number, el: HTMLElement, y: number) => { const r = el.getBoundingClientRect(), n = Number(el.dataset.note); active.set(pid, n); el.classList.add('is-down'); noteOn('p' + pid, n, clamp(0.45 + 0.55 * (y - r.top) / r.height, 0.3, 1)); };
    const off = (pid: number) => { const n = active.get(pid); if (n === undefined) return; active.delete(pid); noteOff('p' + pid); if (![...active.values()].includes(n)) kb.querySelector('[data-note="' + n + '"]')?.classList.remove('is-down'); };
    kb.addEventListener('pointerdown', (e) => { e.preventDefault(); kb.setPointerCapture(e.pointerId); const el = keyAt(e.clientX, e.clientY); if (el) on(e.pointerId, el, e.clientY); });
    kb.addEventListener('pointermove', (e) => { if (!active.has(e.pointerId)) return; const el = keyAt(e.clientX, e.clientY); if (el && Number(el.dataset.note) !== active.get(e.pointerId)) { off(e.pointerId); on(e.pointerId, el, e.clientY); } });
    const up = (e: PointerEvent) => off(e.pointerId);
    kb.addEventListener('pointerup', up); kb.addEventListener('pointercancel', up); kb.addEventListener('lostpointercapture', up);
    kb.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  // ---------- Drums ----------
  function renderDrums() {
    const t = tr(), head = $('[data-drums-head]'), pads = $('[data-pads]'), tools = $('[data-drum-tools]'), steps = $('[data-steps]'), chain = $('[data-chain]');
    if (t.kind !== 'drums') {
      const d = firstOf('drums');
      notice(head, 'Track ' + (cur + 1) + ' isn’t a drum track.', [d >= 0 ? btn('Use track ' + (d + 1) + ' (' + song.tracks[d].name + ')', () => selectTrack(d)) : null, btn('Make track ' + (cur + 1) + ' a drum machine', () => setKind('drums'))].filter(Boolean) as HTMLElement[]);
      pads.replaceChildren(); tools.replaceChildren(); steps.replaceChildren(); chain.replaceChildren(); $('[data-drum-presets]').replaceChildren(); return;
    }
    head.replaceChildren(h('div', { class: 'row' }, h('span', { class: 'who', style: '--c:' + t.colour }, '🥁 ' + (cur + 1) + ' · ' + t.name), rec ? h('span', { class: 'rec-tag' }, '● Recording pads') : btn('● Record pads', () => toggleRec(), 'b b--rec')));
    pads.replaceChildren(...DRUM_VOICES.map((v, i) => h('div', { class: 'pad', 'data-pad': v, style: '--c:' + COLOURS[i % COLOURS.length] }, h('b', {}, DRUM_LABEL[v]), v === 'sample' ? h('small', {}, t.padSample ? song.samples[t.padSample]?.name ?? 'missing' : 'none yet') : null)));
    const narrow = (steps.clientWidth || root.clientWidth) < 620, spb = stepsPerBar(song), pages = narrow ? Math.ceil(spb / 8) : 1;
    stepPage = Math.min(stepPage, pages - 1);
    tools.replaceChildren(
      h('div', { class: 'seg' }, h('span', { class: 'seg-l' }, 'Pattern'), ...PATTERN_NAMES.map((n, i) => btn(n, () => { patSel = i; renderDrums(); }, 'seg-b', { 'aria-pressed': String(patSel === i), 'data-pat': String(i) }))),
      pages > 1 ? h('div', { class: 'seg' }, h('span', { class: 'seg-l' }, 'Steps'), ...Array.from({ length: pages }, (_, i) => btn(i * 8 + 1 + '–' + Math.min(spb, i * 8 + 8), () => { stepPage = i; renderDrums(); }, 'seg-b', { 'aria-pressed': String(stepPage === i) }))) : '',
      btn(audition ? '■ Stop loop' : '🔁 Loop pattern ' + PATTERN_NAMES[patSel], () => toggleAudition(), 'b b--loop', { 'aria-pressed': String(!!audition), 'data-pat-loop': '' }),
      btn('Copy ' + PATTERN_NAMES[patSel] + ' → ' + PATTERN_NAMES[(patSel + 1) % 4], () => { pushUndo(cur); t.patterns[(patSel + 1) % 4] = JSON.parse(JSON.stringify(t.patterns[patSel])); patSel = (patSel + 1) % 4; changed(); }),
      btn('Clear ' + PATTERN_NAMES[patSel], () => { pushUndo(cur); t.patterns[patSel] = makeTrack(0, 'drums').patterns[0]; changed(); }, 'b b--warn'));
    const si = clamp(sectionAt(song, Math.floor(playhead / bpb())), 0, Math.max(0, song.sections.length - 1)), sec = song.sections[selSec] ?? song.sections[si];
    $('[data-drum-presets]').replaceChildren(
      h('div', { class: 'row' },
        btn('🎲 Variation', () => {
          pushUndo(cur); const slot = patSel === 0 ? 1 : patSel === 1 ? 2 : 1;
          t.patterns[slot] = varyPattern(t.patterns[patSel]);
          if (sec) { const st = sectionStart(song, song.sections.indexOf(sec)); for (let b2 = st + 3; b2 < st + sec.bars; b2 += 4) if (t.chain[b2] !== 3) t.chain[b2] = slot; }
          changed(); toast('Variation in pattern ' + PATTERN_NAMES[slot] + (sec ? ', playing every 4th bar of the ' + sec.name : ''));
        }, 'b', { 'data-variation': '' }),
        btn('🥁 Fill at the end of ' + (sec ? sec.name : 'the song'), () => { pushUndo(cur); const st = sec ? sectionStart(song, song.sections.indexOf(sec)) + sec.bars - 1 : song.bars - 1; addFill(song, cur, st); changed(); toast('Fill added in bar ' + (st + 1)); }, 'b', { 'data-drum-fill': '' })),
      h('p', { class: 'mini-h' }, 'Quick patterns for pattern ' + PATTERN_NAMES[patSel] + ':'),
      ...DRUM_PRESETS.map((gp, gi) => h('div', { class: 'row preset-row' }, h('span', { class: 'seg-l plain' }, gp.group), ...gp.options.map((o, oi) => btn(o.name, () => {
        pushUndo(cur); applyDrumPreset(t.patterns[patSel], gi, oi); if (!t.chain.some((x) => x >= 0)) t.chain = new Array(song.bars).fill(patSel); changed();
      }, 'b b--sm', { 'data-dpreset': gi + ':' + oi })))));
    const s0 = narrow ? stepPage * 8 : 0, s1 = narrow ? Math.min(spb, s0 + 8) : spb, p = t.patterns[patSel];
    steps.style.setProperty('--cols', String(s1 - s0));
    steps.replaceChildren(...DRUM_VOICES.flatMap((v) => [h('span', { class: 'st-l' }, DRUM_LABEL[v]), ...Array.from({ length: s1 - s0 }, (_, k) => {
      const i = s0 + k;
      return h('button', { type: 'button', class: 'step' + (i % 4 === 0 ? ' step--beat' : ''), 'aria-pressed': String(p[v][i] > 0), 'aria-label': DRUM_LABEL[v] + ' step ' + (i + 1), 'data-step': v + ':' + i, onclick: () => {
        pushUndo(cur); p[v][i] = p[v][i] > 0 ? 0 : 1;
        if (!t.chain.some((x) => x >= 0)) t.chain = new Array(song.bars).fill(patSel);
        if (p[v][i]) { audio().playDrum(cur, v, actx!.currentTime, 0.8); vizWake(); }
        changed({ quiet: true }); (steps.querySelector('[data-step="' + v + ':' + i + '"]') as HTMLElement).setAttribute('aria-pressed', String(p[v][i] > 0));
      } });
    })]));
    chain.replaceChildren(h('span', { class: 'seg-l' }, 'Bars'), ...Array.from({ length: song.bars }, (_, b) => {
      const pi = t.chain[b] ?? -1;
      return btn('', () => { pushUndo(cur); t.chain[b] = pi >= 3 ? -1 : pi + 1; for (let k = 0; k < b; k++) if (t.chain[k] === undefined) t.chain[k] = -1; changed(); }, 'bar-chip' + (pi < 0 ? ' is-off' : ''), { 'data-bar': String(b), 'aria-label': 'Bar ' + (b + 1) + ': ' + (pi < 0 ? 'silent' : 'pattern ' + PATTERN_NAMES[pi]) });
    }));
    chain.querySelectorAll<HTMLElement>('[data-bar]').forEach((c, b) => { const pi = t.chain[b] ?? -1; c.append(h('small', {}, String(b + 1)), h('b', {}, pi < 0 ? '–' : PATTERN_NAMES[pi])); });
    if (t.hits.length) chain.append(h('span', { class: 'small' }, ' + ' + t.hits.length + ' recorded pad hits'));
  }
  function bindPads() {
    const pads = $('[data-pads]');
    pads.addEventListener('pointerdown', (e) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-pad]'); if (!el) return;
      e.preventDefault(); el.classList.add('is-down'); setTimeout(() => el.classList.remove('is-down'), 110);
      const v = el.dataset.pad as DrumVoice;
      if (v === 'sample' && !tr().padSample) { toast('No sample on this pad yet: pick one in the Sampler tab'); return; }
      padHit(v);
    });
    pads.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  // ---------- Sampler ----------
  let micMsg = '', micErr = false;
  function sampleMeta(name: string, d: SampleData, trim = true): SampleMeta {
    const dur = d.data.length / d.sr, t = trim ? autoTrim(d.data, d.sr) : { start: 0, end: dur };
    return { name, duration: dur, trimStart: t.start, trimEnd: t.end, normalise: true, peak: peakOf(d.data, d.sr, t.start, t.end) };
  }
  async function addSample(name: string, d: SampleData, trim: boolean) {
    const id = uid();
    samples.set(id, d);
    try { await putSample(id, d); } catch { toast('Couldn’t store the sample on this device: it will work until you reload'); }
    song.samples[id] = sampleMeta(name, d, trim);
    selSample = id;
    return id;
  }
  async function loadFile(f: File) {
    audio(); micMsg = 'Loading “' + f.name + '”…'; micErr = false; renderSampler();
    let d: SampleData;
    try { d = await decodeToMono(actx!, await f.arrayBuffer()); } catch { micMsg = 'Couldn’t read that file. Try a WAV, MP3, M4A or AIFF.'; micErr = true; renderSampler(); return; }
    const max = 60 * d.sr; let note = '';
    if (d.data.length > max) { d = { sr: d.sr, data: d.data.slice(0, max) }; note = ' (kept the first 60 seconds)'; }
    const id = await addSample(f.name.replace(/\.[^.]+$/, '').slice(0, 24) || 'Sample', d, true);
    const t = tr(); if (t.kind === 'sampler' && !t.sampleId) t.sampleId = id;
    micMsg = 'Loaded “' + song.samples[id].name + '”' + note + '. Trim it below, then play it on the keys, put it on a drum pad or drop it on the timeline.'; micErr = false;
    changed();
  }
  async function micStart() {
    audio();
    let ti = tr().kind === 'sampler' ? cur : firstOf('sampler');
    if (ti < 0) { micMsg = 'Make one of the tracks a sampler track first (Tracks tab).'; micErr = true; renderSampler(); return; }
    cur = ti;
    const mic = new MicCapture(actx!);
    micMsg = 'Asking for the microphone…'; micErr = false; renderSampler();
    setSession('play-and-record');
    const err = await mic.open();
    if (err) { setSession('playback'); micMsg = micErrorText(err); micErr = true; renderSampler(); return; }
    if (playing()) stop();
    const B = bpb(), startBar = clamp(Math.floor(playhead / B), 0, song.bars - 1);
    playhead = startBar * B;
    const loopWas = song.loop.on; song.loop.on = false;
    mic.begin();
    rec = { kind: 'mic', ti, mic, startBar, loopWas };
    transport!.start(playhead, song.countIn ? 1 : 0);
    micMsg = (song.countIn ? 'Count-in… recording starts at bar ' : 'Recording from bar ') + (startBar + 1) + '. Tap ■ to stop.'; renderTransport(); renderSampler(); tickUI();
  }
  async function finishMic(r: { ti: number; mic: MicCapture; startBar: number; loopWas?: boolean }) {
    song.loop.on = !!r.loopWas; setSession('playback');
    const data = r.mic.end(), sr = actx!.sampleRate;
    if (r.mic.startCtx < 0 || !data.length) { micMsg = 'Nothing was recorded.'; micErr = true; renderSampler(); return; }
    const off = clamp(Math.round((transport!.startCtx - r.mic.startCtx + ioLatency(actx!)) * sr), 0, data.length);
    const take = data.subarray(off), secs = take.length / sr, bs = barSec(song);
    if (secs < 0.25) { micMsg = 'That take was too short (stop after the count-in).'; micErr = true; renderSampler(); return; }
    let bars = song.autoTrim ? wholeBars(secs, bs) : Math.max(1, Math.ceil(secs / bs - 0.02));
    bars = clamp(bars, 1, song.bars - r.startBar);
    const out = new Float32Array(Math.round(bars * bs * sr)); out.set(take.subarray(0, out.length));
    const n = Object.values(song.samples).filter((m) => m.name.startsWith('Mic take')).length + 1;
    pushUndo(r.ti);
    const id = await addSample('Mic take ' + n, { sr, data: out }, false);
    const t = tr(r.ti); t.clips.push({ id: uid(), sampleId: id, bar: r.startBar, bars, offset: 0 }); if (!t.sampleId) t.sampleId = id;
    micMsg = 'Recorded ' + bars + (bars > 1 ? ' bars' : ' bar') + ' onto track ' + (r.ti + 1) + ' from bar ' + (r.startBar + 1) + (song.autoTrim ? ', trimmed to whole bars.' : '.');
    micErr = false; changed(); renderTop();
  }
  function previewSample(id: string) {
    const e = audio(), b = e.buffer(id), m = song.samples[id]; if (!b || !m) return;
    const s = actx!.createBufferSource(); s.buffer = b; const g = actx!.createGain(); g.gain.value = e.sampleGain(id) * 0.9;
    s.connect(g).connect(actx!.destination); s.start(actx!.currentTime, m.trimStart, Math.max(0.01, m.trimEnd - m.trimStart));
  }
  function renderSampler() {
    const box = $('[data-sampler]'), t = tr();
    const micBtn = rec?.kind === 'mic' ? btn('■ Stop recording', () => stop(), 'b b--rec is-on', { 'data-mic': '' }) : btn('🎙 Record from mic', () => void micStart(), 'b b--rec', { 'data-mic': '' });
    const file = h('input', { type: 'file', accept: 'audio/*,.wav,.mp3,.m4a,.aif,.aiff', hidden: true, 'data-sample-file': '', onchange: (e: Event) => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) void loadFile(f); (e.target as HTMLInputElement).value = ''; } });
    const ids = Object.keys(song.samples);
    if (selSample && !song.samples[selSample]) selSample = null;
    if (!selSample && ids.length) selSample = t.sampleId && song.samples[t.sampleId] ? t.sampleId : ids[ids.length - 1];
    box.replaceChildren(
      h('div', { class: 'row' }, micBtn, h('label', { class: 'b' }, '📁 Load audio file', file),
        btn((song.autoTrim ? '✓ ' : '') + 'Trim takes to whole bars', () => { song.autoTrim = !song.autoTrim; changed(); }, 'tog', { 'aria-pressed': String(song.autoTrim), 'data-autotrim': '' })),
      h('p', { class: 'small' + (micErr ? ' is-err' : ''), 'data-sampler-msg': '', role: 'status' }, micMsg || 'Mic takes start on the next bar after the count-in and land on the timeline of a sampler track (track ' + ((t.kind === 'sampler' ? cur : firstOf('sampler')) + 1) + '). Files can be WAV, MP3 or M4A, including Voice Memos saved to Files.'),
      ids.length ? h('div', { class: 'row sample-list' }, ...ids.map((id) => btn((samples.has(id) ? '🎵 ' : '⚠️ ') + song.samples[id].name, () => { selSample = id; renderSampler(); }, 'b', { 'aria-pressed': String(selSample === id), 'data-sample': id }))) : h('p', { class: 'small' }, 'No samples yet.'),
      selSample ? sampleEditor(selSample) : '',
    );
  }
  function sampleEditor(id: string) {
    const m = song.samples[id], d = samples.get(id), t = tr();
    const cv = h('canvas', { class: 'wave', 'data-wave': '', 'data-noswipe': '' });
    const info = h('span', { class: 'small' });
    const draw = () => {
      const w = cv.clientWidth || 340, hh = 120, dpr = Math.min(2, window.devicePixelRatio || 1);
      cv.width = w * dpr; cv.height = hh * dpr; const g = cv.getContext('2d')!; g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.fillStyle = theme.waveBg; g.fillRect(0, 0, w, hh);
      if (d) { const step = d.data.length / w; g.fillStyle = theme.waveFg; for (let x = 0; x < w; x++) { let mx = 0; for (let j = 0; j < step; j += Math.max(1, step / 32)) mx = Math.max(mx, Math.abs(d.data[Math.floor(x * step + j)] || 0)); const y = mx * (hh / 2 - 4) * (m.normalise && m.peak > 0 ? Math.min(8, 0.95 / m.peak) : 1); g.fillRect(x, hh / 2 - Math.min(hh / 2, y), 1, Math.max(1, Math.min(hh, 2 * y))); } }
      const xs = (m.trimStart / m.duration) * w, xe = (m.trimEnd / m.duration) * w;
      g.fillStyle = 'rgba(0,0,0,.55)'; g.fillRect(0, 0, xs, hh); g.fillRect(xe, 0, w - xe, hh);
      g.fillStyle = theme.trim; g.fillRect(xs - 2, 0, 4, hh); g.fillRect(xe - 2, 0, 4, hh); g.fillRect(xs - 10, 0, 12, 18); g.fillRect(xe - 2, hh - 18, 12, 18);
      info.textContent = m.trimStart.toFixed(2) + 's – ' + m.trimEnd.toFixed(2) + 's of ' + m.duration.toFixed(2) + 's';
    };
    let which: 'start' | 'end' | null = null;
    cv.addEventListener('pointerdown', (e) => { e.preventDefault(); cv.setPointerCapture(e.pointerId); const r = cv.getBoundingClientRect(), tt = ((e.clientX - r.left) / r.width) * m.duration; which = Math.abs(tt - m.trimStart) < Math.abs(tt - m.trimEnd) ? 'start' : 'end'; move(e); });
    const move = (e: PointerEvent) => { if (!which) return; const r = cv.getBoundingClientRect(), tt = clamp(((e.clientX - r.left) / r.width) * m.duration, 0, m.duration);
      if (which === 'start') m.trimStart = Math.min(tt, m.trimEnd - 0.01); else m.trimEnd = Math.max(tt, m.trimStart + 0.01);
      if (d) m.peak = peakOf(d.data, d.sr, m.trimStart, m.trimEnd); draw(); };
    cv.addEventListener('pointermove', move);
    cv.addEventListener('pointerup', () => { if (which) { which = null; changed({ quiet: true }); } });
    requestAnimationFrame(draw);
    const sTi = t.kind === 'sampler' ? cur : firstOf('sampler'), dTi = t.kind === 'drums' ? cur : firstOf('drums');
    const bar = clamp(Math.floor(playhead / bpb()), 0, song.bars - 1);
    return h('div', { class: 'editor' },
      h('div', { class: 'row' }, h('input', { class: 'te-name', value: m.name, maxLength: 24, 'aria-label': 'Sample name', oninput: (e: Event) => { m.name = (e.target as HTMLInputElement).value || 'Sample'; changed({ quiet: true }); } }), info),
      d ? cv : h('p', { class: 'small is-err' }, 'This sample’s audio isn’t on this device (it may have been cleared). Load it again.'),
      h('p', { class: 'small' }, 'Drag the yellow handles to trim the start and end.'),
      h('div', { class: 'row' },
        btn('▶ Preview', () => previewSample(id), 'b', { 'data-preview': '' }),
        btn((m.normalise ? '✓ ' : '') + 'Normalise', () => { m.normalise = !m.normalise; changed(); }, 'tog', { 'aria-pressed': String(m.normalise) })),
      h('div', { class: 'row' },
        btn('🎹 Play on keys' + (sTi >= 0 ? ' (track ' + (sTi + 1) + ')' : ''), () => { if (sTi < 0) { toast('Make a track a sampler first'); return; } pushUndo(sTi); song.tracks[sTi].sampleId = id; cur = sTi; changed(); setPanel('keys'); }, 'b', { 'data-use-keys': '' }),
        btn('🥁 Put on drum pad' + (dTi >= 0 ? ' (track ' + (dTi + 1) + ')' : ''), () => { if (dTi < 0) { toast('Make a track a drum machine first'); return; } pushUndo(dTi); song.tracks[dTi].padSample = id; cur = dTi; changed(); setPanel('drums'); toast('On the Sample pad'); }, 'b', { 'data-use-pad': '' }),
        btn('📍 Drop on timeline at bar ' + (bar + 1), () => {
          if (sTi < 0) { toast('Make a track a sampler first'); return; }
          const len = m.trimEnd - m.trimStart, bars = clamp(song.autoTrim ? wholeBars(len, barSec(song)) : Math.ceil(len / barSec(song) - 0.02), 1, song.bars - bar);
          pushUndo(sTi); song.tracks[sTi].clips.push({ id: uid(), sampleId: id, bar, bars, offset: m.trimStart });
          cur = sTi; changed(); setPanel('tracks'); toast('Dropped at bar ' + (bar + 1));
        }, 'b', { 'data-use-clip': '' }),
        btn('🗑 Delete', () => {
          if (!confirm('Delete “' + m.name + '” and every clip and pad that uses it?')) return;
          song.tracks.forEach((x) => { x.clips = x.clips.filter((c) => c.sampleId !== id); if (x.sampleId === id) x.sampleId = null; if (x.padSample === id) x.padSample = null; });
          delete song.samples[id]; samples.delete(id); eng?.forget(id); void deleteSample(id).catch(() => {}); selSample = null; changed();
        }, 'b b--warn')),
    );
  }

  // ---------- Mixer ----------
  const advEl = (el: HTMLElement) => { el.classList.add('adv'); return el; };
  function renderMixer() {
    const box = $('[data-mixer]');
    const ftypes = ['lowpass', 'highpass', 'bandpass'] as const, fl = { lowpass: 'Low-pass', highpass: 'High-pass', bandpass: 'Band-pass' };
    const strip = (t: Track, i: number) => h('div', { class: 'strip' + (i === cur ? ' is-cur' : ''), style: '--c:' + t.colour, 'data-strip': String(i) },
      h('button', { type: 'button', class: 'strip-name', onclick: () => selectTrack(i) }, h('b', {}, String(i + 1)), ' ' + KIND_ICON[t.kind] + ' ' + t.name),
      h('div', { class: 'row tight' },
        btn('M', () => { t.mute = !t.mute; changed({ mix: true }); }, 'ms ms--m', { 'aria-pressed': String(t.mute), 'aria-label': 'Mute track ' + (i + 1), 'data-mute': String(i) }),
        btn('S', () => { t.solo = !t.solo; changed({ mix: true }); }, 'ms ms--s', { 'aria-pressed': String(t.solo), 'aria-label': 'Solo track ' + (i + 1), 'data-solo': String(i) })),
      knob({ label: 'Volume', key: 'vol' + i, fader: true, min: 0, max: 1, value: t.volume, def: 0.8, onChange: (v) => { t.volume = v; changed({ quiet: true, mix: true }); } }),
      knob({ label: 'Pan', min: -1, max: 1, value: t.pan, def: 0, fmt: (v) => (Math.abs(v) < 0.02 ? 'C' : (v < 0 ? 'L' : 'R') + Math.round(Math.abs(v) * 100)), onChange: (v) => { t.pan = v; changed({ quiet: true, mix: true }); } }),
      btn(fl[t.filter.type] + ' filter', () => { t.filter.type = ftypes[(ftypes.indexOf(t.filter.type) + 1) % 3]; if (t.filter.type === 'highpass' && t.filter.cutoff > 8000) t.filter.cutoff = 200; if (t.filter.type === 'bandpass' && t.filter.cutoff > 8000) t.filter.cutoff = 1200; changed({ mix: true }); }, 'b ftype adv', { 'data-ftype': String(i) }),
      knob({ label: 'Filter', key: 'cut' + i, min: 40, max: 18000, log: true, value: t.filter.cutoff, def: t.filter.type === 'lowpass' ? 18000 : t.filter.type === 'highpass' ? 40 : 1200, fmt: hz, onChange: (v) => { t.filter.cutoff = v; changed({ quiet: true, mix: true }); } }),
      advEl(knob({ label: 'Reso', min: 0.3, max: 18, log: true, value: t.filter.q, def: 0.7, fmt: (v) => v.toFixed(1), onChange: (v) => { t.filter.q = v; changed({ quiet: true, mix: true }); } })),
      knob({ label: 'Delay', min: 0, max: 1, value: t.delay, def: 0, onChange: (v) => { t.delay = v; changed({ quiet: true, mix: true }); } }),
      knob({ label: 'Reverb', min: 0, max: 1, value: t.reverb, def: 0.1, onChange: (v) => { t.reverb = v; changed({ quiet: true, mix: true }); } }),
    );
    box.replaceChildren(h('div', { class: 'strips', 'data-noswipe': '' },
      h('div', { class: 'strip strip--master' }, h('span', { class: 'strip-name' }, '🎚 Master'), knob({ label: 'Master', key: 'master', fader: true, min: 0, max: 1, value: song.master, def: 0.85, onChange: (v) => { song.master = v; changed({ quiet: true, mix: true }); } }), h('p', { class: 'small' }, 'Drag knobs up or down. Double-tap to reset.')),
      ...song.tracks.map(strip)));
  }

  // ---------- Song: save, load, export ----------
  function saves(): Record<string, { at: string; song: Song }> { try { return JSON.parse(localStorage.getItem(LS_SAVES) || '{}'); } catch { return {}; } }
  function adopt(s: Song) { if (playing()) stop(); song = s; cur = Math.min(cur, 7); sel = null; selClip = null; undo.length = 0; playhead = 0; peaksCache.clear(); if (eng) { eng.song = song; eng.updateMix(song); } void loadSamples(); changed({ mix: true }); renderTop(); }
  function setBars(n: number) {
    n = clamp(n, 1, 64); const old = song.bars; song.bars = n;
    song.tracks.forEach((t) => { if (t.kind === 'drums') for (let b = old; b < n; b++) t.chain[b] = t.chain[old - 1] ?? -1; t.clips = t.clips.filter((c) => c.bar < n).map((c) => ({ ...c, bars: Math.min(c.bars, n - c.bar) })); });
    if (song.loop.end > n) song.loop = { ...song.loop, start: Math.min(song.loop.start, n - 1), end: n };
    playhead = Math.min(playhead, songBeats(song) - 1);
    changed(); renderTop();
  }
  function renderSongPanel() {
    const box = $('[data-song]'), sv = saves();
    const stepper = (label: string, v: number, set: (n: number) => void, key: string) => h('div', { class: 'stepper' }, h('span', {}, label), btn('−', () => set(v - 1), 'seg-b', { 'aria-label': label + ' down' }), h('b', { 'data-val': key }, String(v)), btn('+', () => set(v + 1), 'seg-b', { 'aria-label': label + ' up' }));
    box.replaceChildren(
      h('div', { class: 'row' }, h('input', { class: 'te-name', value: song.name, maxLength: 40, 'aria-label': 'Song name', oninput: (e: Event) => { song.name = (e.target as HTMLInputElement).value; changed({ quiet: true }); } })),
      h('div', { class: 'row' }, stepper('Tempo', song.bpm, setBpm, 'bpm'), h('span', { class: 'adv' }, stepper('Beats per bar', song.beatsPerBar, (n) => { song.beatsPerBar = clamp(n, 2, 7); changed({ mix: true }); renderTop(); }, 'bpb'))),
      h('p', { class: 'small' }, song.bars + ' bars in ' + song.sections.length + ' sections (change them in Arrange) · key of ' + keyLabel(song) + '.'),
      h('h3', {}, 'Save on this device'),
      h('div', { class: 'row' }, btn('💾 Save “' + (song.name || 'My song') + '”', () => { const all = saves(); all[song.name || 'My song'] = { at: new Date().toISOString(), song }; try { localStorage.setItem(LS_SAVES, JSON.stringify(all)); toast('Saved'); } catch { toast('Couldn’t save: storage is full'); } renderSongPanel(); }, 'b', { 'data-save': '' }),
        btn('✨ New song', () => showStart(true), 'b', { 'data-new': '' })),
      Object.keys(sv).length ? h('ul', { class: 'saves' }, ...Object.entries(sv).map(([name, v]) => h('li', {}, h('span', {}, name, h('small', {}, ' · ' + new Date(v.at).toLocaleDateString('en-GB'))), btn('Open', () => adopt(sanitiseSong(v.song))), btn('Delete', () => { if (!confirm('Delete the saved song “' + name + '”?')) return; const all = saves(); delete all[name]; localStorage.setItem(LS_SAVES, JSON.stringify(all)); renderSongPanel(); }, 'b b--warn')))) : h('p', { class: 'small' }, 'Your work also saves itself automatically as you go.'),
      h('h3', {}, 'Appearance'),
      h('div', { class: 'ss-theme-pick', 'data-song-themes': '', role: 'group', 'aria-label': 'Appearance' }, ...themeButtons()),
      h('p', { class: 'small' }, 'Changes how Synth Studio looks. Your song stays the same.'),
      h('h3', {}, 'Export'),
      h('p', { class: 'small' }, 'Everything is rendered on your device. Stems all start at bar 1 and are the same length, so they line up when you drop them into a DAW (GarageBand, Logic, Ableton and so on).'),
      h('div', { class: 'row export' },
        btn('🎧 Song (.wav)', () => void doExport('mix'), 'b b--big', { 'data-export': 'mix', disabled: exportBusy }),
        btn('🎚 Stems (.zip of WAVs)', () => void doExport('stems'), 'b b--big', { 'data-export': 'stems', disabled: exportBusy }),
        btn('🎼 MIDI (.mid)', () => void doExport('midi'), 'b b--big', { 'data-export': 'midi', disabled: exportBusy }),
        btn('🗂 Project (.json)', () => void doExport('project'), 'b b--big', { 'data-export': 'project', disabled: exportBusy }),
        h('label', { class: 'b b--big' }, '📥 Import project', h('input', { type: 'file', accept: '.json,application/json', hidden: true, 'data-import': '', onchange: (e: Event) => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) void importProject(f); } }))),
      h('p', { class: 'small', 'data-export-status': '', role: 'status' }),
      (root.querySelector<HTMLElement>('[data-export-out]') ?? h('div', { class: 'export-out', 'data-export-out': '' })) as HTMLElement,
    );
  }
  const fileBase = () => (song.name || 'song').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').toLowerCase() || 'song';
  const status = (s: string) => { const el = root.querySelector('[data-export-status]'); if (el) el.textContent = s; };
  async function doExport(kind: 'mix' | 'stems' | 'midi' | 'project') {
    if (exportBusy) return; exportBusy = true; renderSongPanel();
    try {
      if (kind === 'mix') {
        status('Rendering the song…');
        const b = await renderSong(song, samples);
        deliver(encodeWav([b.getChannelData(0), b.getChannelData(1)], b.sampleRate), fileBase() + '.wav', 'audio/wav');
        status('Song rendered: ' + b.duration.toFixed(1) + ' s.');
      } else if (kind === 'stems') {
        const list = song.tracks.map((t, i) => ({ t, i })).filter(({ t }) => trackHasContent(song, t));
        if (!list.length) { status('Nothing to export yet.'); return; }
        const files: { name: string; data: Uint8Array }[] = [];
        for (const [k, { t, i }] of list.entries()) {
          status('Rendering stem ' + (k + 1) + ' of ' + list.length + ' (' + t.name + ')…');
          const b = await renderSong(song, samples, i);
          files.push({ name: String(i + 1).padStart(2, '0') + ' ' + t.name.replace(/[\\/:*?"<>|]+/g, '') + '.wav', data: encodeWav([b.getChannelData(0), b.getChannelData(1)], b.sampleRate) });
        }
        if (song.fx.some((f) => f.kind === 'riser' && f.bar < song.bars)) { status('Rendering the FX stem…'); const b = await renderSong(song, samples, -1); files.push({ name: '09 FX risers.wav', data: encodeWav([b.getChannelData(0), b.getChannelData(1)], b.sampleRate) }); }
        deliver(makeZip(files), fileBase() + '-stems.zip', 'application/zip');
        status(files.length + ' stems ready (' + song.bpm + ' BPM, all from bar 1).');
      } else if (kind === 'midi') {
        deliver(writeMidi(song), fileBase() + '.mid', 'audio/midi'); status('MIDI ready. Sample clips aren’t included (MIDI only carries notes).');
      } else {
        const smp: Record<string, { sr: number; pcm: string }> = {};
        for (const id of Object.keys(song.samples)) { const s = samples.get(id); if (s) smp[id] = { sr: s.sr, pcm: floatToB64(s.data) }; }
        deliver(new TextEncoder().encode(JSON.stringify({ app: 'crinklecut-synth-studio', version: 1, song, samples: smp })), fileBase() + '.synth.json', 'application/json');
        status('Project file ready: open it here later with “Import project”.');
      }
    } catch (e) { status('Export failed: ' + (e as Error).message); }
    finally { exportBusy = false; root.querySelectorAll<HTMLButtonElement>('[data-export]').forEach((b) => (b.disabled = false)); }
  }
  async function importProject(f: File) {
    try {
      const j = JSON.parse(await f.text());
      if (j.app !== 'crinklecut-synth-studio') throw new Error('not a Synth Studio project');
      for (const [id, s] of Object.entries(j.samples ?? {}) as [string, { sr: number; pcm: string }][]) { const d = { sr: s.sr, data: b64ToFloat(s.pcm) }; samples.set(id, d); await putSample(id, d).catch(() => {}); }
      adopt(sanitiseSong(j.song)); toast('Project imported');
    } catch (e) { toast('Couldn’t import: ' + (e as Error).message); }
  }
  function deliver(data: Uint8Array, name: string, type: string) {
    const blob = new Blob([data as BlobPart], { type }), url = URL.createObjectURL(blob);
    const kb = blob.size > 1048576 ? (blob.size / 1048576).toFixed(1) + ' MB' : Math.ceil(blob.size / 1024) + ' KB';
    const out = $('[data-export-out]');
    const fileObj = typeof File === 'function' ? new File([blob], name, { type }) : null;
    const canShare = !!fileObj && !!navigator.canShare && navigator.canShare({ files: [fileObj] });
    out.prepend(h('div', { class: 'dl' }, h('a', { class: 'b', href: url, download: name, 'data-download': name }, '⬇ ' + name + ' · ' + kb),
      canShare ? btn('Share / Save to Files', () => { void navigator.share({ files: [fileObj!], title: name }).catch(() => {}); }, 'b') : null));
    if (!isIOS()) { const a = h('a', { href: url, download: name, hidden: true }); document.body.append(a); a.click(); a.remove(); }
  }

  async function loadSamples() {
    for (const id of Object.keys(song.samples)) if (!samples.has(id)) { try { const s = await getSample(id); if (s) samples.set(id, s); } catch { /* missing */ } }
    peaksCache.clear(); if (panel === 'sampler' || panel === 'tracks') renderPanel();
  }

  // ---------- animation & keys ----------
  let lastStep = -1;
  function tickUI() {
    cancelAnimationFrame(raf);
    const frame = () => {
      showPos(); drawTimeline();
      if (panel === 'drums' && tr().kind === 'drums') {
        const b = nowBeat(), step = b >= 0 && playing() ? Math.floor((b % bpb()) * 4) : -1, bar = Math.floor(b / bpb());
        if (step !== lastStep) { lastStep = step; root.querySelectorAll('.step.is-now').forEach((e) => e.classList.remove('is-now')); if (step >= 0 && tr().chain[bar] === patSel) root.querySelectorAll('[data-step$=":' + step + '"]').forEach((e) => e.classList.add('is-now')); }
        root.querySelectorAll<HTMLElement>('[data-bar]').forEach((c, i) => c.classList.toggle('is-now', playing() && i === bar));
      }
      if (playing()) raf = requestAnimationFrame(frame); else { lastStep = -1; root.querySelectorAll('.is-now').forEach((e) => e.classList.remove('is-now')); }
    };
    raf = requestAnimationFrame(frame);
  }
  const compHeld = new Set<string>();
  window.addEventListener('keydown', (e) => {
    const tg = e.target as HTMLElement;
    if (e.metaKey || e.ctrlKey || e.altKey || tg.closest('input,textarea,select')) return;
    const k = e.key.toLowerCase();
    if (k === ' ') { e.preventDefault(); if (!e.repeat) (playing() ? stop() : play()); return; }
    if (e.repeat) return;
    if (k === 'r' && !e.shiftKey && root.isConnected) { toggleRec(); return; }
    if (k === 'z') { kbBase = Math.max(24, kbBase - 12); if (panel === 'keys') renderKeys(); return; }
    if (k === 'x') { kbBase = Math.min(84, kbBase + 12); if (panel === 'keys') renderKeys(); return; }
    const i = KEYMAP.indexOf(k); if (i < 0) return;
    if (tr().kind === 'drums') { if (i < 8) padHit(DRUM_VOICES[i]); return; }
    compHeld.add(k); noteOn('k' + k, compNote(i));
    root.querySelector('[data-note="' + compNote(i) + '"]')?.classList.add('is-down');
  });
  window.addEventListener('keyup', (e) => { const k = e.key.toLowerCase(); if (!compHeld.has(k)) return; compHeld.delete(k); const i = KEYMAP.indexOf(k); noteOff('k' + k); root.querySelector('[data-note="' + compNote(i) + '"]')?.classList.remove('is-down'); });
  // swipe between panels (not on instruments)
  let sw: { x: number; y: number } | null = null;
  const panelsEl = $('[data-panels]');
  panelsEl.addEventListener('touchstart', (e) => { const t = e.target as HTMLElement; sw = t.closest('[data-noswipe],canvas,input,.keyboard,.pads,.steps') ? null : { x: e.touches[0].clientX, y: e.touches[0].clientY }; }, { passive: true });
  panelsEl.addEventListener('touchend', (e) => { if (!sw) return; const t = e.changedTouches[0], dx = t.clientX - sw.x, dy = t.clientY - sw.y; sw = null; if (Math.abs(dx) > 80 && Math.abs(dy) < 45) { const i = PANELS.findIndex(([p]) => p === panel); const n = PANELS[clamp(i + (dx < 0 ? 1 : -1), 0, PANELS.length - 1)][0]; if (n !== panel) setPanel(n); } }, { passive: true });
  root.addEventListener('gesturestart', (e) => e.preventDefault());
  window.addEventListener('resize', () => { if (panel === 'keys') buildKeyboard($('[data-keyboard]')); if (panel === 'drums') renderDrums(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) for (const id of [...held.keys()]) noteOff(id); });

  // ---------- go ----------
  applyTheme(theme.id, false);
  bindTop(); bindTimeline(); bindKeyboard(); bindPads(); bindChords();
  vizCanvas().addEventListener('click', cycleViz);
  vizCanvas().addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); cycleViz(); } });
  window.addEventListener('resize', () => drawViz(performance.now(), vizActive()));
  drawViz(performance.now(), false);
  renderTop(); renderChips(); setPanel('tracks');
  void loadSamples();
  if (firstVisit) showStart(false);

  // hooks for the browser checks
  (window as unknown as Record<string, unknown>).__synthStudio = {
    state: () => ({ playing: playing(), beat: nowBeat(), cur, panel, rec: rec?.kind ?? null, snap: song.snap, bars: song.bars, bpm: song.bpm, samples: samples.size, ctxState: actx?.state ?? 'none', loop: song.loop }),
    song: () => JSON.parse(JSON.stringify(song)),
    setSong: (s: unknown) => adopt(sanitiseSong(s)),
    select: (i: number) => selectTrack(i),
    panel: (p: Panel) => setPanel(p),
    setPlayhead: (b: number) => { playhead = b; showPos(); },
    genre: (g: Genre | 'empty') => adopt(genreSong(g)),
    tour: (i: number) => showTour(i),
    start: () => showStart(true),
    theme: () => theme.id,
    setTheme: (t: ThemeId) => applyTheme(t),
    viz: () => ({ mode: vizMode, running: !!vizRaf, active: vizActive() }),
    audition: () => audition ? { ti: audition.ti, pattern: patSel } : null,
  };
}
