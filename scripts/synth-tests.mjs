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
// ---------------- appearance themes + top-bar New song ----------------
{
  const label = 'themes';
  const { ctx, page, errors, st, song, noOverflow } = await open({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const themeAttr = () => page.evaluate(() => [document.documentElement.getAttribute('data-ss-theme'), document.querySelector('[data-synth-studio]').getAttribute('data-ss-theme')]);
  const bodyBg = () => page.evaluate(() => { const b = getComputedStyle(document.body).backgroundColor; return b === 'rgba(0, 0, 0, 0)' ? getComputedStyle(document.documentElement).backgroundColor : b; });
  await page.locator('[data-genre="house"]').click();
  await page.evaluate(() => window.__synthStudio.tour(99));
  check(JSON.stringify(await themeAttr()) === '["paper","paper"]', label + ': starts on the Paper theme');
  const small = await page.evaluate(() => ['[data-new-top]', '[data-theme-btn]'].map((s) => { const r = document.querySelector(s).getBoundingClientRect(); return Math.min(r.width, r.height); }));
  check(small.every((v) => v >= 44), label + ': top-bar New and Theme buttons are at least 44px (' + small.join(', ') + ')');
  check(!(await page.locator('[data-theme-picker]').isVisible()), label + ': theme picker starts closed');
  await page.locator('[data-theme-btn]').click();
  check(await page.locator('[data-theme-picker]').isVisible() && (await page.locator('[data-theme-picker] [data-theme]').count()) === 5, label + ': Theme button opens a picker with 5 themes');
  check((await page.locator('[data-theme-btn]').getAttribute('aria-expanded')) === 'true', label + ': Theme button reports expanded');
  await shot(page, 'theme-picker-phone');
  const expect = { cyberpunk: 'rgb(10, 8, 32)', matrix: 'rgb(0, 0, 0)', terminator: 'rgb(13, 13, 15)', studio: 'rgb(26, 27, 31)', paper: 'rgb(255, 250, 240)' };
  for (const t of ['cyberpunk', 'matrix', 'terminator', 'studio', 'paper']) {
    await page.locator('[data-theme-picker] [data-theme="' + t + '"]').click();
    const attrs = await themeAttr();
    const stored = await page.evaluate(() => localStorage.getItem('crinklecut.synth.theme'));
    const pressed = await page.locator('[data-theme-picker] [data-theme="' + t + '"]').getAttribute('aria-pressed');
    check(attrs[0] === t && attrs[1] === t && stored === t && pressed === 'true', label + ': choosing ' + t + ' applies it to the page and the app, and saves it');
    check((await bodyBg()) === expect[t], label + ': ' + t + ' page background is ' + expect[t] + ' (got ' + (await bodyBg()) + ')');
  }
  // dark-theme readability: button text should be light, not the old dark ink
  await page.locator('[data-theme-picker] [data-theme="cyberpunk"]').click();
  const darkText = await page.evaluate(() => getComputedStyle(document.querySelector('.arr-acts .b')).color);
  check(darkText !== 'rgb(43, 45, 66)', label + ': dark themes use light button text (' + darkText + ')');
  await page.locator('[data-theme-btn]').click();
  // persistence across reload, applied before paint by the head script
  await page.reload();
  check((await themeAttr())[0] === 'cyberpunk' && (await bodyBg()) === expect.cyberpunk, label + ': Cyberpunk survives a reload');
  check(!(await page.locator('[data-start]').isVisible()), label + ': reload goes back to the song');
  for (const t of ['cyberpunk', 'matrix', 'terminator', 'studio']) {
    await page.evaluate((t) => window.__synthStudio.setTheme(t), t);
    for (const p of ['tracks', 'keys', 'drums', 'sampler', 'mixer', 'song']) {
      await page.evaluate((p) => window.__synthStudio.panel(p), p);
      await page.waitForTimeout(80);
      await noOverflow(t + ' ' + p, label);
    }
    await page.evaluate(() => window.__synthStudio.panel('song'));
    check((await page.locator('[data-song-themes] [data-theme]').count()) === 5, label + ': ' + t + ': Song tab lists all 5 themes');
    check((await page.locator('[data-song-themes] [data-theme="' + t + '"]').getAttribute('aria-pressed')) === 'true', label + ': ' + t + ': Song tab marks the active theme');
    await page.evaluate(() => window.__synthStudio.start());
    await noOverflow(t + ' start screen', label);
    await page.locator('[data-start-close]').click();
    await page.evaluate(() => window.__synthStudio.tour(0));
    await noOverflow(t + ' walkthrough', label);
    await page.evaluate(() => window.__synthStudio.tour(99));
  }
  // Song tab theme row switches themes
  await page.evaluate(() => window.__synthStudio.panel('song'));
  await page.locator('[data-song-themes] [data-theme="matrix"]').click();
  check((await themeAttr())[0] === 'matrix' && (await page.evaluate(() => localStorage.getItem('crinklecut.synth.theme'))) === 'matrix', label + ': Song tab theme row switches to Matrix');
  // top-bar New song opens the genre picker, including the blank song
  const before = JSON.stringify(await song());
  await page.locator('[data-new-top]').click();
  check(await page.locator('[data-start]').isVisible(), label + ': top-bar ✨ New opens “Start a new song”');
  check((await page.locator('[data-genre]').count()) === 5 && (await page.locator('[data-genre="empty"]').isVisible()), label + ': …with House, Disco, Techno, Drum & Bass and a blank song');
  await page.locator('[data-start-close]').click();
  check(!(await page.locator('[data-start]').isVisible()) && JSON.stringify(await song()) === before, label + ': closing it keeps the current song');
  await page.locator('[data-new-top]').click();
  await page.locator('[data-genre="empty"]').click();
  check(!(await page.locator('[data-start]').isVisible()) && (await song()).tracks.every((t) => !t.notes.length && !t.hits.length && !t.clips.length), label + ': Blank song starts an empty track');
  await page.evaluate(() => window.__synthStudio.panel('song'));
  check(await page.locator('[data-song] [data-new]').isVisible(), label + ': the Song tab still has its own New song button');
  // timeline canvas follows the theme
  await page.evaluate(() => window.__synthStudio.panel('tracks'));
  await page.waitForTimeout(200);
  const px = await page.evaluate(() => { const cv = document.querySelector('[data-timeline]'); const g = cv.getContext('2d'); const d = g.getImageData(Math.round(cv.width * 0.9), cv.height - 4, 1, 1).data; return [d[0], d[1], d[2]]; });
  check(px[0] < 60 && px[1] < 60 && px[2] < 60, label + ': timeline background is dark in Matrix (' + px.join(',') + ')');
  await shot(page, 'theme-matrix-check-phone');
  check(errors.length === 0, label + ': no page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''));
  await ctx.close();
}

// ---------------- visualiser, drum pattern loop, splash cymbal ----------------
{
  const label = 'extras';
  const { ctx, page, errors, st, song, noOverflow } = await open({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await page.locator('[data-genre="house"]').click();
  await page.evaluate(() => window.__synthStudio.tour(99));
  const vizInfo = () => page.evaluate(() => window.__synthStudio.viz());
  const vizPixels = () => page.evaluate(() => {
    const cv = document.querySelector('[data-viz]'), g = cv.getContext('2d'), d = g.getImageData(0, 0, cv.width, cv.height).data;
    let lit = 0; for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 200) lit++;
    return lit;
  });
  check(await page.locator('[data-viz]').isVisible(), label + ': the visualiser strip is under the transport');
  const vh = (await page.locator('[data-viz]').boundingBox()).height;
  check(vh >= 40 && vh <= 56, label + ': visualiser is slim on a phone (' + vh + 'px)');
  const idle = await vizPixels();
  check(!(await vizInfo()).running, label + ': visualiser animation is stopped while idle');
  // splash
  await page.evaluate(() => window.__synthStudio.select(1));
  await tab(page, 'drums');
  check(await page.locator('[data-pad="splash"]').isVisible(), label + ': the Drums tab has a Splash pad');
  check(await page.locator('.st-l', { hasText: 'Splash' }).count() === 1, label + ': the step sequencer has a Splash row');
  check(await page.locator('[data-pat-loop]').isVisible(), label + ': the Drums tab has a Loop pattern button');
  await page.locator('[data-pat-loop]').click();
  await page.evaluate(() => { const b = document.querySelector('[data-pat-loop]').getBoundingClientRect(); window.scrollTo(0, b.top + scrollY - 170); });
  await page.waitForTimeout(500);
  await shot(page, 'drums-splash-loop-phone');
  await page.locator('[data-pat-loop]').click();
  await page.evaluate(() => window.scrollTo(0, 0));
  // old saved song without splash
  const old = await song();
  for (const t of old.tracks) for (const p of t.patterns ?? []) delete p.splash;
  await page.evaluate((s) => window.__synthStudio.setSong(s), old);
  const loaded = await song();
  check(loaded.tracks.filter((t) => t.kind === 'drums').every((t) => t.patterns.every((p) => Array.isArray(p.splash) && p.splash.length >= 16 && p.splash.every((x) => x === 0))), label + ': an old song without splash loads with empty splash rows');
  await page.evaluate(() => window.__synthStudio.genre('house'));
  await page.evaluate(() => window.__synthStudio.select(1));
  await tab(page, 'drums');
  // add splash hits to pattern A
  const s2 = await song();
  const di = s2.tracks.findIndex((t) => t.kind === 'drums');
  s2.tracks[di].patterns[0].splash = s2.tracks[di].patterns[0].splash.map((_, i) => (i % 4 === 2 ? 1 : 0));
  await page.evaluate((s) => window.__synthStudio.setSong(s), s2);
  await page.evaluate((i) => window.__synthStudio.select(i), di);
  await tab(page, 'drums');
  await page.locator('[data-pat-loop]').click();
  await page.waitForTimeout(300);
  const au = await page.evaluate(() => window.__synthStudio.audition());
  check(au && au.ti === di && au.pattern === 0, label + ': Loop pattern starts looping the selected pattern');
  check(!(await st()).playing, label + ': …without starting the song timeline');
  check((await page.locator('[data-pat-loop]').getAttribute('aria-pressed')) === 'true', label + ': the loop button shows it is on');
  await page.waitForTimeout(500);
  check((await page.locator('.step.is-loop').count()) > 0, label + ': the playing step column is highlighted while looping');
  // splash-only pattern: the loop should make sound (visualiser lights up)
  {
    const only = await song();
    for (const p of only.tracks[di].patterns) for (const k of Object.keys(p)) p[k] = p[k].map(() => 0);
    only.tracks[di].patterns[0].splash = only.tracks[di].patterns[0].splash.map((_, i) => (i % 2 ? 1 : 0));
    only.tracks.forEach((t, i) => { if (i !== di) t.mute = true; });
    await page.locator('[data-pat-loop]').click();
    await page.evaluate((s) => window.__synthStudio.setSong(s), only);
    await page.evaluate((i) => { window.__synthStudio.select(i); window.__synthStudio.panel('drums'); }, di);
    await page.waitForTimeout(2400);
    const quiet = await vizPixels();
    await page.locator('[data-pat-loop]').click();
    await page.waitForTimeout(1200);
    const loud = await vizPixels();
    check(loud > quiet * 1.5, label + ': a splash-only pattern makes sound when looped, so the splash renders (' + quiet + ' → ' + loud + ')');
    await page.locator('[data-pat-loop]').click();
    await page.evaluate((i) => window.__synthStudio.select(i), di);
    await tab(page, 'drums');
  }
  // MIDI export includes splash as GM note 55
  await tab(page, 'song');
  const mid = await download(page, '[data-export="midi"]');
  let found55 = false;
  for (let i = 0; i < mid.bytes.length - 2; i++) if ((mid.bytes[i] & 0xf0) === 0x90 && (mid.bytes[i] & 0x0f) === 9 && mid.bytes[i + 1] === 55 && mid.bytes[i + 2] > 0) { found55 = true; break; }
  check(found55, label + ': MIDI export writes the splash on GM note 55');
  // stems: drum stem is not silent (splash rendered)
  await tab(page, 'drums');
  // visualiser while playing
  check((await page.evaluate(() => window.__synthStudio.audition())) === null, label + ': Loop pattern toggles off again');
  await page.locator('[data-pat-loop]').click();
  await page.locator('[data-play]').click();
  await page.waitForTimeout(200);
  check((await st()).playing && (await page.evaluate(() => window.__synthStudio.audition())) === null, label + ': pressing play stops the pattern loop and plays the song');
  await page.waitForTimeout(900);
  const playingLit = await vizPixels();
  check((await vizInfo()).running, label + ': visualiser animates while the song plays');
  check(playingLit > idle * 1.3, label + ': visualiser lights up while playing (' + idle + ' → ' + playingLit + ' bright pixels)');
  await page.evaluate(() => window.__synthStudio.setTheme('terminator'));
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: OUT + '/' + PRE + '-theme-terminator-phone.png' });
  const modes = [(await vizInfo()).mode];
  await page.locator('[data-viz]').click(); modes.push((await vizInfo()).mode);
  await page.locator('[data-viz]').click(); modes.push((await vizInfo()).mode);
  await page.locator('[data-viz]').click(); modes.push((await vizInfo()).mode);
  check(modes.join() === 'bars,wave,mirror,bars', label + ': tapping the visualiser cycles Bars → Wave → Mirror → Bars (' + modes.join() + ')');
  await page.locator('[data-play]').click();
  await page.waitForTimeout(2600);
  check(!(await vizInfo()).running, label + ': visualiser animation stops again after stopping');
  for (const t of ['paper', 'cyberpunk', 'matrix', 'terminator', 'studio']) {
    await page.evaluate((t) => window.__synthStudio.setTheme(t), t);
    await noOverflow(t, label);
  }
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
