import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickFanAxis } from '../src/fan.js';

test('picks the dominant axis of the view direction', () => {
  assert.equal(pickFanAxis({ x: 0.9, y: 0.1, z: 0.3 }), 0);
  assert.equal(pickFanAxis({ x: 0.1, y: -0.9, z: 0.3 }), 1);
  assert.equal(pickFanAxis({ x: 0.3, y: 0.1, z: -0.9 }), 2);
});

test('sign of the view direction is irrelevant', () => {
  assert.equal(pickFanAxis({ x: -0.9, y: 0.1, z: 0.3 }), 0);
  assert.equal(pickFanAxis({ x: 0.9, y: 0.1, z: 0.3 }), 0);
});

test('hysteresis: near a diagonal the previous axis holds', () => {
  // z barely edges out x - not by the 20% margin, so a fan on x stays on x
  const nearDiagonal = { x: 0.68, y: 0.1, z: 0.72 };
  assert.equal(pickFanAxis(nearDiagonal, 0), 0);
  // without a previous axis the raw winner is z
  assert.equal(pickFanAxis(nearDiagonal, null), 2);
  // a decisive swing does re-slice
  assert.equal(pickFanAxis({ x: 0.2, y: 0.1, z: 0.97 }, 0), 2);
});

test('holding the same axis needs no margin', () => {
  assert.equal(pickFanAxis({ x: 0.9, y: 0.1, z: 0.3 }, 0), 0);
});
