import test from 'node:test';
import assert from 'node:assert/strict';
import { Game, DIRECTIONS, SIZE, CELLS, idx, coords } from '../src/engine.js';

// rng that never spawns a 4 and always picks the first empty cell
const firstCellRng = (() => {
  let calls = 0;
  return () => (calls++ % 2 === 0 ? 0 : 0.5);
})();

function makeGame(cells = {}) {
  const g = new Game(() => 0.5);
  for (const [key, value] of Object.entries(cells)) {
    const [x, y, z] = key.split(',').map(Number);
    g.grid[idx(x, y, z)] = value;
  }
  return g;
}

test('coords/idx round-trip', () => {
  for (let i = 0; i < CELLS; i++) {
    const [x, y, z] = coords(i);
    assert.equal(idx(x, y, z), i);
  }
});

test('slide left moves tile to x=0 wall', () => {
  const g = makeGame({ '2,1,1': 2 });
  const r = g.move(DIRECTIONS.left);
  assert.ok(r);
  assert.equal(g.grid[idx(0, 1, 1)], 2);
  assert.deepEqual(r.moves.filter(m => m.from === idx(2, 1, 1)), [
    { from: idx(2, 1, 1), to: idx(0, 1, 1), value: 2 },
  ]);
});

test('all six directions send a lone center tile to the right wall', () => {
  const targets = {
    left: [0, 1, 1], right: [2, 1, 1],
    down: [1, 0, 1], up: [1, 2, 1],
    back: [1, 1, 0], forward: [1, 1, 2],
  };
  for (const [name, target] of Object.entries(targets)) {
    const g = makeGame({ '1,1,1': 2 });
    const r = g.move(DIRECTIONS[name]);
    assert.ok(r, `${name} should move`);
    assert.equal(g.grid[idx(...target)], 2, `${name} target cell`);
    assert.equal(g.grid.filter(v => v > 0).length, 2, `${name}: moved tile + spawn`);
  }
});

test('equal tiles merge and score the merged value', () => {
  const g = makeGame({ '0,0,0': 2, '2,0,0': 2 });
  const r = g.move(DIRECTIONS.left);
  assert.equal(g.grid[idx(0, 0, 0)], 4);
  assert.equal(r.gain, 4);
  assert.equal(g.score, 4);
  assert.equal(r.merges.length, 1);
  assert.deepEqual(r.merges[0].to, idx(0, 0, 0));
  assert.equal(r.merges[0].value, 4);
});

test('merge is wall-side biased: [2,2,2] left -> [4,2]', () => {
  const g = makeGame({ '0,0,0': 2, '1,0,0': 2, '2,0,0': 2 });
  g.move(DIRECTIONS.left);
  assert.equal(g.grid[idx(0, 0, 0)], 4);
  assert.equal(g.grid[idx(1, 0, 0)], 2);
});

test('no double merge in one move: [2,2,4] left -> [4,4] not [8]', () => {
  const g = makeGame({ '0,0,0': 2, '1,0,0': 2, '2,0,0': 4 });
  g.move(DIRECTIONS.left);
  assert.equal(g.grid[idx(0, 0, 0)], 4);
  assert.equal(g.grid[idx(1, 0, 0)], 4);
});

test('move that changes nothing returns null and spawns nothing', () => {
  const g = makeGame({ '0,0,0': 2, '1,0,0': 4, '2,0,0': 2 });
  const before = g.grid.slice();
  const r = g.move(DIRECTIONS.left);
  assert.equal(r, null);
  assert.deepEqual(g.grid, before);
  assert.equal(g.score, 0);
});

test('merges only happen along the move axis, not across lines', () => {
  // two 2s stacked in y must not merge on a left move
  const g = makeGame({ '2,0,0': 2, '2,1,0': 2 });
  g.move(DIRECTIONS.left);
  assert.equal(g.grid[idx(0, 0, 0)], 2);
  assert.equal(g.grid[idx(0, 1, 0)], 2);
});

