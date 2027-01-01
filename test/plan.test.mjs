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

test('a test day is added before day 1 of each block (by default), from cycle `from`', async () => {
  const { vo2max, e1rm } = await import('../public/plan.js');
  const p = { ...plan, tests: { squat: 'Back squat', chest: 'Bench press', deadlift: 'Deadlift', pullup: 'strict' } };
  const w = workout(p, 0);
  assert.equal(w.type.kind, 'test');
  assert.deepEqual(w.list.map((e) => e.test), ['skin', 'squat', 'chest', 'deadlift', 'pullup', 'vo2']);
  assert.equal(fieldsFor(w.list[0].target).kind, 'skin');
  assert.deepEqual(fieldsFor(w.list[1].target), { kind: 'reps', count: 1 });
  assert.deepEqual(fieldsFor(w.list[4].target), { kind: 'reps', count: 1, noKg: true });
  assert.equal(fieldsFor(w.list[5].target).kind, 'vo2');
  assert.equal(workout({ ...p, tests: { ...p.tests, skinfold: false } }, 0).list.length, 5);
  assert.ok(w.warm && w.cool, 'warm-up and cool-down from the first day');
  assert.deepEqual([1, 2, 3, 4, 5].map((n) => workout(p, n).type.name), ['Upper', 'Lower', 'Cardio', 'Rest', 'Upper']); // day 1 moves along one
  assert.equal(blockLength(p), 13);
  assert.equal(workout(p, 11).deload, true); // the last cycle of block 1 is still the deload
  assert.equal(workout(p, 12).type.name, 'Rest');
  assert.equal(workout(p, 13).type.kind, 'test'); // block 2 starts with a test
  assert.equal(workout(p, 14).type.name, 'Upper');
  assert.equal(workout(p, 14).block, 1);
  assert.equal(workout(p, 14).phase.name, 'Strength');
  const later = { ...p, tests: { ...p.tests, from: 3 } }; // from cycle 3: the start of block 2
  assert.equal(workout(later, 0).type.name, 'Upper');
  assert.equal(workout(later, 12).type.kind, 'test'); // block 1 has no test, so block 2 starts at 12
  assert.equal(workout(later, 13).type.name, 'Upper');
  // every 2 cycles, whatever the blocks: always straight after the Rest day that ends a cycle
  const often = { ...p, tests: { ...p.tests, every: 2 } };
  const kinds = [...Array(30)].map((_, n) => workout(often, n)).filter((x) => x.type.kind === 'test').map((x) => x.n);
  assert.deepEqual(kinds, [0, 9, 18, 27]);
  for (const t of kinds.slice(1)) assert.equal(workout(often, t - 1).type.name, 'Rest');
  assert.equal(workout(often, 19).cycle, 4); assert.equal(workout(often, 19).block, 1); assert.equal(workout(often, 19).inBlock, 1);
  assert.equal(blockLength(often, 0), 14); assert.equal(blockLength(often, 1), 13);
  // VO2max: watch as typed; Cooper 12-minute run; 2 km row needs time, weight and sex
  assert.equal(vo2max({ method: 'watch', value: '48' }), 48);
  assert.equal(Math.round(vo2max({ method: 'run', metres: 2600 }) * 10) / 10, 46.8);
  assert.equal(Math.round(vo2max({ method: 'row', min: 7, sec: 30, kg: 85, sex: 'male' }) * 10) / 10, 46.5);
  assert.equal(vo2max({ method: 'row', min: 7, sec: 30, kg: 85 }), null);
  assert.equal(vo2max({}), null);
  assert.equal(Math.round(e1rm(100, 5) * 10) / 10, 116.7);
});

test('big-muscle accessories (B) get their own target, and suggested weights come from a 1-rep max', async () => {
  const { suggestKg } = await import('../public/plan.js');
  const p = { ...plan, phases: [{ ...plan.phases[0], B: '4 × 10–12' }], days: [{ ...plan.days[0], versions: [[['Row', 'B'], ['Curl', 'A']]] }], cycles: 2 };
  assert.deepEqual(workout(p, 0).list.map((e) => e.target), ['4 × 10–12', '3 × 10–12']);
  assert.equal(workout(p, 1).list[0].target, '2 × 10–12'); // deload
  assert.deepEqual(suggestKg(163.3, '4 × 6–8'), { kg: 130 }); // 8 reps' worth
  assert.deepEqual(suggestKg(85.3, '4 × 6–8', { pair: true }), { each: 34 });
  assert.deepEqual(suggestKg(175, '2 × 6–8', { deload: true }), { kg: 82.5 });
  assert.equal(suggestKg(100, '20 min'), null);
});

test('7-site skinfold body fat (Jackson-Pollock and Siri) and age on a date', async () => {
  const { bodyFat, ageOn } = await import('../public/plan.js');
  assert.equal(ageOn('1990-05-17', '2027-05-16'), 36);
  assert.equal(ageOn('1990-05-17', '2027-05-17'), 37);
  const sites = { chest: 10, midaxillary: 12, triceps: 11, subscapular: 14, abdominal: 20, suprailiac: 15, thigh: 13 }; // sum 95
  const m = bodyFat(sites, 35, 'male'), f = bodyFat(sites, 35, 'female');
  assert.equal(m.sum, 95);
  assert.equal(Math.round(m.pct * 10) / 10, 14.5); // by hand: density 1.06555
  assert.equal(Math.round(f.pct * 10) / 10, 20.1); // by hand: density 1.05294
  assert.equal(bodyFat(sites, 35, ''), null);
  assert.equal(bodyFat({ ...sites, thigh: 0 }, 35, 'male'), null);
});

