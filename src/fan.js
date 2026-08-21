// Layer-fan peek: which world axis the cube should slice along, given the
// view direction. Pure math, shared with tests.

// Returns 0, 1 or 2: the axis most aligned with `view` (a camera->target
// direction; sign is irrelevant). `prev` adds hysteresis so orbiting near a
// diagonal cannot flutter between slicings: the winner must beat the current
// axis by `margin` before the fan re-slices.
export function pickFanAxis(view, prev = null, margin = 1.2) {
  const mags = [Math.abs(view.x), Math.abs(view.y), Math.abs(view.z)];
  let best = 0;
  if (mags[1] > mags[best]) best = 1;
  if (mags[2] > mags[best]) best = 2;
  if (prev !== null && prev !== best && mags[best] < mags[prev] * margin) return prev;
  return best;
}
