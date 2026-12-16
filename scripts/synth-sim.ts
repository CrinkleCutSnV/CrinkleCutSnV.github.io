// Synth Studio: logic checks (quantise/snap, arranger, templates, MIDI, ZIP, WAV). Run: npm run check:synth
import * as S from './synth-lib';

let fails = 0;
const check = (ok: boolean, msg: string) => { console.log((ok ? 'PASS' : 'FAIL') + '  ' + msg); if (!ok) fails++; };
const near = (a: number, b: number, e = 1e-9) => Math.abs(a - b) < e;

// --- snap & quantise ---
check(S.snapBeats('off', 4) === 0 && S.snapBeats('1/16', 4) === 0.25 && S.snapBeats('1/8', 4) === 0.5 && S.snapBeats('beat', 4) === 1 && S.snapBeats('bar', 4) === 4, 'snap grid sizes in 4/4 (off, 1/16, 1/8, beat, bar)');
check(S.snapBeats('bar', 3) === 3, 'a bar snap follows the beats per bar (3/4 = 3 beats)');
check(near(S.quantise(1.13, 0.25), 1.25) && near(S.quantise(1.12, 0.25), 1.0) && near(S.quantise(2.74, 0.5), 2.5) && near(S.quantise(2.76, 0.5), 3), 'quantise rounds to the nearest grid line');
check(S.quantise(1.37, 0) === 1.37, 'snap off leaves timing alone');
let q = S.quantiseNote({ t: 31.9, d: 0.3, n: 60, v: 1 }, 0.25, 0, 32);
check(near(q.t, 0) && near(q.d, 0.25), 'a late note at the end of the loop wraps to its start (' + q.t + ')');
q = S.quantiseNote({ t: 5.1, d: 1.6, n: 60, v: 1 }, 4, 4, 12);
check(near(q.t, 4) && near(q.d, 2), 'bar snap: start to the bar, length to whole beats (' + q.t + ', ' + q.d + ')');
q = S.quantiseNote({ t: 2.2, d: 0.05, n: 60, v: 1 }, 0.5, 0, 32);
check(near(q.t, 2) && near(q.d, 0.5), 'very short notes get at least one grid step');
check(near(S.quantiseHit({ t: 7.9, voice: 'kick', v: 1 }, 1, 4, 8).t, 4), 'pad hits wrap inside the loop region too');
const song = S.newSong(); song.snap = '1/8';
const t1 = song.tracks[1]; t1.notes = [{ t: 0.3, d: 0.4, n: 60, v: 1 }, { t: 1.1, d: 0.6, n: 62, v: 1 }, { t: 1.9, d: 0.2, n: 64, v: 1 }];
const moved = S.requantiseTrack(t1, song);
check(moved === 3 && t1.notes.map((n) => n.t).join() === '0.5,1,2', 're-quantise moves notes onto the 1/8 grid (' + t1.notes.map((n) => n.t).join() + ')');
song.snap = 'off'; check(S.requantiseTrack(t1, song) === 0, 're-quantise does nothing with snap off');
const dupe = S.newSong(); dupe.snap = 'beat'; dupe.tracks[1].notes = [{ t: 0.9, d: 1, n: 60, v: 1 }, { t: 1.1, d: 1, n: 60, v: 1 }];
S.requantiseTrack(dupe.tracks[1], dupe); check(dupe.tracks[1].notes.length === 1, 'two hits of the same note landing on one grid line merge');
check(JSON.stringify(S.snapLoop(5.7, 2.2, 8)) === '{"start":2,"end":6}', 'loop region snaps outwards to whole bars');
check(JSON.stringify(S.snapLoop(7.5, 9, 8)) === '{"start":7,"end":8}', 'loop region stays inside the song');
check(S.snapClipBar(2.6, 2, 8) === 3 && S.snapClipBar(7.4, 2, 8) === 6 && S.snapClipBar(-1, 1, 8) === 0, 'dragged clips snap to bar lines inside the song');
const clip = { id: 'c', sampleId: 's', bar: 6, bars: 1, offset: 0 };
check(S.snapClipLength(1.6, clip, 8, 4) === 2 && S.snapClipLength(5, clip, 8, 4) === 2 && S.snapClipLength(0.2, clip, 8, 4) === 1, 'trimmed clips snap to whole bars (1 to the song end)');
check(S.wholeBars(4.1, 2) === 2 && S.wholeBars(4.9, 2) === 2 && S.wholeBars(5.1, 2) === 3 && S.wholeBars(0.4, 2) === 1, 'mic takes auto-trim to the nearest whole bar');
check(near(S.wrapBeat(33, 0, 32), 1) && near(S.wrapBeat(17.5, 8, 16), 9.5), 'live beats wrap into the loop');

