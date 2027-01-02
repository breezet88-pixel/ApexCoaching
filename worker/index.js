// Apex Coaching server: a Cloudflare Worker with a D1 database (binding DB).
// The app's files in public/ are served by Cloudflare straight from the assets; only /api/* reaches this code.
// Accounts: one coach (created from the COACH_PASSWORD secret) and clients the coach creates.
// Passwords are stored as PBKDF2 hashes, sessions as SHA-256 hashes of random tokens: nothing readable.
// Each client can only read and write their own plan and workouts; only the coach sees everyone.

import { workout, planWorkouts, ageOn } from '../public/plan.js';
import { OFFERED, OFFER, lenOf, normPhone, offerOpen, MIN_AGE, ADULT, payState, planDue } from '../public/packages.js';
// the January offer is kept with the answers of anyone who chooses a coaching package while it runs
const getsOffer = (pkg) => offerOpen(saDay()) && OFFER.pkgs.includes(pkg);

// the privacy notice version: raise it when the notice changes, and clients are asked again
export const PRIVACY_VERSION = 7; // 7: consultations (terms 10); 2: the terms of use were added; 3: signing up, WhatsApp number and package; 4: payment, pauses, support, assessments, the offer and under 18s; 6: the dates payments came in; 5: accounts are made on the spot at sign-up (no waiting list, no codes).
const enc = new TextEncoder();
const ITER = 100000; // PBKDF2 rounds (the most Workers allow)
const SESSION_DAYS = 60;
const MAX_WORKOUT = 40 * 1024, MAX_PLAN = 300 * 1024;
const SKIP_REASONS = ['injured', 'sick', 'notime', 'other']; // why a workout was skipped or a test day moved (public/app.js SKIP)

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const rand = (n) => crypto.getRandomValues(new Uint8Array(n));
const sha256 = async (s) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
const now = () => Date.now();
const isoNow = () => new Date().toISOString();

export async function hashPassword(password, salt = hex(rand(16))) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(salt), iterations: ITER }, key, 256);
  return { salt, hash: hex(bits) };
}
function same(a, b) { // constant-time compare of two hex strings
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let x = 0; for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}
async function checkPassword(password, user) {
  const { hash } = await hashPassword(password, user.salt);
  return same(hash, user.pass_hash);
}
// The password rule (the coach's choice): exactly 4 letters and 2 numbers, at least 1 capital letter.
// Capitals count: 'Brz4k7' and 'brz4k7' are different passwords.
export const PASSWORD_RULE = 'Use exactly 4 letters and 2 numbers, with at least 1 capital letter (for example Brz4k7).';
export const goodPassword = (p) => typeof p === 'string' && /^[A-Za-z0-9]{6}$/.test(p) && (p.match(/[A-Za-z]/g) || []).length === 4 && /[A-Z]/.test(p);
// temporary passwords follow the same rule, without letters and numbers that look alike (O/0, I/l/1)
const LOWER = 'abcdefghjkmnpqrstuvwxyz', UPPER = 'ABCDEFGHJKMNPQRSTUVWXYZ', DIGIT = '23456789';
export function tempPassword() {
  const b = rand(12), pick = (set, i) => set[b[i] % set.length];
  const letters = [pick(UPPER, 0), pick(LOWER, 1), pick(LOWER, 2), pick(b[3] % 2 ? UPPER : LOWER, 4)];
  return letters.join('') + pick(DIGIT, 5) + pick(DIGIT, 6);
}

const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers },
});
const fail = (status, error, extra = {}) => json({ error, ...extra }, status);

