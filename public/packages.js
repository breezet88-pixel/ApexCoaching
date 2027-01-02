// Apex Coaching packages: the coach's packages and prices (from 2 January 2027). Shown on the sign-up page and in the WhatsApp messages.
// The key is kept with the client's answers (intake.package), with intake.length: how many 6-week programs (once6)
// or how many months (coach2: always 2; full: 4, 6, 8, 10 or 12). Keep old keys when a package changes (old: not offered).
export const PACKAGES = {
  once6: { n: 1, name: '6-week program', short: '6-week program', price: 'R500 per 6-week program', rand: 500, what: ['Your own 6-week program in the app, with tracking', '1 consultation to ask about your plan (once-off)', 'A follow-up at the end of each 6 weeks', 'No assessments: they come with the coaching packages', 'Take one, or 2 or more back to back'] },
  coach2: { n: 2, name: 'Coaching: 2 months', short: 'Coaching', price: 'R700 a month', rand: 700, monthly: true, months: [2], what: ['Your own program in the app', 'Weekly check-ins and support', '1 online consultation a week to ask about your plan', 'Body fat assessment and full body assessment'] },
  full: { n: 3, name: 'Full support: 4 to 12 months', short: 'Full support', price: 'R600 a month', rand: 600, monthly: true, months: [4, 6, 8, 10, 12], what: ['Your own program in the app', 'Weekly check-ins', '1 online consultation a week to ask about your plan', 'Active support on WhatsApp, any time', 'Body fat assessment and full body assessment', 'Choose 4, 6, 8, 10 or 12 months'] },
  // before 2 January 2027: kept so older answers still read, not offered
  support6: { old: true, name: '6-week program with support', short: '6-week program with support', price: 'R700', rand: 700, what: ['Your own 6-week program in the app', 'Weekly check-ins', 'Active support on WhatsApp'] },
  months3: { old: true, name: '3-month program', short: '3-month program', price: 'R600 a month', rand: 600, monthly: true, months: [3], what: ['Your own 3-month program in the app', 'Weekly check-ins', 'All tests, including body fat'] },
};
export const OFFERED = Object.keys(PACKAGES).filter((k) => !PACKAGES[k].old);
export const MAX_6WEEK = 50; // "unlimited" (the coach's decision): any number back to back; 50 is about 6 years
// the length of a package: how many 6-week programs, or how many months; null if it doesn't fit the package
export function lenOf(k, v) {
  const p = PACKAGES[k]; if (!p) return null;
  if (p.months?.length === 1) return p.months[0];
  const n = Number(v);
  if (k === 'once6') return Number.isInteger(n) && n >= 1 && n <= MAX_6WEEK ? n : null;
  return p.months?.includes(n) ? n : null;
}
// monthly payments (the terms: paid in advance on the same date each month as the first payment; 7 days' grace, then the program pauses).
// The coach ticks each payment; the first sets the date, and each covers a month. The January offer's free month isn't paid.
export const PAY_SOON = 3, PAY_GRACE = 7; // flag it 3 days before it's due; late after 7 days
export const addMonths = (d, n) => { const [y, m, day] = d.split('-').map(Number), last = new Date(Date.UTC(y, m + n, 0)).getUTCDate(); return new Date(Date.UTC(y, m - 1 + n, Math.min(day, last))).toISOString().slice(0, 10); };
// null: not a monthly package, or no payment ticked yet. status: ok, due (from 3 days before to 7 days after), late, or done (all months paid)
export function payState(k, len, paid, today) {
  if (!PACKAGES[k]?.monthly || !paid?.length) return null;
  const months = lenOf(k, len), n = paid.length, first = [...paid].sort()[0];
  if (months && n >= months) return { paid: n, months, status: 'done' };
  const due = addMonths(first, n), late = Math.round((Date.parse(today) - Date.parse(due)) / 864e5);
  return { paid: n, months, due, late, status: late > PAY_GRACE ? 'late' : late >= -PAY_SOON ? 'due' : 'ok' };
}
// the plan is ready within 7 days of the first payment (the welcome and the terms say so): the coach's countdown. left: days to go (0: today; below 0: late)
export const PLAN_DAYS = 7, PLAN_REMIND = [7, 5, 3, 1]; // reminders at 7, 5, 3 and 1 day left (the coach's decision)
// the latest reminder reached (7, 5, 3 or 1), or null on the day it's due and after
export const planReminder = (left) => left >= 1 ? Math.min(...PLAN_REMIND.filter((m) => m >= left)) : null;
export function planDue(paid, today) {
  if (!paid?.length) return null;
  const due = new Date(Date.parse([...paid].sort()[0] + 'T00:00:00Z') + PLAN_DAYS * 864e5).toISOString().slice(0, 10);
  return { due, left: Math.round((Date.parse(due) - Date.parse(today)) / 864e5) };
}
export const rands = (n) => `R${Math.round(n).toLocaleString('en-US')}`; // R1,500
// how long, in words: "6 weeks", "3 × 6 weeks back to back (18 weeks)", "8 months"
export function lenText(k, v) {
  const L = lenOf(k, v); if (!L) return '';
  if (k === 'once6') return L === 1 ? '6 weeks' : `${L} × 6 weeks back to back (${L * 6} weeks)`;
  return `${L} months`;
}
// what it costs: "R1,500" for 6-week programs; "R600 a month for 8 months (R4,800)" for the monthly ones
export function costText(k, v) {
  const p = PACKAGES[k], L = lenOf(k, v); if (!p || !L) return p?.price || '';
  if (k === 'once6') return rands(p.rand * L);
  return p.monthly ? `${p.price} for ${L} months (${rands(p.rand * L)})` : p.price;
}
// "Option 3: Full support, 8 months (R600 a month)"; with no length: "Option 3: Full support: 4 to 12 months (R600 a month)"
export function pkgLine(k, v) {
  const p = PACKAGES[k]; if (!p) return '';
  const head = p.n ? `Option ${p.n}: ` : '', L = lenOf(k, v);
  if (!L || p.old) return `${head}${p.name} (${p.price})`;
  if (k === 'once6') return `${head}6-week program${L > 1 ? ` × ${L}, back to back: ${L * 6} weeks` : ''} (${rands(p.rand * L)})`;
  return `${head}${p.short}, ${L} months (${p.price})`;
}
// the offer (the coach's decision): sign up by 31 January 2027 and the coaching packages get 1 month free (pay 2, train 3; pay 4, train 5…).
// A client who chooses a coaching package in time (sign-up or in-app answers) has intake.offer = true and keeps it after the offer ends.
export const OFFER = { until: '2027-01-31', label: 'January offer', pkgs: ['coach2', 'full'] };
export const offerOpen = (day) => day <= OFFER.until; // day: YYYY-MM-DD
export const offerFor = (pkg, has) => !!has && OFFER.pkgs.includes(pkg); // has: the client got the offer
export function offerText(k, v) {
  const L = lenOf(k, v);
  if (k === 'full' && !PACKAGES.full.months.includes(Number(v))) return '1 month free: pay for 4 to 12 months and train 1 month longer';
  return L ? `1 month free: pay for ${L} months, train for ${L + 1}` : '1 month free on coaching';
}

// age (the coach's decision): 13 or older; under 18 needs a parent or guardian's consent (their name and WhatsApp number)
export const MIN_AGE = 13, ADULT = 18; // the age itself: ageOn in plan.js

// WhatsApp numbers are kept as digits with the country code (27…): 082 123 4567, +27 82 123 4567 and 0027821234567 all become 27821234567
export function normPhone(v) {
  let d = String(v ?? '').replace(/[\s().-]/g, '');
  if (/^\+\d+$/.test(d)) d = d.slice(1);
  else if (/^00\d+$/.test(d)) d = d.slice(2);
  else if (/^0\d{9}$/.test(d)) d = `27${d.slice(1)}`;
  if (!/^[1-9]\d{7,14}$/.test(d) || (d.startsWith('27') && d.length !== 11)) return null;
  return d;
}
export const phoneShow = (d) => (!d ? '' : /^27\d{9}$/.test(d) ? `0${d.slice(2, 4)} ${d.slice(4, 7)} ${d.slice(7)}` : `+${d}`);
