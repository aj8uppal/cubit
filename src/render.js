// Three.js scene for 2048³. Owns all visuals; game logic stays in engine.js.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { SIZE, coords } from './engine.js';
import { pickFanAxis } from './fan.js';

const BASE_SPACING = 1.16;
const FAN_GAP = 2.4;    // extra world units between adjacent slabs at full fan
const FAN_LIFT = 2.4;   // staircase strength; scaled by view/axis alignment sq
const FAN_FIT = 0.32;   // board shrink at full fan so the spread stays framed
const TILE_SIZE = 0.94;
const REDUCED_MOTION = typeof window !== 'undefined'
  && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const SLIDE_MS = REDUCED_MOTION ? 40 : 130;
const POP_MS = REDUCED_MOTION ? 40 : 170;
const ms = (n) => (REDUCED_MOTION ? Math.min(n, 40) : n);

// value -> body color, number color, emissive strength, halo opacity
const PALETTE = {
  2:    { c: 0xb7c5da, text: '#141c30', e: 0.05, halo: 0.05 },
  4:    { c: 0x6ecbfa, text: '#082f49', e: 0.10, halo: 0.09 },
  8:    { c: 0x11c3e8, text: '#083344', e: 0.16, halo: 0.14 },
  16:   { c: 0x18cfa8, text: '#042f2e', e: 0.22, halo: 0.19 },
  32:   { c: 0x2fd463, text: '#052e16', e: 0.28, halo: 0.24 },
  64:   { c: 0xa8dc21, text: '#1a2e05', e: 0.34, halo: 0.3 },
  128:  { c: 0xfbc716, text: '#422006', e: 0.42, halo: 0.4 },
  256:  { c: 0xf9840b, text: '#431407', e: 0.5, halo: 0.48 },
  512:  { c: 0xf43f3f, text: '#fff5f5', e: 0.58, halo: 0.56 },
  1024: { c: 0xd936ef, text: '#fdf4ff', e: 0.68, halo: 0.64 },
  2048: { c: 0xffb61c, text: '#4a2604', e: 1.05, halo: 0.85 },
  4096: { c: 0xeef2ff, text: '#312e81', e: 1.1, halo: 0.9 },
};

function paletteFor(value) {
  return PALETTE[value] || PALETTE[4096];
}

const Y_UP = new THREE.Vector3(0, 1, 0);

// Wireframe grid lines for a box with the given step positions per axis.
// A line is "outer" when both its cross coordinates sit on their boundary.
function gridLines(stepsPerAxis) {
  const inner = [];
  const outer = [];
  const isEdge = (arr, v) => v === arr[0] || v === arr[arr.length - 1];
  for (let axis = 0; axis < 3; axis++) {
    const sa = stepsPerAxis[axis];
    const sb = stepsPerAxis[(axis + 1) % 3];
    const sc = stepsPerAxis[(axis + 2) % 3];
    const point = (a, u, v) => {
      const c = [0, 0, 0];
      c[axis] = a;
      c[(axis + 1) % 3] = u;
      c[(axis + 2) % 3] = v;
      return new THREE.Vector3(c[0], c[1], c[2]);
    };
    for (const u of sb) {
      for (const v of sc) {
        const bucket = isEdge(sb, u) && isEdge(sc, v) ? outer : inner;
        bucket.push(point(sa[0], u, v), point(sa[sa.length - 1], u, v));
      }
    }
  }
  return { inner, outer };
}

const easeOutCubic = (k) => 1 - Math.pow(1 - k, 3);
const easeOutBack = (k) => {
  const s = 1.9;
  return 1 + (s + 1) * Math.pow(k - 1, 3) + s * Math.pow(k - 1, 2);
};