// ---------- database ----------
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE, name TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('coach','client')), pass_hash TEXT NOT NULL, salt TEXT NOT NULL, must_change INTEGER NOT NULL DEFAULT 1, disabled INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS plans (user_id INTEGER PRIMARY KEY, plan TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS workouts (user_id INTEGER NOT NULL, n INTEGER NOT NULL, data TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (user_id, n))`,
  `CREATE TABLE IF NOT EXISTS attempts (k TEXT PRIMARY KEY, fails INTEGER NOT NULL, first_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS api_keys (key_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS profiles (user_id INTEGER PRIMARY KEY, data TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS weights (user_id INTEGER NOT NULL, date TEXT NOT NULL, kg REAL NOT NULL, PRIMARY KEY (user_id, date))`,
  `CREATE TABLE IF NOT EXISTS intakes (user_id INTEGER PRIMARY KEY, data TEXT NOT NULL, at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS measures (user_id INTEGER NOT NULL, date TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (user_id, date))`,
  `CREATE TABLE IF NOT EXISTS pauses (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, from_d TEXT NOT NULL, to_d TEXT NOT NULL, reason TEXT NOT NULL, note TEXT NOT NULL DEFAULT '')`,
  // monthly payments the coach ticks: the first sets the date each month
  `CREATE TABLE IF NOT EXISTS payments (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, paid_on TEXT NOT NULL, at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS consents (user_id INTEGER PRIMARY KEY, version INTEGER NOT NULL, at TEXT NOT NULL, delete_asked TEXT)`,
  `CREATE TABLE IF NOT EXISTS activities (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, date TEXT NOT NULL, data TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS skinfolds (user_id INTEGER NOT NULL, date TEXT NOT NULL, sites TEXT NOT NULL, PRIMARY KEY (user_id, date))`,
  `CREATE TABLE IF NOT EXISTS recovery (user_id INTEGER PRIMARY KEY, salt TEXT NOT NULL, hash TEXT NOT NULL, at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS reset_requests (user_id INTEGER PRIMARY KEY, at TEXT NOT NULL)`,
  // sign-ups from the public sign-up link, until the coach makes their profile (or removes them; gone after SIGNUP_DAYS)
  `CREATE TABLE IF NOT EXISTS signups (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, phone TEXT NOT NULL, data TEXT NOT NULL, consent INTEGER NOT NULL, at TEXT NOT NULL)`,
  // people who registered interest through a friend's link (#friend); the coach sends them a code that opens the sign-up
  `CREATE TABLE IF NOT EXISTS interests (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, phone TEXT NOT NULL, source TEXT NOT NULL DEFAULT '', code_hash TEXT, code_at TEXT, code_until TEXT, at TEXT NOT NULL)`,
];
const ready = new WeakMap(); // once per database, per Worker instance
function setup(env) {
  if (!ready.has(env.DB)) {
    ready.set(env.DB, (async () => {
      await env.DB.batch(SCHEMA.map((s) => env.DB.prepare(s)));
      await coachFromSecret(env);
    })().catch((e) => { ready.delete(env.DB); throw e; }));
  }
  return ready.get(env.DB);
}
// The coach account comes from the COACH_PASSWORD secret. Changing the secret (and deploying) resets the coach's
// password to it: the way back in if the coach password is forgotten.
async function coachFromSecret(env) {
  const pw = env.COACH_PASSWORD;
  if (!pw) return;
  const username = (env.COACH_USERNAME || 'coach').toLowerCase();
  const seed = await env.DB.prepare('SELECT v FROM meta WHERE k = ?').bind('coach_seed').first();
  if (seed) { const [salt, hash] = seed.v.split(':'); if (same((await hashPassword(pw, salt)).hash, hash)) return; }
  const { salt, hash } = await hashPassword(pw);
  const coach = await env.DB.prepare("SELECT id FROM users WHERE role = 'coach'").first();
  if (coach) {
    await env.DB.batch([
      env.DB.prepare('UPDATE users SET pass_hash = ?, salt = ?, must_change = 0, disabled = 0 WHERE id = ?').bind(hash, salt, coach.id),
      env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(coach.id),
    ]);
  } else {
    await env.DB.prepare("INSERT INTO users (username, name, role, pass_hash, salt, must_change, created_at) VALUES (?, ?, 'coach', ?, ?, 0, ?)")
      .bind(username, env.COACH_NAME || 'Coach Breeze', hash, salt, isoNow()).run();
  }
  const s2 = await hashPassword(pw);
  await env.DB.prepare('INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').bind('coach_seed', `${s2.salt}:${s2.hash}`).run();
}

// ---------- sessions ----------
const COOKIE = 'ac_session';
function cookieOf(req) {
  const m = (req.headers.get('cookie') || '').match(/(?:^|;\s*)ac_session=([A-Za-z0-9_-]{20,})/);
  return m ? m[1] : null;
}
const sessionCookie = (token, maxAge) => `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;
async function newSession(env, userId) {
  const token = hex(rand(32));
  await env.DB.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').bind(await sha256(token), userId, now() + SESSION_DAYS * 864e5).run();
  return token;
}
async function whoIs(req, env) {
  const auth = req.headers.get('authorization') || '';
  if (auth.startsWith('Bearer ak_')) { // the coach's key for Claude (loading plans)
    const k = await env.DB.prepare('SELECT user_id FROM api_keys WHERE key_hash = ?').bind(await sha256(auth.slice(7))).first();
    if (!k) return null;
    return env.DB.prepare("SELECT * FROM users WHERE id = ? AND role = 'coach' AND disabled = 0").bind(k.user_id).first();
  }
  const token = cookieOf(req);
  if (!token) return null;
  const s = await env.DB.prepare('SELECT user_id, expires_at FROM sessions WHERE token_hash = ?').bind(await sha256(token)).first();
  if (!s || s.expires_at < now()) return null;
  // in use: keep it going. Once a day at most, the 60 days start again (the cookie is renewed by /api/me)
  if (s.expires_at - now() < (SESSION_DAYS - 1) * 864e5) await env.DB.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?').bind(now() + SESSION_DAYS * 864e5, await sha256(token)).run();
  return env.DB.prepare('SELECT * FROM users WHERE id = ? AND disabled = 0').bind(s.user_id).first();
}
// ---------- recovery codes: the spare key for a forgotten password ----------
// 12 letters and numbers (no look-alikes), shown once as ABCD-EFGH-JKLM, kept only as a hash; one use, then a new one.
const CODE_SET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const cleanCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
async function newRecovery(env, userId) {
  const b = rand(12), raw = [...b].map((x) => CODE_SET[x % CODE_SET.length]).join('');
  const { salt, hash } = await hashPassword(raw);
  await env.DB.prepare('INSERT INTO recovery (user_id, salt, hash, at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET salt = excluded.salt, hash = excluded.hash, at = excluded.at').bind(userId, salt, hash, isoNow()).run();
  return raw.match(/.{4}/g).join('-');
}
const publicUser = (u) => ({ id: u.id, username: u.username, name: u.name, role: u.role, mustChange: !!u.must_change });

// ---------- failed log-in limits ----------
const WINDOW = 15 * 60 * 1000;
async function limited(env, keys, max) {
  for (const [k, m] of keys.map((k, i) => [k, max[i]])) {
    const a = await env.DB.prepare('SELECT fails, first_at FROM attempts WHERE k = ?').bind(k).first();
    if (a && a.first_at > now() - WINDOW && a.fails >= m) return true;
  }
  return false;
}
async function addFail(env, keys) {
  for (const k of keys) {
    await env.DB.prepare(`INSERT INTO attempts (k, fails, first_at) VALUES (?, 1, ?)
      ON CONFLICT(k) DO UPDATE SET fails = CASE WHEN first_at < ? THEN 1 ELSE fails + 1 END, first_at = CASE WHEN first_at < ? THEN excluded.first_at ELSE first_at END`)
      .bind(k, now(), now() - WINDOW, now() - WINDOW).run();
  }
}

// ---------- checks ----------
const USERNAME = /^[a-z0-9][a-z0-9._-]{2,29}$/;
async function body(req) {
  if (!(req.headers.get('content-type') || '').includes('application/json')) return null;
  const text = await req.text();
  if (text.length > MAX_PLAN + 1024) return null;
  try { return JSON.parse(text); } catch { return null; }
}
function checkPlan(p) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return 'The plan must be an object.';
  if (!Array.isArray(p.days) || p.days.length < 1 || p.days.length > 14) return 'The plan needs 1 to 14 days.';
  if (!p.days.every((d) => d && typeof d.name === 'string' && typeof d.kind === 'string')) return 'Every day needs a name and a kind.';
  if (!Array.isArray(p.phases) || !p.phases.length) return 'The plan needs at least one phase.';
  if (p.start && !/^\d{4}-\d{2}-\d{2}$/.test(p.start)) return 'The start date must look like 2027-01-04.';
  return '';
}
async function workoutsOf(env, userId) {
  const { results } = await env.DB.prepare('SELECT n, data FROM workouts WHERE user_id = ? ORDER BY n').bind(userId).all();
  const w = {}; for (const r of results) w[r.n] = JSON.parse(r.data);
  return w;
}
// body: height, sex (for the rowing VO2max formula), the VO2max test they chose; and their weigh-ins
async function bodyOf(env, userId) {
  const p = await env.DB.prepare('SELECT data FROM profiles WHERE user_id = ?').bind(userId).first();
  const { results } = await env.DB.prepare('SELECT date, kg FROM weights WHERE user_id = ? ORDER BY date').bind(userId).all();
  const sf = await env.DB.prepare('SELECT date, sites FROM skinfolds WHERE user_id = ? ORDER BY date').bind(userId).all();
  const ac = await env.DB.prepare('SELECT id, date, data FROM activities WHERE user_id = ? ORDER BY date, id').bind(userId).all();
  const pz = await env.DB.prepare('SELECT id, from_d, to_d, reason, note FROM pauses WHERE user_id = ? ORDER BY from_d').bind(userId).all();
  const ms = await env.DB.prepare('SELECT date, data FROM measures WHERE user_id = ? ORDER BY date').bind(userId).all();
  return { measures: ms.results.map((r) => ({ date: r.date, ...JSON.parse(r.data) })), pauses: pz.results.map((r) => ({ id: r.id, from: r.from_d, to: r.to_d, reason: r.reason, note: r.note })), profile: p ? JSON.parse(p.data) : {}, weights: results.map((r) => ({ date: r.date, kg: r.kg })), skinfolds: sf.results.map((r) => ({ date: r.date, sites: JSON.parse(r.sites) })),
    activities: ac.results.map((r) => ({ id: r.id, date: r.date, ...JSON.parse(r.data) })) };
}
// the 7 skinfold sites (mm), measured by the coach or the person: body fat is worked out in the app from these, age and sex
const SITES = ['chest', 'midaxillary', 'triceps', 'subscapular', 'abdominal', 'suprailiac', 'thigh'];
function checkSites(b) {
  const out = {};
  for (const k of SITES) { const v = Number(b?.sites?.[k]); if (!(v >= 2 && v <= 80)) return null; out[k] = Math.round(v * 10) / 10; }
  return out;
}
const tooSoon = (date) => date > new Date(Date.now() + 86400000).toISOString().slice(0, 10); // a day ahead allows for time zones
// pauses: holiday, illness or injury. The plan waits, and the days don't count as missed.
// payment: a monthly payment more than 7 days late (the terms); only the coach sets or ends it, and new workouts wait
const REASONS = ['holiday', 'illness', 'injury', 'other', 'payment'];
async function pauseRoute(env, userId, id, method, req, byCoach = false) {
  const list = async () => json({ pauses: (await bodyOf(env, userId)).pauses });
  const today = new Date(now() + 2 * 3600e3).toISOString().slice(0, 10), day = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
  const clash = async (from, to, skip = 0) => env.DB.prepare('SELECT id FROM pauses WHERE user_id = ? AND id != ? AND from_d <= ? AND to_d >= ?').bind(userId, skip, to, from).first();
  if (id == null && method === 'POST') {
    const b = await body(req), from = String(b?.from || ''), to = String(b?.to || ''), reason = String(b?.reason || ''), note = String(b?.note || '').trim();
    const ok = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d);
    if (!ok(from) || !ok(to) || to < from) return fail(400, 'dates', { message: 'Check the dates: the last day can\'t be before the first.' });
    if (from < day(today, -60)) return fail(400, 'dates', { message: 'A pause can start at most 60 days back.' });
    if (to > day(today, 365) || (Date.parse(to) - Date.parse(from)) / 864e5 > 89) return fail(400, 'dates', { message: 'A pause can be up to 90 days. Add another one after it if you need more.' });
    if (!REASONS.includes(reason) || (reason === 'payment' && !byCoach)) return fail(400, 'reason', { message: 'Choose a reason.' });
    if (note.length > 120) return fail(400, 'note', { message: 'Keep the note under 120 characters.' });
    if (await clash(from, to)) return fail(409, 'overlap', { message: 'That overlaps a pause you already have.' });
    await env.DB.prepare('INSERT INTO pauses (user_id, from_d, to_d, reason, note) VALUES (?, ?, ?, ?, ?)').bind(userId, from, to, reason, note).run();
    return json({ pauses: (await bodyOf(env, userId)).pauses }, 201);
  }
  if (id == null) return fail(405, 'method');
  const p = await env.DB.prepare('SELECT from_d, to_d, reason FROM pauses WHERE id = ? AND user_id = ?').bind(id, userId).first();
  if (!p) return fail(404, 'not_found');
  if (p.reason === 'payment' && !byCoach) return fail(403, 'coach_only', { message: 'Coach Breeze ends this pause once your payment is in.' });
  if (method === 'DELETE') { await env.DB.prepare('DELETE FROM pauses WHERE id = ?').bind(id).run(); return list(); }
  if (method === 'PATCH') { // end it early: the last paused day becomes yesterday (or it goes, if it hasn't started)
    if (p.from_d >= today) await env.DB.prepare('DELETE FROM pauses WHERE id = ?').bind(id).run();
    else await env.DB.prepare('UPDATE pauses SET to_d = ? WHERE id = ?').bind(p.to_d < today ? p.to_d : day(today, -1), id).run();
    return list();
  }
  return fail(405, 'method');
}
// tape measurements in cm: any of these, at least one
const MEASURES = ['waist', 'hips', 'chest', 'arm', 'thigh', 'calf'];
async function measureRoute(env, userId, date, method, req) {
  if (method === 'PUT') {
    if (tooSoon(date)) return fail(400, 'date', { message: 'That date is still to come.' });
    const b = await body(req), out = {};
    for (const k of MEASURES) { const raw = b?.[k]; if (raw === '' || raw == null) continue; const v = Number(raw); if (!(v >= 10 && v <= 250)) return fail(400, k, { message: 'Measurements are in cm, 10 to 250.' }); out[k] = Math.round(v * 10) / 10; }
    if (!Object.keys(out).length) return fail(400, 'empty', { message: 'Fill in at least one measurement.' });
    await env.DB.prepare('INSERT INTO measures (user_id, date, data) VALUES (?, ?, ?) ON CONFLICT(user_id, date) DO UPDATE SET data = excluded.data').bind(userId, date, JSON.stringify(out)).run();
  } else if (method === 'DELETE') await env.DB.prepare('DELETE FROM measures WHERE user_id = ? AND date = ?').bind(userId, date).run();
  else return fail(405, 'method');
  return json({ measures: (await bodyOf(env, userId)).measures });
}
async function skinfoldRoute(env, userId, date, method, req) {
  if (method === 'PUT') {
    if (tooSoon(date)) return fail(400, 'date', { message: 'That date is still to come.' });
    const sites = checkSites(await body(req));
    if (!sites) return fail(400, 'sites', { message: 'Fill in all 7 sites, in mm (2 to 80).' });
    await env.DB.prepare('INSERT INTO skinfolds (user_id, date, sites) VALUES (?, ?, ?) ON CONFLICT(user_id, date) DO UPDATE SET sites = excluded.sites').bind(userId, date, JSON.stringify(sites)).run();
  } else if (method === 'DELETE') await env.DB.prepare('DELETE FROM skinfolds WHERE user_id = ? AND date = ?').bind(userId, date).run();
  else return fail(405, 'method');
  return json({ skinfolds: (await bodyOf(env, userId)).skinfolds });
}
const VO2_METHODS = ['watch', 'row', 'run'];
// the new-client questions (the coach's WhatsApp questions, answered in the app)
const INTAKE = {
  goal: { req: true, max: 60 }, goalMore: { max: 300 }, dob: { req: true, date: true }, sex: { req: true, one: ['male', 'female'] }, heightCm: { req: true, num: [100, 250] }, weightKg: { req: true, num: [20, 400] },
  years: { req: true, one: ['new', 'under1', '1to3', 'over3'] }, days: { req: true, num: [1, 7] }, mins: { num: [15, 180] }, where: { req: true, one: ['gym', 'home', 'both'] },
  kit: { max: 400 }, injuries: { max: 600 }, medical: { max: 600 }, likes: { max: 400 }, start: { date: true },
  phone: { phone: true, req: true }, package: { one: OFFERED }, // the number: the coach's messages go straight to their chat
};
const intakeMsg = (k) => ({ ...{ young: `You must be ${MIN_AGE} or older to sign up for Apex Coaching.`, guardian: "Under 18: type your parent or guardian's full name.", guardianPhone: "Check your parent or guardian's WhatsApp number, for example 082 123 4567.", guardianOk: 'Under 18: tick the box to show your parent or guardian agrees.', length: 'Choose how long: how many 6-week programs, or how many months.', goal: 'Choose your goal.', dob: 'Check your date of birth.', sex: 'Choose male or female.', heightCm: 'Height in cm: 100 to 250.', weightKg: 'Weight in kg: 20 to 400.', years: 'Choose how long you have been training.', days: 'Days a week: 1 to 7.', trainDays: 'Tick the days you want to train.', mins: 'Minutes a session: 15 to 180.', where: 'Choose gym, home or both.', health: 'Answer every health question, yes or no.' }, phone: 'Check your WhatsApp number, for example 082 123 4567.', package: 'Choose a package.' })[k] || 'Keep the answers shorter.';
const HEALTH_QS = 8; // the health screening: yes/no each, all required (the questions are in public/app.js)
function checkIntake(b) {
  const out = {};
  // the days they want to train (1 Mon … 7 Sun; the coach decides how the plan uses them): as many as they like, at least 1; days a week is how many
  if (b?.trainDays != null) {
    const td = [...new Set((Array.isArray(b.trainDays) ? b.trainDays : [b.trainDays]).map(Number))].sort((x, y) => x - y);
    if (td.length < 1 || td.length > 7 || !td.every((x) => Number.isInteger(x) && x >= 1 && x <= 7)) return ['trainDays', null];
    out.trainDays = td; b = { ...b, days: td.length };
  }
  for (const [k, r] of Object.entries(INTAKE)) {
    let v = b?.[k]; v = v == null ? '' : String(v).trim();
    if (!v) { if (r.req) return [k, null]; continue; }
    if (r.num) { const n = Number(v); if (!(n >= r.num[0] && n <= r.num[1])) return [k, null]; out[k] = Math.round(n * 10) / 10; continue; }
    if (r.date) { if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return [k, null]; out[k] = v; continue; }
    if (r.phone) { const d = normPhone(v); if (!d) return [k, null]; out[k] = d; continue; }
    if (r.one && !r.one.includes(v)) return [k, null];
    if (r.max && v.length > r.max) return [k, null];
    out[k] = v;
  }
  if (out.package) { const L = lenOf(out.package, b?.length); if (!L) return ['length', null]; out.length = L; } // 6-week programs, or months
  const h = b?.health;
  if (!Array.isArray(h) || h.length !== HEALTH_QS || !h.every((x) => x === 'yes' || x === 'no')) return ['health', null];
  out.health = h;
  const age = ageOn(out.dob, saDay()); // 13 or older; under 18: a parent or guardian agrees (the coach confirms with them on WhatsApp)
  if (!(age >= MIN_AGE) || age > 110) return [age > 110 ? 'dob' : 'young', null];
  if (age < ADULT) {
    const g = String(b?.guardian || '').trim().replace(/\s+/g, ' '), gp = normPhone(b?.guardianPhone);
    if (g.length < 2 || g.length > 80) return ['guardian', null];
    if (!gp) return ['guardianPhone', null];
    if (b?.guardianOk !== true) return ['guardianOk', null];
    Object.assign(out, { guardian: g, guardianPhone: gp, guardianOk: true });
  }
  return [null, out];
}
async function intakeOf(env, userId) {
  const r = await env.DB.prepare('SELECT data, at FROM intakes WHERE user_id = ?').bind(userId).first();
  return r ? { ...JSON.parse(r.data), at: r.at } : null;
}
async function consentOf(env, userId) {
  const c = await env.DB.prepare('SELECT version, at, delete_asked FROM consents WHERE user_id = ?').bind(userId).first();
  return c ? { version: c.version, at: c.version ? c.at : null, deleteAsked: c.delete_asked || null } : null;
}
// the coach's settings (meta 'settings'): his WhatsApp number (shown to clients for Message Breeze) and his banking
// details (only for the coach's WhatsApp messages). They live only here, never in the code.
async function settingsOf(env) { const r = await env.DB.prepare("SELECT v FROM meta WHERE k = 'settings'").first(); return r ? JSON.parse(r.v) : {}; }
// the old sign-up waiting list and interest list (before accounts were made on the spot): leftovers are deleted after
// SIGNUP_DAYS by the weekly clean-up. SIGNUP_MAX: how many new clients may wait for their welcome message at once
const SIGNUP_DAYS = 53, SIGNUP_MAX = 100;
export async function cleanSignups(env) {
  await setup(env); const old = new Date(now() - SIGNUP_DAYS * 864e5).toISOString();
  await env.DB.batch([env.DB.prepare('DELETE FROM signups WHERE at < ?').bind(old), env.DB.prepare('DELETE FROM interests WHERE at < ?').bind(old)]);
}
// South African dates (UTC+2, no daylight saving)
const saDay = (ms = now()) => new Date(ms + 2 * 3600e3).toISOString().slice(0, 10);
const dayAdd = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const paymentsOf = async (env, userId) => (await env.DB.prepare('SELECT id, paid_on FROM payments WHERE user_id = ? ORDER BY paid_on, id').bind(userId).all()).results.map((r) => ({ id: r.id, on: r.paid_on }));
// the coach ticks a payment (the date it came in: today or earlier); it also ends a late-payment pause that is running. DELETE: undo one
// saves workout n for a user (the client's own log, or a test day the coach fills in), keeping the order rule
async function isTestDay(env, uid, n) { try { const plan = await planOf(env, uid); return !!plan && workout(plan, n).type.kind === 'test'; } catch { return false; } }
async function saveWorkout(env, uid, n, data) {
  if (!data || typeof data !== 'object' || data.n !== n) return fail(400, 'bad_workout');
  const text = JSON.stringify(data);
  if (text.length > MAX_WORKOUT) return fail(413, 'too_big');
  // the order rule, kept by the server too: only the next workout can be logged, and only the latest can be undone
  const w = await workoutsOf(env, uid);
  let cur = 0; while (w[cur]?.finished || w[cur]?.moved) cur++; // a test day moved to a later date waits aside
  if (n > cur) return fail(409, 'locked', { message: `Finish workout ${cur + 1} first.` });
  // skipping a workout, or moving a test day: always with a reason the coach sees
  if (data.skipped != null) {
    const s = data.skipped; if (!s || !SKIP_REASONS.includes(s.reason) || String(s.note || '').length > 200 || !data.finished) return fail(400, 'skip', { message: 'Choose why you are skipping it.' });
  }
  if (data.moved != null && JSON.stringify(data.moved) !== JSON.stringify(w[n]?.moved)) { // checked when it is set or changed
    const mv = data.moved, plan = await planOf(env, uid), t = saDay();
    let isTest = false; try { isTest = !!plan && workout(plan, n).type.kind === 'test'; } catch { /* */ }
    if (!isTest) return fail(400, 'move', { message: 'Only a test day can be moved.' });
    if (!mv || !SKIP_REASONS.includes(mv.reason) || String(mv.note || '').length > 200 || !/^\d{4}-\d{2}-\d{2}$/.test(mv.to || '') || mv.to <= t || mv.to > dayAdd(t, 42)) return fail(400, 'move', { message: 'Pick a date in the next 6 weeks and a reason.' });
  }
  if (w[n]?.finished && !data.finished && n !== cur - 1) return fail(409, 'not_latest', { message: 'Only the latest workout can be undone.' });
  await env.DB.prepare('INSERT INTO workouts (user_id, n, data, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, n) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at')
    .bind(uid, n, text, isoNow()).run();
  return json({ ok: true });
}
async function paymentRoute(env, userId, id, method, req) {
  const u = await env.DB.prepare('SELECT role FROM users WHERE id = ?').bind(userId).first();
  if (!u) return fail(404, 'not_found');
  if (u.role === 'coach') return fail(400, 'coach_account', { message: 'Payments are for clients.' });
  const t = saDay();
  if (id == null && method === 'POST') {
    const b = await body(req), date = b?.date ? String(b.date) : t;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date + 'T00:00:00Z')) || dayAdd(date, 0) !== date) return fail(400, 'bad_date', { message: 'Choose the date the payment came in.' });
    if (date > t) return fail(400, 'future', { message: "That date hasn't come yet." });
    if (date < dayAdd(t, -400)) return fail(400, 'too_old', { message: 'That date is more than a year ago.' });
    if ((await env.DB.prepare('SELECT COUNT(*) AS n FROM payments WHERE user_id = ?').bind(userId).first()).n >= 60) return fail(400, 'too_many', { message: 'That is a lot of payments: undo some first.' });
    const pz = await env.DB.prepare("SELECT id, from_d FROM pauses WHERE user_id = ? AND reason = 'payment' AND from_d <= ? AND to_d >= ?").bind(userId, t, t).first();
    const q = [env.DB.prepare('INSERT INTO payments (user_id, paid_on, at) VALUES (?, ?, ?)').bind(userId, date, isoNow())];
    if (pz) q.push(pz.from_d >= t ? env.DB.prepare('DELETE FROM pauses WHERE id = ?').bind(pz.id) : env.DB.prepare('UPDATE pauses SET to_d = ? WHERE id = ?').bind(dayAdd(t, -1), pz.id));
    await env.DB.batch(q);
    return json({ payments: await paymentsOf(env, userId), pauseEnded: !!pz }, 201);
  }
  if (id != null && method === 'DELETE') {
    if (!(await env.DB.prepare('SELECT 1 FROM payments WHERE id = ? AND user_id = ?').bind(id, userId).first())) return fail(404, 'not_found');
    await env.DB.prepare('DELETE FROM payments WHERE id = ?').bind(id).run();
    return json({ payments: await paymentsOf(env, userId) });
  }
  return fail(405, 'method');
}
const dayDiff = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5);
// how a client is doing, for the coach's dashboard
async function summaryOf(env, userId) {
  const plan = await planOf(env, userId), w = await workoutsOf(env, userId), t = saDay();
  const pz = (await env.DB.prepare('SELECT id, from_d, to_d, reason FROM pauses WHERE user_id = ?').bind(userId).all()).results;
  const paused = (d) => pz.some((p) => d >= p.from_d && d <= p.to_d);
  const pauseNow = pz.find((p) => t >= p.from_d && t <= p.to_d) || null;
  const done = Object.values(w).filter((x) => x?.finished && x.date && !x.skipped).sort((a, b) => a.n - b.n); // a skipped workout is not done
  const dates = new Set(done.map((x) => x.date)), last = done.length ? done.map((x) => x.date).sort().at(-1) : null;
  const start = plan?.start || done[0]?.date || null;
  const end = dates.has(t) ? t : dayAdd(t, -1);
  let from = dayAdd(t, -13); if (start && from < start) from = start;
  let span = 0; if (start) for (let d = from; d <= end; d = dayAdd(d, 1)) if (!paused(d)) span++;
  let in14 = 0; for (const d of dates) if (d >= from && d <= t && !paused(d)) in14++;
  const monday = dayAdd(t, -((new Date(t + 'T00:00:00Z').getUTCDay() + 6) % 7));
  let week = 0; for (const d of dates) if (d >= monday && d <= t) week++;
  let streak = 0; for (let d = end, k = 0; k < 800 && (dates.has(d) || paused(d)); d = dayAdd(d, -1), k++) if (dates.has(d)) streak++; // a pause doesn't break it
  const acts = await env.DB.prepare('SELECT COUNT(*) AS n FROM activities WHERE user_id = ? AND date >= ?').bind(userId, monday).first();
  // for the dashboard charts: workouts per week for the last 8 weeks (oldest first, this week last)
  // and the last 14 days, one letter a day: d = workout done, p = paused, - = nothing
  const weeks = [...Array(8)].map((_, i) => { const a = dayAdd(monday, -7 * (7 - i)), b = dayAdd(a, 6); return done.filter((x) => x.date >= a && x.date <= b).length; });
  let strip = ''; for (let i = 13; i >= 0; i--) { const d = dayAdd(t, -i); strip += dates.has(d) ? 'd' : paused(d) ? 'p' : '-'; }
  const out = { pause: pauseNow ? { id: pauseNow.id, to: pauseNow.to_d, reason: pauseNow.reason } : null, pausedWeek: [...Array(7)].filter((_, i) => dayAdd(monday, i) <= t && paused(dayAdd(monday, i))).length, last, quietDays: null, pct14: span ? Math.round((in14 / span) * 100) : null, days14: span, done14: in14, week, streak, activitiesWeek: acts?.n || 0, weeks, strip, start, next: null, nextTest: null };
  if (!plan || !Array.isArray(plan.days) || !plan.days.length) return out;
  // days paused on this plan (the plan covers the package), booked ones too; a late-payment pause doesn't count. The terms allow 2 weeks per package
  const pd = new Set(); for (const p of pz) if (p.reason !== 'payment') for (let d = plan.start && p.from_d < plan.start ? plan.start : p.from_d, k = 0; d <= p.to_d && k < 800; d = dayAdd(d, 1), k++) pd.add(d);
  out.pauseDays = pd.size;
  // the latest session ticked done (not a rest day, not skipped), with the client's note: the Full support check-in after each session
  const kindOf = (n) => { try { const k = workout(plan, n); return { kind: k.type.kind, name: k.type.name + (k.extra?.title ? `: ${k.extra.title}` : '') }; } catch { return null; } };
  const ls = plan ? [...done].reverse().find((x) => kindOf(x.n) && kindOf(x.n).kind !== 'rest') : null;
  out.lastSession = ls ? { n: ls.n, date: ls.date, name: kindOf(ls.n).name, note: String(ls.note || '').slice(0, 200) } : null;
  out.start = plan.start || null; out.lastWeek = weeks[6]; // for the Monday check-in: workouts done last week (Monday to Sunday)
  let cur = 0; while (w[cur]?.finished || w[cur]?.moved) cur++;
  // skipped in the last 14 days (newest first) and a test day moved to later: the coach sees the reasons
  out.skips = Object.values(w).filter((x) => x?.skipped && x.date >= dayAdd(t, -13)).sort((a, b) => (a.date < b.date ? 1 : -1)).map((x) => ({ date: x.date, reason: x.skipped.reason, note: x.skipped.note || '' }));
  const mv = Object.values(w).find((x) => x?.moved && !x.finished);
  out.moved = mv ? { to: mv.moved.to, reason: mv.moved.reason, note: mv.moved.note || '' } : null;
  const first = dates.has(t) ? dayAdd(t, 1) : t < plan.start ? plan.start : t; // the day the next workout is due
  out.quietDays = 0; // days with nothing since the last workout, paused days left out
  for (let d = last ? dayAdd(last, 1) : plan.start || t; d < t; d = dayAdd(d, 1)) if (!paused(d)) out.quietDays++;
  try {
    out.next = workout(plan, cur).type.name;
    out.testUp = workout(plan, cur).type.kind === 'test' ? { n: cur, on: first } : null; // the client waits for the coach to fill it in
    const total = planWorkouts(plan); out.planLeft = total - cur; out.planEnds = dayAdd(first, Math.max(0, total - cur - 1));
    for (let n = cur; n < cur + 400; n++) if (workout(plan, n).type.kind === 'test') { out.nextTest = dayAdd(first, n - cur); break; }
    if (out.moved && (!out.nextTest || out.moved.to < out.nextTest)) out.nextTest = out.moved.to < t ? t : out.moved.to;
  } catch { /* a plan the engine can't read: leave it blank */ }
  return out;
}
async function planOf(env, userId) {
  const p = await env.DB.prepare('SELECT plan, updated_at FROM plans WHERE user_id = ?').bind(userId).first();
  return p ? { ...JSON.parse(p.plan), updatedAt: p.updated_at } : null;
}
async function makeClient(env, rawName, rawUser) {
  const name = String(rawName || '').trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 80) return [fail(400, 'name', { message: 'Type the client\'s name (2 to 80 characters).' })];
  let username = String(rawUser || '').trim().toLowerCase();
  if (username) {
    if (!USERNAME.test(username)) return [fail(400, 'username', { message: 'Usernames use 3 to 30 small letters, numbers, dots, dashes or underscores.' })];
    if (await env.DB.prepare('SELECT 1 FROM users WHERE username = ?').bind(username).first()) return [fail(409, 'taken', { message: 'That username is taken. Try another.' })];
  } else username = await usernameFor(env, name);
  const temp = tempPassword(), { salt, hash } = await hashPassword(temp);
  const r = await env.DB.prepare("INSERT INTO users (username, name, role, pass_hash, salt, must_change, created_at) VALUES (?, ?, 'client', ?, ?, 1, ?)")
    .bind(username, name, hash, salt, isoNow()).run();
  return [null, { client: { id: r.meta.last_row_id, username, name }, tempPassword: temp }];
}
async function usernameFor(env, name) {
  const base = (name.trim().split(/\s+/)[0] || 'client').toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '').slice(0, 20).padEnd(3, '0');
  for (let i = 0; i < 100; i++) {
    const u = i ? `${base}${i + 1}` : base;
    if (!(await env.DB.prepare('SELECT 1 FROM users WHERE username = ?').bind(u).first())) return u;
  }
  return `${base}${hex(rand(2))}`;
}

