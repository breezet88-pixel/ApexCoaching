// The server, end to end, on an in-memory database: accounts, passwords, privacy between clients, the workout order.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import worker, { goodPassword, tempPassword, BACKUP_KEEP, PRIVACY_VERSION, cleanSignups } from '../worker/index.js';
import { offerOpen } from '../public/packages.js';
import { d1 } from '../tools/d1.mjs';

const plan = JSON.parse(readFileSync(new URL('./fixtures/plan.json', import.meta.url)));
const COACH_PW = 'Coach9x7';
const fresh = (extra = {}) => ({ DB: d1(), COACH_PASSWORD: COACH_PW, COACH_USERNAME: 'coach', ...extra });

function client(env, ip = '1.2.3.4') {
  let cookie = '';
  return async (method, path, data, headers = {}) => {
    const r = await worker.fetch(new Request(`https://apex.test${path}`, {
      method, headers: { ...(data ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}), 'cf-connecting-ip': ip, ...headers },
      body: data ? JSON.stringify(data) : undefined,
    }), env);
    const set = r.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    return { status: r.status, body: await r.json(), setCookie: set };
  };
}
async function coach(env) { const c = client(env); const r = await c('POST', '/api/login', { username: 'coach', password: COACH_PW }); assert.equal(r.status, 200); return c; }
async function newClient(env, c, name) { const r = await c('POST', '/api/coach/clients', { name }); assert.equal(r.status, 201); return r.body; }
async function loginAndSet(env, username, temp, next, ip) {
  const c = client(env, ip);
  assert.equal((await c('POST', '/api/login', { username, password: temp })).status, 200);
  assert.equal((await c('POST', '/api/password', { current: temp, next })).status, 200);
  return c;
}

test('the password rule: exactly 4 letters and 2 numbers, at least 1 capital', () => {
  for (const ok of ['Brz4k7', 'AB12cd', '1a2BcD', 'ABCD12']) assert.ok(goodPassword(ok), ok);
  for (const bad of ['brz4k7', 'Brz4k', 'Brz4k78', 'Brzak7', 'Br4k77', 'Brz4k!', 'Brz 47', '', null]) assert.ok(!goodPassword(bad), String(bad));
  for (let i = 0; i < 200; i++) { const t = tempPassword(); assert.ok(goodPassword(t), t); assert.doesNotMatch(t, /[O0Il1]/); }
});

test('the coach account comes from the secret, with a session cookie that is HttpOnly, Secure and SameSite=Strict', async () => {
  const env = fresh(), c = client(env);
  assert.equal((await c('GET', '/api/me')).status, 401);
  const r = await c('POST', '/api/login', { username: 'Coach', password: COACH_PW });
  assert.equal(r.status, 200);
  assert.equal(r.body.user.role, 'coach');
  assert.match(r.setCookie, /HttpOnly/); assert.match(r.setCookie, /Secure/); assert.match(r.setCookie, /SameSite=Strict/);
  assert.equal((await c('GET', '/api/me')).body.user.username, 'coach');
  // nothing readable is stored: no plain passwords or session tokens in the database
  const rows = env.DB.raw.prepare('SELECT * FROM users').all();
  assert.ok(rows.every((u) => !JSON.stringify(u).includes(COACH_PW)));
  const token = r.setCookie.split(';')[0].split('=')[1];
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM sessions WHERE token_hash = ?').get(token).n, 0);
});

