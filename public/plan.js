// The plan engine: turns a client's plan (set by the coach) into workout number n.
// Workouts follow each other in order; the plan moves on when a workout is finished, not by the calendar.
//
// A plan looks like this (see README.md for every field):
// { title, start: 'YYYY-MM-DD', cycles: 6, where: { gym: '🏋️ Virgin Active', home: '🏠 Home gym' },
//   phases: [{ name, text, C: '4 × 8–10', A: '3 × 10–12', P: '4 × 5–8', rest, effort }],   // one per block, round and round
//   cycleTips: ['…one per cycle'], flags: { knee: '…' }, range: ['…one per cycle'], rangeMatch: 'lunge|split squat',
//   notes: { big: '…', P: '…' },
//   demos: { 'Plan move name': ['Library move (public/demos/library.json)', 'optional note'] },   // moves named like the library need no entry
//   days: [{ k, name, tiny, focus, c, t, where, flag, kind: 'lift'|'cardio'|'free'|'rest',
//            versions: [[['Move', 'C'|'A'|'P'|'3 × 12']]],   // lift: swap every block; cardio: swap every cycle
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
  const m = t.match(/^(\d+)\s*×\s*(.+)$/);
  if (m) return { kind: /sec/.test(m[2]) ? 'sec' : /round/.test(m[2]) ? 'round' : 'reps', count: Math.min(+m[1], 12) };
  if (/min/.test(t)) return { kind: 'time', count: 1 };
  return { kind: 'reps', count: 1 };
}

export const cycleLength = (plan) => plan.days.length;
export const cyclesPerBlock = (plan) => Math.max(1, plan.cycles || 6);
export const blockLength = (plan) => cycleLength(plan) * cyclesPerBlock(plan);
export const phaseOf = (plan, block) => plan.phases[block % plan.phases.length];

export function workout(plan, n) {
  const len = cycleLength(plan), cycles = cyclesPerBlock(plan);
  const cycle = Math.floor(n / len), day = n % len, block = Math.floor(cycle / cycles), inBlock = cycle % cycles;
  const P = phaseOf(plan, block), type = plan.days[day];
  const deload = cycles > 1 && inBlock === cycles - 1 && type.kind !== 'rest';
  const target = (k) => {
    if (k !== 'C' && k !== 'A' && k !== 'P') return k;
    const t = P[k] || P.A || '3 × 10–12';
    return deload ? `2 × ${t.split('×')[1].trim()}` : t;
  };
  const pick = (arr, i) => (arr && arr.length ? arr[i % arr.length] : []);
  let list = [], extra = null, info = null;
  if (type.kind === 'lift') list = pick(type.versions, block).map(([name, k]) => ({ name, target: target(k), big: k === 'C', pu: k === 'P' }));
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
