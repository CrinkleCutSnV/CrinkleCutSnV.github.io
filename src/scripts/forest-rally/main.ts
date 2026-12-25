// Forest Rally main loop: connects Three.js pastel forest scene, Colin McRae gravel physics,
// dual-thumb portrait controls, Web Audio synth, Monza mini-map, pace notes, and test hook.

import { RallyTrack, TRACK_HALF_WIDTH, type PaceNote } from './track';
import {
  BEST_LAP_KEY,
  createInitialCar,
  createInitialRace,
  formatLapTime,
  medalForLap,
  resetCarToTrack,
  stepPhysics,
  loadCarKind,
  saveCarKind,
  setCarKind,
  type CarKind,
  type CarState,
  type ControlInput,
  type RaceState,
} from './physics';
import { RallyAudio } from './audio';
import { RallyControls, interpretLeftPad, interpretRightPad, interpretJoystick, loadControlMode, saveControlMode, type ControlMode } from './controls';
import { RallyScene } from './scene';
import {
  GHOST_DT,
  ghostTimeNear,
  loadGhost,
  sampleGhost,
  saveGhost,
  type GhostPose,
  type GhostTrace,
} from './ghost';
import { OUT_LAP_START_U } from './physics';
import { readNumber, saveRecord } from '../scores';

