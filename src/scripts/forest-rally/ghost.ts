// Best-lap ghost: compact pose trace recorded at ~10 Hz and replayed as a translucent car.

export const BEST_GHOST_KEY = 'crinklecut.forestRally.bestGhost';
export const GHOST_DT = 0.1;

export interface GhostPose {
  t: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll: number;
}

export interface GhostTrace {
  lapTime: number;
  samples: GhostPose[];
}

const q = (v: number, scale: number) => Math.round(v * scale);

/** Compact storage: arrays of quantised integers. */
export function saveGhost(trace: GhostTrace): boolean {
  try {
    const packed = {
      v: 1,
      lap: Math.round(trace.lapTime * 100),
      s: trace.samples.map((p) => [
        q(p.t, 100),
        q(p.x, 20),
        q(p.y, 20),
        q(p.z, 20),
        q(p.yaw, 1000),
        q(p.pitch, 1000),
        q(p.roll, 1000),
      ]),
    };
    const json = JSON.stringify(packed);
    if (json.length > 25_000) {
      // Thin to every other sample if a very slow lap would exceed the budget.
      packed.s = packed.s.filter((_, i) => i % 2 === 0);
    }
    localStorage.setItem(BEST_GHOST_KEY, JSON.stringify(packed));
    return true;
  } catch {
    return false;
  }
}

export function loadGhost(): GhostTrace | null {
  try {
    const raw = localStorage.getItem(BEST_GHOST_KEY);
    if (!raw) return null;
    const packed = JSON.parse(raw) as { lap?: number; s?: number[][] };
    if (!packed || !Array.isArray(packed.s) || packed.s.length < 2) return null;
    const samples: GhostPose[] = [];
    for (const a of packed.s) {
      // Ignore a corrupted trace rather than feeding NaN poses into the 3D ghost.
      if (!Array.isArray(a) || a.length < 7 || !a.slice(0, 7).every((v) => typeof v === 'number' && Number.isFinite(v))) return null;
      const pose: GhostPose = {
        t: a[0] / 100,
        x: a[1] / 20,
        y: a[2] / 20,
        z: a[3] / 20,
        yaw: a[4] / 1000,
        pitch: a[5] / 1000,
        roll: a[6] / 1000,
      };
      if (samples.length && pose.t < samples[samples.length - 1].t) return null;
      samples.push(pose);
    }
    const lapTime = (packed.lap ?? 0) / 100;
    if (!Number.isFinite(lapTime) || lapTime <= 0) return null;
    return { lapTime, samples };
  } catch {
    return null;
  }
}

function lerpAngle(a: number, b: number, t: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

export function sampleGhost(trace: GhostTrace, time: number): GhostPose | null {
  const s = trace.samples;
  if (!s.length) return null;
  if (time <= s[0].t) return s[0];
  const last = s[s.length - 1];
  if (time >= last.t) return last;
  let lo = 0;
  let hi = s.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (s[mid].t <= time) lo = mid;
    else hi = mid;
  }
  const a = s[lo];
  const b = s[hi];
  const span = b.t - a.t || 1;
  const f = Math.max(0, Math.min(1, (time - a.t) / span));
  return {
    t: time,
    x: a.x + (b.x - a.x) * f,
    y: a.y + (b.y - a.y) * f,
    z: a.z + (b.z - a.z) * f,
    yaw: lerpAngle(a.yaw, b.yaw, f),
    pitch: a.pitch + (b.pitch - a.pitch) * f,
    roll: a.roll + (b.roll - a.roll) * f,
  };
}

/** Ghost lap time at which the ghost was nearest to (x, z). Used for the live delta. */
export function ghostTimeNear(trace: GhostTrace, x: number, z: number): number {
  let best = Infinity;
  let bestT = 0;
  for (const p of trace.samples) {
    const d = (p.x - x) * (p.x - x) + (p.z - z) * (p.z - z);
    if (d < best) {
      best = d;
      bestT = p.t;
    }
  }
  return bestT;
}