test('a deload cuts fixed sets to 2 as well; a single rep is the 1-rep max itself', async () => {
  const { e1rm } = await import('../public/plan.js');
  const p = { ...plan, cycles: 2, days: [{ ...plan.days[0], kind: 'free', options: [{ title: 'Pump', ex: [['Press', '3 × 12'], ['Circuit', '4 × 1 round'], ['Walk', '20 min'], ['Plank', '2 × 30 sec']] }] }] };
  assert.deepEqual(workout(p, 0).list.map((e) => e.target), ['3 × 12', '4 × 1 round', '20 min', '2 × 30 sec']);
  assert.deepEqual(workout(p, 1).list.map((e) => e.target), ['2 × 12', '2 × 1 round', '20 min', '2 × 30 sec']);
  assert.equal(e1rm(120, 1), 120);
});

test('the plan ends after plan.blocks blocks (default: one per phase)', async () => {
  const { planWorkouts, workout } = await import('../public/plan.js');
  const plan = { start: '2027-01-04', cycles: 2, phases: [{ name: 'A' }, { name: 'B' }], days: [{ name: 'Lift', kind: 'lift', versions: [[['Squat', 'C']]] }, { name: 'Rest', kind: 'rest' }] };
  const n = planWorkouts(plan); // 2 blocks × 2 cycles × 2 days
  assert.equal(n, 8); assert.equal(workout(plan, n).block, 2); assert.equal(workout(plan, n - 1).block, 1);
  assert.equal(planWorkouts({ ...plan, blocks: 1 }), 4);
});

test('the plan editor: swapping a move changes the plan, but finished workouts keep what was done', async () => {
  const { workout, stampDone, asDone, planMoves, swapEverywhere } = await import('../public/plan.js');
  const p = JSON.parse(JSON.stringify(plan));
  const names = new Set(planMoves(p).map((m) => m.name));
  let n = 0; while (!workout(p, n).list.some((e) => names.has(e.name))) n++;
  const w0 = workout(p, n), first = w0.list.find((e) => names.has(e.name));
  const rec = stampDone(w0, { finished: true, items: w0.list.map(() => ({ done: true, sets: [] })) });
  const moves = planMoves(p); assert.ok(moves.length > 5);
  const count = moves.filter((m) => m.name === first.name).length;
  assert.equal(swapEverywhere(p, first.name, 'Leg press (swapped)'), count);
  assert.ok(!planMoves(p).some((m) => m.name === first.name));
  const after = workout(p, n);
  assert.ok(after.list.some((e) => e.name === 'Leg press (swapped)'));
  const shown = asDone(after, rec);
  assert.deepEqual(shown.list.map((e) => e.name), w0.list.map((e) => e.name)); // the done workout keeps the old move
  assert.equal(asDone(after, { ...rec, finished: false }), after);             // not finished: the new plan
  assert.equal(asDone(after, { finished: true, items: [{}] }), after);          // old logs without names: unchanged
});

test('test days use the same three barbell lifts for everyone, whatever the plan names', async () => {
  const { workout } = await import('../public/plan.js');
  const p = { start: '2027-01-04', cycles: 2, phases: [{ name: 'A' }], days: [{ name: 'Lift', kind: 'lift', versions: [[['Squat', 'C']]] }, { name: 'Rest', kind: 'rest' }],
    tests: { squat: 'Hack squat', chest: 'Flat dumbbell press', chestNote: 'Both dumbbells', deadlift: 'Trap bar deadlift', every: 1 } };
  const w = workout(p, 0); assert.equal(w.type.kind, 'test');
  const lifts = w.list.filter((e) => ['squat', 'chest', 'deadlift'].includes(e.test));
  assert.deepEqual(lifts.map((e) => e.move), ['Barbell back squat', 'Barbell bench press', 'Barbell deadlift']);
  assert.deepEqual(lifts.map((e) => e.name), ['Squat test: barbell back squat', 'Bench press test: flat barbell bench press', 'Deadlift test: barbell deadlift']);
  assert.ok(lifts.every((e) => e.note === ''));
});

test('a test lift can be left out for one client, with the reason on the test day', async () => {
  const { workout } = await import('../public/plan.js');
  const p = { start: '2027-01-04', cycles: 2, phases: [{ name: 'A' }], days: [{ name: 'Lift', kind: 'lift', versions: [[['Squat', 'C']]] }, { name: 'Rest', kind: 'rest' }],
    tests: { every: 1, skip: { squat: 'Knee injury', deadlift: '' } } };
  const w = workout(p, 0);
  assert.deepEqual(w.list.filter((e) => ['squat', 'chest', 'deadlift'].includes(e.test)).map((e) => e.test), ['chest']);
  assert.match(w.type.focus, /one lift/); assert.match(w.type.focus, /squat test: Knee injury; deadlift test\./);
});
