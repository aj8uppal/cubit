import { Game, DIRECTIONS, WIN_VALUE, CELLS } from './engine.js';
import { SceneView } from './render.js';
import { Sound } from './audio.js';
import { TiltControl } from './tilt.js';
import { pickSwipe } from './swipe.js';

const LS = {
  state: 'cubed2048.state',
  best: 'cubed2048.best',
  muted: 'cubed2048.muted',
  seen: 'cubed2048.helpSeen',
  tilt: 'cubed2048.tilt',
};

// localStorage can throw in sandboxed iframes and private modes
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* unavailable */ } },
  remove(k) { try { localStorage.removeItem(k); } catch { /* unavailable */ } },
};

const $ = (id) => document.getElementById(id);
const el = {
  stage: $('stage'), score: $('score'), best: $('best'),
  btnNew: $('btn-new'), btnUndo: $('btn-undo'), btnSound: $('btn-sound'), btnHelp: $('btn-help'),
  btnUp: $('btn-up'), btnDown: $('btn-down'), btnTilt: $('btn-tilt'),
  hint: $('hint'), overlay: $('overlay'), help: $('help'), toast: $('toast'),
  overlayTitle: $('overlay-title'), overlaySub: $('overlay-sub'),
  overlayStats: $('overlay-stats'), overlayActions: $('overlay-actions'),
};

let view;
try {
  view = new SceneView(el.stage);
} catch (err) {
  showFatal();
  throw err;
}
const sound = new Sound();

let game;
let best = Math.floor(Number(store.get(LS.best) || 0));
if (!Number.isFinite(best) || best < 0) best = 0;
let won = false;
let ended = false;
let undoStack = [];
let movedOnce = false;
let restartArmed = false;
let toastTimer = null;
let overlayTimer = null;
let mergeSoundTimer = null;

sound.setMuted(store.get(LS.muted) === '1');
el.btnSound.classList.toggle('muted', sound.muted);

// ---------- persistence ----------

function save() {
  store.set(LS.state, JSON.stringify({ state: game.serialize(), won }));
  store.set(LS.best, String(best));
}

function clearSave() {
  store.remove(LS.state);
}

const isTileValue = (v) => v === 0
  || (Number.isInteger(v) && v >= 2 && v <= 2 ** 30 && Number.isInteger(Math.log2(v)));

function load() {
  try {
    const raw = store.get(LS.state);
    if (!raw) return false;
    const data = JSON.parse(raw);
    const grid = data?.state?.grid;
    const score = data?.state?.score;
    if (!Array.isArray(grid) || grid.length !== CELLS) return false;
    if (!grid.every(isTileValue) || !grid.some((v) => v > 0)) return false;
    if (!Number.isInteger(score) || score < 0) return false;
    game = Game.fromState({ grid, score });
    if (!game.canMove()) return false;
    won = Boolean(data.won);
    return true;
  } catch {
    return false;
  }
}

// ---------- UI helpers ----------

function setScore(value, gain = 0) {
  el.score.textContent = value;
  if (value > best) {
    best = value;
    el.best.textContent = best;
  }
  if (gain > 0) {
    const pop = document.createElement('span');
    pop.className = 'score-pop';
    pop.textContent = `+${gain}`;
    el.score.parentElement.appendChild(pop);
    setTimeout(() => pop.remove(), 850);
  }
}

function toast(msg, ms = 1800) {
  el.toast.textContent = msg;
  el.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.toast.classList.remove('show'), ms);
}

function updateUndoBtn() {
  el.btnUndo.disabled = undoStack.length === 0;
}

function overlayOpen() {
  return !el.overlay.classList.contains('hidden') || !el.help.classList.contains('hidden');
}

function showOverlay({ title, gold = false, sub = '', stats = [], actions = [] }) {
  el.overlayTitle.textContent = title;
  el.overlayTitle.classList.toggle('gold', gold);
  el.overlaySub.textContent = sub;
  el.overlayStats.textContent = '';
  for (const s of stats) {
    const d = document.createElement('div');
    d.className = 'stat';
    const num = document.createElement('div');
    num.className = 'num';
    num.textContent = String(s.value);
    const lbl = document.createElement('div');
    lbl.className = 'lbl';
    lbl.textContent = s.label;
    d.append(num, lbl);
    el.overlayStats.appendChild(d);
  }
  el.overlayActions.innerHTML = '';
  for (const a of actions) {
    const b = document.createElement('button');
    b.className = a.primary ? 'btn primary' : 'btn';
    b.textContent = a.label;
    b.addEventListener('click', a.fn);
    el.overlayActions.appendChild(b);
  }
  el.overlay.classList.remove('hidden');
}

function hideOverlay() {
  el.overlay.classList.add('hidden');
}