// --- bar range edits ---
const r = S.newSong(); const rt = r.tracks[1];
rt.notes = [{ t: 0, d: 1, n: 60, v: 1 }, { t: 4.5, d: 1, n: 62, v: 1 }];
S.rangeEdit(rt, r, 0, 1, 'copy');
check(rt.notes.length === 2 && rt.notes.some((n) => n.t === 4 && n.n === 60) && !rt.notes.some((n) => n.t === 4.5), 'copying bar 1 onto bar 2 replaces what was there');
S.rangeEdit(rt, r, 1, 2, 'right'); check(rt.notes.some((n) => n.t === 8), 'moving a bar right shifts it by exactly one bar');

// --- genre templates ---
for (const g of ['house', 'disco', 'techno', 'dnb'] as const) {
  const s = S.genreSong(g);
  const names = s.sections.map((x) => x.name).join(',');
  check(s.bpm === S.GENRES[g].bpm && names === 'Intro,Build,Drop,Breakdown,Drop 2,Outro' && s.bars === s.sections.reduce((a, x) => a + x.bars, 0), g + ': ' + s.bpm + ' BPM, ' + s.bars + ' bars, structure ' + names);
  const synthNotes = s.tracks.filter((t) => t.kind === 'synth').flatMap((t) => t.notes);
  check(synthNotes.length > 20 && synthNotes.every((n) => S.inScale(s, n.n)), g + ': bass, chords and pad all stay in ' + S.keyLabel(s));
  const ev = S.compileEvents(s), bpb = s.beatsPerBar;
  const bd = s.sections.findIndex((x) => x.name === 'Breakdown'), st = S.sectionStart(s, bd), en = st + s.sections[bd].bars;
  check(!ev.some((e) => e.ti === 0 && e.t >= st * bpb && e.t < en * bpb), g + ': no kick in the breakdown (arranger gating)');
  check(ev.some((e) => e.ti === 2 && e.t >= S.sectionStart(s, 2) * bpb && e.t < (S.sectionStart(s, 2) + 16) * bpb), g + ': the bass plays in the drop');
  check(s.fx.some((f) => f.kind === 'riser') && s.fx.some((f) => f.kind === 'sweep'), g + ': the build has a riser and a filter sweep');
}
const house = S.genreSong('house');
check(house.tracks[0].patterns[0].kick.slice(0, 16).map((v, i) => (v ? i : -1)).filter((i) => i >= 0).join() === '0,4,8,12', 'house: four-on-the-floor kick');
check(house.tracks[1].patterns[0].openhat.slice(0, 16).map((v, i) => (v ? i : -1)).filter((i) => i >= 0).join() === '2,6,10,14' && house.tracks[1].patterns[0].clap[4] > 0 && house.tracks[1].patterns[0].clap[12] > 0, 'house: off-beat open hats and claps on 2 and 4');
const dnb = S.genreSong('dnb');
check(dnb.tracks[0].patterns[0].kick.slice(0, 16).map((v, i) => (v ? i : -1)).filter((i) => i >= 0).join() === '0,10' && dnb.tracks[1].patterns[0].snare[4] > 0 && dnb.tracks[1].patterns[0].snare[12] > 0, 'drum & bass: two-step (kick on 1 and the "and" of 3, snares on 2 and 4)');
const disco = S.genreSong('disco'); const db = disco.tracks[2].notes.filter((n) => n.t < 4).map((n) => n.n);
check(db.length === 8 && db[1] - db[0] === 12, 'disco: octave-jumping bass');
const techno = S.genreSong('techno');
check(techno.tracks[1].patterns[0].hat.slice(0, 16).every((v) => v > 0), 'techno: driving 16th hats');
check(S.chordNotes(house, 0).join() === '57,60,64' && S.chordName(house, 0) === 'Am' && S.chordName(house, 5) === 'F' && S.chordName(house, 1) === 'Bdim', 'A minor chords: Am = A3 C4 E4, VI = F, ii° = Bdim');

