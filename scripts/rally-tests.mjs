// Forest Rally: browser + physics + portrait phone layout tests and screenshots.
// Needs `npm run build && npm run preview` on :4321.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const BASE = process.env.BASE_URL || 'http://localhost:4321';
const OUT = process.env.OUT_DIR || '/workspace/plane-shots';
mkdirSync(OUT, { recursive: true });

let failures = 0;
const check = (ok, msg) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`);
  if (!ok) failures++;
};

const errors = [];
const watch = (p) => {
  p.on('pageerror', (e) => errors.push(String(e)));
  p.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
};

const browser = await chromium.launch({
  executablePath: process.env.CHROME || '/usr/bin/google-chrome',
  args: [
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-webgl',
    '--ignore-gpu-blocklist',
  ],
});

try {
  // === 1. Portrait Phone (390x844) ===
  const phoneCtx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    hasTouch: true,
    isMobile: true,
  });
  const page = await phoneCtx.newPage();
  watch(page);

  await page.goto(`${BASE}/apps/forest-rally/`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.__forestRally), { timeout: 10000 });
  await page.waitForTimeout(350);

  // Check layout & no horizontal overflow
  const layout = await page.evaluate(() => {
    const doc = document.documentElement;
    const leftPad = document.querySelector('[data-fr-left-pad]')?.getBoundingClientRect();
    const rightPad = document.querySelector('[data-fr-right-pad]')?.getBoundingClientRect();
    const hbZone = document.querySelector('[data-fr-hb-zone]')?.getBoundingClientRect();
    const resetBtn = document.querySelector('[data-fr-reset]')?.getBoundingClientRect();
    const canvas = document.querySelector('[data-fr-viewport] canvas');
    return {
      overflowX: doc.scrollWidth > doc.clientWidth + 1,
      scrollWidth: doc.scrollWidth,
      clientWidth: doc.clientWidth,
      leftPad: leftPad ? { w: leftPad.width, h: leftPad.height, bottom: leftPad.bottom } : null,
      rightPad: rightPad ? { w: rightPad.width, h: rightPad.height, bottom: rightPad.bottom } : null,
      hbZone: hbZone ? { w: hbZone.width, h: hbZone.height, bottom: hbZone.bottom, right: hbZone.right } : null,
      resetBtn: resetBtn ? { right: resetBtn.right } : null,
      hasCanvas: Boolean(canvas && canvas.width > 0 && canvas.height > 0),
    };
  });

  check(!layout.overflowX, `portrait phone has no horizontal overflow (${layout.scrollWidth} <= ${layout.clientWidth})`);
  check(layout.hasCanvas, 'WebGL canvas mounts with non-zero dimensions');
  check(Boolean(layout.leftPad && layout.leftPad.w > 120 && layout.leftPad.h > 140), 'left throttle/brake/HB pad is large and present');
  check(Boolean(layout.rightPad && layout.rightPad.w > 120 && layout.rightPad.h > 140), 'right steering pad is large and present');
  check(Boolean(layout.hbZone && layout.hbZone.w >= 40 && layout.hbZone.h >= 36 && layout.hbZone.bottom <= 844), `angled HB handbrake pocket is fully visible above the fold on 390x844 phone (bottom=${layout.hbZone?.bottom?.toFixed(0)})`);
  check(Boolean(layout.resetBtn && layout.resetBtn.right <= 376), `HUD Reset button fits inside 390px phone width (right=${layout.resetBtn?.right?.toFixed(0)})`);

  // Verify WebGL canvas renders non-blank pastel pixels (multiple distinct colours)
  const pixelCheck = await page.evaluate(() => {
    const canvas = document.querySelector('[data-fr-viewport] canvas');
    if (!canvas) return { ok: false, uniqueColors: 0 };
    window.__forestRally.renderNow();
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return { ok: false, uniqueColors: 0 };
    const w = canvas.width;
    const h = canvas.height;
    const buf = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    const cols = new Set();
    for (let i = 0; i < buf.length; i += 4 * 97) {
      const r = buf[i] >> 4;
      const g = buf[i + 1] >> 4;
      const b = buf[i + 2] >> 4;
      cols.add((r << 8) | (g << 4) | b);
    }
    return { ok: cols.size >= 6, uniqueColors: cols.size };
  });
  check(pixelCheck.ok, `WebGL canvas renders non-blank scene (${pixelCheck.uniqueColors} sampled colour buckets)`);


  const startState = await page.evaluate(() => {
    const st = window.__forestRally.getState();
    const badge = document.querySelector('[data-fr-outlap]');
    return { u: st.u, outLap: st.outLap, badge: badge ? badge.textContent.trim() : '', badgeVisible: badge ? !badge.hidden : false };
  });
  check(startState.outLap && startState.u > 0.78 && startState.u < 0.84, 'starts on the out lap just before Parabolica (u=' + startState.u.toFixed(3) + ')');
  check(startState.badge === 'OUT LAP' && startState.badgeVisible, 'HUD shows the OUT LAP badge before the gantry');

  // Capture Start / Grid portrait screenshot (skip countdown text or keep clean grid view)
  await page.evaluate(() => { window.__forestRally.skipCountdown(); window.__forestRally.renderNow(); });
  await page.waitForTimeout(120);
  await page.screenshot({ timeout: 90000, path: `${OUT}/rally-phone-start.png` });

  // Verify Monza spline closed loop & 2 dirt jumps
  const trackInfo = await page.evaluate(() => window.__forestRally.getTrackInfo());
  const loopGap = Math.hypot(
    trackInfo.startPoint.x - trackInfo.endPoint.x,
    trackInfo.startPoint.z - trackInfo.endPoint.z
  );
  check(trackInfo.totalLength > 1000 && loopGap < 8, `Monza dirt spline forms a closed loop (length ${trackInfo.totalLength.toFixed(0)} m, seam gap ${loopGap.toFixed(2)} m)`);
  check(trackInfo.jumps.length === 2, `track has 2 dirt crest jumps (found ${trackInfo.jumps.length})`);

  // Verify left-pad & right-pad physics mappings + real simulation
  const ctrlRes = await page.evaluate(() => {
    const api = window.__forestRally;
    api.skipCountdown();

    // 1) Left pad slide UP -> accelerate
    api.setTestPad('left', 0, -0.9);
    api.stepMany(70, 1 / 60);
    const afterGas = api.getState();

    // 2) Left pad slide STRAIGHT DOWN -> brake (no handbrake)
    api.setTestPad('left', 0, 0.9);
    api.stepMany(35, 1 / 60);
    const afterBrake = api.getState();

    // 3) Accelerate again, then Left pad slide ANGLED DOWN-RIGHT -> handbrake
    api.setTestPad('left', 0, -0.95);
    api.stepMany(55, 1 / 60);
    api.setTestPad('left', 0.72, 0.72);
    api.setTestPad('right', 0.85, 0);
    api.stepMany(18, 1 / 60);
    const afterHb = api.getState();
    const hbClass = document.querySelector('[data-fr-hb-zone]')?.classList.contains('is-engaged') ?? false;

    // 4) Right pad steering left vs right
    api.teleportToU(0.02, 22);
    api.setTestPad('left', 0, -0.6);
    const yaw0 = api.getState().yaw;
    api.setTestPad('right', 0.8, 0); // steer right -> yaw decreases
    api.stepMany(25, 1 / 60);
    const yawAfterRight = api.getState().yaw;
    api.setTestPad('right', -0.8, 0); // steer left -> yaw increases
    api.stepMany(50, 1 / 60);
    const yawAfterLeft = api.getState().yaw;

    api.setTestPad('left', 0, 0);
    api.setTestPad('right', 0, 0);

    return {
      gasSpeed: afterGas.speedKmh,
      brakeSpeed: afterBrake.speedKmh,
      brakeWasHb: afterBrake.handbraking,
      hbActive: afterHb.handbraking,
      hbClass,
      hbLatSpeed: Math.abs(afterHb.latSpeed),
      yaw0,
      yawAfterRight,
      yawAfterLeft,
    };
  });

  check(ctrlRes.gasSpeed > 45, `left pad slide up accelerates (${ctrlRes.gasSpeed.toFixed(1)} km/h)`);
  check(ctrlRes.brakeSpeed < ctrlRes.gasSpeed - 18 && !ctrlRes.brakeWasHb, `left pad straight down brakes without handbrake (${ctrlRes.brakeSpeed.toFixed(1)} km/h)`);
  check(ctrlRes.hbActive && ctrlRes.hbClass, `left pad angled down-right engages handbrake & lights HB pocket (lat slip ${ctrlRes.hbLatSpeed.toFixed(1)} m/s)`);
  check(ctrlRes.yawAfterRight < ctrlRes.yaw0 - 0.1 && ctrlRes.yawAfterLeft > ctrlRes.yawAfterRight + 0.2, 'right pad slide left/right steers proportionally');


  // Gameplay: flat out washes wide, chicanes can't be straight-lined, modulated driving stays on.
  const driveRes = await page.evaluate(() => {
    const api = window.__forestRally;
    const wrap = (d) => { while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return d; };
    const drive = (startU, endU, speed, mode) => {
      api.teleportToU(startU, speed);
      let maxLat = 0, off = false, hit = false;
      for (let i = 0; i < 60 * 28; i++) {
        const st = api.getState();
        const look = api.sampleAtU(st.u + 0.015);
        const aim = Math.atan2(-(look.x - st.x), -(look.z - st.z));
        const err = wrap(aim - st.yaw);
        const steer = mode === 'straight' ? 0 : Math.max(-1, Math.min(1, -err * 2.1));
        let throttle = 1, brake = 0;
        if (mode === 'modulated') {
          const target = startU < 0.1 ? 15 : 24; // chicanes need a slower, braked entry
          const v = st.speedKmh / 3.6;
          if (v > target + 1) { throttle = 0.05; brake = 0.6; }
          else if (v > target - 1.5) throttle = 0.45;
          else throttle = 0.85;
        }
        api.stepMany(1, 1 / 60, { throttle, brake, steer, handbrake: false });
        const after = api.getState();
        const q = api.querySurface(after.x, after.z);
        maxLat = Math.max(maxLat, q.absLat);
        if (!q.onTrack) off = true;
        if (after.justHit > 0) hit = true;
        let prog = after.u - startU; if (prog < -0.5) prog += 1;
        let span = endU - startU; if (span < 0) span += 1;
        if (prog > span && prog < span + 0.15) break;
      }
      api.setOverride(null);
      return { maxLat, off, hit };
    };
    const info = api.getTrackInfo();
    return {
      roadHalfWidth: info.roadHalfWidth,
      obstacles: info.obstacleCount,
      trees: info.treeCount,
      cgFlat: drive(0.205, 0.31, 44, 'flat'),
      cgMod: drive(0.205, 0.31, 44, 'modulated'),
      paraFlat: drive(0.85, 0.985, 44, 'flat'),
      paraMod: drive(0.85, 0.985, 44, 'modulated'),
      rettStraight: drive(0.06, 0.185, 42, 'straight'),
      rettMod: drive(0.06, 0.185, 42, 'modulated'),
    };
  });
  check(driveRes.roadHalfWidth >= 6.5 && driveRes.roadHalfWidth <= 7.0, `dirt road is the wider rally-stage sweet spot, about 13.5 m (half-width ${driveRes.roadHalfWidth} m)`);
  check(driveRes.obstacles >= 20 && driveRes.trees >= 400, `chicane bales/timber and dense edge trees are placed (${driveRes.obstacles} barriers, ${driveRes.trees} trunks)`);
  check(driveRes.cgFlat.off, `flat out through Curva Grande washes wide off the road (max lateral ${driveRes.cgFlat.maxLat.toFixed(1)} m)`);
  check(driveRes.paraFlat.off, `flat out through Parabolica washes wide off the road (max lateral ${driveRes.paraFlat.maxLat.toFixed(1)} m)`);
  check(!driveRes.cgMod.off && !driveRes.cgMod.hit, `modulating throttle/braking gets cleanly round Curva Grande (max lateral ${driveRes.cgMod.maxLat.toFixed(1)} m)`);
  check(!driveRes.paraMod.off && !driveRes.paraMod.hit, `modulating throttle/braking gets cleanly round Parabolica (max lateral ${driveRes.paraMod.maxLat.toFixed(1)} m)`);
  check(driveRes.rettStraight.off || driveRes.rettStraight.hit, `driving straight through Rettifilo hits the barrier or leaves the road (max lateral ${driveRes.rettStraight.maxLat.toFixed(1)} m)`);
  check(!driveRes.rettMod.off && !driveRes.rettMod.hit, `braking and steering threads Rettifilo (max lateral ${driveRes.rettMod.maxLat.toFixed(1)} m)`);


  const sight = await page.evaluate(() => {
    const api = window.__forestRally;
    const info = api.getTrackInfo();
    api.teleportToU(0.035, 42);
    api.stepMany(2, 1/60, { throttle: 0.6, brake: 0, steer: 0, handbrake: false });
    const early = document.querySelector('[data-fr-pace-label]')?.textContent || '';
    api.teleportToU(0.0, 4);
    api.stepMany(2, 1/60, { throttle: 0, brake: 0, steer: 0, handbrake: false });
    const slow = document.querySelector('[data-fr-pace-label]')?.textContent || '';
    const card = document.querySelector('[data-fr-pace]');
    const rect = card ? card.getBoundingClientRect() : null;
    const stage = document.querySelector('.fr-stage')?.getBoundingClientRect();
    return {
      apexes: (info.apexes || []).map((a) => a.name),
      early,
      slow,
      sev: card?.getAttribute('data-sev') || '',
      centre: rect && stage ? Math.abs((rect.left + rect.right) / 2 - (stage.left + stage.right) / 2) : 999,
      top: rect ? rect.top - (stage ? stage.top : 0) : 999,
    };
  });
  check(sight.apexes.includes('Lesmo 1') && sight.apexes.includes('Lesmo 2') && sight.apexes.includes('Rettifilo') && sight.apexes.includes('Roggia') && sight.apexes.includes('Ascari'), 'inside apex bales cover Rettifilo, Roggia, Lesmo 1, Lesmo 2 and Ascari (' + sight.apexes.join(', ') + ')');
  check(/Rettifilo/.test(sight.early), 'fast approach calls the Rettifilo pace note early (' + sight.early + ')');
  check(sight.centre < 28 && sight.top < 160, 'pace-note callout sits near the top centre (offset ' + sight.centre.toFixed(0) + ' px, top ' + sight.top.toFixed(0) + ' px)');


  await page.evaluate(() => { try { localStorage.removeItem('crinklecut.forestRally.bestGhost'); } catch {} });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.__forestRally), { timeout: 10000 });
  await page.evaluate(() => {
    const api = window.__forestRally;
    api.skipCountdown();
    api.teleportToU(0.055, 20);
    api.stepMany(10, 1 / 60, { throttle: 0.45, brake: 0, steer: 0, handbrake: false });
    api.setOverride(null);
    api.renderNow();
  });
  await page.waitForTimeout(120);
  await page.screenshot({ timeout: 90000, path: OUT + '/rally-phone-sightline.png' });

  await page.evaluate(() => {
    const api = window.__forestRally;
    api.teleportToU(0.225, 24);
    api.setTestPad('left', 0, -0.45);
    api.setTestPad('right', 0.42, 0);
    api.stepMany(36, 1 / 60);
    api.renderNow();
  });
  await page.waitForTimeout(120);
  await page.screenshot({ timeout: 90000, path: OUT + '/rally-phone-corner.png' });

  // Chicane screenshot: approach Rettifilo with apex bales and close trees
  await page.evaluate(() => {
    const api = window.__forestRally;
    api.teleportToU(0.085, 16);
    api.stepMany(20, 1 / 60, { throttle: 0.4, brake: 0.2, steer: 0.15, handbrake: false });
    api.setOverride(null);
    api.renderNow();
  });
  await page.waitForTimeout(100);
  await page.screenshot({ timeout: 90000, path: `${OUT}/rally-phone-chicane.png` });

  // Capture mid-drive cornering screenshot (Curva Grande / Rettifilo drift with dust & pace note)
  await page.evaluate(() => {
    const api = window.__forestRally;
    api.teleportToU(0.215, 24);
    api.setTestPad('left', 0, -0.55);
    api.setTestPad('right', 0.55, 0);
    api.stepMany(48, 1 / 60);
    api.renderNow();
  });
  await page.waitForTimeout(100);
  await page.screenshot({ timeout: 90000, path: `${OUT}/rally-phone-driving.png` });

  // Verify driving over Jump 1 launches airborne & capture airborne jump screenshot!
  const jumpRes = await page.evaluate(() => {
    const api = window.__forestRally;
    const j1 = api.getTrackInfo().jumps[0];
    api.teleportToU(j1.u - 0.028, 40);
    api.setTestPad('left', 0, -1.0);
    api.setTestPad('right', 0, 0);
    let bestAirState = null;
    let maxHeight = 0;
    let sawAir = false;
    let airFrames = 0;
    for (let i = 0; i < 140; i++) {
      const r = api.stepMany(1, 1 / 60);
      const st = api.getState();
      if (r.maxAirborne || st.airborne) { sawAir = true; airFrames++; }
      const h = st.y - st.groundY;
      if (h > maxHeight) {
        maxHeight = h;
        bestAirState = { u: st.u, y: st.y, groundY: st.groundY, speedKmh: st.speedKmh };
      }
      if (sawAir && !st.airborne && airFrames > 4) break;
    }
    api.renderNow();
    return { sawAir, maxHeight, airFrames, bestAirState };
  });
  check(jumpRes.sawAir && jumpRes.airFrames >= 12 && jumpRes.airFrames <= 60, `driving over the smaller dirt crest still goes briefly airborne (${(jumpRes.airFrames / 60).toFixed(2)} s, peak ${jumpRes.maxHeight.toFixed(2)} m above ground)`);
  await page.waitForTimeout(100);
  await page.screenshot({ timeout: 90000, path: `${OUT}/rally-phone-jump.png` });


  const ghostRes = await page.evaluate(() => {
    const api = window.__forestRally;
    try { localStorage.removeItem('crinklecut.forestRally.bestGhost'); } catch {}
    api.prepareLapFinish();
    api.teleportToU(0.985, 28);
    api.prepareLapFinish();
    api.teleportToU(0.02, 28);
    api.stepMany(4, 1 / 60, { throttle: 1, brake: 0, steer: 0, handbrake: false });
    const finished = api.getState();
    const info = api.getGhostInfo();
    let stored = null;
    try { stored = localStorage.getItem('crinklecut.forestRally.bestGhost'); } catch {}
    // Next lap: ghost should be visible and move as lap time advances.
    const before = api.getGhostInfo();
    api.stepMany(90, 1 / 60, { throttle: 1, brake: 0, steer: 0, handbrake: false });
    const after = api.getGhostInfo();
    const moved = before.pose && after.pose ? Math.hypot(after.pose.x - before.pose.x, after.pose.z - before.pose.z) : 0;
    return {
      lap: finished.lap,
      lastLap: finished.lapTime,
      outLap: finished.outLap,
      info,
      storedBytes: stored ? stored.length : 0,
      visible: after.visible,
      moved,
      beforePose: before.pose,
      afterPose: after.pose,
    };
  });
  check(ghostRes.storedBytes > 200 && ghostRes.storedBytes < 25000 && ghostRes.info.samples >= 10, 'finishing a best lap records and persists a compact ghost trace (' + ghostRes.storedBytes + ' bytes, ' + ghostRes.info.samples + ' samples)');
  check(ghostRes.visible && ghostRes.moved > 2, 'ghost car renders and moves on the next lap (' + ghostRes.moved.toFixed(1) + ' m)');


  // === 1b. Full-screen 3D view with transparent floating controls, 1-finger joystick, FWD Hatch ===
  const fsRes = await page.evaluate(() => {
    const rect = (sel) => document.querySelector(sel)?.getBoundingClientRect();
    const shell = rect('[data-fr-root]');
    const canvas = rect('[data-fr-viewport] canvas');
    const deck = rect('.fr-deck');
    const deckStyle = getComputedStyle(document.querySelector('.fr-deck'));
    const padStyle = getComputedStyle(document.querySelector('[data-fr-left-pad]'));
    return {
      canvasFillsShell: canvas.height >= shell.height - 8 && canvas.width >= shell.width - 8,
      canvasH: canvas.height,
      shellH: shell.height,
      deckOverCanvas: deck.top < canvas.bottom - 40 && Math.abs(deck.bottom - canvas.bottom) < 8,
      deckBg: deckStyle.backgroundColor,
      deckPointer: deckStyle.pointerEvents,
      padBg: padStyle.backgroundImage + ' ' + padStyle.backgroundColor,
      padTouch: padStyle.touchAction,
      overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    };
  });
  check(fsRes.canvasFillsShell, '3D canvas fills the whole game stage (' + fsRes.canvasH.toFixed(0) + ' of ' + fsRes.shellH.toFixed(0) + ' px)');
  check(fsRes.deckOverCanvas, 'control deck floats as an overlay over the bottom of the 3D view');
  check(/rgba\(0, 0, 0, 0\)|transparent/.test(fsRes.deckBg) && fsRes.deckPointer === 'none', 'control overlay is transparent and lets touches through (' + fsRes.deckBg + ')');
  check(/rgba\([^)]*0\.[0-3]\d*\)/.test(fsRes.padBg), 'control pads are semi-transparent');
  check(fsRes.padTouch === 'none', 'touch pads keep touch-action: none');
  check(!fsRes.overflowX, 'no horizontal overflow with the full-screen layout');

  await page.evaluate(() => {
    const api = window.__forestRally;
    api.setControlMode('pads');
    api.setCar('awd');
    api.teleportToU(0.0, 0);
    api.renderNow();
  });
  await page.screenshot({ timeout: 20000, path: OUT + '/rally-phone-transparent-2f.png' });

  // Switch to 1-finger joystick via the HUD button
  await page.click('[data-fr-mode-btn]');
  const joyUi = await page.evaluate(() => {
    const vis = (sel) => { const e = document.querySelector(sel); return !!e && getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().width > 0; };
    const hb = document.querySelector('[data-fr-hb-btn]')?.getBoundingClientRect();
    return {
      mode: window.__forestRally.getControlMode(),
      label: document.querySelector('[data-fr-mode-btn]')?.textContent.trim(),
      joyVisible: vis('[data-fr-joy]'),
      hbVisible: vis('[data-fr-hb-btn]'),
      padsHidden: !vis('[data-fr-left-pad]') && !vis('[data-fr-right-pad]'),
      hbSize: hb ? Math.min(hb.width, hb.height) : 0,
      joyTouch: getComputedStyle(document.querySelector('[data-fr-joy]')).touchAction,
      stored: localStorage.getItem('crinklecut.forestRally.controlMode'),
    };
  });
  check(joyUi.mode === 'joystick' && joyUi.joyVisible && joyUi.hbVisible && joyUi.padsHidden, 'HUD toggle switches to the 1-finger joystick with separate HB button (button "' + joyUi.label + '")');
  check(joyUi.hbSize >= 56, 'separate HB button is chunky and touch-friendly (' + joyUi.hbSize.toFixed(0) + ' px)');
  check(joyUi.joyTouch === 'none', 'joystick keeps touch-action: none');
  check(joyUi.stored === 'joystick', 'joystick mode is saved to localStorage');

  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.__forestRally), { timeout: 10000 });
  const joyReload = await page.evaluate(() => ({ mode: window.__forestRally.getControlMode(), attr: document.querySelector('[data-fr-root]').dataset.frMode }));
  check(joyReload.mode === 'joystick' && joyReload.attr === 'joystick', 'joystick mode persists across reload');

  // Real pointer drag on the joystick: up + right
  const joyBox = await page.locator('[data-fr-joy]').boundingBox();
  const jcx = joyBox.x + joyBox.width / 2;
  const jcy = joyBox.y + joyBox.height / 2;
  const rad = Math.min(joyBox.width, joyBox.height) * 0.36;
  await page.mouse.move(jcx, jcy);
  await page.mouse.down();
  await page.mouse.move(jcx + rad * 0.7, jcy - rad * 0.7, { steps: 6 });
  await page.evaluate(() => {
    const api = window.__forestRally;
    api.skipCountdown();
    api.teleportToU(0.0, 8);
  });
  const yaw0 = await page.evaluate(() => window.__forestRally.getState().yaw);
  await page.evaluate(() => window.__forestRally.stepMany(50, 1 / 60));
  const diag = await page.evaluate(() => window.__forestRally.getState());
  await page.mouse.up();
  check(diag.speedKmh > 30 && diag.yaw < yaw0 - 0.05, 'joystick diagonal up-right accelerates and steers right (' + diag.speedKmh.toFixed(0) + ' km/h, yaw change ' + (diag.yaw - yaw0).toFixed(2) + ')');

  // Pull straight down on the joystick: brake
  await page.evaluate(() => window.__forestRally.teleportToU(0.0, 25));
  await page.mouse.move(jcx, jcy);
  await page.mouse.down();
  await page.mouse.move(jcx, jcy + rad * 0.9, { steps: 5 });
  await page.evaluate(() => window.__forestRally.stepMany(40, 1 / 60));
  const joyBrake = await page.evaluate(() => window.__forestRally.getState());
  await page.mouse.up();
  check(joyBrake.braking && joyBrake.speedKmh < 60, 'joystick pulled down brakes (' + joyBrake.speedKmh.toFixed(0) + ' km/h)');

  // Separate HB button
  await page.evaluate(() => window.__forestRally.teleportToU(0.0, 22));
  const hbBox = await page.locator('[data-fr-hb-btn]').boundingBox();
  await page.mouse.move(hbBox.x + hbBox.width / 2, hbBox.y + hbBox.height / 2);
  await page.mouse.down();
  await page.evaluate(() => window.__forestRally.stepMany(6, 1 / 60));
  const hbState = await page.evaluate(() => ({ hb: window.__forestRally.getState().handbraking, cls: document.querySelector('[data-fr-hb-btn]').classList.contains('is-engaged') }));
  await page.mouse.up();
  await page.evaluate(() => window.__forestRally.stepMany(2, 1 / 60));
  const hbReleased = await page.evaluate(() => window.__forestRally.getState().handbraking);
  check(hbState.hb && hbState.cls && !hbReleased, 'separate HB button engages the handbrake while held and releases on lift');

  const map = await page.evaluate(() => ({
    up: window.__forestRally.interpretJoystick(0, -0.9),
    down: window.__forestRally.interpretJoystick(0, 0.9),
    diag: window.__forestRally.interpretJoystick(0.6, -0.6),
  }));
  check(map.up.throttle > 0.8 && map.down.brake > 0.8 && map.diag.throttle > 0.4 && map.diag.steer > 0.3, 'joystick mapping: up = gas, down = brake, diagonal = gas + steer');

  await page.evaluate(() => { try { localStorage.removeItem('crinklecut.forestRally.bestGhost'); } catch {} });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.__forestRally), { timeout: 10000 });
  await page.evaluate(() => { window.__forestRally.setControlMode('joystick'); });
  await page.evaluate(() => {
    const api = window.__forestRally;
    api.setTestJoystick(0, 0, false);
    try { localStorage.removeItem('crinklecut.forestRally.bestGhost'); } catch {}
    api.teleportToU(0.0, 0);
    api.renderNow();
  });
  await page.screenshot({ timeout: 20000, path: OUT + '/rally-phone-joystick.png' });

  // Switch back to 2-finger pads and confirm pads still drive
  await page.click('[data-fr-mode-btn]');
  const padsBack = await page.evaluate(() => {
    const api = window.__forestRally;
    const vis = (sel) => { const e = document.querySelector(sel); return !!e && getComputedStyle(e).display !== 'none'; };
    api.teleportToU(0.0, 0);
    api.setTestPad('left', 0, -0.9);
    api.stepMany(60, 1 / 60);
    const st = api.getState();
    api.setTestPad('left', 0, 0);
    return { mode: api.getControlMode(), pads: vis('[data-fr-left-pad]') && vis('[data-fr-right-pad]'), joyHidden: !vis('[data-fr-joy]'), speed: st.speedKmh, stored: localStorage.getItem('crinklecut.forestRally.controlMode') };
  });
  check(padsBack.mode === 'pads' && padsBack.pads && padsBack.joyHidden && padsBack.speed > 40 && padsBack.stored === 'pads', 'switching back to 2-finger pads restores dual-thumb driving (' + padsBack.speed.toFixed(0) + ' km/h)');

  // FWD Hatch
  await page.click('[data-fr-car-btn]');
  const hatchUi = await page.evaluate(() => ({ car: window.__forestRally.getCar(), label: document.querySelector('[data-fr-car-btn]')?.textContent.trim(), stored: localStorage.getItem('crinklecut.forestRally.car') }));
  check(hatchUi.car === 'hatch' && /hatch/i.test(hatchUi.label) && hatchUi.stored === 'hatch', 'car button switches to the FWD Hatch ("' + hatchUi.label + '") and saves the choice');
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.__forestRally), { timeout: 10000 });
  const hatchReload = await page.evaluate(() => window.__forestRally.getCar());
  check(hatchReload === 'hatch', 'FWD Hatch choice persists across reload');

  const carPerf = await page.evaluate(() => {
    const api = window.__forestRally;
    const run = (kind) => {
      api.setCar(kind);
      api.teleportToU(0.0, 0);
      let top = 0;
      for (let i = 0; i < 60 * 6; i++) {
        api.stepMany(1, 1 / 60, { throttle: 1, brake: 0, steer: 0, handbrake: false });
        const st = api.getState();
        if (st.u < 0.095) top = Math.max(top, st.speedKmh);
      }
      api.teleportToU(0.0, 0);
      api.stepMany(75, 1 / 60, { throttle: 1, brake: 0, steer: 0, handbrake: false });
      const early = api.getState().speedKmh;
      const turn = (throttle) => {
        api.teleportToU(0.0, 25);
        const y0 = api.getState().yaw;
        api.stepMany(75, 1 / 60, { throttle, brake: 0, steer: 0.7, handbrake: false });
        let d = api.getState().yaw - y0;
        while (d > Math.PI) d -= Math.PI * 2;
        while (d < -Math.PI) d += Math.PI * 2;
        return -d;
      };
      const full = turn(1);
      const lift = turn(0);
      api.teleportToU(0.0, 25);
      const y0 = api.getState().yaw;
      api.stepMany(24, 1 / 60, { throttle: 0.6, brake: 0, steer: 0.7, handbrake: true });
      api.stepMany(20, 1 / 60, { throttle: 0.6, brake: 0, steer: 0.7, handbrake: false });
      let dh = api.getState().yaw - y0;
      while (dh > Math.PI) dh -= Math.PI * 2;
      while (dh < -Math.PI) dh += Math.PI * 2;
      return { top, early, full, lift, hb: -dh };
    };
    const awd = run('awd');
    const hatch = run('hatch');
    api.setCar('awd');
    return { awd, hatch };
  });
  const dg = (r) => (r * 180 / Math.PI).toFixed(0);
  check(carPerf.hatch.top < carPerf.awd.top - 8 && carPerf.hatch.top > 135, 'Hatch has a lower top speed than the AWD car (' + carPerf.hatch.top.toFixed(0) + ' vs ' + carPerf.awd.top.toFixed(0) + ' km/h)');
  check(carPerf.hatch.early > carPerf.awd.early + 2, 'Hatch has zippy low-end acceleration (' + carPerf.hatch.early.toFixed(0) + ' vs ' + carPerf.awd.early.toFixed(0) + ' km/h after 1.25 s)');
  check(carPerf.hatch.full < carPerf.hatch.lift * 0.8, 'Hatch understeers on full throttle compared with lifting (' + dg(carPerf.hatch.full) + ' deg vs ' + dg(carPerf.hatch.lift) + ' deg turned)');
  check(carPerf.hatch.lift > carPerf.awd.lift * 1.15, 'Hatch turns in more eagerly off throttle (' + dg(carPerf.hatch.lift) + ' deg vs AWD ' + dg(carPerf.awd.lift) + ' deg)');
  check(carPerf.hatch.hb > carPerf.awd.hb * 1.1, 'Hatch handbrake whips the rear round more (' + dg(carPerf.hatch.hb) + ' deg vs AWD ' + dg(carPerf.awd.hb) + ' deg)');

  const pageText = await page.evaluate(() => document.body.innerText);
  check(!/\bmini\b/i.test(pageText), 'no Mini branding in the page text');

  await page.evaluate(() => { try { localStorage.removeItem('crinklecut.forestRally.bestGhost'); } catch {} });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.__forestRally), { timeout: 10000 });
  await page.evaluate(() => {
    const api = window.__forestRally;
    api.setCar('hatch');
    api.setControlMode('joystick');
    api.skipCountdown();
    try { localStorage.removeItem('crinklecut.forestRally.bestGhost'); } catch {}
    api.teleportToU(0.0, 0);
    api.renderNow();
  });
  await page.screenshot({ timeout: 20000, path: OUT + '/rally-phone-hatch.png' });
  await page.evaluate(() => {
    window.__forestRally.setCar('awd');
    window.__forestRally.setControlMode('pads');
    try { localStorage.removeItem('crinklecut.forestRally.car'); localStorage.removeItem('crinklecut.forestRally.controlMode'); } catch {}
  });

  await phoneCtx.close();

  // === 2. Desktop View (1280x860) ===
  const deskCtx = await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2 });
  const deskPage = await deskCtx.newPage();
  watch(deskPage);
  await deskPage.goto(`${BASE}/apps/forest-rally/`, { waitUntil: 'networkidle' });
  await deskPage.waitForFunction(() => Boolean(window.__forestRally), { timeout: 10000 });
  await deskPage.evaluate(() => {
    const api = window.__forestRally;
    api.teleportToU(0.22, 34);
    api.setTestPad('left', 0, -0.9);
    api.setTestPad('right', 0.35, 0);
    api.stepMany(36, 1 / 60);
    api.renderNow();
  });
  await deskPage.waitForTimeout(120);
  await deskPage.screenshot({ timeout: 90000, path: `${OUT}/rally-desktop.png` });
  await deskCtx.close();

  // === 3. Home page phone screenshot showing the new Forest Rally card ===
  const homeCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const homePage = await homeCtx.newPage();
  watch(homePage);
  await homePage.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  const card = homePage.locator('a[href="/apps/forest-rally/"]');
  check((await card.count()) >= 1, 'home page shows the new Forest Rally card');
  await card.first().scrollIntoViewIfNeeded();
  await homePage.waitForTimeout(150);
  await homePage.screenshot({ timeout: 90000, path: `${OUT}/rally-home-phone.png` });
  await homeCtx.close();

  check(errors.length === 0, `zero console/page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
} finally {
  await browser.close();
}

console.log(`
${failures === 0 ? 'ALL PASS' : `${failures} FAILED`}`);
process.exit(failures === 0 ? 0 : 1);
