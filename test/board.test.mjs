// Client-side leaderboard glue: retry-on-transient-failure behavior.
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { submitScore, fetchLeaderboard } from '../src/board.js';

const realFetch = globalThis.fetch;
let calls;

function mockFetch(handlers) {
  globalThis.fetch = async (...args) => {
    calls.push(args);
    const h = handlers[Math.min(calls.length - 1, handlers.length - 1)];
    return h(...args);
  };
}

const jsonResponse = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

beforeEach(() => { calls = []; });
after(() => { globalThis.fetch = realFetch; });

test('a timeout is retried once and the retry succeeds', async () => {
  mockFetch([
    () => { throw Object.assign(new Error('timed out'), { name: 'TimeoutError' }); },
    () => jsonResponse(200, { top: [], count: 0 }),
  ]);
  const board = await fetchLeaderboard();
  assert.deepEqual(board, { top: [], count: 0 });
  assert.equal(calls.length, 2);
});

test('two consecutive failures surface as null', async () => {
  mockFetch([
    () => { throw Object.assign(new Error('timed out'), { name: 'TimeoutError' }); },
  ]);
  assert.equal(await fetchLeaderboard(), null);
  assert.equal(calls.length, 2);
});

test('an HTTP error is permanent: no retry, message surfaced', async () => {
  mockFetch([
    () => jsonResponse(400, { error: 'pick a different name' }),
  ]);
  const res = await submitScore(1, 'x', 'l');
  assert.deepEqual(res, { ok: false, error: 'pick a different name' });
  assert.equal(calls.length, 1);
});

test('a submit that fails then succeeds on retry reports the rank', async () => {
  mockFetch([
    () => { throw Object.assign(new Error('reset'), { name: 'TypeError' }); },
    () => jsonResponse(200, { ok: true, score: 1184, rank: 3 }),
  ]);
  const res = await submitScore(777, 'AJ', 'lrdu');
  assert.deepEqual(res, { ok: true, score: 1184, rank: 3 });
  assert.equal(calls.length, 2);
});
