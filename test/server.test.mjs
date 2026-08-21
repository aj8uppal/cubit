// End-to-end tests for the leaderboard server: spawns the real process with a
// throwaway database and talks to it over HTTP, the way the game client does.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { simulateClient, forgeNoopMove } from './run-sim.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ORIGIN = 'https://example.test';
let proc;
let base;

before(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cubit-server-test-'));
  proc = spawn(process.execPath, [join(ROOT, 'server', 'index.js')], {
    env: {
      ...process.env,
      PORT: '0',
      DB_PATH: join(dir, 'test.db'),
      ALLOWED_ORIGINS: ORIGIN,
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  base = await new Promise((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => reject(new Error('server did not start')), 8000);
    proc.stdout.on('data', (d) => {
      buf += d;
      const m = buf.match(/listening on (\d+)/);
      if (m) {
        clearTimeout(timer);
        resolve(`http://127.0.0.1:${m[1]}`);
      }
    });
    proc.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`server exited early (${code})`));
    });
  });
});

after(() => proc?.kill());

let submitSeq = 0;
async function submit(body, headers = {}) {
  // distinct client IP per call so the whole suite stays under the per-IP cap
  // (the limiter itself is covered by the dedicated rate-limit test)
  submitSeq++;
  const res = await fetch(`${base}/api/scores`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'fly-client-ip': `10.1.${Math.floor(submitSeq / 250)}.${submitSeq % 250}`,
      ...headers,
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

async function board() {
  const res = await fetch(`${base}/api/leaderboard`);
  return { status: res.status, body: await res.json() };
}

test('health check responds', async () => {
  const res = await fetch(`${base}/health`);
  assert.equal(res.status, 200);
});

test('leaderboard starts empty', async () => {
  const { status, body } = await board();
  assert.equal(status, 200);
  assert.deepEqual(body, { top: [], count: 0 });
});

test('a genuine run is accepted with the replayed score', async () => {
  const seed = 1001;
  const sim = simulateClient(seed, 250, 4);
  assert.ok(sim.game.score > 0);
  const { status, body } = await submit({ seed, name: 'AJ', moves: sim.moves });
  assert.equal(status, 200);
  assert.equal(body.score, sim.game.score);
  assert.equal(body.rank, 1);
  const { body: lb } = await board();
  assert.equal(lb.count, 1);
  assert.equal(lb.top[0].name, 'AJ');
  assert.equal(lb.top[0].score, sim.game.score);
});

test('a claimed score in the payload is ignored', async () => {
  const seed = 1002;
  const sim = simulateClient(seed, 100, 4);
  const { status, body } = await submit({ seed, name: 'Cheater', moves: sim.moves, score: 999999999 });
  assert.equal(status, 200);
  assert.equal(body.score, sim.game.score);
});

test('a forged move log is rejected', async () => {
  const forged = forgeNoopMove(1003, 150, 4);
  assert.ok(forged);
  const { status } = await submit({ seed: 1003, name: 'Forger', moves: forged });
  assert.equal(status, 422);
  const { status: s2 } = await submit({ seed: 1004, name: 'Forger', moves: 'z' });
  assert.equal(s2, 422);
});

test('same seed keeps the higher score', async () => {
  const seed = 1005;
  const short = simulateClient(seed, 60, 6);
  let steps = 120;
  let long = simulateClient(seed, steps, 6);
  while (long.game.score <= short.game.score && steps < 2000) {
    steps += 120;
    long = simulateClient(seed, steps, 6);
  }
  assert.ok(long.game.score > short.game.score, 'longer run should score higher');

  await submit({ seed, name: 'First', moves: long.moves });
  const before = (await board()).body;
  await submit({ seed, name: 'Second', moves: short.moves });
  const afterBoard = (await board()).body;
  assert.equal(afterBoard.count, before.count);
  const row = afterBoard.top.find((r) => r.score === long.game.score);
  assert.equal(row.name, 'First');
});

test('names are required, sanitized, and capped', async () => {
  const seed = 1006;
  const sim = simulateClient(seed, 100, 4);
  assert.equal((await submit({ seed, name: '', moves: sim.moves })).status, 400);
  assert.equal((await submit({ seed, name: '\u0000\u200b  ', moves: sim.moves })).status, 400);
  const long = 'x'.repeat(50);
  const { status } = await submit({ seed, name: `${long}`, moves: sim.moves });
  assert.equal(status, 200);
  const { body: lb } = await board();
  const row = lb.top.find((r) => r.score === sim.game.score && r.name.startsWith('x'));
  assert.ok(row);
  assert.equal(row.name.length, 24);
});

test('profane names are rejected, real names are not', async () => {
  const sim = simulateClient(1007, 100, 4);
  const profane = ['fuck', 'F U C K', 'a$$hole', 'sh1thead', 'AssMan99', 'fuuuck'];
  for (const name of profane) {
    const { status, body } = await submit({ seed: 1007, name, moves: sim.moves });
    assert.equal(status, 400, `expected 400 for ${JSON.stringify(name)}`);
    assert.equal(body.error, 'pick a different name');
  }
  for (const name of ['Cassandra', 'Dickens', 'Hitchcock', 'Ashkenazi']) {
    const seed = 1008;
    const ok = await submit({ seed, name, moves: simulateClient(seed, 100, 4).moves });
    assert.equal(ok.status, 200, `expected 200 for ${JSON.stringify(name)}`);
  }
});

test('leaderboard rows carry move count and timestamp', async () => {
  const { body } = await board();
  assert.ok(body.top.length > 0);
  for (const row of body.top) {
    assert.ok(Number.isInteger(row.moveCount) && row.moveCount > 0);
    assert.ok(Number.isInteger(row.at) && row.at > 1700000000000);
  }
});

test('malformed payloads are rejected', async () => {
  assert.equal((await submit('not json')).status, 400);
  assert.equal((await submit({ seed: 'abc', name: 'A', moves: 'l' })).status, 400);
  assert.equal((await submit({ seed: -1, name: 'A', moves: 'l' })).status, 400);
  assert.equal((await submit({ seed: 1, name: 'A', moves: 'LRX' })).status, 400);
  assert.equal((await submit({ seed: 1, name: 'A', moves: '' })).status, 400);
});

test('CORS reflects only allowed origins', async () => {
  const ok = await fetch(`${base}/api/leaderboard`, { headers: { Origin: ORIGIN } });
  assert.equal(ok.headers.get('access-control-allow-origin'), ORIGIN);
  const bad = await fetch(`${base}/api/leaderboard`, { headers: { Origin: 'https://evil.test' } });
  assert.equal(bad.headers.get('access-control-allow-origin'), null);
  const preflight = await fetch(`${base}/api/scores`, {
    method: 'OPTIONS',
    headers: { Origin: ORIGIN, 'Access-Control-Request-Method': 'POST' },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), ORIGIN);
});

test('unknown routes 404', async () => {
  assert.equal((await fetch(`${base}/api/nope`)).status, 404);
});

// keep last: it exhausts the leaderboard rate bucket for this IP
test('rate limiting kicks in', async () => {
  let limited = false;
  for (let i = 0; i < 130; i++) {
    const { status } = await board();
    if (status === 429) { limited = true; break; }
  }
  assert.ok(limited, 'expected a 429 within the window');
});