function makeNumberTexture(value, textColor) {
  const s = 256;
  const cv = document.createElement('canvas');
  cv.width = cv.height = s;
  const ctx = cv.getContext('2d');
  ctx.clearRect(0, 0, s, s);
  const digits = String(value).length;
  let size = digits <= 2 ? 150 : digits === 3 ? 118 : digits === 4 ? 92 : 74;
  ctx.font = `800 ${size}px Outfit, system-ui, sans-serif`;
  const maxWidth = s * 0.86;
  const w = ctx.measureText(String(value)).width;
  if (w > maxWidth) {
    size = Math.floor(size * maxWidth / w);
    ctx.font = `800 ${size}px Outfit, system-ui, sans-serif`;
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0,0,0,0.18)';
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 4;
  ctx.fillStyle = textColor;
  ctx.fillText(String(value), s / 2, s / 2 + size * 0.05);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function makeKeyTexture(letter) {
  const s = 128;
  const cv = document.createElement('canvas');
  cv.width = cv.height = s;
  const ctx = cv.getContext('2d');
  ctx.clearRect(0, 0, s, s);
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(14, 14, 100, 100, 24);
  else ctx.rect(14, 14, 100, 100);
  ctx.fillStyle = 'rgba(13, 19, 38, 0.85)';
  ctx.fill();
  ctx.lineWidth = 5;
  ctx.strokeStyle = 'rgba(158, 184, 255, 0.9)';
  ctx.stroke();
  ctx.font = '800 58px Outfit, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#eef2ff';
  ctx.fillText(letter, s / 2, s / 2 + 4);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function makeGlowTexture() {
  const s = 128;
  const cv = document.createElement('canvas');
  cv.width = cv.height = s;
  const ctx = cv.getContext('2d');
  const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  g.addColorStop(0, 'rgba(255,255,255,0.85)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.28)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class SceneView {
  constructor(container) {
    this.container = container;
    this.spacing = BASE_SPACING;
    this.tiles = new Map(); // cell index -> tile record
    this._tweens = [];
    this._bursts = [];
    this._matCache = new Map();
    this._lastInteract = performance.now();
    this._latticePulse = 0;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.domElement.addEventListener('webglcontextlost', (e) => e.preventDefault());
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    this.camera = new THREE.PerspectiveCamera(
      38, container.clientWidth / container.clientHeight, 0.1, 200);
    this.camera.position.set(6.4, 5.4, 8.0);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enablePan = false;
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.rotateSpeed = 0.75;
    this.controls.minDistance = 7;
    this.controls.maxDistance = 18;
    this.controls.minPolarAngle = Math.PI * 0.12;
    this.controls.maxPolarAngle = Math.PI * 0.82;
    this.controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
    this.controls.touches = { ONE: null, TWO: THREE.TOUCH.DOLLY_ROTATE };
    this.controls.autoRotateSpeed = 0.65;
    this.controls.addEventListener('start', () => this.markActive());

    // OrbitControls also calls update() synchronously from its own wheel and
    // touch handlers, not just from our frame loop. Route every call through
    // the untilt/retilt sandwich so the controls never see the gyro lean,
    // whoever calls them.
    const rawUpdate = this.controls.update.bind(this.controls);
    this.controls.update = (...args) => {
      if (this._untilted) this.camera.position.copy(this._untilted);
      const changed = rawUpdate(...args);
      (this._untilted ??= new THREE.Vector3()).copy(this.camera.position);
      this._applyTilt();
      return changed;
    };

    this.glowTex = makeGlowTexture();
    this.board = new THREE.Group();
    this.scene.add(this.board);

    this._buildLights();
    this._buildLattice();
    this._buildFanCages();
    this._buildFloorGlow();
    this._buildStars();
    this.showKeyLabels = !window.matchMedia?.('(pointer: coarse)').matches;
    this._keyMats = new Map();
    this._buildGizmos();

    this._sharedBoxGeo = new RoundedBoxGeometry(TILE_SIZE, TILE_SIZE, TILE_SIZE, 4, 0.13);
    this._sharedPlaneGeo = new THREE.PlaneGeometry(0.72, 0.72);

    window.addEventListener('resize', () => this.onResize());
  }

  // ---------- static scenery ----------

  _buildLights() {
    this.scene.add(new THREE.HemisphereLight(0x9fb4ff, 0x131628, 0.55));
    const key = new THREE.DirectionalLight(0xffffff, 1.5);
    key.position.set(6, 9, 4);
    this.scene.add(key);
    const accent = new THREE.PointLight(0x8b5cf6, 60, 40);
    accent.position.set(-7, -4, -6);
    this.scene.add(accent);
  }

  _buildLattice() {
    const half = (SIZE * BASE_SPACING) / 2; // outer bound of the cell grid
    const steps = [];
    for (let i = 0; i <= SIZE; i++) steps.push(-half + i * BASE_SPACING);

    const { inner, outer } = gridLines([steps, steps, steps]);
    this.latticeGroup = new THREE.Group();
    this._latticeInnerMat = new THREE.LineBasicMaterial({
      color: 0x7ea2ff, transparent: true, opacity: 0.13, depthWrite: false,
    });
    this._latticeOuterMat = new THREE.LineBasicMaterial({
      color: 0x9db8ff, transparent: true, opacity: 0.35, depthWrite: false,
    });
    this.latticeGroup.add(new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints(inner), this._latticeInnerMat));
    this.latticeGroup.add(new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints(outer), this._latticeOuterMat));
    this.board.add(this.latticeGroup);
  }

  // One 3x3x1 wireframe cage per slab, per fan axis. The single cube lattice
  // hands off to these as the fan opens, so each layer reads as its own board.
  _buildFanCages() {
    const half = (SIZE * BASE_SPACING) / 2;
    const steps = [];
    for (let i = 0; i <= SIZE; i++) steps.push(-half + i * BASE_SPACING);
    const thin = [-BASE_SPACING / 2, BASE_SPACING / 2];

    this._cageInnerMat = new THREE.LineBasicMaterial({
      color: 0x7ea2ff, transparent: true, opacity: 0, depthWrite: false,
    });
    this._cageOuterMat = new THREE.LineBasicMaterial({
      color: 0x9db8ff, transparent: true, opacity: 0, depthWrite: false,
    });
    this._fanCages = [];
    for (let axis = 0; axis < 3; axis++) {
      const per = [steps, steps, steps];
      per[axis] = thin;
      const { inner, outer } = gridLines(per);
      const innerGeo = new THREE.BufferGeometry().setFromPoints(inner);
      const outerGeo = new THREE.BufferGeometry().setFromPoints(outer);
      const group = new THREE.Group();
      group.visible = false;
      const slabs = [];
      for (let k = 0; k < SIZE; k++) {
        const slab = new THREE.Group();
        slab.add(new THREE.LineSegments(innerGeo, this._cageInnerMat));
        slab.add(new THREE.LineSegments(outerGeo, this._cageOuterMat));
        group.add(slab);
        slabs.push(slab);
      }
      this.board.add(group);
      this._fanCages.push({ group, slabs });
    }
  }

  _buildFloorGlow() {
    const mat = new THREE.MeshBasicMaterial({
      map: this.glowTex, color: 0x4055c9, transparent: true, opacity: 0.5,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    this.floorGlow = new THREE.Mesh(new THREE.PlaneGeometry(9, 9), mat);
    this.floorGlow.rotation.x = -Math.PI / 2;
    this.floorGlow.position.y = -3.0;
    this.scene.add(this.floorGlow);
  }

  _buildStars() {
    const n = 340;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const r = 24 + Math.random() * 26;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      pos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      pos[i * 3 + 1] = r * Math.cos(phi);
      pos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.stars = new THREE.Points(geo, new THREE.PointsMaterial({
      color: 0xaebaff, size: 0.22, transparent: true, opacity: 0.75,
      depthWrite: false, sizeAttenuation: true,
    }));
    this.scene.add(this.stars);
  }

  // ---------- direction gizmos ----------

  _keyMaterial(letter) {
    let m = this._keyMats.get(letter);
    if (!m) {
      m = new THREE.SpriteMaterial({
        map: makeKeyTexture(letter), transparent: true, opacity: 0.9,
        depthWrite: false, depthTest: false,
      });
      this._keyMats.set(letter, m);
    }
    return m;
  }

  // arrows + keycaps floating on each world axis; letters are reassigned
  // every frame so they always show the key that slides tiles that way
  _buildGizmos() {
    this.gizmoGroup = new THREE.Group();
    this.board.add(this.gizmoGroup);
    this._gizmos = new Map();
    const defs = [
      { axis: 0, sign: 1 }, { axis: 0, sign: -1 },
      { axis: 1, sign: 1 }, { axis: 1, sign: -1 },
      { axis: 2, sign: 1 }, { axis: 2, sign: -1 },
    ];
    const coneGeo = new THREE.ConeGeometry(0.14, 0.32, 20);
    const up = new THREE.Vector3(0, 1, 0);
    for (const d of defs) {
      const dir = new THREE.Vector3();
      dir.setComponent(d.axis, d.sign);
      const coneMat = new THREE.MeshBasicMaterial({
        color: 0x8fb3ff, transparent: true, opacity: 0.42,
        blending: THREE.AdditiveBlending, depthWrite: false,
      });
      const cone = new THREE.Mesh(coneGeo, coneMat);
      cone.position.copy(dir).multiplyScalar(2.3);
      cone.quaternion.setFromUnitVectors(up, dir);
      const sprite = new THREE.Sprite(this._keyMaterial('W'));
      sprite.position.copy(dir).multiplyScalar(2.78);
      sprite.scale.setScalar(0.42);
      sprite.renderOrder = 10; // key labels are UI: never hidden behind tiles
      this.gizmoGroup.add(cone, sprite);
      this._gizmos.set(`${d.axis}:${d.sign}`, { cone, coneMat, sprite, letter: '', dir, flash: 0, axis: d.axis });
    }
  }

  flashDir(dir) {
    const g = this._gizmos.get(`${dir.axis}:${dir.sign}`);
    if (!g || REDUCED_MOTION) return;
    this._tween({
      dur: 260,
      tick: (k) => { g.flash = Math.sin(Math.min(1, k) * Math.PI); },
      done: () => { g.flash = 0; },
    });
  }

  _updateGizmoLetters() {
    const dirs = this.cameraDirections();
    const assign = [
      [dirs.up, 'W'], [dirs.down, 'S'], [dirs.left, 'A'], [dirs.right, 'D'],
      [{ axis: 1, sign: 1 }, 'E'], [{ axis: 1, sign: -1 }, 'Q'],
    ];
    // a gizmo lined up with the view axis floats over the cube and reads as
    // noise; fade it away smoothly as it approaches the camera direction
    const camDir = this._vc.copy(this.camera.position).normalize();
    for (const [d, letter] of assign) {
      const g = this._gizmos.get(`${d.axis}:${d.sign}`);
      if (!g) continue;
      if (g.letter !== letter) {
        g.letter = letter;
        g.sprite.material = this._keyMaterial(letter);
      }
      const align = g.dir.dot(camDir);
      const vis = 1 - Math.min(1, Math.max(0, (align - 0.76) / 0.16));
      g.coneMat.opacity = (0.42 + 0.55 * g.flash) * vis;
      g.cone.scale.setScalar(1 + 0.45 * g.flash);
      g.sprite.material.opacity = 0.9 * vis;
      g.sprite.scale.setScalar(0.42 * (1 + 0.22 * g.flash));
      g.sprite.visible = this.showKeyLabels && vis > 0.02;
      g.cone.visible = vis > 0.02;
    }
  }

  // ---------- tiles ----------

  _materialsFor(value) {
    let m = this._matCache.get(value);
    if (m) return m;
    const p = paletteFor(value);
    const body = new THREE.MeshStandardMaterial({
      color: p.c, roughness: 0.34, metalness: 0.12,
      emissive: p.c, emissiveIntensity: p.e, envMapIntensity: 0.55,
    });
    const face = new THREE.MeshBasicMaterial({
      map: makeNumberTexture(value, p.text), transparent: true, depthWrite: false,
    });
    const halo = new THREE.SpriteMaterial({
      map: this.glowTex, color: p.c, transparent: true, opacity: p.halo,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    m = { body, face, halo, palette: p };
    this._matCache.set(value, m);
    return m;
  }

  cellPos(cell, out = new THREE.Vector3()) {
    const [x, y, z] = coords(cell);
    out.set((x - 1) * this.spacing, (y - 1) * this.spacing, (z - 1) * this.spacing);
    const fan = this._fan;
    if (fan.amount > 1e-4) {
      out.add(this._fanOffsets[fan.axis === 0 ? x : fan.axis === 1 ? y : z]);
    }
    return out;
  }

  // Per-layer world offsets for the fan: spread along the sliced axis plus a
  // staircase lift perpendicular to it, so slabs separate on screen even
  // though the sliced axis points nearly at the camera.
  _updateFanOffsets() {
    const fan = this._fan;
    for (const off of this._fanOffsets) off.set(0, 0, 0);
    if (fan.amount < 1e-4) return;
    const view = this._viewDir();
    // saturating lean keeps the staircase continuous if the view sign flips
    const lean = Math.max(-1, Math.min(1, view.getComponent(fan.axis) * 3));
    // the closer the view sights down the fan axis, the less the axis gap
    // shows on screen, so the perpendicular staircase carries the separation
    const align = Math.abs(view.getComponent(fan.axis));
    const liftAmt = FAN_LIFT * align * align;
    // staircase along cross(view, axis): the one direction perpendicular to
    // both the sight line (so the stagger is always fully visible on screen)
    // and the fan axis (so it never fights the gap). Slicing walls staggers
    // upward-ish; slicing floors staggers sideways.
    const axisUnit = this._ve.set(0, 0, 0).setComponent(fan.axis, 1);
    const lift = this._vd.crossVectors(view, axisUnit);
    if (lift.lengthSq() < 1e-6) lift.copy(this._fanPrevLift);
    lift.normalize();
    // hemisphere-align with the previous frame so the side never flips mid-hold
    if (lift.dot(this._fanPrevLift) < 0) lift.negate();
    this._fanPrevLift.copy(lift);
    for (let k = 0; k < 3; k++) {
      const layer = k - 1;
      const off = this._fanOffsets[k];
      off.setComponent(fan.axis, layer * fan.amount * FAN_GAP);
      off.addScaledVector(lift, layer * lean * fan.amount * liftAmt);
    }
  }

  _createTile(cell, value) {
    const mats = this._materialsFor(value);
    // per-tile clones so occluding tiles can fade out individually
    const bodyMat = mats.body.clone();
    bodyMat.transparent = true;
    const faceMat = mats.face.clone();
    const haloMat = mats.halo.clone();
    const group = new THREE.Group();
    const body = new THREE.Mesh(this._sharedBoxGeo, bodyMat);
    group.add(body);

    const h = TILE_SIZE / 2 + 0.004;
    const faces = [
      { pos: [0, 0, h], rot: [0, 0, 0] },
      { pos: [0, 0, -h], rot: [0, Math.PI, 0] },
      { pos: [h, 0, 0], rot: [0, Math.PI / 2, 0] },
      { pos: [-h, 0, 0], rot: [0, -Math.PI / 2, 0] },
      { pos: [0, h, 0], rot: [-Math.PI / 2, 0, 0], top: true },
      { pos: [0, -h, 0], rot: [Math.PI / 2, 0, 0], bottom: true },
    ];
    let topPlane = null;
    let bottomPlane = null;
    for (const f of faces) {
      const plane = new THREE.Mesh(this._sharedPlaneGeo, faceMat);
      plane.position.set(...f.pos);
      plane.rotation.set(...f.rot);
      if (f.top) topPlane = plane;
      if (f.bottom) bottomPlane = plane;
      group.add(plane);
    }

    const halo = new THREE.Sprite(haloMat);
    const tier = Math.log2(value);
    halo.scale.setScalar(1.7 + tier * 0.09);
    halo.renderOrder = -1;
    group.add(halo);

    this.cellPos(cell, group.position);
    this.board.add(group);
    return {
      cell, value, group, topPlane, bottomPlane, slide: null,
      bodyMat, faceMat, haloMat, baseHalo: mats.palette.halo, fade: 1,
    };
  }

  _removeTile(tile) {
    this.board.remove(tile.group);
    tile.bodyMat.dispose();
    tile.faceMat.dispose();
    tile.haloMat.dispose();
  }

  // Full rebuild (new game, undo, resume).
  setState(grid, { animate = true } = {}) {
    this.finishAll();
    for (const t of this.tiles.values()) this._removeTile(t);
    this.tiles.clear();
    for (let i = 0; i < grid.length; i++) {
      if (grid[i] === 0) continue;
      const tile = this._createTile(i, grid[i]);
      this.tiles.set(i, tile);
      if (animate) {
        tile.group.scale.setScalar(0.001);
        this._tween({
          dur: ms(200), delay: REDUCED_MOTION ? 0 : Math.random() * 90,
          tick: (k) => tile.group.scale.setScalar(Math.max(0.001, easeOutBack(k))),
          done: () => tile.group.scale.setScalar(1),
        });
      }
    }
  }

  // Animate one engine move result.
  animateMove(result) {
    this.finishAll();
    const { moves, merges, spawn } = result;
    const next = new Map();
    const movedFrom = new Set(moves.map((m) => m.from));
    const mergeSources = new Set();
    for (const mg of merges) for (const s of mg.sources) mergeSources.add(s);

    for (const [cell, tile] of this.tiles) {
      if (!movedFrom.has(cell)) next.set(cell, tile);
    }

    for (const mv of moves) {
      const tile = this.tiles.get(mv.from);
      if (!tile) continue;
      const consumed = mergeSources.has(mv.from);
      tile.slide = { from: mv.from, to: mv.to };
      this._tween({
        dur: SLIDE_MS,
        tick: (k) => {
          if (!tile.slide) return;
          const a = this.cellPos(tile.slide.from, this._va);
          const b = this.cellPos(tile.slide.to, this._vb);
          tile.group.position.lerpVectors(a, b, easeOutCubic(k));
        },
        done: () => {
          tile.slide = null;
          this.cellPos(mv.to, tile.group.position);
          if (consumed) this._removeTile(tile);
        },
      });
      if (!consumed) {
        tile.cell = mv.to;
        next.set(mv.to, tile);
      }
    }

    for (const mg of merges) {
      const merged = this._createTile(mg.to, mg.value);
      merged.group.scale.setScalar(0.001);
      next.set(mg.to, merged);
      const p = paletteFor(mg.value);
      this._tween({
        dur: POP_MS, delay: SLIDE_MS - 10,
        onStart: () => {
          this._burst(mg.to, p.c, mg.value >= 128 ? 22 : 13);
          this._latticePulse = Math.min(1, this._latticePulse + (mg.value >= 64 ? 0.6 : 0.25));
        },
        tick: (k) => merged.group.scale.setScalar(Math.max(0.001, easeOutBack(k) * (1 + 0.16 * Math.sin(k * Math.PI)))),
        done: () => merged.group.scale.setScalar(1),
      });
      if (mg.value >= 512) this._punch();
    }

    if (spawn) {
      const tile = this._createTile(spawn.index, spawn.value);
      tile.group.scale.setScalar(0.001);
      next.set(spawn.index, tile);
      this._tween({
        dur: ms(160), delay: SLIDE_MS + 30,
        tick: (k) => tile.group.scale.setScalar(Math.max(0.001, easeOutBack(k))),
        done: () => tile.group.scale.setScalar(1),
      });
    }

    this.tiles = next;
  }

  _punch() {
    if (REDUCED_MOTION) return;
    this._tween({
      dur: 220,
      tick: (k) => { this._punchScale = 1 + 0.028 * Math.sin(k * Math.PI); },
      done: () => { this._punchScale = 1; },
    });
  }

  _burst(cell, colorHex, count) {
    if (REDUCED_MOTION) return;
    const n = count;
    const pos = new Float32Array(n * 3);
    const vel = [];
    const origin = this.cellPos(cell, new THREE.Vector3());
    for (let i = 0; i < n; i++) {
      pos[i * 3] = origin.x;
      pos[i * 3 + 1] = origin.y;
      pos[i * 3 + 2] = origin.z;
      const dir = new THREE.Vector3(
        Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1).normalize();
      vel.push(dir.multiplyScalar(1.6 + Math.random() * 2.4));
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      color: colorHex, size: 0.09, transparent: true, opacity: 0.95,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const points = new THREE.Points(geo, mat);
    this.board.add(points);
    this._bursts.push({ points, vel, life: 0, maxLife: 0.55 });
  }

  // ---------- layer-fan peek ----------

  // Fans the cube into three 3x3 slabs along the axis the camera looks down,
  // so peek reads as three boards instead of a uniformly exploded cloud.
  setPeek(on) {
    if (this._fanOn === on) return;
    this._fanOn = on;
    if (on && this._fanNextAxis === null) this._fan.axis = pickFanAxis(this._viewDir(), this._fan.axis);
    this._fanTo(on ? 1 : 0);
  }

  get peekOn() { return this._fanOn; }

  _viewDir() {
    const eye = this._untilted ?? this.camera.position;
    return this._vc.copy(this.controls.target).sub(eye).normalize();
  }

  _fanTo(target, dur = 260) {
    if (this._fanTween) this._fanTween.dead = true;
    const from = this._fan.amount;
    this._fanTween = this._tween({
      dur: ms(dur), sticky: true,
      tick: (k) => { this._fan.amount = from + (target - from) * easeOutCubic(k); },
      done: () => {
        this._fan.amount = target;
        this._fanTween = null;
        // a pending re-slice: the collapse landed, expand along the new axis
        if (target === 0 && this._fanNextAxis !== null) {
          this._fan.axis = this._fanNextAxis;
          this._fanNextAxis = null;
          if (this._fanOn) this._fanTo(1, 200);
        }
      },
    });
  }

  // ---------- gyro tilt-peek ----------

  // Target lean in radians. Applied on top of every OrbitControls update and
  // undone before the next one, so the controls never see it and their state
  // cannot drift. Swipes read the leaned camera on purpose (aim along what
  // you see); the keyboard mapping reads the untilted one.
  setTiltOffset(yaw, pitch) {
    this._tiltTarget.yaw = yaw;
    this._tiltTarget.pitch = pitch;
  }

  _applyTilt() {
    const t = this._tilt;
    if (Math.abs(t.yaw) < 1e-4 && Math.abs(t.pitch) < 1e-4) return;
    const off = this._va.copy(this.camera.position).sub(this.controls.target);
    off.applyAxisAngle(Y_UP, t.yaw);
    // cross(off, up): positive pitch raises the camera over the cube
    const right = this._vb.crossVectors(off, Y_UP).normalize();
    off.applyAxisAngle(right, t.pitch);
    this.camera.position.copy(this.controls.target).add(off);
    this.camera.lookAt(this.controls.target);
  }

  // ---------- camera-relative input mapping ----------

  // The six world directions with their current screen-pixel projections,
  // for swipe matching (see src/swipe.js). Uses the live camera: a swipe
  // aims along what the player sees, gyro lean included.
  swipeCandidates() {
    const w = this.container.clientWidth / 2;
    const h = this.container.clientHeight / 2;
    const out = [];
    const a = this._va.copy(this.controls.target).project(this.camera);
    for (const axis of [0, 1, 2]) {
      for (const sign of [1, -1]) {
        const b = this._vb.copy(this.controls.target);
        b.setComponent(axis, b.getComponent(axis) + sign);
        b.project(this.camera);
        // pointer space: y grows downward
        out.push({ axis, sign, x: (b.x - a.x) * w, y: -(b.y - a.y) * h });
      }
    }
    return out;
  }

  // Returns {up, down, left, right} as {axis, sign} in world space, snapped to axes.
  // Reads the untilted camera so gyro lean can never flip what a key means.
  cameraDirections() {
    const fwd = new THREE.Vector3();
    if (this._untilted) fwd.copy(this.controls.target).sub(this._untilted);
    else this.camera.getWorldDirection(fwd);
    fwd.y = 0;
    if (fwd.lengthSq() < 1e-8) fwd.set(0, 0, -1);
    fwd.normalize();
    const right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0));
    const snap = (v) => (Math.abs(v.x) >= Math.abs(v.z)
      ? { axis: 0, sign: v.x >= 0 ? 1 : -1 }
      : { axis: 2, sign: v.z >= 0 ? 1 : -1 });
    const flip = (d) => ({ axis: d.axis, sign: -d.sign });
    const away = snap(fwd);
    // right must be the perpendicular horizontal axis, or a 45-degree
    // azimuth would collapse two screen directions onto one world axis
    const r = away.axis === 0
      ? { axis: 2, sign: right.z >= 0 ? 1 : -1 }
      : { axis: 0, sign: right.x >= 0 ? 1 : -1 };
    return { up: away, down: flip(away), left: flip(r), right: r };
  }

  markActive() {
    this._lastInteract = performance.now();
    this.controls.autoRotate = false;
  }

  // ---------- animation loop ----------

  _tween(t) {
    const now = performance.now();
    const tw = {
      start: now + (t.delay || 0), dur: t.dur,
      tick: t.tick, done: t.done, onStart: t.onStart,
      started: false, dead: false, sticky: t.sticky || false,
    };
    this._tweens.push(tw);
    return tw;
  }

  finishAll() {
    const list = this._tweens;
    this._tweens = [];
    for (const t of list) {
      if (t.dead) continue;
      // sticky tweens (the layer fan) ride through moves instead of snapping
      if (t.sticky) { this._tweens.push(t); continue; }
      // complete the motion, but skip one-shot effects (bursts, pulses)
      // for tweens that never got to start: the move they belong to is gone
      t.tick && t.tick(1);
      t.done && t.done();
    }
  }

  update(dt) {
    const now = performance.now();

    const keep = [];
    for (const t of this._tweens) {
      if (t.dead) continue;
      if (now < t.start) { keep.push(t); continue; }
      if (!t.started) { t.started = true; t.onStart && t.onStart(); }
      const k = Math.min(1, (now - t.start) / t.dur);
      t.tick && t.tick(k);
      if (k >= 1) t.done && t.done();
      else keep.push(t);
    }
    this._tweens = keep;

    // re-slice the fan if the camera has swung to a different dominant axis
    const fan = this._fan;
    if (this._fanOn && this._fanNextAxis === null) {
      const a = pickFanAxis(this._viewDir(), fan.axis);
      if (a !== fan.axis) {
        this._fanNextAxis = a;
        this._fanTo(0, 160);
      }
    }

    this._updateFanOffsets();

    // settle static tiles onto the (possibly fanned) grid;
    // spin top/bottom numbers with the camera so they always read upright
    const az = this.controls.getAzimuthalAngle();
    for (const tile of this.tiles.values()) {
      if (!tile.slide) this.cellPos(tile.cell, tile.group.position);
      tile.topPlane.rotation.z = az;
      tile.bottomPlane.rotation.z = -az;
    }

    // auto-fit: shrink the board so the fanned spread stays in frame; portrait
    // gets extra shrink because the vertical-fov camera gives it less width
    const fitBoost = Math.max(1, 1.15 / this.camera.aspect);
    const fit = 1 - Math.min(0.5, FAN_FIT * fitBoost) * fan.amount;
    this.board.scale.setScalar(this._punchScale * fit);

    // the cube lattice hands off to per-slab cages as the fan opens
    for (let axis = 0; axis < this._fanCages.length; axis++) {
      const cage = this._fanCages[axis];
      cage.group.visible = axis === fan.axis && fan.amount > 0.001;
      if (!cage.group.visible) continue;
      for (let k = 0; k < cage.slabs.length; k++) {
        const slab = cage.slabs[k];
        slab.position.set(0, 0, 0);
        slab.position.setComponent(axis, (k - 1) * this.spacing);
        slab.position.add(this._fanOffsets[k]);
      }
    }
    this._cageInnerMat.opacity = 0.13 * fan.amount;
    this._cageOuterMat.opacity = 0.35 * fan.amount;

    // keep the fan-axis arrows and keycaps clear of the spread
    for (const g of this._gizmos.values()) {
      const ext = g.axis === fan.axis ? fan.amount * FAN_GAP : 0;
      g.cone.position.copy(g.dir).multiplyScalar(2.3 + ext);
      g.sprite.position.copy(g.dir).multiplyScalar(2.78 + ext);
    }
    this._updateGizmoLetters();
    this._updateOcclusion(dt);

    // particles
    const keepBursts = [];
    for (const b of this._bursts) {
      b.life += dt;
      const attr = b.points.geometry.getAttribute('position');
      for (let i = 0; i < b.vel.length; i++) {
        attr.array[i * 3] += b.vel[i].x * dt;
        attr.array[i * 3 + 1] += b.vel[i].y * dt;
        attr.array[i * 3 + 2] += b.vel[i].z * dt;
        b.vel[i].multiplyScalar(1 - 2.4 * dt);
      }
      attr.needsUpdate = true;
      b.points.material.opacity = Math.max(0, 0.95 * (1 - b.life / b.maxLife));
      if (b.life >= b.maxLife) {
        this.board.remove(b.points);
        b.points.geometry.dispose();
        b.points.material.dispose();
      } else keepBursts.push(b);
    }
    this._bursts = keepBursts;

    // lattice breathing + merge pulse decay, fading out as the fan opens
    this._latticePulse = Math.max(0, this._latticePulse - dt * 1.6);
    const breathe = REDUCED_MOTION ? 0 : 0.02 * Math.sin(now * 0.0011);
    const solid = 1 - fan.amount;
    this._latticeInnerMat.opacity = (0.13 + breathe + this._latticePulse * 0.18) * solid;
    this._latticeOuterMat.opacity = (0.35 + breathe + this._latticePulse * 0.3) * solid;
    this.floorGlow.material.opacity = 0.5 + this._latticePulse * 0.35;

    if (!REDUCED_MOTION) this.stars.rotation.y += dt * 0.004;

    // attract mode after 10s idle; never while the player is reading the fan
    if (!REDUCED_MOTION && now - this._lastInteract > 10000 && fan.amount === 0) {
      this.controls.autoRotate = true;
    }

    // ease the lean here; the wrapped controls.update applies it
    const ease = Math.min(1, dt * 7);
    this._tilt.yaw += (this._tiltTarget.yaw - this._tilt.yaw) * ease;
    this._tilt.pitch += (this._tiltTarget.pitch - this._tilt.pitch) * ease;
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  // x-ray: a tile sitting on the sight line between the camera and another
  // tile fades out so the cube's interior stays readable
  _updateOcclusion(dt) {
    const cam = this.camera.position;
    const list = this._occList;
    list.length = 0;
    for (const t of this.tiles.values()) list.push(t);
    this._occluders.clear();
    for (let i = 0; i < list.length; i++) {
      const toB = this._va.copy(list[i].group.position).sub(cam);
      const dB = toB.length();
      toB.divideScalar(dB);
      for (let j = 0; j < list.length; j++) {
        if (i === j) continue;
        const A = list[j];
        const toA = this._vb.copy(A.group.position).sub(cam);
        const t = toA.dot(toB);
        if (t <= 0 || t >= dB - 0.5) continue;
        const missSq = toA.lengthSq() - t * t;
        if (missSq < 0.36) this._occluders.add(A);
      }
    }
    const k = Math.min(1, dt * 9);
    // the fan already untangles sight lines; x-ray off so slabs read solid
    const faded = 0.3 + 0.7 * this._fan.amount;
    for (const tile of list) {
      const target = this._occluders.has(tile) ? faded : 1;
      tile.fade += (target - tile.fade) * k;
      tile.bodyMat.opacity = tile.fade;
      tile.faceMat.opacity = tile.fade;
      tile.haloMat.opacity = tile.baseHalo * tile.fade;
    }
  }

  onResize() {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  // rebuild canvas textures once the web font is ready
  refreshTextures() {
    for (const [value, m] of this._matCache) {
      const p = paletteFor(value);
      const old = m.face.map;
      m.face.map = makeNumberTexture(value, p.text);
      m.face.needsUpdate = true;
      old && old.dispose();
    }
    // live tiles hold clones of the cached face material; swap their maps too
    for (const tile of this.tiles.values()) {
      const fresh = this._matCache.get(tile.value) || this._matCache.get(4096);
      if (!fresh) continue;
      tile.faceMat.map = fresh.face.map;
      tile.faceMat.needsUpdate = true;
    }
    for (const [letter, m] of this._keyMats) {
      const old = m.map;
      m.map = makeKeyTexture(letter);
      m.needsUpdate = true;
      old && old.dispose();
    }
  }

  _va = new THREE.Vector3();
  _vb = new THREE.Vector3();
  _vc = new THREE.Vector3();
  _occList = [];
  _occluders = new Set();
  _tilt = { yaw: 0, pitch: 0 };
  _tiltTarget = { yaw: 0, pitch: 0 };
  _untilted = null;
  _fan = { amount: 0, axis: 2 };
  _fanOn = false;
  _fanTween = null;
  _fanNextAxis = null;
  _fanOffsets = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  _vd = new THREE.Vector3();
  _ve = new THREE.Vector3();
  _fanPrevLift = new THREE.Vector3(0, 1, 0);
  _punchScale = 1;
}
