// Apex Coaching packages: the coach's basic packages and prices. Shown on the sign-up page and in the WhatsApp messages.
// The key is kept with the client's answers (intake.package), so keep old keys when a package changes.
export const PACKAGES = {
  once6: { n: 1, name: '6-week program', price: 'R500 once-off', what: ['Your own 6-week program in the app, with tracking', 'A follow-up at the end of the 6 weeks, with tests (no body fat test)'] },
  support6: { n: 2, name: '6-week program with support', price: 'R700', what: ['Your own 6-week program in the app', 'Weekly check-ins', 'Active support on WhatsApp'] },
  months3: { n: 3, name: '3-month program', price: 'R600 a month', what: ['Your own 3-month program in the app', 'Weekly check-ins', 'All tests, including body fat'] },
};
// the offer (the coach's decision): sign up by 31 January 2027 and the 3-month program gets 1 month free.
// A client who signs up or answers the questions in time has intake.offer = true and keeps it after the offer ends.
export const OFFER = { until: '2027-01-31', label: 'January offer', text: '1 month free: pay for 3 months, train for 4', pkgs: ['months3'] };
export const offerOpen = (day) => day <= OFFER.until; // day: YYYY-MM-DD
export const offerFor = (pkg, has) => !!has && OFFER.pkgs.includes(pkg); // has: the client got the offer
export const pkgLine = (k) => { const p = PACKAGES[k]; return p ? `Option ${p.n}: ${p.name} (${p.price})` : ''; };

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
