// Colin McRae-inspired gravel rally physics:
// Natural oversteer & drift slip angle, weight transfer, handbrake rear-lock snap,
// real dirt jump launch & landing suspension bounce, and forgiving forest verge boundaries.

import {
  FOREST_WALL_HALF_WIDTH,
  RallyTrack,
  type SurfaceQuery,
} from './track';

export interface ControlInput {
  throttle: number;   // 0..1
  brake: number;      // 0..1
  steer: number;      // -1 (left) .. +1 (right)
  handbrake: boolean; // true when angled back into HB notch or Space held
}

export interface CarState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;        // 0 = facing -Z (North), + = CCW (left)
  yawRate: number;
  steerAngle: number; // smoothed visual front wheel angle (-1..1)
  speed: number;      // signed forward speed (m/s)
  speedKmh: number;
  latSpeed: number;   // signed sideways slip speed (m/s)
  slipAngle: number;  // radians
  gear: number;       // 1..5 (0 = R)
  rpm: number;        // 1200..7800
  airborne: boolean;
  airTime: number;
  pitch: number;      // visual body pitch (radians, + = nose up)
  roll: number;       // visual body roll (radians)
  wheelSpin: number;  // accumulated wheel rotation (radians)
  suspensionOffset: number;
  suspensionVel: number;
  braking: boolean;
  handbraking: boolean;
  dustIntensity: number; // 0..1
  justLanded: number;    // >0 impulse strength on touchdown frame
  justHit: number;       // >0 impact strength when hitting bales, timber or trees
  surface: SurfaceQuery;
}

export interface RaceState {
  phase: 'countdown' | 'racing';
  countdown: number; // seconds left (3 -> 0)
  lap: number;
  lapTime: number;
  lastLapTime: number | null;
  bestLapTime: number | null;
  checkpointsPassed: number; // bitmask of 4 quadrants (0..15) so laps can't be cheated
  lastU: number;
  justFinishedLap: boolean;
  justBeatBest: boolean;
  outLap: boolean;
  justStartedLap: boolean;
  medal: 'gold' | 'silver' | 'bronze' | null;
}

export const BEST_LAP_KEY = 'crinklecut.forestRally.bestLap';
export const MEDAL_THRESHOLDS = {
  gold: 40.0,
  silver: 46.0,
  bronze: 54.0,
};

export function medalForLap(seconds: number): 'gold' | 'silver' | 'bronze' | null {
  if (seconds <= MEDAL_THRESHOLDS.gold) return 'gold';
  if (seconds <= MEDAL_THRESHOLDS.silver) return 'silver';
  if (seconds <= MEDAL_THRESHOLDS.bronze) return 'bronze';
  return null;
}

export function formatLapTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '--:--.--';
  const mins = Math.floor(sec / 60);
  const rem = sec - mins * 60;
  const whole = Math.floor(rem);
  const hundredths = Math.floor((rem - whole) * 100);
  return `${mins}:${String(whole).padStart(2, '0')}.${String(hundredths).padStart(2, '0')}`;
}

// Rally car tuning constants (arcade-sim gravel feel)
const MAX_FORWARD_SPEED = 58.0;  // ~209 km/h top speed on long straights (~18% up)
const MAX_REVERSE_SPEED = 13.0;  // ~47 km/h reverse
const ENGINE_ACCEL = 27.8;       // snappy low-end rally turbo punch, scaled with the higher top speed
const BRAKE_DECEL = 36.0;
const HANDBRAKE_DRAG = 11.5;     // slows slightly while kicking tail out
const GRAVITY = 21.5;            // slightly crisp arcade gravity so jumps feel punchy
const AERO_DRAG = 0.0046; // lowered so the higher top speed is actually reachable
const ROLLING_DRAG = 1.6;
const VERGE_EXTRA_DRAG = 10.2; // grassy runoff scrubs speed without killing momentum
const CAR_RADIUS = 1.15;

export const OUT_LAP_START_U = 0.805;

