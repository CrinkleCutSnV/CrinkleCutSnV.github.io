// Synth Studio: browser checks + screenshots. Needs npm run build && npm run preview on :4321,
// and node_modules/.cache/synth-lib.mjs (npm run test:synth builds it).
import { chromium } from 'playwright';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import * as S from '../node_modules/.cache/synth-lib.mjs';

const BASE = process.env.BASE_URL || 'http://localhost:4321';
const OUT = process.env.OUT_DIR || '/workspace/plane-shots';
const PRE = process.env.SHOT_PREFIX || 'synth';
mkdirSync(OUT, { recursive: true });
let failures = 0;
const check = (ok, msg) => { console.log((ok ? 'PASS' : 'FAIL') + '  ' + msg); if (!ok) failures++; };
const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--autoplay-policy=no-user-gesture-required'] });

// a 1-second test tone for the sampler
const tone = new Float32Array(44100).map((_, i) => Math.sin((2 * Math.PI * 440 * i) / 44100) * 0.4 * Math.min(1, (44100 - i) / 2000));
const TONE = '/tmp/synth-test-tone.wav';
writeFileSync(TONE, S.encodeWav([tone], 44100));

async function open(ctxOpts, fresh = true) {
  const errors = [];
  const ctx = await browser.newContext({ acceptDownloads: true, ...ctxOpts });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto(BASE + '/apps/synth-studio/');
  if (fresh) { await page.evaluate(() => { localStorage.clear(); indexedDB.deleteDatabase('crinklecut-synth-studio'); }); await page.reload(); }
  await page.waitForTimeout(300);
  const st = () => page.evaluate(() => window.__synthStudio.state());
  const song = () => page.evaluate(() => window.__synthStudio.song());
  const noOverflow = async (what, label) => check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), label + ': no sideways scrolling (' + what + ')');
  return { ctx, page, errors, st, song, noOverflow };
}
const tab = (page, p) => page.locator('[data-tab="' + p + '"]').click();
const shot = (page, name) => page.screenshot({ path: OUT + '/' + PRE + '-' + name + '.png' });
async function download(page, sel) {
  const [d] = await Promise.all([page.waitForEvent('download', { timeout: 120000 }), page.locator(sel).click()]);
  const p = '/tmp/' + d.suggestedFilename(); await d.saveAs(p); return { name: d.suggestedFilename(), bytes: new Uint8Array(readFileSync(p)) };
}

