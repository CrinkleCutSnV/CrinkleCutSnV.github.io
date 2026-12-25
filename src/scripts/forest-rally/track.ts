// Monza F1-inspired dirt rally circuit in a pastel forest.
// Closed Catmull-Rom spline with 2 real dirt crest/ramp jumps, pace notes, and surface queries.

export interface Vec2 { x: number; z: number; }
export interface Vec3 { x: number; y: number; z: number; }

export interface JumpDef {
  id: string;
  name: string;
  u: number;        // normalised spline position [0, 1)
  halfSpan: number; // half-length in u
  height: number;   // peak ramp height in metres
  skew: number;     // >0 means steeper launch face, gentler landing slope
}

export interface PaceNote {
  u: number;        // where the feature begins
  callAt: number;   // u position where co-driver calls it
  code: string;     // short badge, e.g. "6R", "CHIC", "JUMP"
  label: string;    // British rally callout, e.g. "Tight Chicane · Rettifilo"
  dir: 'left' | 'right' | 'chicane-rl' | 'chicane-lr' | 'jump' | 'straight';
  severity: 1 | 2 | 3 | 4 | 5 | 6; // 1 = hairpin/tightest (red), 6 = flat-out (green)
}

export interface TrackSample {
  u: number;
  s: number;        // cumulative arc length in metres
  x: number;
  y: number;
  z: number;
  tx: number;       // unit tangent x
  ty: number;       // tangent slope dy/ds
  tz: number;       // unit tangent z
  rx: number;       // unit right-hand normal x (pointing outward-right of travel)
  rz: number;       // unit right-hand normal z
  jumpFactor: number; // 0..1 when on a jump ramp
}

export interface SurfaceQuery {
  u: number;
  s: number;
  signedLat: number; // + = right of centreline, - = left of centreline
  absLat: number;
  groundY: number;
  slopeY: number;    // dy/ds along track direction
  tx: number;
  tz: number;
  rx: number;
  rz: number;
  cx: number;        // closest centreline x
  cz: number;        // closest centreline z
  onTrack: boolean;
  onVerge: boolean;
  jumpFactor: number;
  sampleIdx: number;
}


export interface Obstacle {
  x: number;
  z: number;
  y: number;
  radius: number;
  kind: 'bale' | 'timber' | 'tree';
}

export interface ChicaneApex {
  name: string;
  u: number;
  /** +1 = right turn (inside is the right/+lat side), -1 = left turn */
  turn: 1 | -1;
}

/** Lateral offset of a point from the local centreline, + = right of travel. */
function latOf(s: TrackSample, x: number, z: number): number {
  return (x - s.x) * s.rx + (z - s.z) * s.rz;
}

export const TRACK_HALF_WIDTH = 6.75; // 13.5 m forest rally stage: wider than the tight 11.8 m cut, narrower than v1
export const VERGE_HALF_WIDTH = 11.4; // open grassy/sandy runoff, about 4.6 m beyond the dirt edge
export const TREE_LINE_HALF_WIDTH = 12.1; // trunks start ~5.3 m beyond the dirt edge
export const FOREST_WALL_HALF_WIDTH = 13.3; // car centre can't pass the tree line
export const INSIDE_CORNER_EXTRA = 3.6; // extra clearance on the inside of bends so the next corner is visible

