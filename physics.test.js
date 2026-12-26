import { test } from 'node:test';
import assert from 'node:assert';
import { Player } from './physics.js';
import { boxes } from './level.js';

const DT = 1 / 72, head = [0, 1.6, 0];
function settle(p) { for (let i = 0; i < 200; i++) p.step(DT, head, null, null); }

test('body comes to rest on the floor', () => {
  const p = new Player(boxes);
  settle(p);
  assert.ok(Math.abs(p.world(head)[1] - 0.65) < 0.02, String(p.world(head)[1]));
});

test('pulling a planted hand back moves the player forward, then launches', () => {
  const p = new Player(boxes);
  settle(p);
  const hand = z => [-0.3, 1.6 - 0.8, z];
  for (let i = 0; i < 10; i++) p.step(DT, head, hand(-0.4), null);
  assert.ok(p.hands[0].touching, 'hand should touch the floor');
  const before = p.origin[2];
  for (let i = 1; i <= 20; i++) p.step(DT, head, hand(-0.4 + i * 0.03), null);
  assert.ok(p.origin[2] < before - 0.3, 'moved ' + (before - p.origin[2]));
  p.step(DT, head, [-0.3, 1.5, 0], null);
  assert.ok(p.velocity[2] < -0.6, 'launch speed ' + p.velocity[2]);
});

test('pushing down on the floor lifts the player', () => {
  const p = new Player(boxes);
  settle(p);
  for (let i = 0; i < 10; i++) p.step(DT, head, [-0.3, 0.8, -0.3], null);
  const y = p.origin[1];
  for (let i = 1; i <= 15; i++) p.step(DT, head, [-0.3, 0.8 - i * 0.02, -0.3], null);
  assert.ok(p.origin[1] > y + 0.15);
});

test('a fast fall or launch does not pass through walls', () => {
  const p = new Player(boxes);
  settle(p);
  for (let i = 0; i < 200; i++) { p.velocity = [6.5, 0, 0]; p.step(DT, head, null, null); }
  assert.ok(p.world(head)[0] <= 6.55);
});
