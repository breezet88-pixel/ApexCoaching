// The plan engine: turns a client's plan (set by the coach) into workout number n.
// Workouts follow each other in order; the plan moves on when a workout is finished, not by the calendar.
//
// A plan looks like this (see README.md for every field):
// { title, start: 'YYYY-MM-DD', cycles: 6, where: { gym: '🏋️ Gym', home: '🏠 Home gym' },
//   blocks: 3 (optional; how many blocks the plan runs before the coach builds the next one; default: one per phase),
//   phases: [{ name, text, C: '4 × 6–8', B: '4 × 10–12', A: '3 × 10–12', P: '4 × 5–8', rest, effort }],   // one per block, round and round
//   // C: main lift (heavier, lower reps), B: big-muscle accessory (legs, back, chest: one more set), A: accessory, P: pull-up
//   cycleTips: ['…one per cycle'], flags: { knee: '…' }, range: ['…one per cycle'], rangeMatch: 'lunge|split squat',
//   notes: { big: '…', P: '…' },
//   tests: { every: 5 (cycles; default once a block), skinfold: false (to leave it out), pullup: '…', from: 0, skip: { squat: 'Knee injury' } (a lift left out for this client, with the reason),
//            relate: { 'Incline dumbbell press': ['chest', 0.7, 'pair'] } },   // suggested weights from the last test; 'pair' = two dumbbells (both added)
//          // the three lifts are the same for everyone (the coach's decision): TEST_MOVES, not set in the plan
//          // a test day is added before the first workout of each block (from block `from`, counting from 0),
//          // so day 1 and everything after it move along one day in that block
//   demos: { 'Plan move name': ['Library move (public/demos/library.json)', 'optional note'] },   // moves named like the library need no entry
//   days: [{ k, name, tiny, focus, c, t, where, flag, kind: 'lift'|'cardio'|'free'|'rest',
//            versions: [[['Move', 'C'|'B'|'A'|'P'|'3 × 12']]],   // lift: swap every block; cardio: swap every cycle
//            deload: [['Easy cardio', '30 min']],              // cardio only
//            options: [{ title, text, ex: [['Move', '3 × 12']] }], // free only, one per cycle
//            info: [['Sleep', '7–9 hours']],                    // rest only
//            warm: { mins, list: [['Move', 'dose']] }, cool: { mins, list } }] }

export const DEFAULT_NOTES = {
  big: 'Big lift: warm up with 2 lighter sets first',
  P: "Strict reps. If you can't reach the bottom of the range, finish the set with a band. When every set hits the top, add weight.",
};

// what to fill in for a target: reps (and kg) per set, seconds per set, rounds, or minutes
export function fieldsFor(target) {
  const t = String(target || '');
  if (t === VO2_TARGET) return { kind: 'vo2', count: 0 };
  if (t === SKIN_TARGET) return { kind: 'skin', count: 0 };
  const m = t.match(/^(\d+)\s*×\s*(.+)$/);
  if (m) return { kind: /sec/.test(m[2]) ? 'sec' : /round/.test(m[2]) ? 'round' : 'reps', count: Math.min(+m[1], 12), ...(/max reps/.test(m[2]) ? { noKg: true } : {}) };
  if (/min/.test(t)) return { kind: 'time', count: 1 };
  return { kind: 'reps', count: 1 };
}

