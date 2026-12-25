// Three.js neutral pastel forest rally world, Monza dirt track ribbon, 2 jump ramps,
// start/finish rally gantry, corner chevrons, instanced pastel pines & birches,
// 90s boxy rally car, gravel dust puffs, and chase/bonnet cameras.

import * as THREE from 'three';
import {
  JUMPS,
  RallyTrack,
  TRACK_HALF_WIDTH,
  VERGE_HALF_WIDTH,
  TREE_LINE_HALF_WIDTH,
} from './track';
import type { CarState } from './physics';

export type CameraMode = 'chase' | 'bonnet';

interface DustParticle {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  scale: number;
}

// Neutral pastel palette (soft, calm, daylight forest)
const PALETTE = {
  sky: 0xe6eef2,
  fog: 0xe4ecee,
  ground: 0xc9d4be,
  dirtMain: new THREE.Color(0xc8a78b),
  dirtRut: new THREE.Color(0xb18f73),
  dirtJump: new THREE.Color(0xd7ab7c),
  verge: new THREE.Color(0xd7c7af),
  carBody: 0x7c98b3,
  carStripe: 0xf3df9e,
  carGlass: 0x3b4856,
  carWheel: 0xf5efe6,
  carTyre: 0x3a3d4a,
  brakeOff: 0xa45c5c,
  brakeOn: 0xff5e57,
  dust: 0xe7d9c4,
  trunkPine: 0x8f7a68,
  trunkBirch: 0xebe4d8,
  pines: [0x8da88e, 0x9cb08c, 0x7b967f, 0xa8ba9a],
  birchLeaves: [0xcad6a6, 0xd9d89c, 0xb6c79c],
  boulder: 0xbab7ae,
  gantryWood: 0x9d8671,
  gantryBanner: 0xf7f2e8,
  chevronCoral: 0xd97d6c,
  chevronCream: 0xf7f2e8,
  jumpOchre: 0xe2a85f,
};