// Clockwise Monza F1 silhouette in (x, z) where +x is East and -z is North.
// Start/Finish straight runs South->North along the West side (x = -120).
const MONZA_CONTROL_POINTS: Vec2[] = [
  // Start / Finish main straight (heading North, -z)
  { x: -120, z: 165 },
  { x: -120, z: 90 },
  { x: -120, z: 15 },
  { x: -120, z: -42 },

  // Rettifilo Chicane (tight Right then Left) — pushed further sideways so the offset beats the narrower road
  { x: -102, z: -64 },
  { x: -92, z: -84 },
  { x: -106, z: -108 },

  // Curva Grande (fast sweeping Right)
  { x: -96, z: -158 },
  { x: -64, z: -206 },
  { x: -12, z: -234 },
  { x: 46, z: -238 },

  // Variante della Roggia (Left then Right chicane) — pushed further sideways
  { x: 82, z: -238 },
  { x: 102, z: -255 },
  { x: 128, z: -235 },

  // Lesmo 1 (medium Right)
  { x: 168, z: -224 },
  { x: 196, z: -194 },

  // Lesmo 2 (medium Right)
  { x: 192, z: -152 },
  { x: 158, z: -126 },

  // Serraglio straight (fast straight with slight left kink + Jump 1)
  { x: 134, z: -86 },
  { x: 106, z: -32 },
  { x: 82, z: 16 },

  // Variante Ascari (Left - Right - Left) — pushed further sideways
  { x: 68, z: 48 },
  { x: 92, z: 76 },
  { x: 64, z: 106 },
  { x: 76, z: 136 },

  // Back straight (fast straight + Jump 2)
  { x: 70, z: 186 },
  { x: 56, z: 238 },

  // Curva Parabolica (long sweeping Right 180° onto main straight)
  { x: 34, z: 274 },
  { x: -16, z: 296 },
  { x: -76, z: 282 },
  { x: -112, z: 240 },
];

// Two real dirt crest/ramp jumps on the fast straights
export const JUMPS: JumpDef[] = [
  {
    id: 'serraglio-crest',
    name: 'Serraglio Crest',
    u: 0.612,
    halfSpan: 0.012,
    height: 1.4, // ~48% of the old 2.9 m ramp: a punchy rally crest, not a sky-high ramp
    skew: 0.35,
  },
  {
    id: 'back-straight-jump',
    name: 'Parabolica Approach Jump',
    u: 0.812,
    halfSpan: 0.0125,
    height: 1.5, // ~45% of the old 3.3 m ramp
    skew: 0.38,
  },
];

// Classic Colin McRae-style colour-coded pace notes
export const PACE_NOTES: PaceNote[] = [
  { u: 0.135, callAt: 0.07, code: '1R-L', label: 'Tight Chicane · Rettifilo', dir: 'chicane-rl', severity: 1 },
  { u: 0.21, callAt: 0.175, code: '6R', label: '6 Right Long · Curva Grande', dir: 'right', severity: 6 },
  { u: 0.34, callAt: 0.295, code: '2L-R', label: 'Chicane Left-Right · Roggia', dir: 'chicane-lr', severity: 2 },
  { u: 0.425, callAt: 0.385, code: '3R', label: '3 Right · Lesmo 1', dir: 'right', severity: 3 },
  { u: 0.485, callAt: 0.455, code: '3R', label: '3 Right · Lesmo 2', dir: 'right', severity: 3 },
  { u: 0.612, callAt: 0.555, code: 'JUMP', label: 'Crest · Jump!', dir: 'jump', severity: 4 },
  { u: 0.65, callAt: 0.60, code: '4L-R', label: 'Fast Chicane · Ascari', dir: 'chicane-lr', severity: 4 },
  { u: 0.812, callAt: 0.762, code: 'JUMP', label: 'Flat Crest · Jump!', dir: 'jump', severity: 4 },
  { u: 0.855, callAt: 0.815, code: '4R', label: 'Long Right · Parabolica', dir: 'right', severity: 4 },
  { u: 0.96, callAt: 0.93, code: 'FLAT', label: 'Main Straight · Flat Out', dir: 'straight', severity: 6 },
];

function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (
    2 * p1 +
    (-p0 + p2) * t +
    (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
    (-p0 + 3 * p1 - 3 * p2 + p3) * t3
  );
}

function wrapU(u: number): number {
  let r = u % 1;
  if (r < 0) r += 1;
  return r;
}

