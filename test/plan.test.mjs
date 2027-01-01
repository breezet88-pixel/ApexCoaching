import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { workout, fieldsFor, blockLength } from '../public/plan.js';

const plan = JSON.parse(readFileSync(new URL('./fixtures/plan.json', import.meta.url)));

test('what to fill in for each kind of target', () => {
  assert.deepEqual(fieldsFor('4 × 8–10'), { kind: 'reps', count: 4 });
  assert.deepEqual(fieldsFor('3 × 45 sec'), { kind: 'sec', count: 3 });
  assert.deepEqual(fieldsFor('4 × 1 round'), { kind: 'round', count: 4 });
  assert.deepEqual(fieldsFor('20 min'), { kind: 'time', count: 1 });
  assert.deepEqual(fieldsFor('8'), { kind: 'reps', count: 1 });
});

test('workouts follow the days in order, cycle after cycle', () => {
  assert.deepEqual([0, 1, 2, 3, 4].map((n) => workout(plan, n).type.name), ['Upper', 'Lower', 'Cardio', 'Rest', 'Upper']);
  assert.equal(workout(plan, 5).cycle, 1);
  assert.equal(blockLength(plan), 12);
});

test('phase targets, pull-ups, and the deload cycle', () => {
  const w = workout(plan, 0);
  assert.deepEqual(w.list.map((e) => e.target), ['4 × 8–10', '4 × 5–8', '3 × 10–12']);
  assert.ok(w.list[0].big && w.list[1].pu);
  const deload = workout(plan, 8); // cycle 3 of 3
  assert.ok(deload.deload);
  assert.equal(deload.list[0].target, '2 × 8–10');
  assert.equal(workout(plan, 10).list[0].name, 'Easy bike'); // cardio deload
  assert.equal(workout(plan, 11).deload, false); // rest days never deload
});

test('blocks rotate phases and swap exercise versions', () => {
  const b2 = workout(plan, 12);
  assert.equal(b2.phase.name, 'Strength');
  assert.equal(b2.list[0].name, 'Incline press');
  assert.equal(b2.list[0].target, '5 × 5');
  assert.equal(workout(plan, 24).phase.name, 'Hypertrophy');
});

test('lunge depth by cycle, warm-ups and cool-downs, rest info', () => {
  const lo = workout(plan, 1);
  assert.equal(lo.list[1].range, 'Half depth.');
  assert.match(lo.list[1].target, /each leg$/);
  assert.equal(workout(plan, 5).list[1].range, 'Three-quarters.');
  assert.equal(lo.warm.list[0][0], 'Bike');
  assert.equal(workout(plan, 2).warm, null); // no warm-up given for this cardio day
  assert.equal(workout(plan, 3).info[0][0], 'Sleep');
});