function shareScore() {
  const text = `I scored ${game.score} in CUBIT, the 3D 2048. Can you beat me?`;
  const url = location.href;
  if (navigator.share) {
    navigator.share({ title: 'CUBIT', text, url }).catch(() => {});
  } else {
    navigator.clipboard?.writeText(`${text} ${url}`)
      .then(() => toast('Copied to clipboard — go brag'))
      .catch(() => toast('Could not copy'));
  }
}

// ---------- game flow ----------

function newGame() {
  clearTimeout(overlayTimer);
  clearTimeout(mergeSoundTimer);
  restartArmed = false;
  game = Game.newGame();
  won = false;
  ended = false;
  undoStack = [];
  movedOnce = false;
  el.hint.classList.remove('faded');
  updateUndoBtn();
  hideOverlay();
  setScore(0);
  el.best.textContent = best;
  view.setState(game.grid, { animate: true });
  save();
}

function showFatal() {
  showOverlay({
    title: 'Cannot start 3D',
    sub: 'This browser could not create a WebGL context. Try updating the browser or enabling hardware acceleration.',
    actions: [{ label: 'Reload', primary: true, fn: () => location.reload() }],
  });
}

function showGameOver() {
  sound.lose();
  clearSave();
  const actions = [
    { label: 'Try again', primary: true, fn: newGame },
    { label: 'Share score', fn: shareScore },
  ];
  if (undoStack.length > 0) {
    actions.splice(1, 0, {
      label: 'Undo last move',
      fn: () => {
        hideOverlay();
        undo(true);
      },
    });
  }
  showOverlay({
    title: 'Game over',
    sub: 'The cube is full. No merges left.',
    stats: [
      { value: game.score, label: 'Score' },
      { value: best, label: 'Best' },
      { value: game.maxTile(), label: 'Top tile' },
    ],
    actions,
  });
}

function showWin() {
  sound.win();
  showOverlay({
    title: 'CUBED!',
    gold: true,
    sub: 'You built the 2048 tile in three dimensions. Legend.',
    stats: [{ value: game.score, label: 'Score' }],
    actions: [
      {
        label: 'Keep going',
        primary: true,
        fn: () => {
          hideOverlay();
          // the winning move can also fill the cube
          if (ended) overlayTimer = setTimeout(showGameOver, 350);
        },
      },
      { label: 'Share', fn: shareScore },
      { label: 'New game', fn: newGame },
    ],
  });
}

function doMove(dir) {
  if (ended || overlayOpen()) return;
  view.markActive();
  const prev = game.serialize();
  const result = game.move(dir);
  if (!result) return;

  undoStack.push({ state: prev, won });
  if (undoStack.length > 60) undoStack.shift();
  updateUndoBtn();

  view.animateMove(result);
  view.flashDir(dir);
  sound.move();
  if (result.merges.length) {
    const top = Math.max(...result.merges.map((m) => m.value));
    mergeSoundTimer = setTimeout(() => sound.merge(top), 110);
  }
  setScore(game.score, result.gain);

  if (!movedOnce) {
    movedOnce = true;
    el.hint.classList.add('faded');
  }

  if (result.over) ended = true;
  if (!won && game.maxTile() >= WIN_VALUE) {
    won = true;
    save();
    overlayTimer = setTimeout(showWin, 550);
    return;
  }
  save();
  if (result.over) overlayTimer = setTimeout(showGameOver, 650);
}

function undo(force = false) {
  if (undoStack.length === 0 || (!force && overlayOpen())) return;
  view.markActive();
  clearTimeout(overlayTimer);
  clearTimeout(mergeSoundTimer);
  const snap = undoStack.pop();
  game = Game.fromState(snap.state);
  won = snap.won;
  ended = false;
  updateUndoBtn();
  view.setState(game.grid, { animate: false });
  setScore(game.score);
  sound.undo();
  save();
}

// ---------- input ----------

function armRestart() {
  if (restartArmed || game.score === 0) {
    newGame();
    restartArmed = false;
    return;
  }
  restartArmed = true;
  toast('Press again to restart');
  setTimeout(() => { restartArmed = false; }, 1600);
}

function toggleMute() {
  sound.setMuted(!sound.muted);
  el.btnSound.classList.toggle('muted', sound.muted);
  store.set(LS.muted, sound.muted ? '1' : '0');
  if (!sound.muted) sound.spawn();
}

function toggleHelp(force) {
  const show = force !== undefined ? force : el.help.classList.contains('hidden');
  el.help.classList.toggle('hidden', !show);
}

// ---------- gyro tilt-peek ----------

const tilt = new TiltControl((yaw, pitch) => view.setTiltOffset(yaw, pitch));

function setTiltUI(on) {
  el.btnTilt.classList.toggle('active', on);
  el.btnTilt.setAttribute('aria-pressed', on ? 'true' : 'false');
}

async function toggleTilt() {
  if (tilt.enabled) {
    tilt.disable();
    setTiltUI(false);
    store.set(LS.tilt, '0');
    return;
  }
  const ok = await tilt.enable();
  if (!ok) {
    toast('Motion access was denied');
    return;
  }
  setTiltUI(true);
  store.set(LS.tilt, '1');
  toast('Tilt to peek — it recenters to how you hold the phone');
}

