// Screen-space swipe classification. A swipe means "slide the tiles the way
// my finger moved on screen", so each of the six world directions is scored
// against its actual projected direction at the current camera, not against
// fixed screen quadrants. That makes swiping along a visible lattice edge do
// exactly what it looks like, and makes straight up / down reach the
// vertical axis, which always projects vertically.

// A candidate barely visible on screen (an axis pointing at the camera) is a
// motion the player cannot see, so alignment is softened by projected length:
// ties between two directions that project the same way on screen (screen-up
// can be both "up" and "away") break toward the one that is more visible.
export const LEN_WEIGHT = 0.15;
// Alignment is raised to this power before the length weight applies, so a
// swipe aimed exactly along a visible direction beats a longer axis even ten
// degrees away: length decides near-parallel cases, never well-aimed ones.
export const ALIGN_POW = 12;

// candidates: [{axis, sign, x, y}] with x/y the screen-pixel projection of
// one world unit along that direction, y positive downward (pointer space).
// Returns the winning {axis, sign}, or null for a degenerate swipe.
export function pickSwipe(dx, dy, candidates) {
  const len = Math.hypot(dx, dy);
  if (len === 0) return null;
  let maxLen = 0;
  for (const c of candidates) maxLen = Math.max(maxLen, Math.hypot(c.x, c.y));
  if (maxLen === 0) return null;
  let best = null;
  let bestScore = 0;
  for (const c of candidates) {
    const cl = Math.hypot(c.x, c.y);
    if (cl === 0) continue;
    const cos = (dx * c.x + dy * c.y) / (len * cl);
    if (cos <= 0) continue;
    const score = Math.pow(cos, ALIGN_POW) * (1 - LEN_WEIGHT + LEN_WEIGHT * (cl / maxLen));
    if (score > bestScore) {
      bestScore = score;
      best = { axis: c.axis, sign: c.sign };
    }
  }
  return best;
}
