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

test('a test day replaces the first workout of each block, from block `from`', async () => {
  const { vo2max, e1rm } = await import('../public/plan.js');
  const p = { ...plan, tests: { squat: 'Back squat', chest: 'Bench press', deadlift: 'Deadlift', pullup: 'strict' } };
  const w = workout(p, 0);
  assert.equal(w.type.kind, 'test');
  assert.deepEqual(w.list.map((e) => e.test), ['squat', 'chest', 'deadlift', 'pullup', 'vo2']);
  assert.deepEqual(fieldsFor(w.list[0].target), { kind: 'reps', count: 1 });
  assert.deepEqual(fieldsFor(w.list[3].target), { kind: 'reps', count: 1, noKg: true });
  assert.equal(fieldsFor(w.list[4].target).kind, 'vo2');
  assert.ok(w.warm && w.cool, 'warm-up and cool-down from the first day');
  assert.equal(workout(p, 1).type.name, 'Lower');
  assert.equal(workout(p, blockLength(p)).type.kind, 'test'); // next block
  assert.equal(workout(p, 4).type.name, 'Upper'); // a later cycle in the block: normal
  assert.equal(workout({ ...p, tests: { ...p.tests, from: 1 } }, 0).type.name, 'Upper');
  // VO2max: watch as typed; Cooper 12-minute run; 2 km row needs time, weight and sex
  assert.equal(vo2max({ method: 'watch', value: '48' }), 48);
  assert.equal(Math.round(vo2max({ method: 'run', metres: 2600 }) * 10) / 10, 46.8);
  assert.equal(Math.round(vo2max({ method: 'row', min: 7, sec: 30, kg: 85, sex: 'male' }) * 10) / 10, 46.5);
  assert.equal(vo2max({ method: 'row', min: 7, sec: 30, kg: 85 }), null);
  assert.equal(vo2max({}), null);
  assert.equal(Math.round(e1rm(100, 5) * 10) / 10, 116.7);
});
