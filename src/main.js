import { Game, DIRECTIONS, WIN_VALUE, CELLS } from './engine.js';
import { SceneView } from './render.js';
import { Sound } from './audio.js';
import { TiltControl } from './tilt.js';
import { pickSwipe } from './swipe.js';
import { mulberry32, randomSeed, isValidSeed } from './prng.js';
import { replayRun, charForDir, isValidMoveLog, MAX_MOVES } from './replay.js';
import { submitScore, fetchLeaderboard, warmUp } from './board.js';

const LS = {
  state: 'cubed2048.state',
  best: 'cubed2048.best',
  muted: 'cubed2048.muted',
  seen: 'cubed2048.helpSeen',
  tilt: 'cubed2048.tilt',
  name: 'cubed2048.name',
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
  btnPeek: $('btn-peek'),
  overlayTitle: $('overlay-title'), overlaySub: $('overlay-sub'),
  overlayStats: $('overlay-stats'), overlayActions: $('overlay-actions'),
  overlayExtra: $('overlay-extra'),
  btnBoard: $('btn-board'), board: $('board'), boardList: $('board-list'),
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
// Ranked runs replay a seeded rng + move log server-side; run is null when the
// game can no longer be verified (legacy save, debug edits, absurd length).
let run = null;
let rng = Math.random;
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
  store.set(LS.state, JSON.stringify({
    state: game.serialize(),
    won,
    run: run ? { seed: run.seed, moves: run.moves.join('') } : null,
  }));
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

    // A ranked run restores by replaying its log, which also rebuilds the rng
    // stream and the undo stack. Any mismatch falls back to unranked play.
    const savedRun = data.run;
    if (savedRun && isValidSeed(savedRun.seed) && isValidMoveLog(savedRun.moves)) {
      try {
        const r = replayRun(savedRun.seed, savedRun.moves);
        const sameBoard = r.game.score === score && r.game.grid.every((v, i) => v === grid[i]);
        if (sameBoard && r.game.canMove()) {
          game = r.game;
          rng = r.rng;
          won = r.won;
          run = { seed: savedRun.seed, moves: savedRun.moves.split('') };
          undoStack = r.undoStack;
          return true;
        }
      } catch { /* corrupt log: restore unranked below */ }
    }

    game = Game.fromState({ grid, score });
    if (!game.canMove()) return false;
    won = Boolean(data.won);
    rng = Math.random;
    run = null;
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
  return !el.overlay.classList.contains('hidden')
    || !el.help.classList.contains('hidden')
    || !el.board.classList.contains('hidden');
}

