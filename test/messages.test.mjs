// The packages and the WhatsApp message templates: numbers, banking details, and the coach's rules (no diet talk).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PACKAGES, OFFERED, pkgLine, lenOf, costText, normPhone, phoneShow, OFFER, offerOpen, offerFor, offerText, payState, addMonths, planDue, planReminder } from '../public/packages.js';
import { MSG, ASK, SHARE, TILE_MSGS, waTo, packagesList, friendLink } from '../public/messages.js';

test('WhatsApp numbers: South African and international forms become digits with the country code', () => {
  for (const [v, want] of [['082 123 4567', '27821234567'], ['0821234567', '27821234567'], ['+27 82 123 4567', '27821234567'], ['0027821234567', '27821234567'], ['27821234567', '27821234567'], ['(082) 123-4567', '27821234567'], ['+44 7700 900123', '447700900123']]) assert.equal(normPhone(v), want, v);
  for (const bad of ['', '12345', '082 123 456', '+27 82 123 45678', 'abc', '0000000000', null]) assert.equal(normPhone(bad), null, String(bad));
  assert.equal(phoneShow('27821234567'), '082 123 4567'); assert.equal(phoneShow('447700900123'), '+447700900123'); assert.equal(phoneShow(null), '');
});

test('the packages: 6-week programs (R500 each, any number), coaching 2 months (R700 a month), full support 4 to 12 months (R600 a month)', () => {
  assert.deepEqual(OFFERED.map((k) => [k, PACKAGES[k].n, PACKAGES[k].price]), [['once6', 1, 'R500 per 6-week program'], ['coach2', 2, 'R700 a month'], ['full', 3, 'R600 a month']]);
  assert.equal(lenOf('once6', 1), 1); assert.equal(lenOf('once6', '7'), 7); assert.equal(lenOf('once6', 0), null); assert.equal(lenOf('once6', 1.5), null); assert.equal(lenOf('once6', 51), null);
  assert.equal(lenOf('coach2'), 2); assert.equal(lenOf('full', 8), 8); assert.equal(lenOf('full', 5), null); assert.equal(lenOf('full', 14), null); assert.equal(lenOf('full', 2), null);
  assert.equal(pkgLine('once6', 1), 'Option 1: 6-week program (R500)'); assert.equal(pkgLine('once6', 3), 'Option 1: 6-week program × 3, back to back: 18 weeks (R1,500)');
  assert.equal(pkgLine('coach2', 2), 'Option 2: Coaching, 2 months (R700 a month)'); assert.equal(pkgLine('full', 8), 'Option 3: Full support, 8 months (R600 a month)');
  assert.equal(pkgLine('full'), 'Option 3: Full support: 4 to 12 months (R600 a month)'); assert.equal(pkgLine('nope'), '');
  assert.equal(pkgLine('months3'), '3-month program (R600 a month)'); // an old package still reads
  assert.equal(costText('full', 8), 'R600 a month for 8 months (R4,800)'); assert.equal(costText('once6', 50), 'R25,000');
  assert.match(PACKAGES.once6.what.join(' '), /No assessments/); assert.ok(!/body fat/i.test(PACKAGES.once6.what.join(' '))); for (const k of ['coach2', 'full']) assert.match(PACKAGES[k].what.join(' '), /Body fat assessment and full body assessment/);
  assert.match(PACKAGES.full.what.join(' '), /Active support on WhatsApp, any time/); assert.ok(!PACKAGES.coach2.what.join(' ').includes('any time'));
});

const ctx = { first: 'Lindi', name: 'Lindi Dube', username: 'lindi', pw: 'Abcd23', url: 'https://apex.test', pkg: 'coach2', len: 2, last: 'Tuesday 29 December', done14: 3, days14: 8, pauseDays: 17, movedTo: 'Saturday 9 January', skipCount: 2, skipWhy: 'sick, no time', bank: 'Bank: Test Bank\nAccount: 123', week: 3, nextTest: 'Monday 8 February', planEnds: '15 March', readyBy: 'Friday 8 January', code: 'K7M2QX', until: 'Saturday 16 January', from: 'Amy Alpha', offer: true, offerOpen: true, guardian: 'Thandi Dube' };