// --- arranger ---
const a = S.genreSong('house');
const build = a.sections[1], fillBar = S.sectionStart(a, 1) + build.bars - 1;
check(a.tracks[1].chain[fillBar] === 3, 'the template puts a fill in the last bar of the build');
const next = a.sections.map((x) => ({ ...x, src: x.id as string | null }));
const [b0] = next.splice(1, 1); next.splice(3, 0, b0); // move the build after the breakdown
S.rearrange(a, next);
const nb = a.sections.findIndex((x) => x.name === 'Build');
check(nb === 3 && a.bars === 64, 'moving a section keeps the song length (' + a.bars + ' bars)');
const newFill = S.sectionStart(a, nb) + 7;
check(a.tracks[1].chain[newFill] === 3 && a.tracks[1].chain[fillBar] !== 3, 'the fill and FX travel with the moved section (bar ' + (newFill + 1) + ')');
check(a.fx.some((f) => f.kind === 'riser' && f.bar === S.sectionStart(a, nb) + 4), 'the riser moved too, still in the last 4 bars');
const n2 = a.sections.map((x) => ({ ...x, src: x.id as string | null })); n2.splice(1, 0, { ...n2[0], id: 'dup' });
S.rearrange(a, n2);
check(a.bars === 72 && a.sections[1].id === 'dup' && a.sections[1].on.join() === a.sections[0].on.join(), 'duplicating a section adds its bars and its track on/offs');
const n3 = a.sections.map((x) => ({ ...x, src: x.id as string | null })); n3[0] = { ...n3[0], bars: 16 };
S.rearrange(a, n3); check(a.bars === 80 && a.tracks[0].chain.length === 80, 'growing a section from 8 to 16 bars repeats its content');

// --- variation & presets ---
const pv = S.varyPattern(house.tracks[1].patterns[0], 42);
check(JSON.stringify(pv) !== JSON.stringify(house.tracks[1].patterns[0]) && pv.clap[4] > 0, 'Variation changes the pattern but keeps the backbeat');
const pp = S.emptyPattern(); S.applyDrumPreset(pp, 0, 1); check(pp.kick.slice(0, 16).filter((v) => v).length === 2, 'drum preset “Two-step” writes the kick row');

// --- MIDI, ZIP, WAV ---
const mid = S.writeMidi(house), info = S.readMidi(mid), ev = S.compileEvents(house);
check(info.format === 1 && info.ppq === S.PPQ && Math.round(info.bpm) === 124, 'MIDI: type 1, ' + info.ppq + ' PPQ, 124 BPM tempo');
check(info.noteOns === ev.length, 'MIDI: every note is there (' + info.noteOns + ' of ' + ev.length + ')');
check(info.drumNotes === ev.filter((e) => e.kind === 'drum').length, 'MIDI: drums on channel 10 (' + info.drumNotes + ')');
check(info.ntrks === 1 + new Set(ev.map((e) => e.ti)).size && info.names.includes('Kick') && info.names.includes('Bass'), 'MIDI: one track per instrument plus tempo (' + info.ntrks + ')');
const zip = S.makeZip([{ name: '01 Kick.wav', data: new Uint8Array([1, 2, 3]) }, { name: '02 Beat.wav', data: new Uint8Array(1000).fill(7) }]);
const zr = S.readZip(zip);
check(zr.length === 2 && zr.every((f) => f.crcOk) && zr[1].data.length === 1000, 'ZIP: files and CRCs read back');
const ch = [new Float32Array(441).map((_, i) => Math.sin(i / 7) * 0.5), new Float32Array(441)];
const w = S.decodeWav16(S.encodeWav(ch, 44100));
check(w.frames === 441 && w.sampleRate === 44100 && w.channels.length === 2 && Math.abs(w.channels[0][10] - ch[0][10]) < 1e-3, 'WAV: 16-bit stereo round trip');
const proj = S.sanitiseSong(JSON.parse(JSON.stringify(house)));
check(proj.sections.length === 6 && proj.tracks[2].loopBars === 4 && proj.key === 9, 'project files keep sections, loops and key');

console.log(fails ? fails + ' FAILED' : 'All synth checks passed');
if (fails) process.exit(1);