function signedDeltaU(a: number, b: number): number {
  let d = a - b;
  if (d > 0.5) d -= 1;
  if (d < -0.5) d += 1;
  return d;
}

/** Smooth rolling forest elevation + the 2 dirt jump ramps. */
export function evaluateElevation(u: number): { y: number; jumpFactor: number } {
  const wu = wrapU(u);
  // Gentle natural forest hills (zeroed near start/finish so the grid is level)
  const baseHill =
    0.85 * Math.sin(wu * Math.PI * 2 * 2 - 0.5) +
    0.45 * Math.cos(wu * Math.PI * 2 * 3 + 0.4) -
    0.45 * Math.cos(0.4) +
    0.85 * Math.sin(0.5);
  // Fade gentle hills out cleanly around start line (u = 0)
  const startFade = Math.min(1, Math.abs(signedDeltaU(wu, 0)) / 0.06);
  let y = baseHill * startFade * 0.65;
  let jumpFactor = 0;

  for (const j of JUMPS) {
    const du = signedDeltaU(wu, j.u);
    const norm = du / j.halfSpan; // -1..+1
    if (norm > -1 && norm < 1) {
      // Skewed smooth bump: steeper launch (-1..peak) and slightly longer landing (peak..+1)
      const peak = -j.skew;
      let t: number;
      if (norm < peak) {
        t = (norm + 1) / (peak + 1); // 0..1 rising
      } else {
        t = 1 - (norm - peak) / (1 - peak); // 1..0 falling
      }
      // Raised cosine / smoothstep^2 for crisp ramp lip without jagged polygon edges
      const bump = 0.5 - 0.5 * Math.cos(Math.PI * Math.max(0, Math.min(1, t)));
      const shaped = bump * bump * (3 - 2 * bump);
      y += j.height * shaped;
      jumpFactor = Math.max(jumpFactor, shaped);
    }
  }

  return { y, jumpFactor };
}

export class RallyTrack {
  readonly samples: TrackSample[];
  readonly totalLength: number;
  readonly bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  readonly jumps = JUMPS;
  readonly paceNotes = PACE_NOTES;
  readonly obstacles: Obstacle[] = [];
  readonly trees: Obstacle[] = [];
  readonly apexes: ChicaneApex[] = [];

  constructor(sampleCount = 480) {
    const pts = MONZA_CONTROL_POINTS;
    const n = pts.length;
    const raw: { u: number; x: number; y: number; z: number; jumpFactor: number }[] = [];

    for (let i = 0; i < sampleCount; i++) {
      const u = i / sampleCount;
      const scaled = u * n;
      const idx = Math.floor(scaled) % n;
      const t = scaled - Math.floor(scaled);
      const p0 = pts[(idx - 1 + n) % n];
      const p1 = pts[idx];
      const p2 = pts[(idx + 1) % n];
      const p3 = pts[(idx + 2) % n];
      const x = catmullRom(p0.x, p1.x, p2.x, p3.x, t);
      const z = catmullRom(p0.z, p1.z, p2.z, p3.z, t);
      const { y, jumpFactor } = evaluateElevation(u);
      raw.push({ u, x, y, z, jumpFactor });
    }

    // Arc length & tangents
    const samples: TrackSample[] = [];
    let cumS = 0;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;

    for (let i = 0; i < sampleCount; i++) {
      const prev = raw[(i - 1 + sampleCount) % sampleCount];
      const cur = raw[i];
      const next = raw[(i + 1) % sampleCount];

      if (i > 0) {
        const dx = cur.x - prev.x;
        const dz = cur.z - prev.z;
        cumS += Math.hypot(dx, dz);
      }

      const dtx = next.x - prev.x;
      const dty = next.y - prev.y;
      const dtz = next.z - prev.z;
      const horizLen = Math.hypot(dtx, dtz) || 1;
      const tx = dtx / horizLen;
      const tz = dtz / horizLen;
      const ty = dty / horizLen;

      // Right-hand normal in XZ plane: if heading is (tx, tz), right is (-tz, tx)
      // Check: heading North (0, -1) => right is (1, 0) East. Correct!
      const rx = -tz;
      const rz = tx;

      if (cur.x < minX) minX = cur.x;
      if (cur.x > maxX) maxX = cur.x;
      if (cur.z < minZ) minZ = cur.z;
      if (cur.z > maxZ) maxZ = cur.z;

      samples.push({
        u: cur.u,
        s: cumS,
        x: cur.x,
        y: cur.y,
        z: cur.z,
        tx,
        ty,
        tz,
        rx,
        rz,
        jumpFactor: cur.jumpFactor,
      });
    }

    const last = raw[sampleCount - 1];
    const first = raw[0];
    this.totalLength = cumS + Math.hypot(first.x - last.x, first.z - last.z);
    this.samples = samples;
    this.bounds = { minX, maxX, minZ, maxZ };
    this.buildBarriersAndTrees();
  }