test('changing the COACH_PASSWORD secret resets the coach password (the way back in)', async () => {
  const env = fresh(), c = await coach(env);
  assert.equal((await c('POST', '/api/password', { current: COACH_PW, next: 'Mine45' })).status, 200);
  const env2 = { ...env, COACH_PASSWORD: 'New5pw' };
  const mod = await import(`../worker/index.js?fresh=${Date.now()}`); // a new Worker instance after a deploy
  const r = await mod.default.fetch(new Request('https://apex.test/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'coach', password: 'New5pw' }) }), env2);
  assert.equal(r.status, 200);
});

test('the coach creates a client: temporary password, must choose their own, rule enforced', async () => {
  const env = fresh(), c = await coach(env);
  const { client: cl, tempPassword: temp } = await newClient(env, c, 'Thandi Mokoena');
  assert.equal(cl.username, 'thandi');
  assert.ok(goodPassword(temp));
  assert.equal((await newClient(env, c, 'Thandi Nkosi')).client.username, 'thandi2');
  const u = client(env, '5.5.5.5');
  assert.equal((await u('POST', '/api/login', { username: 'thandi', password: temp })).body.user.mustChange, true);
  assert.equal((await u('PUT', '/api/workouts/0', { data: { n: 0 } })).status, 403);
  assert.equal((await u('GET', '/api/me')).body.plan, undefined);
  const weak = await u('POST', '/api/password', { current: temp, next: 'password' });
  assert.equal(weak.status, 400); assert.match(weak.body.message, /4 letters and 2 numbers/);
  assert.equal((await u('POST', '/api/password', { current: 'Wrng12', next: 'Thnd12' })).status, 400);
  const ok = await u('POST', '/api/password', { current: temp, next: 'Thnd12' });
  assert.equal(ok.status, 200); assert.equal(ok.body.user.mustChange, false);
  assert.equal((await client(env, '6.6.6.6')('POST', '/api/login', { username: 'thandi', password: temp })).status, 401);
  assert.equal((await client(env, '6.6.6.6')('POST', '/api/login', { username: 'thandi', password: 'thnd12' })).status, 401); // capitals count
  assert.equal((await client(env, '6.6.6.6')('POST', '/api/login', { username: 'thandi', password: 'Thnd12' })).status, 200);
});

test('each client sees only their own plan and log; coach-only routes are closed to clients', async () => {
  const env = fresh(), c = await coach(env);
  const a = await newClient(env, c, 'Anele Dube'), b = await newClient(env, c, 'Bongi Zulu');
  assert.equal((await c('PUT', `/api/coach/clients/${a.client.id}/plan`, { plan })).status, 200);
  const ua = await loginAndSet(env, 'anele', a.tempPassword, 'Anel34', '7.7.7.1');
  const ub = await loginAndSet(env, 'bongi', b.tempPassword, 'Bong56', '7.7.7.2');
  assert.equal((await ua('GET', '/api/me')).body.plan.title, 'Sample 4-day plan');
  assert.equal((await ub('GET', '/api/me')).body.plan, null);
  assert.equal((await ua('PUT', '/api/workouts/0', { data: { n: 0, note: 'A' } })).status, 200);
  assert.deepEqual((await ub('GET', '/api/me')).body.workouts, {});
  for (const [m, p] of [['GET', '/api/coach/clients'], ['GET', `/api/coach/clients/${a.client.id}`], ['POST', '/api/coach/clients'], ['PUT', `/api/coach/clients/${b.client.id}/plan`], ['POST', '/api/coach/key']]) {
    assert.equal((await ub(m, p, m === 'GET' ? undefined : { name: 'x', plan })).status, 403, `${m} ${p}`);
  }
  const view = await c('GET', `/api/coach/clients/${a.client.id}`);
  assert.equal(view.body.workouts[0].note, 'A');
  const list = (await c('GET', '/api/coach/clients')).body.clients;
  assert.deepEqual(list.map((x) => x.username), ['coach', 'anele', 'bongi']);
});

test('the workout order holds on the server too', async () => {
  const env = fresh(), c = await coach(env);
  const a = await newClient(env, c, 'Zola Khumalo');
  await c('PUT', `/api/coach/clients/${a.client.id}/plan`, { plan });
  const u = await loginAndSet(env, 'zola', a.tempPassword, 'Zola78', '8.8.8.8');
  assert.equal((await u('PUT', '/api/workouts/1', { data: { n: 1 } })).status, 409); // not yet
  assert.equal((await u('PUT', '/api/workouts/0', { data: { n: 1 } })).status, 400); // n must match
  assert.equal((await u('PUT', '/api/workouts/0', { data: { n: 0, finished: true, date: '2027-01-04' } })).status, 200);
  assert.equal((await u('PUT', '/api/workouts/1', { data: { n: 1, finished: true, date: '2027-01-05' } })).status, 200);
  assert.equal((await u('PUT', '/api/workouts/0', { data: { n: 0, finished: false } })).status, 409); // only the latest can be undone
  assert.equal((await u('PUT', '/api/workouts/1', { data: { n: 1, finished: false } })).status, 200);
  assert.equal((await u('PUT', '/api/workouts/3', { data: { n: 3 } })).status, 409);
  assert.equal((await u('PUT', '/api/workouts/1', { data: { n: 1, big: 'x'.repeat(50000) } })).status, 413);
  assert.equal((await c('GET', '/api/coach/clients')).body.clients.find((x) => x.username === 'zola').done, 1);
});

test('wrong passwords are limited, and other sites cannot send changes', async () => {
  const env = fresh(), c = await coach(env);
  const a = await newClient(env, c, 'Lwazi Ndlovu');
  const bad = client(env, '9.9.9.9');
  for (let i = 0; i < 8; i++) assert.equal((await bad('POST', '/api/login', { username: 'lwazi', password: 'Nope12' })).status, 401);
  assert.equal((await bad('POST', '/api/login', { username: 'lwazi', password: a.tempPassword })).status, 429);
  // the coach's reset clears the lock
  const r = await c('POST', `/api/coach/clients/${a.client.id}/reset`);
  assert.equal((await client(env, '9.9.9.8')('POST', '/api/login', { username: 'lwazi', password: r.body.tempPassword })).status, 200);
  assert.equal((await c('POST', '/api/coach/clients', { name: 'Evil' }, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await client(env)('POST', '/api/login', { username: 'nobody', password: 'Nope12' })).status, 401);
});

test('reset, switch off and delete a client', async () => {
  const env = fresh(), c = await coach(env);
  const a = await newClient(env, c, 'Sipho Mahlangu');
  const u = await loginAndSet(env, 'sipho', a.tempPassword, 'Siph90', '4.4.4.4');
  const r = await c('POST', `/api/coach/clients/${a.client.id}/reset`);
  assert.equal((await u('GET', '/api/me')).status, 401); // logged out everywhere
  assert.equal((await client(env, '4.4.4.5')('POST', '/api/login', { username: 'sipho', password: r.body.tempPassword })).body.user.mustChange, true);
  await c('POST', `/api/coach/clients/${a.client.id}/disable`, { disabled: true });
  const off = await client(env, '4.4.4.6')('POST', '/api/login', { username: 'sipho', password: r.body.tempPassword });
  assert.equal(off.status, 401); assert.match(off.body.message, /switched off/);
  assert.equal((await c('DELETE', `/api/coach/clients/${a.client.id}`)).status, 200);
  assert.equal((await c('GET', `/api/coach/clients/${a.client.id}`)).status, 404);
  const me = (await c('GET', '/api/me')).body.user;
  assert.equal((await c('DELETE', `/api/coach/clients/${me.id}`)).status, 400); // the coach account stays
});

test("the key for Claude loads plans, and only while it exists", async () => {
  const env = fresh(), c = await coach(env);
  const a = await newClient(env, c, 'Nomsa Sithole');
  const { key } = (await c('POST', '/api/coach/key')).body;
  assert.match(key, /^ak_[0-9a-f]{48}$/);
  const bot = client(env);
  const auth = { authorization: `Bearer ${key}` };
  assert.equal((await bot('PUT', `/api/coach/clients/${a.client.id}/plan`, { plan }, auth)).status, 200);
  assert.equal((await bot('PUT', `/api/coach/clients/${a.client.id}/plan`, { plan: { days: [] } }, auth)).status, 400);
  assert.equal((await bot('GET', '/api/coach/clients', undefined, auth)).status, 200);
  await c('DELETE', '/api/coach/key');
  assert.equal((await bot('GET', '/api/coach/clients', undefined, auth)).status, 401);
});

test('anyone can change the name the app shows for them, and only their own', async () => {
  const env = fresh(), c = await coach(env);
  assert.equal((await c('POST', '/api/name', { name: 'x' })).status, 400);
  const r = await c('POST', '/api/name', { name: '  Coach   Tester ' });
  assert.equal(r.status, 200); assert.equal(r.body.user.name, 'Coach Tester'); assert.equal(r.body.user.role, 'coach');
  assert.equal((await c('GET', '/api/me')).body.user.name, 'Coach Tester');
  const made = await newClient(env, c, 'Sam Client');
  const s = await loginAndSet(env, made.client.username, made.tempPassword, 'Samm12', '5.6.7.8');
  assert.equal((await s('POST', '/api/name', { name: 'Sammy C' })).body.user.name, 'Sammy C');
  assert.equal((await c('GET', '/api/me')).body.user.name, 'Coach Tester');
  const list = (await c('GET', '/api/coach/clients')).body;
  assert.ok(JSON.stringify(list).includes('Sammy C'));
});

test('height, sex, VO2max test and weigh-ins: own only, checked, and seen by the coach', async () => {
  const env = fresh(), c = await coach(env);
  const made = await newClient(env, c, 'Lee Client');
  const s = await loginAndSet(env, made.client.username, made.tempPassword, 'Leec12', '5.6.7.9');
  assert.deepEqual((await s('GET', '/api/me')).body.body, { measures: [], pauses: [], profile: {}, weights: [], skinfolds: [], activities: [] });
  assert.equal((await s('POST', '/api/profile', { heightCm: 90 })).status, 400);
  assert.equal((await s('POST', '/api/profile', { vo2Method: 'swim' })).status, 400);
  assert.deepEqual((await s('POST', '/api/profile', { heightCm: '178', sex: 'male', vo2Method: 'row' })).body.profile, { heightCm: 178, sex: 'male', vo2Method: 'row' });
  assert.deepEqual((await s('POST', '/api/profile', { vo2Method: 'watch' })).body.profile, { heightCm: 178, sex: 'male', vo2Method: 'watch' });
  assert.equal((await s('PUT', '/api/weights/2027-01-02', { kg: 5 })).status, 400);
  assert.equal((await s('PUT', '/api/weights/2099-01-02', { kg: 80 })).status, 400);
  await s('PUT', '/api/weights/2026-12-20', { kg: 84.26 });
  await s('PUT', '/api/weights/2026-12-27', { kg: 83 });
  const r = await s('PUT', '/api/weights/2026-12-27', { kg: 82.5 }); // same day replaces
  assert.deepEqual(r.body.weights, [{ date: '2026-12-20', kg: 84.3 }, { date: '2026-12-27', kg: 82.5 }]);
  assert.deepEqual((await s('DELETE', '/api/weights/2026-12-20')).body.weights, [{ date: '2026-12-27', kg: 82.5 }]);
  assert.deepEqual((await c('GET', '/api/me')).body.body.weights, []); // the coach's own is separate
  const seen = (await c('GET', `/api/coach/clients/${made.client.id}`)).body.body;
  assert.equal(seen.profile.heightCm, 178); assert.equal(seen.weights.length, 1);
  assert.equal((await c('DELETE', `/api/coach/clients/${made.client.id}`)).status, 200);
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM weights').first()).n, 0);
});

test('skinfold tests: the person or their coach can add them; the sites are checked; date of birth is checked', async () => {
  const env = fresh(), c = await coach(env);
  const made = await newClient(env, c, 'Kim Client');
  const s = await loginAndSet(env, made.client.username, made.tempPassword, 'Kimc12', '5.6.7.10');
  const sites = { chest: 10, midaxillary: 12, triceps: 11, subscapular: 14, abdominal: 20, suprailiac: 15, thigh: 13 };
  assert.equal((await s('PUT', '/api/skinfolds/2026-12-30', { sites: { ...sites, thigh: '' } })).status, 400);
  assert.equal((await s('PUT', '/api/skinfolds/2099-12-30', { sites })).status, 400);
  assert.equal((await s('PUT', '/api/skinfolds/2026-12-30', { sites })).body.skinfolds.length, 1);
  const r = await c('PUT', `/api/coach/clients/${made.client.id}/skinfolds/2027-01-01`, { sites: { ...sites, abdominal: 18 } });
  assert.equal(r.status, 200); assert.equal(r.body.skinfolds.length, 2);
  assert.equal((await s('GET', '/api/me')).body.body.skinfolds[1].sites.abdominal, 18);
  assert.equal((await s('PUT', `/api/coach/clients/${made.client.id}/skinfolds/2027-01-01`, { sites })).status, 403); // clients can't use coach routes
  assert.equal((await c('DELETE', `/api/coach/clients/${made.client.id}/skinfolds/2027-01-01`)).body.skinfolds.length, 1);
  assert.equal((await s('POST', '/api/profile', { dob: '2025-01-01' })).status, 400);
  assert.equal((await s('POST', '/api/profile', { dob: '1990-05-17' })).body.profile.dob, '1990-05-17');
});

test('a log-in that is used keeps going: the 60 days start again, and /api/me renews the cookie', async () => {
  const env = fresh(), c = await coach(env);
  const real = Date.now;
  try {
    let t = real(); Date.now = () => t;
    for (let i = 0; i < 4; i++) { t += 40 * 864e5; const r = await c('GET', '/api/me'); assert.equal(r.status, 200, `still logged in after ${(i + 1) * 40} days of use`); }
    t += 61 * 864e5; assert.equal((await c('GET', '/api/me')).status, 401, 'unused for 61 days: logged out');
  } finally { Date.now = real; }
});

test('own activities: added and deleted by their owner only, and checked', async () => {
  const env = fresh(), c = await coach(env);
  const made = await newClient(env, c, 'Ann Client');
  const s = await loginAndSet(env, made.client.username, made.tempPassword, 'Annc12', '5.6.7.11');
  assert.equal((await s('POST', '/api/activities', { date: '2026-12-30', what: 'Yoga', mins: '' })).status, 400);
  assert.equal((await s('POST', '/api/activities', { date: '2099-01-01', what: 'Yoga', mins: 45 })).status, 400);
  assert.equal((await s('POST', '/api/activities', { date: '2026-12-30', what: 'Yoga', mins: 45, cal: 9000 })).status, 400);
  const r = await s('POST', '/api/activities', { date: '2026-12-30', what: 'Yoga', mins: 45, cal: '', note: 'evening' });
  assert.equal(r.status, 201); assert.deepEqual(r.body.activities.map((a) => [a.what, a.mins, a.cal]), [['Yoga', 45, '']]);
  const two = await s('POST', '/api/activities', { date: '2026-12-31', what: 'Padel', mins: 60, cal: 500 });
  assert.equal(two.body.activities.length, 2);
  const id = two.body.activities[0].id;
  assert.equal((await c('DELETE', `/api/activities/${id}`)).body.activities.length, 0); // the coach's own list: nothing of Ann's goes
  assert.equal((await c('GET', `/api/coach/clients/${made.client.id}`)).body.body.activities.length, 2); // the coach sees them
  assert.equal((await s('DELETE', `/api/activities/${id}`)).body.activities.length, 1);
});

test('privacy: consent needs all three boxes (privacy, terms of use, health), export gives everything, a deletion request shows to the coach', async () => {
  const env = fresh(), c = await coach(env);
  const made = await newClient(env, c, 'Pat Client');
  const s = await loginAndSet(env, made.client.username, made.tempPassword, 'Patc12', '5.6.7.12');
  const me = (await s('GET', '/api/me')).body;
  assert.equal(me.consent, null); assert.equal(me.privacyVersion, PRIVACY_VERSION);
  assert.equal((await s('POST', '/api/consent', { version: PRIVACY_VERSION, agree: true })).status, 400);
  assert.equal((await s('POST', '/api/consent', { version: PRIVACY_VERSION, agree: true, health: true })).status, 400); // no terms
  assert.equal((await s('POST', '/api/consent', { version: 1, agree: true, terms: true, health: true })).status, 400); // old version
  const ok = await s('POST', '/api/consent', { version: PRIVACY_VERSION, agree: true, terms: true, health: true });
  assert.equal(ok.status, 200); assert.equal(ok.body.consent.version, PRIVACY_VERSION); assert.ok(ok.body.consent.at);
  await s('POST', '/api/activities', { date: '2026-12-30', what: 'Yoga', mins: 45 });
  const ex = await s('GET', '/api/export');
  assert.equal(ex.status, 200); assert.equal(ex.body.account.username, made.client.username); assert.equal(ex.body.body.activities.length, 1);
  assert.ok(!JSON.stringify(ex.body).includes('pass_hash') && !JSON.stringify(ex.body).includes('salt'));
  assert.ok((await s('POST', '/api/delete-request', {})).body.consent.deleteAsked);
  const list = (await c('GET', '/api/coach/clients')).body.clients, pat = list.find((x) => x.id === made.client.id);
  assert.ok(pat.consent.deleteAsked); assert.equal(pat.consent.version, PRIVACY_VERSION);
  assert.equal((await s('POST', '/api/delete-request', { cancel: true })).body.consent.deleteAsked, null);
});

test('coach dashboard: each client has a summary (last workout, consistency, next workout and test)', async () => {
  const env = fresh(), c = await coach(env);
  const made = await newClient(env, c, 'Dee Client');
  const s = await loginAndSet(env, made.client.username, made.tempPassword, 'Deec12', '5.6.7.13');
  const day = new Date(Date.now() + 2 * 3600e3).toISOString().slice(0, 10), back = (n) => new Date(Date.parse(day) - n * 864e5).toISOString().slice(0, 10);
  const plan = { title: 'T', start: back(5), cycles: 2, days: [{ name: 'Upper', kind: 'lift', versions: [[['Press', '3 × 10']]] }, { name: 'Rest', kind: 'rest' }],
    phases: [{ name: 'Base' }], tests: { squat: 'Squat', chest: 'Press', deadlift: 'Deadlift', every: 2 } };
  assert.equal((await c('PUT', `/api/coach/clients/${made.client.id}/plan`, { plan })).status, 200);
  for (let n = 0; n < 3; n++) assert.equal((await (n === 0 ? c('PUT', `/api/coach/clients/${made.client.id}/workouts/0`, { data: { n, finished: true, date: back(5), items: [] } }) : s('PUT', `/api/workouts/${n}`, { data: { n, finished: true, date: back(5 - n), items: [] } }))).status, 200); // the coach fills in the test day
  const d = (await c('GET', '/api/coach/clients')).body.clients.find((x) => x.id === made.client.id).summary;
  assert.equal(d.last, back(3));
  assert.equal(d.quietDays, 2); // yesterday and the day before: nothing
  assert.equal(d.done14, 3); assert.equal(d.days14, 5); assert.equal(d.pct14, 60);
  assert.equal(d.next, 'Upper'); // 0 test, 1 Upper, 2 Rest, 3 Upper
  assert.equal(d.nextTest, new Date(Date.parse(day) + 2 * 864e5).toISOString().slice(0, 10)); // workout 5 (test before cycle 2), due in 2 days

  // the latest session ticked done, for the Full support check-in: a rest day doesn't count
  assert.deepEqual(d.lastSession, { n: 1, date: back(4), name: 'Upper', note: '' });
  assert.equal((await s('PUT', '/api/workouts/3', { data: { n: 3, finished: true, date: day, items: [], note: 'Felt strong' } })).status, 200);
  assert.deepEqual((await c('GET', '/api/coach/clients')).body.clients.find((x) => x.id === made.client.id).summary.lastSession, { n: 3, date: day, name: 'Upper', note: 'Felt strong' });
});

test('pauses: the days paused on this package are counted for the coach (over 2 weeks is flagged); late-payment pauses and days before the plan do not count', async () => {
  const env = fresh(), c = await coach(env);
  const made = await newClient(env, c, 'Pam Pause'), s = await loginAndSet(env, made.client.username, made.tempPassword, 'Pamp12', '5.6.7.15');
  const day = new Date(Date.now() + 2 * 3600e3).toISOString().slice(0, 10), at = (n) => new Date(Date.parse(day) + n * 864e5).toISOString().slice(0, 10);
  const sum = async () => (await c('GET', '/api/coach/clients')).body.clients.find((x) => x.id === made.client.id).summary;
  assert.equal((await sum()).pauseDays, undefined); // no plan yet
  await c('PUT', `/api/coach/clients/${made.client.id}/plan`, { plan: { title: 'T', start: at(-10), cycles: 20, days: [{ name: 'Upper', kind: 'lift', versions: [[['Press', '3 × 10']]] }, { name: 'Rest', kind: 'rest' }], phases: [{ name: 'Base' }] } });
  assert.equal((await sum()).pauseDays, 0);
  assert.equal((await s('POST', '/api/pauses', { from: at(-12), to: at(-8), reason: 'illness' })).status, 201); // 2 days before the plan: only 3 count
  assert.equal((await s('POST', '/api/pauses', { from: at(0), to: at(9), reason: 'holiday' })).status, 201); // 10 days, booked ahead
  assert.equal((await sum()).pauseDays, 13);
  assert.equal((await c('POST', `/api/coach/clients/${made.client.id}/pauses`, { from: at(30), to: at(59), reason: 'payment', note: '' })).status, 201); // late payment: not theirs
  assert.equal((await sum()).pauseDays, 13);
  assert.equal((await s('POST', '/api/pauses', { from: at(20), to: at(21), reason: 'other' })).status, 201);
  assert.equal((await sum()).pauseDays, 15); // over 14: the coach's To do flags it
});

test('pauses: checked, no overlaps, end early; paused days are not missed on the dashboard', async () => {
  const env = fresh(), c = await coach(env);
  const made = await newClient(env, c, 'Kay Client');
  const s = await loginAndSet(env, made.client.username, made.tempPassword, 'Kayc12', '5.6.7.14');
  const day = new Date(Date.now() + 2 * 3600e3).toISOString().slice(0, 10), at = (n) => new Date(Date.parse(day) + n * 864e5).toISOString().slice(0, 10);
  assert.equal((await s('POST', '/api/pauses', { from: at(2), to: at(1), reason: 'holiday' })).status, 400);
  assert.equal((await s('POST', '/api/pauses', { from: at(-90), to: at(-80), reason: 'illness' })).status, 400);
  assert.equal((await s('POST', '/api/pauses', { from: at(0), to: at(120), reason: 'holiday' })).status, 400);
  assert.equal((await s('POST', '/api/pauses', { from: at(0), to: at(3), reason: 'sleep' })).status, 400);
  // a plan and 3 workouts, then 4 days ill (3 of them already passed) up to tomorrow
  const plan = { title: 'T', start: at(-6), cycles: 2, days: [{ name: 'Upper', kind: 'lift', versions: [[['Press', '3 × 10']]] }, { name: 'Rest', kind: 'rest' }], phases: [{ name: 'Base' }] };
  await c('PUT', `/api/coach/clients/${made.client.id}/plan`, { plan });
  for (let n = 0; n < 3; n++) await s('PUT', `/api/workouts/${n}`, { data: { n, finished: true, date: at(-6 + n), items: [] } });
  const ill = await s('POST', '/api/pauses', { from: at(-3), to: at(1), reason: 'illness', note: 'flu' });
  assert.equal(ill.status, 201); const id = ill.body.pauses[0].id;
  assert.equal((await s('POST', '/api/pauses', { from: at(1), to: at(4), reason: 'holiday' })).status, 409);
  let d = (await c('GET', '/api/coach/clients')).body.clients.find((x) => x.id === made.client.id).summary;
  assert.equal(d.quietDays, 0); // the days since the last workout are all paused
  assert.deepEqual(d.pause, { id: ill.body.pauses[0].id, to: at(1), reason: 'illness' });
  assert.equal(d.days14, 3); assert.equal(d.pct14, 100); assert.equal(d.streak, 3);
  // end it now: the last paused day becomes yesterday
  const end = await s('PATCH', `/api/pauses/${id}`);
  assert.equal(end.body.pauses[0].to, at(-1));
  d = (await c('GET', '/api/coach/clients')).body.clients.find((x) => x.id === made.client.id).summary;
  assert.equal(d.pause, null);
  // the coach can add one for a client; a client can't touch another's
  const cp = await c('POST', `/api/coach/clients/${made.client.id}/pauses`, { from: at(5), to: at(8), reason: 'holiday' });
  assert.equal(cp.status, 201); assert.equal(cp.body.pauses.length, 2);
  assert.equal((await s('DELETE', `/api/pauses/${cp.body.pauses[1].id}`)).body.pauses.length, 1);
  assert.equal((await c('DELETE', `/api/pauses/${id}`)).status, 404); // not the coach's own pause
});

test('tape measurements: at least one, in cm; the coach can add them for a client', async () => {
  const env = fresh(), c = await coach(env);
  const made = await newClient(env, c, 'Max Client');
  const s = await loginAndSet(env, made.client.username, made.tempPassword, 'Maxc12', '5.6.7.15');
  assert.equal((await s('PUT', '/api/measures/2026-12-30', { waist: '' })).status, 400);
  assert.equal((await s('PUT', '/api/measures/2026-12-30', { waist: 500 })).status, 400);
  assert.equal((await s('PUT', '/api/measures/2099-12-30', { waist: 80 })).status, 400);
  const r = await s('PUT', '/api/measures/2026-12-30', { waist: '82.34', arm: 35, nonsense: 9 });
  assert.deepEqual(r.body.measures, [{ date: '2026-12-30', waist: 82.3, arm: 35 }]);
  assert.equal((await c('PUT', `/api/coach/clients/${made.client.id}/measures/2027-01-01`, { waist: 81 })).body.measures.length, 2);
  assert.equal((await s('DELETE', '/api/measures/2026-12-30')).body.measures.length, 1);
});

test('an old finished workout can be corrected (kept finished), but not un-finished', async () => {
  const env = fresh(), c = await coach(env);
  const made = await newClient(env, c, 'Fix Client');
  const s = await loginAndSet(env, made.client.username, made.tempPassword, 'Fixc12', '5.6.7.16');
  for (let n = 0; n < 3; n++) await s('PUT', `/api/workouts/${n}`, { data: { n, finished: true, date: '2026-12-2' + n, items: [{ done: true, sets: [{ reps: 10, kg: 20 }] }] } });
  const fix = await s('PUT', '/api/workouts/0', { data: { n: 0, finished: true, date: '2026-12-20', editedAt: '2026-12-31', items: [{ done: true, sets: [{ reps: 12, kg: 22.5 }] }] } });
  assert.equal(fix.status, 200);
  assert.equal((await s('GET', '/api/me')).body.workouts[0].items[0].sets[0].kg, 22.5);
  assert.equal((await s('PUT', '/api/workouts/0', { data: { n: 0, finished: false, items: [] } })).status, 409);
});

test('new-client questions: required answers checked; they fill the profile and a weigh-in; the coach sees them', async () => {
  const env = fresh(), c = await coach(env);
  const made = await newClient(env, c, 'Ivy Client');
  const s = await loginAndSet(env, made.client.username, made.tempPassword, 'Ivyc12', '5.6.7.17');
  const good = { phone: '083 555 0017', goal: 'Build muscle', dob: '1995-06-01', sex: 'female', heightCm: 165, weightKg: 62.5, years: 'under1', days: 4, mins: 60, where: 'both', kit: 'Dumbbells 2–10 kg, mat', injuries: 'Sore lower back sometimes', medical: 'None', start: '2027-01-11', health: ['no', 'no', 'no', 'no', 'no', 'yes', 'no', 'no'] };
  assert.equal((await s('POST', '/api/intake', { ...good, goal: '' })).status, 400);
  assert.equal((await s('POST', '/api/intake', { ...good, phone: '' })).body.error, 'phone'); // the WhatsApp number is needed
  assert.equal((await s('POST', '/api/intake', { ...good, days: 9 })).status, 400);
  assert.equal((await s('POST', '/api/intake', { ...good, where: 'beach' })).status, 400);
  assert.equal((await s('POST', '/api/intake', { ...good, health: ['no', 'no'] })).status, 400);
  assert.equal((await s('POST', '/api/intake', { ...good, health: [...good.health.slice(0, 7), 'maybe'] })).status, 400);
  const r = await s('POST', '/api/intake', good);
  assert.equal(r.status, 200); assert.equal(r.body.intake.days, 4); assert.ok(r.body.intake.at);
  assert.equal(r.body.body.profile.dob, '1995-06-01'); assert.equal(r.body.body.profile.heightCm, 165); assert.equal(r.body.body.weights[0].kg, 62.5);
  assert.equal((await s('GET', '/api/me')).body.intake.kit, 'Dumbbells 2–10 kg, mat');
  assert.equal((await c('GET', `/api/coach/clients/${made.client.id}`)).body.intake.injuries, 'Sore lower back sometimes');
  assert.equal((await c('GET', `/api/coach/clients/${made.client.id}`)).body.intake.health[5], 'yes');
  assert.ok((await c('GET', '/api/coach/clients')).body.clients.find((x) => x.id === made.client.id).intake.at);
});

test('backups: weekly copy to the backup database, coach-only download without password hashes', async () => {
  const env = fresh({ BACKUP: d1() }), c = await coach(env);
  const { client: nc, tempPassword: temp } = await newClient(env, c, 'Back Up');
  assert.equal((await c('PUT', `/api/coach/clients/${nc.id}/plan`, { plan })).status, 200);
  let r = await c('GET', '/api/coach/backups');
  assert.equal(r.body.automatic, true); assert.equal(r.body.last, null);
  // the Monday cron
  let wait; await worker.scheduled({}, env, { waitUntil: (p) => { wait = p; } }); await wait;
  r = await c('GET', '/api/coach/backups'); assert.ok(r.body.last); assert.equal(r.body.list.length, 1);
  const saved = JSON.parse((await env.BACKUP.prepare('SELECT data FROM backups ORDER BY part').all()).results.map((x) => x.data).join(''));
  assert.ok(saved.tables.users.some((u) => u.name === 'Back Up' && u.pass_hash));
  assert.ok(saved.tables.plans.length >= 1); assert.equal(saved.tables.sessions, undefined); assert.equal(saved.tables.api_keys, undefined);
  // the download leaves out password hashes
  const d = await c('GET', '/api/coach/backup');
  assert.equal(d.status, 200); assert.ok(d.body.tables.users.length >= 2);
  for (const u of d.body.tables.users) { assert.equal(u.pass_hash, undefined); assert.equal(u.salt, undefined); }
  // only a year (52) is kept
  assert.equal(BACKUP_KEEP, 52);
  for (let i = 0; i < BACKUP_KEEP + 2; i++) { await new Promise((ok) => setTimeout(ok, 2)); assert.equal((await c('POST', '/api/coach/backups')).status, 200); }
  assert.equal((await c('GET', '/api/coach/backups')).body.list.length, BACKUP_KEEP);
  // clients can't
  const cl = await loginAndSet(env, nc.username, temp, 'Bkup12', '9.9.9.9');
  assert.equal((await cl('GET', '/api/coach/backup')).status, 403);
  assert.equal((await cl('GET', '/api/coach/backups')).status, 403);
  // no backup database: download still works, the button says so
  const e2 = fresh(), c2 = await coach(e2);
  assert.equal((await c2('GET', '/api/coach/backups')).body.automatic, false);
  assert.equal((await c2('POST', '/api/coach/backups')).status, 400);
  assert.equal((await c2('GET', '/api/coach/backup')).status, 200);
});

test('forgot password: a recovery code resets it straight away (one use), or the client asks the coach', async () => {
  const env = fresh(), c = await coach(env);
  const { client: nc, tempPassword: temp } = await newClient(env, c, 'Forgot Me');
  // choosing their own password gives a recovery code, once
  const s = client(env, '5.5.5.5');
  await s('POST', '/api/login', { username: nc.username, password: temp });
  const first = await s('POST', '/api/password', { current: temp, next: 'Frgt12' });
  assert.equal(first.status, 200); assert.match(first.body.recovery, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  const code = first.body.recovery;
  assert.equal((await s('POST', '/api/password', { current: 'Frgt12', next: 'Frgt34' })).body.recovery, undefined);
  assert.ok((await s('GET', '/api/recovery')).body.recovery.at);
  // wrong code, bad new password, unknown user: refused, and the same message for a wrong user as a wrong code
  const anon = client(env, '6.6.6.6');
  assert.equal((await anon('POST', '/api/recover', { username: nc.username, code: 'AAAA-BBBB-CCCC', next: 'Newp12' })).status, 400);
  assert.equal((await anon('POST', '/api/recover', { username: nc.username, code, next: 'weak' })).status, 400);
  const nobody = await anon('POST', '/api/recover', { username: 'nobody', code, next: 'Newp12' });
  assert.equal(nobody.status, 400); assert.equal(nobody.body.error, 'wrong_code');
  // the right code (typed in small letters, no dashes): new password, logged in, a new code; the old code is used up
  const ok = await anon('POST', '/api/recover', { username: nc.username.toUpperCase(), code: code.toLowerCase().replace(/-/g, ''), next: 'Newp12' });
  assert.equal(ok.status, 200); assert.ok(ok.setCookie); assert.ok(ok.body.recovery && ok.body.recovery !== code);
  assert.equal((await anon('GET', '/api/me')).status, 200);
  assert.equal((await s('GET', '/api/me')).status, 401); // other devices logged out
  assert.equal((await client(env, '7.7.7.7')('POST', '/api/recover', { username: nc.username, code, next: 'Agan12' })).status, 400);
  const l = client(env, '8.8.8.8'); assert.equal((await l('POST', '/api/login', { username: nc.username, password: 'Newp12' })).status, 200);
  // a new code from the profile needs the password
  assert.equal((await anon('POST', '/api/recovery', { password: 'nope' })).status, 400);
  const again = await anon('POST', '/api/recovery', { password: 'Newp12' }); assert.equal(again.status, 200); assert.match(again.body.code, /-/);
  // too many wrong codes: locked for a while
  const bad = client(env, '9.9.9.1');
  for (let i = 0; i < 5; i++) await bad('POST', '/api/recover', { username: nc.username, code: 'AAAA-AAAA-AAAA', next: 'Newp12' });
  assert.equal((await bad('POST', '/api/recover', { username: nc.username, code: again.body.code, next: 'Newp12' })).status, 429);
  // ask the coach: same answer for any username; only a real client shows on the dashboard; a reset clears it
  assert.equal((await anon('POST', '/api/forgot', { username: 'nobody' })).status, 200);
  assert.equal((await anon('POST', '/api/forgot', { username: nc.username })).status, 200);
  let row = (await c('GET', '/api/coach/clients')).body.clients.find((x) => x.id === nc.id); assert.ok(row.resetAsked);
  assert.equal((await c('POST', `/api/coach/clients/${nc.id}/reset`)).status, 200);
  row = (await c('GET', '/api/coach/clients')).body.clients.find((x) => x.id === nc.id); assert.equal(row.resetAsked, null);
  // the download never holds recovery codes
  const d = await c('GET', '/api/coach/backup'); assert.equal(d.body.tables.recovery, undefined);
});

test('skip a workout and move a test day: with a reason; the coach sees it; skipped is not done', async () => {
  const env = fresh(), c = await coach(env);
  const made = await newClient(env, c, 'Sam Client');
  const s = await loginAndSet(env, made.client.username, made.tempPassword, 'Samc12', '5.6.7.15');
  const day = new Date(Date.now() + 2 * 3600e3).toISOString().slice(0, 10), at = (n) => new Date(Date.parse(day) + n * 864e5).toISOString().slice(0, 10);
  const plan = { title: 'T', start: at(-3), cycles: 2, days: [{ name: 'Upper', kind: 'lift', versions: [[['Press', '3 × 10']]] }, { name: 'Rest', kind: 'rest' }],
    phases: [{ name: 'Base' }], tests: { every: 1, skip: { squat: 'Knee injury' } } }; // workout 0 is a test day, 1 Upper, 2 Rest, 3 test, 4 Upper
  assert.equal((await c('PUT', `/api/coach/clients/${made.client.id}/plan`, { plan })).status, 200);
  // only a test day moves, to a date in the next 6 weeks, with a reason (test days are the coach's)
  const ct = (n, data) => c('PUT', `/api/coach/clients/${made.client.id}/workouts/${n}`, { data });
  assert.equal((await ct(0, { n: 0, moved: { to: at(3), reason: 'bored' } })).status, 400);
  assert.equal((await ct(0, { n: 0, moved: { to: at(0), reason: 'injured' } })).status, 400);
  assert.equal((await ct(0, { n: 0, moved: { to: at(60), reason: 'injured' } })).status, 400);
  assert.equal((await ct(0, { n: 0, moved: { to: at(3), reason: 'sick', note: 'flu' } })).status, 200);
  // the moved test waits aside: workout 1 is next
  assert.equal((await s('PUT', '/api/workouts/2', { data: { n: 2, finished: true, date: day, items: [] } })).status, 409);
  assert.equal((await s('PUT', '/api/workouts/1', { data: { n: 1, skipped: { reason: 'nope' }, finished: true, date: day, items: [] } })).status, 400);
  assert.equal((await s('PUT', '/api/workouts/1', { data: { n: 1, skipped: { reason: 'notime', note: 'work' }, finished: true, date: day, items: [] } })).status, 200);
  // a rest day can't be moved
  assert.equal((await s('PUT', '/api/workouts/2', { data: { n: 2, moved: { to: at(3), reason: 'sick' } } })).status, 400);
  // the moved test can still be done later, keeping its moved note even once the date has passed
  assert.equal((await ct(0, { n: 0, moved: { to: at(3), reason: 'sick', note: 'flu' }, finished: true, date: day, items: [] })).status, 200);
  const row = (await c('GET', '/api/coach/clients')).body.clients.find((x) => x.id === made.client.id);
  assert.equal(row.done, 1); // the test counts, the skipped workout does not
  assert.deepEqual(row.summary.skips, [{ date: day, reason: 'notime', note: 'work' }]);
  assert.equal(row.summary.moved, null); // done now
  assert.equal(row.summary.next, 'Rest');
});

test("test days are the coach's to fill in: a client can't log, move, skip or undo one; the coach fills in only test days, in order", async () => {
  const env = fresh(), c = await coach(env);
  const made = await newClient(env, c, 'Tess Client'), id = made.client.id;
  const s = await loginAndSet(env, made.client.username, made.tempPassword, 'Tesc12', '5.6.7.19');
  const day = new Date(Date.now() + 2 * 3600e3).toISOString().slice(0, 10), at = (n) => new Date(Date.parse(day) + n * 864e5).toISOString().slice(0, 10);
  const plan = { title: 'T', start: at(0), cycles: 2, days: [{ name: 'Upper', kind: 'lift', versions: [[['Press', '3 × 10']]] }, { name: 'Rest', kind: 'rest' }],
    phases: [{ name: 'Base' }], tests: { every: 1 } }; // 0 test, 1 Upper, 2 Rest, 3 test, 4 Upper
  assert.equal((await c('PUT', `/api/coach/clients/${id}/plan`, { plan })).status, 200);
  const done = (n) => ({ n, finished: true, date: day, items: [] }), ct = (n, data) => c('PUT', `/api/coach/clients/${id}/workouts/${n}`, { data });
  // the client: not the test day, in any way
  for (const data of [{ n: 0, items: [] }, done(0), { n: 0, moved: { to: at(3), reason: 'sick' } }, { n: 0, skipped: { reason: 'sick' }, finished: true, date: day, items: [] }]) {
    const r = await s('PUT', '/api/workouts/0', { data });
    assert.equal(r.status, 403); assert.equal(r.body.error, 'test_day'); assert.equal(r.body.message, 'Coach Breeze fills in your test day with you.');
  }
  // the coach: only test days, and the order rule still holds
  assert.equal((await ct(1, done(1))).status, 403);
  assert.equal((await ct(1, done(1))).body.message, 'You fill in test days only: clients log their other workouts.');
  assert.equal((await ct(3, done(3))).status, 409); // workout 0 comes first
  assert.equal((await c('PUT', '/api/coach/clients/99/workouts/0', { data: done(0) })).status, 404);
  assert.equal((await ct(0, { n: 0, items: [{ done: true }] })).status, 200); // as he types
  assert.equal((await ct(0, done(0))).status, 200);
  // the client carries on with their own workouts; the coach can undo his test day while it is the latest
  assert.equal((await ct(0, { n: 0, finished: false, items: [] })).status, 200);
  assert.equal((await ct(0, done(0))).status, 200);
  assert.equal((await s('PUT', '/api/workouts/1', { data: done(1) })).status, 200);
  assert.equal((await ct(0, { n: 0, finished: false, items: [] })).status, 409); // not the latest any more
  assert.equal((await s('PUT', '/api/workouts/2', { data: done(2) })).status, 200);
  assert.equal((await s('PUT', '/api/workouts/3', { data: done(3) })).status, 403); // the next test day: the coach's
  const w = (await c('GET', `/api/coach/clients/${id}`)).body.workouts;
  assert.equal(w[0].finished, true); assert.equal(w[1].finished, true); assert.equal(w[3], undefined);
  // the coach's own test days: he fills them in himself, as now
  const meId = (await c('GET', '/api/me')).body.user.id;
  assert.equal((await c('PUT', `/api/coach/clients/${meId}/plan`, { plan })).status, 200);
  assert.equal((await c('PUT', '/api/workouts/0', { data: done(0) })).status, 200);
  assert.equal((await c('PUT', `/api/coach/clients/${meId}/workouts/1`, { data: done(1) })).status, 404); // the coach route is for clients
});

// ---------- the sign-up link ----------
const ANSWERS = { phone: '083 555 0000', goal: 'Build muscle', dob: '1990-05-01', sex: 'female', heightCm: 165, weightKg: 62.5, years: '1to3', days: 4, where: 'gym', health: Array(8).fill('no') };
const SIGNUP = { ...ANSWERS, name: 'Lindi  Dube', phone: '+27 82 555 1234', package: 'coach2', agree: true, terms: true, healthOk: true };

const saToday = () => new Date(Date.now() + 2 * 3600e3).toISOString().slice(0, 10);
test('sign-up link: the account is made on the spot (a temporary password, then their own); WhatsApp number, package and the privacy boxes are required', async () => {
  const env = fresh(), c = await coach(env), pub = client(env, '9.9.9.1'), base = { ...SIGNUP, version: PRIVACY_VERSION };
  // the coach's WhatsApp number is public (Message Breeze); the banking details never leave the coach's screens
  assert.equal((await c('PUT', '/api/coach/settings', { phone: '12', bank: '' })).status, 400);
  const st = await c('PUT', '/api/coach/settings', { phone: '071 234 5678', bank: 'Bank: Test Bank\nAccount: 123' });
  assert.equal(st.status, 200); assert.equal(st.body.settings.phone, '27712345678');
  assert.equal((await c('GET', '/api/coach/settings')).body.settings.bank, 'Bank: Test Bank\nAccount: 123');
  // the Clients tab only sends the number (the banking details aren't shown there); Claude changes the banking details alone: a field left out stays
  assert.deepEqual((await c('PUT', '/api/coach/settings', { phone: '072 000 1111' })).body.settings, { phone: '27720001111', bank: 'Bank: Test Bank\nAccount: 123' });
  assert.deepEqual((await c('PUT', '/api/coach/settings', { bank: 'Bank: New Bank\nAccount: 456' })).body.settings, { phone: '27720001111', bank: 'Bank: New Bank\nAccount: 456' });
  assert.deepEqual((await c('PUT', '/api/coach/settings', { phone: '071 234 5678', bank: 'Bank: Test Bank\nAccount: 123' })).body.settings, { phone: '27712345678', bank: 'Bank: Test Bank\nAccount: 123' });
  const join = await pub('GET', '/api/join');
  assert.equal(join.status, 200); assert.equal(join.body.coachPhone, '27712345678'); assert.equal(join.body.privacyVersion, PRIVACY_VERSION);
  assert.ok(!JSON.stringify(join.body).includes('Test Bank'));
  for (const [k, v, err] of [['phone', '', 'phone'], ['phone', '12345', 'phone'], ['package', 'gold', 'package'], ['package', '', 'package'], ['package', 'months3', 'package'], ['healthOk', false, 'consent'], ['terms', false, 'consent'], ['version', 4, 'consent'], ['name', 'L', 'name'], ['from', 'x'.repeat(81), 'from']]) {
    const r = await pub('POST', '/api/signup', { ...base, [k]: v }); assert.equal(r.status, 400, k); assert.equal(r.body.error, err, k);
  }
  assert.equal((await pub('POST', '/api/signup', { ...base, package: 'full' })).body.error, 'length'); // full support needs the months
  // a robot fills in the hidden box: nothing is kept
  const bot = await pub('POST', '/api/signup', { ...base, apx_hp: 'x' });
  assert.equal(bot.status, 201); assert.equal(bot.body.username, undefined);
  assert.equal((await c('GET', '/api/coach/clients')).body.clients.length, 1); // only the coach
  // signed up: the username and a temporary password, straight away
  const ok = await pub('POST', '/api/signup', { ...base, package: 'full', length: 8 });
  assert.equal(ok.status, 201); assert.equal(ok.body.username, 'lindi'); assert.ok(goodPassword(ok.body.tempPassword)); assert.equal(ok.body.coachPhone, '27712345678');
  assert.equal((await pub('POST', '/api/signup', { ...base, phone: '082 555 1234', name: 'Lindi Again' })).body.error, 'exists'); // one account per WhatsApp number
  // the coach: a new client, with the answers, body details and privacy agreement
  let cl = (await c('GET', '/api/coach/clients')).body.clients.find((x) => x.username === 'lindi');
  assert.equal(cl.name, 'Lindi Dube'); assert.equal(cl.mustChange, true); assert.equal(cl.consent.version, PRIVACY_VERSION);
  assert.equal(cl.intake.via, 'signup'); assert.equal(cl.intake.package, 'full'); assert.equal(cl.intake.length, 8); assert.equal(cl.intake.phone, '27825551234');
  assert.equal(cl.intake.offer, offerOpen(saToday()) || undefined); assert.equal(cl.intake.welcomed, undefined);
  assert.deepEqual((await c('GET', '/api/coach/pending')).body, { plans: 0, plansLate: 0, payDue: 0, payLate: 0, newClients: 1, guardians: 0 });
  // they log in with the temporary password and choose their own
  const l = await loginAndSet(env, 'lindi', ok.body.tempPassword, 'Lind12', '5.5.5.6');
  const me = (await l('GET', '/api/me')).body;
  assert.equal(me.consent.version, PRIVACY_VERSION); assert.equal(me.intake.package, 'full'); assert.equal(me.intake.length, 8);
  assert.equal(me.body.profile.heightCm, 165); assert.equal(me.body.weights.length, 1); assert.equal(me.coachPhone, '27712345678');
  // the welcome: the coach sends it (package, total and banking details), and the flag clears; undo brings it back
  assert.equal((await l('POST', `/api/coach/clients/${cl.id}/welcomed`, { sent: true })).status, 403);
  const w = await c('POST', `/api/coach/clients/${cl.id}/welcomed`, { sent: true });
  assert.equal(w.status, 200); assert.equal(w.body.intake.welcomed, saToday()); assert.equal(w.body.intake.package, 'full');
  assert.deepEqual((await c('GET', '/api/coach/pending')).body, { plans: 0, plansLate: 0, payDue: 0, payLate: 0, newClients: 0, guardians: 0 });
  const again = await l('POST', '/api/intake', { ...ANSWERS, phone: '082 555 1234', package: 'once6', length: '3', via: 'coach', welcomed: null }); // changing their answers keeps where they came from and the welcome
  assert.equal(again.status, 200); assert.equal(again.body.intake.via, 'signup'); assert.equal(again.body.intake.welcomed, saToday());
  assert.equal((await c('POST', `/api/coach/clients/${cl.id}/welcomed`, { sent: false })).body.intake.welcomed, undefined);
  assert.equal((await c('GET', '/api/coach/pending')).body.newClients, 1);
  const made = await newClient(env, c, 'Other Client');
  assert.equal((await c('POST', `/api/coach/clients/${made.client.id}/welcomed`, { sent: true })).body.error, 'not_signup'); // clients the coach made get the log-in message instead
  await c('POST', `/api/coach/clients/${made.client.id}/disable`, { disabled: true });
  // 3 sign-ups from one place in 15 minutes, then wait (the refused ones don't count)
  assert.equal((await pub('POST', '/api/signup', { ...base, name: 'Sam Two', phone: '082 555 0001' })).status, 201);
  assert.equal((await pub('POST', '/api/signup', { ...base, name: 'Sam Three', phone: '082 555 0002' })).status, 201);
  assert.equal((await pub('POST', '/api/signup', { ...base, name: 'Sam Four', phone: '082 555 0003' })).status, 429);
  assert.equal((await c('GET', '/api/coach/pending')).body.newClients, 3);
  // the coach removes a sign-up who doesn't go ahead: it's an ordinary client
  const sam = (await c('GET', '/api/coach/clients')).body.clients.find((x) => x.name === 'Sam Two');
  assert.equal((await c('DELETE', `/api/coach/clients/${sam.id}`)).status, 200);
  assert.equal((await c('GET', '/api/coach/pending')).body.newClients, 2);
});

test('the days they want to train: as many as they like, at least 1 (1 Mon … 7 Sun), and days a week is how many', async () => {
  const env = fresh(), c = await coach(env), pub = client(env, '9.9.9.7'), base = { ...SIGNUP, version: PRIVACY_VERSION };
  for (const bad of [[], [0, 2], [1, 8], [1.5, 2], ['x', 'y']]) {
    const r = await pub('POST', '/api/signup', { ...base, trainDays: bad });
    assert.equal(r.status, 400, JSON.stringify(bad)); assert.equal(r.body.error, 'trainDays'); assert.equal(r.body.message, 'Tick the days you want to train.');
  }
  const r = await pub('POST', '/api/signup', { ...base, days: 6, trainDays: [5, 1, 3, 3] });
  assert.equal(r.status, 201);
  const me = (await c('GET', '/api/coach/clients')).body.clients.find((x) => x.username === r.body.username);
  assert.deepEqual(me.intake.trainDays, [1, 3, 5]); assert.equal(me.intake.days, 3); // days a week comes from the days ticked
  const one = await client(env, '9.9.9.9')('POST', '/api/signup', { ...base, name: 'One Day', phone: '083 111 3333', trainDays: [6] }); // 1 day is fine
  assert.equal(one.status, 201);
  assert.equal((await c('GET', '/api/coach/clients')).body.clients.find((x) => x.username === one.body.username).intake.days, 1);
  // answers from before the question (days a week only) still work
  const old = await client(env, '9.9.9.8')('POST', '/api/signup', { ...base, name: 'Old Form', phone: '083 111 2222', days: 4 });
  assert.equal(old.status, 201);
  assert.equal((await c('GET', '/api/coach/clients')).body.clients.find((x) => x.username === old.body.username).intake.trainDays, undefined);
});

test('sign-ups: at most 100 new clients can wait for their welcome; then the page asks people to WhatsApp the coach', async () => {
  const env = fresh(), c = await coach(env), pub = client(env, '9.9.8.9');
  for (let i = 0; i < 100; i++) await env.DB.prepare("INSERT INTO intakes (user_id, data, at) VALUES (?, ?, ?)").bind(1000 + i, JSON.stringify({ via: 'signup', phone: `2783000${String(i).padStart(4, '0')}` }), '2027-01-01T00:00:00.000Z').run();
  const full = await pub('POST', '/api/signup', { ...SIGNUP, version: PRIVACY_VERSION });
  assert.equal(full.status, 503); assert.equal(full.body.error, 'full'); assert.match(full.body.message, /WhatsApp Coach Breeze/);
  await env.DB.prepare("UPDATE intakes SET data = json_set(data, '$.welcomed', '2027-01-02') WHERE user_id = 1000").run(); // the coach sends one welcome: room again
  assert.equal((await pub('POST', '/api/signup', { ...SIGNUP, version: PRIVACY_VERSION })).status, 201);
});

test('friend link: the same sign-up; who shared it comes along and the client cannot change it', async () => {
  const env = fresh(), c = await coach(env), pub = client(env, '9.9.8.1');
  const r = await pub('POST', '/api/signup', { ...SIGNUP, name: 'Fran Friend', phone: '083 222 0001', from: '  Amy   Alpha ', version: PRIVACY_VERSION });
  assert.equal(r.status, 201); assert.equal(r.body.username, 'fran');
  const cl = (await c('GET', '/api/coach/clients')).body.clients.find((x) => x.username === 'fran');
  assert.equal(cl.intake.from, 'Amy Alpha'); assert.equal(cl.intake.via, 'signup');
  const l = await loginAndSet(env, 'fran', r.body.tempPassword, 'Fran12', '9.9.8.2');
  const again = await l('POST', '/api/intake', { ...ANSWERS, package: 'coach2', from: 'Someone else', offer: true }); // they can't change these themselves
  assert.equal(again.body.intake.from, 'Amy Alpha'); assert.equal(again.body.intake.offer, cl.intake.offer);
  const none = await pub('POST', '/api/signup', { ...SIGNUP, name: 'Nia None', phone: '083 222 0002', from: '', version: PRIVACY_VERSION });
  assert.equal((await c('GET', '/api/coach/clients')).body.clients.find((x) => x.username === none.body.username).intake.from, undefined);
});

test('the old sign-up and interest lists: leftovers are cleaned up and never in a backup', async () => {
  const env = fresh(), c = await coach(env);
  await env.DB.prepare("INSERT INTO signups (name, phone, data, consent, at) VALUES ('Old One', '27830000001', '{}', 4, '2020-01-01T00:00:00.000Z')").run();
  await env.DB.prepare("INSERT INTO interests (name, phone, source, at) VALUES ('Old Two', '27830000002', '', '2020-01-01T00:00:00.000Z')").run();
  const copy = (await c('GET', '/api/coach/backup')).body;
  assert.equal(copy.tables.signups, undefined); assert.equal(copy.tables.interests, undefined);
  await cleanSignups(env);
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM signups').first()).n + (await env.DB.prepare('SELECT COUNT(*) AS n FROM interests').first()).n, 0);
  for (const p of ['/api/interest', '/api/invite']) assert.notEqual((await client(env, '9.9.7.1')('POST', p, { code: 'ABCDEF', name: 'X Y', phone: '0830000003', agree: true })).status, 201); // the code steps are gone
});

test('the January offer is kept with the answers of anyone who chooses a coaching package while it runs (not 6-week programs)', async () => {
  const env = fresh(), c = await coach(env);
  const made = await newClient(env, c, 'Owen Offer'), o = await loginAndSet(env, made.client.username, made.tempPassword, 'Owen12', '9.9.6.1');
  await o('POST', '/api/consent', { version: PRIVACY_VERSION, agree: true, terms: true, health: true });
  const first = await o('POST', '/api/intake', { ...ANSWERS, package: 'coach2' });
  assert.equal(first.body.intake.length, 2); // coaching: always 2 months
  const six = await newClient(env, c, 'Sam Six'), x = await loginAndSet(env, six.client.username, six.tempPassword, 'Samx12', '9.9.6.2');
  await x('POST', '/api/consent', { version: PRIVACY_VERSION, agree: true, terms: true, health: true });
  assert.equal((await x('POST', '/api/intake', { ...ANSWERS, package: 'once6', length: 1 })).body.intake.offer, undefined); // not for 6-week programs
  assert.equal((await x('POST', '/api/intake', { ...ANSWERS, package: 'full', length: 6 })).body.intake.offer, offerOpen(saToday()) || undefined); // a coaching package chosen during the offer
  assert.equal(first.body.intake.offer, offerOpen(saToday()) || undefined);
});

// ---------- under 18: a parent or guardian agrees; 13 or older ----------
test('under 18: the parent or guardian is needed (name, WhatsApp number, their consent); under 13 is refused; adults are not asked', async () => {
  const env = fresh(), c = await coach(env), pub = client(env, '9.9.5.1');
  const y = +saToday().slice(0, 4), base = { ...SIGNUP, name: 'Sipho Dube', phone: '083 777 0001', version: PRIVACY_VERSION };
  const teen = { ...base, dob: `${y - 15}-01-01` }, parent = { guardian: 'Thandi  Dube', guardianPhone: '083 777 0002', guardianOk: true };
  assert.equal((await pub('POST', '/api/signup', { ...base, dob: `${y - 12}-01-01`, ...parent })).body.error, 'young');
  const e = async (extra) => (await pub('POST', '/api/signup', { ...teen, ...parent, ...extra })).body;
  assert.equal((await e({ guardian: '' })).error, 'guardian');
  assert.equal((await e({ guardianPhone: '12' })).error, 'guardianPhone');
  assert.equal((await e({ guardianOk: false })).error, 'guardianOk');
  assert.match((await e({ guardianOk: 'yes' })).message, /tick the box/);
  assert.equal((await pub('POST', '/api/signup', { ...teen, ...parent })).status, 201);
  const su = (await c('GET', '/api/coach/clients')).body.clients.find((x) => x.name === 'Sipho Dube');
  assert.equal(su.intake.guardian, 'Thandi Dube'); assert.equal(su.intake.guardianPhone, '27837770002'); assert.equal(su.intake.guardianOk, true);
  // an adult: the parent fields are not kept
  assert.equal((await client(env, '9.9.5.2')('POST', '/api/signup', { ...base, name: 'Sipho Adult', phone: '083 777 0003', ...parent })).status, 201);
  const adult = (await c('GET', '/api/coach/clients')).body.clients.find((x) => x.name === 'Sipho Adult');
  assert.equal(adult.intake.guardian, undefined); assert.equal(adult.intake.guardianOk, undefined);
  // the in-app questions follow the same rule
  const made = await newClient(env, c, 'Lwazi Teen'), l = await loginAndSet(env, made.client.username, made.tempPassword, 'Lwaz12', '9.9.5.3');
  assert.equal((await l('POST', '/api/intake', { ...ANSWERS, dob: `${y - 16}-06-01` })).body.error, 'guardian');
  assert.equal((await l('POST', '/api/intake', { ...ANSWERS, dob: `${y - 16}-06-01`, ...parent })).body.intake.guardian, 'Thandi Dube');
  // the coach is flagged until he ticks that the parent confirmed (Sipho, from the sign-up, and Lwazi)
  assert.equal((await c('GET', '/api/coach/pending')).body.guardians, 2);
  assert.equal((await l('POST', `/api/coach/clients/${made.client.id}/guardian`, { confirmed: true })).status, 403); // not the client
  const yes = await c('POST', `/api/coach/clients/${made.client.id}/guardian`, { confirmed: true });
  assert.equal(yes.status, 200); assert.equal(yes.body.intake.guardianConfirmed, saToday()); assert.equal(yes.body.intake.guardian, 'Thandi Dube');
  assert.equal((await c('GET', '/api/coach/pending')).body.guardians, 1);
  assert.equal((await l('POST', '/api/intake', { ...ANSWERS, dob: `${y - 16}-06-01`, ...parent, goal: 'Get fitter' })).body.intake.guardianConfirmed, saToday()); // same parent: still confirmed
  assert.equal((await l('POST', '/api/intake', { ...ANSWERS, dob: `${y - 16}-06-01`, ...parent, guardianPhone: '083 777 0009' })).body.intake.guardianConfirmed, undefined); // a new number: confirm again
  assert.equal((await c('GET', '/api/coach/pending')).body.guardians, 2);
  await c('POST', `/api/coach/clients/${made.client.id}/guardian`, { confirmed: true });
  assert.equal((await c('POST', `/api/coach/clients/${made.client.id}/guardian`, { confirmed: false })).body.intake.guardianConfirmed, undefined); // undo
  const adultMade = await newClient(env, c, 'Ada Adult');
  assert.equal((await c('POST', `/api/coach/clients/${adultMade.client.id}/guardian`, { confirmed: true })).body.error, 'no_guardian');
});

// ---------- late payment (the terms): only the coach pauses and ends it ----------
test('late payment: only the coach can pause for it or end it; the client sees it but cannot remove it', async () => {
  const env = fresh(), c = await coach(env);
  const made = await newClient(env, c, 'Pat Pay'), p = await loginAndSet(env, made.client.username, made.tempPassword, 'Patp12', '9.9.4.1');
  const t = saToday(), plus = (n) => new Date(Date.parse(t) + n * 864e5).toISOString().slice(0, 10);
  assert.equal((await p('POST', '/api/pauses', { from: t, to: plus(5), reason: 'payment' })).body.error, 'reason'); // not the client
  const made2 = await c('POST', `/api/coach/clients/${made.client.id}/pauses`, { from: t, to: plus(89), reason: 'payment', note: '' });
  assert.equal(made2.status, 201); const id = made2.body.pauses[0].id;
  assert.equal((await p('GET', '/api/me')).body.body.pauses[0].reason, 'payment');
  assert.equal((await p('DELETE', `/api/pauses/${id}`)).status, 403);
  const end = await p('PATCH', `/api/pauses/${id}`); assert.equal(end.status, 403); assert.match(end.body.message, /once your payment is in/);
  let s = (await c('GET', '/api/coach/clients')).body.clients.find((x) => x.id === made.client.id).summary;
  assert.deepEqual(s.pause, { id, to: plus(89), reason: 'payment' });
  assert.equal((await c('PATCH', `/api/coach/clients/${made.client.id}/pauses/${id}`)).status, 200); // the payment is in
  s = (await c('GET', '/api/coach/clients')).body.clients.find((x) => x.id === made.client.id).summary;
  assert.equal(s.pause, null);
});

test('payments: the coach ticks them; the Clients tab counts payments due and late; a payment ends a late-payment pause; undo; gone with the client', async () => {
  const env = fresh(), c = await coach(env), pub = client(env, '9.9.7.1');
  const t = saToday(), at = (n) => new Date(Date.parse(t) + n * 864e5).toISOString().slice(0, 10);
  const monthAgo = (n) => { const d = new Date(Date.parse(t)); d.setUTCMonth(d.getUTCMonth() - 1); return new Date(d.getTime() + n * 864e5).toISOString().slice(0, 10); };
  const a = await pub('POST', '/api/signup', { ...SIGNUP, package: 'full', length: 8, version: PRIVACY_VERSION }); assert.equal(a.status, 201);
  const id = (await c('GET', '/api/coach/clients')).body.clients.find((x) => x.username === a.body.username).id, url = `/api/coach/clients/${id}/payments`;
  assert.deepEqual((await c('GET', '/api/coach/clients')).body.clients.find((x) => x.id === id).payments, []);
  // checked
  for (const [date, code] of [['2027-13-01', 'bad_date'], ['2027-02-30', 'bad_date'], ['soon', 'bad_date'], [at(1), 'future'], [at(-500), 'too_old']]) assert.equal((await c('POST', url, { date })).body.error, code, date);
  assert.equal((await c('POST', '/api/coach/clients/1/payments', {})).body.error, 'coach_account');
  assert.equal((await c('POST', '/api/coach/clients/999/payments', {})).status, 404);
  assert.equal((await pub('POST', url, {})).status, 401); // only the coach
  // the first payment a month ago, less 5 days: the next one was due 5 days ago (in the grace): due
  const p1 = await c('POST', url, { date: monthAgo(-5) }); assert.equal(p1.status, 201); assert.deepEqual(p1.body.payments.map((p) => p.on), [monthAgo(-5)]);
  assert.deepEqual((await c('GET', '/api/coach/pending')).body, { plans: 1, plansLate: 1, payDue: 1, payLate: 0, newClients: 1, guardians: 0 });
  // undo it and tick it 10 days earlier: late
  assert.equal((await c('DELETE', `${url}/${p1.body.payments[0].id}`)).status, 200); assert.equal((await c('DELETE', `${url}/${p1.body.payments[0].id}`)).status, 404);
  await c('POST', url, { date: monthAgo(-10) });
  assert.deepEqual((await c('GET', '/api/coach/pending')).body, { plans: 1, plansLate: 1, payDue: 0, payLate: 1, newClients: 1, guardians: 0 });
  // the coach pauses their program for the late payment; the next payment ends the pause and clears the flag
  await c('PUT', `/api/coach/clients/${id}/plan`, { plan });
  const pz = await c('POST', `/api/coach/clients/${id}/pauses`, { from: t, to: at(89), reason: 'payment', note: '' }); assert.equal(pz.status, 201);
  const p2 = await c('POST', url, {}); assert.equal(p2.status, 201); assert.equal(p2.body.pauseEnded, true); assert.deepEqual(p2.body.payments.map((p) => p.on), [monthAgo(-10), t]);
  const cl = (await c('GET', '/api/coach/clients')).body.clients.find((x) => x.id === id);
  assert.equal(cl.summary.pause, null); assert.equal(cl.payments.length, 2);
  assert.deepEqual((await c('GET', '/api/coach/pending')).body, { plans: 0, plansLate: 0, payDue: 0, payLate: 0, newClients: 1, guardians: 0 });
  // a switched-off client isn't counted; their own download has the dates; deleting the client deletes them
  assert.ok((await c('GET', '/api/coach/backup')).body.tables.payments.length === 2);
  const me = await loginAndSet(env, a.body.username, a.body.tempPassword, 'Lind12', '9.9.7.2');
  assert.deepEqual((await me('GET', '/api/export')).body.payments, [monthAgo(-10), t]);
  assert.deepEqual((await me('GET', '/api/me')).body.payments, [monthAgo(-10), t]); // their dashboard shows the next payment when it's due
  assert.equal((await me('POST', url, {})).status, 403); // clients can't tick their own
  await env.DB.prepare("DELETE FROM payments WHERE paid_on = ?").bind(t).run(); // late again
  assert.equal((await c('GET', '/api/coach/pending')).body.payLate, 1);
  await c('POST', `/api/coach/clients/${id}/disable`, { disabled: true });
  assert.equal((await c('GET', '/api/coach/pending')).body.payLate, 0);
  assert.equal((await c('DELETE', `/api/coach/clients/${id}`)).status, 200);
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM payments').first()).n, 0);
  // a 6-week program is paid once-off: the tick is a record, never due or late
  const six = await client(env, '9.9.7.3')('POST', '/api/signup', { ...SIGNUP, phone: '082 555 9999', package: 'once6', length: 2, version: PRIVACY_VERSION });
  const sixId = (await c('GET', '/api/coach/clients')).body.clients.find((x) => x.username === six.body.username).id;
  assert.equal((await c('POST', `/api/coach/clients/${sixId}/payments`, { date: at(-200) })).status, 201);
  const pend = (await c('GET', '/api/coach/pending')).body; assert.equal(pend.payDue, 0); assert.equal(pend.payLate, 0);
  // paid with no plan yet: the plan is due 7 days after the first payment (paid 200 days ago: overdue)
  assert.equal(pend.plans, 1); assert.equal(pend.plansLate, 1);
  await env.DB.prepare('UPDATE payments SET paid_on = ? WHERE user_id = ?').bind(at(-2), sixId).run(); // paid 2 days ago: 5 days left
  assert.deepEqual([(await c('GET', '/api/coach/pending')).body.plans, (await c('GET', '/api/coach/pending')).body.plansLate], [1, 0]);
  await c('PUT', `/api/coach/clients/${sixId}/plan`, { plan }); // the plan is loaded: the countdown ends
  assert.equal((await c('GET', '/api/coach/pending')).body.plans, 0);
});