// ---------- the test day: estimated 1-rep maxes, max pull-ups and VO2max ----------
export const VO2_TARGET = 'Your VO2max test';
export const TEST_LIFTS = [['squat', 'Squat'], ['chest', 'Bench press'], ['deadlift', 'Deadlift']];
// the tested lifts are the same for every client (the coach's decision), so results always compare: [library move, how it reads]
export const TEST_MOVES = { squat: ['Barbell back squat', 'barbell back squat'], chest: ['Barbell bench press', 'flat barbell bench press'], deadlift: ['Barbell deadlift', 'barbell deadlift'] };
export const SKIN_TARGET = '7 sites, in mm';
// a test day comes before cycle c (so straight after the rest day that ends the cycle before):
// every tests.every cycles (default: once a block), starting at cycle tests.from (default 0)
// the plan ends after plan.blocks blocks (default: once through the phases); the app then goes round again,
// and the coach's dashboard warns 14 days ahead. Returns the number of workouts in the plan.
export function planWorkouts(plan) {
  const blocks = Math.max(1, plan.blocks || plan.phases?.length || 1);
  let n = 0; while (n < 5000 && workout(plan, n).block < blocks) n++;
  return n;
}
export const testEvery = (plan) => Math.max(1, plan.tests?.every || cyclesPerBlock(plan));
export const testBefore = (plan, c) => !!plan.tests && c >= (plan.tests.from || 0) && (c - (plan.tests.from || 0)) % testEvery(plan) === 0;
function testDay(plan) {
  const t = plan.tests, first = plan.days[0] || {}, skip = t.skip || {};
  const left = TEST_LIFTS.filter(([k]) => skip[k] != null), why = (r) => (String(r || '').trim() ? `: ${String(r).trim()}` : '');
  const type = { k: 'test', name: 'Test day', tiny: 'Test', kind: 'test', c: '#2b2b2b', t: '#fff', where: t.where ?? first.where ?? '',
    focus: `Your regular test: body fat, an estimated 1-rep max on ${['three', 'two', 'one', 'no'][left.length]} lift${left.length === 2 ? '' : 's'}, max pull-ups and VO2max. It shows your progress on the charts.${left.length ? ` Left out for you by your coach: ${left.map(([k, l]) => `${l.toLowerCase()} test${why(skip[k])}`).join('; ')}.` : ''}`,
    warm: t.warm || first.warm || null, cool: t.cool || first.cool || null };
  const list = [
    ...(t.skinfold === false ? [] : [{ name: 'Body fat: 7-site skinfold', target: SKIN_TARGET, test: 'skin' }]),
    ...TEST_LIFTS.filter(([k]) => skip[k] == null).map(([k, label]) => ({ name: `${label} test: ${TEST_MOVES[k][1]}`, move: TEST_MOVES[k][0], target: '1 × 3–5', test: k, note: '' })),
    { name: `Pull-up test: ${t.pullup || 'strict pull-ups'}`, move: 'Pull-up', target: '1 × max reps', test: 'pullup', note: t.pullupNote || '' },
    { name: 'VO2max test', target: VO2_TARGET, test: 'vo2' },
  ];
  return { type, list };
}
// VO2max (ml/kg/min) from the test each person chose: a watch reading, a 2 km row, or a 12-minute run (Cooper)
export function vo2max(v = {}) {
  const num = (x) => (String(x ?? '').trim() === '' ? NaN : Number(x));
  if (v.method === 'watch') { const x = num(v.value); return x > 0 ? x : null; }
  if (v.method === 'run') { const m = num(v.metres); return m > 600 ? (m - 504.9) / 44.73 : null; }
  if (v.method === 'row') { // 2 km row: recreational-rower formulas (litres a minute), divided by body weight
    const t = (num(v.min) || 0) + (num(v.sec) || 0) / 60, kg = num(v.kg);
    if (!(t > 4) || !(kg > 30) || !v.sex) return null;
    const litres = v.sex === 'female' ? 10.26 - 0.93 * t : 10.7 - 0.9 * t;
    return litres > 0 ? (litres * 1000) / kg : null;
  }
  return null;
}
export const e1rm = (kg, reps) => (reps <= 1 ? kg : kg * (1 + Math.min(reps, 15) / 30)); // estimated 1-rep max (Epley); a single is the real thing
// how to do each test: steps shared by the lifts, then tips for each one
export const TEST_GUIDE = {
  rm5: ['The 3–5 rep test (the standard one)', [
    'Pick a weight you think you can lift about 5 times with good form. Call it your test weight.',
    'Warm up with lighter sets, resting 1 to 2 min between them: 10 reps at about 40% of the test weight, 5 reps at 60%, 3 reps at 75%, then 1 rep at 90%.',
    'Rest 3 min. Do one set with the test weight: as many clean reps as you can, up to 5, and stop before your form breaks.',
    'Got 3 to 5? Log the weight and the reps. The app works out your 1-rep max.',
    'Got 6 or more? Rest 3 to 5 min, add about 5 to 10% and try once more. Got fewer than 3? Rest, take off about 10% and try once more. No more than 2 heavy sets.',
  ]],
  rm1: ['A true 1-rep max (only if you are experienced)', [
    'Only with a spotter or safety bars, and only if the lift feels solid and pain-free. If not sure, do the 3–5 rep test.',
    'Warm up: 5 reps at about 50% of your best guess, 3 at 70%, 2 at 80%, 1 at 90%. Rest 2 to 3 min between sets.',
    'Rest 3 to 5 min, then try 1 rep at your best guess. Made it with good form? Rest 3 to 5 min and add 2.5 to 5%.',
    'Stop at 3 heavy tries, or at the first rep that is slow and ugly. Log your best clean single as 1 rep.',
  ]],
  safety: 'Stop straight away if anything hurts (not just hard work). A clean rep is full range, controlled, no bouncing and no help.',
  lifts: {
    squat: ['Barbell back squat', ['In a squat rack: set the safety bars just below the bottom of your squat before you start.', 'Bar on your upper back (not your neck), feet about shoulder-width, toes turned out a little.', 'Breathe in and brace, then sit down under control to at least parallel and drive up. Knees follow your toes.', 'If a rep fails, lower the bar onto the safety bars. Never squat heavy without them.']],
    chest: ['Flat barbell bench press', ['Lie on a flat bench with your eyes under the bar, feet flat on the floor, shoulder blades squeezed together.', 'Hands a little wider than shoulder-width. Unrack with straight arms.', 'Lower the bar to your lower chest with elbows about 45° from your body, touch, then press up. No bouncing off the chest.', 'Use a spotter or safety arms on the heavy sets. Never test alone without them.', 'Log the total weight: the bar (usually 20 kg) plus the plates.']],
    deadlift: ['Barbell deadlift', ['Stand with the barbell over your mid-foot, feet about hip-width.', 'Hips back, chest up, back flat. Grip, take the slack out of the bar, then stand up.', 'Lock out by standing tall. Do not lean back.', 'Lower under control. Reset on every rep: no bouncing off the floor.', 'Stop the test if your back rounds.']],
    pullup: ['Pull-up', ['Start from a dead hang with straight arms, hands just wider than your shoulders.', 'Pull until your chin is over the bar, then lower all the way to straight arms.', 'No swinging or kicking. A rep that is not full range does not count.', 'One set only: as many as you can. Log the number.']],
  },
};
// a suggested working weight from an estimated 1-rep max: for the low end of the rep range plus 2 reps in reserve,
// 60% of that in a deload; rounded to 2 kg per dumbbell (pair) or 2.5 kg otherwise
export function suggestKg(oneRm, target, { deload = false, pair = false, ratio = 1 } = {}) {
  const m = String(target || '').match(/^\d+\s*×\s*(\d+)/); if (!m || !(oneRm > 0)) return null;
  const reps = +m[1] + 2, kg = ((oneRm * ratio) / (1 + reps / 30)) * (deload ? 0.6 : 1);
  return pair ? { each: Math.max(1, Math.round(kg / 2 / 2) * 2) } : { kg: Math.max(2.5, Math.round(kg / 2.5) * 2.5) };
}