function showOverlay({ title, gold = false, sub = '', stats = [], content = null, actions = [] }) {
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
  el.overlayExtra.textContent = '';
  if (content) el.overlayExtra.appendChild(content);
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

// ---------- leaderboard ----------

let boardCache = null;
let boardSeq = 0;

function boardNote(text) {
  const li = document.createElement('li');
  li.className = 'board-empty';
  li.textContent = text;
  return li;
}

async function renderBoard() {
  const seq = ++boardSeq;
  el.boardList.textContent = '';
  const cached = boardCache && Date.now() - boardCache.at < 30000;
  if (!cached) el.boardList.appendChild(boardNote('Loading…'));
  const data = cached ? boardCache.data : await fetchLeaderboard();
  if (seq !== boardSeq) return; // a newer render superseded this fetch
  if (data && !cached) boardCache = { at: Date.now(), data };
  el.boardList.textContent = '';
  if (!data) {
    el.boardList.appendChild(boardNote('Could not reach the leaderboard.'));
    return;
  }
  if (data.top.length === 0) {
    el.boardList.appendChild(boardNote('No scores yet. Be the first.'));
    return;
  }
  data.top.forEach((r, i) => {
    const li = document.createElement('li');
    li.className = 'board-row';
    if (r.moveCount && r.at) {
      li.title = `${r.moveCount.toLocaleString()} moves · ${new Date(r.at).toLocaleDateString()}`;
    }
    const rank = document.createElement('span');
    rank.className = 'rank';
    rank.textContent = `${i + 1}`;
    const name = document.createElement('span');
    name.className = 'bname';
    name.textContent = r.name;
    const tile = document.createElement('span');
    tile.className = 'btile';
    tile.textContent = r.maxTile;
    const score = document.createElement('span');
    score.className = 'bscore';
    score.textContent = r.score;
    li.append(rank, name, tile, score);
    el.boardList.appendChild(li);
  });
}

function toggleBoard(force) {
  const show = force !== undefined ? force : el.board.classList.contains('hidden');
  el.board.classList.toggle('hidden', !show);
  if (show) renderBoard();
}

// Name entry + submit button for the game-over overlay. Captures the finished
// run up front so a post-overlay undo can't mutate what gets submitted.
function buildSubmitBox() {
  if (!run || run.moves.length === 0 || game.score <= 0) return null;
  const seed = run.seed;
  const moves = run.moves.join('');
  const box = document.createElement('div');
  box.className = 'submit-box';
  const row = document.createElement('div');
  row.className = 'submit-row';
  const input = document.createElement('input');
  input.className = 'name-input';
  input.maxLength = 24;
  input.placeholder = 'Your name';
  input.autocomplete = 'off';
  input.value = store.get(LS.name) || '';
  const btn = document.createElement('button');
  btn.className = 'btn primary';
  btn.textContent = 'Submit score';
  const msg = document.createElement('p');
  msg.className = 'submit-msg';
  const doSubmit = async () => {
    const name = input.value.trim();
    if (!name) { input.focus(); return; }
    store.set(LS.name, name);
    input.disabled = true;
    btn.disabled = true;
    btn.textContent = 'Submitting…';
    const res = await submitScore(seed, name, moves);
    if (res.ok) {
      row.remove();
      msg.textContent = `#${res.rank} on the global board`;
      msg.classList.add('ok');
      boardCache = null;
    } else {
      input.disabled = false;
      btn.disabled = false;
      btn.textContent = 'Submit score';
      msg.textContent = res.error;
    }
  };
  btn.addEventListener('click', doSubmit);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') doSubmit(); });
  row.append(input, btn);
  box.append(row, msg);
  return box;
}

// ---------- game flow ----------

function newGame() {
  clearTimeout(overlayTimer);
  clearTimeout(mergeSoundTimer);
  restartArmed = false;
  const seed = randomSeed();
  rng = mulberry32(seed);
  game = Game.newGame(rng);
  run = { seed, moves: [] };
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
    content: buildSubmitBox(),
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

  if (run) {
    const ch = charForDir(dir);
    if (ch && run.moves.length < MAX_MOVES) run.moves.push(ch);
    else run = null;
  }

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
  game = Game.fromState(snap.state, rng);
  won = snap.won;
  ended = false;
  if (run) {
    if (run.moves.length < MAX_MOVES) run.moves.push('z');
    else run = null;
  }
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

// ---------- layer-fan peek ----------

// Space is hold-to-fan; the touch button latches. Either source opens the fan.
let peekHold = false;
let peekLatch = false;

function applyPeek() {
  view.setPeek(peekHold || peekLatch);
}

el.btnPeek.addEventListener('click', () => {
  sound.ensure();
  view.markActive();
  peekLatch = !peekLatch;
  el.btnPeek.classList.toggle('active', peekLatch);
  el.btnPeek.setAttribute('aria-pressed', peekLatch ? 'true' : 'false');
  applyPeek();
});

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
  if (e.target instanceof HTMLElement && e.target.tagName === 'INPUT') return;
  if (e.repeat && e.code !== 'Space') return;
  // let Space activate a focused button instead of peeking
  if (e.code === 'Space' && e.target instanceof HTMLElement && e.target.tagName === 'BUTTON') return;

  if (e.code === 'Escape') {
    toggleHelp(false);
    toggleBoard(false);
    return;
  }
  if (!el.help.classList.contains('hidden')) {
    if (e.key === 'h' || e.key === '?') toggleHelp(false);
    return;
  }
  if (!el.board.classList.contains('hidden')) {
    if (e.key === 'l' || e.key === 'L') toggleBoard(false);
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
    if (!e.repeat) { peekHold = true; applyPeek(); }
  } else if (key === 'z') {
    undo();
  } else if (key === 'n') {
    armRestart();
  } else if (key === 'm') {
    toggleMute();
  } else if (key === 'h' || key === '?') {
    toggleHelp();
  } else if (key === 'l') {
    toggleBoard();
  }
});

window.addEventListener('keyup', (e) => {
  if (e.code === 'Space') { peekHold = false; applyPeek(); }
});
window.addEventListener('blur', () => { peekHold = false; applyPeek(); });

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
el.btnBoard.addEventListener('click', () => toggleBoard());
$('btn-board-close').addEventListener('click', () => toggleBoard(false));
el.board.addEventListener('click', (e) => { if (e.target === el.board) toggleBoard(false); });
el.btnUp.addEventListener('click', () => { sound.ensure(); doMove(DIRECTIONS.up); });
el.btnDown.addEventListener('click', () => { sound.ensure(); doMove(DIRECTIONS.down); });
el.help.addEventListener('click', (e) => { if (e.target === el.help) toggleHelp(false); });

// ---------- boot ----------

warmUp();
el.best.textContent = best;
if (load()) {
  setScore(game.score);
  updateUndoBtn();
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
      run = null; // board edited outside the move log: no longer verifiable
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
