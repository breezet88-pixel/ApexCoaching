// The packages and the WhatsApp message templates: numbers, banking details, and the coach's rules (no diet talk).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PACKAGES, pkgLine, normPhone, phoneShow } from '../public/packages.js';
import { MSG, ASK, TILE_MSGS, waTo, packagesList } from '../public/messages.js';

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

const ctx = { first: 'Lindi', name: 'Lindi Dube', username: 'lindi', pw: 'Abcd23', url: 'https://apex.test', pkg: 'support6', bank: 'Bank: Test Bank\nAccount: 123', week: 3, nextTest: 'Monday 8 February', planEnds: '15 March', readyBy: 'Friday 8 January' };

test('messages: log-in and payment details, with or without banking details', () => {
  const t = MSG.profileReady(ctx);
  for (const want of ['Username: lindi', 'Temporary password: Abcd23', 'https://apex.test', 'Option 2: 6-week program with support (R700)', 'Bank: Test Bank', 'Reference: Lindi Dube', 'about 7 days']) assert.ok(t.includes(want), want);
  const noBank = MSG.payment({ ...ctx, bank: '' });
  assert.match(noBank, /send you the banking details/); assert.ok(!noBank.includes('Reference'));
  assert.match(MSG.payment({ ...ctx, pkg: undefined }), /Option 1.*\n[\s\S]*Option 3/); // no package chosen yet: all the options
  assert.match(MSG.checkin(ctx), /3 workouts done/); assert.match(MSG.checkin({ ...ctx, week: null }), /^Hi Lindi, time for your weekly check-in/);
  assert.match(MSG.followUp({ ...ctx, pkg: 'months3' }), /body fat test/); assert.ok(!MSG.followUp(ctx).includes('body fat'));
  assert.match(MSG.packages(ctx), /https:\/\/apex\.test\/#join/);
  assert.match(ASK.bank({ name: 'Lindi Dube', pkg: 'months3' }), /option 3: 3-month program \(R600 a month\)\. Please send me the banking details\.$/);
  assert.equal(waTo('27821234567', 'Hi & bye'), 'https://wa.me/27821234567?text=Hi%20%26%20bye'); assert.equal(waTo(null, 'x'), 'https://wa.me/?text=x');
});

test('messages: every template fills in, and none talks about eating or diet', () => {
  const all = [...Object.keys(MSG).map((k) => MSG[k](ctx)), ...Object.keys(ASK).map((k) => ASK[k](ctx)), packagesList()];
  for (const t of all) {
    assert.ok(!/undefined|null|NaN|\[object/.test(t), t.slice(0, 60));
    assert.ok(!/\b(food|meal|meals|protein|diet|eat|eating|nutrition|calories eaten|macros)\b/i.test(t), t.slice(0, 60));
  }
  for (const [k] of TILE_MSGS) assert.equal(typeof MSG[k], 'function', k);
});