// ---------------- phone portrait: the full tour ----------------
{
  const label = 'phone';
  const { ctx, page, errors, st, song, noOverflow } = await open({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  // start screen
  check(await page.locator('[data-start]').isVisible(), label + ': first visit opens “Start a new song”');
  check(await page.locator('[data-genre]').count() === 5, label + ': four genres plus an empty song');
  await shot(page, 'genre-picker-phone');
  await page.locator('[data-genre="house"]').click();
  await page.waitForTimeout(200);
  let s = await st();
  check(s.bpm === 124 && s.bars === 64, label + ': House template: 124 BPM, 64 bars (' + s.bpm + ', ' + s.bars + ')');
  check(await page.locator('[data-tour]').isVisible(), label + ': the 4-step walkthrough starts');
  await shot(page, 'walkthrough-phone');
  for (let i = 0; i < 3; i++) await page.locator('[data-tour-next]').click();
  await page.locator('[data-arranger]').scrollIntoViewIfNeeded();
  await shot(page, 'walkthrough-step4-phone');
  await page.locator('[data-tour-next]').click();
  check(!(await page.locator('[data-tour]').isVisible()), label + ': walkthrough finishes');
  // arranger
  const sg = await song();
  check(sg.sections.map((x) => x.name).join() === 'Intro,Build,Drop,Breakdown,Drop 2,Outro', label + ': arranger pre-filled with Intro → Outro');
  check(await page.locator('[data-cell]').count() === 48, label + ': 8 tracks × 6 sections of on/off squares');
  check(await page.locator('[data-tip]').isVisible(), label + ': a tip is showing');
  await page.locator('[data-section="3"]').click(); // Breakdown
  await page.waitForTimeout(100);
  const tipText = await page.locator('[data-tip]').innerText();
  check(/kick|riser|bass|melody|tune|Snap/i.test(tipText), label + ': contextual tip: “' + tipText.split('\n')[0].slice(0, 70) + '…”');
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.locator('[data-arranger]').scrollIntoViewIfNeeded();
  await shot(page, 'arranger-phone');
  await page.locator('[data-cell="3:3"]').click();
  check((await song()).sections[3].on[3] === false, label + ': tapping a square switches a track off in that section');
  await page.locator('[data-cell="3:3"]').click();
  await page.locator('[data-section="1"]').click();
  await page.locator('[data-sec-dup]').click();
  s = await st(); check(s.bars === 72 && (await song()).sections.length === 7, label + ': duplicating the Build adds 8 bars (' + s.bars + ')');
  await page.locator('[data-section="2"]').click();
  page.once('dialog', (d) => d.accept());
  await page.locator('[aria-label="Delete section"]').click();
  check((await st()).bars === 64, label + ': deleting it takes the song back to 64 bars');
  await noOverflow('arranger', label);
  // play
  await page.locator('[data-play]').click();
  await page.waitForTimeout(1500);
  s = await st();
  check(s.playing && s.beat > 0.5 && s.ctxState === 'running', label + ': ▶ plays (beat ' + s.beat.toFixed(2) + ', audio ' + s.ctxState + ')');
  await page.locator('[data-play]').click();
  check(!(await st()).playing, label + ': ■ stops');
  // snap controls
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.locator('[data-snap-v="beat"]').click();
  check((await st()).snap === 'beat', label + ': snap set to Beat');
  await page.locator('[data-snap-v="1/16"]').click();
  await page.evaluate(() => window.scrollTo(0, document.querySelector('.ss').getBoundingClientRect().top + window.scrollY - 8));
  await shot(page, 'snap-phone');
  // keys: in-key only, chord pad, record with snap
  await page.evaluate(() => window.__synthStudio.select(5)); // Lead
  await tab(page, 'keys');
  const notes = await page.locator('[data-keyboard] [data-note]').evaluateAll((els) => els.map((e) => Number(e.dataset.note)));
  check(notes.length >= 7 && notes.every((n) => [0, 2, 3, 5, 7, 8, 10].includes(((n - 9) % 12 + 12) % 12)), label + ': key lock shows only A minor notes (' + notes.length + ' keys)');
  check(await page.locator('[data-chord]').count() === 7 && /Am/.test(await page.locator('[data-chord="0"]').innerText()), label + ': chord pad has the 7 chords of A minor');
  await shot(page, 'keys-phone');
  // record two notes on the Lead with 1/16 snap (count-in is one bar ≈ 1.94 s at 124 BPM)
  await page.evaluate(() => window.__synthStudio.setPlayhead(0));
  await page.locator('[data-rec]').click();
  await page.waitForTimeout(2600);
  const k1 = page.locator('[data-keyboard] [data-note]').nth(2); await k1.scrollIntoViewIfNeeded(); const b1 = await k1.boundingBox();
  await page.mouse.move(b1.x + b1.width / 2, b1.y + b1.height * 0.6); await page.mouse.down(); await page.waitForTimeout(260); await page.mouse.up();
  await page.waitForTimeout(400);
  const k2 = page.locator('[data-keyboard] [data-note]').nth(4), b2 = await k2.boundingBox();
  await page.mouse.move(b2.x + b2.width / 2, b2.y + b2.height * 0.6); await page.mouse.down(); await page.waitForTimeout(200); await page.mouse.up();
  await page.waitForTimeout(200);
  await page.locator('[data-play]').click();
  const lead = (await song()).tracks[5].notes;
  check(lead.length >= 2, label + ': recorded ' + lead.length + ' notes on the Lead');
  check(lead.every((n) => Math.abs(n.t * 4 - Math.round(n.t * 4)) < 1e-6 && n.d >= 0.25), label + ': recorded notes landed on the 1/16 grid (' + lead.map((n) => n.t).join(', ') + ')');
  // chord loop + bass follows
  await page.evaluate(() => window.__synthStudio.select(3));
  await page.locator('[data-prog="Soulful"]').click();
  const ch = (await song()).tracks[3];
  check(ch.loopBars === 4 && ch.notes.length > 0 && JSON.stringify((await song()).progression) === '[0,3,5,4]', label + ': one-tap chord loop written (Soulful)');
  await page.evaluate(() => window.__synthStudio.select(2));
  await page.locator('[data-bass-follow]').click();
  const bassN = (await song()).tracks[2].notes;
  check(bassN.filter((n) => n.t >= 4 && n.t < 8).every((n) => ((n.n - 2) % 12 + 12) % 12 === 0), label + ': bass follows the chords (bar 2 is on D for Dm)');
  // drums
  await page.evaluate(() => window.__synthStudio.select(1));
  await tab(page, 'drums');
  const before = JSON.stringify((await song()).tracks[1].patterns[1]);
  await page.locator('[data-variation]').click();
  check(JSON.stringify((await song()).tracks[1].patterns[1]) !== before, label + ': Variation made a new pattern B');
  await page.locator('[data-dpreset="2:2"]').click();
  check((await song()).tracks[1].patterns[0].hat.slice(0, 16).every((v) => v > 0), label + ': “16ths” hi-hat preset fills the row');
  await shot(page, 'drums-phone');
  await noOverflow('drums', label);
  // sampler: load a file, mic denied gracefully, drop on timeline
  await page.evaluate(() => window.__synthStudio.select(6));
  await tab(page, 'sampler');
  await page.locator('[data-sample-file]').setInputFiles(TONE);
  await page.waitForFunction(() => window.__synthStudio.state().samples === 1, null, { timeout: 10000 });
  const sm = Object.values((await song()).samples)[0];
  check(sm && Math.abs(sm.duration - 1) < 0.01 && sm.peak > 0.3, label + ': loaded a 1 s WAV from a file (peak ' + (sm?.peak ?? 0).toFixed(2) + ')');
  await page.locator('[data-mic]').click();
  await page.waitForSelector('[data-sampler-msg].is-err', { timeout: 15000 }).catch(() => {});
  const msg = await page.locator('[data-sampler-msg]').innerText();
  check(/audio file/i.test(msg) && (await page.locator('[data-sampler-msg].is-err').count()) === 1 && (await st()).rec === null, label + ': no mic permission is handled kindly: “' + msg.slice(0, 60) + '…”');
  await shot(page, 'sampler-phone');
  await page.locator('[data-use-clip]').click();
  check((await song()).tracks[6].clips.length === 1 && (await song()).tracks[6].clips[0].bars === 1, label + ': sample dropped on the timeline as a 1-bar clip');
  // mixer
  await tab(page, 'mixer');
  await shot(page, 'mixer-phone');
  const vol = page.locator('[data-knob="vol0"]'), vb = await vol.boundingBox();
  const v0 = (await song()).tracks[0].volume;
  await page.mouse.move(vb.x + vb.width / 2, vb.y + 40); await page.mouse.down(); await page.mouse.move(vb.x + vb.width / 2, vb.y + 90, { steps: 5 }); await page.mouse.up();
  const v1 = (await song()).tracks[0].volume;
  check(v1 < v0 - 0.1, label + ': dragging a fader down turns it down (' + v0.toFixed(2) + ' → ' + v1.toFixed(2) + ')');
  await vol.dblclick();
  check(Math.abs((await song()).tracks[0].volume - 0.8) < 1e-6, label + ': double-tap resets it');
  // exports: make the song short so this stays quick
  await page.evaluate(() => { const s = window.__synthStudio.song(); s.sections = s.sections.slice(1, 3).map((x) => ({ ...x, bars: 4 })); s.bars = 8; window.__synthStudio.setSong(s); });
  await tab(page, 'song');
  const sNow = await song();
  const secs = sNow.bars * sNow.beatsPerBar * 60 / sNow.bpm, frames = Math.ceil((secs + 2) * 44100);
  // iPhone flow: links (no auto-download) on iOS; Chromium auto-downloads, so catch it
  const mix = await download(page, '[data-export="mix"]');
  const w = S.decodeWav16(mix.bytes);
  let rms = 0; for (let i = 0; i < w.frames; i++) rms += w.channels[0][i] ** 2; rms = Math.sqrt(rms / w.frames);
  let peak = 0; for (const c of w.channels) for (const x of c) peak = Math.max(peak, Math.abs(x));
  check(mix.name.endsWith('.wav') && w.channels.length === 2 && w.sampleRate === 44100, label + ': mix export is a stereo 44.1 kHz WAV (' + mix.name + ')');
  check(w.frames === frames, label + ': mix length = song + 2 s tail (' + (w.frames / 44100).toFixed(2) + ' s)');
  check(rms > 0.02 && peak < 1.0, label + ': mix is not silent and not clipped (rms ' + rms.toFixed(3) + ', peak ' + peak.toFixed(3) + ')');
  const midi = await download(page, '[data-export="midi"]');
  const mi = S.readMidi(midi.bytes), expected = S.compileEvents(S.sanitiseSong(sNow)).length;
  check(mi.format === 1 && Math.round(mi.bpm) === sNow.bpm && mi.noteOns === expected && mi.drumNotes > 0, label + ': MIDI export: type 1, ' + Math.round(mi.bpm) + ' BPM, ' + mi.noteOns + '/' + expected + ' notes, drums on ch 10');
  const stems = await download(page, '[data-export="stems"]');
  const files = S.readZip(stems.bytes);
  const want = sNow.tracks.filter((t) => S.trackHasContent(S.sanitiseSong(sNow), S.sanitiseSong(sNow).tracks[sNow.tracks.indexOf(t)])).length + (sNow.fx.some((f) => f.kind === 'riser' && f.bar < sNow.bars) ? 1 : 0);
  const lens = files.map((f) => S.decodeWav16(f.data).frames);
  check(files.length === want && files.every((f) => f.crcOk), label + ': stems zip has ' + files.length + ' WAVs (' + files.map((f) => f.name).join(', ') + ')');
  check(lens.every((l) => l === frames), label + ': every stem is the same length as the mix, from bar 1');
  const silent = files.filter((f) => { const d = S.decodeWav16(f.data); let m = 0; for (const x of d.channels[0]) m = Math.max(m, Math.abs(x)); return m < 0.001; });
  check(silent.length === 0, label + ': no silent stems' + (silent.length ? ' (' + silent.map((f) => f.name).join() + ')' : ''));
  const proj = await download(page, '[data-export="project"]');
  const pj = JSON.parse(new TextDecoder().decode(proj.bytes));
  check(pj.app === 'crinklecut-synth-studio' && Object.keys(pj.samples).length === 1, label + ': project export includes the sample');
  check(await page.locator('[data-download]').count() >= 4, label + ': download links stay on screen (for iPhone)');
  await page.evaluate(() => window.scrollTo(0, document.querySelector('[data-export-status]').getBoundingClientRect().top + window.scrollY - 500));
  await shot(page, 'export-phone');
  // persistence (song + sample survive a reload)
  await page.reload(); await page.waitForTimeout(600);
  check((await st()).samples === 1 && (await song()).tracks[6].clips.length === 1, label + ': song and sample are still there after a reload (IndexedDB)');
  check(!(await page.locator('[data-start]').isVisible()), label + ': returning visitors go straight to their song');
  await noOverflow('song', label);
  check(errors.length === 0, label + ': no page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''));
  await ctx.close();
}

// ---------------- phone landscape ----------------
{
  const label = 'landscape';
  const { ctx, page, errors, st, noOverflow } = await open({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  await page.locator('[data-genre="techno"]').click();
  await page.evaluate(() => localStorage.setItem('crinklecut.synthStudio.toured', '1'));
  if (await page.locator('[data-tour]').isVisible()) for (let i = 0; i < 4; i++) await page.locator('[data-tour-next]').click();
  check((await st()).bpm === 130, label + ': Techno template at 130 BPM');
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot(page, 'arranger-landscape');
  await page.evaluate(() => window.__synthStudio.select(3));
  await tab(page, 'keys');
  await page.locator('[data-keyboard]').scrollIntoViewIfNeeded();
  await shot(page, 'keys-landscape');
  await page.evaluate(() => window.__synthStudio.select(1));
  await tab(page, 'drums');
  await page.locator('[data-pads]').scrollIntoViewIfNeeded();
  await shot(page, 'drums-landscape');
  await noOverflow('landscape', label);
  check(errors.length === 0, label + ': no page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''));
  await ctx.close();
}

// ---------------- desktop ----------------
{
  const label = 'desktop';
  const { ctx, page, errors, st, song, noOverflow } = await open({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
  await shot(page, 'genre-picker-desktop');
  await page.locator('[data-genre="dnb"]').click();
  for (let i = 0; i < 4; i++) if (await page.locator('[data-tour-next]').isVisible()) await page.locator('[data-tour-next]').click();
  check((await st()).bpm === 174, label + ': Drum & Bass template at 174 BPM');
  await shot(page, 'arranger-desktop');
  // computer keyboard plays the selected track
  await page.evaluate(() => window.__synthStudio.select(5));
  await tab(page, 'keys');
  await page.keyboard.down('a'); await page.waitForTimeout(150);
  check(await page.locator('[data-keyboard] .is-down').count() === 1, label + ': computer key A plays a note');
  await page.keyboard.up('a');
  await page.locator('[data-adv]').click();
  check(await page.locator('[data-knob="Attack"]').isVisible(), label + ': Advanced shows the envelope knobs');
  await shot(page, 'keys-desktop');
  await page.locator('[data-adv]').click();
  check(!(await page.locator('[data-knob="Attack"]').isVisible()), label + ': …and hides them again');
  await tab(page, 'mixer');
  await shot(page, 'mixer-desktop');
  await page.keyboard.press(' '); await page.waitForTimeout(800);
  check((await st()).playing, label + ': Space plays');
  await page.keyboard.press(' ');
  await noOverflow('desktop', label);
  // home page card
  await page.goto(BASE + '/');
  check(await page.locator('a.card[href="/apps/synth-studio/"]').count() === 1, 'home page has a Synth Studio card');
  await page.locator('a.card[href="/apps/synth-studio/"]').scrollIntoViewIfNeeded();
  await shot(page, 'home-desktop');
  check(errors.length === 0, label + ': no page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''));
  await ctx.close();
}
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  const page = await ctx.newPage(); await page.goto(BASE + '/');
  await page.locator('a.card[href="/apps/synth-studio/"]').scrollIntoViewIfNeeded();
  await page.screenshot({ path: OUT + '/' + PRE + '-home-phone.png' });
  await ctx.close();
}
await browser.close();
console.log(failures ? failures + ' FAILED' : 'All Synth Studio browser checks passed');
if (failures) process.exit(1);