const touchDevice = window.matchMedia?.('(pointer: coarse)').matches;
if (touchDevice && TiltControl.supported()) {
  el.btnTilt.classList.remove('gone');
  el.btnTilt.addEventListener('click', () => { sound.ensure(); toggleTilt(); });
  // iOS needs a tap for its permission prompt, so only resume silently
  // where enabling is allowed to happen without one
  if (store.get(LS.tilt) === '1' && !TiltControl.needsPermission()) {
    tilt.enable().then((ok) => setTiltUI(ok));
  }
}

window.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.repeat && e.code !== 'Space') return;
  // let Space activate a focused button instead of peeking
  if (e.code === 'Space' && e.target instanceof HTMLElement && e.target.tagName === 'BUTTON') return;

  if (e.code === 'Escape') {
    toggleHelp(false);
    return;
  }
  if (!el.help.classList.contains('hidden')) {
    if (e.key === 'h' || e.key === '?') toggleHelp(false);
    return;
  }

  const cam = view.cameraDirections();
  const map = {
    ArrowLeft: cam.left, a: cam.left,
    ArrowRight: cam.right, d: cam.right,
    ArrowUp: cam.up, w: cam.up,
    ArrowDown: cam.down, s: cam.down,
    e: DIRECTIONS.up, PageUp: DIRECTIONS.up,
    q: DIRECTIONS.down, PageDown: DIRECTIONS.down,
  };
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;

  if (map[key]) {
    e.preventDefault();
    sound.ensure();
    doMove(map[key]);
  } else if (e.code === 'Space') {
    e.preventDefault();
    if (!e.repeat) view.setPeek(true);
  } else if (key === 'z') {
    undo();
  } else if (key === 'n') {
    armRestart();
  } else if (key === 'm') {
    toggleMute();
  } else if (key === 'h' || key === '?') {
    toggleHelp();
  }
});

window.addEventListener('keyup', (e) => {
  if (e.code === 'Space') view.setPeek(false);
});
window.addEventListener('blur', () => view.setPeek(false));

// touch swipe: one finger slides tiles, two fingers orbit (handled by OrbitControls)
let swipe = null;
const activeTouches = new Set();
el.stage.addEventListener('pointerdown', (e) => {
  sound.ensure();
  view.markActive();
  if (e.pointerType !== 'touch') return;
  activeTouches.add(e.pointerId);
  // any extra finger cancels swiping until all fingers lift
  swipe = activeTouches.size === 1
    ? { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now() }
    : null;
});
el.stage.addEventListener('pointerup', (e) => {
  activeTouches.delete(e.pointerId);
  if (!swipe || e.pointerId !== swipe.id) return;
  const dx = e.clientX - swipe.x;
  const dy = e.clientY - swipe.y;
  const dt = performance.now() - swipe.t;
  swipe = null;
  const dist = Math.hypot(dx, dy);
  if (dist < 26 || dt > 700) return;
  // match the swipe against where each slide direction actually points on
  // screen, so swiping along a lattice edge does what it looks like and
  // straight up / down reaches the vertical axis
  const dir = pickSwipe(dx, dy, view.swipeCandidates());
  if (dir) doMove(dir);
});
el.stage.addEventListener('pointercancel', (e) => {
  activeTouches.delete(e.pointerId);
  swipe = null;
});

el.btnNew.addEventListener('click', () => { sound.ensure(); armRestart(); });
el.btnUndo.addEventListener('click', () => { sound.ensure(); undo(); });
el.btnSound.addEventListener('click', () => { sound.ensure(); toggleMute(); });
el.btnHelp.addEventListener('click', () => toggleHelp());
$('btn-help-close').addEventListener('click', () => toggleHelp(false));
el.btnUp.addEventListener('click', () => { sound.ensure(); doMove(DIRECTIONS.up); });
el.btnDown.addEventListener('click', () => { sound.ensure(); doMove(DIRECTIONS.down); });
el.help.addEventListener('click', (e) => { if (e.target === el.help) toggleHelp(false); });

// ---------- boot ----------

el.best.textContent = best;
if (load()) {
  setScore(game.score);
  view.setState(game.grid, { animate: true });
} else {
  newGame();
}

if (!store.get(LS.seen)) {
  toggleHelp(true);
  store.set(LS.seen, '1');
}

document.fonts?.ready.then(() => view.refreshTextures());

// E2E hook, only on ?debug=1
if (new URLSearchParams(location.search).get('debug') === '1') {
  window.__c3 = {
    get game() { return game; },
    view,
    doMove,
    setGrid(grid, score = 0) {
      game.grid = grid.slice();
      game.score = score;
      view.setState(game.grid, { animate: false });
      setScore(score);
    },
  };
}

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  view.update(dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
