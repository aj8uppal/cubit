import test from 'node:test';
import assert from 'node:assert/strict';
import { mapTilt, leanOf, driftBaseline, MAX_TILT_DEG } from '../src/tilt.js';

const DEG = Math.PI / 180;
// a comfortable portrait hold: screen pitched 40 degrees back
const baseOf = (beta, gamma, angle = 0) => {
  const l = leanOf(beta, gamma, angle);
  return { yaw: l.yawDeg, pitch: l.pitchDeg };
};
const base = baseOf(40, 0);

test('neutral hold maps to zero', () => {
  const { yaw, pitch } = mapTilt(40, 0, base, 0);
  assert.equal(yaw, 0);
  assert.equal(pitch, 0);
});

test('portrait: tilting right leans yaw right', () => {
  const { yaw } = mapTilt(40, 8, base, 0);
  // gamma rolls about the tilted device axis, so the true lateral lean is
  // gamma scaled down by the pitch of the hold
  assert.ok(yaw > 5 * DEG && yaw < 8 * DEG);
  const { yaw: yawL } = mapTilt(40, -8, base, 0);
  assert.ok(Math.abs(yawL + yaw) < 1e-9); // symmetric
});

test('portrait: rolling barely couples into pitch', () => {
  const { pitch } = mapTilt(40, 10, base, 0);
  assert.ok(Math.abs(pitch) < 1.2 * DEG);
});

test('portrait: tilting the top away peeks over the cube', () => {
  const { pitch } = mapTilt(30, 0, base, 0);
  assert.ok(Math.abs(pitch - 10 * DEG) < 1e-9);
});

test('clamps to the cap in both axes', () => {
  const { yaw, pitch } = mapTilt(-40, 60, base, 0);
  assert.ok(Math.abs(yaw - MAX_TILT_DEG * DEG) < 1e-9);
  assert.ok(Math.abs(pitch - MAX_TILT_DEG * DEG) < 1e-9);
});

test('landscape 90 swaps the device axes', () => {
  const b90 = baseOf(40, 0, 90);
  // in landscape, beta drives yaw exactly and gamma drives pitch exactly
  const r = mapTilt(48, 0, b90, 90);
  assert.ok(Math.abs(r.yaw - 8 * DEG) < 1e-9);
  assert.equal(r.pitch, 0);
  const p = mapTilt(40, 6, b90, 90);
  assert.equal(p.yaw, 0);
  assert.ok(Math.abs(p.pitch - 6 * DEG) < 1e-9);
});

test('landscape 270 mirrors landscape 90', () => {
  const a = mapTilt(48, 6, baseOf(40, 0, 90), 90);
  const b = mapTilt(32, -6, baseOf(40, 0, 270), 270);
  assert.ok(Math.abs(a.yaw - b.yaw) < 1e-9);
  assert.ok(Math.abs(a.pitch - b.pitch) < 1e-9);
});

test('upside-down portrait negates the same device motion', () => {
  const a = leanOf(48, 6, 0);
  const b = leanOf(48, 6, 180);
  assert.ok(Math.abs(a.yawDeg + b.yawDeg) < 1e-9);
  assert.ok(Math.abs(a.pitchDeg + b.pitchDeg) < 1e-9);
  const t0 = mapTilt(48, 6, base, 0);
  const t180 = mapTilt(48, 6, baseOf(40, 0, 180), 180);
  assert.ok(Math.abs(t0.yaw + t180.yaw) < 1e-9);
  assert.ok(Math.abs(t0.pitch + t180.pitch) < 1e-9);
});

test('screen angle normalizes negatives and wraps', () => {
  const b90 = baseOf(40, 0, 90);
  const a = mapTilt(48, 6, b90, 90);
  const b = mapTilt(48, 6, b90, -270);
  assert.ok(Math.abs(a.yaw - b.yaw) < 1e-9 && Math.abs(a.pitch - b.pitch) < 1e-9);
  const c = mapTilt(48, 6, b90, 450);
  assert.ok(Math.abs(a.yaw - c.yaw) < 1e-9 && Math.abs(a.pitch - c.pitch) < 1e-9);
});

// The Euler pair re-expresses across the upright posture: (89, 60) and
// (91, -60) are nearly the same physical orientation reported two ways.
// Raw beta/gamma deltas would read that as a 120-degree gamma jump and slam
// the yaw into the clamp; the gravity vector barely moves.
test('upright singularity: re-expressed Euler pairs stay continuous', () => {
  const a = leanOf(89, 60, 0);
  const b = leanOf(91, -60, 0);
  assert.ok(Math.abs(a.yawDeg - b.yawDeg) < 0.01);
  assert.ok(Math.abs(a.pitchDeg - b.pitchDeg) < 1.1);
  const upright = baseOf(89, 60);
  const t = mapTilt(91, -60, upright, 0);
  assert.ok(Math.abs(t.yaw) < 0.1 * DEG);
});

// Face-down, top toward you: beta alternates between +179.9 and -179.9.
// Arithmetic deltas would see 359.8 degrees; the wrap-aware pitch sees 0.2.
test('beta wrap boundary does not oscillate', () => {
  const b = baseOf(179.9, 0);
  const t = mapTilt(-179.9, 0, b, 0);
  assert.ok(Math.abs(t.pitch) < 0.3 * DEG);
  let drifted = b;
  for (let i = 0; i < 500; i++) drifted = driftBaseline(drifted, leanOf(-179.9, 0, 0));
  // baseline converges across the wrap instead of averaging toward zero
  const err = Math.abs((((drifted.pitch - leanOf(-179.9, 0, 0).pitchDeg) + 180) % 360 + 360) % 360 - 180);
  assert.ok(err < 0.05);
});

test('baseline drifts toward the current hold', () => {
  let b = { yaw: 0, pitch: 40 };
  const lean = leanOf(55, 5, 0);
  for (let i = 0; i < 2000; i++) b = driftBaseline(b, lean);
  assert.ok(Math.abs(b.pitch - lean.pitchDeg) < 0.01);
  assert.ok(Math.abs(b.yaw - lean.yawDeg) < 0.01);
});

test('drift is gradual, not a jump', () => {
  const b = driftBaseline({ yaw: 0, pitch: 40 }, leanOf(55, 5, 0));
  assert.ok(Math.abs(b.pitch - 40) < 0.5);
  assert.ok(Math.abs(b.yaw) < 0.5);
});