// Selectable cars: the AWD 90s rally car (default) and the lighter FWD Hatch.
export type CarKind = 'awd' | 'hatch';
export const CAR_KEY = 'crinklecut.forestRally.car';

interface CarTune {
  maxForward: number;
  engineAccel: number;
  aeroDrag: number;
  steerGain: number;     // steering authority before grip limits
  turnIn: number;        // yaw response rate
  powerSteerCut: number; // how much full throttle reduces steering authority (FWD understeer)
  liftYawBoost: number;  // extra rotation when lifting off mid-corner (lift-off oversteer)
  hbYaw: number;         // handbrake yaw allowance
  hbKick: number;        // handbrake lateral kick
}

const CAR_TUNES: Record<CarKind, CarTune> = {
  awd: {
    maxForward: MAX_FORWARD_SPEED,
    engineAccel: ENGINE_ACCEL,
    aeroDrag: AERO_DRAG,
    steerGain: 2.45,
    turnIn: 1,
    powerSteerCut: 0,
    liftYawBoost: 0,
    hbYaw: 2.15,
    hbKick: 3.8,
  },
  hatch: {
    maxForward: 50.0,    // lower top speed than the AWD car (~150 km/h achieved)
    engineAccel: 32.5,   // zippy low-end pull from the light front-driven hatch
    aeroDrag: 0.0062,
    steerGain: 2.75,     // nimbler turn-in
    turnIn: 1.22,
    powerSteerCut: 0.34, // flooring it mid-corner pushes the driven front wheels wide
    liftYawBoost: 0.05, // lifting mid-corner tucks the nose in, cheeky but controllable
    hbYaw: 2.75,         // light rear whips round on the handbrake
    hbKick: 6.2,
  },
};

let activeCarKind: CarKind = 'awd';

export function setCarKind(kind: CarKind): void {
  activeCarKind = kind === 'hatch' ? 'hatch' : 'awd';
}

export function getCarKind(): CarKind {
  return activeCarKind;
}

export function loadCarKind(): CarKind {
  try {
    return localStorage.getItem(CAR_KEY) === 'hatch' ? 'hatch' : 'awd';
  } catch {
    return 'awd';
  }
}

export function saveCarKind(kind: CarKind): void {
  try {
    localStorage.setItem(CAR_KEY, kind);
  } catch {
    /* storage unavailable */
  }
}


export function createInitialCar(track: RallyTrack, startU = OUT_LAP_START_U): CarState {
  const s = track.sampleAtU(startU);
  // Facing tangent (tx, tz): forward = (-sin(yaw), -cos(yaw)) => yaw = atan2(-tx, -tz)
  const yaw = Math.atan2(-s.tx, -s.tz);
  const surface = track.querySurface(s.x, s.z);
  return {
    x: s.x,
    y: surface.groundY,
    z: s.z,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw,
    yawRate: 0,
    steerAngle: 0,
    speed: 0,
    speedKmh: 0,
    latSpeed: 0,
    slipAngle: 0,
    gear: 1,
    rpm: 1500,
    airborne: false,
    airTime: 0,
    pitch: 0,
    roll: 0,
    wheelSpin: 0,
    suspensionOffset: 0,
    suspensionVel: 0,
    braking: false,
    handbraking: false,
    dustIntensity: 0,
    justLanded: 0,
    justHit: 0,
    surface,
  };
}

export function createInitialRace(savedBest: number | null): RaceState {
  return {
    phase: 'countdown',
    countdown: 2.6,
    lap: 1,
    lapTime: 0,
    lastLapTime: null,
    bestLapTime: savedBest,
    checkpointsPassed: 0,
    lastU: 0.805,
    justFinishedLap: false,
    justBeatBest: false,
    outLap: true,
    justStartedLap: false,
    medal: savedBest !== null ? medalForLap(savedBest) : null,
  };
}

