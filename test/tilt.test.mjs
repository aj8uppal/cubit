import test from 'node:test';
import assert from 'node:assert/strict';
import { mapTilt, driftBaseline, MAX_TILT_DEG } from '../src/tilt.js';

const DEG = Math.PI / 180;
const base = { beta: 40, gamma: 0 };

test('neutral hold maps to zero', () => {
  const { yaw, pitch } = mapTilt(40, 0, base, 0);
  assert.equal(yaw, 0);
  assert.equal(pitch, 0);
});

test('portrait: tilting right leans yaw right', () => {
  const { yaw } = mapTilt(40, 8, base, 0);
  assert.ok(Math.abs(yaw - 8 * DEG) < 1e-9);
});

test('portrait: tilting the top away peeks over the cube', () => {
  const { pitch } = mapTilt(30, 0, base, 0);
  assert.ok(Math.abs(pitch - 10 * DEG) < 1e-9);
});

test('clamps to the cap in both axes', () => {
  const { yaw, pitch } = mapTilt(-50, 60, base, 0);
  assert.ok(Math.abs(yaw - MAX_TILT_DEG * DEG) < 1e-9);
  assert.ok(Math.abs(pitch - MAX_TILT_DEG * DEG) < 1e-9);
});

test('landscape 90 swaps the device axes', () => {
  // in landscape, beta drives yaw and gamma drives pitch
  const r = mapTilt(48, 0, base, 90);
  assert.ok(Math.abs(r.yaw - 8 * DEG) < 1e-9);
  assert.equal(r.pitch, 0);
  const p = mapTilt(40, 6, base, 90);
  assert.equal(p.yaw, 0);
  assert.ok(Math.abs(p.pitch - 6 * DEG) < 1e-9);
});

test('landscape 270 mirrors landscape 90', () => {
  const a = mapTilt(48, 6, base, 90);
  const b = mapTilt(32, -6, base, 270);
  assert.ok(Math.abs(a.yaw - b.yaw) < 1e-9);
  assert.ok(Math.abs(a.pitch - b.pitch) < 1e-9);
});

test('upside-down portrait flips both axes', () => {
  const a = mapTilt(48, 6, base, 0);
  const b = mapTilt(32, -6, base, 180);
  assert.ok(Math.abs(a.yaw - b.yaw) < 1e-9);
  assert.ok(Math.abs(a.pitch - b.pitch) < 1e-9);
});

test('screen angle normalizes negatives and wraps', () => {
  const a = mapTilt(48, 6, base, 90);
  const b = mapTilt(48, 6, base, -270);
  assert.deepEqual(a, b);
  const c = mapTilt(48, 6, base, 450);
  assert.deepEqual(a, c);
});

test('baseline drifts toward the current hold', () => {
  let b = { beta: 40, gamma: 0 };
  for (let i = 0; i < 2000; i++) b = driftBaseline(b, 55, 5);
  assert.ok(Math.abs(b.beta - 55) < 0.01);
  assert.ok(Math.abs(b.gamma - 5) < 0.01);
});

test('drift is gradual, not a jump', () => {
  const b = driftBaseline({ beta: 40, gamma: 0 }, 55, 5);
  assert.ok(b.beta < 40.5);
  assert.ok(b.gamma < 0.5);
});