export const cycleLength = (plan) => plan.days.length;
export const cyclesPerBlock = (plan) => Math.max(1, plan.cycles || 6);
export function blockLength(plan, block = 0) {
  const c = cyclesPerBlock(plan); let n = cycleLength(plan) * c;
  for (let i = block * c; i < (block + 1) * c; i++) if (testBefore(plan, i)) n++;
  return n;
}
// the number of the first workout of a block
export function blockStart(plan, block) { let n = 0; for (let b = 0; b < block; b++) n += blockLength(plan, b); return n; }
export const phaseOf = (plan, block) => plan.phases[block % plan.phases.length];

export function workout(plan, n) {
  const len = cycleLength(plan), cycles = cyclesPerBlock(plan);
  let cycle = 0, k = n, test = null;
  for (;;) { // walk the cycles; a test day sits in front of some of them
    if (testBefore(plan, cycle)) { if (k === 0) { test = testDay(plan); break; } k -= 1; }
    if (k < len) break;
    k -= len; cycle++;
  }
  const block = Math.floor(cycle / cycles), inBlock = cycle % cycles, day = test ? -1 : k; // day -1: the test day
  const P = phaseOf(plan, block), type = test ? test.type : plan.days[day];
  const deload = !test && cycles > 1 && inBlock === cycles - 1 && type.kind !== 'rest';
  const target = (k) => {
    if (!['C', 'B', 'A', 'P'].includes(k)) { const m = deload && String(k).match(/^(\d+)\s*×\s*(.+)$/); return m && +m[1] > 2 ? `2 × ${m[2]}` : k; }
    const t = P[k] || P.A || '3 × 10–12';
    return deload ? `2 × ${t.split('×')[1].trim()}` : t;
  };
  const pick = (arr, i) => (arr && arr.length ? arr[i % arr.length] : []);
  let list = [], extra = null, info = null;
  if (test) list = test.list;
  else if (type.kind === 'lift') list = pick(type.versions, block).map(([name, k]) => ({ name, target: target(k), big: k === 'C', pu: k === 'P', code: k }));
  else if (type.kind === 'cardio') list = (deload && type.deload ? type.deload : pick(type.versions, cycle)).map(([name, t]) => ({ name, target: target(t) }));
  else if (type.kind === 'free') { extra = pick(type.options, cycle) || null; list = (extra?.ex || []).map(([name, t]) => ({ name, target: target(t) })); }
  else info = type.info || [];
  if (plan.rangeMatch && plan.range) {
    const re = new RegExp(plan.rangeMatch, 'i');
    for (const e of list) if (re.test(e.name)) { e.range = plan.range[inBlock % plan.range.length]; if (!/each/.test(e.target)) e.target += ' each leg'; }
  }
  const hasWC = list.length > 0;
  return { n, cycle, day, block, inBlock, len, cycles, phase: P, type, deload, list, extra, info, warm: hasWC ? type.warm || null : null, cool: hasWC ? type.cool || null : null };
}