export function resetCarToTrack(car: CarState, track: RallyTrack, u?: number): void {
  const targetU = u !== undefined ? u : car.surface.u;
  const s = track.sampleAtU(targetU);
  const yaw = Math.atan2(-s.tx, -s.tz);
  const surf = track.querySurface(s.x, s.z);
  car.x = s.x;
  car.y = surf.groundY + 0.1;
  car.z = s.z;
  car.vx = 0;
  car.vy = 0;
  car.vz = 0;
  car.yaw = yaw;
  car.yawRate = 0;
  car.speed = 0;
  car.speedKmh = 0;
  car.latSpeed = 0;
  car.slipAngle = 0;
  car.airborne = false;
  car.airTime = 0;
  car.pitch = 0;
  car.roll = 0;
  car.suspensionOffset = 0;
  car.suspensionVel = 0;
  car.surface = surf;
}

export function stepPhysics(
  car: CarState,
  race: RaceState,
  input: ControlInput,
  track: RallyTrack,
  dt: number
): void {
  const clampedDt = Math.min(dt, 0.05);
  car.justLanded = 0;
  car.justHit = 0;
  race.justFinishedLap = false;
  race.justBeatBest = false;
  race.justStartedLap = false;

  // Countdown phase
  if (race.phase === 'countdown') {
    race.countdown -= clampedDt;
    // Allow revving engine on the start line!
    car.rpm = 1600 + input.throttle * 4800 + Math.sin(performance.now() * 0.03) * 120;
    car.steerAngle += (input.steer - car.steerAngle) * Math.min(1, clampedDt * 10);
    if (race.countdown <= 0) {
      race.phase = 'racing';
      race.countdown = 0;
    }
    return;
  }

  if (!race.outLap) race.lapTime += clampedDt;

  const tune = CAR_TUNES[activeCarKind];
  const isHatch = activeCarKind === 'hatch';

  // Smooth steering visual & response
  car.steerAngle += (input.steer - car.steerAngle) * Math.min(1, clampedDt * 12);

  // Basis vectors from current yaw
  const sinY = Math.sin(car.yaw);
  const cosY = Math.cos(car.yaw);
  const fx = -sinY;
  const fz = -cosY;
  const rx = cosY;
  const rz = -sinY;

  // Decompose horizontal velocity into car's local forward & lateral components
  let vFwd = car.vx * fx + car.vz * fz;
  let vLat = car.vx * rx + car.vz * rz;

  const prevSurface = car.surface;
  const onRoad = prevSurface.onTrack;
  const onVerge = prevSurface.onVerge;
  const offRoad = !onRoad;

  car.braking = input.brake > 0.08;
  car.handbraking = input.handbrake;

  if (!car.airborne) {
    // --- Longitudinal forces (Throttle, Brake, Reverse, Handbrake) ---
    let accel = 0;
    if (input.throttle > 0.01) {
      // Torque curve: strong low-end punch, tapers smoothly near top speed
      const speedRatio = Math.max(0, vFwd / tune.maxForward);
      const torque = Math.max(0.18, 1 - speedRatio * 0.72);
      accel += input.throttle * tune.engineAccel * torque;
    }

    if (input.brake > 0.01) {
      if (vFwd > 0.8) {
        accel -= input.brake * BRAKE_DECEL;
      } else {
        // Engage reverse when nearly stopped
        const revRatio = Math.max(0, -vFwd / MAX_REVERSE_SPEED);
        accel -= input.brake * 14.0 * Math.max(0.1, 1 - revRatio);
      }
    }

    if (input.handbrake) {
      // Handbrake scrubs a bit of forward speed so you can pivot into tight chicanes
      const sign = Math.sign(vFwd);
      accel -= sign * HANDBRAKE_DRAG * Math.min(1, Math.abs(vFwd) / 6);
    }

    // Natural drag + off-track verge resistance
    const drag =
      ROLLING_DRAG * Math.sign(vFwd) * Math.min(1, Math.abs(vFwd) * 0.5) +
      tune.aeroDrag * vFwd * Math.abs(vFwd) +
      (offRoad ? (onVerge ? VERGE_EXTRA_DRAG * 0.75 : VERGE_EXTRA_DRAG * 1.15) * Math.sign(vFwd) * Math.min(1, Math.abs(vFwd) / 7) : 0);

    // Subtle gravity effect on slopes
    const alignTrack = fx * prevSurface.tx + fz * prevSurface.tz;
    const slopeAccel = -GRAVITY * prevSurface.slopeY * alignTrack * 0.35;

    vFwd += (accel - drag + slopeAccel) * clampedDt;
    vFwd = Math.max(-MAX_REVERSE_SPEED, Math.min(tune.maxForward, vFwd));

    // --- Steering & speed-limited gravel grip (Colin McRae style) ---
    const absSpeed = Math.abs(vFwd);
    const speedFactor = Math.min(1, absSpeed / 6.2);
    const reverseSign = vFwd >= -0.2 ? 1 : -1;

    // Lateral grip in m/s^2. Flat out unloads the fronts and spins the rears, so
    // cornering grip drops; lifting or a light brake loads the front and helps turn-in.
    // Baseline gravel grip is ~18% higher than the previous tune so the car feels planted,
    // but full throttle still unloads the fronts enough that long corners push wide.
    let latGrip = offRoad ? 8.6 : 13.7;
    latGrip *= 1.36 - 0.74 * input.throttle;
    if (input.brake > 0.04 && input.brake <= 0.55) latGrip *= 1.06 + 0.16 * input.brake;
    else if (input.brake > 0.55) latGrip *= 0.9;
    if (input.handbrake) latGrip *= 0.62;

    // Fastest the car can change direction: a_lat / v. At flat-out speed this
    // radius is wider than Curva Grande, the Lesmos and Parabolica.
    const gripYaw = latGrip / Math.max(absSpeed, 5.2);
    const steerMag = Math.min(1, Math.abs(input.steer));
    let desiredYaw = steerMag * tune.steerGain * speedFactor;
    const cornering = steerMag > 0.15 && absSpeed > 8;
    if (isHatch && cornering && !input.handbrake) {
      // FWD: power understeer on the throttle, lift-off oversteer when you ease off.
      desiredYaw *= 1 - tune.powerSteerCut * input.throttle;
      if (input.throttle < 0.35 && input.brake < 0.2) desiredYaw *= 1 + tune.liftYawBoost * (1 - input.throttle / 0.35);
    }
    let yawAllowance = input.handbrake ? tune.hbYaw : (isHatch ? 1.12 : 1.02);
    // Lift-off oversteer can exceed the normal grip-limited yaw so the light rear steps out.
    if (isHatch && cornering && !input.handbrake && input.throttle < 0.35 && input.brake < 0.2) {
      yawAllowance *= 1 + tune.liftYawBoost * (1 - input.throttle / 0.35);
    }
    desiredYaw = Math.min(desiredYaw, gripYaw * yawAllowance + (input.handbrake ? 0.55 : 0.08));
    const targetYawRate = -Math.sign(input.steer || 0) * desiredYaw * reverseSign;

    const yawLerp = (input.handbrake ? 10.5 : 8.2) * tune.turnIn;
    car.yawRate += (targetYawRate - car.yawRate) * Math.min(1, clampedDt * yawLerp);
    car.yaw += car.yawRate * clampedDt;

    // Recompute basis after yaw update so velocity turns with the nose (creating realistic slip!)
    const nSin = Math.sin(car.yaw);
    const nCos = Math.cos(car.yaw);
    const nFx = -nSin;
    const nFz = -nCos;
    const nRx = nCos;
    const nRz = -nSin;

    // Convert world velocity + longitudinal delta into new local frame
    const worldVx = vFwd * fx + vLat * rx;
    const worldVz = vFwd * fz + vLat * rz;
    vFwd = worldVx * nFx + worldVz * nFz;
    vLat = worldVx * nRx + worldVz * nRz;

    // Tyres cancel sideways slip, but only up to the available lateral grip.
    // Full throttle while sliding lets the tail keep moving (power oversteer / wider arc);
    // lifting lets the nose tuck back in.
    let slipDamp = input.handbrake ? 1.35 : offRoad ? 3.2 : 4.4;
    const sliding = Math.abs(vLat) > 1.1;
    if (input.throttle > 0.82 && sliding && absSpeed > 10 && !input.handbrake) slipDamp *= 0.52;
    if (input.throttle < 0.55 && !input.handbrake) slipDamp *= 1.28;
    if (isHatch && !input.handbrake) {
      // Driven front tyres scrub sideways grip when pulling hard: the nose runs wide.
      if (input.throttle > 0.8 && absSpeed > 9) slipDamp *= 0.78;
      // Lift-off: weight moves forward, the light rear goes light and steps out.
      if (input.throttle < 0.3 && Math.abs(input.steer) > 0.15 && absSpeed > 9) slipDamp *= 0.96;
    }

    const damped = vLat * Math.exp(-slipDamp * clampedDt);
    let dLat = damped - vLat;
    const maxLatStep = latGrip * clampedDt;
    if (Math.abs(dLat) > maxLatStep) dLat = Math.sign(dLat) * maxLatStep;
    vLat += dLat;

    if (input.handbrake && absSpeed > 6 && Math.abs(input.steer) > 0.1) {
      vLat += input.steer * tune.hbKick * clampedDt;
    }
    // Power oversteer: flat throttle plus steering pushes the rear outward.
    if (!isHatch && input.throttle > 0.85 && Math.abs(input.steer) > 0.15 && absSpeed > 16 && !input.handbrake) {
      vLat += Math.sign(input.steer) * 2.4 * input.throttle * clampedDt;
    }
    // FWD power understeer: on throttle the front pulls the car wide of the steering line,
    // and on the exit the front-wheel pull straightens the car.
    if (isHatch && input.throttle > 0.8 && absSpeed > 10 && !input.handbrake) {
      const pull = Math.abs(input.steer) > 0.15 ? -Math.sign(input.steer) : -Math.sign(vLat);
      vLat += pull * 2.6 * input.throttle * clampedDt;
    }

    car.vx = vFwd * nFx + vLat * nRx;
    car.vz = vFwd * nFz + vLat * nRz;
  } else {
    // Airborne: preserve horizontal momentum, tiny air drag, slight mid-air yaw damping
    car.vx *= Math.exp(-0.08 * clampedDt);
    car.vz *= Math.exp(-0.08 * clampedDt);
    car.yawRate *= Math.exp(-2.5 * clampedDt);
    car.yaw += car.yawRate * clampedDt;
    car.airTime += clampedDt;
  }

  // Integrate horizontal position
  car.x += car.vx * clampedDt;
  car.z += car.vz * clampedDt;

  // Query new track surface
  const surf = track.querySurface(car.x, car.z, prevSurface.sampleIdx);
  car.surface = surf;

  // Solid hay bales, timber chicane markers and tree trunks: thud, slow down, bounce back.
  {
    const hit = track.hitObstacle(car.x, car.z, CAR_RADIUS);
    if (hit) {
      car.x += hit.nx * hit.overlap;
      car.z += hit.nz * hit.overlap;
      const into = car.vx * hit.nx + car.vz * hit.nz;
      if (into < 0) {
        const impact = Math.min(1, Math.abs(into) / 18);
        if (hit.obstacle.kind === 'bale') {
          // Forgiving hay bales: scrub the closing speed, then ease the car back out.
          // Little bounce, so the car is not trapped between bales.
          car.vx -= hit.nx * into * 1.02;
          car.vz -= hit.nz * into * 1.02;
          car.vx *= 0.9;
          car.vz *= 0.9;
          car.yawRate *= 0.72;
          car.vx += hit.nx * (1.8 + impact * 1.4);
          car.vz += hit.nz * (1.8 + impact * 1.4);
          car.justHit = Math.max(car.justHit, 0.22 + impact * 0.4);
        } else {
          car.vx -= hit.nx * into * 1.35;
          car.vz -= hit.nz * into * 1.35;
          car.vx *= 0.78;
          car.vz *= 0.78;
          car.yawRate *= 0.55;
          car.justHit = Math.max(car.justHit, 0.35 + impact * 0.65);
        }
        // Never leave the car jammed against a bale or trunk: nudge it back toward the road.
        const spd = Math.hypot(car.vx, car.vz);
        if (spd < 5.5) {
          const surfNow = track.querySurface(car.x, car.z, car.surface.sampleIdx);
          const inward = -Math.sign(surfNow.signedLat || 1);
          const push = hit.obstacle.kind === 'bale' ? 3.2 : 2.4;
          car.vx += surfNow.rx * inward * push;
          car.vz += surfNow.rz * inward * push;
        }
      }
    }
  }

  // Soft outer forest boundary so you can never drive off into the void or get stuck
  if (surf.absLat > FOREST_WALL_HALF_WIDTH) {
    const sign = Math.sign(surf.signedLat);
    const excess = surf.absLat - FOREST_WALL_HALF_WIDTH;
    car.x -= surf.rx * sign * excess;
    car.z -= surf.rz * sign * excess;
    // Remove outward velocity component and gently scrub speed
    const outVel = car.vx * surf.rx * sign + car.vz * surf.rz * sign;
    if (outVel > 0) {
      car.vx -= surf.rx * sign * outVel * 1.25;
      car.vz -= surf.rz * sign * outVel * 1.25;
      car.vx *= 0.85;
      car.vz *= 0.85;
    }
  }

  // --- Vertical / Jump Physics ---
  const prevGroundY = prevSurface.groundY;
  const newGroundY = surf.groundY;

  if (!car.airborne) {
    // Compute ground vertical velocity as the car rides over crests/jumps
    const groundVy = (newGroundY - prevGroundY) / clampedDt;
    // Track velocity along track tangent to detect crest launch
    const alongSpeed = car.vx * surf.tx + car.vz * surf.tz;
    const predictedVy = alongSpeed * surf.slopeY;

    // Launch airborne if going fast over a crest whose slope drops away faster than gravity!
    const crestDrop = car.vy - predictedVy;
    // Only leave the ground at or past the crest lip: on the steep launch face the
    // car's vertical speed can briefly outrun the slope, which used to pop it into
    // the air mid-ramp so it landed straight back on the climb and never jumped.
    const atCrestLip = surf.slopeY < 0.08;
    if (
      car.vy > 1.15 &&
      atCrestLip &&
      (crestDrop > 0.85 || (prevSurface.jumpFactor > 0.4 && surf.slopeY < prevSurface.slopeY - 0.025))
    ) {
      car.airborne = true;
      car.airTime = 0;
      // Smaller crests: a brief rally hop, not a flight over the trees.
      car.vy = Math.min(4.6, Math.max(car.vy, 1.7) + Math.min(1.1, Math.abs(alongSpeed) * 0.022));
      car.y += car.vy * clampedDt;
    } else {
      car.y = newGroundY;
      // Blend vy smoothly toward actual slope vertical speed so we build upward momentum up the ramp
      car.vy += (Math.max(groundVy, predictedVy) - car.vy) * Math.min(1, clampedDt * 18);
    }
  } else {
    car.vy -= GRAVITY * clampedDt;
    car.y += car.vy * clampedDt;

    // Touchdown check
    if (car.y <= newGroundY) {
      const impact = Math.abs(car.vy);
      car.y = newGroundY;
      car.vy = 0;
      car.airborne = false;
      if (impact > 2.5) {
        car.justLanded = Math.min(1, impact / 12);
        car.suspensionVel = -Math.min(4.5, impact * 0.42);
      }
    }
  }

  // Spring-damper suspension bounce (visual feel on landings & bumps)
  const springK = 85;
  const damperC = 11;
  const suspForce = -springK * car.suspensionOffset - damperC * car.suspensionVel;
  car.suspensionVel += suspForce * clampedDt;
  car.suspensionOffset += car.suspensionVel * clampedDt;
  car.suspensionOffset = Math.max(-0.28, Math.min(0.25, car.suspensionOffset));

  // Recompute clean local stats
  const finalSin = Math.sin(car.yaw);
  const finalCos = Math.cos(car.yaw);
  const finalFx = -finalSin;
  const finalFz = -finalCos;
  const finalRx = finalCos;
  const finalRz = -finalSin;

  car.speed = car.vx * finalFx + car.vz * finalFz;
  car.latSpeed = car.vx * finalRx + car.vz * finalRz;
  car.speedKmh = Math.abs(car.speed) * 3.6;
  car.slipAngle = Math.atan2(car.latSpeed, Math.abs(car.speed) + 2.5);
  car.wheelSpin += (car.speed / 0.36) * clampedDt;

  // Visual body pitch & roll
  const targetPitch = car.airborne
    ? Math.max(-0.22, Math.min(0.32, car.vy * 0.042))
    : Math.atan(surf.slopeY * (finalFx * surf.tx + finalFz * surf.tz)) +
      (input.throttle * 0.035 - input.brake * 0.055);
  const targetRoll = car.airborne
    ? car.roll * 0.95
    : Math.max(-0.14, Math.min(0.14, car.latSpeed * 0.012 + car.steerAngle * Math.min(1, car.speedKmh / 90) * 0.055));

  car.pitch += (targetPitch - car.pitch) * Math.min(1, clampedDt * 9);
  car.roll += (targetRoll - car.roll) * Math.min(1, clampedDt * 10);

  // Automatic 5-speed rally gearbox + RPM
  const kmh = car.speedKmh;
  if (car.speed < -0.5) {
    car.gear = 0; // Reverse
    car.rpm = 1800 + (kmh / 45) * 4200;
  } else {
    const gearMax = [0, 50, 90, 132, 172, 218];
    let g = 1;
    while (g < 5 && kmh > gearMax[g]) g++;
    car.gear = g;
    const lo = gearMax[g - 1] * 0.72;
    const hi = gearMax[g];
    const ratio = Math.max(0, Math.min(1, (kmh - lo) / (hi - lo)));
    const targetRpm = 1600 + ratio * 5800 + (car.airborne && input.throttle > 0.2 ? 900 : 0);
    car.rpm += (targetRpm - car.rpm) * Math.min(1, clampedDt * 12);
  }

  // Gravel dust intensity
  if (car.airborne) {
    car.dustIntensity = 0;
  } else {
    const slipBoost = Math.min(1, Math.abs(car.latSpeed) / 7);
    const speedBase = Math.min(0.55, kmh / 130);
    const hbBoost = input.handbrake && kmh > 18 ? 0.55 : 0;
    car.dustIntensity = Math.min(1, speedBase + slipBoost * 0.65 + hbBoost + car.justLanded * 0.9);
  }

  // --- Lap & Checkpoint Tracking ---
  const u = surf.u;
  const quad = Math.floor(u * 4) % 4;
  race.checkpointsPassed |= 1 << quad;

  // Out lap: crossing the gantry starts Lap 1 cleanly at 0:00.00.
  if (race.outLap && race.lastU > 0.85 && u < 0.15) {
    race.outLap = false;
    race.justStartedLap = true;
    race.lap = 1;
    race.lapTime = 0;
    race.checkpointsPassed = 1;
    race.lastU = u;
    return;
  }

  // Detect crossing start/finish line forward (from u > 0.85 to u < 0.15)
  if (!race.outLap && race.lastU > 0.85 && u < 0.15 && race.checkpointsPassed === 0b1111) {
    const completed = race.lapTime;
    race.lastLapTime = completed;
    race.justFinishedLap = true;
    if (race.bestLapTime === null || completed < race.bestLapTime) {
      race.bestLapTime = completed;
      race.justBeatBest = true;
    }
    race.medal = medalForLap(race.bestLapTime);
    race.lap += 1;
    race.lapTime = 0;
    race.checkpointsPassed = 1; // already in quadrant 0
  }
  race.lastU = u;
}
