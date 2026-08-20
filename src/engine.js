// 2048³ core engine. Pure logic, no DOM, no three.js. Runs in Node and the browser.

export const SIZE = 3;
export const CELLS = SIZE * SIZE * SIZE;
export const WIN_VALUE = 2048;
export const SPAWN_FOUR_CHANCE = 0.1;

// Directions are world-axis moves: tiles slide toward the face pointed at by (axis, sign).
export const DIRECTIONS = {
  left:    { axis: 0, sign: -1 },
  right:   { axis: 0, sign: +1 },
  down:    { axis: 1, sign: -1 },
  up:      { axis: 1, sign: +1 },
  back:    { axis: 2, sign: -1 }, // -z
  forward: { axis: 2, sign: +1 }, // +z
};

export function idx(x, y, z) {
  return x + y * SIZE + z * SIZE * SIZE;
}

export function coords(i) {
  return [i % SIZE, Math.floor(i / SIZE) % SIZE, Math.floor(i / (SIZE * SIZE))];
}

// All lines (arrays of cell indices) along `axis`, ordered so position 0 is the
// cell tiles slide toward when moving with `sign`.
function linesFor(axis, sign) {
  const lines = [];
  for (let u = 0; u < SIZE; u++) {
    for (let v = 0; v < SIZE; v++) {
      const line = [];
      for (let k = 0; k < SIZE; k++) {
        const a = sign > 0 ? SIZE - 1 - k : k;
        const c = [0, 0, 0];
        c[axis] = a;
        c[(axis + 1) % 3] = u;
        c[(axis + 2) % 3] = v;
        line.push(idx(c[0], c[1], c[2]));
      }
      lines.push(line);
    }
  }
  return lines;
}

// Precomputed for all 6 directions, keyed by `${axis}:${sign}`.
const LINE_CACHE = new Map();
for (const { axis, sign } of Object.values(DIRECTIONS)) {
  LINE_CACHE.set(`${axis}:${sign}`, linesFor(axis, sign));
}

export class Game {
  constructor(rng = Math.random) {
    this.rng = rng;
    this.grid = new Array(CELLS).fill(0);
    this.score = 0;
  }

  static newGame(rng = Math.random) {
    const g = new Game(rng);
    g.spawn();
    g.spawn();
    return g;
  }

  static fromState(state, rng = Math.random) {
    const g = new Game(rng);
    g.grid = state.grid.slice();
    g.score = state.score;
    return g;
  }

  serialize() {
    return { grid: this.grid.slice(), score: this.score };
  }

  emptyCells() {
    const out = [];
    for (let i = 0; i < CELLS; i++) if (this.grid[i] === 0) out.push(i);
    return out;
  }

  spawn() {
    const empty = this.emptyCells();
    if (empty.length === 0) return null;
    const index = empty[Math.floor(this.rng() * empty.length)];
    const value = this.rng() < SPAWN_FOUR_CHANCE ? 4 : 2;
    this.grid[index] = value;
    return { index, value };
  }

  maxTile() {
    let m = 0;
    for (let i = 0; i < CELLS; i++) if (this.grid[i] > m) m = this.grid[i];
    return m;
  }

  // Attempt a move. Returns null if nothing slides, otherwise an event object:
  // { gain, moves: [{from,to,value}], merges: [{sources:[a,b],to,value}], spawn, over }
  // moves covers every tile that changes cell, including both halves of a merge.
  move(dir) {
    const lines = LINE_CACHE.get(`${dir.axis}:${dir.sign}`);
    const next = new Array(CELLS).fill(0);
    const moves = [];
    const merges = [];
    let gain = 0;
    let moved = false;

    for (const line of lines) {
      // slots: [{value, srcs}] compacted toward position 0
      const slots = [];
      for (const cell of line) {
        const v = this.grid[cell];
        if (v === 0) continue;
        const last = slots[slots.length - 1];
        if (last && last.value === v && last.srcs.length === 1) {
          last.value = v * 2;
          last.srcs.push(cell);
        } else {
          slots.push({ value: v, srcs: [cell] });
        }
      }
      for (let s = 0; s < slots.length; s++) {
        const slot = slots[s];
        const dest = line[s];
        next[dest] = slot.value;
        if (slot.srcs.length === 2) {
          gain += slot.value;
          moved = true;
          merges.push({ sources: slot.srcs.slice(), to: dest, value: slot.value });
          for (const src of slot.srcs) {
            moves.push({ from: src, to: dest, value: this.grid[src] });
          }
        } else {
          const src = slot.srcs[0];
          if (src !== dest) {
            moved = true;
            moves.push({ from: src, to: dest, value: slot.value });
          }
        }
      }
    }

    if (!moved) return null;

    this.grid = next;
    this.score += gain;
    const spawn = this.spawn();
    return { gain, moves, merges, spawn, over: !this.canMove() };
  }

  canMove() {
    for (let i = 0; i < CELLS; i++) if (this.grid[i] === 0) return true;
    for (let z = 0; z < SIZE; z++) {
      for (let y = 0; y < SIZE; y++) {
        for (let x = 0; x < SIZE; x++) {
          const v = this.grid[idx(x, y, z)];
          if (x + 1 < SIZE && this.grid[idx(x + 1, y, z)] === v) return true;
          if (y + 1 < SIZE && this.grid[idx(x, y + 1, z)] === v) return true;
          if (z + 1 < SIZE && this.grid[idx(x, y, z + 1)] === v) return true;
        }
      }
    }
    return false;
  }
}