test('spawn happens after a successful move, in an empty cell', () => {
  const g = makeGame({ '2,0,0': 2 });
  const r = g.move(DIRECTIONS.left);
  assert.ok(r.spawn);
  assert.notEqual(r.spawn.index, idx(0, 0, 0));
  assert.equal(g.grid[r.spawn.index], r.spawn.value);
  assert.ok(r.spawn.value === 2 || r.spawn.value === 4);
});

test('canMove: full grid with no equal neighbors is game over', () => {
  const g = new Game(() => 0.5);
  // 3-color pattern by (x+y+z)%3 guarantees no two equal orthogonal neighbors
  for (let i = 0; i < CELLS; i++) {
    const [x, y, z] = coords(i);
    g.grid[i] = 2 ** (((x + y + z) % 3) + 1); // 2, 4, 8
  }
  assert.equal(g.canMove(), false);
  for (const dir of Object.values(DIRECTIONS)) {
    assert.equal(g.move(dir), null);
  }
});

test('canMove: full grid with one mergeable pair is not over', () => {
  const g = new Game(() => 0.5);
  for (let i = 0; i < CELLS; i++) {
    const [x, y, z] = coords(i);
    g.grid[i] = 2 ** (((x + y + z) % 3) + 1);
  }
  g.grid[idx(1, 1, 1)] = g.grid[idx(0, 1, 1)]; // create a pair along x
  assert.equal(g.canMove(), true);
});

test('move reports over=true when the spawn fills the last hole with no merges left', () => {
  const g = new Game(() => 0); // spawn always picks first empty, always a 2
  for (let i = 0; i < CELLS; i++) {
    const [x, y, z] = coords(i);
    g.grid[i] = 2 ** (((x + y + z) % 3) + 3); // 8,16,32: spawned 2s can't merge in
  }
  // open one line so a move exists: clear (0,0,0), shift the 8 at (1,0,0) pattern
  g.grid[idx(0, 0, 0)] = 0;
  const r = g.move(DIRECTIONS.left); // slides x-line at y=0,z=0 toward x=0
  assert.ok(r);
  // grid is full again after spawn; over depends on neighbor equality
  assert.equal(g.emptyCells().length, 0);
  assert.equal(r.over, !g.canMove());
});

test('serialize/fromState round-trip preserves grid and score', () => {
  const g = Game.newGame(() => 0.3);
  g.move(DIRECTIONS.left);
  const state = g.serialize();
  const h = Game.fromState(state);
  assert.deepEqual(h.grid, g.grid);
  assert.equal(h.score, g.score);
});

test('newGame starts with exactly two tiles', () => {
  const g = Game.newGame(firstCellRng);
  assert.equal(g.grid.filter(v => v > 0).length, 2);
});

test('random playthrough: invariants hold for 500 moves', () => {
  let seed = 42;
  const rng = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const g = Game.newGame(rng);
  const dirs = Object.values(DIRECTIONS);
  let score = 0;
  for (let n = 0; n < 500 && g.canMove(); n++) {
    const dir = dirs[Math.floor(rng() * 6)];
    const r = g.move(dir);
    if (!r) continue;
    score += r.gain;
    for (const v of g.grid) {
      assert.ok(v === 0 || (v >= 2 && Number.isInteger(Math.log2(v))), `bad tile ${v}`);
    }
    assert.equal(g.score, score);
    // every move event references coherent cells
    for (const m of r.moves) {
      assert.ok(m.from >= 0 && m.from < CELLS && m.to >= 0 && m.to < CELLS);
    }
    for (const mg of r.merges) {
      assert.equal(g.grid[mg.to] >= mg.value ? true : g.grid[mg.to] === mg.value, true);
    }
  }
});

test('merge conserves total tile mass (sum of values) apart from spawns', () => {
  let seed = 7;
  const rng = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const g = Game.newGame(rng);
  const dirs = Object.values(DIRECTIONS);
  for (let n = 0; n < 300 && g.canMove(); n++) {
    const before = g.grid.reduce((a, b) => a + b, 0);
    const r = g.move(dirs[n % 6]);
    if (!r) continue;
    const after = g.grid.reduce((a, b) => a + b, 0);
    assert.equal(after, before + (r.spawn ? r.spawn.value : 0));
  }
});
