// Test helper: simulates a player the way main.js actually behaves - snapshot
// before every applied move, undo pops with the 60-cap, only applied actions
// logged. Used to generate genuine runs for replay and server tests.
import { Game, DIRECTIONS, WIN_VALUE } from '../src/engine.js';
import { mulberry32 } from '../src/prng.js';
import { DIR_CHARS, UNDO_LIMIT } from '../src/replay.js';

const DIR_BY_CHAR = Object.fromEntries(
  Object.entries(DIR_CHARS).map(([name, ch]) => [ch, DIRECTIONS[name]]),
);
const CHARS = Object.values(DIR_CHARS);

// Plays `steps` pseudo-random actions (seeded by `choiceSeed`, so runs are
// reproducible and extending `steps` extends the same run). ~1 in 12 actions
// attempts an undo.
export function simulateClient(seed, steps, choiceSeed = 1) {
  const rng = mulberry32(seed);
  const pick = mulberry32(choiceSeed);
  let game = Game.newGame(rng);
  let won = false;
  const undoStack = [];
  const moves = [];

  for (let i = 0; i < steps; i++) {
    const wantUndo = pick() < 1 / 12;
    if (wantUndo && undoStack.length > 0) {
      const snap = undoStack.pop();
      game = Game.fromState(snap.state, rng);
      won = snap.won;
      moves.push('z');
      continue;
    }
    const ch = CHARS[Math.floor(pick() * CHARS.length)];
    const prev = game.serialize();
    const result = game.move(DIR_BY_CHAR[ch]);
    if (!result) continue;
    undoStack.push({ state: prev, won });
    if (undoStack.length > UNDO_LIMIT) undoStack.shift();
    moves.push(ch);
    if (!won && game.maxTile() >= WIN_VALUE) won = true;
    if (result.over) break;
  }

  return { game, moves: moves.join(''), undoStack, won };
}

// Finds a prefix of the simulated run plus one direction char that the live
// game would refuse (a move that slides nothing) - i.e. a forged log.
export function forgeNoopMove(seed, steps, choiceSeed = 1) {
  const { moves } = simulateClient(seed, steps, choiceSeed);
  for (let cut = moves.length; cut >= 0; cut--) {
    const prefix = moves.slice(0, cut);
    const rng = mulberry32(seed);
    let game = Game.newGame(rng);
    const stack = [];
    for (const ch of prefix) {
      if (ch === 'z') {
        game = Game.fromState(stack.pop().state, rng);
        continue;
      }
      stack.push({ state: game.serialize() });
      game.move(DIR_BY_CHAR[ch]);
      if (stack.length > UNDO_LIMIT) stack.shift();
    }
    for (const ch of CHARS) {
      const probe = Game.fromState(game.serialize(), () => 0.5);
      if (probe.move(DIR_BY_CHAR[ch]) === null) return prefix + ch;
    }
  }
  return null;
}