// ---------- routes ----------
async function api(req, env, url) {
  const path = url.pathname, method = req.method;
  // only this site may send changes (the cookie is SameSite=Strict as well)
  if (method !== 'GET') {
    const origin = req.headers.get('origin');
    if (origin && origin !== url.origin) return fail(403, 'bad_origin');
  }
  await setup(env);

  if (path === '/api/login' && method === 'POST') {
    const b = await body(req);
    const username = String(b?.username || '').trim().toLowerCase(), password = String(b?.password || '');
    if (!username || !password) return fail(400, 'missing');
    const ip = req.headers.get('cf-connecting-ip') || 'local';
    const keys = [`u:${username}`, `ip:${ip}`];
    if (await limited(env, keys, [8, 40])) return fail(429, 'too_many', { message: 'Too many wrong tries. Wait 15 minutes, or ask your coach to reset your password.' });
    const user = await env.DB.prepare('SELECT * FROM users WHERE username = ?').bind(username).first();
    // a missing user still costs one hash, so the reply time does not give away which usernames exist
    const ok = user ? await checkPassword(password, user) : (await hashPassword(password), false);
    if (!ok || user.disabled) { await addFail(env, keys); return fail(401, 'wrong', { message: user?.disabled && ok ? 'This account is switched off. Please contact your coach.' : 'Wrong username or password.' }); }
    await env.DB.prepare('DELETE FROM attempts WHERE k = ?').bind(keys[0]).run();
    await env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now()).run();
    const token = await newSession(env, user.id);
    return json({ user: publicUser(user) }, 200, { 'set-cookie': sessionCookie(token, SESSION_DAYS * 86400) });
  }

  // forgotten password, with the recovery code: a new password straight away, and a new code
  if (path === '/api/recover' && method === 'POST') {
    const b = await body(req);
    const username = String(b?.username || '').trim().toLowerCase(), code = cleanCode(b?.code), next = b?.next;
    if (!username || !code) return fail(400, 'missing', { message: 'Type your username and your recovery code.' });
    if (!goodPassword(next)) return fail(400, 'weak', { message: PASSWORD_RULE });
    const ip = req.headers.get('cf-connecting-ip') || 'local', keys = [`r:${username}`, `ip:${ip}`];
    if (await limited(env, keys, [5, 40])) return fail(429, 'too_many', { message: 'Too many wrong tries. Wait 15 minutes, or tap "Ask my coach".' });
    const user = await env.DB.prepare('SELECT * FROM users WHERE username = ?').bind(username).first();
    const rec = user ? await env.DB.prepare('SELECT salt, hash FROM recovery WHERE user_id = ?').bind(user.id).first() : null;
    const ok = rec ? same((await hashPassword(code, rec.salt)).hash, rec.hash) : (await hashPassword(code), false);
    if (!ok) { await addFail(env, keys); return fail(400, 'wrong_code', { message: 'That username and recovery code do not match.' }); }
    if (user.disabled) return fail(403, 'disabled', { message: 'This account is switched off. Please contact your coach.' });
    const { salt, hash } = await hashPassword(next);
    await env.DB.batch([
      env.DB.prepare('UPDATE users SET pass_hash = ?, salt = ?, must_change = 0 WHERE id = ?').bind(hash, salt, user.id),
      env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id),
      env.DB.prepare('DELETE FROM attempts WHERE k = ? OR k = ?').bind(`u:${username}`, `r:${username}`),
      env.DB.prepare('DELETE FROM reset_requests WHERE user_id = ?').bind(user.id),
    ]);
    const recovery = await newRecovery(env, user.id), token = await newSession(env, user.id);
    return json({ user: publicUser({ ...user, must_change: 0 }), recovery }, 200, { 'set-cookie': sessionCookie(token, SESSION_DAYS * 86400) });
  }
  // no code: ask the coach; the same answer whether or not the username exists
  if (path === '/api/forgot' && method === 'POST') {
    const b = await body(req), username = String(b?.username || '').trim().toLowerCase();
    if (!username) return fail(400, 'missing', { message: 'Type your username first.' });
    const ip = req.headers.get('cf-connecting-ip') || 'local';
    if (await limited(env, [`f:${ip}`], [10])) return fail(429, 'too_many', { message: 'Please wait a few minutes and try again.' });
    await addFail(env, [`f:${ip}`]);
    const user = await env.DB.prepare("SELECT id FROM users WHERE username = ? AND role = 'client'").bind(username).first();
    if (user) await env.DB.prepare('INSERT INTO reset_requests (user_id, at) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET at = excluded.at').bind(user.id, isoNow()).run();
    return json({ ok: true });
  }

  if (path === '/api/logout' && method === 'POST') {
    const token = cookieOf(req);
    if (token) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(token)).run();
    return json({ ok: true }, 200, { 'set-cookie': sessionCookie('x'.repeat(20), 0) });
  }

  // ---------- the public sign-up link (#join, and the friend link #friend): the account is made on the spot ----------
  if (path === '/api/join' && method === 'GET') return json({ privacyVersion: PRIVACY_VERSION, coachPhone: (await settingsOf(env)).phone || null });
  if (path === '/api/signup' && method === 'POST') { // the account is made on the spot: a temporary password to log in with, then their own; the coach gets a New client flag
    const b = await body(req), ip = req.headers.get('cf-connecting-ip') || 'local', keys = [`su:${ip}`, 'su:all'];
    if (await limited(env, keys, [3, 30])) return fail(429, 'too_many', { message: 'Too many sign-ups right now. Wait 15 minutes and try again, or WhatsApp Coach Breeze.' });
    const coachPhone = (await settingsOf(env)).phone || null;
    if (b?.apx_hp) return json({ ok: true, coachPhone }, 201); // the hidden box that only robots fill in: nothing is kept (a name autofill never fills)
    const name = String(b?.name || '').trim().replace(/\s+/g, ' '), from = String(b?.from || '').trim().replace(/\s+/g, ' ');
    if (name.length < 2 || name.length > 80) return fail(400, 'name', { message: 'Type your full name.' });
    if (from.length > 80) return fail(400, 'from', { message: 'Keep the name of who shared the link shorter.' });
    const [bad, out] = checkIntake(b);
    if (bad) return fail(400, bad, { message: intakeMsg(bad) });
    for (const k of ['package', 'phone']) if (!out[k]) return fail(400, k, { message: intakeMsg(k) });
    if (b?.version !== PRIVACY_VERSION || b?.agree !== true || b?.terms !== true || b?.healthOk !== true) return fail(400, 'consent', { message: 'Tick all three boxes to carry on.' });
    if (await env.DB.prepare("SELECT 1 FROM intakes WHERE json_extract(data, '$.phone') = ?").bind(out.phone).first()) return fail(409, 'exists', { message: 'This WhatsApp number already has an account. Log in, or tap "Forgot your password?" on the log-in screen.' });
    if ((await env.DB.prepare("SELECT COUNT(*) AS n FROM intakes WHERE json_extract(data, '$.via') = 'signup' AND json_extract(data, '$.welcomed') IS NULL").first()).n >= SIGNUP_MAX) return fail(503, 'full', { message: 'Sign-ups are full right now. Please WhatsApp Coach Breeze.' });
    if (getsOffer(out.package)) out.offer = true; // the January offer: kept with their answers
    if (from) out.from = from; // who shared the link (the friend link)
    const [err, made] = await makeClient(env, name); if (err) return err;
    const id = made.client.id, at = isoNow();
    await env.DB.batch([
      env.DB.prepare('INSERT INTO intakes (user_id, data, at) VALUES (?, ?, ?)').bind(id, JSON.stringify({ ...out, via: 'signup' }), at),
      env.DB.prepare('INSERT INTO profiles (user_id, data, updated_at) VALUES (?, ?, ?)').bind(id, JSON.stringify({ heightCm: out.heightCm, dob: out.dob, sex: out.sex }), at),
      env.DB.prepare('INSERT INTO weights (user_id, date, kg) VALUES (?, ?, ?)').bind(id, saDay(), out.weightKg),
      env.DB.prepare('INSERT INTO consents (user_id, version, at) VALUES (?, ?, ?)').bind(id, PRIVACY_VERSION, at),
    ]);
    await addFail(env, keys); // counts sign-ups for the limit above
    return json({ ok: true, coachPhone, username: made.client.username, tempPassword: made.tempPassword }, 201);
  }

  const me = await whoIs(req, env);
  if (!me) return fail(401, 'signed_out');

  if (path === '/api/me' && method === 'GET') {
    const renew = cookieOf(req) ? { 'set-cookie': sessionCookie(cookieOf(req), SESSION_DAYS * 86400) } : {}; // the phone keeps the cookie as long as the server does
    if (me.must_change) return json({ user: publicUser(me) }, 200, renew);
    return json({ user: publicUser(me), consent: await consentOf(env, me.id), privacyVersion: PRIVACY_VERSION, coachPhone: (await settingsOf(env)).phone || null, intake: await intakeOf(env, me.id), plan: await planOf(env, me.id), workouts: await workoutsOf(env, me.id), body: await bodyOf(env, me.id), payments: (await paymentsOf(env, me.id)).map((p) => p.on) }, 200, renew);
  }

  if (path === '/api/password' && method === 'POST') {
    const b = await body(req);
    if (!goodPassword(b?.next)) return fail(400, 'weak', { message: PASSWORD_RULE });
    if (!(await checkPassword(String(b?.current || ''), me))) return fail(400, 'wrong_current', { message: 'Your current password is not right.' });
    if (b.next === b.current) return fail(400, 'same', { message: 'Choose a new password, not the same one.' });
    const { salt, hash } = await hashPassword(b.next);
    await env.DB.batch([
      env.DB.prepare('UPDATE users SET pass_hash = ?, salt = ?, must_change = 0 WHERE id = ?').bind(hash, salt, me.id),
      env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(me.id), // signs out every other device
    ]);
    const token = await newSession(env, me.id);
    // the first time: a recovery code for a forgotten password
    const recovery = (await env.DB.prepare('SELECT 1 FROM recovery WHERE user_id = ?').bind(me.id).first()) ? undefined : await newRecovery(env, me.id);
    await env.DB.prepare('DELETE FROM reset_requests WHERE user_id = ?').bind(me.id).run();
    return json({ user: publicUser({ ...me, must_change: 0 }), recovery }, 200, { 'set-cookie': sessionCookie(token, SESSION_DAYS * 86400) });
  }

  if (me.must_change) return fail(403, 'must_change');

  if (path === '/api/recovery' && method === 'GET') {
    const r = await env.DB.prepare('SELECT at FROM recovery WHERE user_id = ?').bind(me.id).first();
    return json({ recovery: r ? { at: r.at } : null });
  }
  if (path === '/api/recovery' && method === 'POST') { // a new code (the old one stops working); needs the password
    const b = await body(req);
    if (!(await checkPassword(String(b?.password || ''), me))) return fail(400, 'wrong_current', { message: 'Your password is not right.' });
    return json({ code: await newRecovery(env, me.id) });
  }

  if (path === '/api/profile' && method === 'POST') { // height, sex and VO2max test: only the fields sent change
    const b = await body(req) || {}, cur = (await bodyOf(env, me.id)).profile;
    if ('heightCm' in b) {
      if (b.heightCm === null || b.heightCm === '') delete cur.heightCm;
      else { const h = Number(b.heightCm); if (!(h >= 100 && h <= 250)) return fail(400, 'height', { message: 'Height in cm, between 100 and 250.' }); cur.heightCm = Math.round(h); }
    }
    if ('sex' in b) { if (!['', 'male', 'female'].includes(b.sex)) return fail(400, 'sex'); if (b.sex) cur.sex = b.sex; else delete cur.sex; }
    if ('dob' in b) {
      if (!b.dob) delete cur.dob;
      else { if (!/^\d{4}-\d{2}-\d{2}$/.test(b.dob) || b.dob < '1920-01-01' || b.dob > new Date(Date.now() - 10 * 365.25 * 86400000).toISOString().slice(0, 10)) return fail(400, 'dob', { message: 'Check the date of birth.' }); cur.dob = b.dob; }
    }
    if ('vo2Method' in b) { if (!['', ...VO2_METHODS].includes(b.vo2Method)) return fail(400, 'vo2'); if (b.vo2Method) cur.vo2Method = b.vo2Method; else delete cur.vo2Method; }
    await env.DB.prepare('INSERT INTO profiles (user_id, data, updated_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at').bind(me.id, JSON.stringify(cur), isoNow()).run();
    return json({ profile: cur });
  }

  let wm = path.match(/^\/api\/weights\/(\d{4}-\d{2}-\d{2})$/);
  if (wm && method === 'PUT') { // one weigh-in a day; a second one that day replaces it
    const b = await body(req), kg = Number(b?.kg);
    if (!(kg >= 20 && kg <= 400)) return fail(400, 'kg', { message: 'Weight in kg, between 20 and 400.' });
    if (tooSoon(wm[1])) return fail(400, 'date', { message: 'That date is still to come.' });
    await env.DB.prepare('INSERT INTO weights (user_id, date, kg) VALUES (?, ?, ?) ON CONFLICT(user_id, date) DO UPDATE SET kg = excluded.kg').bind(me.id, wm[1], Math.round(kg * 10) / 10).run();
    return json({ weights: (await bodyOf(env, me.id)).weights });
  }
  if (wm && method === 'DELETE') {
    await env.DB.prepare('DELETE FROM weights WHERE user_id = ? AND date = ?').bind(me.id, wm[1]).run();
    return json({ weights: (await bodyOf(env, me.id)).weights });
  }

  // ---------- privacy: consent, a copy of everything, asking for deletion ----------
  if (path === '/api/intake' && method === 'POST') {
    const [bad, out] = checkIntake(await body(req));
    if (bad) return fail(400, bad, { message: intakeMsg(bad) });
    const prev = await intakeOf(env, me.id); for (const k of ['via', 'invited', 'from', 'offer', 'welcomed']) if (prev?.[k] != null) out[k] = prev[k];
    if (prev?.guardianConfirmed && out.guardianPhone && out.guardianPhone === prev.guardianPhone) out.guardianConfirmed = prev.guardianConfirmed; // a new parent or number: confirm again
    if (getsOffer(out.package)) out.offer = true; // a coaching package chosen during the offer (the January offer)
    await env.DB.prepare('INSERT INTO intakes (user_id, data, at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET data = excluded.data, at = excluded.at').bind(me.id, JSON.stringify(out), isoNow()).run();
    // the answers fill in the profile (what is not set yet) and today's weigh-in
    const p = await env.DB.prepare('SELECT data FROM profiles WHERE user_id = ?').bind(me.id).first(), cur = p ? JSON.parse(p.data) : {};
    const next = { ...cur, heightCm: cur.heightCm || out.heightCm, dob: cur.dob || out.dob, sex: cur.sex || out.sex };
    await env.DB.prepare('INSERT INTO profiles (user_id, data, updated_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at').bind(me.id, JSON.stringify(next), isoNow()).run();
    const day = new Date(now() + 2 * 3600e3).toISOString().slice(0, 10);
    await env.DB.prepare('INSERT INTO weights (user_id, date, kg) VALUES (?, ?, ?) ON CONFLICT(user_id, date) DO UPDATE SET kg = excluded.kg').bind(me.id, day, out.weightKg).run();
    return json({ intake: await intakeOf(env, me.id), body: await bodyOf(env, me.id) });
  }
  if (path === '/api/consent' && method === 'POST') {
    const b = await body(req);
    if (b?.version !== PRIVACY_VERSION || b?.agree !== true || b?.terms !== true || b?.health !== true) return fail(400, 'consent', { message: 'Tick all three boxes to carry on.' });
    await env.DB.prepare('INSERT INTO consents (user_id, version, at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET version = excluded.version, at = excluded.at').bind(me.id, PRIVACY_VERSION, isoNow()).run();
    return json({ consent: await consentOf(env, me.id) });
  }
  if (path === '/api/delete-request' && method === 'POST') {
    const b = await body(req);
    await env.DB.prepare('INSERT INTO consents (user_id, version, at, delete_asked) VALUES (?, 0, ?, ?) ON CONFLICT(user_id) DO UPDATE SET delete_asked = excluded.delete_asked')
      .bind(me.id, isoNow(), b?.cancel ? null : isoNow()).run();
    return json({ consent: await consentOf(env, me.id) });
  }
  if (path === '/api/export' && method === 'GET') {
    const out = { exported: isoNow(), account: { username: me.username, name: me.name, role: me.role, created: me.created_at }, consent: await consentOf(env, me.id), answers: await intakeOf(env, me.id),
      plan: await planOf(env, me.id), workouts: await workoutsOf(env, me.id), body: await bodyOf(env, me.id), payments: (await paymentsOf(env, me.id)).map((p) => p.on) };
    return new Response(JSON.stringify(out, null, 2), { headers: { 'content-type': 'application/json; charset=utf-8', 'content-disposition': `attachment; filename="apex-coaching-${me.username}.json"`, 'cache-control': 'no-store' } });
  }

  // own activity, separate from the plan: a class or workout, how long, calories burnt (optional)
  if (path === '/api/activities' && method === 'POST') {
    const b = await body(req), date = String(b?.date || ''), what = String(b?.what || '').trim(), mins = Number(b?.mins), note = String(b?.note || '').trim();
    const cal = b?.cal === '' || b?.cal == null ? '' : Number(b.cal);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < '2020-01-01' || tooSoon(date)) return fail(400, 'date', { message: 'Check the date.' });
    if (!what || what.length > 60) return fail(400, 'what', { message: 'Say what you did (up to 60 characters).' });
    if (!(mins >= 1 && mins <= 600)) return fail(400, 'mins', { message: 'How long: 1 to 600 minutes.' });
    if (cal !== '' && !(cal >= 1 && cal <= 5000)) return fail(400, 'cal', { message: 'Calories: 1 to 5000.' });
    if (note.length > 120) return fail(400, 'note', { message: 'Keep the note under 120 characters.' });
    await env.DB.prepare('INSERT INTO activities (user_id, date, data) VALUES (?, ?, ?)').bind(me.id, date, JSON.stringify({ what, mins: Math.round(mins), cal: cal === '' ? '' : Math.round(cal), note })).run();
    return json({ activities: (await bodyOf(env, me.id)).activities }, 201);
  }
  const am = path.match(/^\/api\/activities\/(\d+)$/);
  if (am && method === 'DELETE') {
    await env.DB.prepare('DELETE FROM activities WHERE id = ? AND user_id = ?').bind(+am[1], me.id).run();
    return json({ activities: (await bodyOf(env, me.id)).activities });
  }
  const mm = path.match(/^\/api\/measures\/(\d{4}-\d{2}-\d{2})$/);
  if (mm) return measureRoute(env, me.id, mm[1], method, req);
  const pm = path.match(/^\/api\/pauses(?:\/(\d+))?$/);
  if (pm) return pauseRoute(env, me.id, pm[1] ? +pm[1] : null, method, req);
  const sm = path.match(/^\/api\/skinfolds\/(\d{4}-\d{2}-\d{2})$/);
  if (sm) return skinfoldRoute(env, me.id, sm[1], method, req);

  if (path === '/api/name' && method === 'POST') { // anyone can change the name the app shows for them
    const b = await body(req);
    const name = String(b?.name || '').trim().replace(/\s+/g, ' ');
    if (name.length < 2 || name.length > 80) return fail(400, 'name', { message: 'Type your name (2 to 80 characters).' });
    await env.DB.prepare('UPDATE users SET name = ? WHERE id = ?').bind(name, me.id).run();
    return json({ user: publicUser({ ...me, name }) });
  }

  let m = path.match(/^\/api\/workouts\/(\d{1,5})$/);
  if (m && method === 'PUT') { // test days are the coach's to fill in (the coach's decision): a client can't log, skip, move or undo one
    const n = +m[1];
    if (me.role !== 'coach' && await isTestDay(env, me.id, n)) return fail(403, 'test_day', { message: 'Coach Breeze fills in your test day with you.' });
    return saveWorkout(env, me.id, n, (await body(req))?.data);
  }

  // ---------- coach only ----------
  if (!path.startsWith('/api/coach/')) return fail(404, 'not_found');
  if (me.role !== 'coach') return fail(403, 'coach_only');

  if (path === '/api/coach/clients' && method === 'GET') {
    const { results } = await env.DB.prepare(`SELECT u.id, u.username, u.name, u.role, u.must_change, u.disabled, u.created_at,
        (SELECT updated_at FROM plans p WHERE p.user_id = u.id) AS plan_at,
        (SELECT COUNT(*) FROM workouts w WHERE w.user_id = u.id AND json_extract(w.data, '$.finished') = 1 AND json_extract(w.data, '$.skipped') IS NULL) AS done,
        (SELECT MAX(json_extract(w.data, '$.date')) FROM workouts w WHERE w.user_id = u.id AND json_extract(w.data, '$.finished') = 1 AND json_extract(w.data, '$.skipped') IS NULL) AS last,
        (SELECT at FROM reset_requests q WHERE q.user_id = u.id) AS reset_asked
      FROM users u ORDER BY u.role = 'coach' DESC, u.name COLLATE NOCASE`).all();
    const clients = [];
    for (const r of results) clients.push({ id: r.id, username: r.username, name: r.name, role: r.role, mustChange: !!r.must_change, disabled: !!r.disabled, createdAt: r.created_at, planAt: r.plan_at, done: r.done || 0, last: r.last, resetAsked: r.reset_asked || null,
      consent: await consentOf(env, r.id), intake: await intakeOf(env, r.id), summary: await summaryOf(env, r.id), payments: await paymentsOf(env, r.id) });
    return json({ clients, privacyVersion: PRIVACY_VERSION });
  }

  if (path === '/api/coach/clients' && method === 'POST') {
    const b = await body(req), [err, made] = await makeClient(env, b?.name, b?.username);
    return err || json(made, 201);
  }
  // settings: the coach's WhatsApp number and banking details
  if (path === '/api/coach/settings' && method === 'GET') { const st = await settingsOf(env); return json({ settings: { phone: st.phone || null, bank: st.bank || '' } }); }
  if (path === '/api/coach/settings' && method === 'PUT') {
    const b = await body(req), old = await settingsOf(env), has = (k) => b != null && typeof b === 'object' && k in b; // a field left out stays as it is (the page only sends the number)
    const phone = has('phone') ? String(b.phone ?? '').trim() : null, bank = has('bank') ? String(b.bank ?? '').replace(/\r/g, '').trim() : old.bank || '', d = phone == null ? old.phone || null : phone ? normPhone(phone) : null;
    if (phone && !d) return fail(400, 'phone', { message: 'Check the WhatsApp number, for example 082 123 4567.' });
    if (bank.length > 400) return fail(400, 'bank', { message: 'Keep the banking details under 400 characters.' });
    const st = { phone: d, bank };
    await env.DB.prepare('INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').bind('settings', JSON.stringify(st)).run();
    return json({ settings: st });
  }
  // what is waiting for the coach: new sign-ups, and interested people with no working code yet (the flags)
  if (path === '/api/coach/pending' && method === 'GET') { // the flags: new clients waiting for their welcome, under 18s whose parent isn't confirmed, monthly payments due or late
    const { results: pr } = await env.DB.prepare(`SELECT i.data, (SELECT json_group_array(paid_on) FROM payments p WHERE p.user_id = u.id) AS paid FROM users u JOIN intakes i ON i.user_id = u.id
      WHERE u.role = 'client' AND u.disabled = 0 AND EXISTS (SELECT 1 FROM payments p WHERE p.user_id = u.id)`).all();
    const pays = { due: 0, late: 0 };
    // paid, with no plan yet: the plan is due 7 days after the first payment
    const { results: pl } = await env.DB.prepare(`SELECT (SELECT json_group_array(paid_on) FROM payments p WHERE p.user_id = u.id) AS paid FROM users u WHERE u.role = 'client' AND u.disabled = 0
      AND NOT EXISTS (SELECT 1 FROM plans x WHERE x.user_id = u.id) AND EXISTS (SELECT 1 FROM payments p WHERE p.user_id = u.id)`).all();
    const plansLate = pl.filter((r) => planDue(JSON.parse(r.paid), saDay()).left < 0).length;
    for (const r of pr) { const a = JSON.parse(r.data || '{}'), st = payState(a.package, a.length, JSON.parse(r.paid || '[]'), saDay())?.status; if (st in pays) pays[st]++; }
    const n = async (where) => (await env.DB.prepare(`SELECT COUNT(*) AS n FROM intakes i JOIN users u ON u.id = i.user_id WHERE u.role = 'client' AND u.disabled = 0 AND ${where}`).first()).n;
    return json({ plans: pl.length, plansLate, payDue: pays.due, payLate: pays.late, newClients: await n("json_extract(i.data, '$.via') = 'signup' AND json_extract(i.data, '$.welcomed') IS NULL"), guardians: await n("json_extract(i.data, '$.guardian') IS NOT NULL AND json_extract(i.data, '$.guardianConfirmed') IS NULL") });
  }

  const cm = path.match(/^\/api\/coach\/clients\/(\d+)\/measures\/(\d{4}-\d{2}-\d{2})$/);
  if (cm) {
    if (!(await env.DB.prepare('SELECT id FROM users WHERE id = ?').bind(+cm[1]).first())) return fail(404, 'not_found');
    return measureRoute(env, +cm[1], cm[2], method, req);
  }
  const cp = path.match(/^\/api\/coach\/clients\/(\d+)\/pauses(?:\/(\d+))?$/);
  if (cp) {
    if (!(await env.DB.prepare('SELECT id FROM users WHERE id = ?').bind(+cp[1]).first())) return fail(404, 'not_found');
    return pauseRoute(env, +cp[1], cp[2] ? +cp[2] : null, method, req, true);
  }
  const cpay = path.match(/^\/api\/coach\/clients\/(\d+)\/payments(?:\/(\d+))?$/);
  if (cpay) return paymentRoute(env, +cpay[1], cpay[2] ? +cpay[2] : null, method, req);
  const cw = path.match(/^\/api\/coach\/clients\/(\d+)\/workouts\/(\d{1,5})$/); // a client's test day: only the coach fills it in
  if (cw && method === 'PUT') {
    const uid = +cw[1], n = +cw[2];
    if (!(await env.DB.prepare("SELECT id FROM users WHERE id = ? AND role = 'client'").bind(uid).first())) return fail(404, 'not_found');
    if (!(await isTestDay(env, uid, n))) return fail(403, 'not_test', { message: 'You fill in test days only: clients log their other workouts.' });
    return saveWorkout(env, uid, n, (await body(req))?.data);
  }
  const cs = path.match(/^\/api\/coach\/clients\/(\d+)\/skinfolds\/(\d{4}-\d{2}-\d{2})$/);
  if (cs) {
    if (!(await env.DB.prepare('SELECT id FROM users WHERE id = ?').bind(+cs[1]).first())) return fail(404, 'not_found');
    return skinfoldRoute(env, +cs[1], cs[2], method, req);
  }
  m = path.match(/^\/api\/coach\/clients\/(\d+)(?:\/(plan|reset|disable|guardian|welcomed))?$/);
  if (m) {
    const id = +m[1], action = m[2] || '';
    const u = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
    if (!u) return fail(404, 'not_found');
    if (!action && method === 'GET') return json({ user: publicUser(u), intake: await intakeOf(env, id), plan: await planOf(env, id), workouts: await workoutsOf(env, id), body: await bodyOf(env, id) });
    if (action === 'guardian' && method === 'POST') { // under 18: the coach ticks that the parent or guardian confirmed (or undoes it)
      const a = await intakeOf(env, id);
      if (!a?.guardian) return fail(400, 'no_guardian', { message: 'They have no parent or guardian in their answers.' });
      const { at, ...data } = a, yes = (await body(req))?.confirmed === true;
      if (yes) data.guardianConfirmed = saDay(); else delete data.guardianConfirmed;
      await env.DB.prepare('UPDATE intakes SET data = ? WHERE user_id = ?').bind(JSON.stringify(data), id).run();
      return json({ intake: await intakeOf(env, id) });
    }
    if (action === 'welcomed' && method === 'POST') { // a new client from the sign-up link: the coach sent the welcome (or undoes it)
      const d = await intakeOf(env, id);
      if (d?.via !== 'signup') return fail(400, 'not_signup', { message: 'Only clients from the sign-up link get the welcome flag.' });
      const { at, ...data } = d;
      if ((await body(req))?.sent === true) data.welcomed = saDay(); else delete data.welcomed;
      await env.DB.prepare('UPDATE intakes SET data = ? WHERE user_id = ?').bind(JSON.stringify(data), id).run();
      return json({ intake: await intakeOf(env, id) });
    }
    if (action === 'plan' && method === 'PUT') {
      const b = await body(req), plan = b?.plan, why = checkPlan(plan);
      if (why) return fail(400, 'bad_plan', { message: why });
      const text = JSON.stringify(plan);
      if (text.length > MAX_PLAN) return fail(413, 'too_big');
      await env.DB.prepare('INSERT INTO plans (user_id, plan, updated_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET plan = excluded.plan, updated_at = excluded.updated_at').bind(id, text, isoNow()).run();
      return json({ ok: true });
    }
    if (u.role === 'coach' && action !== 'plan') return fail(400, 'coach_account', { message: 'Change the coach account in Settings.' });
    if (action === 'reset' && method === 'POST') {
      const temp = tempPassword(), { salt, hash } = await hashPassword(temp);
      await env.DB.batch([
        env.DB.prepare('UPDATE users SET pass_hash = ?, salt = ?, must_change = 1 WHERE id = ?').bind(hash, salt, id),
        env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id),
        env.DB.prepare('DELETE FROM attempts WHERE k = ? OR k = ?').bind(`u:${u.username}`, `r:${u.username}`),
        env.DB.prepare('DELETE FROM reset_requests WHERE user_id = ?').bind(id),
      ]);
      return json({ client: { id, username: u.username, name: u.name }, tempPassword: temp });
    }
    if (action === 'disable' && method === 'POST') {
      const b = await body(req), off = b?.disabled ? 1 : 0;
      const q = [env.DB.prepare('UPDATE users SET disabled = ? WHERE id = ?').bind(off, id)];
      if (off) q.push(env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id));
      await env.DB.batch(q);
      return json({ ok: true });
    }
    if (!action && method === 'DELETE') {
      await env.DB.batch(['users WHERE id', 'sessions WHERE user_id', 'plans WHERE user_id', 'workouts WHERE user_id', 'profiles WHERE user_id', 'weights WHERE user_id', 'skinfolds WHERE user_id', 'activities WHERE user_id', 'consents WHERE user_id', 'payments WHERE user_id', 'pauses WHERE user_id', 'measures WHERE user_id', 'intakes WHERE user_id', 'recovery WHERE user_id', 'reset_requests WHERE user_id'].map((t) => env.DB.prepare(`DELETE FROM ${t} = ?`).bind(id)));
      return json({ ok: true });
    }
  }

  if (path === '/api/coach/backup' && method === 'GET') { // download a copy of everything
    const d = await dumpAll(env, true);
    return json(d, 200, { 'content-disposition': `attachment; filename="apex-coaching-backup-${d.at.slice(0, 10)}.json"` });
  }
  if (path === '/api/coach/backups' && method === 'GET') {
    const last = await env.DB.prepare('SELECT v FROM meta WHERE k = ?').bind('last_backup').first();
    let list = [];
    if (env.BACKUP) {
      try { list = (await env.BACKUP.prepare('SELECT at, SUM(LENGTH(data)) AS bytes FROM backups GROUP BY at ORDER BY at DESC').all()).results; } catch { list = []; }
    }
    return json({ automatic: !!env.BACKUP, last: last?.v || null, list });
  }
  if (path === '/api/coach/backups' && method === 'POST') { // take one now
    const r = await backupNow(env);
    return r ? json(r) : fail(400, 'no_backup_db', { message: 'The backup database is not set up yet.' });
  }
  if (path === '/api/coach/key' && method === 'POST') { // a new key for Claude replaces the old one
    const key = `ak_${hex(rand(24))}`;
    await env.DB.batch([
      env.DB.prepare('DELETE FROM api_keys WHERE user_id = ?').bind(me.id),
      env.DB.prepare('INSERT INTO api_keys (key_hash, user_id, created_at) VALUES (?, ?, ?)').bind(await sha256(key), me.id, isoNow()),
    ]);
    return json({ key });
  }
  if (path === '/api/coach/key' && method === 'DELETE') {
    await env.DB.prepare('DELETE FROM api_keys WHERE user_id = ?').bind(me.id).run();
    return json({ ok: true });
  }
  if (path === '/api/coach/key' && method === 'GET') {
    const k = await env.DB.prepare('SELECT created_at FROM api_keys WHERE user_id = ?').bind(me.id).first();
    return json({ key: k ? { createdAt: k.created_at } : null });
  }
  return fail(404, 'not_found');
}

