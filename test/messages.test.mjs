// The packages and the WhatsApp message templates: numbers, banking details, and the coach's rules (no diet talk).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PACKAGES, pkgLine, normPhone, phoneShow, OFFER, offerOpen, offerFor } from '../public/packages.js';
import { MSG, ASK, SHARE, TILE_MSGS, waTo, packagesList, friendLink } from '../public/messages.js';

test('WhatsApp numbers: South African and international forms become digits with the country code', () => {
  for (const [v, want] of [['082 123 4567', '27821234567'], ['0821234567', '27821234567'], ['+27 82 123 4567', '27821234567'], ['0027821234567', '27821234567'], ['27821234567', '27821234567'], ['(082) 123-4567', '27821234567'], ['+44 7700 900123', '447700900123']]) assert.equal(normPhone(v), want, v);
  for (const bad of ['', '12345', '082 123 456', '+27 82 123 45678', 'abc', '0000000000', null]) assert.equal(normPhone(bad), null, String(bad));
  assert.equal(phoneShow('27821234567'), '082 123 4567'); assert.equal(phoneShow('447700900123'), '+447700900123'); assert.equal(phoneShow(null), '');
});

test('the packages: three basic options with their prices', () => {
  assert.deepEqual(Object.values(PACKAGES).map((p) => [p.n, p.price]), [[1, 'R500 once-off'], [2, 'R700'], [3, 'R600 a month']]);
  assert.equal(pkgLine('support6'), 'Option 2: 6-week program with support (R700)'); assert.equal(pkgLine('nope'), '');
  assert.match(PACKAGES.once6.what.join(' '), /no body fat/); assert.match(PACKAGES.months3.what.join(' '), /including body fat/);
});

const ctx = { first: 'Lindi', name: 'Lindi Dube', username: 'lindi', pw: 'Abcd23', url: 'https://apex.test', pkg: 'support6', bank: 'Bank: Test Bank\nAccount: 123', week: 3, nextTest: 'Monday 8 February', planEnds: '15 March', readyBy: 'Friday 8 January', code: 'K7M2QX', until: 'Saturday 16 January', from: 'Amy Alpha', offer: true, offerOpen: true };

test('messages: log-in and payment details, with or without banking details', () => {
  const t = MSG.profileReady(ctx);
  for (const want of ['Username: lindi', 'Temporary password: Abcd23', 'https://apex.test', 'Option 2: 6-week program with support (R700)', 'Bank: Test Bank', 'Reference: Apex - Lindi Dube', 'about 7 days']) assert.ok(t.includes(want), want);
  const noBank = MSG.payment({ ...ctx, bank: '' });
  assert.match(noBank, /send you the banking details/); assert.ok(!noBank.includes('Reference'));
  assert.match(MSG.payment({ ...ctx, pkg: undefined }), /Option 1.*\n[\s\S]*Option 3/); // no package chosen yet: all the options
  assert.match(MSG.checkin(ctx), /3 workouts done/); assert.match(MSG.checkin({ ...ctx, week: null }), /^Hi Lindi, time for your weekly check-in/);
  assert.match(MSG.followUp({ ...ctx, pkg: 'months3' }), /body fat test/); assert.ok(!MSG.followUp(ctx).includes('body fat'));
  assert.match(MSG.packages(ctx), /https:\/\/apex\.test\/#join/);
  assert.match(ASK.bank({ name: 'Lindi Dube', pkg: 'months3' }), /option 3: 3-month program \(R600 a month\)\. Please send me the banking details\.$/);
  assert.equal(waTo('27821234567', 'Hi & bye'), 'https://wa.me/27821234567?text=Hi%20%26%20bye'); assert.equal(waTo(null, 'x'), 'https://wa.me/?text=x');
});

test('the January offer: 3-month program, pay for 3 and train for 4, only for sign-ups by 31 January', () => {
  assert.equal(OFFER.until, '2027-01-31'); assert.ok(offerOpen('2027-01-31')); assert.ok(!offerOpen('2027-02-01'));
  assert.ok(offerFor('months3', true)); assert.ok(!offerFor('months3', false)); assert.ok(!offerFor('once6', true));
  assert.match(packagesList(true), /Option 3[\s\S]*🎁 January offer: 1 month free: pay for 3 months, train for 4 \(sign up by 31 January\)/);
  assert.equal(packagesList(true).split('🎁').length, 2); // only the 3-month program
  assert.ok(!packagesList(false).includes('🎁')); // after January: gone from the packages
  const m3 = { ...ctx, pkg: 'months3' };
  assert.match(MSG.payment(m3), /🎁 1 month free: pay for 3 months, train for 4/); assert.ok(!MSG.payment({ ...m3, offer: false }).includes('🎁')); // a client who got it keeps it
  assert.match(MSG.monthly(m3), /pay for 3 months and train for 4/); assert.ok(!MSG.monthly({ ...m3, offer: false }).includes('train for 4'));
  assert.ok(!MSG.renew({ ...ctx, offerOpen: false }).includes('🎁'));
});

test('the friend link: share text, asking for a code, and the code message', () => {
  assert.equal(friendLink('https://apex.test', 'Amy Alpha'), 'https://apex.test/#friend?from=Amy%20Alpha'); assert.equal(friendLink('https://apex.test'), 'https://apex.test/#friend');
  assert.match(SHARE.friend({ url: 'https://apex.test', name: 'Amy Alpha' }), /register here and ask Breeze for your sign-up code:\nhttps:\/\/apex\.test\/#friend\?from=Amy%20Alpha$/);
  assert.equal(ASK.code({ name: 'Fran Friend', from: 'Amy Alpha' }), "Hi Breeze! It's Fran Friend. Amy Alpha shared the Apex Coaching link with me. I've registered my interest: please send me my sign-up code.");
  assert.ok(!ASK.code({ name: 'Fran Friend', from: '' }).includes('shared'));
  const m = MSG.code({ first: 'Fran', code: 'K7M2QX', until: 'Saturday 16 January', url: 'https://apex.test' });
  assert.match(m, /\*K7M2QX\*/); assert.match(m, /works until Saturday 16 January/); assert.match(m, /https:\/\/apex\.test\/#join\?code=K7M2QX/);
});

test('messages: every template fills in, and none talks about eating or diet', () => {
  const all = [...Object.keys(MSG).map((k) => MSG[k](ctx)), ...Object.keys(ASK).map((k) => ASK[k](ctx)), SHARE.friend(ctx), packagesList(true), packagesList(false)];
  for (const t of all) {
    assert.ok(!/undefined|null|NaN|\[object/.test(t), t.slice(0, 60));
    assert.ok(!/\b(food|meal|meals|protein|diet|eat|eating|nutrition|calories eaten|macros)\b/i.test(t), t.slice(0, 60));
  }
  for (const [k] of TILE_MSGS) assert.equal(typeof MSG[k], 'function', k);
});
