# CUBIT

2048, cubed.
Slide and merge tiles inside a 3×3×3 cube across six directions.
Build the 2048 tile.

The name is cube + bit: every tile is a power of two, every board is a cube.
The theoretical summit tile on 27 cells is 2^28 = 268,435,456 (a full descending chain 4, 4, 8, ..., 2^27 cascaded with one lucky 4-spawn; 2^27 = 134,217,728 without it).
Nobody will ever build it.
The win tile stays 2048.

## Run

Any static file server works. From the project root:

```sh
python3 -m http.server 8048
# open http://localhost:8048
```

No build step, no npm install.
Three.js is vendored in `vendor/`.
`./build.sh` bundles everything into a self-contained `dist/index.html`.

## Controls

| Input | Action |
| --- | --- |
| W A S D | Slide in the horizontal plane, relative to your view (arrows work too) |
| E / Q | Slide the whole cube up / down |
| Space (hold) | Fan the cube into three layers along your line of sight |
| Layers button (touch) | Same fan, as a toggle |
| Mouse drag | Orbit the cube (scroll to zoom) |
| Z | Undo |
| N | New game (press twice) |
| M | Mute |
| L | Leaderboard |
| Touch | Swipe along a cube edge to slide that way; from most angles straight up / down slides the cube vertically, and the ▲▼ buttons always do; two-finger drag to orbit |
| Tilt (opt-in) | Lean the phone to peek around the cube, capped at 12° |

Moves are camera-relative: press A and tiles go screen-left no matter how the cube is turned.
Swipes are scored against the view you are actually looking at, lean included; what the tilt can never touch is the orbit controls' own state, so the camera never drifts.
The tilt's neutral point follows how you hold the phone.
Floating keycap gizmos around the cube re-letter themselves as you orbit, so each key always shows exactly where it will slide, and flash when pressed.
Tiles that block your view of other tiles turn translucent automatically.

## Architecture

- `src/engine.js` - pure game logic, no DOM or three.js. 27-cell grid, 6-direction slide/merge, spawn, game-over detection. Runs in Node.
- `src/render.js` - the three.js scene: tiles, animations, particles, lattice, direction gizmos, occlusion x-ray, camera, input mapping.
- `src/audio.js` - synthesized WebAudio sound, no assets. Merge notes climb a pentatonic scale with tile value.
- `src/main.js` - glue: input, HUD, overlays, undo stack, localStorage persistence, share, leaderboard UI.
- `src/prng.js` / `src/replay.js` - seeded PRNG and deterministic run replay, shared with the server.
- `src/board.js` - leaderboard API client.
- `server/` - the leaderboard server (see below).
- `test/engine.test.mjs` - engine test suite.
- `test/codex-adversarial.test.mjs` - adversarial probes written by a second model during review.

## Leaderboard

The global leaderboard never trusts a score from the client.
Each game runs on a seeded PRNG and records its move log; at game over the client submits `{seed, name, moves}` and the server replays the log with the same engine, storing whatever score the replay produces.
Forging a top score therefore requires a move sequence that actually earns it.

- `server/index.js` - zero-dependency Node server (`node:http` + `node:sqlite`), imports the same `engine.js`/`replay.js` the client uses.
- Undos are part of the log (`z`), replayed with the same 60-snapshot cap as the live game.
- Mid-game saves store seed + log; a reload restores by replaying, so the run stays verifiable.
- One row per seed, higher score wins; per-IP rate limits; CORS restricted to the game's origins.

Deployed on Fly.io from the repo root:

```sh
fly deploy . --config server/fly.toml --dockerfile server/Dockerfile
```

Local dev: `PORT=8080 DB_PATH=/tmp/cubit.db node server/index.js`, then open the game with `?api=http://localhost:8080`.

## Tests

```sh
npm test
```

Covers the engine, swipe/tilt input, replay determinism, and end-to-end server tests (spawns the real server against a throwaway database, including forged-log rejection).

## Design notes

Classic 2048 rules generalized to 3D: per-line compaction toward the target face, one merge per tile pair per move, wall-side pairs merge first.
One tile (2 at 90%, 4 at 10%) spawns after every successful move.
Game over when the cube is full and no orthogonally adjacent pair matches on any axis.

The 3×3×3 board keeps lines short (3 cells), so merges resolve fast and the game stays readable in 3D.
State persists across reloads; best score survives new games.

The layer fan (`src/fan.js` picks the axis, `render.js` owns the motion) slices the cube into three 3×3 slabs along whichever axis the camera looks down, with hysteresis so orbiting near a diagonal cannot flutter between slicings.
Slabs spread along that axis and staircase along `cross(view, axis)`, the one direction perpendicular to both the sight line and the axis, so the separation is always fully visible on screen from any angle.
While fanned, the occlusion x-ray stands down and each slab gets its own wireframe cage; moves and merges stay fully playable.