// ---------- body fat: 7-site skinfold (Jackson-Pollock), body density to % fat with the Siri equation ----------
export const SKINFOLD_SITES = [
  ['chest', 'Chest', 'Diagonal fold between the front armpit fold and the nipple.'],
  ['midaxillary', 'Midaxillary', 'Fold on the side of the body, straight down from the middle of the armpit, level with the bottom of the breastbone.'],
  ['triceps', 'Triceps', 'Vertical fold on the back of the upper arm, halfway between the point of the shoulder and the elbow.'],
  ['subscapular', 'Subscapular', 'Diagonal fold just below the bottom tip of the shoulder blade.'],
  ['abdominal', 'Abdomen', 'Vertical fold 2 cm to the right of the belly button.'],
  ['suprailiac', 'Suprailiac', 'Diagonal fold just above the top of the hip bone.'],
  ['thigh', 'Thigh', 'Vertical fold on the front of the thigh, halfway between the hip crease and the kneecap.'],
];
export function ageOn(dob, date) {
  if (!dob || !date) return null;
  const [y, m, d] = dob.split('-').map(Number), [Y, M, D] = date.split('-').map(Number);
  return Y - y - (M < m || (M === m && D < d) ? 1 : 0);
}
export function bodyFat(sites, age, sex) {
  const vals = SKINFOLD_SITES.map(([k]) => Number(sites?.[k]));
  if (vals.some((v) => !(v > 0)) || !(age > 0) || !['male', 'female'].includes(sex)) return null;
  const S = vals.reduce((a, v) => a + v, 0);
  const density = sex === 'female' ? 1.097 - 0.00046971 * S + 0.00000056 * S * S - 0.00012828 * age
    : 1.112 - 0.00043499 * S + 0.00000055 * S * S - 0.00028826 * age;
  return { sum: S, density, pct: 495 / density - 450 };
}

// ---------- keeping finished workouts as they were done ----------
// A finished workout keeps the move names and targets it was done with (saved with it), so when the coach swaps a
// move later, past logs and the weights suggested from them stay with the move that was really done.
export function stampDone(wk, rec) {
  if (!rec?.items) return rec;
  wk.list.forEach((e, i) => { if (rec.items[i]) { rec.items[i].name = e.name; rec.items[i].target = e.target; } });
  return rec;
}
export function asDone(wk, rec) {
  if (!rec?.finished || !rec.items || rec.items.length !== wk.list.length || !rec.items.every((it) => it && typeof it.name === 'string')) return wk;
  return { ...wk, list: wk.list.map((e, i) => (e.name === rec.items[i].name && e.target === rec.items[i].target ? e
    : { ...e, name: rec.items[i].name, target: rec.items[i].target || e.target, swapped: true })) };
}
// every move in a plan, in workout order (warm-up, moves, deload, free-day options, cool-down), with where it sits
export function planMoves(p) {
  const out = [];
  (p?.days || []).forEach((d, di) => {
    const add = (sec, arr, base) => (arr || []).forEach((e, i) => { if (Array.isArray(e)) out.push({ di, sec, path: [...base, i], name: e[0], dose: e[1] }); });
    add('Warm-up', d.warm?.list, ['days', di, 'warm', 'list']);
    (d.versions || []).forEach((v, vi) => add(d.versions.length > 1 ? `Version ${vi + 1}` : 'Moves', v, ['days', di, 'versions', vi]));
    add('Deload cycle', d.deload, ['days', di, 'deload']);
    (d.options || []).forEach((o, oi) => add(`Option ${oi + 1}${o.title ? `: ${o.title}` : ''}`, o.ex, ['days', di, 'options', oi, 'ex']));
    add('Cool-down', d.cool?.list, ['days', di, 'cool', 'list']);
  });
  return out;
}
// swap a move for another everywhere in the plan; returns how many places changed
export function swapEverywhere(p, from, to) {
  let n = 0;
  for (const m of planMoves(p)) if (m.name === from) { let a = p; for (const k of m.path) a = a[k]; a[0] = to; n++; }
  return n;
}