// ---------- backups ----------
// Every Monday night (the cron in wrangler.toml) a copy of every table goes into a second, private D1 database
// (BACKUP); the last 52 (a year) are kept. The coach can also download a copy. Log-in sessions, failed log-ins and the
// key for Claude are left out; a downloaded copy also leaves out password hashes.
const BACKUP_SKIP = new Set(['sessions', 'attempts', 'api_keys', 'reset_requests', 'signups', 'interests']); // sign-ups and interests are short-lived: not kept in backups
export const BACKUP_KEEP = 52; const BACKUP_PART = 500000;
async function dumpAll(env, forDownload) {
  await setup(env);
  const { results } = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' AND name NOT LIKE 'd1\\_%' ESCAPE '\\' ORDER BY name").all();
  const tables = {};
  for (const { name } of results) {
    if (BACKUP_SKIP.has(name)) continue;
    let rows = (await env.DB.prepare(`SELECT * FROM "${name}"`).all()).results;
    if (forDownload && name === 'users') rows = rows.map(({ pass_hash, salt, ...u }) => u);
    if (forDownload && name === 'recovery') continue;
    if (forDownload && name === 'meta') rows = rows.filter((r) => r.k !== 'coach_seed');
    tables[name] = rows;
  }
  return { app: 'apex-coaching', version: 1, at: isoNow(), passwords: !forDownload, tables };
}
export async function backupNow(env) {
  if (!env.BACKUP) return null;
  const d = await dumpAll(env, false), text = JSON.stringify(d), B = env.BACKUP;
  await B.prepare('CREATE TABLE IF NOT EXISTS backups (at TEXT NOT NULL, part INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (at, part))').run();
  const parts = []; for (let i = 0; i < text.length; i += BACKUP_PART) parts.push(text.slice(i, i + BACKUP_PART));
  await B.batch(parts.map((p, i) => B.prepare('INSERT OR REPLACE INTO backups (at, part, data) VALUES (?, ?, ?)').bind(d.at, i, p)));
  await B.prepare('DELETE FROM backups WHERE at NOT IN (SELECT DISTINCT at FROM backups ORDER BY at DESC LIMIT ?)').bind(BACKUP_KEEP).run();
  await env.DB.prepare('INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').bind('last_backup', d.at).run();
  return { at: d.at, bytes: text.length };
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS ? env.ASSETS.fetch(req) : new Response('Not found', { status: 404 });
    try { return await api(req, env, url); } catch (e) { console.error(e); return fail(500, 'server', { message: 'Something went wrong on the server. Please try again.' }); }
  },
  async scheduled(event, env, ctx) { ctx.waitUntil(backupNow(env).catch((e) => console.error('backup failed', e))); ctx.waitUntil(cleanSignups(env).catch((e) => console.error('sign-up clean-up failed', e))); },
};
