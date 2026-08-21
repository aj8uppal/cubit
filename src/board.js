// Leaderboard API client. Every failure degrades to unranked play or a
// human-readable error - the game itself never depends on the network.

const DEFAULT_API = 'https://cubit-leaderboard.fly.dev';
const RETRY_TIMEOUT_MS = 15000;

function apiBase() {
  try {
    return new URLSearchParams(location.search).get('api') || DEFAULT_API;
  } catch {
    return DEFAULT_API;
  }
}

// The server scales to zero and a cold start takes ~6s, so a transient
// failure gets one more attempt with a timeout that outlasts the wake.
async function request(path, options = {}, timeoutMs = 8000) {
  let lastErr;
  for (const budget of [timeoutMs, RETRY_TIMEOUT_MS]) {
    try {
      const res = await fetch(`${apiBase()}${path}`, {
        ...options,
        signal: AbortSignal.timeout(budget),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw Object.assign(new Error(body.error || `request failed (${res.status})`), { permanent: true });
      }
      return body;
    } catch (err) {
      if (err.permanent) throw err;
      lastErr = err;
    }
  }
  throw lastErr;
}

// Fire-and-forget wake-up call so the server is warm by the time the player
// opens the board or finishes a run.
export function warmUp() {
  fetch(`${apiBase()}/health`, { signal: AbortSignal.timeout(RETRY_TIMEOUT_MS) }).catch(() => {});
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

// -> { top: [{name, score, maxTile, moveCount, at}], count } | null on failure
export async function fetchLeaderboard() {
  try {
    return await request('/api/leaderboard');
  } catch {
    return null;
  }
}