// Deterministic PRNG so the forest layout is reproducible and clean
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class RallyScene {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  cameraMode: CameraMode = 'chase';

  private carGroup: THREE.Group;
  private carKind: 'awd' | 'hatch' = 'awd';
  private awdModel!: ReturnType<RallyScene['buildRallyCar']>;
  private hatchModel!: ReturnType<RallyScene['buildHatchCar']>;
  private ghostGroup: THREE.Group | null = null;
  private ghostBody: THREE.Object3D | null = null;
  private carBodyGroup: THREE.Group;
  private frontLeftPivot: THREE.Group;
  private frontRightPivot: THREE.Group;
  private wheelMeshes: THREE.Object3D[] = [];
  private brakeMat: THREE.MeshStandardMaterial;

  private dustPool: DustParticle[] = [];
  private dustCursor = 0;
  private dustEmitAccum = 0;

  private camPos = new THREE.Vector3();
  private camLook = new THREE.Vector3();
  private camInit = false;

  constructor(private container: HTMLElement, private track: RallyTrack) {
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true, // ensures reliable screenshots & canvas pixel verification
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(container.clientWidth || 390, container.clientHeight || 520, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(PALETTE.sky);
    this.scene.fog = new THREE.Fog(PALETTE.fog, 210, 620);

    const aspect = (container.clientWidth || 390) / Math.max(1, container.clientHeight || 520);
    this.camera = new THREE.PerspectiveCamera(64, aspect, 0.3, 720);

    // Soft pastel lighting
    const hemi = new THREE.HemisphereLight(0xf6f9fc, 0xb8c1a8, 1.05);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfff5e4, 1.15);
    sun.position.set(120, 180, -90);
    this.scene.add(sun);

    const fill = new THREE.DirectionalLight(0xd9e8f5, 0.35);
    fill.position.set(-100, 60, 120);
    this.scene.add(fill);

    // Build world
    this.buildForestFloor();
    this.buildTrackRibbon();
    this.buildStartGantry();
    this.buildJumpMarkers();
    this.buildCornerChevrons();
    this.buildBrakingBoards();
    this.buildInstancedForest();
    this.buildChicaneBarriers();

    // Build car
    const built = this.buildRallyCar();
    this.awdModel = built;
    this.hatchModel = this.buildHatchCar();
    this.hatchModel.root.visible = false;
    // Both models live under one container so hiding the AWD body never hides the Hatch.
    this.carGroup = new THREE.Group();
    this.carGroup.add(built.root, this.hatchModel.root);
    this.carBodyGroup = built.body;
    this.frontLeftPivot = built.flPivot;
    this.frontRightPivot = built.frPivot;
    this.wheelMeshes = built.wheels;
    this.brakeMat = built.brakeMat;
    this.scene.add(this.carGroup);
    this.buildGhostCar();

    // Build dust particle pool
    this.buildDustPool();
  }

  private buildForestFloor(): void {
    const geo = new THREE.PlaneGeometry(1100, 1100, 1, 1);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshLambertMaterial({ color: PALETTE.ground });
    const floor = new THREE.Mesh(geo, mat);
    floor.position.set(25, -0.65, 25);
    this.scene.add(floor);
  }

  private buildTrackRibbon(): void {
    // Cross-section across track width: outer-left verge -> left edge -> left rut -> centre -> right rut -> right edge -> outer-right verge
    const profile = [
      { lat: -TREE_LINE_HALF_WIDTH - 2.2, yOff: -0.46, col: new THREE.Color(PALETTE.ground) },
      { lat: -VERGE_HALF_WIDTH, yOff: -0.12, col: PALETTE.verge },
      { lat: -TRACK_HALF_WIDTH, yOff: 0.0, col: PALETTE.dirtMain },
      { lat: -3.2, yOff: 0.02, col: PALETTE.dirtRut },
      { lat: 0.0, yOff: 0.05, col: PALETTE.dirtMain },
      { lat: 3.2, yOff: 0.02, col: PALETTE.dirtRut },
      { lat: TRACK_HALF_WIDTH, yOff: 0.0, col: PALETTE.dirtMain },
      { lat: VERGE_HALF_WIDTH, yOff: -0.12, col: PALETTE.verge },
      { lat: TREE_LINE_HALF_WIDTH + 2.2, yOff: -0.46, col: new THREE.Color(PALETTE.ground) },
    ];

    const samples = this.track.samples;
    const n = samples.length;
    const cols = profile.length;
    const positions: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];
    const tmpCol = new THREE.Color();

    for (let i = 0; i <= n; i++) {
      const s = samples[i % n];
      // Subtle warm dirt variation along the track
      const grain = 0.96 + 0.04 * Math.sin(i * 1.7) * Math.cos(i * 0.7);
      for (let j = 0; j < cols; j++) {
        const p = profile[j];
        const px = s.x + s.rx * p.lat;
        const pz = s.z + s.rz * p.lat;
        // Fade ramp height smoothly out on the outer verge
        const isOuter = Math.abs(p.lat) > TRACK_HALF_WIDTH;
        const py = (isOuter ? s.y * 0.45 : s.y) + p.yOff;
        positions.push(px, py, pz);

        tmpCol.copy(p.col);
        if (!isOuter && s.jumpFactor > 0.05) {
          tmpCol.lerp(PALETTE.dirtJump, s.jumpFactor * 0.65);
        }
        tmpCol.multiplyScalar(grain);
        colors.push(tmpCol.r, tmpCol.g, tmpCol.b);
      }
    }

    for (let i = 0; i < n; i++) {
      const rowA = i * cols;
      const rowB = (i + 1) * cols;
      for (let j = 0; j < cols - 1; j++) {
        const a = rowA + j;
        const b = rowA + j + 1;
        const c = rowB + j;
        const d = rowB + j + 1;
        indices.push(a, b, c, b, d, c);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();

    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const mesh = new THREE.Mesh(geo, mat);
    this.scene.add(mesh);

    // Subtle start/finish chequered line painted onto the dirt at u = 0
    const s0 = this.track.sampleAtU(0.0);
    const lineGroup = new THREE.Group();
    const sqCount = 10;
    const sqW = (TRACK_HALF_WIDTH * 1.9) / sqCount;
    const sqGeo = new THREE.PlaneGeometry(sqW, 1.4);
    sqGeo.rotateX(-Math.PI / 2);
    const matLight = new THREE.MeshBasicMaterial({ color: 0xf7f2e8 });
    const matDark = new THREE.MeshBasicMaterial({ color: 0x5d574f });
    for (let k = 0; k < sqCount; k++) {
      for (let row = 0; row < 2; row++) {
        const sq = new THREE.Mesh(sqGeo, (k + row) % 2 === 0 ? matLight : matDark);
        sq.position.set(-TRACK_HALF_WIDTH * 0.95 + (k + 0.5) * sqW, 0.12, (row - 0.5) * 1.4);
        lineGroup.add(sq);
      }
    }
    lineGroup.position.set(s0.x, s0.y, s0.z);
    lineGroup.rotation.y = Math.atan2(-s0.tx, -s0.tz);
    this.scene.add(lineGroup);
  }

  private buildStartGantry(): void {
    const s = this.track.sampleAtU(0.0);
    const group = new THREE.Group();
    const span = TRACK_HALF_WIDTH * 2 + 3.2;

    const postGeo = new THREE.BoxGeometry(0.75, 7.2, 0.75);
    const postMat = new THREE.MeshLambertMaterial({ color: PALETTE.gantryWood });
    const leftPost = new THREE.Mesh(postGeo, postMat);
    leftPost.position.set(-span / 2, 3.6, 0);
    const rightPost = new THREE.Mesh(postGeo, postMat);
    rightPost.position.set(span / 2, 3.6, 0);
    group.add(leftPost, rightPost);

    // Banner beam with canvas texture ("FOREST RALLY · MONZA DIRT")
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 96;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#f7f2e8';
      ctx.fillRect(0, 0, 512, 96);
      // Pastel coral trim bars
      ctx.fillStyle = '#d97d6c';
      ctx.fillRect(0, 0, 512, 12);
      ctx.fillRect(0, 84, 512, 12);
      // Chequered ends
      for (let r = 0; r < 4; r++) {
        for (let c = 0; c < 3; c++) {
          ctx.fillStyle = (r + c) % 2 === 0 ? '#4d5159' : '#f7f2e8';
          ctx.fillRect(c * 18, 12 + r * 18, 18, 18);
          ctx.fillRect(512 - (c + 1) * 18, 12 + r * 18, 18, 18);
        }
      }
      ctx.fillStyle = '#36414d';
      ctx.font = 'bold 34px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('FOREST RALLY · MONZA', 256, 50);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const bannerGeo = new THREE.BoxGeometry(span + 0.8, 1.8, 0.45);
    const bannerMat = new THREE.MeshLambertMaterial({ map: tex });
    const banner = new THREE.Mesh(bannerGeo, bannerMat);
    banner.position.set(0, 6.4, 0);
    group.add(banner);

    group.position.set(s.x, s.y, s.z);
    group.rotation.y = Math.atan2(-s.tx, -s.tz);
    this.scene.add(group);
  }

  private buildJumpMarkers(): void {
    // Place unmistakable pastel ochre/coral jump boards & kerb chevrons before each dirt jump
    const signCanvas = document.createElement('canvas');
    signCanvas.width = 128;
    signCanvas.height = 128;
    const ctx = signCanvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#f4dfb8';
      ctx.fillRect(0, 0, 128, 128);
      ctx.strokeStyle = '#d97d6c';
      ctx.lineWidth = 10;
      ctx.strokeRect(5, 5, 118, 118);
      // Upward double chevron
      ctx.strokeStyle = '#36414d';
      ctx.lineWidth = 12;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(28, 66);
      ctx.lineTo(64, 30);
      ctx.lineTo(100, 66);
      ctx.moveTo(28, 98);
      ctx.lineTo(64, 62);
      ctx.lineTo(100, 98);
      ctx.stroke();
    }
    const signTex = new THREE.CanvasTexture(signCanvas);
    signTex.colorSpace = THREE.SRGBColorSpace;
    const signMat = new THREE.MeshLambertMaterial({ map: signTex });
    const postMat = new THREE.MeshLambertMaterial({ color: PALETTE.gantryWood });
    const kerbMat = new THREE.MeshLambertMaterial({ color: PALETTE.jumpOchre });

    for (const j of JUMPS) {
      // Approach warning boards on both sides just before the ramp
      const approach = this.track.sampleAtU(j.u - j.halfSpan * 1.15);
      const yaw = Math.atan2(-approach.tx, -approach.tz);
      for (const side of [-1, 1]) {
        const g = new THREE.Group();
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.22, 3.0, 0.22), postMat);
        post.position.y = 1.5;
        const board = new THREE.Mesh(new THREE.BoxGeometry(1.7, 1.7, 0.16), signMat);
        board.position.y = 2.6;
        g.add(post, board);
        const offset = TRACK_HALF_WIDTH + 1.8;
        g.position.set(
          approach.x + approach.rx * side * offset,
          approach.y,
          approach.z + approach.rz * side * offset
        );
        g.rotation.y = yaw;
        this.scene.add(g);
      }

      // Painted timber/ochre edge markers along the launch crest
      for (let step = -2; step <= 1; step++) {
        const sp = this.track.sampleAtU(j.u + step * j.halfSpan * 0.35);
        const syaw = Math.atan2(-sp.tx, -sp.tz);
        for (const side of [-1, 1]) {
          const marker = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.55, 2.2), kerbMat);
          marker.position.set(
            sp.x + sp.rx * side * (TRACK_HALF_WIDTH + 0.25),
            sp.y + 0.25,
            sp.z + sp.rz * side * (TRACK_HALF_WIDTH + 0.25)
          );
          marker.rotation.y = syaw;
          this.scene.add(marker);
        }
      }
    }
  }

  private buildCornerChevrons(): void {
    // Classic pastel rally chevron boards on the outside of key Monza corners
    const makeChevronTex = (pointRight: boolean) => {
      const c = document.createElement('canvas');
      c.width = 256;
      c.height = 96;
      const ctx = c.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#fffdf6';
        ctx.fillRect(0, 0, 256, 96);
        ctx.fillStyle = '#e23b32';
        for (let i = 0; i < 3; i++) {
          const x = 24 + i * 76;
          ctx.beginPath();
          if (pointRight) {
            ctx.moveTo(x, 12);
            ctx.lineTo(x + 36, 12);
            ctx.lineTo(x + 62, 48);
            ctx.lineTo(x + 36, 84);
            ctx.lineTo(x, 84);
            ctx.lineTo(x + 26, 48);
          } else {
            ctx.moveTo(x + 62, 12);
            ctx.lineTo(x + 26, 12);
            ctx.lineTo(x, 48);
            ctx.lineTo(x + 26, 84);
            ctx.lineTo(x + 62, 84);
            ctx.lineTo(x + 36, 48);
          }
          ctx.closePath();
          ctx.fill();
        }
      }
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      return tex;
    };

    const matRight = new THREE.MeshBasicMaterial({ map: makeChevronTex(true) });
    const matLeft = new THREE.MeshBasicMaterial({ map: makeChevronTex(false) });
    const postMat = new THREE.MeshLambertMaterial({ color: PALETTE.gantryWood });

    const placements: { u: number; side: -1 | 1; right: boolean }[] = [
      { u: 0.135, side: -1, right: true },  // Rettifilo entry
      { u: 0.21, side: -1, right: true },   // Curva Grande
      { u: 0.26, side: -1, right: true },   // Curva Grande mid
      { u: 0.34, side: 1, right: false },   // Roggia entry
      { u: 0.425, side: -1, right: true },  // Lesmo 1
      { u: 0.485, side: -1, right: true },  // Lesmo 2
      { u: 0.65, side: 1, right: false },   // Ascari entry
      { u: 0.855, side: -1, right: true },  // Parabolica entry
      { u: 0.895, side: -1, right: true },  // Parabolica apex
      { u: 0.93, side: -1, right: true },   // Parabolica exit
    ];

    for (const p of placements) {
      const s = this.track.sampleAtU(p.u);
      const g = new THREE.Group();
      const postL = new THREE.Mesh(new THREE.BoxGeometry(0.22, 3.3, 0.22), postMat);
      postL.position.set(-1.85, 1.65, 0);
      const postR = new THREE.Mesh(new THREE.BoxGeometry(0.22, 3.3, 0.22), postMat);
      postR.position.set(1.85, 1.65, 0);
      const board = new THREE.Mesh(new THREE.BoxGeometry(5.2, 2.05, 0.16), p.right ? matRight : matLeft);
      board.position.y = 2.85;
      g.add(postL, postR, board);

      const lat = TRACK_HALF_WIDTH + 3.3;
      g.position.set(s.x + s.rx * p.side * lat, s.y, s.z + s.rz * p.side * lat);
      g.rotation.y = Math.atan2(-s.tx, -s.tz) + (p.side < 0 ? -0.25 : 0.25);
      this.scene.add(g);
    }
  }

  private buildBrakingBoards(): void {
    // 100 m and 50 m braking marker boards on the approach to the heavy braking corners.
    const corners: { name: string; u: number }[] = [
      { name: 'Rettifilo', u: 0.135 },
      { name: 'Roggia', u: 0.34 },
      { name: 'Lesmo 1', u: 0.425 },
      { name: 'Ascari', u: 0.65 },
      { name: 'Parabolica', u: 0.855 },
    ];
    const makeTex = (label: string, bg: string) => {
      const c = document.createElement('canvas');
      c.width = 128;
      c.height = 160;
      const ctx = c.getContext('2d');
      if (ctx) {
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, 128, 160);
        ctx.strokeStyle = '#2c333a';
        ctx.lineWidth = 8;
        ctx.strokeRect(6, 6, 116, 148);
        ctx.fillStyle = '#1d242b';
        ctx.font = 'bold 62px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, 64, 78);
        ctx.font = 'bold 22px sans-serif';
        ctx.fillText('m', 64, 124);
      }
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      return tex;
    };
    const mats: Record<string, THREE.MeshBasicMaterial> = {
      '100': new THREE.MeshBasicMaterial({ map: makeTex('100', '#fff6d8') }),
      '50': new THREE.MeshBasicMaterial({ map: makeTex('50', '#ffd27a') }),
    };
    const postMat = new THREE.MeshLambertMaterial({ color: PALETTE.gantryWood });
    const len = this.track.totalLength;

    for (const corner of corners) {
      for (const dist of [100, 50]) {
        const u = corner.u - dist / len;
        const s = this.track.sampleAtU(u);
        for (const side of [-1, 1] as const) {
          const g = new THREE.Group();
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.16, 2.5, 0.16), postMat);
          post.position.y = 1.25;
          const board = new THREE.Mesh(new THREE.BoxGeometry(1.7, 2.05, 0.12), mats[String(dist)]);
          board.position.y = 2.45;
          g.add(post, board);
          const lat = side * (TRACK_HALF_WIDTH + 1.15);
          g.position.set(s.x + s.rx * lat, s.y, s.z + s.rz * lat);
          g.rotation.y = Math.atan2(-s.tx, -s.tz);
          g.userData.brakingBoard = dist;
          this.scene.add(g);
        }
      }
    }
  }

  private buildInstancedForest(): void {
    const rng = mulberry32(19980928); // Colin McRae Rally 1998 seed!
    const pineTransforms: { x: number; z: number; scale: number; rot: number; colIdx: number }[] = [];
    const birchTransforms: { x: number; z: number; scale: number; rot: number; colIdx: number }[] = [];
    const boulderTransforms: { x: number; z: number; sx: number; sy: number; sz: number; rot: number }[] = [];

    const { minX, maxX, minZ, maxZ } = this.track.bounds;
    const pad = 110;

    // 1) Dense roadside forest right up to the narrow verge / tree line
    for (const tree of this.track.trees) {
      if (rng() < 0.74) {
        pineTransforms.push({
          x: tree.x,
          z: tree.z,
          scale: 0.9 + rng() * 0.7,
          rot: rng() * Math.PI * 2,
          colIdx: Math.floor(rng() * PALETTE.pines.length),
        });
      } else {
        birchTransforms.push({
          x: tree.x,
          z: tree.z,
          scale: 0.85 + rng() * 0.55,
          rot: rng() * Math.PI * 2,
          colIdx: Math.floor(rng() * PALETTE.birchLeaves.length),
        });
      }
    }

    // Extra scattered trees a little further back, still close to the stage
    for (let i = 0; i < this.track.samples.length; i += 2) {
      const s = this.track.samples[i];
      for (const side of [-1, 1]) {
        const dist = TREE_LINE_HALF_WIDTH + 5.5 + rng() * 16;
        const tx = s.x + s.rx * side * dist + (rng() - 0.5) * 3;
        const tz = s.z + s.rz * side * dist + (rng() - 0.5) * 3;
        if (this.track.distanceToCentreline(tx, tz) < TREE_LINE_HALF_WIDTH + 3.2) continue;
        if (rng() < 0.72) {
          pineTransforms.push({
            x: tx,
            z: tz,
            scale: 0.85 + rng() * 0.75,
            rot: rng() * Math.PI * 2,
            colIdx: Math.floor(rng() * PALETTE.pines.length),
          });
        } else {
          birchTransforms.push({
            x: tx,
            z: tz,
            scale: 0.8 + rng() * 0.6,
            rot: rng() * Math.PI * 2,
            colIdx: Math.floor(rng() * PALETTE.birchLeaves.length),
          });
        }
      }
    }

    // 2) Deeper infield & outfield pastel woodland
    for (let k = 0; k < 520; k++) {
      const tx = minX - pad + rng() * (maxX - minX + pad * 2);
      const tz = minZ - pad + rng() * (maxZ - minZ + pad * 2);
      if (this.track.distanceToCentreline(tx, tz) < TREE_LINE_HALF_WIDTH + 4.0) continue;
      if (rng() < 0.78) {
        pineTransforms.push({
          x: tx,
          z: tz,
          scale: 0.9 + rng() * 0.95,
          rot: rng() * Math.PI * 2,
          colIdx: Math.floor(rng() * PALETTE.pines.length),
        });
      } else {
        birchTransforms.push({
          x: tx,
          z: tz,
          scale: 0.85 + rng() * 0.65,
          rot: rng() * Math.PI * 2,
          colIdx: Math.floor(rng() * PALETTE.birchLeaves.length),
        });
      }
    }

    // 3) Scattered low-poly pastel boulders
    for (let k = 0; k < 90; k++) {
      const bx = minX - 40 + rng() * (maxX - minX + 80);
      const bz = minZ - 40 + rng() * (maxZ - minZ + 80);
      const d = this.track.distanceToCentreline(bx, bz);
      if (d < TREE_LINE_HALF_WIDTH + 1.4 || d > 75) continue;
      boulderTransforms.push({
        x: bx,
        z: bz,
        sx: 0.9 + rng() * 1.4,
        sy: 0.6 + rng() * 0.9,
        sz: 0.9 + rng() * 1.4,
        rot: rng() * Math.PI * 2,
      });
    }

    const dummy = new THREE.Object3D();
    const col = new THREE.Color();

    // Instanced Pines (trunk + 2 stacked low-poly cones)
    const pCount = pineTransforms.length;
    if (pCount > 0) {
      const trunkGeo = new THREE.CylinderGeometry(0.28, 0.42, 2.8, 6);
      trunkGeo.translate(0, 1.4, 0);
      const trunkMesh = new THREE.InstancedMesh(
        trunkGeo,
        new THREE.MeshLambertMaterial({ color: PALETTE.trunkPine }),
        pCount
      );

      const cone1Geo = new THREE.ConeGeometry(2.5, 5.2, 7);
      cone1Geo.translate(0, 4.6, 0);
      const cone1Mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
      const cone1Mesh = new THREE.InstancedMesh(cone1Geo, cone1Mat, pCount);

      const cone2Geo = new THREE.ConeGeometry(1.8, 4.2, 7);
      cone2Geo.translate(0, 7.6, 0);
      const cone2Mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
      const cone2Mesh = new THREE.InstancedMesh(cone2Geo, cone2Mat, pCount);

      for (let i = 0; i < pCount; i++) {
        const t = pineTransforms[i];
        dummy.position.set(t.x, -0.45, t.z);
        dummy.rotation.set(0, t.rot, 0);
        dummy.scale.setScalar(t.scale);
        dummy.updateMatrix();
        trunkMesh.setMatrixAt(i, dummy.matrix);
        cone1Mesh.setMatrixAt(i, dummy.matrix);
        cone2Mesh.setMatrixAt(i, dummy.matrix);

        col.setHex(PALETTE.pines[t.colIdx]);
        cone1Mesh.setColorAt(i, col);
        col.offsetHSL(0, 0, 0.04);
        cone2Mesh.setColorAt(i, col);
      }
      this.scene.add(trunkMesh, cone1Mesh, cone2Mesh);
    }

    // Instanced Birches (cream trunk + soft icosahedron canopy)
    const bCount = birchTransforms.length;
    if (bCount > 0) {
      const trunkGeo = new THREE.CylinderGeometry(0.18, 0.28, 4.5, 6);
      trunkGeo.translate(0, 2.25, 0);
      const trunkMesh = new THREE.InstancedMesh(
        trunkGeo,
        new THREE.MeshLambertMaterial({ color: PALETTE.trunkBirch }),
        bCount
      );

      const crownGeo = new THREE.DodecahedronGeometry(2.3, 0);
      crownGeo.translate(0, 5.8, 0);
      const crownMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
      const crownMesh = new THREE.InstancedMesh(crownGeo, crownMat, bCount);

      for (let i = 0; i < bCount; i++) {
        const t = birchTransforms[i];
        dummy.position.set(t.x, -0.45, t.z);
        dummy.rotation.set(0, t.rot, 0);
        dummy.scale.setScalar(t.scale);
        dummy.updateMatrix();
        trunkMesh.setMatrixAt(i, dummy.matrix);
        crownMesh.setMatrixAt(i, dummy.matrix);
        col.setHex(PALETTE.birchLeaves[t.colIdx]);
        crownMesh.setColorAt(i, col);
      }
      this.scene.add(trunkMesh, crownMesh);
    }

    // Instanced Boulders
    const rCount = boulderTransforms.length;
    if (rCount > 0) {
      const rockGeo = new THREE.DodecahedronGeometry(1.0, 0);
      const rockMesh = new THREE.InstancedMesh(
        rockGeo,
        new THREE.MeshLambertMaterial({ color: PALETTE.boulder }),
        rCount
      );
      for (let i = 0; i < rCount; i++) {
        const r = boulderTransforms[i];
        dummy.position.set(r.x, -0.25, r.z);
        dummy.rotation.set(0, r.rot, 0);
        dummy.scale.set(r.sx, r.sy, r.sz);
        dummy.updateMatrix();
        rockMesh.setMatrixAt(i, dummy.matrix);
      }
      this.scene.add(rockMesh);
    }
  }

  private buildRallyCar(): {
    root: THREE.Group;
    body: THREE.Group;
    flPivot: THREE.Group;
    frPivot: THREE.Group;
    wheels: THREE.Object3D[];
    brakeMat: THREE.MeshStandardMaterial;
  } {
    // Nose faces -Z, rear faces +Z (matches yaw = 0 facing North -Z)
    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);

    const bodyMat = new THREE.MeshStandardMaterial({ color: PALETTE.carBody, roughness: 0.55, metalness: 0.08 });
    const stripeMat = new THREE.MeshStandardMaterial({ color: PALETTE.carStripe, roughness: 0.5 });
    const glassMat = new THREE.MeshStandardMaterial({ color: PALETTE.carGlass, roughness: 0.25, metalness: 0.2 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x3b4049, roughness: 0.8 });
    const headMat = new THREE.MeshStandardMaterial({ color: 0xfff8dc, emissive: 0xfff1b8, emissiveIntensity: 0.4 });
    const brakeMat = new THREE.MeshStandardMaterial({ color: PALETTE.brakeOff, emissive: PALETTE.brakeOff, emissiveIntensity: 0.25 });

    // Lower chassis (boxy 90s rally silhouette)
    const chassis = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.56, 4.15), bodyMat);
    chassis.position.set(0, 0.62, 0);
    body.add(chassis);

    // Pastel yellow rally side stripes
    const stripeL = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.14, 3.8), stripeMat);
    stripeL.position.set(-0.93, 0.64, 0);
    const stripeR = stripeL.clone();
    stripeR.position.x = 0.93;
    const bonnetStripe = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.03, 1.35), stripeMat);
    bonnetStripe.position.set(0, 0.91, -1.22);
    body.add(stripeL, stripeR, bonnetStripe);

    // Cabin / greenhouse
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.54, 1.95), bodyMat);
    cabin.position.set(0, 1.15, 0.12);
    body.add(cabin);

    // Windscreen & rear window
    const windscreen = new THREE.Mesh(new THREE.BoxGeometry(1.44, 0.44, 0.08), glassMat);
    windscreen.position.set(0, 1.14, -0.84);
    windscreen.rotation.x = -0.26;
    const rearGlass = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.42, 0.08), glassMat);
    rearGlass.position.set(0, 1.14, 1.08);
    rearGlass.rotation.x = 0.24;
    const sideGlass = new THREE.Mesh(new THREE.BoxGeometry(1.59, 0.36, 1.5), glassMat);
    sideGlass.position.set(0, 1.15, 0.12);
    body.add(windscreen, rearGlass, sideGlass);

    // Classic rally roof air scoop & bonnet vent
    const roofScoop = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.13, 0.52), stripeMat);
    roofScoop.position.set(0, 1.46, -0.22);
    const bonnetScoop = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.08, 0.44), darkMat);
    bonnetScoop.position.set(0, 0.93, -1.18);
    body.add(roofScoop, bonnetScoop);

    // Boxy 90s rear rally wing
    const wingBlade = new THREE.Mesh(new THREE.BoxGeometry(1.82, 0.09, 0.38), bodyMat);
    wingBlade.position.set(0, 1.24, 1.88);
    const wingEndL = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.38, 0.42), bodyMat);
    wingEndL.position.set(-0.88, 1.08, 1.88);
    const wingEndR = wingEndL.clone();
    wingEndR.position.x = 0.88;
    body.add(wingBlade, wingEndL, wingEndR);

    // Front & rear mudflaps (signature rally detail!)
    const flapGeo = new THREE.BoxGeometry(0.32, 0.26, 0.05);
    const flapMat = new THREE.MeshLambertMaterial({ color: 0xd97d6c });
    for (const sx of [-0.76, 0.76]) {
      const flap = new THREE.Mesh(flapGeo, flapMat);
      flap.position.set(sx, 0.25, 1.62);
      body.add(flap);
    }

    // Headlights & glowing brake/tail lights
    const hlGeo = new THREE.BoxGeometry(0.4, 0.18, 0.08);
    const hlL = new THREE.Mesh(hlGeo, headMat);
    hlL.position.set(-0.62, 0.68, -2.07);
    const hlR = hlL.clone();
    hlR.position.x = 0.62;
    const blGeo = new THREE.BoxGeometry(0.44, 0.18, 0.08);
    const blL = new THREE.Mesh(blGeo, brakeMat);
    blL.position.set(-0.62, 0.7, 2.07);
    const blR = blL.clone();
    blR.position.x = 0.62;
    body.add(hlL, hlR, blL, blR);

    // 4 Wheels (cream rally alloys + dark tyres)
    const tyreGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.28, 14);
    tyreGeo.rotateZ(Math.PI / 2);
    const rimGeo = new THREE.CylinderGeometry(0.21, 0.21, 0.3, 10);
    rimGeo.rotateZ(Math.PI / 2);
    const tyreMat = new THREE.MeshLambertMaterial({ color: PALETTE.carTyre });
    const rimMat = new THREE.MeshLambertMaterial({ color: PALETTE.carWheel });

    const makeWheel = () => {
      const w = new THREE.Group();
      w.add(new THREE.Mesh(tyreGeo, tyreMat), new THREE.Mesh(rimGeo, rimMat));
      return w;
    };

    const flPivot = new THREE.Group();
    flPivot.position.set(-0.92, 0.36, -1.28);
    const flW = makeWheel();
    flPivot.add(flW);

    const frPivot = new THREE.Group();
    frPivot.position.set(0.92, 0.36, -1.28);
    const frW = makeWheel();
    frPivot.add(frW);

    const rlW = makeWheel();
    rlW.position.set(-0.92, 0.36, 1.24);
    const rrW = makeWheel();
    rrW.position.set(0.92, 0.36, 1.24);

    root.add(flPivot, frPivot, rlW, rrW);

    return {
      root,
      body,
      flPivot,
      frPivot,
      wheels: [flW, frW, rlW, rrW],
      brakeMat,
    };
  }

  /** Compact classic rally hatchback: stubby wheelbase, upright screen, cream roof, twin spot lamps. */
  private buildHatchCar(): {
    root: THREE.Group;
    body: THREE.Group;
    flPivot: THREE.Group;
    frPivot: THREE.Group;
    wheels: THREE.Object3D[];
    brakeMat: THREE.MeshStandardMaterial;
  } {
    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);

    const bodyMat = new THREE.MeshStandardMaterial({ color: 0xb5614f, roughness: 0.55, metalness: 0.06 }); // muted terracotta red
    const roofMat = new THREE.MeshStandardMaterial({ color: 0xf3ead6, roughness: 0.6 }); // cream roof
    const glassMat = new THREE.MeshStandardMaterial({ color: PALETTE.carGlass, roughness: 0.25, metalness: 0.2 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x3b4049, roughness: 0.8 });
    const chromeMat = new THREE.MeshStandardMaterial({ color: 0xd8dde2, roughness: 0.35, metalness: 0.4 });
    const lampMat = new THREE.MeshStandardMaterial({ color: 0xfff8dc, emissive: 0xfff1b8, emissiveIntensity: 0.45 });
    const plateMat = new THREE.MeshStandardMaterial({ color: 0xf7f2e8, roughness: 0.7 });
    const brakeMat = new THREE.MeshStandardMaterial({ color: PALETTE.brakeOff, emissive: PALETTE.brakeOff, emissiveIntensity: 0.25 });

    // Short, tall body
    const chassis = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.62, 3.05), bodyMat);
    chassis.position.set(0, 0.64, 0);
    body.add(chassis);

    // Stubby bonnet, slightly lower than the cabin
    const bonnet = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.12, 0.82), bodyMat);
    bonnet.position.set(0, 0.98, -1.08);
    body.add(bonnet);

    // Upright cabin with cream roof
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.72, 1.78), bodyMat);
    cabin.position.set(0, 1.28, 0.28);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(1.54, 0.08, 1.84), roofMat);
    roof.position.set(0, 1.67, 0.28);
    body.add(cabin, roof);

    // Cream roof stripes
    const stripeMat = new THREE.MeshStandardMaterial({ color: 0x4f6d8a, roughness: 0.5 });
    for (const sx of [-0.22, 0.22]) {
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.02, 1.8), stripeMat);
      stripe.position.set(sx, 1.72, 0.28);
      body.add(stripe);
    }

    // Boxy upright windscreen, rear hatch glass and side glass
    const windscreen = new THREE.Mesh(new THREE.BoxGeometry(1.38, 0.6, 0.06), glassMat);
    windscreen.position.set(0, 1.3, -0.64);
    windscreen.rotation.x = -0.12;
    const rearGlass = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.52, 0.06), glassMat);
    rearGlass.position.set(0, 1.3, 1.18);
    rearGlass.rotation.x = 0.08;
    const sideGlass = new THREE.Mesh(new THREE.BoxGeometry(1.53, 0.46, 1.5), glassMat);
    sideGlass.position.set(0, 1.32, 0.3);
    body.add(windscreen, rearGlass, sideGlass);

    // Front grille and chrome bumpers
    const grille = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.26, 0.05), darkMat);
    grille.position.set(0, 0.66, -1.54);
    const bumperF = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.12, 0.1), chromeMat);
    bumperF.position.set(0, 0.4, -1.56);
    const bumperR = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.12, 0.1), chromeMat);
    bumperR.position.set(0, 0.4, 1.56);
    body.add(grille, bumperF, bumperR);

    // Round headlights plus twin rally spot lamps on the grille
    const headGeo = new THREE.CylinderGeometry(0.17, 0.17, 0.08, 14);
    headGeo.rotateX(Math.PI / 2);
    for (const sx of [-0.6, 0.6]) {
      const hl = new THREE.Mesh(headGeo, lampMat);
      hl.position.set(sx, 0.72, -1.55);
      body.add(hl);
    }
    const spotGeo = new THREE.CylinderGeometry(0.14, 0.14, 0.12, 14);
    spotGeo.rotateX(Math.PI / 2);
    for (const sx of [-0.2, 0.2]) {
      const spot = new THREE.Mesh(spotGeo, lampMat);
      spot.position.set(sx, 0.7, -1.6);
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.025, 6, 14), chromeMat);
      rim.position.set(sx, 0.7, -1.66);
      body.add(spot, rim);
    }

    // Rally number plate on the door and bonnet
    const doorPlate = new THREE.BoxGeometry(0.03, 0.34, 0.42);
    for (const sx of [-0.82, 0.82]) {
      const plate = new THREE.Mesh(doorPlate, plateMat);
      plate.position.set(sx, 0.72, 0.1);
      body.add(plate);
    }
    const bonnetPlate = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.02, 0.3), plateMat);
    bonnetPlate.position.set(0, 1.05, -1.08);
    body.add(bonnetPlate);

    // Brake / tail lights
    const blGeo = new THREE.BoxGeometry(0.26, 0.2, 0.06);
    for (const sx of [-0.62, 0.62]) {
      const bl = new THREE.Mesh(blGeo, brakeMat);
      bl.position.set(sx, 0.72, 1.54);
      body.add(bl);
    }

    // Compact wheels on a short wheelbase
    const tyreGeo = new THREE.CylinderGeometry(0.31, 0.31, 0.24, 14);
    tyreGeo.rotateZ(Math.PI / 2);
    const rimGeo = new THREE.CylinderGeometry(0.18, 0.18, 0.26, 10);
    rimGeo.rotateZ(Math.PI / 2);
    const tyreMat = new THREE.MeshLambertMaterial({ color: PALETTE.carTyre });
    const rimMat = new THREE.MeshLambertMaterial({ color: PALETTE.carWheel });
    const makeWheel = () => {
      const w = new THREE.Group();
      w.add(new THREE.Mesh(tyreGeo, tyreMat), new THREE.Mesh(rimGeo, rimMat));
      return w;
    };
    const flPivot = new THREE.Group();
    flPivot.position.set(-0.8, 0.31, -0.98);
    const flW = makeWheel();
    flPivot.add(flW);
    const frPivot = new THREE.Group();
    frPivot.position.set(0.8, 0.31, -0.98);
    const frW = makeWheel();
    frPivot.add(frW);
    const rlW = makeWheel();
    rlW.position.set(-0.8, 0.31, 0.92);
    const rrW = makeWheel();
    rrW.position.set(0.8, 0.31, 0.92);
    root.add(flPivot, frPivot, rlW, rrW);

    return { root, body, flPivot, frPivot, wheels: [flW, frW, rlW, rrW], brakeMat };
  }

  /** Swap the visible car (and its matching ghost) between the AWD rally car and the FWD Hatch. */
  setCarKind(kind: 'awd' | 'hatch'): void {
    if (kind === this.carKind) return;
    this.carKind = kind;
    const showHatch = kind === 'hatch';
    this.awdModel.root.visible = !showHatch;
    this.hatchModel.root.visible = showHatch;
    const active = showHatch ? this.hatchModel : this.awdModel;
    this.carBodyGroup = active.body;
    this.frontLeftPivot = active.flPivot;
    this.frontRightPivot = active.frPivot;
    this.wheelMeshes = active.wheels;
    this.brakeMat = active.brakeMat;
    this.rebuildGhostCar();
  }

  private rebuildGhostCar(): void {
    if (this.ghostGroup) {
      this.scene.remove(this.ghostGroup);
      this.ghostGroup.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.geometry.dispose();
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) m.dispose();
      });
    }
    this.buildGhostCar();
  }

  private buildDustPool(): void {
    const geo = new THREE.DodecahedronGeometry(0.45, 0);
    for (let i = 0; i < 42; i++) {
      const mat = new THREE.MeshLambertMaterial({
        color: PALETTE.dust,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.dustPool.push({
        mesh,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        maxLife: 0.7,
        scale: 1,
      });
    }
  }

  private spawnDust(x: number, y: number, z: number, vx: number, vy: number, vz: number, scale: number): void {
    const p = this.dustPool[this.dustCursor];
    this.dustCursor = (this.dustCursor + 1) % this.dustPool.length;
    p.mesh.position.set(x, y, z);
    p.mesh.visible = true;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.life = 0;
    p.maxLife = 0.55 + Math.random() * 0.35;
    p.scale = scale;
  }


  private buildChicaneBarriers(): void {
    const baleMat = new THREE.MeshLambertMaterial({ color: 0xe0b84a });
    const baleBand = new THREE.MeshLambertMaterial({ color: 0xc45c45 });
    const timberMat = new THREE.MeshLambertMaterial({ color: 0xc4a484 });
    const stripeMat = new THREE.MeshLambertMaterial({ color: 0xd97d6c });
    const baleGeo = new THREE.CylinderGeometry(1.05, 1.05, 1.15, 10);
    baleGeo.rotateZ(Math.PI / 2);
    const bandGeo = new THREE.CylinderGeometry(1.08, 1.08, 0.16, 10);
    bandGeo.rotateZ(Math.PI / 2);
    const postGeo = new THREE.BoxGeometry(0.28, 1.35, 0.28);
    const boardGeo = new THREE.BoxGeometry(1.5, 0.42, 0.12);

    for (const o of this.track.obstacles) {
      const g = new THREE.Group();
      if (o.kind === 'timber') {
        const post = new THREE.Mesh(postGeo, timberMat);
        post.position.y = 0.68;
        const board = new THREE.Mesh(boardGeo, stripeMat);
        board.position.y = 1.05;
        g.add(post, board);
      } else {
        const bale = new THREE.Mesh(baleGeo, baleMat);
        bale.position.y = 0.62;
        const band = new THREE.Mesh(bandGeo, baleBand);
        band.position.y = 0.62;
        g.add(bale, band);
      }
      g.position.set(o.x, o.y, o.z);
      this.scene.add(g);
    }
  }


  private buildGhostCar(): void {
    const source = this.carKind === 'hatch' ? this.hatchModel.root : this.awdModel.root;
    const ghost = source.clone(true);
    ghost.visible = false;
    ghost.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      const src = mesh.material;
      const mats = Array.isArray(src) ? src : [src];
      const cloned = mats.map((m) => {
        const c = m.clone() as THREE.MeshStandardMaterial;
        c.transparent = true;
        c.opacity = 0.36;
        c.depthWrite = false;
        if ('emissive' in c && c.emissive) {
          c.emissive = new THREE.Color(0xb7d4ea);
          c.emissiveIntensity = 0.35;
        }
        return c;
      });
      mesh.material = Array.isArray(src) ? cloned : cloned[0];
      mesh.castShadow = false;
    });
    ghost.visible = false;
    this.ghostGroup = ghost;
    this.ghostBody = ghost.children[0] ?? null;
    this.scene.add(ghost);
  }

  setGhostPose(pose: { x: number; y: number; z: number; yaw: number; pitch: number; roll: number } | null): void {
    if (!this.ghostGroup) return;
    if (!pose) {
      this.ghostGroup.visible = false;
      return;
    }
    this.ghostGroup.visible = true;
    this.ghostGroup.position.set(pose.x, pose.y, pose.z);
    this.ghostGroup.rotation.y = pose.yaw;
    if (this.ghostBody) {
      this.ghostBody.rotation.x = pose.pitch;
      this.ghostBody.rotation.z = -pose.roll;
    }
  }

  ghostVisible(): boolean {
    return !!this.ghostGroup?.visible;
  }

  toggleCamera(): CameraMode {
    this.cameraMode = this.cameraMode === 'chase' ? 'bonnet' : 'chase';
    this.camInit = false;
    return this.cameraMode;
  }

  snapCamera(): void {
    this.camInit = false;
  }

  resize(): void {
    const w = this.container.clientWidth || 390;
    const h = Math.max(1, this.container.clientHeight || 520);
    this.camera.aspect = w / h;
    // Full-screen view: the bottom of the canvas sits under the translucent controls,
    // so shift the frustum down to lift the car (and the road ahead) above the thumbs.
    const deck = this.container.parentElement?.querySelector<HTMLElement>('.fr-deck');
    const deckH = deck ? deck.getBoundingClientRect().height : 0;
    const shift = Math.round(Math.min(h * 0.22, deckH * 0.62));
    if (shift > 0) this.camera.setViewOffset(w, h, 0, shift, w, h);
    else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  updateAndRender(car: CarState, dt: number): void {
    const cdt = Math.min(dt, 0.05);

    // Position car
    this.carGroup.position.set(car.x, car.y, car.z);
    this.carGroup.rotation.y = car.yaw;

    // Suspension bounce, pitch & roll on body group
    this.carBodyGroup.position.y = car.suspensionOffset;
    this.carBodyGroup.rotation.x = car.pitch;
    this.carBodyGroup.rotation.z = -car.roll;

    // Front wheel steering & 4-wheel spin
    const steerVis = -car.steerAngle * 0.42;
    this.frontLeftPivot.rotation.y = steerVis;
    this.frontRightPivot.rotation.y = steerVis;
    for (const w of this.wheelMeshes) {
      w.rotation.x = -car.wheelSpin;
    }

    // Glowing brake lights on foot brake or handbrake
    const lit = car.braking || car.handbraking;
    this.brakeMat.color.setHex(lit ? PALETTE.brakeOn : PALETTE.brakeOff);
    this.brakeMat.emissive.setHex(lit ? PALETTE.brakeOn : PALETTE.brakeOff);
    this.brakeMat.emissiveIntensity = lit ? 1.15 : 0.2;

    // Emit gravel dust puffs behind rear tyres
    if (!car.airborne && car.dustIntensity > 0.08 && car.speedKmh > 6) {
      this.dustEmitAccum += cdt * (12 + car.dustIntensity * 28);
      const sinY = Math.sin(car.yaw);
      const cosY = Math.cos(car.yaw);
      const fx = -sinY, fz = -cosY, rx = cosY, rz = -sinY;
      while (this.dustEmitAccum >= 1) {
        this.dustEmitAccum -= 1;
        for (const side of [-0.85, 0.85]) {
          const px = car.x - fx * 1.65 + rx * side + (Math.random() - 0.5) * 0.35;
          const pz = car.z - fz * 1.65 + rz * side + (Math.random() - 0.5) * 0.35;
          this.spawnDust(
            px,
            car.y + 0.28,
            pz,
            -car.vx * 0.12 + (Math.random() - 0.5) * 2.2,
            1.1 + Math.random() * 1.4 + car.dustIntensity * 1.1,
            -car.vz * 0.12 + (Math.random() - 0.5) * 2.2,
            0.7 + car.dustIntensity * 1.05
          );
        }
      }
    }

    // Extra burst on jump landing!
    if (car.justLanded > 0.15) {
      for (let i = 0; i < 8; i++) {
        const ang = (i / 8) * Math.PI * 2;
        this.spawnDust(
          car.x + Math.cos(ang) * 1.1,
          car.y + 0.25,
          car.z + Math.sin(ang) * 1.1,
          Math.cos(ang) * 3.5,
          1.6 + Math.random() * 1.5,
          Math.sin(ang) * 3.5,
          1.4 + car.justLanded * 0.8
        );
      }
    }

    // Update dust particles
    for (const p of this.dustPool) {
      if (!p.mesh.visible) continue;
      p.life += cdt;
      if (p.life >= p.maxLife) {
        p.mesh.visible = false;
        continue;
      }
      const t = p.life / p.maxLife;
      p.mesh.position.x += p.vx * cdt;
      p.mesh.position.y += p.vy * cdt;
      p.mesh.position.z += p.vz * cdt;
      p.vy *= 0.96;
      const s = p.scale * (0.65 + t * 1.9);
      p.mesh.scale.setScalar(s);
      const mat = p.mesh.material as THREE.MeshLambertMaterial;
      mat.opacity = (1 - t) * 0.55;
    }

    // Camera update
    const sinY = Math.sin(car.yaw);
    const cosY = Math.cos(car.yaw);
    const fx = -sinY;
    const fz = -cosY;

    if (this.cameraMode === 'chase') {
      // Responsive Colin McRae chase camera: looks slightly ahead, gently rises during jumps
      const dist = 9.1 + Math.min(1.8, car.speedKmh / 130);
      const height = 4.55 + (car.airborne ? 0.55 : 0);
      const desiredPos = new THREE.Vector3(
        car.x - fx * dist,
        car.y + height,
        car.z - fz * dist
      );
      const desiredLook = new THREE.Vector3(
        car.x + fx * 18,
        car.y + 1.55,
        car.z + fz * 18
      );
      if (!this.camInit) {
        this.camPos.copy(desiredPos);
        this.camLook.copy(desiredLook);
        this.camInit = true;
      } else {
        const posLerp = Math.min(1, cdt * 7.5);
        const lookLerp = Math.min(1, cdt * 11);
        this.camPos.lerp(desiredPos, posLerp);
        this.camLook.lerp(desiredLook, lookLerp);
      }
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.camLook);
    } else {
      // Bonnet camera: seated just above the windscreen looking over the rally bonnet
      const desiredPos = new THREE.Vector3(
        car.x + fx * 0.35,
        car.y + (this.carKind === 'hatch' ? 1.2 : 1.56) + car.suspensionOffset * 0.5,
        car.z + fz * 0.35
      );
      const desiredLook = new THREE.Vector3(
        car.x + fx * 22,
        car.y + 1.3 + Math.sin(car.pitch) * 8,
        car.z + fz * 22
      );
      this.camera.position.copy(desiredPos);
      this.camera.lookAt(desiredLook);
    }

    this.renderer.render(this.scene, this.camera);
  }
}