  /** Signed curvature: + = turning right, - = turning left. */
  curvatureAt(i: number): number {
    const n = this.samples.length;
    const prev = this.samples[(i - 1 + n) % n];
    const next = this.samples[(i + 1) % n];
    const h0 = Math.atan2(prev.tx, -prev.tz);
    const h1 = Math.atan2(next.tx, -next.tz);
    let d = h1 - h0;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    const ds = Math.hypot(next.x - prev.x, next.z - prev.z) || 1;
    return d / ds;
  }

  private buildBarriersAndTrees(): void {
    const n = this.samples.length;
    const zones: { name: string; u0: number; u1: number }[] = [
      { name: 'Rettifilo', u0: 0.08, u1: 0.19 },
      { name: 'Roggia', u0: 0.33, u1: 0.41 },
      { name: 'Lesmo 2', u0: 0.49, u1: 0.535 },
      { name: 'Ascari', u0: 0.64, u1: 0.77 },
    ];

    for (const zone of zones) {
      // Find local curvature peaks (apexes) inside the chicane, alternating direction.
      const peaks: { i: number; k: number }[] = [];
      for (let i = 0; i < n; i++) {
        const u = this.samples[i].u;
        if (u < zone.u0 || u > zone.u1) continue;
        const k = this.curvatureAt(i);
        const kp = this.curvatureAt((i - 1 + n) % n);
        const kn = this.curvatureAt((i + 1) % n);
        if (Math.abs(k) > 0.035 && Math.abs(k) >= Math.abs(kp) && Math.abs(k) >= Math.abs(kn)) {
          const prev = peaks[peaks.length - 1];
          if (prev && Math.sign(prev.k) === Math.sign(k) && Math.abs(i - prev.i) < 18) {
            if (Math.abs(k) > Math.abs(prev.k)) peaks[peaks.length - 1] = { i, k };
          } else {
            peaks.push({ i, k });
          }
        }
      }
      for (const pk of peaks) {
        const turn: 1 | -1 = pk.k > 0 ? 1 : -1;
        const s = this.samples[pk.i];
        this.apexes.push({ name: zone.name, u: s.u, turn });
        // Inside apex: a short wall of hay bales just off the road edge, blocking the cut.
        const inside = turn; // +lat is right, and right turn's inside is right
        for (let b = -2; b <= 2; b++) {
          const sb = this.samples[(pk.i + b * 2 + n) % n];
          const lat = inside * (TRACK_HALF_WIDTH + 1.55 + Math.abs(b) * 0.15);
          this.obstacles.push({
            x: sb.x + sb.rx * lat,
            z: sb.z + sb.rz * lat,
            y: sb.y,
            radius: 1.15,
            kind: 'bale',
          });
        }
        // Second row further inside so a committed straight-line cut still hits something solid.
        for (let b = -1; b <= 1; b++) {
          const sb = this.samples[(pk.i + b * 3 + n) % n];
          const lat = inside * (TRACK_HALF_WIDTH + 3.6);
          this.obstacles.push({
            x: sb.x + sb.rx * lat,
            z: sb.z + sb.rz * lat,
            y: sb.y,
            radius: 1.2,
            kind: b === 0 ? 'timber' : 'bale',
          });
        }
        // No solid timber on the outside: a small mistake should run onto the open runoff.
      }
    }


    // Lesmo 1 is a gentle right-hander: its curvature peak is below the chicane threshold,
    // and the earlier kink is a left. Place the inside bales on the right at the real apex.
    {
      const lesmoU = 0.45;
      let best = 0;
      let bestD = Infinity;
      for (let i = 0; i < n; i++) {
        const d = Math.abs(this.samples[i].u - lesmoU);
        if (d < bestD) { bestD = d; best = i; }
      }
      const turn: 1 | -1 = 1;
      const s0 = this.samples[best];
      this.apexes.push({ name: 'Lesmo 1', u: s0.u, turn });
      const inside = turn;
      for (let b = -2; b <= 2; b++) {
        const sb = this.samples[(best + b * 2 + n) % n];
        const lat = inside * (TRACK_HALF_WIDTH + 1.55 + Math.abs(b) * 0.15);
        this.obstacles.push({
          x: sb.x + sb.rx * lat,
          z: sb.z + sb.rz * lat,
          y: sb.y,
          radius: 1.15,
          kind: 'bale',
        });
      }
      for (let b = -1; b <= 1; b++) {
        const sb = this.samples[(best + b * 3 + n) % n];
        const lat = inside * (TRACK_HALF_WIDTH + 3.6);
        this.obstacles.push({
          x: sb.x + sb.rx * lat,
          z: sb.z + sb.rz * lat,
          y: sb.y,
          radius: 1.2,
          kind: b === 0 ? 'timber' : 'bale',
        });
      }
    }

    // Dense tree trunks just beyond the narrow verge, both sides, all the way round.
    // Extra trees hug the chicanes, Lesmos and the outside of Curva Grande & Parabolica.
    const tightZones: [number, number][] = [
      [0.08, 0.19], [0.20, 0.31], [0.33, 0.41], [0.42, 0.54], [0.64, 0.77], [0.84, 0.98],
    ];
    const inTight = (u: number) => tightZones.some(([a, b]) => u >= a && u <= b);

    for (let i = 0; i < n; i++) {
      const s = this.samples[i];
      const dense = inTight(s.u);
      const stride = dense ? 1 : 2;
      if (i % stride !== 0) continue;
      for (const side of [-1, 1]) {
        const k = this.curvatureAt(i);
        const inside = k > 0.008 ? 1 : k < -0.008 ? -1 : 0;
        const extra = side === inside ? INSIDE_CORNER_EXTRA : 0;
        const lat = side * (TREE_LINE_HALF_WIDTH + extra + 0.45 + ((i * 7 + side) % 5) * 0.22);
        const x = s.x + s.rx * lat;
        const z = s.z + s.rz * lat;
        if (this.distanceToCentreline(x, z) < TREE_LINE_HALF_WIDTH + extra - 0.2) continue;
        // Don't plant a tree on top of a chicane bale.
        if (this.obstacles.some((o) => Math.hypot(o.x - x, o.z - z) < 2.2)) continue;
        this.trees.push({ x, z, y: s.y * 0.4, radius: 0.55, kind: 'tree' });
      }
      // Second rank of trunks just behind the edge line, so the forest reads as solid.
      if (i % 2 === 0) {
        for (const side of [-1, 1]) {
          const k2 = this.curvatureAt(i);
          const inside2 = k2 > 0.008 ? 1 : k2 < -0.008 ? -1 : 0;
          const extra2 = side === inside2 ? INSIDE_CORNER_EXTRA : 0;
          const lat = side * (TREE_LINE_HALF_WIDTH + extra2 + 3.4 + (i % 3) * 0.45);
          const x = s.x + s.rx * lat;
          const z = s.z + s.rz * lat;
          if (this.distanceToCentreline(x, z) < TREE_LINE_HALF_WIDTH + extra2 + 1.8) continue;
          this.trees.push({ x, z, y: 0, radius: 0.6, kind: 'tree' });
        }
      }
    }
  }

