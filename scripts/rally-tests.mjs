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

  // Capture Start / Grid portrait screenshot (skip countdown text or keep clean grid view)
  await page.evaluate(() => { window.__forestRally.skipCountdown(); window.__forestRally.renderNow(); });
  await page.waitForTimeout(120);
  await page.screenshot({ path: `${OUT}/rally-phone-start.png` });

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

  // Capture mid-drive cornering screenshot (Curva Grande / Rettifilo drift with dust & pace note)
  await page.evaluate(() => {
    const api = window.__forestRally;
    api.teleportToU(0.205, 31);
    api.setTestPad('left', 0, -0.85);
    api.setTestPad('right', 0.45, 0);
    api.stepMany(42, 1 / 60);
    api.renderNow();
  });
  await page.waitForTimeout(100);
  await page.screenshot({ path: `${OUT}/rally-phone-driving.png` });

  // Verify driving over Jump 1 launches airborne & capture airborne jump screenshot!
  const jumpRes = await page.evaluate(() => {
    const api = window.__forestRally;
    const j1 = api.getTrackInfo().jumps[1]; // Back straight jump (dead straight run-up!)
    api.teleportToU(j1.u - 0.025, 40);
    api.setTestPad('left', 0, -1.0);
    api.setTestPad('right', 0, 0);
    let bestAirState = null;
    let maxHeight = 0;
    let sawAir = false;
    for (let i = 0; i < 95; i++) {
      const r = api.stepMany(1, 1 / 60);
      const st = api.getState();
      if (r.maxAirborne || st.airborne) sawAir = true;
      const h = st.y - st.groundY;
      if (h > maxHeight) {
        maxHeight = h;
        bestAirState = { u: st.u, y: st.y, groundY: st.groundY, speedKmh: st.speedKmh };
      }
      if (sawAir && h > 0.65 && i > 20) break; // pause right at peak air for screenshot!
    }
    api.renderNow();
    return { sawAir, maxHeight, bestAirState };
  });
  check(jumpRes.sawAir && jumpRes.maxHeight > 0.45, `driving over dirt jump launches airborne (peak ${jumpRes.maxHeight.toFixed(2)} m above ground)`);
  await page.waitForTimeout(100);
  await page.screenshot({ path: `${OUT}/rally-phone-jump.png` });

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
  await deskPage.screenshot({ path: `${OUT}/rally-desktop.png` });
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
  await homePage.screenshot({ path: `${OUT}/rally-home-phone.png` });
  await homeCtx.close();

  check(errors.length === 0, `zero console/page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
} finally {
  await browser.close();
}

console.log(`
${failures === 0 ? 'ALL PASS' : `${failures} FAILED`}`);
process.exit(failures === 0 ? 0 : 1);
