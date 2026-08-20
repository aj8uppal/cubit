import test from 'node:test';
import assert from 'node:assert/strict';
import { pickSwipe } from '../src/swipe.js';

// A typical corner (3/4) view: the two horizontal axes project as the two
// diagonals, the vertical axis projects straight up, all foreshortened a bit.
// Pointer space: y grows downward, so "up on screen" is negative y.
const corner = [
  { axis: 0, sign: 1, x: 70, y: 35 },    // +x: down-right
  { axis: 0, sign: -1, x: -70, y: -35 }, // -x: up-left
  { axis: 1, sign: 1, x: 0, y: -86 },    // +y: straight up
  { axis: 1, sign: -1, x: 0, y: 86 },    // -y: straight down
  { axis: 2, sign: 1, x: -70, y: 35 },   // +z: down-left
  { axis: 2, sign: -1, x: 70, y: -35 },  // -z: up-right
];

test('corner view: swiping along each lattice diagonal picks that axis', () => {
  assert.deepEqual(pickSwipe(100, 50, corner), { axis: 0, sign: 1 });
  assert.deepEqual(pickSwipe(-100, -50, corner), { axis: 0, sign: -1 });
  assert.deepEqual(pickSwipe(-100, 50, corner), { axis: 2, sign: 1 });
  assert.deepEqual(pickSwipe(100, -50, corner), { axis: 2, sign: -1 });
});

test('corner view: straight vertical swipes reach the vertical axis', () => {
  assert.deepEqual(pickSwipe(0, -120, corner), { axis: 1, sign: 1 });
  assert.deepEqual(pickSwipe(0, 120, corner), { axis: 1, sign: -1 });
});

test('corner view: a swipe near a diagonal is not stolen by the quadrant', () => {
  // 30 degrees above horizontal, up-right: closer to the -z diagonal (27
  // degrees) than to vertical; the old |dx|>|dy| rule called this "right"
  assert.deepEqual(pickSwipe(87, -50, corner), { axis: 2, sign: -1 });
});

// Axis-aligned view: "away" (-z) and "up" (+y) both project straight up on
// screen; +y is longer at a shallow camera. The visibility weight must break
// the tie deterministically toward the more visible move.
const faceOn = [
  { axis: 0, sign: 1, x: 100, y: 0 },
  { axis: 0, sign: -1, x: -100, y: 0 },
  { axis: 1, sign: 1, x: 0, y: -86 },
  { axis: 1, sign: -1, x: 0, y: 86 },
  { axis: 2, sign: 1, x: 0, y: 51 },
  { axis: 2, sign: -1, x: 0, y: -51 },
];

test('face-on view: vertical swipe goes to the more visible direction', () => {
  assert.deepEqual(pickSwipe(0, -100, faceOn), { axis: 1, sign: 1 });
  assert.deepEqual(pickSwipe(0, 100, faceOn), { axis: 1, sign: -1 });
});

test('face-on view: horizontal swipes are unambiguous', () => {
  assert.deepEqual(pickSwipe(80, 4, faceOn), { axis: 0, sign: 1 });
  assert.deepEqual(pickSwipe(-80, -4, faceOn), { axis: 0, sign: -1 });
});

test('steep top-down view: vertical swipe flips to the depth axis', () => {
  // looking down from above, +y foreshortens and away dominates
  const topDown = faceOn.map((c) => (c.axis === 1
    ? { ...c, y: c.y * 0.4 }
    : c.axis === 2 ? { ...c, y: c.y * 1.8 } : c));
  assert.deepEqual(pickSwipe(0, -100, topDown), { axis: 2, sign: -1 });
});

test('degenerate inputs return null', () => {
  assert.equal(pickSwipe(0, 0, corner), null);
  assert.equal(pickSwipe(10, 10, []), null);
  const flat = corner.map((c) => ({ ...c, x: 0, y: 0 }));
  assert.equal(pickSwipe(10, 10, flat), null);
});

test('an axis pointing at the camera cannot win', () => {
  const withDead = faceOn.map((c) => (c.axis === 2 ? { ...c, x: 0, y: c.y * 0.001 } : c));
  assert.deepEqual(pickSwipe(0, -100, withDead), { axis: 1, sign: 1 });
});

// A low, oblique camera can leave one axis short on screen while another runs
// long ten degrees away. The length weight must not make the short one
// unreachable: a swipe aimed exactly along it selects it.
test('exact aim beats a longer axis ten degrees away', () => {
  const oblique = [
    { axis: 0, sign: -1, x: -99.2, y: -12.9 },  // short: 20% of the long axis
    { axis: 0, sign: 1, x: 99.2, y: 12.9 },
    { axis: 2, sign: 1, x: -412, y: -152 },      // long, ~10 degrees away
    { axis: 2, sign: -1, x: 412, y: 152 },
    { axis: 1, sign: 1, x: 0, y: -300 },
    { axis: 1, sign: -1, x: 0, y: 300 },
  ];
  assert.deepEqual(pickSwipe(-99.2, -12.9, oblique), { axis: 0, sign: -1 });
});