  /** Nearest solid obstacle or tree trunk overlapping a circle of radius carR at (x, z). */
  hitObstacle(x: number, z: number, carR: number): { obstacle: Obstacle; nx: number; nz: number; overlap: number } | null {
    let best: { obstacle: Obstacle; nx: number; nz: number; overlap: number } | null = null;
    const consider = (o: Obstacle) => {
      const dx = x - o.x;
      const dz = z - o.z;
      const d = Math.hypot(dx, dz);
      const minD = o.radius + carR;
      if (d < minD && d > 1e-4) {
        const overlap = minD - d;
        if (!best || overlap > best.overlap) best = { obstacle: o, nx: dx / d, nz: dz / d, overlap };
      }
    };
    for (const o of this.obstacles) consider(o);
    for (const o of this.trees) consider(o);
    return best;
  }

  /** Sample smoothly at normalised u in [0, 1). */
  sampleAtU(u: number): TrackSample {
    const wu = wrapU(u);
    const n = this.samples.length;
    const f = wu * n;
    const i0 = Math.floor(f) % n;
    const i1 = (i0 + 1) % n;
    const t = f - Math.floor(f);
    const a = this.samples[i0];
    const b = this.samples[i1];
    const tx = a.tx + (b.tx - a.tx) * t;
    const tz = a.tz + (b.tz - a.tz) * t;
    const hLen = Math.hypot(tx, tz) || 1;
    const ntx = tx / hLen;
    const ntz = tz / hLen;
    return {
      u: wu,
      s: a.s + (b.s - a.s) * t,
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      z: a.z + (b.z - a.z) * t,
      tx: ntx,
      ty: a.ty + (b.ty - a.ty) * t,
      tz: ntz,
      rx: -ntz,
      rz: ntx,
      jumpFactor: a.jumpFactor + (b.jumpFactor - a.jumpFactor) * t,
    };
  }

