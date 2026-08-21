// Deterministic replay of a recorded run. Shared by the client (restoring a
// saved ranked game) and the leaderboard server (verifying a submission), so
// both must stay byte-for-byte in sync with the live game in main.js:
// snapshot before every applied move, undo pops with the same 60-cap.
import { Game, DIRECTIONS, WIN_VALUE } from './engine.js';
import { mulberry32 } from './prng.js';

export const UNDO_LIMIT = 60;
export const MAX_MOVES = 100000;
export const UNDO_CHAR = 'z';

export const DIR_CHARS = {
  left: 'l', right: 'r', down: 'd', up: 'u', back: 'b', forward: 'f',
};

const DIR_BY_CHAR = Object.fromEntries(
  Object.entries(DIR_CHARS).map(([name, ch]) => [ch, DIRECTIONS[name]]),
);

const CHAR_BY_AXIS_SIGN = new Map(
  Object.entries(DIR_CHARS).map(([name, ch]) => {
    const { axis, sign } = DIRECTIONS[name];
    return [`${axis}:${sign}`, ch];
  }),
);

export function charForDir(dir) {
  return CHAR_BY_AXIS_SIGN.get(`${dir.axis}:${dir.sign}`) ?? null;
}

export function isValidMoveLog(moves) {
  return typeof moves === 'string'
    && moves.length <= MAX_MOVES
    && /^[lrdubfz]*$/.test(moves);
}

// Replays `moves` (a string of direction chars, 'z' = undo) from `seed`.
// Throws if any step is one the live game would have refused, so a log that
// replays clean is proof the score is reachable by legal play.
export function replayRun(seed, moves) {
  if (!isValidMoveLog(moves)) throw new Error('malformed move log');
  const rng = mulberry32(seed);
  let game = Game.newGame(rng);
  let won = false;
  const undoStack = [];

  for (let i = 0; i < moves.length; i++) {
    const ch = moves[i];
    if (ch === UNDO_CHAR) {
      if (undoStack.length === 0) throw new Error(`undo at ${i} with empty stack`);
      const snap = undoStack.pop();
      game = Game.fromState(snap.state, rng);
      won = snap.won;
      continue;
    }
    const prev = game.serialize();
    const result = game.move(DIR_BY_CHAR[ch]);
    if (!result) throw new Error(`move '${ch}' at ${i} does not change the board`);
    undoStack.push({ state: prev, won });
    if (undoStack.length > UNDO_LIMIT) undoStack.shift();
    if (!won && game.maxTile() >= WIN_VALUE) won = true;
  }

  return { game, undoStack, won, rng };
}
