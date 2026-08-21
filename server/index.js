// CUBIT leaderboard server. Zero npm dependencies: node:http + node:sqlite.
//
// Scores are never trusted from the client. A submission is {seed, name, moves};
// the server replays the move log with the shared engine and the seeded PRNG,
// and whatever score the replay produces is what goes on the board. Forging a
// top score therefore requires producing a move sequence that actually earns it.
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { replayRun, isValidMoveLog } from '../src/replay.js';
import { isValidSeed } from '../src/prng.js';
import { isProfane } from './profanity.js';

const PORT = Number(process.env.PORT ?? 8080);
const DB_PATH = process.env.DB_PATH ?? '/data/cubit.db';
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS
  ?? 'https://aj8uppal.github.io,http://localhost:8048,http://127.0.0.1:8048')
  .split(',').map((s) => s.trim()).filter(Boolean);

const MAX_BODY_BYTES = 256 * 1024;
const MAX_NAME_LENGTH = 24;
const TOP_N = 20;

// ---------- db ----------

const db = new DatabaseSync(DB_PATH);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS scores (
    seed INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    score INTEGER NOT NULL,
    max_tile INTEGER NOT NULL,
    move_count INTEGER NOT NULL,
    moves TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS scores_rank ON scores(score DESC);
`);

const q = {
  bySeed: db.prepare('SELECT score FROM scores WHERE seed = ?'),
  insert: db.prepare(`
    INSERT INTO scores (seed, name, score, max_tile, move_count, moves, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(seed) DO UPDATE SET
      name = excluded.name, score = excluded.score, max_tile = excluded.max_tile,
      move_count = excluded.move_count, moves = excluded.moves, updated_at = excluded.updated_at
  `),
  rank: db.prepare('SELECT COUNT(*) AS above FROM scores WHERE score > ?'),
  top: db.prepare(`
    SELECT name, score, max_tile AS maxTile, move_count AS moveCount, updated_at AS at
    FROM scores ORDER BY score DESC, updated_at ASC LIMIT ?
  `),
  count: db.prepare('SELECT COUNT(*) AS n FROM scores'),
};

// ---------- rate limiting (in-memory, single machine) ----------

const buckets = new Map();
function rateLimited(ip, route, max, windowMs) {
  const key = `${route}:${ip}`;
  const now = Date.now();
  const b = buckets.get(key);
  if (!b || now >= b.resetAt) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return false;
  }
  b.count += 1;
  return b.count > max;
}
setInterval(() => {
  const now = Date.now();
  for (const [key, b] of buckets) if (now >= b.resetAt) buckets.delete(key);
}, 10 * 60 * 1000).unref();

// ---------- helpers ----------

function clientIp(req) {
  return req.headers['fly-client-ip'] || req.socket.remoteAddress || 'unknown';
}

function corsHeaders(req) {
  const origin = req.headers.origin;
  if (!origin || !ALLOWED_ORIGINS.includes(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function send(res, status, body, extra = {}) {
  const json = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(json),
    ...extra,
  });
  res.end(json);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('body too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// Control, bidi and zero-width chars out; length capped.
function cleanName(raw) {
  if (typeof raw !== 'string') return null;
  const name = raw
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g, '')
    .trim()
    .slice(0, MAX_NAME_LENGTH);
  return name.length > 0 ? name : null;
}

// ---------- routes ----------

function handleSubmit(req, res, cors, body) {
  let data;
  try {
    data = JSON.parse(body.toString('utf8'));
  } catch {
    return send(res, 400, { error: 'invalid JSON' }, cors);
  }

  const { seed, moves } = data ?? {};
  const name = cleanName(data?.name);
  if (!isValidSeed(seed)) return send(res, 400, { error: 'invalid seed' }, cors);
  if (!name) return send(res, 400, { error: 'name required' }, cors);
  if (isProfane(name)) return send(res, 400, { error: 'pick a different name' }, cors);
  if (!isValidMoveLog(moves) || moves.length === 0) {
    return send(res, 400, { error: 'invalid move log' }, cors);
  }

  let game;
  try {
    ({ game } = replayRun(seed, moves));
  } catch {
    return send(res, 422, { error: 'run does not verify' }, cors);
  }
  if (game.score <= 0) return send(res, 422, { error: 'nothing merged yet' }, cors);

  const existing = q.bySeed.get(seed);
  if (!existing || game.score > existing.score) {
    const now = Date.now();
    q.insert.run(seed, name, game.score, game.maxTile(), moves.length, moves, now, now);
  }
  const rank = Number(q.rank.get(game.score).above) + 1;
  send(res, 200, { ok: true, score: game.score, rank }, cors);
}

function handleLeaderboard(res, cors) {
  const top = q.top.all(TOP_N).map((r) => ({
    ...r,
    score: Number(r.score),
    maxTile: Number(r.maxTile),
    moveCount: Number(r.moveCount),
    at: Number(r.at),
  }));
  const count = Number(q.count.get().n);
  send(res, 200, { top, count }, { ...cors, 'Cache-Control': 'public, max-age=30' });
}

const server = createServer(async (req, res) => {
  const cors = corsHeaders(req);
  const url = new URL(req.url, 'http://x');
  const route = `${req.method} ${url.pathname}`;

  try {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, cors);
      return res.end();
    }
    if (route === 'GET /health') return send(res, 200, { ok: true });
    if (route === 'GET /api/leaderboard') {
      if (rateLimited(clientIp(req), 'board', 120, 10 * 60 * 1000)) {
        return send(res, 429, { error: 'slow down' }, cors);
      }
      return handleLeaderboard(res, cors);
    }
    if (route === 'POST /api/scores') {
      if (rateLimited(clientIp(req), 'submit', 20, 10 * 60 * 1000)) {
        return send(res, 429, { error: 'too many submissions, try later' }, cors);
      }
      const body = await readBody(req);
      return handleSubmit(req, res, cors, body);
    }
    send(res, 404, { error: 'not found' }, cors);
  } catch (err) {
    const status = err.status ?? 500;
    if (status === 500) console.error(err);
    res.on('error', () => {});
    try {
      if (!res.headersSent) send(res, status, { error: status === 500 ? 'server error' : err.message }, cors);
    } catch { /* client already gone */ }
  }
});

server.listen(PORT, () => {
  console.log(`cubit leaderboard listening on ${server.address().port} (db: ${DB_PATH})`);
});