  /** Find closest point on the track spline to (x, z). Optional hintIdx speeds up per-frame lookup. */
  querySurface(x: number, z: number, hintIdx?: number): SurfaceQuery {
    const n = this.samples.length;
    let bestIdx = 0;
    let bestDistSq = Infinity;

    if (hintIdx !== undefined && hintIdx >= 0 && hintIdx < n) {
      const window = 32;
      for (let off = -window; off <= window; off++) {
        const i = (hintIdx + off + n) % n;
        const s = this.samples[i];
        const dx = x - s.x;
        const dz = z - s.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestDistSq) {
          bestDistSq = d2;
          bestIdx = i;
        }
      }
      // Fallback to full scan if far from hint (e.g. after teleport/reset)
      if (bestDistSq > 45 * 45) {
        for (let i = 0; i < n; i++) {
          const s = this.samples[i];
          const dx = x - s.x;
          const dz = z - s.z;
          const d2 = dx * dx + dz * dz;
          if (d2 < bestDistSq) {
            bestDistSq = d2;
            bestIdx = i;
          }
        }
      }
    } else {
      for (let i = 0; i < n; i++) {
        const s = this.samples[i];
        const dx = x - s.x;
        const dz = z - s.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestDistSq) {
          bestDistSq = d2;
          bestIdx = i;
        }
      }
    }

    // Refine along segment between prev/next for smooth elevation & tangent
    const sCur = this.samples[bestIdx];
    const sNext = this.samples[(bestIdx + 1) % n];
    const sPrev = this.samples[(bestIdx - 1 + n) % n];

    const vx = x - sCur.x;
    const vz = z - sCur.z;
    const segNextX = sNext.x - sCur.x;
    const segNextZ = sNext.z - sCur.z;
    const segNextLenSq = segNextX * segNextX + segNextZ * segNextZ || 1;
    const projNext = (vx * segNextX + vz * segNextZ) / segNextLenSq;

    let sample: TrackSample;
    if (projNext >= 0) {
      const t = Math.min(1, projNext);
      sample = this.sampleAtU((bestIdx + t) / n);
    } else {
      const segPrevX = sCur.x - sPrev.x;
      const segPrevZ = sCur.z - sPrev.z;
      const segPrevLenSq = segPrevX * segPrevX + segPrevZ * segPrevZ || 1;
      const projPrev = ((x - sPrev.x) * segPrevX + (z - sPrev.z) * segPrevZ) / segPrevLenSq;
      const t = Math.max(0, Math.min(1, projPrev));
      sample = this.sampleAtU(((bestIdx - 1 + n) % n + t) / n);
    }

    const dx = x - sample.x;
    const dz = z - sample.z;
    const signedLat = dx * sample.rx + dz * sample.rz;
    const absLat = Math.abs(signedLat);

    // Subtle camber/crown outside the road so verges sit smoothly into the forest floor
    let groundY = sample.y;
    if (absLat > TRACK_HALF_WIDTH) {
      const vergeT = Math.min(1, (absLat - TRACK_HALF_WIDTH) / (FOREST_WALL_HALF_WIDTH - TRACK_HALF_WIDTH));
      groundY = sample.y * (1 - vergeT * 0.55) - vergeT * 0.18;
    }

    return {
      u: sample.u,
      s: sample.s,
      signedLat,
      absLat,
      groundY,
      slopeY: sample.ty,
      tx: sample.tx,
      tz: sample.tz,
      rx: sample.rx,
      rz: sample.rz,
      cx: sample.x,
      cz: sample.z,
      onTrack: absLat <= TRACK_HALF_WIDTH,
      onVerge: absLat > TRACK_HALF_WIDTH && absLat <= VERGE_HALF_WIDTH,
      jumpFactor: sample.jumpFactor,
      sampleIdx: bestIdx,
    };
  }

  /** Minimum horizontal distance from (x, z) to track centreline (used to keep trees off the road). */
  distanceToCentreline(x: number, z: number): number {
    let minD2 = Infinity;
    for (let i = 0; i < this.samples.length; i += 2) {
      const s = this.samples[i];
      const dx = x - s.x;
      const dz = z - s.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < minD2) minD2 = d2;
    }
    return Math.sqrt(minD2);
  }

  /**
   * Active Colin McRae co-driver pace note.
   * Calls the next corner about 120 m ahead at low speed, stretching to ~160 m when fast.
   * Before that window, keep showing the feature the car is currently on.
   */
  activePaceNote(u: number, speedMs = 28): PaceNote {
    const wu = wrapU(u);
    const speedT = Math.max(0, Math.min(1, (Math.abs(speedMs) - 12) / 32));
    const lookaheadM = 120 + speedT * 40;
    const lookaheadU = lookaheadM / Math.max(1, this.totalLength);

    let next: PaceNote | null = null;
    let nextAhead = Infinity;
    let current = this.paceNotes[this.paceNotes.length - 1];
    let currentBehind = Infinity;

    for (const note of this.paceNotes) {
      let ahead = note.u - wu;
      if (ahead < -0.5) ahead += 1;
      if (ahead > 0.5) ahead -= 1;
      if (ahead >= -0.012 && ahead < nextAhead) {
        nextAhead = ahead;
        next = note;
      }
      if (ahead < -0.012) {
        const behind = -ahead;
        if (behind < currentBehind) {
          currentBehind = behind;
          current = note;
        }
      }
    }

    if (next && nextAhead <= lookaheadU) return next;
    return current;
  }
}
