// Colin McRae-inspired gravel rally physics:
// Natural oversteer & drift slip angle, weight transfer, handbrake rear-lock snap,
// real dirt jump launch & landing suspension bounce, and forgiving forest verge boundaries.

import {
  FOREST_WALL_HALF_WIDTH,
  RallyTrack,
  TRACK_HALF_WIDTH,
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
const MAX_FORWARD_SPEED = 49.0;  // ~176 km/h top speed on long straights
const MAX_REVERSE_SPEED = 13.0;  // ~47 km/h reverse
const ENGINE_ACCEL = 23.5;       // snappy low-end rally turbo punch
const BRAKE_DECEL = 36.0;
const HANDBRAKE_DRAG = 11.5;     // slows slightly while kicking tail out
const GRAVITY = 21.5;            // slightly crisp arcade gravity so jumps feel punchy
const AERO_DRAG = 0.0085;
const ROLLING_DRAG = 1.6;
const VERGE_EXTRA_DRAG = 6.2;

export function createInitialCar(track: RallyTrack, startU = 0.985): CarState {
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
    lastU: 0.985,
    justFinishedLap: false,
    justBeatBest: false,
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
  race.justFinishedLap = false;
  race.justBeatBest = false;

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

  race.lapTime += clampedDt;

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
      const speedRatio = Math.max(0, vFwd / MAX_FORWARD_SPEED);
      const torque = Math.max(0.18, 1 - speedRatio * 0.72);
      accel += input.throttle * ENGINE_ACCEL * torque;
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
      AERO_DRAG * vFwd * Math.abs(vFwd) +
      (offRoad ? (onVerge ? VERGE_EXTRA_DRAG * 0.65 : VERGE_EXTRA_DRAG) * Math.sign(vFwd) * Math.min(1, Math.abs(vFwd) / 8) : 0);

    // Subtle gravity effect on slopes
    const alignTrack = fx * prevSurface.tx + fz * prevSurface.tz;
    const slopeAccel = -GRAVITY * prevSurface.slopeY * alignTrack * 0.35;

    vFwd += (accel - drag + slopeAccel) * clampedDt;
    vFwd = Math.max(-MAX_REVERSE_SPEED, Math.min(MAX_FORWARD_SPEED, vFwd));

    // --- Steering & Gravel Drift Physics (Colin McRae style) ---
    const absSpeed = Math.abs(vFwd);
    const speedFactor = Math.min(1, absSpeed / 7.5);
    const reverseSign = vFwd >= -0.2 ? 1 : -1;

    // Steering authority tapers gently at high speed so straights feel steady,
    // while handbrake boosts yaw rotation so the tail kicks out cleanly!
    const highSpeedTaper = 1 - Math.min(0.38, (absSpeed / MAX_FORWARD_SPEED) * 0.42);
    const handbrakeYawBoost = input.handbrake ? 1.55 : 1.0;
    const targetYawRate = -input.steer * 2.55 * speedFactor * highSpeedTaper * handbrakeYawBoost * reverseSign;

    // Responsive yaw inertia (faster snap when handbraking)
    const yawLerp = input.handbrake ? 11.0 : 8.5;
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

    // Lateral gravel grip: lower when handbraking so the rear slides out wide,
    // and slightly looser on gravel than tarmac for satisfying Colin McRae counter-steer!
    const lateralGrip = input.handbrake
      ? 1.55
      : offRoad
        ? 4.2
        : 5.4;

    vLat *= Math.exp(-lateralGrip * clampedDt);

    // Slight counter-steer / throttle-drift kick when handbraking + steering
    if (input.handbrake && absSpeed > 6 && Math.abs(input.steer) > 0.1) {
      vLat += input.steer * 3.8 * clampedDt;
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
    if (
      car.vy > 2.2 &&
      (crestDrop > 1.6 || (prevSurface.jumpFactor > 0.45 && surf.slopeY < prevSurface.slopeY - 0.04))
    ) {
      car.airborne = true;
      car.airTime = 0;
      car.vy = Math.max(car.vy, 3.2) + Math.min(2.2, Math.abs(alongSpeed) * 0.055);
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
    const gearMax = [0, 42, 76, 112, 146, 185];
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

  // Detect crossing start/finish line forward (from u > 0.85 to u < 0.15)
  if (race.lastU > 0.85 && u < 0.15 && race.checkpointsPassed === 0b1111) {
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
