// Leaderboard API client. Every failure degrades to unranked play or a
// human-readable error - the game itself never depends on the network.

const DEFAULT_API = 'https://cubit-leaderboard.fly.dev';

function apiBase() {
  try {
    return new URLSearchParams(location.search).get('api') || DEFAULT_API;
  } catch {
    return DEFAULT_API;
  }
}

async function request(path, options = {}, timeoutMs = 8000) {
  const res = await fetch(`${apiBase()}${path}`, {
    ...options,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(body.error || `request failed (${res.status})`);
  }
  return body;
}

// -> { ok: true, score, rank } | { ok: false, error }
export async function submitScore(seed, name, moves) {
  try {
    const body = await request('/api/scores', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seed, name, moves }),
    });
    return { ok: true, score: body.score, rank: body.rank };
  } catch (err) {
    const offline = err.name === 'TimeoutError' || err.name === 'TypeError';
    return { ok: false, error: offline ? 'Could not reach the leaderboard' : err.message };
  }
}

// -> { top: [{name, score, maxTile}], count } | null on failure
export async function fetchLeaderboard() {
  try {
    return await request('/api/leaderboard', {}, 6000);
  } catch {
    return null;
  }
}