function paceArrowSvg(dir: PaceNote['dir']): string {
  switch (dir) {
    case 'right':
      return '<svg viewBox="0 0 36 36" aria-hidden="true"><path d="M12 28V16a6 6 0 0 1 6-6h8m0 0-5-5m5 5-5 5" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    case 'left':
      return '<svg viewBox="0 0 36 36" aria-hidden="true"><path d="M24 28V16a6 6 0 0 0-6-6h-8m0 0 5-5m-5 5 5 5" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    case 'chicane-rl':
      return '<svg viewBox="0 0 36 36" aria-hidden="true"><path d="M12 29v-7l11-5V8m0 0-4 4m4-4 4 4" fill="none" stroke="currentColor" stroke-width="3.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    case 'chicane-lr':
      return '<svg viewBox="0 0 36 36" aria-hidden="true"><path d="M24 29v-7l-11-5V8m0 0-4 4m4-4 4 4" fill="none" stroke="currentColor" stroke-width="3.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    case 'jump':
      return '<svg viewBox="0 0 36 36" aria-hidden="true"><path d="M6 26c6-12 18-12 24 0M18 6v8m-4-4 4-4 4 4" fill="none" stroke="currentColor" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    default:
      return '<svg viewBox="0 0 36 36" aria-hidden="true"><path d="M18 29V8m0 0-6 6m6-6 6 6" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  }
}

function drawMinimap(canvas: HTMLCanvasElement, track: RallyTrack, car: CarState, ghost: { x: number; z: number } | null = null): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  const { minX, maxX, minZ, maxZ } = track.bounds;
  const pad = 12;
  const scaleX = (w - pad * 2) / (maxX - minX);
  const scaleZ = (h - pad * 2) / (maxZ - minZ);
  const scale = Math.min(scaleX, scaleZ);
  const ox = (w - (maxX - minX) * scale) / 2;
  const oz = (h - (maxZ - minZ) * scale) / 2;

  const mapX = (x: number) => ox + (x - minX) * scale;
  const mapY = (z: number) => oz + (z - minZ) * scale;

  // Track outline
  ctx.beginPath();
  track.samples.forEach((s, i) => {
    const px = mapX(s.x);
    const py = mapY(s.z);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.closePath();
  ctx.strokeStyle = 'rgba(54, 65, 77, 0.25)';
  ctx.lineWidth = 7;
  ctx.lineJoin = 'round';
  ctx.stroke();

  ctx.strokeStyle = '#c8a78b';
  ctx.lineWidth = 4;
  ctx.stroke();

  // Start/finish tick
  const s0 = track.sampleAtU(0);
  const sx = mapX(s0.x);
  const sy = mapY(s0.z);
  ctx.strokeStyle = '#36414d';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(sx - s0.rx * 5, sy - s0.rz * 5);
  ctx.lineTo(sx + s0.rx * 5, sy + s0.rz * 5);
  ctx.stroke();

  // 2 Jump dots (warm ochre)
  for (const j of track.jumps) {
    const sj = track.sampleAtU(j.u);
    ctx.fillStyle = '#e2a85f';
    ctx.beginPath();
    ctx.arc(mapX(sj.x), mapY(sj.z), 3.3, 0, Math.PI * 2);
    ctx.fill();
  }

  if (ghost) {
    ctx.fillStyle = 'rgba(124, 168, 196, 0.95)';
    ctx.beginPath();
    ctx.arc(mapX(ghost.x), mapY(ghost.z), 3.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(247, 242, 232, 0.9)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }

  // Live car dot (coral-red with cream ring)
  const cx = mapX(car.x);
  const cy = mapY(car.z);
  ctx.fillStyle = '#f7f2e8';
  ctx.beginPath();
  ctx.arc(cx, cy, 5.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#d96b5c';
  ctx.beginPath();
  ctx.arc(cx, cy, 3.6, 0, Math.PI * 2);
  ctx.fill();
}

export function initForestRally(root: HTMLElement): void {
  const viewport = root.querySelector<HTMLElement>('[data-fr-viewport]')!;
  const minimap = root.querySelector<HTMLCanvasElement>('[data-fr-minimap]')!;
  const speedEl = root.querySelector<HTMLElement>('[data-fr-speed]')!;
  const gearEl = root.querySelector<HTMLElement>('[data-fr-gear]')!;
  const lapEl = root.querySelector<HTMLElement>('[data-fr-lap]')!;
  const timerEl = root.querySelector<HTMLElement>('[data-fr-timer]')!;
  const bestEl = root.querySelector<HTMLElement>('[data-fr-best]')!;
  const medalEl = root.querySelector<HTMLElement>('[data-fr-medal]')!;
  const paceCard = root.querySelector<HTMLElement>('[data-fr-pace]')!;
  const paceIcon = root.querySelector<HTMLElement>('[data-fr-pace-icon]')!;
  const paceCode = root.querySelector<HTMLElement>('[data-fr-pace-code]')!;
  const paceLabel = root.querySelector<HTMLElement>('[data-fr-pace-label]')!;
  const bannerEl = root.querySelector<HTMLElement>('[data-fr-banner]')!;
  const hbPill = root.querySelector<HTMLElement>('[data-fr-hb-pill]')!;
  const airPill = root.querySelector<HTMLElement>('[data-fr-air-pill]')!;

  const camBtn = root.querySelector<HTMLButtonElement>('[data-fr-cam]')!;
  const muteBtn = root.querySelector<HTMLButtonElement>('[data-fr-mute]')!;
  const resetBtn = root.querySelector<HTMLButtonElement>('[data-fr-reset]')!;
  const ghostBtn = root.querySelector<HTMLButtonElement>('[data-fr-ghost]');
  const deltaEl = root.querySelector<HTMLElement>('[data-fr-delta]');
  const outLapEl = root.querySelector<HTMLElement>('[data-fr-outlap]');

  const leftPad = root.querySelector<HTMLElement>('[data-fr-left-pad]')!;
  const leftPuck = root.querySelector<HTMLElement>('[data-fr-left-puck]')!;
  const leftHbZone = root.querySelector<HTMLElement>('[data-fr-hb-zone]')!;
  const rightPad = root.querySelector<HTMLElement>('[data-fr-right-pad]')!;
  const rightPuck = root.querySelector<HTMLElement>('[data-fr-right-puck]')!;
  const joy = root.querySelector<HTMLElement>('[data-fr-joy]');
  const joyPuck = root.querySelector<HTMLElement>('[data-fr-joy-puck]');
  const hbButton = root.querySelector<HTMLElement>('[data-fr-hb-btn]');
  const modeBtn = root.querySelector<HTMLButtonElement>('[data-fr-mode-btn]');
  const carBtn = root.querySelector<HTMLButtonElement>('[data-fr-car-btn]');

  const track = new RallyTrack(480);
  const savedBest = readNumber(BEST_LAP_KEY);
  const car: CarState = createInitialCar(track, OUT_LAP_START_U);
  const race: RaceState = createInitialRace(savedBest);
  const audio = new RallyAudio();
  const scene = new RallyScene(viewport, track);

  const toggleCam = () => {
    const mode = scene.toggleCamera();
    camBtn.textContent = mode === 'chase' ? 'Chase' : 'Bonnet';
  };
  const toggleMute = () => {
    audio.unlock();
    const m = audio.toggleMute();
    muteBtn.textContent = m ? 'Muted' : 'Sound';
    muteBtn.setAttribute('aria-pressed', String(!m));
  };
  const doReset = () => {
    resetCarToTrack(car, track, OUT_LAP_START_U);
    race.outLap = true;
    race.lap = 1;
    race.lapTime = 0;
    race.checkpointsPassed = 0;
    race.lastU = OUT_LAP_START_U;
    lapTrace = [];
    nextGhostSample = 0;
    scene.snapCamera();
  };

  const controls = new RallyControls(
    { leftPad, leftPuck, leftHbZone, rightPad, rightPuck, joy, joyPuck, hbButton },
    {
      onFirstInteraction: () => audio.unlock(),
      onCameraToggle: toggleCam,
      onReset: doReset,
      onMuteToggle: toggleMute,
    }
  );

  let controlMode: ControlMode = loadControlMode();
  const applyControlMode = (mode: ControlMode) => {
    controlMode = mode;
    controls.setMode(mode);
    root.dataset.frMode = mode;
    if (modeBtn) {
      modeBtn.textContent = mode === 'joystick' ? '1F Stick' : '2F Pads';
      modeBtn.setAttribute('aria-pressed', String(mode === 'joystick'));
      modeBtn.setAttribute('aria-label', mode === 'joystick' ? 'Controls: one-finger joystick. Tap for two-thumb pads' : 'Controls: two-thumb pads. Tap for one-finger joystick');
    }
  };
  applyControlMode(controlMode);
  modeBtn?.addEventListener('click', () => {
    const next: ControlMode = controlMode === 'joystick' ? 'pads' : 'joystick';
    applyControlMode(next);
    saveControlMode(next);
  });

  let carKind: CarKind = loadCarKind();
  const applyCarKind = (kind: CarKind) => {
    carKind = kind;
    setCarKind(kind);
    scene.setCarKind(kind);
    audio.setCarKind(kind);
    if (carBtn) {
      carBtn.textContent = kind === 'hatch' ? 'Car: Hatch' : 'Car: AWD';
      carBtn.setAttribute('aria-pressed', String(kind === 'hatch'));
      carBtn.setAttribute('aria-label', kind === 'hatch' ? 'Car: FWD Hatch. Tap for the AWD rally car' : 'Car: AWD rally car. Tap for the FWD Hatch');
    }
  };
  applyCarKind(carKind);
  carBtn?.addEventListener('click', () => {
    const next: CarKind = carKind === 'hatch' ? 'awd' : 'hatch';
    applyCarKind(next);
    saveCarKind(next);
  });

  camBtn.addEventListener('click', toggleCam);
  muteBtn.addEventListener('click', toggleMute);
  resetBtn.addEventListener('click', doReset);

  const ro = new ResizeObserver(() => scene.resize());
  ro.observe(viewport);
  window.addEventListener('resize', () => scene.resize());

  let ghostTrace: GhostTrace | null = loadGhost();
  let ghostOn = true;
  let lapTrace: GhostPose[] = [];
  let nextGhostSample = 0;
  let ghostPose: GhostPose | null = null;

  const recordPose = (t: number) => {
    lapTrace.push({ t, x: car.x, y: car.y, z: car.z, yaw: car.yaw, pitch: car.pitch, roll: car.roll });
  };

  const syncGhostButton = () => {
    if (!ghostBtn) return;
    ghostBtn.hidden = !ghostTrace;
    ghostBtn.textContent = ghostOn ? 'Ghost' : 'Ghost off';
    ghostBtn.setAttribute('aria-pressed', String(ghostOn && !!ghostTrace));
  };
  ghostBtn?.addEventListener('click', () => {
    ghostOn = !ghostOn;
    syncGhostButton();
  });
  syncGhostButton();

  let lastCountInt = 4;
  let bannerTimer = 0;
  let lastPaceCode = '';

  const showBanner = (text: string, duration = 1.6) => {
    bannerEl.textContent = text;
    bannerEl.classList.add('is-visible');
    bannerTimer = duration;
  };

  const updateHud = () => {
    speedEl.textContent = String(Math.round(car.speedKmh));
    gearEl.textContent = car.gear === 0 ? 'R' : String(car.gear);
    lapEl.textContent = `Lap ${race.lap}`;
    timerEl.textContent = formatLapTime(race.lapTime);
    bestEl.textContent = race.bestLapTime !== null ? `Best ${formatLapTime(race.bestLapTime)}` : 'Best --:--.--';

    if (race.medal) {
      const emoji = race.medal === 'gold' ? '🥇' : race.medal === 'silver' ? '🥈' : '🥉';
      medalEl.textContent = `${emoji} ${race.medal[0].toUpperCase() + race.medal.slice(1)}`;
      medalEl.hidden = false;
    } else {
      medalEl.hidden = true;
    }

    // Pace note
    const note = track.activePaceNote(car.surface.u, car.speed);
    if (note.code !== lastPaceCode) {
      lastPaceCode = note.code;
      paceIcon.innerHTML = paceArrowSvg(note.dir);
      paceCode.textContent = note.code;
      paceLabel.textContent = note.label;
      paceCard.dataset.sev = String(note.severity);
      paceCard.dataset.dir = note.dir;
    }

    hbPill.classList.toggle('is-on', car.handbraking);
    airPill.classList.toggle('is-on', car.airborne);


    if (outLapEl) outLapEl.hidden = !race.outLap;
    if (race.outLap) lapEl.textContent = 'Out lap';

    if (deltaEl) {
      if (ghostTrace && ghostOn && race.phase === 'racing' && !race.outLap) {
        const gt = ghostTimeNear(ghostTrace, car.x, car.z);
        const delta = race.lapTime - gt;
        const sign = delta > 0.005 ? '+' : delta < -0.005 ? '−' : '';
        deltaEl.textContent = sign + Math.abs(delta).toFixed(2);
        deltaEl.hidden = false;
        deltaEl.classList.toggle('is-ahead', delta < -0.005);
        deltaEl.classList.toggle('is-behind', delta > 0.005);
      } else {
        deltaEl.hidden = true;
      }
    }

    drawMinimap(minimap, track, car, ghostOn ? ghostPose : null);
  };

  // Expose lightweight test hook for automated verification (scripts/rally-tests.mjs)
  (window as unknown as Record<string, unknown>).__forestRally = {
    getState: () => ({
      x: car.x,
      y: car.y,
      z: car.z,
      yaw: car.yaw,
      speed: car.speed,
      speedKmh: car.speedKmh,
      latSpeed: car.latSpeed,
      slipAngle: car.slipAngle,
      gear: car.gear,
      airborne: car.airborne,
      justHit: car.justHit,
      airTime: car.airTime,
      braking: car.braking,
      handbraking: car.handbraking,
      u: car.surface.u,
      groundY: car.surface.groundY,
      jumpFactor: car.surface.jumpFactor,
      phase: race.phase,
      outLap: race.outLap,
      lap: race.lap,
      lapTime: race.lapTime,
      cameraMode: scene.cameraMode,
    }),
    getTrackInfo: () => ({
      totalLength: track.totalLength,
      sampleCount: track.samples.length,
      roadHalfWidth: TRACK_HALF_WIDTH,
      jumps: track.jumps,
      apexes: track.apexes,
      obstacleCount: track.obstacles.length,
      treeCount: track.trees.length,
      startPoint: track.samples[0],
      endPoint: track.samples[track.samples.length - 1],
    }),
    interpretLeftPad,
    interpretRightPad,
    interpretJoystick,
    setControlMode: (mode: ControlMode) => applyControlMode(mode),
    getControlMode: () => controlMode,
    setCar: (kind: CarKind) => applyCarKind(kind),
    getCar: () => carKind,
    setTestJoystick: (nx: number, ny: number, hb = false) => controls.setTestJoystick(nx, ny, hb),
    setTestPad: (side: 'left' | 'right', nx: number, ny = 0) => controls.setTestPad(side, nx, ny),
    setOverride: (inp: Partial<ControlInput> | null) => controls.setOverride(inp),
    skipCountdown: () => {
      race.phase = 'racing';
      race.countdown = 0;
      lastCountInt = 0;
      bannerEl.classList.remove('is-visible');
      bannerTimer = 0;
    },
    teleportToU: (u: number, speedMs = 0) => {
      resetCarToTrack(car, track, u);
      const s = track.sampleAtU(u);
      car.vx = s.tx * speedMs;
      car.vz = s.tz * speedMs;
      car.speed = speedMs;
      car.speedKmh = Math.abs(speedMs) * 3.6;
      race.phase = 'racing';
      race.countdown = 0;
      lastCountInt = 0;
      bannerEl.classList.remove('is-visible');
      bannerTimer = 0;
      scene.snapCamera();
      scene.updateAndRender(car, 0.016);
      updateHud();
    },
    stepMany: (steps: number, dt = 1 / 60, override?: Partial<ControlInput>) => {
      if (override) controls.setOverride(override);
      let maxAirborne = false;
      let maxHeightAboveGround = 0;
      for (let i = 0; i < steps; i++) {
        const inp = controls.sample(dt);
        stepPhysics(car, race, inp, track, dt);
        afterPhysicsStep();
        if (car.airborne) maxAirborne = true;
        maxHeightAboveGround = Math.max(maxHeightAboveGround, car.y - car.surface.groundY);
      }
      if (override) controls.setOverride(null);
      updateGhost();
      // Simulation only: the live animation loop draws the next frame, and tests call renderNow().
      // Rendering here made per-step test loops queue thousands of software-GL frames.
      updateHud();
      return { maxAirborne, maxHeightAboveGround };
    },
    sampleAtU: (u: number) => track.sampleAtU(u),
    querySurface: (x: number, z: number) => track.querySurface(x, z),
    getGhostInfo: () => {
      let stored: string | null = null;
      try { stored = localStorage.getItem('crinklecut.forestRally.bestGhost'); } catch { stored = null; }
      return {
        hasGhost: !!ghostTrace,
        samples: ghostTrace?.samples.length ?? 0,
        lapTime: ghostTrace?.lapTime ?? null,
        storedBytes: stored ? stored.length : 0,
        visible: scene.ghostVisible(),
        pose: ghostPose ? { x: ghostPose.x, z: ghostPose.z, t: ghostPose.t } : null,
        recording: lapTrace.length,
        enabled: ghostOn,
        outLap: race.outLap,
      };
    },
    prepareLapFinish: () => {
      race.phase = 'racing';
      race.outLap = false;
      race.checkpointsPassed = 0b1111;
      race.lastU = 0.94;
      race.lapTime = Math.max(race.lapTime, 8);
      lapTrace = [];
      for (let i = 0; i <= 80; i++) {
        const u = i / 80;
        const s = track.sampleAtU(u);
        lapTrace.push({ t: u * race.lapTime, x: s.x, y: s.y, z: s.z, yaw: Math.atan2(-s.tx, -s.tz), pitch: 0, roll: 0 });
      }
    },
    renderNow: () => {
      scene.updateAndRender(car, 0.016);
      updateHud();
    },
  };

  const afterPhysicsStep = () => {
    if (race.phase !== 'racing') return;
    if (race.outLap) return;
    if (race.justStartedLap) {
      lapTrace = [];
      nextGhostSample = 0;
      recordPose(0);
      nextGhostSample = GHOST_DT;
      return;
    }
    if (race.justFinishedLap && race.lastLapTime !== null) {
      recordPose(race.lastLapTime);
      if (race.justBeatBest && lapTrace.length >= 2) {
        const trace: GhostTrace = { lapTime: race.lastLapTime, samples: lapTrace.slice() };
        saveGhost(trace);
        ghostTrace = trace;
        syncGhostButton();
      }
      lapTrace = [];
      nextGhostSample = 0;
      recordPose(0);
      nextGhostSample = GHOST_DT;
      return;
    }
    while (race.lapTime + 1e-6 >= nextGhostSample) {
      recordPose(nextGhostSample);
      nextGhostSample += GHOST_DT;
    }
  };

  const updateGhost = () => {
    if (!ghostTrace || !ghostOn || race.phase !== 'racing' || race.outLap) {
      ghostPose = null;
      scene.setGhostPose(null);
      return;
    }
    ghostPose = sampleGhost(ghostTrace, race.lapTime);
    scene.setGhostPose(ghostPose);
  };

  // Fixed-step accumulator loop
  let lastTs = performance.now();
  let accum = 0;
  const FIXED_DT = 1 / 60;

  const frame = (ts: number) => {
    const elapsed = Math.min(0.1, (ts - lastTs) / 1000);
    lastTs = ts;
    accum += elapsed;

    let latestInput: ControlInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
    while (accum >= FIXED_DT) {
      latestInput = controls.sample(FIXED_DT);
      stepPhysics(car, race, latestInput, track, FIXED_DT);
      afterPhysicsStep();
      accum -= FIXED_DT;

      if (race.phase === 'countdown') {
        const cInt = Math.ceil(race.countdown);
        if (cInt !== lastCountInt && cInt > 0) {
          lastCountInt = cInt;
          showBanner(String(cInt), 0.9);
          audio.playBeep(false);
        }
      } else if (lastCountInt !== 0) {
        lastCountInt = 0;
        showBanner('GO!', 0.9);
        audio.playBeep(true);
      }

      if (race.justFinishedLap && race.lastLapTime !== null) {
        const m = medalForLap(race.lastLapTime);
        const mTag = m ? ` · ${m.toUpperCase()}!` : '';
        showBanner(`LAP ${formatLapTime(race.lastLapTime)}${mTag}`, 2.4);
        audio.playLapChime();
        if (race.justBeatBest && race.bestLapTime !== null) {
          saveRecord(BEST_LAP_KEY, Number(race.bestLapTime.toFixed(2)));
        }
      }
    }

    if (bannerTimer > 0) {
      bannerTimer -= elapsed;
      if (bannerTimer <= 0) {
        bannerEl.classList.remove('is-visible');
      }
    }

    audio.update(car, latestInput.throttle);
    updateGhost();
    scene.updateAndRender(car, elapsed);
    updateHud();

    requestAnimationFrame(frame);
  };

  // Initial render
  scene.updateAndRender(car, 0.016);
  updateHud();
  requestAnimationFrame(frame);
}