test('messages: the new-client welcome (package, total, banking details) and the payment details, with or without banking details', () => {
  const t = MSG.joined(ctx);
  // short (the coach's decision): the intro, their package and total, the banking details, ready within 7 days; no log-in
  assert.equal(t, 'Hi Lindi! Welcome to Apex Coaching 💪 Thanks for signing up.\n\n*Your package*\nOption 2: Coaching, 2 months (R700 a month)\nTotal: R700 a month for 2 months (R1,400)\n🎁 1 month free: pay for 2 months, train for 3 (January offer)\n\n*Payment*\nBank: Test Bank\nAccount: 123\nReference: Apex - Lindi Dube\nPlease send me the proof of payment here.\n\nYour program will be ready in the app within 7 days of your payment.\n\nCoach Breeze');
  assert.ok(!/Abcd23|Username|apex\.test|log-in|password/i.test(t) && !/\blindi\b/.test(t)); // no log-in, no username
  for (const want of ['Option 2: Coaching, 2 months (R700 a month)', 'Total: R700 a month for 2 months (R1,400)', 'Bank: Test Bank', 'Reference: Apex - Lindi Dube', 'about 7 days']) assert.ok(MSG.payment(ctx).includes(want), want); // the payment details message (clients you made) keeps what's included
  const noBank = MSG.payment({ ...ctx, bank: '' });
  assert.match(noBank, /send you the banking details/); assert.ok(!noBank.includes('Reference'));
  assert.match(MSG.payment({ ...ctx, pkg: undefined }), /Option 1.*\n[\s\S]*Option 3/); // no package chosen yet: all the options
  assert.match(MSG.checkin(ctx), /3 workouts done/); assert.match(MSG.checkin({ ...ctx, week: null }), /^Hi Lindi, time for your weekly check-in/);
  assert.match(MSG.followUp(ctx), /body fat and full body assessment/); assert.ok(!MSG.followUp({ ...ctx, pkg: 'once6', len: 1 }).includes('body fat')); assert.match(MSG.followUp({ ...ctx, pkg: 'once6' }), /end of your 6 weeks/);
  assert.match(MSG.packages(ctx), /To sign up, choose your package and answer the questions here \(about 10 minutes\): https:\/\/apex\.test\/#join$/);
  assert.match(MSG.joined({ ...ctx, pkg: 'full', len: 8, offer: true }), /Option 3: Full support, 8 months \(R600 a month\)[\s\S]*Total: R600 a month for 8 months \(R4,800\)\n🎁 1 month free: pay for 8 months, train for 9/);
  assert.match(MSG.joined({ ...ctx, pkg: 'once6', len: 3 }), /Option 1: 6-week program × 3, back to back: 18 weeks \(R1,500\)/);
  assert.match(ASK.bank({ name: 'Lindi Dube', pkg: 'full', len: 6 }), /option 3: Full support, 6 months \(R600 a month\)\. Please send me the banking details\.$/);
  assert.match(ASK.paid({ name: 'Lindi Dube', pkg: 'once6', len: 2 }), /payment for option 1: 6-week program × 2, back to back: 12 weeks \(R1,000\)/);
  assert.equal(waTo('27821234567', 'Hi & bye'), 'https://wa.me/27821234567?text=Hi%20%26%20bye'); assert.equal(waTo(null, 'x'), 'https://wa.me/?text=x');
});

test('the January offer: coaching packages only, 1 month free (pay 2, train 3; pay 8, train 9), only for sign-ups by 31 January', () => {
  assert.equal(OFFER.until, '2027-01-31'); assert.ok(offerOpen('2027-01-31')); assert.ok(!offerOpen('2027-02-01'));
  assert.ok(offerFor('coach2', true)); assert.ok(offerFor('full', true)); assert.ok(!offerFor('full', false)); assert.ok(!offerFor('once6', true));
  assert.equal(offerText('full', 8), '1 month free: pay for 8 months, train for 9'); assert.equal(offerText('coach2', 2), '1 month free: pay for 2 months, train for 3');
  const list = packagesList(true);
  assert.match(list, /Option 2[\s\S]*🎁 January offer: 1 month free: pay for 2 months, train for 3 \(sign up by 31 January\)/);
  assert.match(list, /Option 3[\s\S]*🎁 January offer: 1 month free: pay for 4 to 12 months and train 1 month longer/);
  assert.equal(list.split('🎁').length, 3); assert.ok(!list.split('*Option 2')[0].includes('🎁')); // not the 6-week program
  assert.ok(!packagesList(false).includes('🎁')); // after January: gone from the packages
  const f8 = { ...ctx, pkg: 'full', len: 8 };
  assert.match(MSG.payment(f8), /Option 3: Full support, 8 months \(R600 a month\)\n[\s\S]*Total: R600 a month for 8 months \(R4,800\)\n🎁 1 month free: pay for 8 months, train for 9 \(January offer\)/);
  assert.ok(!MSG.payment({ ...f8, offer: false }).includes('🎁')); assert.ok(!MSG.payment({ ...ctx, pkg: 'once6', len: 2 }).includes('🎁')); // a client who got it keeps it; never on 6-week programs
  assert.match(MSG.monthly(f8), /payment for your Full support package \(R600\) is due\. You pay for 8 months and train for 9 🎁/); assert.ok(!MSG.monthly({ ...f8, offer: false }).includes('train for'));
  assert.match(MSG.monthly(ctx), /Coaching package \(R700\)/);
  assert.ok(!MSG.renew({ ...ctx, offerOpen: false }).includes('🎁'));
});

test('the friend link: the share text opens the sign-up, with who shared it', () => {
  assert.equal(friendLink('https://apex.test', 'Amy Alpha'), 'https://apex.test/#friend?from=Amy%20Alpha'); assert.equal(friendLink('https://apex.test'), 'https://apex.test/#friend');
  assert.match(SHARE.friend({ url: 'https://apex.test', name: 'Amy Alpha' }), /sign up here: choose a package and answer the questions \(about 10 minutes\):\nhttps:\/\/apex\.test\/#friend\?from=Amy%20Alpha$/);
  assert.ok(!/code/i.test(SHARE.friend({ url: 'https://apex.test', name: 'Amy Alpha' })));
});

test('under 18: the message asking the parent or guardian to confirm', () => {
  const m = MSG.guardian({ guardian: 'Thandi Dube', name: 'Sipho Dube' });
  assert.match(m, /^Hi Thandi! This is Coach Breeze/); assert.match(m, /Sipho Dube has signed up/); assert.match(m, /Please reply to confirm that you agree\. The program only starts once you have confirmed\./); assert.match(m, /at home during the assessments/);
});

test("quick links on the coach's To do: check-ins and reminders say what they should", () => {
  assert.match(MSG.quiet(ctx), /^Hi Lindi, just checking in 💪 I see your last workout in the app was on Tuesday 29 December\. Is everything OK\?/); assert.match(MSG.quiet(ctx), /tap "Pause my plan" in the app/);
  assert.match(MSG.quiet({ ...ctx, last: '' }), /I see you haven't logged a workout in the app yet\./);
  assert.match(MSG.consistency(ctx), /you've done 3 of your 8 workouts/);
  assert.match(MSG.skipped(ctx), /you skipped 2 workouts this week \(sick, no time\)/); assert.match(MSG.skipped({ ...ctx, skipCount: 1, skipWhy: 'injured' }), /skipped a workout this week \(injured\)/);
  assert.equal(MSG.testDay(ctx), `Hi ${ctx.first}, your test day is up next in the app 💪 We do it together: I fill in your results, and then your next workout unlocks.\n\nWhich day and time suit you? Reply and let me know.\n\nCoach Breeze`);
  assert.match(ASK.testday({ name: 'Lindi Dube' }), /^Hi Breeze! It's Lindi Dube\. My test day is up next in the app\. I'd like to book it with you\.\n\nDays and times that suit me:\n1\. \n2\. \n$/);
  assert.match(MSG.pauseLong(ctx), /pauses on this package now add up to 17 days\.\n\nThe terms allow up to 2 weeks of pauses in total per package, and a longer pause needs my OK/);
  assert.match(MSG.doctor(ctx), /go-ahead from your doctor before you start training/);
  // the doctor message: their yes answers, and details asked only where their notes don't explain
  const h = ['yes', 'no', 'no', 'yes', 'no', 'yes', 'no', 'no'], dm = MSG.doctor({ ...ctx, health: h, medical: 'None', injuries: '' });
  assert.match(dm, /In the health questions, you said yes to:\n• a heart problem or high blood pressure\n• another long-term medical condition\n• a bone, joint or muscle problem in the last 12 months\n/);
  assert.match(dm, /Please tell me a bit more, so I can plan your training safely:\n• what the heart problem or blood pressure condition is, and whether it's under control\n• which condition it is\n• which bone, joint or muscle it is, and what happened\n/);
  assert.match(dm, /Because of these answers, please also get a go-ahead from your doctor/);
  const dn = MSG.doctor({ ...ctx, health: h, medical: 'High blood pressure, on pills since 2024', injuries: 'none.' }); // medical explained: only the joint is asked
  assert.ok(!/which condition it is/.test(dn) && !/blood pressure condition is/.test(dn)); assert.match(dn, /safely:\n• which bone, joint or muscle it is, and what happened\n\n/);
  const d1 = MSG.doctor({ ...ctx, health: ['no', 'no', 'no', 'no', 'no', 'no', 'no', 'yes'], medical: '20 weeks', injuries: 'None' });
  assert.match(d1, /you said yes to:\n• being pregnant, or having had a baby in the last 6 months\n\nBecause of this answer, please get a go-ahead/); assert.ok(!/tell me a bit more/.test(d1));
  assert.match(MSG.deleteAsk(ctx), /reply YES to confirm/);
  assert.match(MSG.goingAhead(ctx), /Are you still keen to go ahead\?/); assert.match(MSG.goingAhead(ctx), /delete your account and answers, as the privacy notice says/);
  assert.match(MSG.loginNudge(ctx), /App: https:\/\/apex\.test\nUsername: lindi\n/); assert.ok(!MSG.loginNudge(ctx).includes('Abcd23')); // never a password
  assert.match(MSG.agree(ctx), /agree to the privacy notice and terms/); assert.match(MSG.answers(ctx), /answer the questions in the Apex Coaching app/);
  for (const k of ['quiet', 'consistency', 'skipped', 'testDay', 'pauseLong', 'doctor', 'deleteAsk', 'goingAhead', 'loginNudge', 'agree', 'answers']) assert.match(MSG[k](ctx), /\nCoach Breeze$/, k);
});

test('messages: every template fills in, and none talks about eating or diet', () => {
  const all = [...Object.keys(MSG).map((k) => MSG[k](ctx)), ...Object.keys(ASK).map((k) => ASK[k](ctx)), SHARE.friend(ctx), packagesList(true), packagesList(false)];
  for (const t of all) {
    assert.ok(!/undefined|null|NaN|\[object/.test(t), t.slice(0, 60));
    assert.ok(!/\b(food|meal|meals|protein|diet|eat|eating|nutrition|calories eaten|macros)\b/i.test(t), t.slice(0, 60));
  }
  for (const [k] of TILE_MSGS) assert.equal(typeof MSG[k], 'function', k);
  // the coach's decision: always a blank line between the last sentence and "Coach Breeze"
  for (const k of Object.keys(MSG)) { const t = MSG[k]({ ...ctx, guardian: 'Thandi Dube', health: ['yes', 'no', 'no', 'no', 'no', 'no', 'no', 'no'] }); if (/Coach Breeze$/.test(t)) assert.match(t, /\S\n\nCoach Breeze$/, k); }
});

test('monthly payments: the same date each month as the first payment; due 3 days before, late after 7 days; done when all months are paid', () => {
  assert.equal(addMonths('2027-01-31', 1), '2027-02-28'); assert.equal(addMonths('2027-01-31', 2), '2027-03-31'); assert.equal(addMonths('2027-11-15', 3), '2028-02-15'); assert.equal(addMonths('2028-01-30', 1), '2028-02-29');
  assert.equal(payState('full', 8, [], '2027-02-01'), null); // nothing ticked yet
  assert.equal(payState('once6', 2, ['2027-01-05'], '2027-02-01'), null); // 6-week programs are paid once-off
  assert.deepEqual(payState('full', 8, ['2027-01-05'], '2027-02-01'), { paid: 1, months: 8, due: '2027-02-05', late: -4, status: 'ok' });
  assert.equal(payState('full', 8, ['2027-01-05'], '2027-02-02').status, 'due'); // 3 days before
  assert.equal(payState('full', 8, ['2027-01-05'], '2027-02-05').status, 'due');
  assert.equal(payState('full', 8, ['2027-01-05'], '2027-02-12').status, 'due'); // day 7 of the grace
  assert.deepEqual(payState('full', 8, ['2027-01-05'], '2027-02-13'), { paid: 1, months: 8, due: '2027-02-05', late: 8, status: 'late' });
  // paid late: the date stays the same each month
  assert.equal(payState('full', 8, ['2027-02-10', '2027-01-05'], '2027-02-20').due, '2027-03-05');
  assert.deepEqual(payState('coach2', 2, ['2027-01-05', '2027-02-04'], '2027-03-10'), { paid: 2, months: 2, status: 'done' }); // the free month (January offer) isn't paid
});

test("the coach's 7-day countdown to finish a plan: from the first payment", () => {
  assert.equal(planDue([], '2027-01-10'), null);
  assert.deepEqual(planDue(['2027-01-05'], '2027-01-07'), { due: '2027-01-12', left: 5 });
  assert.deepEqual(planDue(['2027-02-05', '2027-01-05'], '2027-01-12'), { due: '2027-01-12', left: 0 }); // the first payment counts
  assert.deepEqual(planDue(['2027-01-05'], '2027-01-14'), { due: '2027-01-12', left: -2 });
  assert.deepEqual(planDue(['2027-02-25'], '2027-02-27'), { due: '2027-03-04', left: 5 }); // over the month end
});

test('plan reminders at 7, 5, 3 and 1 day left: each stays until the next', () => {
  assert.deepEqual([7, 6, 5, 4, 3, 2, 1, 0, -1].map(planReminder), [7, 7, 5, 5, 3, 3, 1, null, null]);
});

test('booking a consultation: the request on WhatsApp, worded for the package', () => {
  assert.equal(ASK.consult({ name: 'Ada Soon', pkg: 'coach2' }), "Hi Breeze! It's Ada Soon. I'd like to book my online consultation for this week, about my plan.\n\nDays and times that suit me:\n1. \n2. \n\nWhat I'd like to ask about:\n");
  assert.match(ASK.consult({ name: 'Ada Soon', pkg: 'full' }), /my online consultation for this week/);
  assert.match(ASK.consult({ name: 'Ada Soon', pkg: 'once6' }), /my consultation about my plan \(the once-off one with my 6-week program\)/);
  assert.match(ASK.consult({ name: 'Ada Soon' }), /book a consultation about my plan\./);
  assert.ok(PACKAGES.once6.what.includes('1 consultation to ask about your plan (once-off)'));
  for (const k of ['coach2', 'full']) assert.ok(PACKAGES[k].what.includes('1 online consultation a week to ask about your plan'));
});

test('Full support: the check-in after a session they ticked done', () => {
  assert.equal(MSG.session({ first: 'Fay', sessName: 'Upper body', sessWhen: 'today', sessNote: 'Felt strong' }), 'Hi Fay, nice work on today\'s session: Upper body 💪\n\nI saw your note: "Felt strong"\n\nHow did it feel: easy, just right or hard? Any pain or niggles?\n\nCoach Breeze');
  assert.equal(MSG.session({ first: 'Fay', sessName: 'Lower', sessWhen: 'yesterday', sessNote: '' }), "Hi Fay, nice work on yesterday's session: Lower 💪\n\nHow did it feel: easy, just right or hard? Any pain or niggles?\n\nCoach Breeze");
});

