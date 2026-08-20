import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  CELLS,
  DIRECTIONS,
  Game,
  SIZE,
  coords,
  idx,
} from '../src/engine.js';

const DIRECTION_ENTRIES = Object.entries(DIRECTIONS);
const ENGINE_URL = new URL('../src/engine.js', import.meta.url);

// linesFor is intentionally private. Load an instrumented copy in memory so the
// partition itself can be checked without changing the production module.
const engineSource = readFileSync(ENGINE_URL, 'utf8');
const linesForDeclaration = 'function linesFor(axis, sign) {';
assert.equal(
  engineSource.split(linesForDeclaration).length - 1,
  1,
  'expected exactly one linesFor declaration to instrument',
);
const inspectableEngine = await import(
  `data:text/javascript;base64,${Buffer.from(
    engineSource.replace(linesForDeclaration, `export ${linesForDeclaration}`),
  ).toString('base64')}`
);
const inspectLinesFor = inspectableEngine.linesFor;

function sequenceRng(values, fallback = 0.5) {
  let position = 0;
  const rng = () => (position < values.length ? values[position++] : fallback);
  Object.defineProperty(rng, 'calls', { get: () => position });
  return rng;
}

function lcg(initialSeed) {
  let seed = initialSeed >>> 0;
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

function sum(grid) {
  return grid.reduce((total, value) => total + value, 0);
}

function isPowerOfTwoTile(value) {
  return value >= 2 && Number.isSafeInteger(value) && (Math.log2(value) % 1 === 0);
}

function referenceLines({ axis, sign }) {
  const fixedAxes = [0, 1, 2].filter(candidate => candidate !== axis);
  const lines = [];
  for (let first = 0; first < SIZE; first++) {
    for (let second = 0; second < SIZE; second++) {
      const line = [];
      for (let offset = 0; offset < SIZE; offset++) {
        const point = [0, 0, 0];
        point[axis] = sign < 0 ? offset : SIZE - 1 - offset;
        point[fixedAxes[0]] = first;
        point[fixedAxes[1]] = second;
        line.push(idx(...point));
      }
      lines.push(line);
    }
  }
  return lines;
}

function referenceCanMove(grid) {
  if (grid.some(value => value === 0)) return true;
  for (let i = 0; i < CELLS; i++) {
    const point = coords(i);
    for (let axis = 0; axis < 3; axis++) {
      if (point[axis] + 1 >= SIZE) continue;
      const neighbor = point.slice();
      neighbor[axis]++;
      if (grid[idx(...neighbor)] === grid[i]) return true;
    }
  }
  return false;
}

function referenceMoveBeforeSpawn(grid, dir) {
  const next = new Array(CELLS).fill(0);
  const moves = [];
  const merges = [];
  let gain = 0;
  let moved = false;

  for (const line of referenceLines(dir)) {
    const tiles = line
      .filter(cell => grid[cell] !== 0)
      .map(cell => ({ source: cell, value: grid[cell] }));
    let sourcePosition = 0;
    let destinationPosition = 0;

    while (sourcePosition < tiles.length) {
      const first = tiles[sourcePosition];
      const second = tiles[sourcePosition + 1];
      const destination = line[destinationPosition++];

      if (second && second.value === first.value) {
        const value = first.value * 2;
        const sources = [first.source, second.source];
        next[destination] = value;
        gain += value;
        moved = true;
        merges.push({ sources, to: destination, value });
        moves.push(
          { from: first.source, to: destination, value: first.value },
          { from: second.source, to: destination, value: second.value },
        );
        sourcePosition += 2;
      } else {
        next[destination] = first.value;
        if (first.source !== destination) {
          moved = true;
          moves.push({ from: first.source, to: destination, value: first.value });
        }
        sourcePosition++;
      }
    }
  }

  return moved ? { next, moves, merges, gain } : null;
}

function sortedMoves(moves) {
  return moves
    .map(move => ({ ...move }))
    .sort((a, b) => a.from - b.from || a.to - b.to || a.value - b.value);
}

function sortedMerges(merges) {
  return merges
    .map(merge => ({ ...merge, sources: merge.sources.slice() }))
    .sort((a, b) => a.to - b.to || a.sources[0] - b.sources[0]);
}

function assertIndex(index, context) {
  assert.ok(Number.isInteger(index), `${context}: index must be an integer, got ${index}`);
  assert.ok(index >= 0 && index < CELLS, `${context}: out-of-range index ${index}`);
}

function assertMoveMatchesReference({ before, scoreBefore, game, event, dir, rngValues }) {
  const expected = referenceMoveBeforeSpawn(before, dir);

  if (expected === null) {
    assert.equal(event, null, 'reference says the move is a no-op');
    assert.deepEqual(game.grid, before, 'a no-op must preserve the grid');
    assert.equal(game.score, scoreBefore, 'a no-op must preserve the score');
    return;
  }

  assert.ok(event, 'reference says the move succeeds');
  assert.equal(event.gain, expected.gain, 'gain must equal independently computed gain');
  assert.equal(
    event.gain,
    event.merges.reduce((total, merge) => total + merge.value, 0),
    'gain must equal the sum of reported merged values',
  );
  assert.equal(game.score, scoreBefore + event.gain, 'score delta must equal gain');
  assert.deepEqual(sortedMoves(event.moves), sortedMoves(expected.moves), 'moves payload mismatch');
  assert.deepEqual(sortedMerges(event.merges), sortedMerges(expected.merges), 'merges payload mismatch');

  const reportedSources = new Set();
  for (const move of event.moves) {
    assertIndex(move.from, 'move.from');
    assertIndex(move.to, 'move.to');
    assert.equal(move.value, before[move.from], 'move value must be the source tile value');
    assert.ok(!reportedSources.has(move.from), `source ${move.from} was reported more than once`);
    reportedSources.add(move.from);
  }
  for (const merge of event.merges) {
    assertIndex(merge.to, 'merge.to');
    assert.equal(merge.sources.length, 2, 'each merge must report exactly two sources');
    assert.notEqual(merge.sources[0], merge.sources[1], 'merge sources must be distinct');
    for (const source of merge.sources) {
      assertIndex(source, 'merge source');
      assert.equal(before[source] * 2, merge.value, 'each source must be half the merged value');
      assert.ok(
        event.moves.some(
          move => move.from === source && move.to === merge.to && move.value === before[source],
        ),
        `merge source ${source} must have a matching move`,
      );
    }
  }

  assert.ok(event.spawn, 'every successful move must spawn while a cell is available');
  assert.equal(rngValues.length, 2, 'a successful move must consume two spawn RNG values');
  const emptyBeforeSpawn = [];
  for (let i = 0; i < CELLS; i++) {
    if (expected.next[i] === 0) emptyBeforeSpawn.push(i);
  }
  const expectedSpawnIndex = emptyBeforeSpawn[Math.floor(rngValues[0] * emptyBeforeSpawn.length)];
  const expectedSpawnValue = rngValues[1] < 0.1 ? 4 : 2;
  assertIndex(event.spawn.index, 'spawn.index');
  assert.equal(expected.next[event.spawn.index], 0, 'spawn must target an empty pre-spawn cell');
  assert.deepEqual(
    event.spawn,
    { index: expectedSpawnIndex, value: expectedSpawnValue },
    'spawn must honor the injected RNG',
  );

  const expectedFinal = expected.next.slice();
  expectedFinal[expectedSpawnIndex] = expectedSpawnValue;
  assert.deepEqual(game.grid, expectedFinal, 'final grid must equal move result plus spawn');
  assert.equal(event.over, !referenceCanMove(expectedFinal), 'over must reflect the post-spawn grid');
  assert.equal(event.over, !game.canMove(), 'over must agree with the public canMove result');
}

function trackedRng(values) {
  const used = [];
  let position = 0;
  return {
    rng() {
      const value = values[position++];
      assert.notEqual(value, undefined, 'test RNG exhausted');
      used.push(value);
      return value;
    },
    used,
  };
}

test('1. merge ordering and no-double-merge semantics hold in all six directions', async t => {
  const cases = [
    { input: [2, 2, 2], output: [4, 2, 0], sources: [0, 1] },
    { input: [4, 2, 2], output: [4, 4, 0], sources: [1, 2] },
    { input: [2, 2, 4], output: [4, 4, 0], sources: [0, 1] },
  ];

  for (const [name, dir] of DIRECTION_ENTRIES) {
    for (const scenario of cases) {
      await t.test(`${name}: [${scenario.input}]`, () => {
        const line = referenceLines(dir)[4];
        const grid = new Array(CELLS).fill(0);
        for (let position = 0; position < SIZE; position++) {
          grid[line[position]] = scenario.input[position];
        }
        const before = grid.slice();
        const rngValues = [0.37, 0.91];
        const tracker = trackedRng(rngValues);
        const game = Game.fromState({ grid, score: 73 }, tracker.rng);
        const event = game.move(dir);

        assertMoveMatchesReference({ before, scoreBefore: 73, game, event, dir, rngValues });
        const beforeSpawn = game.grid.slice();
        beforeSpawn[event.spawn.index] = 0;
        assert.deepEqual(
          line.map(cell => beforeSpawn[cell]),
          scenario.output,
          'wall-oriented output line mismatch',
        );
        assert.deepEqual(
          event.merges[0].sources,
          scenario.sources.map(position => line[position]),
          'the wall-side eligible pair must merge first',
        );
        assert.equal(event.merges.length, 1, 'a length-three line can merge only once per move');
        assert.equal(event.gain, 4);
      });
    }
  }
});

test('2. line extraction partitions all cells and preserves axis/sign ordering', () => {
  for (const [name, dir] of DIRECTION_ENTRIES) {
    const actualLines = inspectLinesFor(dir.axis, dir.sign);
    assert.equal(actualLines.length, SIZE * SIZE, `${name}: must have nine lines`);
    assert.ok(
      actualLines.every(line => line.length === SIZE),
      `${name}: every line must contain three cells`,
    );

    const flattened = actualLines.flat();
    assert.equal(flattened.length, CELLS, `${name}: flattened line count`);
    assert.equal(new Set(flattened).size, CELLS, `${name}: no duplicate cells across lines`);
    assert.deepEqual(
      flattened.slice().sort((a, b) => a - b),
      Array.from({ length: CELLS }, (_, i) => i),
      `${name}: all cells must be covered exactly once`,
    );

    for (const line of actualLines) {
      const points = line.map(coords);
      const expectedAxisOrder = dir.sign < 0 ? [0, 1, 2] : [2, 1, 0];
      assert.deepEqual(
        points.map(point => point[dir.axis]),
        expectedAxisOrder,
        `${name}: position zero must be the target wall`,
      );
      for (const otherAxis of [0, 1, 2].filter(axis => axis !== dir.axis)) {
        assert.equal(
          new Set(points.map(point => point[otherAxis])).size,
          1,
          `${name}: a line mixed cells across axis ${otherAxis}`,
        );
      }
    }

    // Behavioral coverage catches discrepancies between cached lines and linesFor.
    for (let source = 0; source < CELLS; source++) {
      const sourcePoint = coords(source);
      const targetPoint = sourcePoint.slice();
      targetPoint[dir.axis] = dir.sign < 0 ? 0 : SIZE - 1;
      const target = idx(...targetPoint);
      const grid = new Array(CELLS).fill(0);
      grid[source] = 2;
      const game = Game.fromState({ grid, score: 0 }, () => 0.5);
      const event = game.move(dir);
      if (source === target) {
        assert.equal(event, null, `${name}: a tile already on its wall must not move`);
      } else {
        assert.ok(event, `${name}: source ${source} should move`);
        const beforeSpawn = game.grid.slice();
        beforeSpawn[event.spawn.index] = 0;
        const expected = new Array(CELLS).fill(0);
        expected[target] = 2;
        assert.deepEqual(beforeSpawn, expected, `${name}: source ${source} crossed line boundaries`);
        assert.ok(
          event.moves.some(move => move.from === source && move.to === target && move.value === 2),
          `${name}: source-to-wall animation mapping`,
        );
      }
    }
  }
});

test('3. move payload is internally consistent against an independent model', () => {
  const boardRng = lcg(0xa11ce);
  const values = [0, 0, 0, 2, 2, 4, 4, 8, 16, 32];

  for (let boardNumber = 0; boardNumber < 200; boardNumber++) {
    const grid = Array.from(
      { length: CELLS },
      () => values[Math.floor(boardRng() * values.length)],
    );
    for (const [directionNumber, [name, dir]] of DIRECTION_ENTRIES.entries()) {
      const selection = (boardNumber + directionNumber) % 3 === 0
        ? 0
        : (boardNumber + directionNumber) % 3 === 1
          ? 1 - Number.EPSILON
          : boardRng();
      const valueRoll = (boardNumber + directionNumber) % 2 === 0 ? 0.099999 : 0.1;
      const rngValues = [selection, valueRoll];
      const tracker = trackedRng(rngValues);
      const scoreBefore = boardNumber * 16;
      const game = Game.fromState({ grid, score: scoreBefore }, tracker.rng);
      const before = game.grid.slice();
      const event = game.move(dir);
      const expected = referenceMoveBeforeSpawn(before, dir);

      assert.equal(
        tracker.used.length,
        expected === null ? 0 : 2,
        `${name}, board ${boardNumber}: RNG call count`,
      );
      assertMoveMatchesReference({
        before,
        scoreBefore,
        game,
        event,
        dir,
        rngValues: tracker.used,
      });
    }
  }
});

test('3. over becomes true when the spawn fills the last cell without a legal merge', () => {
  const grid = Array.from({ length: CELLS }, (_, i) => 2 ** (i + 2));
  grid[idx(0, 0, 0)] = 0;
  const rngValues = [0, 0];
  const tracker = trackedRng(rngValues);
  const game = Game.fromState({ grid, score: 0 }, tracker.rng);
  const before = grid.slice();
  const event = game.move(DIRECTIONS.left);

  assertMoveMatchesReference({
    before,
    scoreBefore: 0,
    game,
    event,
    dir: DIRECTIONS.left,
    rngValues,
  });
  assert.equal(game.emptyCells().length, 0, 'spawn should fill the sole post-move hole');
  assert.equal(game.canMove(), false, 'all remaining values are unique');
  assert.equal(event.over, true, 'event must report game over after its spawn');
});

test('4. injected RNG is deterministic and safe at 0 and just below 1', () => {
  const edgeRng = sequenceRng([0, 0, 1 - Number.EPSILON, 0.1]);
  const game = Game.newGame(edgeRng);
  assert.equal(edgeRng.calls, 4);
  assert.equal(game.grid[idx(0, 0, 0)], 4, '0 selects the first cell and falls in the 4 branch');
  assert.equal(
    game.grid[idx(SIZE - 1, SIZE - 1, SIZE - 1)],
    2,
    'a value just below 1 selects the final empty cell without going out of bounds',
  );
  assert.equal(game.grid.filter(Boolean).length, 2);
  assert.equal(Object.hasOwn(game.grid, 'undefined'), false);

  const rngA = lcg(0x12345678);
  const rngB = lcg(0x12345678);
  const first = Game.newGame(rngA);
  const second = Game.newGame(rngB);
  const directionSequence = Array.from(
    { length: 1_000 },
    (_, i) => DIRECTION_ENTRIES[(i * 5 + Math.floor(i / 7)) % DIRECTION_ENTRIES.length][1],
  );
  for (const dir of directionSequence) {
    assert.deepEqual(first.move(dir), second.move(dir), 'same RNG and moves must yield same event');
    assert.deepEqual(first.serialize(), second.serialize(), 'same RNG and moves must yield same state');
  }
});

test('5. canMove agrees with an independent scanner on adversarial full grids', () => {
  const unique = Array.from({ length: CELLS }, (_, i) => 2 ** (i + 1));
  assert.equal(referenceCanMove(unique), false);
  assert.equal(Game.fromState({ grid: unique, score: 0 }).canMove(), false);

  const diagonalRepeats = Array.from({ length: CELLS }, (_, i) => {
    const [x, y, z] = coords(i);
    return (x + y + z) % 2 === 0 ? 2 : 4;
  });
  assert.equal(referenceCanMove(diagonalRepeats), false, 'parity pattern has only diagonal repeats');
  assert.equal(Game.fromState({ grid: diagonalRepeats, score: 0 }).canMove(), false);

  const edges = [];
  for (let i = 0; i < CELLS; i++) {
    const point = coords(i);
    for (let axis = 0; axis < 3; axis++) {
      if (point[axis] + 1 >= SIZE) continue;
      const neighbor = point.slice();
      neighbor[axis]++;
      edges.push([i, idx(...neighbor)]);
    }
  }
  assert.equal(edges.length, 54, '3x3x3 has 54 orthogonal edges');
  for (const [first, second] of edges) {
    const grid = unique.slice();
    grid[second] = grid[first];
    assert.equal(
      Game.fromState({ grid, score: 0 }).canMove(),
      true,
      `missed sole mergeable edge ${first}-${second}`,
    );
  }

  for (let empty = 0; empty < CELLS; empty++) {
    const grid = unique.slice();
    grid[empty] = 0;
    assert.equal(Game.fromState({ grid, score: 0 }).canMove(), true, `missed empty cell ${empty}`);
  }

  // Equal linear-array neighbors at row/plane wraps are not spatial neighbors.
  const wrapPairs = [];
  for (let i = 0; i + 1 < CELLS; i++) {
    const a = coords(i);
    const b = coords(i + 1);
    const manhattan = a.reduce((distance, value, axis) => distance + Math.abs(value - b[axis]), 0);
    if (manhattan !== 1) wrapPairs.push([i, i + 1]);
  }
  for (const [first, second] of wrapPairs) {
    const grid = unique.slice();
    grid[second] = grid[first];
    assert.equal(referenceCanMove(grid), false);
    assert.equal(
      Game.fromState({ grid, score: 0 }).canMove(),
      false,
      `linear wrap pair ${first}-${second} is not orthogonally adjacent`,
    );
  }

  const random = lcg(0xc0ffee);
  const palette = [2, 4, 8, 16, 32, 64, 128, 256];
  for (let sample = 0; sample < 5_000; sample++) {
    const grid = Array.from(
      { length: CELLS },
      () => palette[Math.floor(random() * palette.length)],
    );
    assert.equal(
      Game.fromState({ grid, score: 0 }).canMove(),
      referenceCanMove(grid),
      `full-grid sample ${sample}`,
    );
  }
});

test('6. long multi-seed fuzz preserves mass, score, tile, index, and state invariants', () => {
  const seeds = [1, 7, 42, 0x5eed, 0xdecafbad, 0xffffffff];
  const successfulMovesPerSeed = 2_000;

  for (const seed of seeds) {
    const spawnRng = lcg(seed);
    const directionRng = lcg(seed ^ 0x9e3779b9);
    let game = Game.newGame(spawnRng);
    let accumulatedGain = 0;
    let successfulMoves = 0;
    let attempts = 0;

    while (successfulMoves < successfulMovesPerSeed) {
      attempts++;
      assert.ok(attempts < successfulMovesPerSeed * 20, `seed ${seed}: too many no-op attempts`);
      if (!game.canMove()) {
        game = Game.newGame(spawnRng);
        accumulatedGain = 0;
      }

      const beforeGrid = game.grid.slice();
      const beforeMass = sum(beforeGrid);
      const beforeScore = game.score;
      const dir = DIRECTION_ENTRIES[Math.floor(directionRng() * DIRECTION_ENTRIES.length)][1];
      const event = game.move(dir);

      assert.equal(game.grid.length, CELLS, `seed ${seed}: grid length changed`);
      assert.deepEqual(
        Object.keys(game.grid),
        Array.from({ length: CELLS }, (_, i) => String(i)),
        `seed ${seed}: grid acquired missing or out-of-range keys`,
      );
      for (const value of game.grid) {
        assert.ok(value === 0 || isPowerOfTwoTile(value), `seed ${seed}: invalid tile ${value}`);
      }

      if (event === null) {
        assert.deepEqual(game.grid, beforeGrid, `seed ${seed}: no-op changed grid`);
        assert.equal(game.score, beforeScore, `seed ${seed}: no-op changed score`);
        continue;
      }

      successfulMoves++;
      accumulatedGain += event.gain;
      assert.ok(event.spawn, `seed ${seed}: successful move omitted spawn`);
      assertIndex(event.spawn.index, `seed ${seed}: fuzz spawn`);
      assert.ok(event.spawn.value === 2 || event.spawn.value === 4, `seed ${seed}: spawn value`);
      assert.equal(
        sum(game.grid),
        beforeMass + event.spawn.value,
        `seed ${seed}: tile mass was not conserved`,
      );
      assert.equal(game.score, beforeScore + event.gain, `seed ${seed}: score delta mismatch`);
      assert.equal(game.score, accumulatedGain, `seed ${seed}: score != accumulated gains`);
      assert.equal(event.gain, event.merges.reduce((total, merge) => total + merge.value, 0));
      assert.equal(event.over, !referenceCanMove(game.grid), `seed ${seed}: over mismatch`);
      for (const move of event.moves) {
        assertIndex(move.from, `seed ${seed}: fuzz move.from`);
        assertIndex(move.to, `seed ${seed}: fuzz move.to`);
      }
      for (const merge of event.merges) {
        assertIndex(merge.to, `seed ${seed}: fuzz merge.to`);
        assert.equal(merge.sources.length, 2);
        merge.sources.forEach(source => assertIndex(source, `seed ${seed}: fuzz merge source`));
      }

      if (successfulMoves % 97 === 0) {
        const state = game.serialize();
        const restored = Game.fromState(state, spawnRng);
        assert.deepEqual(restored.serialize(), state, `seed ${seed}: state round-trip mismatch`);
        assert.notEqual(restored.grid, game.grid, `seed ${seed}: restored grid aliases original`);
        assert.notEqual(state.grid, game.grid, `seed ${seed}: serialized grid aliases original`);
        state.grid[0] = state.grid[0] === 0 ? 2 : state.grid[0] * 2;
        assert.notDeepEqual(restored.grid, state.grid, `seed ${seed}: fromState retained input alias`);
      }
    }

    assert.equal(successfulMoves, successfulMovesPerSeed, `seed ${seed}: fuzz move quota`);
  }
});
