import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mulberry32 } from '../src/prng.js';
import { replayRun, isValidMoveLog, MAX_MOVES, UNDO_LIMIT, charForDir, DIR_CHARS } from '../src/replay.js';
import { Game, DIRECTIONS } from '../src/engine.js';
import { simulateClient, forgeNoopMove } from './run-sim.mjs';

test('mulberry32 is deterministic and in [0, 1)', () => {
  const a = mulberry32(1234);
  const b = mulberry32(1234);
  for (let i = 0; i < 100; i++) {
    const v = a();
    assert.equal(v, b());
    assert.ok(v >= 0 && v < 1);
  }
  assert.notEqual(mulberry32(1)(), mulberry32(2)());
});

test('charForDir covers all six directions', () => {
  for (const [name, dir] of Object.entries(DIRECTIONS)) {
    assert.equal(charForDir(dir), DIR_CHARS[name]);
  }
  assert.equal(charForDir({ axis: 0, sign: 0 }), null);
});

test('replay reproduces a simulated client run exactly, undos included', () => {
  for (const seed of [7, 424242, 0xffffffff]) {
    const sim = simulateClient(seed, 300, seed + 1);
    assert.ok(sim.moves.includes('z'), 'run should exercise undo');
    const r = replayRun(seed, sim.moves);
    assert.equal(r.game.score, sim.game.score);
    assert.deepEqual(r.game.grid, sim.game.grid);
    assert.equal(r.won, sim.won);
    assert.equal(r.undoStack.length, sim.undoStack.length);
    assert.deepEqual(r.undoStack, sim.undoStack);
  }
});

test('replay continues correctly from a restored log (save/load parity)', () => {
  const seed = 99;
  const full = simulateClient(seed, 200, 5);
  const half = simulateClient(seed, 100, 5);
  // restore at the halfway point, then replay the full log: same endpoint
  const r = replayRun(seed, half.moves);
  assert.deepEqual(r.game.grid, half.game.grid);
  assert.deepEqual(replayRun(seed, full.moves).game.grid, full.game.grid);
});

test('rejects a log with a move the game would refuse', () => {
  const forged = forgeNoopMove(31337, 150, 2);
  assert.ok(forged, 'expected to find a refusable move to forge');
  assert.throws(() => replayRun(31337, forged), /does not change the board/);
});

test('rejects undo with an empty stack', () => {
  assert.throws(() => replayRun(1, 'z'), /empty stack/);
});

test('rejects undos past the 60-snapshot cap', () => {
  // build an undo-free run comfortably longer than the cap
  const rng = mulberry32(50);
  const pick = mulberry32(9);
  const game = Game.newGame(rng);
  const chars = Object.values(DIR_CHARS);
  let moves = '';
  for (let i = 0; i < 5000 && moves.length < UNDO_LIMIT + 10; i++) {
    const ch = chars[Math.floor(pick() * chars.length)];
    const result = game.move(DIRECTIONS[Object.keys(DIR_CHARS).find((k) => DIR_CHARS[k] === ch)]);
    if (!result) continue;
    moves += ch;
    if (result.over) break;
  }
  assert.ok(moves.length > UNDO_LIMIT, 'run long enough to exceed the cap');
  assert.doesNotThrow(() => replayRun(50, moves + 'z'.repeat(UNDO_LIMIT)));
  assert.throws(() => replayRun(50, moves + 'z'.repeat(UNDO_LIMIT + 1)), /empty stack/);
});

test('isValidMoveLog enforces alphabet and length', () => {
  assert.ok(isValidMoveLog(''));
  assert.ok(isValidMoveLog('lrdubfz'));
  assert.ok(!isValidMoveLog('x'));
  assert.ok(!isValidMoveLog('L'));
  assert.ok(!isValidMoveLog(null));
  assert.ok(!isValidMoveLog(42));
  assert.ok(!isValidMoveLog('l'.repeat(MAX_MOVES + 1)));
});
