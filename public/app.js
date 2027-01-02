// Apex Coaching app: log in, follow your plan in order, log every set, see your progress.
// The coach also gets a Clients tab: create accounts, reset passwords, look at each client's log.
import { workout as planWorkout, planWorkouts, fieldsFor, blockLength, blockStart, cyclesPerBlock, testEvery, phaseOf, DEFAULT_NOTES, vo2max, e1rm, suggestKg, TEST_LIFTS, TEST_MOVES, TEST_GUIDE, SKINFOLD_SITES, bodyFat, ageOn, stampDone, asDone, planMoves, swapEverywhere } from './plan.js';
import { PACKAGES, OFFERED, MAX_6WEEK, pkgLine, lenOf, rands, MIN_AGE, ADULT, normPhone, phoneShow, OFFER, offerOpen, offerFor, offerText, payState, planDue, planReminder } from './packages.js';
import { MSG, ASK, SHARE, TILE_MSGS, waTo, packagesList, friendLink } from './messages.js';

// ---------- small helpers ----------
const $ = (id) => document.getElementById(id);
const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; // local dates, never UTC
const parse = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
const fmt = (s, o) => new Intl.DateTimeFormat('en-ZA', o).format(parse(s));
const long = (s) => fmt(s, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const short = (s) => fmt(s, { weekday: 'short', day: 'numeric', month: 'short' });
const mondayOf = (s) => { const d = parse(s); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return iso(d); };
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => iso(new Date());
const firstName = (name) => String(name || '').split(' ')[0];
// the password rule: exactly 4 letters and 2 numbers, at least 1 capital letter (the server checks it too)
const PASSWORD_RULE = 'Use exactly 4 letters and 2 numbers, with at least 1 capital letter (for example Brz4k7).';
const goodPassword = (p) => /^[A-Za-z0-9]{6}$/.test(p) && (p.match(/[A-Za-z]/g) || []).length === 4 && /[A-Z]/.test(p);

// ---------- talking to the server ----------
async function call(method, path, data) {
  const r = await fetch(path, { method, credentials: 'same-origin', headers: data ? { 'content-type': 'application/json' } : {}, body: data ? JSON.stringify(data) : undefined });
  let j = {}; try { j = await r.json(); } catch { /* empty */ }
  if (!r.ok) { const e = new Error(j.message || 'Something went wrong. Please try again.'); e.status = r.status; e.code = j.error; throw e; }
  return j;
}

// ---------- state ----------
let me = null;                                   // who is logged in
let coachPhone = null;                           // the coach's WhatsApp number (Message Breeze), from the server
let S = { plan: null, w: {}, readOnly: false, who: null }; // the plan on screen: your own, or a client's (coach, read only)
let mine = null;                                 // your own, kept while the coach looks at a client
let tempPw = '';                                 // the temporary password just typed, for choosing a new one
const CACHE = 'ac-cache-v1', PENDING = 'ac-pending-v1';
const readJSON = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
const writeJSON = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private window */ } };
const saveCache = () => { if (me && !S.readOnly) writeJSON(CACHE, { user: me, plan: S.plan, w: S.w, body: S.body }); };
const EMPTY_BODY = { profile: {}, weights: [], skinfolds: [], activities: [], measures: [], pauses: [] };
const myBody = () => (mine || S).body || EMPTY_BODY; // the logged-in person's own, even while the coach looks at a client

let memo = new Map();
const workout = (n) => { if (!memo.has(n)) memo.set(n, asDone(planWorkout(S.plan, n), S.w[n])); return memo.get(n); }; // a finished one as it was done
const finished = () => Object.values(S.w).filter((x) => x?.finished).sort((a, b) => a.n - b.n); // in order: finished or skipped
const doneList = () => finished().filter((x) => !x.skipped); // what counts as done: a skipped workout never does
const current = () => { let n = 0; while (S.w[n]?.finished || S.w[n]?.moved) n++; return n; }; // a test day moved to later waits aside
const movedOpen = () => Object.values(S.w).filter((x) => x?.moved && !x.finished);
const isOpen = (n) => n === T.cur || !!(S.w[n]?.moved && !S.w[n]?.finished); // can be logged now
// skipping a workout or moving a test day: the client says why, and the coach sees it
const SKIP = { injured: 'Injured', sick: 'Sick', notime: 'No time', other: 'Other' };
const skipWhy = (x) => `${SKIP[x.reason] || 'Other'}${x.note ? `: ${x.note}` : ''}`;
const where = (t) => (t.where && S.plan.where?.[t.where]) || '';

// where every workout falls: finished ones on the day they were finished, the rest from today on, one a day
// ---------- pauses: holiday, illness, injury. The plan waits and the days don't count as missed ----------
const REASON = { holiday: 'Holiday', illness: 'Illness', injury: 'Injury', other: 'Other', payment: 'Payment late' };
const reasonOpts = () => Object.entries(REASON).filter(([k]) => k !== 'payment').map(([k, v]) => `<option value="${k}">${v}</option>`).join(''); // payment: only the coach's button
const payPaused = () => !S.readOnly && pauseOn(today())?.reason === 'payment';
// your monthly payment, only when it's due (from 3 days before) or late, until Coach Breeze ticks it paid (the coach's decision)
const myPay = () => { if (S.readOnly) return null; const p = payState(S.intake?.package, S.intake?.length, S.payments || [], today()); return p && (p.status === 'due' || p.status === 'late') ? p : null; };
const payHead = (p) => { const amt = rands(PACKAGES[S.intake?.package]?.rand || 0); return p.late < 0 ? `Your next payment: ${amt}, due ${dLong(p.due)}.` : p.late === 0 ? `Your payment of ${amt} is due today.` : `Your payment of ${amt} was due on ${dLong(p.due)}.`; };
const paidLink = (cls = '') => `<a class="${cls ? `${cls} ` : ''}wa" href="${esc(waTo(coachPhone, ASK.paid({ name: me?.name || '', pkg: S.intake?.package, len: S.intake?.length })))}" target="_blank" rel="noopener">💬 I've paid</a>`;
const pausesOf = () => (S.body || EMPTY_BODY).pauses || [];
const pauseOn = (d) => pausesOf().find((p) => d >= p.from && d <= p.to) || null;
function timeline() {
  const byDate = {}, dateOf = {}, t = today(), start = S.plan.start || t;
  for (const x of finished()) { (byDate[x.date] ||= []).push({ n: x.n, status: x.skipped ? 'skipped' : 'done' }); dateOf[x.n] = x.date; }
  const cur = current(), testOn = new Set();
  for (const x of movedOpen()) { const md = x.moved.to < t ? t : x.moved.to; (byDate[md] ||= []).push({ n: x.n, status: 'moved' }); dateOf[x.n] = md; testOn.add(md); }
  let d = t < start ? start : t;
  if (d === t && byDate[t]?.length) d = addDays(d, 1);
  for (let k = 0, dd = d; k < 430; k++, dd = addDays(dd, 1)) { // planned workouts skip paused days and the day of a moved test
    for (let g = 0; g < 400 && (pauseOn(dd) || testOn.has(dd)); g++) dd = addDays(dd, 1);
    const n = cur + k; (byDate[dd] ||= []).push({ n, status: k === 0 ? 'current' : 'planned' }); dateOf[n] = dd;
  }
  return { byDate, dateOf, cur };
}
let T = null;

// ---------- the account menu (tap your name) ----------
function showWho() {
  $('who').textContent = me ? `${firstName(me.name)} ▾` : '';
  $('mName').textContent = me?.name || ''; $('mUser').textContent = me ? me.username : '';
}
const menuOpen = (open) => { $('menu').hidden = !open; $('who').setAttribute('aria-expanded', String(open)); };
$('who').onclick = (e) => { e.stopPropagation(); menuOpen($('menu').hidden); };
document.addEventListener('click', (e) => { if (!$('menu').hidden && (!e.target.closest('#menu') || e.target.closest('a,button'))) menuOpen(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('menu').hidden) { menuOpen(false); $('who').focus(); } });

// ---------- screens ----------
function show(screen) { for (const s of ['login', 'forgot', 'code', 'change', 'consent', 'join', 'app']) $(`s-${s}`).hidden = s !== screen; }
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-show]');
  if (b) { const i = $(b.dataset.show); i.type = i.type === 'password' ? 'text' : 'password'; b.textContent = i.type === 'password' ? 'Show' : 'Hide'; }
  if (e.target.closest('[data-logout]')) logout();
});

$('loginForm').onsubmit = async (e) => {
  e.preventDefault();
  $('lErr').textContent = ''; $('lBtn').disabled = true;
  try {
    const { user } = await call('POST', '/api/login', { username: $('lUser').value.trim(), password: $('lPass').value });
    tempPw = $('lPass').value; $('lPass').value = '';
    await start(user);
  } catch (err) { $('lErr').textContent = err.status ? err.message : 'Could not reach the server. Check your connection and try again.'; }
  $('lBtn').disabled = false;
};
$('changeForm').onsubmit = async (e) => {
  e.preventDefault();
  const a = $('cNew').value, b = $('cNew2').value;
  $('cErr').textContent = '';
  if (!goodPassword(a)) { $('cErr').textContent = PASSWORD_RULE; return; }
  if (a !== b) { $('cErr').textContent = 'The two new passwords are not the same.'; return; }
  try {
    const { user, recovery } = await call('POST', '/api/password', { current: tempPw || $('cTemp').value, next: a });
    tempPw = ''; $('cNew').value = $('cNew2').value = $('cTemp').value = '';
    if (recovery) showCode(recovery, () => start(user)); else await start(user);
  } catch (err) { $('cErr').textContent = err.message; if (err.code === 'wrong_current') { tempPw = ''; $('cTempWrap').hidden = false; } }
};
function fillBodyForm() { const p = myBody().profile; $('bHeight').value = p.heightCm ?? ''; $('bDob').value = p.dob || ''; $('bDob').max = today(); $('bSex').value = p.sex || ''; $('bVo2').value = p.vo2Method || ''; }
$('bodyForm').onsubmit = async (e) => {
  e.preventDefault(); $('bErr').textContent = ''; $('bErr').className = 'err';
  try {
    const { profile } = await call('POST', '/api/profile', { heightCm: $('bHeight').value, dob: $('bDob').value, sex: $('bSex').value, vo2Method: $('bVo2').value });
    const own = mine || S; own.body = { ...(own.body || EMPTY_BODY), profile }; saveCache();
    $('bErr').className = 'okmsg'; $('bErr').textContent = 'Saved.';
  } catch (err) { $('bErr').textContent = err.message || 'Could not save. Check your connection.'; }
};
$('nameForm').onsubmit = async (e) => {
  e.preventDefault();
  const name = $('nName').value.trim().replace(/\s+/g, ' '); $('nErr').textContent = ''; $('nErr').className = 'err';
  if (name.length < 2) { $('nErr').textContent = 'Type your name (2 to 80 characters).'; return; }
  try {
    const { user } = await call('POST', '/api/name', { name });
    me = user; if (!S.readOnly) S.who = me; saveCache();
    showWho(); $('nName').value = me.name;
    $('nErr').className = 'okmsg'; $('nErr').textContent = 'Name saved.';
  } catch (err) { $('nErr').textContent = err.message; }
};
$('pwForm').onsubmit = async (e) => {
  e.preventDefault();
  const a = $('pNew').value; $('pErr').textContent = ''; $('pErr').className = 'err';
  if (!goodPassword(a)) { $('pErr').textContent = PASSWORD_RULE; return; }
  if (a !== $('pNew2').value) { $('pErr').textContent = 'The two new passwords are not the same.'; return; }
  try {
    const { recovery } = await call('POST', '/api/password', { current: $('pCur').value, next: a });
    if (recovery) { $('recOut').innerHTML = `<div class="newcred"><b>Your recovery code (shown only now)</b><code>${esc(recovery)}</code><span class="note">Take a screenshot or write it down.</span></div>`; renderRecovery(); }
    $('pCur').value = $('pNew').value = $('pNew2').value = '';
    $('pErr').className = 'okmsg'; $('pErr').textContent = 'Password changed. Your other devices are logged out.';
  } catch (err) { $('pErr').textContent = err.message; }
};
async function logout() {
  try { await call('POST', '/api/logout'); } catch { /* offline: still clear this device */ }
  localStorage.removeItem(CACHE); localStorage.removeItem(PENDING);
  me = null; S = { plan: null, w: {}, readOnly: false, who: null }; mine = null;
  location.hash = ''; show('login'); $('lUser').focus();
}

// after logging in, or opening the app while logged in
// ---------- privacy consent: clients agree once, and again when the notice changes ----------
const needsConsent = (data) => data.user.role !== 'coach' && (!data.consent?.version || data.consent.version < (data.privacyVersion || 1));
let consentData = null;
function askConsent(data) {
  consentData = data; $('consentText').innerHTML = $('privacyText').innerHTML; $('consentTerms').innerHTML = $('termsText').innerHTML;
  $('consentIntro').textContent = data.consent?.version ? 'The privacy notice or terms of use have changed. Please read them and agree again.' : `Welcome, ${firstName(data.user.name)}! Before you start, please read how your information is kept and the terms of use.`;
  $('cAgree').checked = $('cTerms').checked = $('cHealth').checked = false; $('consErr').textContent = '';
  show('consent');
}
$('consentForm').onsubmit = async (e) => {
  e.preventDefault();
  if (!$('cAgree').checked || !$('cTerms').checked || !$('cHealth').checked) { $('consErr').textContent = 'Tick all three boxes to carry on.'; return; }
  try {
    const { consent } = await call('POST', '/api/consent', { version: consentData.privacyVersion || 1, agree: true, terms: true, health: true });
    const d = consentData; me = d.user; S = { plan: d.plan, w: d.workouts || {}, readOnly: false, who: me, body: d.body || EMPTY_BODY, consent, intake: d.intake, payments: d.payments || [] };
    await flushPending(); openApp();
  } catch (err) { $('consErr').textContent = err.message || 'Could not save. Check your connection.'; }
};
async function start(user) {
  me = user;
  if (user.mustChange) {
    show('change'); $('cTempWrap').hidden = !!tempPw;
    $('cIntro').textContent = `Welcome, ${firstName(user.name)}! Choose your own password. Only you will know it.`;
    return;
  }
  const data = await call('GET', '/api/me');
  me = data.user; coachPhone = data.coachPhone || null;
  if (needsConsent(data)) return askConsent(data);
  S = { plan: data.plan, w: data.workouts || {}, readOnly: false, who: me, body: data.body || EMPTY_BODY, consent: data.consent, intake: data.intake, payments: data.payments || [] };
  await flushPending();
  openApp();
}
function renderPauses() {
  const box = $('pauseBox'); if (!box) return;
  const t = today(), list = pausesOf().slice().reverse();
  box.innerHTML = `${list.length ? `<ul class="xlist">${list.map((p) => { const now = t >= p.from && t <= p.to, past = p.to < t;
      return `<li><span><b>${esc(REASON[p.reason])}</b> · ${esc(dm(p.from))}${p.to !== p.from ? ` to ${esc(dm(p.to))}` : ''}${now ? ' · <b>now</b>' : past ? '' : ' · coming up'}${p.note ? `<br><small>${esc(p.note)}</small>` : ''}</span>
        <span>${p.reason === 'payment' ? '<small>Coach Breeze ends it once your payment is in.</small>' : `${now ? `<button type="button" class="linkish" data-pend="${p.id}">End now</button>` : ''}<button type="button" class="linkish" data-pdel="${p.id}">Delete</button>`}</span></li>`; }).join('')}</ul>` : ''}
    <div class="xadd">
      <label class="field">First day<input class="inp" id="pFrom" type="date" value="${t}" min="${addDays(t, -60)}"></label>
      <label class="field">Last day<input class="inp" id="pTo" type="date" value="${addDays(t, 6)}" min="${addDays(t, -60)}"></label>
      <label class="field">Reason<select class="inp" id="pWhy"><option value="">Choose</option>${reasonOpts()}</select></label>
      <label class="field">Note (optional)<input class="inp" id="pNote" maxlength="120" placeholder="e.g. Durban, back on the 12th"></label>
      <button type="button" class="btn ghost" id="pAdd">Pause my plan</button>
    </div><p class="err" id="paErr" role="alert"></p>`;
}
async function pauseCall(method, url, body) {
  try { const { pauses } = await call(method, url, body); S.body = { ...S.body, pauses }; saveCache(); memo = new Map(); T = S.plan ? timeline() : null; if (S.plan) sel = { n: T.cur, date: T.dateOf[T.cur] }; refresh(true); renderPauses(); return true; }
  catch (err) { if ($('paErr')) $('paErr').textContent = err.message; else alert(err.message); return false; }
}
document.addEventListener('click', (e) => {
  if (S.readOnly || !me) return;
  if (e.target.id === 'pAdd') { if (!$('pWhy').value) { $('paErr').textContent = 'Choose a reason.'; return; } pauseCall('POST', '/api/pauses', { from: $('pFrom').value, to: $('pTo').value, reason: $('pWhy').value, note: $('pNote').value }); return; }
  const end = e.target.closest('[data-pend]'); if (end) { if (confirm('End the pause now? Your plan carries on from today.')) pauseCall('PATCH', `/api/pauses/${end.dataset.pend}`); return; }
  const del = e.target.closest('[data-pdel]'); if (del && confirm('Delete this pause? Those days count as normal days again.')) pauseCall('DELETE', `/api/pauses/${del.dataset.pdel}`);
});
// ---------- the public pages: the sign-up link (#join) and the friend link (#friend, #friend?from=…: the same sign-up, with who shared it) ----------
const LOGO = '<img src="icons/apex-logo.jpg" alt="Apex by Breeze logo" width="56" height="51">';
const hashParts = () => { const [h, q] = location.hash.slice(1).split('?'); return [h, new URLSearchParams(q || '')]; };
const publicPage = () => ['join', 'friend'].includes(hashParts()[0]);
function showPublic() { const [h, q] = hashParts(); return showJoin(h === 'friend' ? { friend: true, from: (q.get('from') || '').slice(0, 80) } : {}); }
const offerNow = () => offerOpen(today());
// the package cards: to choose from (sign-up) or to read (friend page); the offer shows while it runs
// how long: the number of 6-week programs, or the months (shown for the package picked); a: answers to fill in
const lenFields = (a = {}) => `<span class="plen" data-for="once6" hidden><label class="field">How many 6-week programs, back to back?<input class="inp" type="number" name="len_once6" min="1" max="${MAX_6WEEK}" step="1" inputmode="numeric" value="${a.package === 'once6' ? a.length : 1}"></label></span>
  <span class="plen" data-for="full" hidden><label class="field">How many months?<select class="inp" name="len_full">${PACKAGES.full.months.map((m) => `<option value="${m}" ${a.package === 'full' && a.length === m ? 'selected' : ''}>${m} months</option>`).join('')}</select></label></span>
  <p class="ptotal" aria-live="polite"></p>`;
const pkgBonus = (k) => (offerNow() && OFFER.pkgs.includes(k) ? `<span class="bonus">🎁 ${esc(OFFER.label)}: ${esc(offerText(k, k === 'coach2' ? 2 : null))}. Sign up by 31 January.</span>` : '');
// the package cards: to choose from (sign-up) or to read (friend page); the offer shows while it runs
const pkgCards = (pick) => `<div class="pkgs">${OFFERED.map((k) => { const p = PACKAGES[k]; return `<${pick ? 'label' : 'div'} class="pkg${pick ? '' : ' ro'}">${pick ? `<input type="radio" name="package" value="${k}" required>` : ''}<span><b>Option ${p.n}: ${esc(p.name)}</b><span class="price">${esc(p.price)}</span><ul>${p.what.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>${pkgBonus(k)}</span></${pick ? 'label' : 'div'}>`; }).join('')}</div>${pick ? lenFields() : ''}`;
// show the length choice for the package picked, and what it costs
// under 18: ask for the parent or guardian (shown from the date of birth)
function bindMinor(f) {
  const dob = f.elements.dob, box = f.querySelector('.minor'); if (!dob || !box) return;
  const sync = () => {
    const age = dob.value ? ageOn(dob.value, today()) : null, minor = age != null && age >= MIN_AGE && age < ADULT;
    box.hidden = !minor; f.querySelector('.err.young').hidden = !(age != null && age < MIN_AGE);
    for (const n of ['guardian', 'guardianPhone', 'guardianOk']) f.elements[n].required = minor;
  };
  dob.addEventListener('input', sync); dob.addEventListener('change', sync); sync();
}
function bindPkg(f) {
  const sync = () => {
    const k = f.querySelector('input[name=package]:checked')?.value ?? f.elements.package?.value ?? '';
    for (const x of f.querySelectorAll('.plen')) { x.hidden = x.dataset.for !== k; for (const i of x.querySelectorAll('input, select')) i.required = !x.hidden; } // how long: needed for the package picked
    const L = lenOf(k, k === 'once6' ? f.elements.len_once6.value : f.elements.len_full.value), t = f.querySelector('.ptotal');
    const p = PACKAGES[k]; // "Total: R4,800 (R600 a month for 8 months)" or "Total: R1,000 once-off (12 weeks)"
    t.textContent = !k ? '' : !L ? (k === 'once6' ? `Type a number from 1 to ${MAX_6WEEK}.` : '') : p.monthly ? `Total: ${rands(p.rand * L)} (${p.price} for ${L} months).${offerNow() && OFFER.pkgs.includes(k) ? ` 🎁 January offer: you train for ${L + 1} months.` : ''}` : `Total: ${rands(p.rand * L)} once-off (${L * 6} weeks).`;
  };
  f.addEventListener('change', sync); f.addEventListener('input', sync); sync(); bindMinor(f);
}
const loadFail = (title, retry) => { $('joinBox').innerHTML = `<div class="logo">${LOGO}<h1>${title}</h1></div><p class="err">Could not reach the server. Check your connection.</p><button type="button" class="btn" id="jRetry">Try again</button>`; $('jRetry').onclick = retry; };
async function showJoin(o = {}) {
  show('join'); scrollTo({ top: 0 });
  const box = $('joinBox');
  box.innerHTML = `<div class="logo">${LOGO}<h1>Sign up for Apex Coaching</h1></div><p>Loading…</p>`;
  let info;
  try { info = await call('GET', '/api/join'); } catch { loadFail('Sign up for Apex Coaching', () => showJoin(o)); return; }
  box.innerHTML = `<div class="logo">${LOGO}<h1>Sign up for Apex Coaching</h1></div>
    <p>${o.from ? `<b>${esc(o.from)}</b> shared this with you. ` : ''}Coach Breeze builds your own training program from your answers, and you follow it in this app: every workout, your weights and your progress. Choose your package and answer the questions: about 10 minutes. Your log-in is ready straight away.</p>
    <form id="joinForm" class="qform">
      <h3 class="jh">1. Choose your package</h3>
      ${pkgCards(true)}
      <h3 class="jh">2. About you</h3>
      <div class="xadd">
        <label class="field">Full name<input class="inp" name="name" required minlength="2" maxlength="80" autocomplete="name"></label>
        <label class="field">WhatsApp number<input class="inp" name="phone" type="tel" inputmode="tel" autocomplete="tel" required maxlength="20" placeholder="e.g. 082 123 4567"></label>
        ${o.friend ? `<label class="field">Who shared this link with you? (optional)<input class="inp" name="from" maxlength="80" value="${esc(o.from || '')}"></label>` : ''}
      </div>
      <h3 class="jh">3. Your goals, training and health</h3>
      ${intakeFields({})}
      <h3 class="jh">4. Privacy and terms</h3>
      <details class="set"><summary><b>Privacy notice</b> (tap to read)</summary>${$('privacyText').innerHTML}</details>
      <label class="check"><input type="checkbox" name="agree"> I have read the privacy notice and agree that Apex Coaching keeps my information as described.</label>
      <details class="set"><summary><b>Terms of use</b> (tap to read)</summary>${$('termsText').innerHTML}</details>
      <label class="check"><input type="checkbox" name="terms"> I have read and agree to the terms of use. I understand that I train at my own risk, and I will tell my coach about any change in my health.</label>
      <label class="check"><input type="checkbox" name="healthOk"> I agree that my coach can use my health information (injuries, medical notes and body fat) to plan my training.</label>
      <label class="hp" aria-hidden="true">Leave this empty<input name="apx_hp" tabindex="-1" autocomplete="off"></label>
      <p class="note">Only you and Coach Breeze see your answers.</p>
      <p class="err" id="jErr" role="alert"></p>
      <button class="btn wide" id="jBtn">Sign up</button>
      <p class="note">Already have a log-in? <a href="./">Log in here</a></p>
    </form>`;
  bindPkg($('joinForm'));
  $('joinForm').onsubmit = async (e) => {
    e.preventDefault(); const f = e.target; $('jErr').textContent = '';
    const d = formAnswers(f);
    for (const k of ['agree', 'terms', 'healthOk']) d[k] = f.elements[k].checked;
    if (!d.agree || !d.terms || !d.healthOk) { $('jErr').textContent = 'Tick all three boxes to carry on.'; return; }
    if (!normPhone(d.phone)) { $('jErr').textContent = 'Check your WhatsApp number, for example 082 123 4567.'; f.elements.phone.focus(); return; }
    d.version = info.privacyVersion; $('jBtn').disabled = true;
    try { const r = await call('POST', '/api/signup', d); joinDone(d, r); }
    catch (err) { $('jErr').textContent = err.status ? err.message : 'Could not send. Check your connection and try again.'; }
    finally { if ($('jBtn')) $('jBtn').disabled = false; }
  };
}
// signed up: the account is ready. Their username and temporary password, then Log in now (and they choose their own password)
function joinDone(d, r) {
  const name = d.name.trim().replace(/\s+/g, ' ');
  if (!r.username) { $('joinBox').innerHTML = `<div class="logo">${LOGO}<h1>Thank you!</h1></div><p>Coach Breeze has your answers.</p>`; return; } // the robot trap
  $('joinBox').innerHTML = `<div class="logo">${LOGO}<h1>Welcome, ${esc(firstName(name))}!</h1></div>
    <p>Your account is ready.</p>
    ${healthYes(d).length ? '<div class="flag bad"><b>Please see your doctor before you start.</b> You answered yes to a health question. Tell your coach what your doctor says.</div>' : ''}
    <div class="newcred"><b>Your log-in</b>
      <span>Username <code id="jdUser">${esc(r.username)}</code></span><span>Temporary password <code id="jdPw">${esc(r.tempPassword)}</code></span>
      <span class="note">Write down your username: you log in with it. The temporary password works once: when you log in, you choose your own.</span>
      <button type="button" class="btn wide" id="jdGo">Log in now</button></div>
    <h3 class="jh">What happens next</h3>
    <ol class="next"><li>Log in and choose your own password.</li><li>Coach Breeze WhatsApps you a welcome on ${esc(phoneShow(normPhone(d.phone)))}: your package, the total and his banking details.</li><li>Once payment is made, your program takes about 7 days to be ready. It shows in the app.</li></ol>`;
  $('jdGo').onclick = () => { // the log-in screen does the rest: their own password, the spare key, then the app
    history.replaceState(null, '', location.pathname + location.search); show('login');
    $('lUser').value = r.username; $('lPass').value = r.tempPassword; $('loginForm').requestSubmit();
  };
  scrollTo({ top: 0 });
}

// ---------- the new-client questions ----------
const YEARS = { new: 'New to training', under1: 'Less than 1 year', '1to3': '1 to 3 years', over3: 'More than 3 years' };
const WHERE = { gym: 'Gym', home: 'Home', both: 'Both' };
const HEALTH = ['Has a doctor ever said you have a heart problem or high blood pressure?',
  'Do you get chest pain when resting, in daily life, or when you exercise?',
  'In the last 12 months, have you lost your balance from dizziness, or fainted?',
  'Do you have any other long-term medical condition (for example diabetes, asthma, epilepsy)?',
  'Do you take prescribed medicine for a long-term condition?',
  'In the last 12 months, have you had a bone, joint or muscle problem that exercise could make worse?',
  'Has a doctor ever said you should only exercise with medical supervision?',
  'Are you pregnant, or have you had a baby in the last 6 months?'];
const healthYes = (a) => (a?.health || []).map((x, i) => (x === 'yes' ? HEALTH[i] : null)).filter(Boolean);
const GOALS = ['Lose fat', 'Build muscle', 'Get stronger', 'Get fitter', 'Tone up', 'Better health', 'Sport performance'];
const pkgPhoneFields = (a) => `<div class="xadd">
      <label class="field">Your WhatsApp number (Coach Breeze replies to you on it)<input class="inp" name="phone" type="tel" inputmode="tel" autocomplete="tel" required maxlength="20" placeholder="e.g. 082 123 4567" value="${esc(a.phone ? phoneShow(a.phone) : '')}"></label>
      <label class="field">Package<select class="inp" name="package"><option value="">Not chosen yet</option>${OFFERED.map((k) => `<option value="${k}" ${a.package === k ? 'selected' : ''}>${esc(pkgLine(k))}</option>`).join('')}</select></label>
    </div>`;
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']; // the training days question (1 Mon … 7 Sun)
function intakeForm(a = {}) {
  return `<form class="set qform">${pkgPhoneFields(a)}${lenFields(a)}${intakeFields(a)}
    <p class="note">Only you and your coach see these answers.</p>
    <p class="err qerr" role="alert"></p>
    <button class="btn wide">${a.at ? 'Save my answers' : 'Send my answers to my coach'}</button>
  </form>`;
}
function intakeFields(a = {}) {
  const p = (S.body || EMPTY_BODY).profile, val = (k, d = '') => esc(a[k] ?? d), opt = (o, cur) => Object.entries(o).map(([k, v]) => `<option value="${k}" ${cur === k ? 'selected' : ''}>${esc(v)}</option>`).join('');
  return `
    <label class="field">Your main goal<select class="inp" name="goal" required><option value="">Choose</option>${GOALS.map((g) => `<option ${a.goal === g ? 'selected' : ''}>${g}</option>`).join('')}</select></label>
    <label class="field">More about your goal (optional)<textarea class="inp" name="goalMore" maxlength="300" placeholder="e.g. Fit into my suit by June, run 5 km">${val('goalMore')}</textarea></label>
    <div class="xadd">
      <label class="field">Date of birth<input class="inp" type="date" name="dob" required value="${val('dob', p.dob || '')}" max="${+today().slice(0, 4) - MIN_AGE}${today().slice(4)}"></label>
      <label class="field">Sex<select class="inp" name="sex" required><option value="">Choose</option>${opt({ male: 'Male', female: 'Female' }, a.sex || p.sex)}</select></label>
      <label class="field">Height (cm)<input class="inp" type="number" inputmode="numeric" name="heightCm" min="100" max="250" required value="${val('heightCm', p.heightCm || '')}"></label>
      <label class="field">Weight (kg)<input class="inp" type="number" inputmode="decimal" name="weightKg" min="20" max="400" step="0.1" required value="${val('weightKg')}"></label>
      <label class="field">How long have you trained?<select class="inp" name="years" required><option value="">Choose</option>${opt(YEARS, a.years)}</select></label>
      <fieldset class="field tdays"><legend>Which days do you want to train?</legend><div class="tdrow">${WEEKDAYS.map((w, i) => `<label class="tdc"><input type="checkbox" name="td" value="${i + 1}" ${(a.trainDays || []).includes(i + 1) ? 'checked' : ''}><span>${w}</span></label>`).join('')}</div><small class="note">Tick as many as you like. Coach Breeze builds your plan around them.</small></fieldset>
      <label class="field">Time for a session<select class="inp" name="mins"><option value="">Choose</option>${[30, 45, 60, 75, 90].map((m) => `<option value="${m}" ${+a.mins === m ? 'selected' : ''}>${m} min</option>`).join('')}</select></label>
      <label class="field">Where will you train?<select class="inp" name="where" required><option value="">Choose</option>${opt(WHERE, a.where)}</select></label>
    </div>
    <div class="minor set" hidden>
      <p><b>Under 18?</b> Your parent or guardian must agree. Coach Breeze will WhatsApp them to confirm before your program starts.</p>
      <div class="xadd">
        <label class="field">Parent or guardian's full name<input class="inp" name="guardian" maxlength="80" autocomplete="off" value="${val('guardian')}"></label>
        <label class="field">Their WhatsApp number<input class="inp" name="guardianPhone" type="tel" inputmode="tel" maxlength="20" placeholder="e.g. 082 123 4567" value="${esc(a.guardianPhone ? phoneShow(a.guardianPhone) : '')}"></label>
      </div>
      <label class="check"><input type="checkbox" name="guardianOk" ${a.guardianOk ? 'checked' : ''}> My parent or guardian agrees to me signing up for Apex Coaching, and to the terms.</label>
    </div>
    <p class="err young" hidden>You must be ${MIN_AGE} or older to sign up for Apex Coaching.</p>
    <label class="field">Kit you have at home (if you train at home)<textarea class="inp" name="kit" maxlength="400" placeholder="e.g. Dumbbells 2 to 12 kg, bench, bands, mat">${val('kit')}</textarea></label>
    <fieldset class="health"><legend>Health check: answer each one</legend>
      ${HEALTH.map((q, i) => `<div class="hq"><span>${i + 1}. ${esc(q)}</span><span class="yn"><label><input type="radio" name="h${i}" value="no" required ${a.health?.[i] === 'no' ? 'checked' : ''}> No</label><label><input type="radio" name="h${i}" value="yes" ${a.health?.[i] === 'yes' ? 'checked' : ''}> Yes</label></span></div>`).join('')}
      <p class="note">If you answer yes to any of these, please see your doctor before you start and tell your coach what they say.</p>
    </fieldset>
    <label class="field">Injuries, or anything that hurts<textarea class="inp" name="injuries" maxlength="600" placeholder="e.g. Left knee aches on stairs. Write None if nothing.">${val('injuries')}</textarea></label>
    <label class="field">Medical: conditions, medicine, pregnancy, anything your coach should know<textarea class="inp" name="medical" maxlength="600" placeholder="Write None if nothing.">${val('medical')}</textarea></label>
    <label class="field">Moves or training you like or don't like (optional)<textarea class="inp" name="likes" maxlength="400">${val('likes')}</textarea></label>
    <label class="field">When would you like to start? (optional)<input class="inp" type="date" name="start" value="${val('start')}" min="${today()}"></label>`;
}
const formAnswers = (f) => { const fd = new FormData(f), d = Object.fromEntries(fd); d.trainDays = fd.getAll('td').map(Number); d.days = d.trainDays.length; delete d.td; d.length = d.package === 'once6' ? d.len_once6 : d.package === 'full' ? d.len_full : d.package ? 2 : ''; delete d.len_once6; delete d.len_full; d.guardianOk = !!f.elements.guardianOk?.checked; d.health = HEALTH.map((_, i) => d['h' + i] || ''); for (let i = 0; i < HEALTH.length; i++) delete d['h' + i]; return d; };
function bindIntake(box, done) { // box: where the form is (the waiting screen and My profile can both have one)
  const f = box.querySelector('form.qform'); if (!f) return; const qErr = f.querySelector('.qerr'); bindPkg(f);
  f.onsubmit = async (e) => {
    e.preventDefault(); qErr.textContent = '';
    try { const r = await call('POST', '/api/intake', formAnswers(f)); S.intake = r.intake; S.body = { ...S.body, ...r.body }; saveCache(); fillBodyForm(); done(); }
    catch (err) { qErr.textContent = err.message || 'Could not save. Check your connection.'; }
  };
}
function answersList(a) {
  if (!a) return '';
  const rows = [['Package', pkgLine(a.package, a.length)], ['WhatsApp', phoneShow(a.phone)], ['Parent or guardian', a.guardian ? `${a.guardian} (${phoneShow(a.guardianPhone)})` : ''], ['Shared by', a.from || ''], ['Goal', `${a.goal}${a.goalMore ? `: ${a.goalMore}` : ''}`], ['Date of birth', a.dob ? long(a.dob) : ''], ['Sex', a.sex === 'male' ? 'Male' : a.sex === 'female' ? 'Female' : ''], ['Height', a.heightCm ? `${a.heightCm} cm` : ''], ['Weight', a.weightKg ? `${a.weightKg} kg` : ''],
    ['Training', YEARS[a.years] || ''], a.trainDays?.length ? ['Training days', `${a.trainDays.map((x) => WEEKDAYS[x - 1]).join(', ')} (${a.trainDays.length} a week)`] : ['Days a week', a.days || ''], ['Session', a.mins ? `${a.mins} min` : ''], ['Where', WHERE[a.where] || ''], ['Home kit', a.kit], ['Injuries', a.injuries], ['Medical', a.medical], ['Likes / dislikes', a.likes], ['Start', a.start ? long(a.start) : '']];
  const yes = healthYes(a);
  const hx = a.health ? (yes.length ? `<div class="flag bad"><b>Health check: ${yes.length} yes</b><ul>${yes.map((q) => `<li>${esc(q)}</li>`).join('')}</ul>Ask for a doctor's go-ahead before they start.</div>` : '<p class="flag good">Health check: no to every question.</p>') : '';
  return hx + `<ul class="info answers">${rows.filter(([, v]) => v).map(([k, v]) => `<li><span>${esc(k)}</span><span>${esc(String(v))}</span></li>`).join('')}</ul><p class="note">Answered on ${esc(long(a.at.slice(0, 10)))}.</p>`;
}
function renderNoPlan() {
  const box = $('noplanBox'), a = S.intake;
  if (S.readOnly) { box.innerHTML = `<div class="nop"><h2>${esc(firstName(S.who.name))} has no plan yet</h2>${a ? `<p class="note">Their answers are in: send them to Claude to build the plan.</p>${answersList(a)}` : '<p class="note">They have not answered the questions yet.</p>'}</div>`; return; }
  if (!a) { box.innerHTML = `<div class="nop"><h2>A few questions first</h2><p class="note">Your coach builds your personal plan from these answers. It takes about 5 minutes.</p></div>${intakeForm()}`; bindIntake(box, renderNoPlan); return; }
  const breeze = (k) => esc(waTo(coachPhone, ASK[k]({ name: me?.name || S.who?.name || '', pkg: a.package, len: a.length })));
  box.innerHTML = `<div class="nop"><h2>Your plan is on its way</h2><p class="note">${a.via === 'signup' ? 'Thanks for signing up! Coach Breeze WhatsApps you a welcome with your package, the total and his banking details.' : 'Thanks for answering your questions! Tap <b>Ask for the banking details</b> to tell Coach Breeze which package you would like.'} Once payment is made, your program takes about 7 days to be ready, and it appears here as soon as it's ready.</p>
    <div class="acts breeze">${a.via === 'signup' ? `<a class="btn wa" href="${breeze('paid')}" target="_blank" rel="noopener">💬 I've paid</a><a class="btn ghost wa" href="${breeze('hello')}" target="_blank" rel="noopener">💬 Message Breeze</a>` : `<a class="btn wa" href="${breeze('bank')}" target="_blank" rel="noopener">💬 Ask for the banking details</a><a class="btn ghost wa" href="${breeze('paid')}" target="_blank" rel="noopener">💬 I've paid</a>`}</div>
    <p class="note">WhatsApp opens with a message to Coach Breeze, ready to send.</p></div>
    ${healthYes(a).length ? '<div class="flag bad"><b>Please see your doctor before you start.</b> You answered yes to a health question. Tell your coach what your doctor says.</div>' : ''}
    ${a.phone ? '' : '<div class="flag bad"><b>Add your WhatsApp number</b> so Coach Breeze can reply to you: it\'s the first box in My answers below.</div>'}
    <details class="set"${a.phone ? '' : ' open'}><summary><b>My answers</b> (change them if something changes)</summary>${answersList(a)}${intakeForm(a)}</details>`;
  bindIntake(box, renderNoPlan);
}
function showMyData() {
  renderPauses();
  const ia = $('myAnswers'); if (ia) { ia.hidden = !S.intake; if (S.intake) { ia.innerHTML = `<h3>My answers</h3><p class="note">What you told your coach when you started.</p>${S.intake.phone ? '' : '<div class="flag bad"><b>Add your WhatsApp number</b> so Coach Breeze can reply to you: tap Change my answers.</div>'}${answersList(S.intake)}<details${S.intake.phone ? '' : ' open'}><summary class="linkish">Change my answers</summary>${intakeForm(S.intake)}</details>`; bindIntake(ia, () => { showMyData(); if (!S.plan) renderNoPlan(); }); } }
  const c = S.consent, coachMe = me?.role === 'coach';
  $('termsState').textContent = c?.at && c.version >= 2 ? `You agreed to these terms on ${long(c.at.slice(0, 10))}.` : '';
  $('consentState').textContent = c?.at ? `You agreed to this on ${long(c.at.slice(0, 10))}.` : '';
  $('delAsk').hidden = coachMe; $('delState').hidden = coachMe; // the coach account can't be deleted: the one thing left out of his profile
  $('delState').textContent = c?.deleteAsked ? `You asked for your account to be deleted on ${long(c.deleteAsked.slice(0, 10))}. Your coach will delete it and everything in it.` : 'Asking to delete also takes back your permission. Your coach then deletes your account and everything in it.';
  $('delAsk').textContent = c?.deleteAsked ? 'Cancel my request' : 'Ask to delete my account';
}
$('delAsk').onclick = async () => {
  const asked = !!S.consent?.deleteAsked;
  if (!asked && !confirm('Ask your coach to delete your account and everything in it? Download your data first if you want a copy.')) return;
  try { const { consent } = await call('POST', '/api/delete-request', asked ? { cancel: true } : {}); S.consent = consent; saveCache(); showMyData(); } catch (err) { alert(err.message); }
};
function openApp() {
  memo = new Map(); T = S.plan ? timeline() : null;
  show('app');
  showWho();
  $('t-clients').hidden = $('t-manage').hidden = me?.role !== 'coach';
  refreshPending();
  $('signedAs').textContent = `Logged in as ${me.username}.`;
  $('pMsg').href = waTo(coachPhone, ASK.hello({ name: me.name }));
  $('nName').value = me.name;
  fillBodyForm(); showMyData();
  $('nHelp').textContent = 'The name the app shows for you. Your coach sees it too.';
  if (S.plan) sel = { n: T.cur, date: T.dateOf[T.cur] }, weekRef = mondayOf(T.dateOf[T.cur]), monthRef = T.dateOf[T.cur].slice(0, 7);
  saveCache();
  refresh(true);
}

// ---------- view state ----------
let sel = { n: null, date: today() }, weekRef = mondayOf(today()), monthRef = today().slice(0, 7);
const VIEWS = ['home', 'week', 'month', 'year', 'activity', 'progress', 'library', 'clients', 'manage', 'edit', 'profile', 'install', 'help', 'terms', 'privacy'];
const PLAN_VIEWS = ['home', 'week', 'month', 'year', 'activity', 'progress'];
const view = () => { const h = location.hash.slice(1) === 'settings' ? 'profile' : location.hash.slice(1); return VIEWS.includes(h) && ((h !== 'clients' && h !== 'manage' && h !== 'edit') || me?.role === 'coach') && (h !== 'edit' || ED) ? h : 'home'; };
const entryOn = (d) => T.byDate[d] || [];
const stateLabel = (e) => ({ done: '✓ Done', skipped: '⏭ Skipped', moved: '📋 Moved here', current: 'Up next' }[e.status] || '🔒');

// ---------- header ----------
function renderHeader() {
  const owner = S.readOnly ? `${firstName(S.who.name)}'s` : 'My';
  if (!S.plan) {
    $('title').textContent = S.readOnly ? `${firstName(S.who.name)}'s plan` : `Hi ${firstName(me.name)}`;
    $('sub').textContent = S.readOnly ? 'No plan loaded yet.' : 'Your personal plan is being built.';
    $('nums').innerHTML = ''; $('today').innerHTML = '<p class="when">Up next</p><h2>Your plan is on its way</h2><p>Your coach is building it.</p>';
    return;
  }
  const cur = T.cur, w = workout(cur), rec = S.w[cur];
  $('title').textContent = S.plan.title ? `${owner} plan` : `${owner} training plan`;
  $('sub').textContent = `${S.plan.title ? `${S.plan.title}. ` : ''}${w.phase.name} block ${w.block + 1}, cycle ${w.inBlock + 1} of ${w.cycles}${w.deload ? ' (deload)' : ''}.`;
  const wk = doneList().filter((x) => x.date >= mondayOf(today())).length;
  $('nums').innerHTML = `<div><b>${doneList().length}</b>workouts done</div><div><b>${wk}</b>this week</div><div><b>${w.cycle + 1}</b>cycle</div>`;
  const ticked = w.list.filter((_, i) => rec?.items?.[i]?.done).length;
  const t = today(), when = T.dateOf[cur] === t ? 'Today' : T.dateOf[cur] > t ? short(T.dateOf[cur]) : 'Waiting for you';
  $('today').innerHTML = `<p class="when">Up next · ${esc(when)}${where(w.type) ? ` · ${esc(where(w.type))}` : ''}</p>
    ${payPaused() ? `<p class="pausebar">⏸️ <b>Your program is paused: your monthly payment is more than 7 days late.</b> It carries on as soon as Coach Breeze has your payment. <a href="${esc(waTo(coachPhone, ASK.paid({ name: me?.name || '', pkg: S.intake?.package, len: S.intake?.length })))}" target="_blank" rel="noopener">💬 I've paid</a></p>` : pauseOn(t) ? `<p class="pausebar">⏸️ Paused until ${esc(long(pauseOn(t).to))} (${esc(REASON[pauseOn(t).reason].toLowerCase())}). Your plan waits. You can still train if you feel up to it.${S.readOnly ? '' : ` <button type="button" class="linkish" data-pend="${pauseOn(t).id}">End the pause now</button>`}</p>` : myPay() ? `<p class="duebar">💳 <b>${esc(payHead(myPay()))}</b> ${paidLink()}</p>` : ''}
    <h2>${esc(w.type.name)}${w.extra ? `: ${esc(w.extra.title)}` : ''}</h2>
    <span class="chip" style="background:${esc(w.type.c)};color:${esc(w.type.t)}">${esc(w.deload ? 'Deload: lighter' : String(w.type.focus || '').split('.')[0])}</span>
    <p class="sum">${esc(summaryLine(w))}</p>
    ${w.list.length && ticked ? `<div class="prog" aria-hidden="true"><i style="width:${(ticked / w.list.length) * 100}%"></i></div><p class="when">${ticked} of ${w.list.length} exercises done</p>` : ''}
    ${movedOpen().map((x) => `<p class="pausebar">📋 Test day moved to ${esc(long(x.moved.to))} (${esc(skipWhy(x.moved))}). ${canLog(x.n) ? (x.moved.to <= t ? 'It is due: do it today.' : 'You can also do it sooner.') : x.moved.to <= t ? 'It is due: book it with Coach Breeze.' : 'Coach Breeze can also do it with you sooner.'} <button type="button" class="linkish" data-n="${x.n}">Open the test day</button></p>`).join('')}
    ${!S.readOnly && !canLog(cur) ? '<p class="when">📋 Coach Breeze fills in your test day with you.</p>' : ''}
    <button type="button" class="btn" id="openCur">${S.readOnly ? (canLog(cur) ? (ticked ? 'Carry on with their test day' : 'Fill in their test day') : 'Look at this workout') : !canLog(cur) ? 'Look at your test day' : ticked ? 'Carry on with this workout' : 'Start this workout'}</button>`;
  $('openCur').onclick = () => { revealed.add(cur); selectN(cur, true); };
}

// ---------- my dashboard: where the app opens. The next workout is in the header above it ----------
// the flags: new clients waiting for their welcome, under 18s waiting for their parent (a number on the Clients tab, a note on the coach's dashboard)
let waiting = { newClients: 0, guardians: 0, payDue: 0, payLate: 0, plans: 0, plansLate: 0 }; // what is waiting for the coach
function showPending() {
  const n = (waiting.newClients || 0) + (waiting.guardians || 0) + (waiting.payLate || 0) + (waiting.payDue || 0) + (waiting.plans || 0), b = $('cBadge'); if (b) { b.textContent = n; b.hidden = !n; }
  const box = $('pendNote'); if (!box) return;
  const pl = (k, one, many = `${one}s`) => `${waiting[k]} ${waiting[k] === 1 ? one : many}`;
  const soon = (waiting.plans || 0) - (waiting.plansLate || 0);
  const bits = [waiting.plansLate && `<b>${pl('plansLate', 'plan')} overdue</b>`, waiting.payLate && `<b>${pl('payLate', 'payment')} late</b>`, waiting.newClients && `<b>${pl('newClients', 'new client')}</b> (send the welcome)`, waiting.guardians && `<b>${waiting.guardians} under 18</b> (parent to confirm)`, waiting.payDue && `<b>${pl('payDue', 'payment')} due</b>`, soon > 0 && `<b>${soon} plan${soon === 1 ? '' : 's'} to build</b>`].filter(Boolean);
  box.innerHTML = bits.length ? `<a class="set newnote" href="#clients">🆕 ${bits.length > 1 ? `${bits.slice(0, -1).join(', ')} and ${bits[bits.length - 1]}` : bits[0]}: open Clients ›</a>` : '';
}
async function refreshPending() { if (me?.role !== 'coach' || !navigator.onLine) return; try { waiting = await call('GET', '/api/coach/pending'); showPending(); } catch { /* try again later */ } }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refreshPending(); });
setInterval(refreshPending, 5 * 60e3);
// Tests and assessments (the coach's view of a client): the test day to fill in and submit, and every one done, to edit
function testsCard() {
  if (!S.readOnly || me?.role !== 'coach' || !S.plan) return '';
  const who = firstName(S.who.name), cur = T.cur, b = myBody();
  const bfOf = (x) => { const i = workout(x.n).list.findIndex((e) => e.test === 'skin'), it = S.w[x.n]?.items?.[i], r = i >= 0 && it?.sf ? bodyFat(it.sf, ageOn(b.profile.dob, x.date), b.profile.sex) : null; return r ? r.pct : null; };
  const res = (x) => { const bf = bfOf(x); return [...TEST_LIFTS.filter(([k]) => x[k]).map(([k, l]) => `${l} ${v1(x[k].e1)} kg`), x.pullup ? `Pull-ups ${x.pullup}` : '', x.vo2 ? `VO2max ${v1(x.vo2)}` : '', bf ? `Body fat ${v1(bf)}%` : ''].filter(Boolean).join(' · ') || 'No results filled in'; };
  const open = [...(isTestN(cur) ? [cur] : []), ...movedOpen().map((x) => x.n)], started = (n) => !!(S.w[n]?.warm || (S.w[n]?.items || []).some((i) => i?.done));
  let next = null; if (!open.length) for (let n = cur, end = planWorkouts(S.plan); n < end; n++) if (isTestN(n)) { next = n; break; } // within this plan
  const done = testData().reverse();
  return `<div class="set testscard" id="testsCard"><h3>Tests and assessments</h3>
    <p class="note">Test days are yours to fill in with ${esc(who)}: body fat, the three big lifts, pull-ups and VO2max. Submit it to unlock their next workout. You can edit the results later.</p>
    <ul class="tlist">${open.map((n) => `<li class="now"><span><b>Test day up next</b><small>${esc(S.w[n]?.moved ? `Moved to ${long(S.w[n].moved.to)}` : T.dateOf[n] ? long(T.dateOf[n]) : '')}</small></span><button type="button" class="btn" data-opentest="${n}">📋 ${started(n) ? 'Carry on' : 'Fill in'}</button></li>`).join('')}
    ${next != null ? `<li><span><b>Next test day</b><small>${esc(T.dateOf[next] ? long(T.dateOf[next]) : '')}: it opens once ${esc(who)} gets there</small></span></li>` : ''}
    ${done.map((x) => `<li><span><b>${esc(long(x.date))}</b><small>${esc(res(x))}</small></span><button type="button" class="btn ghost" data-edittest="${x.n}">✏️ Edit</button></li>`).join('')}</ul>
    ${done.length ? '' : '<p class="note">No tests submitted yet.</p>'}</div>`;
}
document.addEventListener('click', (e) => {
  const o = e.target.closest('[data-opentest],[data-edittest],[data-backtests]'); if (!o || !S.readOnly) return;
  if (o.dataset.backtests != null) { location.hash = 'home'; refresh(true); $('testsCard')?.scrollIntoView({ block: 'start' }); return; }
  const n = +(o.dataset.opentest ?? o.dataset.edittest);
  if (o.dataset.edittest != null) fixes.add(n);
  revealed.add(n); selectN(n, true);
});
function renderHome() {
  const t = today(), mon = mondayOf(t), b = S.body || EMPTY_BODY, ws = b.weights || [], R = report(0);
  $('homeTitle').textContent = S.readOnly ? `${firstName(S.who.name)}'s dashboard` : 'My dashboard';
  const payNote = payPaused() ? `<p class="pausebar">⏸️ <b>Your program is paused: your monthly payment is more than 7 days late.</b> It carries on as soon as Coach Breeze has your payment. <a href="${esc(waTo(coachPhone, ASK.paid({ name: me?.name || '', pkg: S.intake?.package, len: S.intake?.length })))}" target="_blank" rel="noopener">💬 I've paid</a></p>` : '';
  // a monthly payment that is due (from 3 days before) or late: shown until Coach Breeze ticks it paid (the coach's decision: only when it's due)
  const pay = myPay();
  const dueNote = pay ? `<div class="set paynote"><p>💳 <b>${esc(payHead(pay))}</b>${pay.late > 0 ? pay.status === 'late' ? ' Please pay as soon as you can: the terms allow 7 days, then your program pauses.' : ` Please pay by ${esc(dLong(addDays(pay.due, 7)))}, so your program doesn't pause.` : ''}</p>
    <p class="note">Use the banking details Coach Breeze sent you, with the reference "Apex - ${esc(me?.name || '')}". Then send him your proof of payment.</p>
    ${paidLink('btn')}</div>` : '';
  const coachNote = S.readOnly ? '' : payNote ? payNote : dueNote ? dueNote : S.intake && !S.intake.phone ? '<a class="set newnote" href="#profile">📱 <b>Add your WhatsApp number</b> so Coach Breeze can reply to you: My profile, My answers ›</a>' : '';
  const all = doneList(), weekDays = new Set(all.filter((x) => x.date >= mon && x.date <= t).map((x) => x.date)).size;
  const total = planWorkouts(S.plan), left = Math.max(0, total - T.cur);
  const end = T.dateOf[total - 1] || (left ? addDays(T.dateOf[T.cur], left - 1) : all.at(-1)?.date);
  const start = S.plan.start || all[0]?.date;
  const acts = (b.activities || []).filter((x) => x.date >= mon && x.date <= t).length;
  const last = ws.at(-1), first = ws[0];
  const dayDot = (d) => {
    const es = entryOn(d), e = es.find((x) => x.status === 'done') || es.find((x) => x.status === 'moved') || es[0], pz = pauseOn(d);
    const w = e ? workout(e.n) : null;
    const st = e?.status === 'done' ? 'done' : e?.status === 'skipped' ? 'skip' : e?.status === 'moved' ? 'next' : pz ? 'pause' : e?.status === 'current' ? 'next' : d < t ? (start && d >= start ? 'miss' : 'none') : e ? 'plan' : 'none';
    const mark = { done: '✓', skip: '⏭', pause: '⏸', next: '●', miss: '–', plan: '', none: '' }[st];
    const what = st === 'pause' ? `Paused: ${REASON[pz.reason]}` : w ? `${w.type.name}${{ done: ' (done)', skipped: ' (skipped)', moved: ' (moved here)', current: ' (up next)' }[e.status] || ''}` : d < t ? 'No workout done' : 'Nothing planned';
    return `<button type="button" class="hday ${st}${d === t ? ' today' : ''}" data-hday="${d}" style="--c:${esc(w?.type.c || 'var(--line)')}" title="${esc(`${fmt(d, { weekday: 'long', day: 'numeric', month: 'short' })}: ${what}`)}" aria-label="${esc(`${fmt(d, { weekday: 'long', day: 'numeric', month: 'short' })}: ${what}`)}"><small>${esc(fmt(d, { weekday: 'short' }).slice(0, 2))}</small><i>${mark}</i></button>`;
  };
  const soon = start && start > t, wk = soon ? mondayOf(start) : mon; // before the plan starts: its first week
  $('homeBox').innerHTML = `${coachNote}${testsCard()}
    <div class="set hweek"><h3>${soon ? `Your first week: from ${esc(fmt(start, { weekday: 'short', day: 'numeric', month: 'short' }))}` : 'This week'}</h3><div class="hdays">${[...Array(7)].map((_, i) => dayDot(addDays(wk, i))).join('')}</div>
      <p class="meta">✓ done · ● up next · ⏭ skipped · – missed · ⏸ paused. Tap a day to see it.</p></div>
    <div class="stats">
      <div><b>${weekDays}</b><span>Workout day${weekDays === 1 ? '' : 's'} this week${acts ? ` · plus ${acts} activit${acts === 1 ? 'y' : 'ies'}` : ''}</span></div>
      <div><b>${R.cur}</b><span>Day streak · best ${R.best}</span></div>
      <div><b>${all.length}</b><span>Workouts done in total</span></div>
      <div><b>${last ? esc(kgTxt(last.kg)) : '–'}</b><span>${last ? `Latest weigh-in (${esc(dm(last.date))})${ws.length > 1 ? `<br>${esc(signed(last.kg - first.kg, ' kg'))} since ${esc(dm(first.date))}` : ''}` : S.readOnly ? 'No weigh-ins yet' : 'No weigh-ins yet: log one on Progress'}</span></div>
    </div>
    <div class="set"><h3>${S.readOnly ? 'Their plan' : 'My plan'}</h3><ul class="info">
      <li><span>${soon ? 'Starts' : 'Started'}</span><span>${start ? esc(long(start)) : 'Not started yet'}</span></li>
      <li><span>Ends</span><span>${end ? esc(long(end)) : '–'}</span></li>
      <li><span>Workouts left</span><span>${left ? `${left} of ${total}` : 'Plan finished'}</span></li>
    </ul><p class="note">The end date assumes one workout a day from ${soon ? 'the start' : 'today'}. It moves if you miss a day or pause.</p></div>
    <div class="qlinks">
      <a class="btn ghost" href="#week">This week</a><a class="btn ghost" href="#progress">Progress</a><a class="btn ghost" href="#activity">${S.readOnly ? 'Activity' : 'My activity'}</a><a class="btn ghost" href="#library">Exercises</a>${S.readOnly ? '' : `<a class="btn ghost wa" href="${esc(waTo(coachPhone, ASK.consult({ name: me.name, pkg: S.intake?.package })))}" target="_blank" rel="noopener">📅 Book a consultation</a><a class="btn ghost wa" href="${esc(waTo(coachPhone, ASK.hello({ name: me.name })))}" target="_blank" rel="noopener">💬 Message Breeze</a><a class="btn ghost wa" href="${esc(waTo(null, SHARE.friend({ url: location.origin, name: me.name })))}" target="_blank" rel="noopener">💬 Share with a friend</a>`}
    </div>`;
  showPending();
  for (const x of $('homeBox').querySelectorAll('[data-hday]')) x.onclick = () => {
    const e = entryOn(x.dataset.hday)[0];
    if (e) return selectN(e.n, true);
    sel = { n: null, date: x.dataset.hday }; weekRef = mondayOf(x.dataset.hday); location.hash = 'week'; refresh(true);
  };
}

// ---------- week, month, year ----------
function renderWeek() {
  const t = today(), days = [...Array(7)].map((_, i) => addDays(weekRef, i));
  $('weekTitle').textContent = weekRef === mondayOf(t) ? 'This week' : `Week of ${fmt(weekRef, { day: 'numeric', month: 'short', year: 'numeric' })}`;
  $('weekList').innerHTML = days.map((d) => {
    const es = entryOn(d);
    if (!es.length) {
      const pz = pauseOn(d), txt = pz ? `⏸️ Paused: ${REASON[pz.reason]}` : d < (S.plan.start || t) ? 'Before the plan starts' : d > t ? 'Nothing planned' : 'No workout done';
      return `<button type="button" class="wrow${d === t ? ' today' : ''}" data-date="${d}" style="--c:var(--line)"><span class="d">${esc(fmt(d, { weekday: 'long' }))}<small>${esc(fmt(d, { day: 'numeric', month: 'short' }))}</small></span><span class="t">${esc(txt)}<small>${pz?.note ? esc(pz.note) : ''}</small></span><span></span></button>`;
    }
    return es.map((e) => {
      const w = workout(e.n);
      return `<button type="button" class="wrow${sel.n === e.n ? ' sel' : ''}${d === t ? ' today' : ''}" data-n="${e.n}" style="--c:${esc(w.type.c)}">
        <span class="d">${esc(fmt(d, { weekday: 'long' }))}<small>${esc(fmt(d, { day: 'numeric', month: 'short' }))}</small></span>
        <span class="t">${esc(w.type.name)}${w.extra ? `: ${esc(w.extra.title)}` : ''}<small>${esc(w.deload ? 'Deload' : w.phase.name)}${where(w.type) ? ` · ${esc(where(w.type))}` : ''}</small></span>
        <span class="ok ${e.status === 'done' ? 'done' : e.status === 'current' || e.status === 'moved' ? 'next' : e.status === 'skipped' ? 'skip' : 'lock'}">${stateLabel(e)}</span></button>`;
    }).join('');
  }).join('');
}
function renderMonth() {
  const t = today(), [y, m] = monthRef.split('-').map(Number);
  $('monthTitle').textContent = new Intl.DateTimeFormat('en-ZA', { month: 'long', year: 'numeric' }).format(new Date(y, m - 1, 1));
  const start = mondayOf(`${monthRef}-01`), last = iso(new Date(y, m, 0));
  let cells = 0; while (addDays(start, cells) <= last || cells % 7) cells++;
  const heads = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => `<div class="hd">${d}</div>`).join('');
  $('cal').innerHTML = heads + [...Array(cells)].map((_, i) => {
    const d = addDays(start, i), es = entryOn(d), e = es[0], w = e ? workout(e.n) : null;
    const cls = ['cell', d.slice(0, 7) !== monthRef && 'out', d === t && 'today', e && sel.n === e.n && 'sel', w?.deload && 'deload'].filter(Boolean).join(' ');
    const more = es.length > 1 ? ` +${es.length - 1}` : '';
    return `<button type="button" class="${cls}" ${e ? `data-n="${e.n}"` : `data-date="${d}"`} aria-label="${esc(long(d))}: ${esc(w ? `${w.type.name}, ${stateLabel(e)}` : 'no workout')}">
      <span class="n"><span>${parse(d).getDate()}</span><span class="tick">${es.some((x) => x.status === 'done') ? '✓' : es.some((x) => x.status === 'skipped') ? '⏭' : ''}</span></span>
      ${w ? `<span class="lab${e.status === 'planned' ? ' plan' : ''}" style="background:${esc(w.type.c)};color:${esc(w.type.t)}"><span class="lg">${esc(w.type.name)}${more}</span><span class="sm">${esc(w.type.tiny || w.type.name)}</span></span>` : pauseOn(d) ? `<span class="paused" title="Paused: ${esc(REASON[pauseOn(d).reason])}">Paused</span>` : d >= (S.plan.start || t) && d < t ? '<span class="miss">Missed</span>' : ''}</button>`;
  }).join('');
}
function renderYear() {
  const cur = T.cur, B = blockLength(S.plan), start = S.plan.start || today(), len = S.plan.days.length;
  $('yearNote').textContent = `Each block is ${cyclesPerBlock(S.plan)} cycles of ${len} days (about ${Math.round(B / 7)} weeks)${cyclesPerBlock(S.plan) > 1 ? ', ending with a lighter deload cycle' : ''}${S.plan.tests ? `. A test day comes after the rest day every ${testEvery(S.plan)} cycles (about ${Math.round((testEvery(S.plan) * len + 1) / 7)} weeks)` : ''}. Dates ahead move along if you miss days.`;
  const blocks = [...Array(12)].map((_, b) => { const a = blockStart(S.plan, b), z = a + blockLength(S.plan, b) - 1; return { b, from: T.dateOf[a], to: T.dateOf[z], P: phaseOf(S.plan, b), on: cur >= a && cur <= z }; }).filter((x) => x.from && x.from <= addDays(start, 364));
  $('blocks').innerHTML = blocks.map(({ b, from, to, P, on }) => `<div class="${on ? 'on' : ''}"><h3>Block ${b + 1}: ${esc(P.name)}</h3>
    <p class="when">${esc(fmt(from, { day: 'numeric', month: 'short' }))} to ${esc(fmt(to || from, { day: 'numeric', month: 'short' }))}</p><p>${P.C ? `Big lifts ${esc(P.C)}. ` : ''}${esc(P.text || '')}</p></div>`).join('');
  $('split').style.setProperty('--cols', Math.min(len, 8));
  $('split').innerHTML = S.plan.days.map((t, i) => `<div style="background:${esc(t.c)};color:${esc(t.t)}"><b>Day ${i + 1}</b>${esc(t.name)}${where(t) ? `<br><small>${esc(where(t))}</small>` : ''}</div>`).join('');
  const s = parse(start);
  $('yearList').innerHTML = [...Array(12)].map((_, k) => {
    const first = new Date(s.getFullYear(), s.getMonth() + k, 1), key = iso(first).slice(0, 7), dim = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    const cells = [...Array(dim)].map((__, i) => {
      const d = `${key}-${pad(i + 1)}`, e = entryOn(d)[0], w = e ? workout(e.n) : null;
      const cls = [e && e.status !== 'done' && 'plan', w?.deload && 'deload', d === today() && 'today'].filter(Boolean).join(' ');
      return `<button type="button" ${e ? `data-n="${e.n}"` : `data-date="${d}"`} class="${cls}" style="background:${w ? esc(w.type.c) : 'var(--soft)'}" aria-label="${esc(long(d))}: ${esc(w ? w.type.name : 'no workout')}" title="${esc(short(d))}: ${esc(w ? w.type.name : 'no workout')}"></button>`;
    }).join('');
    const mid = entryOn(`${key}-15`)[0];
    return `<div class="mrow"><h3>${esc(new Intl.DateTimeFormat('en-ZA', { month: 'long', year: 'numeric' }).format(first))}<small>${esc(mid ? workout(mid.n).phase.name : '')}</small></h3><div class="strip">${cells}</div></div>`;
  }).join('');
}

// ---------- one workout: log it in order ----------
const rec = (n) => S.w[n];
function blankRec(n) {
  const w = workout(n);
  return { n, date: today(), finished: false, warm: false, cool: false, time: '', note: '', items: w.list.map((e) => { const f = fieldsFor(e.target); return { done: false, time: '', sets: f.kind === 'time' || f.kind === 'vo2' || f.kind === 'skin' ? [] : [...Array(f.count)].map(() => ({ reps: '', kg: '' })) }; }) };
}
const filled = (v) => String(v ?? '').trim() !== '' && Number(v) > 0;
// the VO2max test: what they typed, filled out with their chosen test, latest weight and sex from their profile
function vo2Full(it) {
  const b = S.body || EMPTY_BODY, v = it?.vo2 || {};
  return { method: v.method || b.profile.vo2Method || '', kg: v.kg ?? b.weights.at(-1)?.kg ?? '', sex: v.sex || b.profile.sex || '', value: v.value ?? '', min: v.min ?? '', sec: v.sec ?? '', metres: v.metres ?? '' };
}
const v1 = (x) => Math.round(x * 10) / 10;
function itemComplete(e, it) {
  const f = fieldsFor(e.target);
  if (f.kind === 'vo2') return vo2max(vo2Full(it)) > 0;
  if (f.kind === 'skin') return SKINFOLD_SITES.every(([k]) => Number(it?.sf?.[k]) >= 2 && Number(it?.sf?.[k]) <= 80);
  if (f.kind === 'time') return filled(it?.time);
  return it?.sets?.length === f.count && it.sets.every((s) => filled(s.reps));
}
// what is still missing before an exercise can be ticked
function whyIncomplete(e, it) {
  const f = fieldsFor(e.target);
  if (f.kind === 'time') return 'Fill in the time to tick it';
  if (f.kind === 'skin') return 'Fill in all 7 sites (2 to 80 mm) to tick it';
  if (f.kind === 'vo2') {
    const v = vo2Full(it);
    if (!v.method) return 'Choose your test to tick it';
    if (v.method === 'watch') return 'Type in your VO2max to tick it';
    if (v.method === 'run') return 'Type in your distance to tick it';
    const miss = [!filled(v.min) && 'time', !filled(v.kg) && 'weight', !v.sex && 'sex'].filter(Boolean);
    return `Fill in your ${miss.join(' and ') || 'time'} to tick it`;
  }
  return 'Fill in every set to tick it';
}
function lastTime(name, before) {
  for (const x of doneList().reverse()) {
    if (x.n >= before) continue;
    const w = workout(x.n), i = w.list.findIndex((e) => e.name === name);
    if (i < 0 || !x.items?.[i]?.done) continue;
    const it = x.items[i], f = fieldsFor(w.list[i].target);
    if (f.kind === 'vo2') { const v = vo2max(it.vo2 || {}); return v ? `VO2max ${v1(v)}` : ''; }
    if (f.kind === 'skin') return `sum of the 7 sites ${v1(SKINFOLD_SITES.reduce((a, [k]) => a + Number(it.sf?.[k] || 0), 0))} mm`;
    if (f.kind === 'time') return `${it.time} min`;
    return (it.sets || []).map((s) => `${s.reps}${f.kind === 'sec' ? ' sec' : ''}${s.kg ? ` @ ${s.kg} kg` : ''}`).join(', ');
  }
  return '';
}
// ---------- exercise demos (public/demos: Coach Breeze's own drawings) ----------
// A plan's moves find their demo by name, or through plan.demos: { 'Plan move name': ['Library move', 'note'] }.
let demoLib = {};
fetch('demos/library.json').then((r) => r.json()).then((j) => {
  demoLib = j.moves || {};
  const typing = document.activeElement?.matches?.('input,textarea');
  if (S.plan && !typing && !$('s-app').hidden) renderDetail();
  if (view() === 'library' && me) renderLibrary();
}).catch(() => { /* offline before the first load: no demos */ });
function demoFor(name) {
  const m = S.plan?.demos?.[name], [key, note] = Array.isArray(m) ? m : [m || name, ''];
  const d = demoLib[key];
  return d ? { ...d, key, note } : null;
}
function demoBody(d) {
  return `<img src="${esc(d.image)}" alt="Demo: ${esc(d.key)}" loading="lazy">
    ${d.note ? `<p class="dnote">👉 ${esc(d.note)}</p>` : ''}
    <p><b>How:</b> ${esc(d.how)}</p>
    ${d.points?.length ? `<ul>${d.points.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
    ${d.muscles ? `<p class="note">Works: ${esc(d.muscles)}</p>` : ''}
    <p class="note">⚠️ The demos are drawings, so a few are not exactly right. Follow the written steps, and ask your coach if you are not sure.</p>`;
}
// ---------- the exercise library: every demo, grouped by body part, with a search ----------
const LIB_GROUPS = ['Chest', 'Back', 'Shoulders', 'Arms', 'Legs and glutes', 'Core', 'Full body and power', 'Cardio', 'Stretches and mobility'];
function libGroup(name, d) {
  const mus = String(d.muscles || '').toLowerCase(), first = mus.split(',')[0].trim();
  if (/stretch|mobility/.test(mus)) return 'Stretches and mobility';
  if (/treadmill|skillmill|bike|rower|skierg|sled|jumping jack|battle rope|high knees/i.test(name)) return 'Cardio';
  if (/^whole body/.test(first) || (first === 'legs' && /shoulders/.test(mus))) return 'Full body and power';
  if (/chest/.test(first)) return 'Chest';
  if (/^(back|lats|upper back|lower back|rear shoulders)/.test(first)) return 'Back';
  if (/shoulders/.test(first)) return 'Shoulders';
  if (/^(biceps|triceps|forearms)/.test(first)) return 'Arms';
  if (/^(abs|core|deep core|obliques|grip|serratus)/.test(first)) return 'Core';
  return 'Legs and glutes';
}
// Which body-part headings are open (kept while you move around the app).
const libOpen = new Set();
document.addEventListener('toggle', (e) => {
  const g = e.target.closest && e.target.matches('details.libgrp') && e.target.dataset.g;
  if (!g || $('libQ').value.trim()) return;
  if (e.target.open) libOpen.add(g); else libOpen.delete(g);
}, true);

function renderLibrary() {
  const q = $('libQ').value.trim().toLowerCase();
  const names = Object.keys(demoLib);
  if (!names.length) { $('libBox').innerHTML = `<p class="note">${navigator.onLine ? 'Loading the demos…' : 'The demos load once you are online.'}</p>`; return; }
  const hit = names.filter((n) => !q || `${n} ${demoLib[n].muscles || ''}`.toLowerCase().includes(q));
  if (!hit.length) { $('libBox').innerHTML = '<p class="note">No move matches that. Try another word.</p>'; return; }
  const by = {};
  for (const n of hit) (by[libGroup(n, demoLib[n])] ||= []).push(n);
  $('libBox').innerHTML = LIB_GROUPS.filter((g) => by[g]).map((g) => `<details class="set libgrp" data-g="${esc(g)}"${q || libOpen.has(g) ? ' open' : ''}><summary><span>${esc(g)}</span><span class="mut">${by[g].length} ${by[g].length === 1 ? 'move' : 'moves'}</span></summary>
    <ul class="wcl">${by[g].sort((a, b) => a.localeCompare(b)).map((n) => `<li class="hasdemo"><details class="demo mini"><summary><span>${esc(n)} <i>▶ demo</i></span><span>${esc(String(demoLib[n].muscles || '').split(',')[0])}</span></summary>${demoBody({ ...demoLib[n], key: n, note: '' })}</details></li>`).join('')}</ul></details>`).join('');
}
$('libQ').addEventListener('input', () => renderLibrary());
const demoBox = (name) => { const d = demoFor(name); return d ? `<details class="demo"><summary>▶ Show demo</summary>${demoBody(d)}</details>` : ''; };

// ---------- the short summary of a workout: what it works, how many exercises, about how long ----------
const revealed = new Set(); // workouts opened with "Show the workout"
const minsOf = (t) => { const m = String(t || '').match(/(\d+)\s*min/); return m ? +m[1] : 0; };
function workoutMinutes(w) {
  if (!w.list.length) return 0;
  const restMin = /2–3 min/.test(w.phase.rest || '') ? 3 : /60/.test(w.phase.rest || '') ? 1.75 : 2.25; // a set plus its rest
  let m = minsOf(w.warm?.mins) + minsOf(w.cool?.mins);
  for (const e of w.list) { const f = fieldsFor(e.target); m += f.kind === 'time' ? minsOf(e.target) : f.kind === 'vo2' ? 15 : f.kind === 'skin' ? 10 : f.kind === 'round' ? f.count * 4 : (e.test ? 10 : f.count * restMin); }
  return Math.max(10, Math.round(m / 5) * 5);
}
function summaryLine(w) {
  if (w.type.kind === 'rest') return 'Rest and recover. A walk or easy stretching if you want to move.';
  if (!w.list.length) return w.extra?.text || w.type.focus || '';
  const big = w.list.filter((e) => e.big).map((e) => e.name.split(',')[0]);
  const parts = [`${w.list.length} exercise${w.list.length > 1 ? 's' : ''}`, `about ${workoutMinutes(w)} min with warm-up and cool-down`];
  if (w.deload) parts.push('lighter: deload');
  return `${parts.join(' · ')}.${big.length ? ` Main lifts: ${big.join(' and ')}.` : ''}`;
}
const VO2_NAMES = { watch: 'Smartwatch reading', row: '2 km row on the rower', run: '12-minute run' };
function testGuide(e) {
  const G = TEST_GUIDE, L = G.lifts[e.test]; if (!L) return '';
  const steps = (t, list) => `<h4>${esc(t)}</h4><ol>${list.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>`;
  return `<details class="guide tguide"><summary>How to do this test</summary>
    ${steps(`${L[0]}: how to`, L[1])}
    ${e.test === 'pullup' ? '' : steps(...G.rm5) + steps(...G.rm1)}
    <p class="note">⚠️ ${esc(G.safety)}</p></details>`;
}
function skinFields(i, it, dis) {
  return `<div class="vo2"><details class="guide"><summary>Where to measure (guide)</summary><a href="/icons/skinfold-guide.webp" target="_blank" rel="noopener"><img src="/icons/skinfold-guide.webp" alt="Skinfold landmarks: chest, midaxillary, abdomen, suprailiac and thigh from the front; subscapular and triceps from the back." loading="lazy" width="2304" height="1728"></a></details>
    ${SKINFOLD_SITES.map(([k, label, how]) => `<div class="set1 one"><span>${esc(label)}<small class="how">${esc(how)}</small></span><input class="n" type="number" inputmode="decimal" min="2" max="80" step="0.5" placeholder="mm" aria-label="${esc(label)} skinfold in mm" data-i="${i}" data-sk="${k}" value="${esc(it?.sf?.[k] ?? '')}" ${dis}><span class="u">mm</span></div>`).join('')}
    <p class="est" id="est-${i}"></p></div>`;
}
function vo2Fields(i, it, dis) {
  const v = vo2Full(it), inp = (f, ph, unit, mode = 'decimal') => `<div class="set1 one"><span>${esc(ph)}</span><input class="n" type="number" inputmode="${mode}" min="0" step="any" aria-label="${esc(ph)}" data-i="${i}" data-v="${f}" value="${esc(v[f])}" ${dis}><span class="u">${unit}</span></div>`;
  const pick = `<label class="field">Your test<select class="inp" data-i="${i}" data-v="method" ${dis}><option value="">Choose your test</option>${Object.entries(VO2_NAMES).map(([k, t]) => `<option value="${k}" ${v.method === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>`;
  const how = { watch: 'Read the VO2max number on your watch today and type it in.', row: 'Row 2 km as fast as you can hold, then type in your time.', run: 'Run as far as you can in 12 minutes, on a track or treadmill, then type in the distance.' }[v.method] || 'Choose the test you will do. Keep the same one every time.';
  const rows = v.method === 'watch' ? inp('value', 'VO2max', 'ml/kg/min')
    : v.method === 'row' ? inp('min', 'Time', 'min', 'numeric') + inp('sec', 'and', 'sec', 'numeric') + inp('kg', 'Your weight', 'kg')
      + (v.sex ? '' : `<label class="field">Sex (for the rowing formula)<select class="inp" data-i="${i}" data-v="sex" ${dis}><option value="">Choose</option><option value="male">Male</option><option value="female">Female</option></select></label>`)
    : v.method === 'run' ? inp('metres', 'Distance', 'metres', 'numeric') : '';
  return `<div class="vo2">${pick}<p class="note">${how}</p>${rows}<p class="est" id="est-${i}"></p></div>`;
}
// a suggested weight for a move, from the latest test of the lift it relates to (plan.tests.relate, or the tested move itself)
function suggestion(e, w) {
  const t = S.plan?.tests; if (!t || e.test || fieldsFor(e.target).kind !== 'reps') return '';
  let rel = t.relate?.[e.name];
  if (!rel) { const k = TEST_LIFTS.map(([x]) => x).find((x) => TEST_MOVES[x][0] === e.name); if (k) rel = [k, 1, '']; }
  if (!rel) return '';
  const [k, ratio = 1, kind = ''] = rel, last = [...testData()].reverse().find((x) => x[k]);
  if (!last) return '';
  const sg = suggestKg(last[k].e1, e.target, { deload: w.deload, pair: kind === 'pair', ratio });
  if (!sg) return '';
  return `💡 Suggested weight: about ${sg.each ? `2 × ${sg.each} kg (each dumbbell)` : `${sg.kg} kg`}, from your ${TEST_LIFTS.find(([x]) => x === k)[1].toLowerCase()} test on ${dm(last.date)}. Adjust to how it feels.`;
}
// the live result under a test: the estimated 1-rep max, or the VO2max
function testEstimates() {
  if (sel.n == null) return;
  const w = workout(sel.n), r = rec(sel.n);
  w.list.forEach((e, i) => {
    const el = $(`est-${i}`); if (!el) return;
    const it = r?.items?.[i];
    if (e.test === 'vo2') { const v = vo2max(vo2Full(it)); el.textContent = v ? `Your VO2max: about ${v1(v)} ml/kg/min` : ''; return; }
    if (e.test === 'skin') { const b = myBody(), x = bodyFat(it?.sf, ageOn(b.profile.dob, today()), b.profile.sex); el.textContent = x ? `Body fat: about ${v1(x.pct)}%` : !b.profile.dob || !b.profile.sex ? 'Add your date of birth and sex in My profile to see the body fat %.' : ''; return; }
    const s0 = it?.sets?.[0], kg = Number(s0?.kg), reps = Number(s0?.reps);
    el.textContent = !(kg > 0 && reps > 0) ? '' : reps === 1 ? `Your 1-rep max: ${v1(kg)} kg` : `Estimated 1-rep max: about ${v1(e1rm(kg, reps))} kg${reps > 6 ? ' (more accurate with a heavier set of 3 to 5)' : ''}`;
  });
}

// test days are the coach's to fill in (the coach's decision): he fills in his own and, from their dashboard, his clients'; a client only looks
function isTestN(n) { return workout(n).type.kind === 'test'; }
function canLog(n) { return S.readOnly ? me?.role === 'coach' && isTestN(n) : !(isTestN(n) && me?.role !== 'coach'); }
const bookTest = () => `<a class="btn wa" href="${esc(waTo(coachPhone, ASK.testday({ name: me?.name || '' })))}" target="_blank" rel="noopener">💬 Book my test day</a>`;
function renderDetail() {
  const box = $('detail');
  if (!S.plan) { box.innerHTML = ''; box.hidden = true; return; }
  const t = today();
  if (sel.n == null) {
    const d = sel.date, start = S.plan.start || t;
    box.style.setProperty('--c', 'var(--line)');
    box.innerHTML = `<p class="meta">${esc(long(d))}</p><h2>${d < start ? 'Before the plan starts' : 'No workout done'}</h2><p class="meta">${d < start ? `The plan starts on ${esc(long(start))}.` : 'Nothing was finished on this day. The next workout waited.'}</p>`;
    return;
  }
  const n = sel.n, w = workout(n), cur = T.cur, r = rec(n);
  const status = r?.finished ? 'done' : isOpen(n) ? 'current' : 'locked';
  if (status === 'current' && payPaused()) { // the terms: after 7 days late, the program waits until the payment is in
    box.style.setProperty('--c', 'var(--line)');
    box.innerHTML = `<h2>Your program is paused</h2><p class="pausebar">Your monthly payment is more than 7 days late, so your next workout waits. It carries on as soon as Coach Breeze has your payment.</p><a class="btn wa" href="${esc(waTo(coachPhone, ASK.paid({ name: me?.name || '', pkg: S.intake?.package, len: S.intake?.length })))}" target="_blank" rel="noopener">💬 I've paid</a>`;
    return;
  }
  const date = T.dateOf[n];
  box.style.setProperty('--c', w.type.c);
  const fixing = status === 'done' && fixes.has(n); // a finished workout opens for changes only with "Fix a mistake"
  const editable = (status === 'current' || fixing) && canLog(n);
  const notes = { ...DEFAULT_NOTES, ...(S.plan.notes || {}) };
  const items = w.list.map((e, i) => {
    const it = r?.items?.[i], f = fieldsFor(e.target);
    const unlocked = editable && (i === 0 ? !w.warm || r?.warm : r?.items?.[i - 1]?.done);
    const dis = unlocked ? '' : 'disabled';
    const unit = f.kind === 'sec' ? 'sec' : f.kind === 'round' ? 'rounds' : 'reps';
    const fields = f.kind === 'vo2' ? vo2Fields(i, it, dis) : f.kind === 'skin' ? skinFields(i, it, dis) : f.kind === 'time'
      ? `<div class="set1 one"><span>Time</span><input class="n" type="number" inputmode="decimal" min="0" step="any" placeholder="minutes" aria-label="${esc(e.name)}: minutes" data-i="${i}" data-f="time" value="${esc(it?.time ?? '')}" ${dis}><span class="u">min</span></div>`
      : [...Array(f.count)].map((_, s) => `<div class="set1${f.kind === 'reps' && !f.noKg ? '' : ' one'}"><span>${f.count === 1 ? (e.test ? 'Your set' : 'Set 1') : `Set ${s + 1}`}</span>
          <input class="n" type="number" inputmode="numeric" min="0" placeholder="${unit}" aria-label="${esc(e.name)} set ${s + 1}: ${unit}" data-i="${i}" data-s="${s}" data-f="reps" value="${esc(it?.sets?.[s]?.reps ?? '')}" ${dis}><span class="u">${unit}</span>
          ${f.kind === 'reps' && !f.noKg ? `<input class="n" type="number" inputmode="decimal" min="0" step="any" placeholder="kg" aria-label="${esc(e.name)} set ${s + 1}: kg" data-i="${i}" data-s="${s}" data-f="kg" value="${esc(it?.sets?.[s]?.kg ?? '')}" ${dis}><span class="u">kg</span>` : ''}</div>`).join('');
    const prev = lastTime(e.name, n);
    const laterDone = r?.items?.[i + 1]?.done || (i === w.list.length - 1 && r?.cool);
    const hint = e.test === 'skin' ? 'Before the lifting, while your skin is dry. Calipers on the right side; take each site 2 or 3 times and type in the average. Saved to your body fat chart when you tick it.'
      : e.test === 'vo2' ? 'Do the VO2max test you chose in My profile. It goes last, when the lifting is done.'
      : e.test === 'pullup' ? `One set: as many strict reps as you can, from a full hang until your chin is over the bar.${e.note ? ` ${e.note}` : ''}`
      : e.test ? `Work up in lighter sets, then one heavy set of 3 to 5 clean reps (or a true 1-rep max, if you are experienced). Open the guide below.${e.note ? ` ${e.note}` : ''}`
      : e.big ? notes.big : e.range ? `🦵 ${e.range}` : e.pu ? notes.P : '';
    return `<div class="exi${it?.done ? ' done' : ''}${unlocked || r?.finished ? '' : ' locked'}" id="ex-${i}">
      <div class="exh"><span class="num">${it?.done ? '✓' : i + 1}</span><b>${esc(e.name)}${hint ? `<small>${esc(hint)}</small>` : ''}</b><span class="target">${esc(e.target)}</span></div>
      ${testGuide(e)}
      ${demoBox(e.move || e.name)}
      ${prev ? `<p class="last">Last time: ${esc(prev)}</p>` : ''}
      ${(() => { const sg = suggestion(e, w); return sg ? `<p class="last sug">${esc(sg)}</p>` : ''; })()}
      <div class="sets">${fields}</div>
      ${f.kind !== 'time' && f.kind !== 'vo2' && f.kind !== 'skin' && status === 'current' && !S.readOnly ? `<button type="button" class="linkish restbtn" data-rest="${i}">⏱️ Rest ${esc(fmtSec(restFor(e, w)))}</button>` : ''}
      ${e.test && e.test !== 'pullup' ? `<p class="est" id="est-${i}"></p>` : ''}
      <div class="tickrow"><label><input type="checkbox" data-tick="${i}" ${it?.done ? 'checked' : ''} ${!unlocked || r?.finished || laterDone ? 'disabled' : ''}> Done</label><span class="why" id="why-${i}"></span></div>
    </div>`;
  }).join('');
  const who = S.readOnly ? firstName(S.who.name) : 'you';
  const lockMsg = status === 'locked' ? `<p class="flag lock">🔒 Locked. ${S.readOnly ? `${esc(who)} finishes` : 'Finish'} ${esc(workout(cur).type.name)} (up next) first.${S.readOnly ? '' : ' You can look at this one, but not log it yet.'}</p>` : '';
  const doneMsg = status === 'done' && r.skipped ? `<p class="flag">⏭ Skipped on ${esc(long(r.date))}. Why: ${esc(skipWhy(r.skipped))}. ${S.readOnly ? '' : 'Your coach can see this.'}</p>`
    : status === 'done' ? `<p class="flag good">✓ ${w.type.kind === 'test' ? 'Submitted' : 'Finished'} on ${esc(long(r.date))}${r.time ? ` in ${esc(r.time)} min` : ''}.${r.editedAt ? ` Corrected on ${esc(long(r.editedAt))}.` : ''}</p>
    ${!canLog(n) || r.skipped ? '' : `<p class="fixrow"><button type="button" class="btn ghost" data-fix="${n}">${S.readOnly ? (fixing ? '✓ Done editing' : '✏️ Edit the results') : fixing ? '✓ Done fixing' : '✏️ Fix a mistake'}</button>${fixing ? ` <span class="note">${S.readOnly ? 'Change any number or note: it saves as you type. The test day stays submitted.' : 'Change any number or note: it saves as you type. The workout stays finished.'}</span>` : ''}</p>`}` : '';
  const training = w.type.kind !== 'rest';
  const flag = w.type.flag && S.plan.flags?.[w.type.flag];
  const open = revealed.has(n);
  const movedMsg = r?.moved && !r.finished ? `<p class="flag">📋 Moved to ${esc(long(r.moved.to))}. Why: ${esc(skipWhy(r.moved))}. ${S.readOnly ? `${esc(who)}'s other workouts carry on in order.` : canLog(n) ? 'Your other workouts carry on in order. Do this test on that day, or sooner.' : 'Your other workouts carry on in order. Coach Breeze does this test with you on that day, or sooner.'}</p>` : '';
  const testNote = !S.readOnly && !canLog(n) && !r?.finished ? `<div class="set testnote"><p>📋 <b>Coach Breeze fills in your test day with you.</b> ${status === 'current' ? 'Message him to book a time: your next workout unlocks once he has finished it.' : 'You can look at what gets tested.'}</p>${status === 'current' ? bookTest() : ''}</div>` : '';
  // can't do it today: skip it (with a reason), or move a test day to a later date
  const canSkip = status === 'current' && canLog(n) && w.type.kind !== 'rest';
  const reasonSel = `<label class="field">Why?<select class="inp" id="skWhy"><option value="">Choose</option>${Object.entries(SKIP).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
      <label class="field">${S.readOnly ? 'A note (optional)' : 'A note for your coach (optional)'}<input class="inp" id="skNote" maxlength="200" placeholder="e.g. sore knee, away for work"></label>`;
  const skipBox = canSkip ? `<details class="set skipbox"><summary>${S.readOnly ? `Can't do this test with ${esc(who)}?` : `Can't do this ${w.type.kind === 'test' ? 'test' : 'workout'}?`}</summary>
      ${reasonSel}
      ${w.type.kind === 'test' ? `<label class="field">Move the test day to<input class="inp" type="date" id="mvTo" min="${addDays(t, 1)}" max="${addDays(t, 42)}"></label>
      <p class="note">Moving it: your other workouts carry on in order, and the test day waits for that date. Skipping it: the test is left out this time.</p>
      <div class="acts"><button type="button" class="btn" id="mvGo">Move the test day</button><button type="button" class="btn ghost" id="skGo">Skip this test</button></div>`
      : `<p class="note">The workout is marked skipped and the next one unlocks. It does not count as done, and your coach sees why.</p><button type="button" class="btn ghost" id="skGo">Skip this workout</button>`}
      <p class="err" id="skErr" role="alert"></p></details>` : '';
  box.innerHTML = `${S.readOnly && w.type.kind === 'test' && me?.role === 'coach' ? '<button type="button" class="linkish" data-backtests>← Tests and assessments</button>' : ''}<p class="meta">${esc(status === 'done' ? `${r.skipped ? 'Skipped' : 'Done'} on ${long(r.date)}` : date === t ? `Today, ${long(date)}` : date < t ? 'Up next' : long(date))}</p>
    <span class="chip" style="background:${esc(w.type.c)};color:${esc(w.type.t)}">${w.day < 0 ? 'Test day' : `Day ${w.day + 1} of ${w.len}`}</span>
    <h2>${esc(w.type.name)}${w.extra ? `: ${esc(w.extra.title)}` : ''}</h2>
    <p class="meta">${where(w.type) ? `<b>${esc(where(w.type))}</b> · ` : ''}${esc(w.type.focus || '')} ${esc(w.phase.name)} block ${w.block + 1}, cycle ${w.inBlock + 1} of ${w.cycles}.</p>
    <p class="sum">${esc(summaryLine(w))}</p>
    ${lockMsg}${doneMsg}${movedMsg}${testNote}
    <details class="reveal" id="reveal" ${open ? 'open' : ''}><summary>${open ? 'Hide the workout' : status === 'current' && canLog(n) ? (S.readOnly ? `Show the test day and fill it in for ${esc(who)}` : 'Show the workout and start') : 'Show the workout'}</summary>
    ${flag ? `<p class="flag">⚠️ ${esc(flag)}</p>` : ''}
    ${w.extra?.text ? `<p>${esc(w.extra.text)}</p>` : ''}
    ${w.deload && training ? '<p class="flag">Deload: 2 sets of each move at about 60% of your usual weight. Keep the form sharp and leave fresh.</p>' : ''}
    ${w.type.kind === 'lift' ? `<div class="tips"><div><b>Rest between sets</b>${esc(w.phase.rest || '')}</div><div><b>Effort</b>${esc(w.phase.effort || '')}</div><div><b>This cycle</b>${esc(S.plan.cycleTips?.[w.inBlock] || '')}</div></div>` : ''}
    ${w.info ? `<ul class="info">${w.info.map(([a, b]) => `<li><span>${esc(a)}</span><span>${esc(b)}</span></li>`).join('')}</ul>` : ''}
    ${w.list.length ? `<div class="exs">${wcCard('warm', w, r, editable)}${items}${wcCard('cool', w, r, editable)}</div>` : ''}
    <div class="finish">
      <h3>${status === 'done' ? 'Workout log' : w.type.kind === 'rest' ? 'Rest day' : 'Finish the workout'}</h3>
      ${training ? `<div class="row"><label>Workout time (minutes)<input class="n" type="number" inputmode="decimal" min="0" step="any" id="wTime" value="${esc(r?.time ?? '')}" ${editable ? '' : 'disabled'}></label></div>` : ''}
      ${w.type.kind !== 'rest' ? `<div class="row"><label>Calories burnt (optional, e.g. from your watch)<input class="n" type="number" inputmode="numeric" min="0" max="5000" id="wCal" placeholder="kcal" value="${esc(r?.cal ?? '')}" ${editable ? '' : 'disabled'}></label></div>` : ''}
      <label class="note" for="wNote">Notes${w.list.length ? ': swaps, how it felt' : ': what you did'}</label>
      <textarea id="wNote" ${editable ? '' : 'disabled'} placeholder="${w.type.kind === 'rest' ? 'e.g. 30 min walk, slept 8 hours' : 'e.g. Felt strong. Swapped cable fly for dips.'}"></textarea>
      ${status === 'current' && canLog(n) ? `<button type="button" class="btn" id="finishBtn">${S.readOnly ? `✓ Submit the test day: unlock ${esc(who)}'s next workout` : w.type.kind === 'rest' ? 'Rest day taken: unlock the next workout' : 'Finish workout and unlock the next'}</button><p class="status" id="finishWhy"></p>` : ''}
      ${status === 'done' && n === cur - 1 && canLog(n) ? `<button type="button" class="btn ghost" id="undoBtn">${r.skipped ? 'Undo skip' : 'Undo finish'} (only the latest workout)</button>` : ''}
      <p class="status" id="saveStatus"></p>
    </div></details>${skipBox}`;
  $('reveal').ontoggle = (ev) => { if (ev.target.open) revealed.add(n); else revealed.delete(n); ev.target.querySelector('summary').textContent = ev.target.open ? 'Hide the workout' : 'Show the workout'; };
  $('wNote').value = r?.note || '';
  gates();
}
function wcCard(kind, w, r, editable) {
  const x = w[kind]; if (!x) return '';
  const done = !!r?.[kind], allDone = w.list.every((_, i) => r?.items?.[i]?.done);
  const unlocked = editable && (kind === 'warm' || allDone);
  const dis = !unlocked || r?.finished || (kind === 'warm' && r?.items?.[0]?.done);
  const title = kind === 'warm' ? 'Warm-up' : 'Cool-down';
  return `<div class="exi wc${done ? ' done' : ''}${!unlocked && !r?.finished ? ' locked' : ''}" id="${kind}">
    <div class="exh"><span class="num">${done ? '✓' : kind === 'warm' ? '▶' : '■'}</span><b>${title}<small>${kind === 'warm' ? 'Before exercise 1. Move easily: this is not a workout.' : 'After the last exercise. Breathe slowly and hold each stretch still.'}</small></b><span class="target">${esc(x.mins || '')}</span></div>
    <ul class="wcl">${(x.list || []).map(([a, b]) => { const d = demoFor(a);
      return d ? `<li class="hasdemo"><details class="demo mini"><summary><span>${esc(a)} <i>▶ demo</i></span><span>${esc(b)}</span></summary>${demoBody(d)}</details></li>` : `<li><span>${esc(a)}</span><span>${esc(b)}</span></li>`; }).join('')}</ul>
    <div class="tickrow"><label><input type="checkbox" data-wc="${kind}" ${done ? 'checked' : ''} ${dis ? 'disabled' : ''}> ${title} done</label><span class="why">${!editable || done ? '' : kind === 'cool' && !allDone ? 'Tick every exercise first' : ''}</span></div>
  </div>`;
}
// enable ticks and the finish button as the numbers go in, without redrawing the fields
function gates() {
  testEstimates();
  if (sel.n == null || !canLog(sel.n)) return;
  const n = sel.n, w = workout(n), r = rec(n);
  w.list.forEach((e, i) => {
    const box = document.querySelector(`[data-tick="${i}"]`); if (!box) return;
    const complete = itemComplete(e, r?.items?.[i]);
    const unlocked = isOpen(n) && (i === 0 ? !w.warm || r?.warm : r?.items?.[i - 1]?.done);
    if (isOpen(n) && !r?.items?.[i]?.done) box.disabled = !unlocked || !complete;
    const why = $(`why-${i}`);
    if (why) why.textContent = r?.items?.[i]?.done || !isOpen(n) ? '' : !unlocked ? (i === 0 ? 'Tick the warm-up first' : 'Tick the exercise before this one first') : complete ? '' : whyIncomplete(e, r?.items?.[i]);
  });
  const btn = $('finishBtn');
  if (btn) {
    const allDone = w.list.every((_, i) => r?.items?.[i]?.done);
    const training = w.type.kind !== 'rest';
    const needNote = w.type.kind === 'free' && !w.list.length;
    const coolDone = !w.cool || r?.cool;
    const ok = allDone && coolDone && (!training || filled(r?.time)) && (!needNote || String(r?.note || '').trim());
    btn.disabled = !ok;
    $('finishWhy').textContent = ok ? '' : !allDone ? (w.warm && !r?.warm ? 'Start with the warm-up, then tick every exercise in order.' : 'Tick every exercise, in order, to finish.') : !coolDone ? 'Do the cool-down and tick it to finish.' : training && !filled(r?.time) ? 'Add the workout time to finish.' : 'Write what you did in the notes to finish.';
  }
}

// ---------- saving: to the server, kept on the phone until it gets there ----------
const timers = {};
let chain = Promise.resolve();
const setStatus = (t) => { const s = $('saveStatus'); if (s) s.textContent = t; };
function pending() { const p = readJSON(PENDING); return p && p.user === me?.id ? p : { user: me?.id, items: {} }; }
const fixes = new Set(); // finished workouts open for fixing
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-fix]'); if (!b) return;
  const n = +b.dataset.fix; if (fixes.has(n)) fixes.delete(n); else { fixes.add(n); revealed.add(n); }
  renderDetail();
});
function persist(n, now) {
  if (!canLog(n)) return;
  if (S.readOnly) { // the coach filling in a client's test day: straight to their log (not kept on his phone with his own)
    if (S.w[n]?.finished && fixes.has(n)) S.w[n].editedAt = today();
    const id = S.who.id, data = JSON.parse(JSON.stringify(S.w[n]));
    clearTimeout(timers[n]); setStatus(now ? 'Saving…' : 'Typing…');
    timers[n] = setTimeout(() => { chain = chain.then(() => call('PUT', `/api/coach/clients/${id}/workouts/${n}`, { data }).then(() => setStatus('Saved.'), (err) => setStatus(err.status && err.status < 500 ? err.message : 'Not saved: check your connection, then change a number to save again.'))); }, now ? 0 : 700);
    return;
  }
  if (S.w[n]?.finished && fixes.has(n)) S.w[n].editedAt = today(); // only a fix marks it corrected
  saveCache();
  const p = pending(); p.items[n] = JSON.parse(JSON.stringify(S.w[n])); writeJSON(PENDING, p);
  clearTimeout(timers[n]);
  if (now) send(n); else { setStatus('Typing…'); timers[n] = setTimeout(() => send(n), 700); }
}
function send(n) {
  chain = chain.then(async () => {
    const p = pending(), data = p.items[n];
    if (!data) return;
    setStatus('Saving…');
    try {
      await call('PUT', `/api/workouts/${n}`, { data });
      const q = pending(); if (JSON.stringify(q.items[n]) === JSON.stringify(data)) { delete q.items[n]; writeJSON(PENDING, q); }
      setStatus('Saved.');
    } catch (err) {
      if (err.status === 401) { setStatus('You were logged out. Log in again: your log is kept on this phone.'); return; }
      if (err.status && err.status < 500) { const q = pending(); delete q.items[n]; writeJSON(PENDING, q); setStatus(err.message); return; }
      setStatus('Saved on this phone. It goes online when you have a connection.');
    }
  });
  return chain;
}
async function flushPending() {
  const p = pending();
  for (const [n, data] of Object.entries(p.items)) { S.w[n] = data; }
  for (const n of Object.keys(p.items).map(Number).sort((a, b) => a - b)) await send(n);
}
addEventListener('online', () => { $('offline').hidden = true; if (me && !S.readOnly) flushPending(); });
addEventListener('offline', () => { $('offline').hidden = false; });
function ensure(n) { if (!S.w[n]) S.w[n] = blankRec(n); const r = S.w[n]; const fresh = blankRec(n); if (!Array.isArray(r.items) || r.items.length !== fresh.items.length) r.items = fresh.items; return r; }

document.addEventListener('input', (e) => {
  const t = e.target;
  if (!S.plan || sel.n == null || !canLog(sel.n) || !t.closest('#detail')) return;
  const n = sel.n;
  if (t.id === 'wCal') { const r = ensure(n); r.cal = t.value; persist(n); return; }
  if (t.id === 'wTime' || t.id === 'wNote') { const r = ensure(n); if (t.id === 'wTime') r.time = t.value; else r.note = t.value; persist(n); gates(); return; }
  if (t.dataset.i == null) return;
  const r = ensure(n), it = r.items[+t.dataset.i];
  if (t.dataset.v) { // the VO2max test: keep the defaults with what was typed, so the result never shifts later
    it.vo2 = { ...vo2Full(it), [t.dataset.v]: t.value }; it.vo2.result = vo2max(it.vo2);
    persist(n);
    if (t.dataset.v === 'method' || t.dataset.v === 'sex') renderDetail(); else gates();
    return;
  }
  if (t.dataset.sk) { it.sf = { ...(it.sf || {}), [t.dataset.sk]: t.value }; persist(n); gates(); return; }
  if (t.dataset.f === 'time') it.time = t.value; else it.sets[+t.dataset.s][t.dataset.f] = t.value;
  persist(n); gates();
});
// ---------- the rest timer: starts when a set's reps go in, from the plan's rest times ----------
const fmtSec = (s) => (s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : `${s} sec`);
function restFor(e, w) {
  if (e.test) return 180;
  const txt = String(w.phase?.rest || ''), parts = txt.split(/,|;/), big = e.big || e.code === 'C';
  const part = parts.length > 1 ? (parts.find((p) => (big ? /big/i : /rest|other|small/i).test(p)) || parts[big ? 0 : parts.length - 1]) : txt;
  const m = part.match(/(\d+)(?:\s*[–-]\s*(\d+))?\s*(min|sec|s\b)/i);
  if (!m) return big ? 120 : 90;
  const n = +(m[2] || m[1]); return /min/i.test(m[3]) ? n * 60 : n;
}
const timer = { end: 0, id: null, label: '' };
function restBar() {
  let bar = $('restBar');
  if (!bar) {
    bar = document.createElement('div'); bar.id = 'restBar'; bar.hidden = true; bar.setAttribute('role', 'timer'); bar.setAttribute('aria-live', 'polite');
    bar.innerHTML = '<span class="rt"><b id="restLeft"></b><small id="restWhat"></small></span><button type="button" id="restMore">+30 s</button><button type="button" id="restSkip">Skip</button>';
    document.body.append(bar);
    $('restMore').onclick = () => { timer.end += 30000; tickRest(); };
    $('restSkip').onclick = () => stopRest();
  }
  return bar;
}
function startRest(sec, label) {
  const bar = restBar(); timer.end = Date.now() + sec * 1000; timer.label = label; bar.hidden = false; bar.classList.remove('done');
  clearInterval(timer.id); timer.id = setInterval(tickRest, 250); tickRest();
}
function stopRest() { clearInterval(timer.id); timer.id = null; const bar = $('restBar'); if (bar) bar.hidden = true; }
function tickRest() {
  const left = Math.max(0, Math.round((timer.end - Date.now()) / 1000));
  $('restLeft').textContent = left ? fmtSec(left).replace(' sec', 's') : 'Go!';
  $('restWhat').textContent = left ? `Rest · then ${timer.label}` : `Time for ${timer.label}`;
  if (!left) {
    clearInterval(timer.id); timer.id = null; $('restBar').classList.add('done');
    try { navigator.vibrate?.([200, 100, 200]); } catch { /* */ }
    try { const a = new (window.AudioContext || window.webkitAudioContext)(), o = a.createOscillator(), g = a.createGain(); o.frequency.value = 880; g.gain.value = 0.15; o.connect(g).connect(a.destination); o.start(); o.stop(a.currentTime + 0.35); } catch { /* */ }
    setTimeout(() => { if (!timer.id) stopRest(); }, 6000);
  }
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-rest]'); if (!b || sel.n == null) return;
  const w = workout(sel.n), i = +b.dataset.rest; startRest(restFor(w.list[i], w), 'your next set');
});
document.addEventListener('change', (e) => { // reps in for a set: rest before the next one
  const t = e.target;
  if (!S.plan || sel.n == null || !canLog(sel.n) || t.dataset.f !== 'reps' || !t.value || !isOpen(sel.n)) return;
  const w = workout(sel.n), i = +t.dataset.i, s = +t.dataset.s, e2 = w.list[i], f = fieldsFor(e2.target);
  if (s < f.count - 1) startRest(restFor(e2, w), f.kind === 'round' ? `round ${s + 2}` : `set ${s + 2} of ${e2.name.split(/[,(:]/)[0].trim()}`);
  else if (w.list[i + 1]) startRest(restFor(e2, w), w.list[i + 1].name.split(/[,(:]/)[0].trim());
});
document.addEventListener('change', (e) => {
  const t = e.target;
  if (!S.plan || sel.n == null || !canLog(sel.n) || !t.closest('#detail')) return;
  if (t.dataset.wc) {
    const n = sel.n, w = workout(n), r = ensure(n), k = t.dataset.wc;
    if (k === 'cool' && t.checked && !w.list.every((_, i) => r.items[i].done)) { t.checked = false; return; }
    if (k === 'warm' && !t.checked && r.items[0]?.done) { t.checked = true; return; }
    r[k] = t.checked; persist(n, true); refresh(true);
    if (k === 'warm' && t.checked) $('ex-0')?.querySelector('input.n')?.focus({ preventScroll: true });
    return;
  }
  if (t.dataset.tick == null) return;
  const n = sel.n, i = +t.dataset.tick, w = workout(n), r = ensure(n);
  if (t.checked && !itemComplete(w.list[i], r.items[i])) { t.checked = false; return; }
  if (t.checked && (i > 0 ? !r.items[i - 1].done : w.warm && !r.warm)) { t.checked = false; return; }
  if (!t.checked && r.cool && i === w.list.length - 1) { t.checked = true; return; }
  r.items[i].done = t.checked;
  persist(n, true); refresh(true);
  if (t.checked && w.list[i].test === 'skin') { // also into the body fat history, dated today
    const ro = S.readOnly; call('PUT', ro ? `/api/coach/clients/${S.who.id}/skinfolds/${today()}` : `/api/skinfolds/${today()}`, { sites: r.items[i].sf }).then(({ skinfolds }) => { S.body = { ...S.body, skinfolds }; if (!ro) saveCache(); }).catch(() => { /* kept in the workout log; add it on Progress if offline */ });
  }
  const next = $(`ex-${i + 1}`);
  if (t.checked && next) next.querySelector('input.n')?.focus({ preventScroll: true });
});
document.addEventListener('click', (e) => {
  if (!S.plan) return;
  const b = e.target.closest('#s-app [data-n], #s-app [data-date]');
  if (b && !b.matches('input')) {
    if (b.dataset.n != null) selectN(+b.dataset.n, true);
    else { sel = { n: null, date: b.dataset.date }; refresh(true); $('detail').scrollIntoView({ block: 'start' }); }
    return;
  }
  if (e.target.id === 'finishBtn') {
    const n = sel.n, r = ensure(n);
    stampDone(planWorkout(S.plan, n), r); // keep the moves it was done with, in case the coach swaps one later
    r.finished = true; r.date = today(); r.finishedAt = new Date().toISOString();
    persist(n, true); memo = new Map(); T = timeline(); refresh(true);
    $('detail').scrollIntoView({ block: 'start' });
  }
  if (e.target.id === 'undoBtn') { const n = sel.n; S.w[n].finished = false; delete S.w[n].skipped; persist(n, true); T = timeline(); refresh(true); }
  if (e.target.id === 'skGo' || e.target.id === 'mvGo') {
    const n = sel.n, w = workout(n), why = $('skWhy').value, note = $('skNote').value.trim(), move = e.target.id === 'mvGo';
    if (!why) { $('skErr').textContent = 'Choose why first.'; return; }
    if (move && !($('mvTo').value > today() && $('mvTo').value <= addDays(today(), 42))) { $('skErr').textContent = 'Pick a date in the next 6 weeks.'; return; }
    if (!confirm(move ? `Move this test day to ${long($('mvTo').value)}?` : `Skip ${w.type.name}? It won't count as done.`)) return;
    const r = ensure(n);
    if (move) { r.moved = { to: $('mvTo').value, reason: why, note, at: today() }; r.finished = false; }
    else { stampDone(planWorkout(S.plan, n), r); r.skipped = { reason: why, note }; r.finished = true; r.date = today(); r.finishedAt = new Date().toISOString(); }
    persist(n, true); memo = new Map(); T = timeline(); sel = { n: T.cur, date: T.dateOf[T.cur] }; refresh(true);
    $('detail').scrollIntoView({ block: 'start' });
  }
});
$('wPrev').onclick = () => { weekRef = addDays(weekRef, -7); renderWeek(); };
$('wNext').onclick = () => { weekRef = addDays(weekRef, 7); renderWeek(); };
const moveMonth = (k) => { const [y, m] = monthRef.split('-').map(Number); monthRef = iso(new Date(y, m - 1 + k, 1)).slice(0, 7); renderMonth(); };
$('mPrev').onclick = () => moveMonth(-1);
$('mNext').onclick = () => moveMonth(1);
// the sign-up and friend links open from anywhere (logged in too); leaving them starts the app again (the app, or the log-in screen)
addEventListener('hashchange', () => { if (publicPage()) showPublic(); else if (!$('s-join').hidden) location.reload(); else if (me && !$('s-app').hidden) refresh(false); });
document.addEventListener('keydown', (e) => {
  if (e.target.closest('input,textarea,select') || !S.plan) return;
  if (view() === 'week' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { weekRef = addDays(weekRef, e.key === 'ArrowLeft' ? -7 : 7); renderWeek(); }
  if (view() === 'month' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) moveMonth(e.key === 'ArrowLeft' ? -1 : 1);
});

// ---------- progress: every lift logged with weight ----------
function liftData() {
  const m = new Map();
  for (const x of doneList()) {
    const w = workout(x.n);
    w.list.forEach((e, i) => {
      if (fieldsFor(e.target).kind !== 'reps') return;
      const it = x.items?.[i];
      if (!it?.done) return;
      const sets = (it.sets || []).map((st) => ({ reps: Number(st.reps), kg: Number(st.kg) })).filter((st) => st.reps > 0 && st.kg > 0);
      if (!sets.length) return;
      const best = sets.reduce((a, st) => (e1rm(st.kg, st.reps) > e1rm(a.kg, a.reps) ? st : a), sets[0]);
      if (!m.has(e.name)) m.set(e.name, { name: e.name, big: false, pts: [] });
      const L = m.get(e.name); L.big ||= !!e.big;
      L.pts.push({ date: x.date, n: x.n, e1: e1rm(best.kg, best.reps), best, vol: sets.reduce((a, st) => a + st.kg * st.reps, 0), sets });
    });
  }
  return [...m.values()].sort((a, b) => (b.big - a.big) || (b.pts.length - a.pts.length) || a.name.localeCompare(b.name));
}
const kgTxt = (v) => `${Math.round(v * 10) / 10} kg`;
let progLift = localStorage.getItem('ac-lift') || '';
let chartRO = null;
// ---------- progress: weight, tests (strength and fitness), then every lift ----------
const who = () => (S.readOnly ? `${firstName(S.who.name)}'s` : 'My');
const dm = (d) => fmt(d, { day: 'numeric', month: 'short' });
const signed = (x, unit) => `${x > 0 ? '+' : ''}${v1(x)}${unit}`;
function renderBody() {
  const b = S.body || EMPTY_BODY, ws = b.weights, h = b.profile.heightCm, box = $('bodyBox');
  $('bodyTitle').textContent = `${who()} weight`;
  const last = ws.at(-1), first = ws[0], bmi = last && h ? last.kg / (h / 100) ** 2 : null;
  const bmiWord = bmi == null ? '' : bmi < 18.5 ? 'under the healthy range' : bmi < 25 ? 'in the healthy range' : bmi < 30 ? 'above the healthy range' : 'well above the healthy range';
  const form = S.readOnly ? '' : `<form class="set wform" id="wForm"><h3>Log my weight</h3>
      <div class="row2"><label class="field">Date<input class="inp" id="wDate" type="date" value="${today()}" max="${today()}" required></label>
      <label class="field">Weight (kg)<input class="inp" id="wKg" type="number" inputmode="decimal" min="20" max="400" step="0.1" placeholder="e.g. 82.5" required></label>
      <div><button class="btn">Save</button></div></div>
      <p class="note">Weigh in the same way each time, e.g. first thing in the morning. One weigh-in a day: a second one that day replaces it.</p><p class="err" id="wErr" role="alert"></p></form>`;
  if (!ws.length) { box.innerHTML = `${form}<div class="empty"><p>${S.readOnly ? 'No weigh-ins yet.' : 'No weigh-ins yet. Log your weight above, and a chart appears here.'}</p></div>`; bindBody(); return; }
  box.innerHTML = `${form}
    <div class="stats">
      <div><b>${esc(kgTxt(last.kg))}</b><span>Latest (${esc(dm(last.date))})</span></div>
      <div><b>${ws.length > 1 ? esc(signed(last.kg - first.kg, ' kg')) : '–'}</b><span>${ws.length > 1 ? `Since ${esc(dm(first.date))}` : 'Log again to see the change'}</span></div>
      <div><b>${bmi ? v1(bmi) : '–'}</b><span>${bmi ? `BMI: ${bmiWord}. It can't tell muscle from fat.` : S.readOnly ? 'BMI: no height yet' : 'BMI: add your height in My profile'}</span></div>
    </div>
    ${ws.length > 1 ? `<div class="chart noprint" id="cW"><h3>Body weight</h3><p>Every weigh-in, in kg.</p><svg role="img" aria-label="Body weight over time"></svg></div>` : ''}
    ${printWeighIns(ws)}
    <details class="tbl noprint"><summary>Every weigh-in (${ws.length})</summary><table class="lifts"><thead><tr><th>Date</th><th class="r">kg</th>${S.readOnly ? '' : '<th class="r"></th>'}</tr></thead><tbody>
      ${[...ws].reverse().map((x) => `<tr><td>${esc(long(x.date))}</td><td class="r">${v1(x.kg)}</td>${S.readOnly ? '' : `<td class="r"><button type="button" data-wdel="${x.date}" aria-label="Delete the weigh-in on ${esc(long(x.date))}">Delete</button></td>`}</tr>`).join('')}
    </tbody></table></details>`;
  bindBody();
  charts.push(() => $('cW') && timeChart($('cW'), ws.map((x) => ({ date: x.date, v: x.kg })), (v) => kgTxt(v)));
}
function bindBody() {
  if (!$('wForm')) return;
  $('wForm').onsubmit = async (e) => {
    e.preventDefault(); $('wErr').textContent = '';
    try { const { weights } = await call('PUT', `/api/weights/${$('wDate').value}`, { kg: Number($('wKg').value) }); S.body = { ...S.body, weights }; saveCache(); renderProgress(); }
    catch (err) { $('wErr').textContent = err.message || 'Could not save. Check your connection.'; }
  };
}
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-wdel]'); if (!b || S.readOnly) return;
  if (!confirm(`Delete the weigh-in on ${long(b.dataset.wdel)}?`)) return;
  try { const { weights } = await call('DELETE', `/api/weights/${b.dataset.wdel}`); S.body = { ...S.body, weights }; saveCache(); renderProgress(); } catch (err) { alert(err.message); }
});
// every finished test day: estimated 1-rep maxes, max pull-ups and VO2max
function testData() {
  const out = [];
  if (!S.plan) return out;
  for (const x of doneList()) {
    const w = workout(x.n); if (w.type.kind !== 'test') continue;
    const t = { date: x.date, n: x.n };
    w.list.forEach((e, i) => {
      const it = x.items?.[i]; if (!it?.done) return;
      if (e.test === 'vo2') { const v = vo2max(it.vo2 || {}); if (v) { t.vo2 = v; t.vo2Method = it.vo2.method; } return; }
      const reps = Number(it.sets?.[0]?.reps), kg = Number(it.sets?.[0]?.kg);
      if (e.test === 'pullup') { if (reps > 0) t.pullup = reps; return; }
      if (reps > 0 && kg > 0) t[e.test] = { e1: e1rm(kg, reps), kg, reps, move: e.move };
    });
    out.push(t);
  }
  return out;
}
function renderTests() {
  const box = $('testBox'); $('testTitle').textContent = `${who()} tests`;
  if (!S.plan?.tests) { box.innerHTML = `<div class="empty"><p>No test days in this plan yet.</p></div>`; return; }
  const ts = testData();
  let next = ''; if (T) { for (let n = T.cur; n < T.cur + testEvery(S.plan) * S.plan.days.length + 2; n++) if (workout(n).type.kind === 'test') { next = T.dateOf[n] ? `The next test is on ${long(T.dateOf[n])}.` : 'The next test starts the next block.'; break; } }
  if (!ts.length) { box.innerHTML = `<div class="empty"><h3>No tests yet</h3><p>A test day comes every few weeks, the day after a rest day: body fat, an estimated 1-rep max on squat, chest press and deadlift, max pull-ups and your VO2max test. ${esc(next)}</p></div>`; return; }
  const series = (k, f) => ts.filter((t) => t[k] != null).map((t) => ({ date: t.date, v: f(t[k]), t }));
  const tile = (pts, label, fmtv) => { if (!pts.length) return `<div><b>–</b><span>${label}</span></div>`; const a = pts[0].v, z = pts.at(-1).v; return `<div><b>${esc(fmtv(z))}</b><span>${label}${pts.length > 1 ? ` · <span class="${z > a ? 'up' : ''}">${esc(signed(z - a, ''))} since ${esc(dm(pts[0].date))}</span>` : ''}</span></div>`; };
  const lifts = TEST_LIFTS.map(([k, label]) => ({ k, label, pts: series(k, (x) => x.e1) }));
  const pull = series('pullup', (x) => x), vo2 = series('vo2', (x) => x);
  box.innerHTML = `<p class="note">${esc(next)}</p>
    <div class="stats">${lifts.map((l) => tile(l.pts, `${l.label}, est. 1-rep max (kg)`, (v) => kgTxt(v))).join('')}${tile(pull, 'Max pull-ups', (v) => `${v} reps`)}${tile(vo2, 'VO2max (ml/kg/min)', (v) => String(v1(v)))}</div>
    <h3 class="sub3">Strength: estimated 1-rep max</h3>
    <div class="minis">${lifts.map((l) => `<div class="chart mini" id="cT-${l.k}"><h3>${l.label}</h3><p>${esc(S.plan.tests[l.k] || '')}</p>${l.pts.length ? '<svg role="img" aria-label="' + l.label + ': estimated 1-rep max by test"></svg>' : '<p class="note">Not tested yet.</p>'}</div>`).join('')}</div>
    <h3 class="sub3">Fitness</h3>
    <div class="minis two"><div class="chart mini" id="cT-vo2"><h3>VO2max</h3><p>ml of oxygen per kg per minute. Higher is fitter.</p>${vo2.length ? '<svg role="img" aria-label="VO2max by test"></svg>' : '<p class="note">Not tested yet.</p>'}</div>
    <div class="chart mini" id="cT-pull"><h3>Max pull-ups</h3><p>Strict reps in one set.</p>${pull.length ? '<svg role="img" aria-label="Max pull-ups by test"></svg>' : '<p class="note">Not tested yet.</p>'}</div></div>
    <details class="tbl"><summary>Every test (${ts.length})</summary><div class="scrollx"><table class="lifts"><thead><tr><th>Date</th>${TEST_LIFTS.map(([, l]) => `<th class="r">${l}</th>`).join('')}<th class="r">Pull-ups</th><th class="r">VO2max</th></tr></thead><tbody>
      ${[...ts].reverse().map((t) => `<tr><td>${esc(dm(t.date))}</td>${TEST_LIFTS.map(([k]) => `<td class="r">${t[k] ? `${v1(t[k].e1)} kg<br><small>${t[k].reps} × ${t[k].kg}</small>` : '–'}</td>`).join('')}<td class="r">${t.pullup ?? '–'}</td><td class="r">${t.vo2 ? `${v1(t.vo2)}<br><small>${esc(VO2_NAMES[t.vo2Method] || '')}</small>` : '–'}</td></tr>`).join('')}
    </tbody></table></div></details>`;
  for (const l of lifts) if (l.pts.length) charts.push(() => timeChart($(`cT-${l.k}`), l.pts, (v, p) => `${kgTxt(v)} (${p.t[l.k].reps} × ${p.t[l.k].kg} kg)`, { short: (v) => `${Math.round(v)}` }));
  if (vo2.length) charts.push(() => timeChart($('cT-vo2'), vo2, (v) => `VO2max ${v1(v)}`));
  if (pull.length) charts.push(() => timeChart($('cT-pull'), pull, (v) => `${v} pull-ups`, { zero: true }));
}
let charts = [];
// body fat from the 7-site skinfold readings, with fat and lean mass from the weigh-in nearest before (within 2 weeks)
function fatData() {
  const b = S.body || EMPTY_BODY, { dob, sex } = b.profile;
  return (b.skinfolds || []).map((x) => {
    const r = bodyFat(x.sites, ageOn(dob, x.date), sex); if (!r) return { ...x, r: null };
    const w = [...b.weights].reverse().find((y) => y.date <= x.date && (parse(x.date) - parse(y.date)) / 86400000 <= 14);
    return { ...x, r, kg: w?.kg, fat: w ? (w.kg * r.pct) / 100 : null };
  });
}
// ---------- tape measurements (cm) ----------
const MEASURE_SITES = [['waist', 'Waist', 'At the belly button, relaxed, after breathing out.'], ['hips', 'Hips', 'Around the widest part of the bum, feet together.'],
  ['chest', 'Chest', 'Around the fullest part, under the armpits, arms down.'], ['arm', 'Arm', 'Right upper arm, halfway between shoulder and elbow, relaxed.'],
  ['thigh', 'Thigh', 'Right thigh, halfway between the hip crease and the knee.'], ['calf', 'Calf', 'Right calf, at the widest part.']];
function renderMeasures() {
  const b = S.body || EMPTY_BODY, box = $('msBox'), coachOf = S.readOnly && mine && me?.role === 'coach', can = !S.readOnly || coachOf, ms = b.measures || [];
  $('msTitle').textContent = `${who()} measurements`;
  const base = coachOf ? `/api/coach/clients/${S.who.id}/measures/` : '/api/measures/';
  const form = !can ? '' : `<details class="set fform" id="mForm"><summary><h3>${coachOf ? `Add measurements for ${esc(firstName(S.who.name))}` : 'Add measurements'}</h3></summary>
    <p class="note">With a soft tape, snug but not tight, on bare skin, at the same time of day. Fill in the ones you measure.</p>
    <label class="field">Date<input class="inp" id="mDate" type="date" value="${today()}" max="${today()}"></label>
    <div class="sites">${MEASURE_SITES.map(([k, l, how]) => `<label class="field">${l} (cm)<input class="inp" type="number" inputmode="decimal" min="10" max="250" step="0.5" data-ms="${k}"><small>${esc(how)}</small></label>`).join('')}</div>
    <p class="err" id="mErr" role="alert"></p><button type="button" class="btn" id="mSave">Save</button></details>`;
  const series = MEASURE_SITES.map(([k, l]) => ({ k, l, pts: ms.filter((x) => x[k]).map((x) => ({ date: x.date, v: x[k] })) })).filter((s) => s.pts.length);
  box.innerHTML = form + (!ms.length ? '<div class="empty"><p>No measurements yet.</p></div>' : `
    <div class="stats">${series.map((s) => `<div><b>${v1(s.pts.at(-1).v)} cm</b><span>${s.l}${s.pts.length > 1 ? ` · ${esc(signed(s.pts.at(-1).v - s.pts[0].v, ' cm'))} since ${esc(dm(s.pts[0].date))}` : ''}</span></div>`).join('')}</div>
    ${series.some((s) => s.pts.length > 1) ? `<div class="minis">${series.filter((s) => s.pts.length > 1).map((s) => `<div class="chart mini" id="cM-${s.k}"><h3>${s.l}</h3><p>cm</p><svg role="img" aria-label="${s.l} over time"></svg></div>`).join('')}</div>` : ''}
    <details class="tbl"><summary>Every measurement (${ms.length})</summary><div class="scrollx"><table class="lifts"><thead><tr><th>Date</th>${MEASURE_SITES.map(([, l]) => `<th class="r">${l}</th>`).join('')}${can ? '<th></th>' : ''}</tr></thead><tbody>
      ${[...ms].reverse().map((x) => `<tr><td>${esc(dm(x.date))}</td>${MEASURE_SITES.map(([k]) => `<td class="r">${x[k] ? v1(x[k]) : '–'}</td>`).join('')}${can ? `<td class="r"><button type="button" data-mdel="${x.date}">Delete</button></td>` : ''}</tr>`).join('')}
    </tbody></table></div></details>`);
  for (const s of series) if (s.pts.length > 1) charts.push(() => $(`cM-${s.k}`) && timeChart($(`cM-${s.k}`), s.pts, (v) => `${v1(v)} cm`, { h: 160 }));
  if (!can) return;
  $('mSave').onclick = async () => {
    const data = Object.fromEntries([...document.querySelectorAll('[data-ms]')].map((i) => [i.dataset.ms, i.value]));
    try { const { measures } = await call('PUT', base + $('mDate').value, data); S.body = { ...S.body, measures }; saveCache(); renderProgress(); }
    catch (err) { $('mErr').textContent = err.message || 'Could not save. Check your connection.'; }
  };
  for (const btn of box.querySelectorAll('[data-mdel]')) btn.onclick = async () => {
    if (!confirm(`Delete the measurements on ${long(btn.dataset.mdel)}?`)) return;
    try { const { measures } = await call('DELETE', base + btn.dataset.mdel); S.body = { ...S.body, measures }; saveCache(); renderProgress(); } catch (err) { alert(err.message); }
  };
}
function renderFat() {
  const b = S.body || EMPTY_BODY, box = $('fatBox'), coachOf = S.readOnly && mine && me?.role === 'coach';
  $('fatTitle').textContent = `${who()} body fat`;
  const can = !S.readOnly || coachOf, missing = !b.profile.dob || !b.profile.sex;
  const form = !can ? '' : `<details class="set fform" id="fForm"><summary><h3>${coachOf ? `Add a skinfold test for ${esc(firstName(S.who.name))}` : 'Add a skinfold test'}</h3></summary>
    <p class="note">7-site skinfold with calipers, on the right side of the body. Take each site 2 or 3 times and type in the average, in mm. Best done by the coach, on test day. The calf site on the guide is not part of the 7-site test.</p>
    <details class="guide"><summary>Where to measure (guide)</summary><a href="/icons/skinfold-guide.webp" target="_blank" rel="noopener"><img src="/icons/skinfold-guide.webp" alt="Skinfold landmarks: chest, midaxillary, abdomen, suprailiac and thigh from the front; subscapular and triceps from the back." loading="lazy" width="2304" height="1728"></a><p class="note">Tap the picture to open it full size.</p></details>
    ${missing ? `<p class="flag">Body fat needs ${coachOf ? `${esc(firstName(S.who.name))}'s` : 'your'} date of birth and sex${coachOf ? ' (they add them in My profile)' : ' in My profile'}. You can save the readings now; the % shows once they are there.</p>` : ''}
    <label class="field">Date<input class="inp" id="fDate" type="date" value="${today()}" max="${today()}"></label>
    <div class="sites">${SKINFOLD_SITES.map(([k, label, how]) => `<label class="field">${label} (mm)<input class="inp" type="number" inputmode="decimal" min="2" max="80" step="0.5" data-site="${k}"><small>${esc(how)}</small></label>`).join('')}</div>
    <p class="est" id="fEst"></p><p class="err" id="fErr" role="alert"></p>
    <button type="button" class="btn" id="fSave">Save</button></details>`;
  const fs = fatData(), ok = fs.filter((x) => x.r);
  if (!fs.length) { box.innerHTML = `${form}<div class="empty"><p>No skinfold tests yet.</p></div>`; bindFat(coachOf); return; }
  const last = ok.at(-1), first = ok[0];
  box.innerHTML = `${form}
    ${ok.length ? `<div class="stats">
      <div><b>${v1(last.r.pct)}%</b><span>Body fat (${esc(dm(last.date))})</span></div>
      <div><b>${ok.length > 1 ? esc(signed(last.r.pct - first.r.pct, '%')) : '–'}</b><span>${ok.length > 1 ? `Since ${esc(dm(first.date))}` : 'Test again to see the change'}</span></div>
      <div><b>${last.fat != null ? `${v1(last.fat)} kg` : '–'}</b><span>${last.fat != null ? `Fat mass · lean mass ${v1(last.kg - last.fat)} kg` : 'Fat and lean mass: log a weigh-in that week'}</span></div>
    </div>` : `<p class="flag">Readings saved. Add date of birth and sex in My profile to see the body fat %.</p>`}
    ${ok.length > 1 ? `<div class="chart" id="cF"><h3>Body fat</h3><p>% of body weight, from the 7-site skinfold test.</p><svg role="img" aria-label="Body fat over time"></svg></div>` : ''}
    <details class="tbl"><summary>Every skinfold test (${fs.length})</summary><div class="scrollx"><table class="lifts"><thead><tr><th>Date</th><th class="r">Sum (mm)</th><th class="r">Body fat</th><th class="r">Fat / lean</th>${can ? '<th></th>' : ''}</tr></thead><tbody>
      ${[...fs].reverse().map((x) => `<tr><td>${esc(dm(x.date))}</td><td class="r">${v1(SKINFOLD_SITES.reduce((a, [k]) => a + x.sites[k], 0))}</td><td class="r">${x.r ? `${v1(x.r.pct)}%` : '–'}</td><td class="r">${x.fat != null ? `${v1(x.fat)} / ${v1(x.kg - x.fat)} kg` : '–'}</td>${can ? `<td class="r"><button type="button" data-fdel="${x.date}">Delete</button></td>` : ''}</tr>`).join('')}
    </tbody></table></div></details>`;
  bindFat(coachOf);
  if (ok.length > 1) charts.push(() => $('cF') && timeChart($('cF'), ok.map((x) => ({ date: x.date, v: x.r.pct })), (v) => `${v1(v)}% body fat`));
}
function bindFat(coachOf) {
  if (!$('fSave')) return;
  const base = coachOf ? `/api/coach/clients/${S.who.id}/skinfolds/` : '/api/skinfolds/';
  const read = () => Object.fromEntries([...document.querySelectorAll('[data-site]')].map((i) => [i.dataset.site, i.value]));
  $('fForm').oninput = () => {
    const b = S.body || EMPTY_BODY, r = bodyFat(read(), ageOn(b.profile.dob, $('fDate').value), b.profile.sex);
    $('fEst').textContent = r ? `Body fat: about ${v1(r.pct)}% (sum of the 7 sites ${v1(r.sum)} mm)` : '';
  };
  $('fSave').onclick = async () => {
    $('fErr').textContent = '';
    try { const { skinfolds } = await call('PUT', base + $('fDate').value, { sites: read() }); S.body = { ...S.body, skinfolds }; saveCache(); renderProgress(); }
    catch (err) { $('fErr').textContent = err.message || 'Could not save. Check your connection.'; }
  };
  for (const btn of document.querySelectorAll('[data-fdel]')) btn.onclick = async () => {
    if (!confirm(`Delete the skinfold test on ${long(btn.dataset.fdel)}?`)) return;
    try { const { skinfolds } = await call('DELETE', base + btn.dataset.fdel); S.body = { ...S.body, skinfolds }; saveCache(); renderProgress(); } catch (err) { alert(err.message); }
  };
}
// ---------- the class list for own activities (old workouts may also hold extras: they count in the report) ----------
const EXTRAS = ['Aqua Fitness', 'Boxing', 'Conditioning', 'Cycle', 'Explore Boxing', 'Express Abs', 'Grid', 'HIIT', 'Hi-Lo', 'Hyrox simulation', 'Kick class', 'Lift Club', 'Pilates', 'Pilates Align', 'Pound', 'Power Pump', 'Punch', 'Reformer Pilates', 'Rumble', 'Shape', 'Sound Bath', 'Step class', 'Stretching', 'Walk or run', 'Yoga', 'Yoga Flow', 'Zumba', 'Other exercise'];
// ---------- my activity: anything done outside the plan, on its own (it never changes the plan) ----------
function renderActivity() {
  const box = $('actBox'), acts = ((S.body || EMPTY_BODY).activities || []).slice().reverse(), can = !S.readOnly;
  $('actTitle').textContent = S.readOnly ? `${firstName(S.who.name)}'s activity` : 'My activity';
  const form = can ? `<form class="set" id="actForm"><h3>Add an activity</h3>
      <p class="note">A class, a sport or your own workout, on top of your plan. It goes in your progress report and does not change your plan.</p>
      <div class="xadd">
        <label class="field">Date<input class="inp" id="aDate" type="date" value="${today()}" max="${today()}" required></label>
        <label class="field">Type<select class="inp" id="aWhat" required><option value="">Choose</option>${EXTRAS.map((e) => `<option>${esc(e)}</option>`).join('')}</select></label>
        <label class="field" id="aOtherWrap" hidden>What did you do?<input class="inp" id="aOther" maxlength="60" placeholder="e.g. Padel, hike, home workout"></label>
        <label class="field">How long (minutes)<input class="inp" id="aMins" type="number" inputmode="numeric" min="1" max="600" placeholder="e.g. 45" required></label>
        <label class="field">Calories burnt (optional)<input class="inp" id="aCal" type="number" inputmode="numeric" min="1" max="5000" placeholder="kcal"></label>
        <label class="field">Note (optional)<input class="inp" id="aNote" maxlength="120" placeholder="e.g. 6pm class, felt strong"></label>
        <button class="btn">Add activity</button>
      </div><p class="err" id="aErr" role="alert"></p></form>` : '';
  const byWeek = {}; for (const a of acts) (byWeek[mondayOf(a.date)] ||= []).push(a);
  const list = acts.length ? Object.entries(byWeek).map(([m, l]) => `<div class="set"><h3>Week of ${esc(dm(m))}</h3><p class="meta">${l.length} activit${l.length > 1 ? 'ies' : 'y'} · ${l.reduce((s, a) => s + (a.mins || 0), 0)} min${l.some((a) => a.cal) ? ` · ${l.reduce((s, a) => s + (Number(a.cal) || 0), 0)} kcal` : ''}</p>
      <ul class="xlist">${l.map((a) => `<li><span><b>${esc(a.what)}</b> · ${esc(fmt(a.date, { weekday: 'short', day: 'numeric', month: 'short' }))}${a.note ? `<br><small>${esc(a.note)}</small>` : ''}</span><span>${a.mins} min${a.cal ? ` · ${a.cal} kcal` : ''}${can ? ` <button type="button" class="linkish" data-adel="${a.id}" aria-label="Delete ${esc(a.what)} on ${esc(dm(a.date))}">Delete</button>` : ''}</span></li>`).join('')}</ul></div>`).join('')
    : `<div class="empty"><p>No activities yet.${can ? ' Add a class or your own workout above.' : ''}</p></div>`;
  box.innerHTML = form + list;
  if (!can) return;
  $('aWhat').onchange = () => { $('aOtherWrap').hidden = $('aWhat').value !== 'Other exercise'; };
  $('actForm').onsubmit = async (e) => {
    e.preventDefault(); $('aErr').textContent = '';
    const what = $('aWhat').value === 'Other exercise' ? $('aOther').value.trim() || 'Other exercise' : $('aWhat').value;
    try {
      const { activities } = await call('POST', '/api/activities', { date: $('aDate').value, what, mins: $('aMins').value, cal: $('aCal').value, note: $('aNote').value });
      S.body = { ...S.body, activities }; saveCache(); renderActivity(); $('aWhat').focus();
    } catch (err) { $('aErr').textContent = err.message || 'Could not save. Check your connection.'; }
  };
  for (const b of box.querySelectorAll('[data-adel]')) b.onclick = async () => {
    if (!confirm('Delete this activity?')) return;
    try { const { activities } = await call('DELETE', `/api/activities/${b.dataset.adel}`); S.body = { ...S.body, activities }; saveCache(); renderActivity(); } catch (err) { alert(err.message); }
  };
}
// ---------- the progress report: consistency first, then what changed ----------
let repDays = 28;
function report(days) {
  const t = today(), start = S.plan?.start || doneList()[0]?.date || t;
  const all = doneList(), byDate = {};
  for (const x of all) (byDate[x.date] ||= []).push(x);
  const end = byDate[t] ? t : addDays(t, -1); // today only counts once something is done
  let from = days ? addDays(t, -(days - 1)) : start; if (from < start) from = start;
  let span = 0, paused = 0; for (let d = from; d <= end; d = addDays(d, 1)) if (pauseOn(d)) paused++; else span++; // paused days are left out
  const inWin = all.filter((x) => x.date >= from && x.date <= t);
  const trained = new Set(inWin.filter((x) => !pauseOn(x.date)).map((x) => x.date)).size;
  const sessions = inWin.filter((x) => workout(x.n).type.kind !== 'rest');
  const acts = ((S.body || EMPTY_BODY).activities || []).filter((x) => x.date >= from && x.date <= t);
  const extras = [...inWin.flatMap((x) => x.extras || []), ...acts];
  const cal = inWin.reduce((a, x) => a + (Number(x.cal) || 0), 0) + extras.reduce((a, x) => a + (Number(x.cal) || 0), 0);
  const mins = sessions.reduce((a, x) => a + (Number(x.time) || 0), 0) + extras.reduce((a, x) => a + (Number(x.mins) || 0), 0);
  // streaks: days in a row with a workout finished (a rest day taken counts: it is part of the plan)
  let cur = 0; for (let d = byDate[t] ? t : addDays(t, -1), k = 0; k < 800 && (byDate[d] || pauseOn(d)); d = addDays(d, -1), k++) if (byDate[d]) cur++; // a pause doesn't break a streak
  let best = 0, run = 0, prev = null;
  for (const d of Object.keys(byDate).sort()) {
    let joined = !!prev; if (prev) for (let g = addDays(prev, 1); g < d; g = addDays(g, 1)) if (!pauseOn(g)) { joined = false; break; }
    run = joined ? run + 1 : 1; best = Math.max(best, run); prev = d;
  }
  const byWhat = {}; for (const x of extras) { const k = x.what || 'Other'; byWhat[k] = byWhat[k] || { n: 0, mins: 0 }; byWhat[k].n++; byWhat[k].mins += Number(x.mins) || 0; }
  // weeks (Monday to Sunday), the last 12 that reach into the window
  const weeks = []; for (let m = mondayOf(t), i = 0; i < 12 && addDays(m, 6) >= start; i++, m = addDays(m, -7)) {
    const ds = all.filter((x) => x.date >= m && x.date <= addDays(m, 6));
    const own = ((S.body || EMPTY_BODY).activities || []).filter((x) => x.date >= m && x.date <= addDays(m, 6)).length;
    weeks.unshift({ m, paused: [...Array(7)].filter((_, i) => pauseOn(addDays(m, i))).length, days: new Set(ds.map((x) => x.date)).size, extras: own + ds.reduce((a, x) => a + (x.extras?.length || 0), 0) });
  }
  return { from, end, span, paused, trained, missed: Math.max(0, span - trained), pct: span ? Math.round((trained / span) * 100) : null, done: inWin.length, cal, sessions: sessions.length, extras, byWhat, mins, cur, best, weeks };
}
function changeRows(from) {
  const rows = [], ts = testData(), b = S.body || EMPTY_BODY;
  const pair = (arr) => { const a = arr.filter((x) => x.date >= from); return a.length > 1 ? [a[0], a.at(-1)] : null; };
  for (const [k, label] of TEST_LIFTS) { const p = pair(ts.filter((x) => x[k]).map((x) => ({ date: x.date, v: x[k].e1 }))); if (p) rows.push([`${label}, est. 1-rep max`, p, ' kg', 1]); }
  const pu = pair(ts.filter((x) => x.pullup).map((x) => ({ date: x.date, v: x.pullup }))); if (pu) rows.push(['Max pull-ups', pu, ' reps', 1]);
  const vo = pair(ts.filter((x) => x.vo2).map((x) => ({ date: x.date, v: x.vo2 }))); if (vo) rows.push(['VO2max', vo, '', 1]);
  const bf = pair(fatData().filter((x) => x.r).map((x) => ({ date: x.date, v: x.r.pct }))); if (bf) rows.push(['Body fat', bf, '%', -1]);
  const wt = pair(b.weights.map((x) => ({ date: x.date, v: x.kg }))); if (wt) rows.push(['Weight', wt, ' kg', 0]);
  for (const [k, l] of MEASURE_SITES) { const m = pair((b.measures || []).filter((x) => x[k]).map((x) => ({ date: x.date, v: x[k] }))); if (m) rows.push([l, m, ' cm', 0]); }
  return rows;
}
function renderReport() {
  const box = $('repBox'); $('repTitle').textContent = `${who()} progress report`;
  if (!S.plan && !doneList().length) { box.innerHTML = '<div class="empty"><p>Your report starts with your first workout.</p></div>'; return; }
  const R = report(repDays), opts = [[28, 'Last 4 weeks'], [91, 'Last 3 months'], [0, 'Since the start']];
  const word = R.pct == null ? '' : R.pct >= 90 ? 'Excellent consistency.' : R.pct >= 75 ? 'Good consistency.' : R.pct >= 50 ? 'Fair: aim for a workout (or the rest day) every day.' : 'Low: the plan waits for you, so pick it up again today.';
  const maxW = 7, rows = changeRows(R.from);
  box.innerHTML = `<div class="seg" role="group" aria-label="Report period">${opts.map(([d, l]) => `<button type="button" data-rp="${d}" aria-pressed="${repDays === d}">${l}</button>`).join('')}</div>
    <p class="meta">${R.span ? `${esc(long(R.from))} to ${esc(long(R.end))} · ${R.span} day${R.span > 1 ? 's' : ''}${R.paused ? ` (and ${R.paused} paused day${R.paused > 1 ? 's' : ''}, left out)` : ''}` : 'Nothing to report yet in this period.'}</p>
    <div class="stats">
      <div><b>${R.pct == null ? '–' : `${R.pct}%`}</b><span>Consistency: ${R.trained} of ${R.span} days done</span></div>
      <div><b>${R.cur}</b><span>Day streak now · best ${R.best}</span></div>
      <div><b>${R.sessions}</b><span>Training sessions · ${R.missed} day${R.missed === 1 ? '' : 's'} missed</span></div>
      <div><b>${R.extras.length}</b><span>Own activities (classes and more)</span></div>
      <div><b>${R.mins >= 60 ? `${Math.floor(R.mins / 60)} h ${R.mins % 60} min` : `${R.mins} min`}</b><span>Time trained, with own activities</span></div>
      ${R.cal ? `<div><b>${R.cal.toLocaleString('en-ZA')}</b><span>Calories burnt (where logged)</span></div>` : ''}
    </div>
    ${word ? `<p class="flag${R.pct >= 75 ? ' good' : ''}">${esc(word)}</p>` : ''}
    ${R.weeks.length ? `<div class="chart"><h3>Days done each week</h3><p>Monday to Sunday, out of 7. A dot above a bar is an own activity; grey is paused.</p>
      <div class="wbars" role="img" aria-label="Days done each week: ${R.weeks.map((w) => `${dm(w.m)} ${w.days}`).join(', ')}">${R.weeks.map((w) => `<div class="wb" title="Week of ${esc(dm(w.m))}: ${w.days} of 7 days${w.paused ? ` (${w.paused} paused)` : ''}${w.extras ? `, ${w.extras} extra${w.extras > 1 ? 's' : ''}` : ''}"><span class="wbi"><span class="x">${'•'.repeat(Math.min(w.extras, 5))}</span>${w.paused ? `<i class="pz" style="height:${(Math.min(w.paused, maxW - w.days) / maxW) * 100}%"></i>` : ''}<i style="height:${(w.days / maxW) * 100}%"></i></span><b>${w.days}</b><small>${esc(dm(w.m))}</small></div>`).join('')}</div></div>` : ''}
    ${Object.keys(R.byWhat).length ? `<div class="chart"><h3>Own activities</h3><ul class="info">${Object.entries(R.byWhat).sort((a, b) => b[1].n - a[1].n).map(([k, v]) => `<li><span>${esc(k)}</span><span>${v.n} time${v.n > 1 ? 's' : ''}${v.mins ? ` · ${v.mins} min` : ''}</span></li>`).join('')}</ul></div>` : ''}
    ${rows.length ? `<div class="chart"><h3>What changed</h3><ul class="info">${rows.map(([l, [a, z], u, good]) => { const d = z.v - a.v, better = good === 0 ? '' : d * good > 0 ? ' ✓' : ''; return `<li><span>${esc(l)}</span><span>${v1(a.v)}${u} → <b>${v1(z.v)}${u}</b> (${esc(signed(d, u))})${better}</span></li>`; }).join('')}</ul><p class="note">First and latest in this period.</p></div>` : ''}`;
  for (const btn of box.querySelectorAll('[data-rp]')) btn.onclick = () => { repDays = +btn.dataset.rp; renderReport(); };
}
// ---------- the report as a PDF: the phone's print screen, with a clean print layout ----------
$('pdfBtn').onclick = () => {
  const name = S.readOnly ? S.who.name : me.name, R = report(repDays);
  $('phName').textContent = `Apex Coaching · progress report for ${name}`;
  $('phMeta').textContent = `${R.span ? `${long(R.from)} to ${long(R.end)}` : ''} · made on ${long(today())}`;
  document.title = `Apex Coaching report, ${name}, ${today()}`;
  requestAnimationFrame(() => { window.print(); });
};
addEventListener('afterprint', () => { document.title = 'Apex Coaching'; });
function renderProgress() {
  charts = [];
  renderReport(); renderBody(); renderMeasures(); renderFat(); renderTests(); renderLifts();
  const draw = () => charts.forEach((f) => f());
  chartRO?.disconnect(); chartRO = new ResizeObserver(draw); chartRO.observe($('v-progress'));
  draw();
}
// the PDF shows the first weigh-in and the latest two, not every one
function printWeighIns(ws) {
  const pick = ws.length <= 3 ? ws : [ws[0], ...ws.slice(-2)];
  return `<div class="printonly chart"><h3>Weigh-ins</h3><p>The first one and the latest two${ws.length > 3 ? ` (${ws.length} in all)` : ''}.</p><table class="lifts"><thead><tr><th>Date</th><th class="r">kg</th></tr></thead><tbody>
    ${pick.map((x, i) => `<tr><td>${esc(long(x.date))}${ws.length > 3 && i === 0 ? ' (first)' : ''}</td><td class="r">${v1(x.kg)}</td></tr>`).join('')}</tbody></table></div>`;
}
// which body part a lift works: from its library demo, else from its name (test lifts: the move after "test:")
function bodyPartOf(name) {
  const d = demoFor(name) || demoFor(String(name).split(': ').slice(1).join(': '));
  if (d) return libGroup(d.key, d);
  const n = String(name).toLowerCase();
  if (/squat|lunge|deadlift|leg |hip thrust|glute|calf|step-up/.test(n)) return 'Legs and glutes';
  if (/bench|chest|fly|push-up|dip/.test(n)) return 'Chest';
  if (/row|pull|lat /.test(n)) return 'Back';
  if (/shoulder|overhead|lateral|arnold/.test(n)) return 'Shoulders';
  if (/curl|triceps|skull/.test(n)) return 'Arms';
  return 'Other';
}
// the PDF: the best lift for each body part (highest estimated best lift, since the start), no volume
function printBestByPart(lifts) {
  const best = {};
  for (const l of lifts) for (const p of l.pts) { const g = bodyPartOf(l.name); if (!best[g] || p.e1 > best[g].p.e1) best[g] = { l, p }; }
  const order = [...LIB_GROUPS, 'Other'].filter((g) => best[g]);
  if (!order.length) return '';
  return `<div class="printonly chart"><h3>Best lift per body part</h3><p>Since the start. The lift with the highest estimated best lift for each body part: weight × (1 + reps ÷ 30), from its best set.</p>
    <table class="lifts"><thead><tr><th>Body part</th><th>Lift</th><th class="r">Best set</th><th class="r">Estimated best</th><th class="r">Date</th></tr></thead><tbody>
    ${order.map((g) => { const { l, p } = best[g]; return `<tr><td><b>${esc(g)}</b></td><td>${esc(l.name)}</td><td class="r">${p.best.reps} × ${esc(kgTxt(p.best.kg))}</td><td class="r">${esc(kgTxt(p.e1))}</td><td class="r">${esc(fmt(p.date, { day: 'numeric', month: 'short' }))}</td></tr>`; }).join('')}
    </tbody></table></div>`;
}
function renderLifts() {
  $('progTitle').textContent = `${who()} lifts`;
  const lifts = S.plan ? liftData() : [], box = $('prog');
  if (!lifts.length) {
    box.innerHTML = `<div class="empty"><h3>No lifts logged yet</h3><p>Finish a workout with the weight (kg) filled in for your sets, and a chart for each lift appears here: your estimated best lift and your total volume, session by session.</p></div>`;
    return;
  }
  if (!lifts.some((l) => l.name === progLift)) progLift = lifts[0].name;
  const L = lifts.find((l) => l.name === progLift), pts = L.pts, first = pts[0], last = pts.at(-1);
  const bestEver = pts.reduce((a, p) => (p.e1 > a.e1 ? p : a), pts[0]);
  const change = last.e1 - first.e1, pct = first.e1 ? (change / first.e1) * 100 : 0;
  box.innerHTML = `${printBestByPart(lifts)}<div class="noprint">
    <div class="pick"><label>Lift<select id="liftSel">${lifts.map((l) => `<option value="${esc(l.name)}" ${l.name === progLift ? 'selected' : ''}>${esc(l.name)} (${l.pts.length})</option>`).join('')}</select></label></div>
    <div class="stats">
      <div><b>${esc(kgTxt(last.e1))}</b><span>Estimated best lift, last time</span></div>
      <div><b class="${change > 0 ? 'up' : ''}">${change > 0 ? '+' : ''}${esc(kgTxt(change))}</b><span>${pts.length > 1 ? `Since the first session (${pct > 0 ? '+' : ''}${Math.round(pct)}%)` : 'Log it again to see the change'}</span></div>
      <div><b>${esc(kgTxt(bestEver.best.kg))} × ${bestEver.best.reps}</b><span>Best set (${esc(fmt(bestEver.date, { day: 'numeric', month: 'short' }))})</span></div>
    </div>
    <div class="chart" id="c1"><h3>Estimated best lift</h3><p>From the best set each session: weight × (1 + reps ÷ 30). It goes up when you add reps or weight.</p><svg role="img" aria-label="${esc(L.name)}: estimated best lift by session"></svg></div>
    <div class="chart" id="c2"><h3>Total volume</h3><p>Every set's weight × reps, added up for the session. Lower in deload weeks, as planned.</p><svg role="img" aria-label="${esc(L.name)}: total volume by session"></svg></div>
    <details class="tbl"><summary>Every session of ${esc(L.name)}</summary>
      <table class="lifts"><thead><tr><th>Date</th><th>Sets (reps × kg)</th><th class="r">Best lift</th></tr></thead><tbody>
      ${[...pts].reverse().map((p) => `<tr><td>${esc(fmt(p.date, { day: 'numeric', month: 'short' }))}</td><td>${esc(p.sets.map((st) => `${st.reps} × ${st.kg}`).join(', '))}</td><td class="r">${esc(kgTxt(p.e1))}</td></tr>`).join('')}
      </tbody></table></details>
    <h3 style="font-size:19px;margin:18px 0 8px">All lifts</h3>
    <table class="lifts"><thead><tr><th>Lift</th><th class="r hs">Sessions</th><th class="r hs">First</th><th class="r">Latest</th><th class="r">Change</th></tr></thead><tbody>
    ${lifts.map((l) => { const a = l.pts[0].e1, b = l.pts.at(-1).e1; return `<tr><td><button type="button" data-lift="${esc(l.name)}">${esc(l.name)}</button></td><td class="r hs">${l.pts.length}</td><td class="r hs">${esc(kgTxt(a))}</td><td class="r">${esc(kgTxt(b))}</td><td class="r">${b > a ? '+' : ''}${esc(kgTxt(b - a))}</td></tr>`; }).join('')}
    </tbody></table></div>`;
  $('liftSel').onchange = (e) => { progLift = e.target.value; localStorage.setItem('ac-lift', progLift); renderProgress(); };
  charts.push(() => { if ($('c1')) { drawChart($('c1'), pts, 'e1', 'line'); drawChart($('c2'), pts, 'vol', 'bar'); } });
}
document.addEventListener('click', (e) => { const b = e.target.closest('[data-lift]'); if (b) { progLift = b.dataset.lift; localStorage.setItem('ac-lift', progLift); renderProgress(); scrollTo({ top: $('v-progress').offsetTop - 60 }); } });
function niceTicks(lo, hi, count = 4) {
  const span = hi - lo || Math.abs(hi) || 1, step0 = span / count, mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((k) => k >= step0);
  const a = Math.floor(lo / step) * step, b = Math.ceil(hi / step) * step, out = [];
  for (let v = a; v <= b + step / 2; v += step) out.push(Math.round(v * 100) / 100);
  return out;
}
// one series over time (x spaced by date), with a crosshair and tooltip: weight, test results
function timeChart(wrap, pts, tipText, opts = {}) {
  const svg = wrap?.querySelector('svg'); if (!svg) return;
  const W = svg.clientWidth || 300, H = opts.h || 200, L = 44, R = 14, Tp = 16, B = 28;
  const ts = pts.map((p) => parse(p.date).getTime()), vals = pts.map((p) => p.v);
  let lo = opts.zero ? 0 : Math.min(...vals), hi = Math.max(...vals);
  if (!opts.zero) { const padv = (hi - lo) * 0.2 || Math.abs(hi) * 0.05 || 1; lo -= padv; hi += padv; } else hi = hi * 1.15 || 1;
  const ticks = niceTicks(lo, hi); lo = ticks[0]; hi = ticks.at(-1);
  const t0 = Math.min(...ts), t1 = Math.max(...ts), pw = W - L - R, ph = H - Tp - B;
  const x = (i) => L + (t1 === t0 ? pw / 2 : ((ts[i] - t0) / (t1 - t0)) * pw);
  const y = (v) => Tp + ph - ((v - lo) / (hi - lo || 1)) * ph;
  const grid = ticks.map((t) => `<line x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}" stroke="var(--line)" stroke-width="1"/><text x="${L - 8}" y="${y(t) + 4}" text-anchor="end">${t}</text>`).join('');
  const every = Math.max(1, Math.ceil(pts.length / Math.max(2, Math.floor(pw / 70))));
  const xl = pts.map((p, i) => (i % every === 0 || i === pts.length - 1 && pts.length > 1 && (i % every) > every / 2 ? `<text x="${x(i)}" y="${H - 8}" text-anchor="middle">${esc(dm(p.date))}</text>` : '')).join('');
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i)},${y(p.v)}`).join('');
  const lp = pts.length - 1, lab = opts.short ? opts.short(pts[lp].v) : String(v1(pts[lp].v));
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.innerHTML = grid + xl + `<path d="${d}" fill="none" stroke="var(--redink)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`
    + pts.map((p, i) => `<circle cx="${x(i)}" cy="${y(p.v)}" r="4" fill="var(--redink)" stroke="var(--card)" stroke-width="2"/>`).join('')
    + `<text x="${Math.min(x(lp), W - R)}" y="${y(pts[lp].v) - 10}" text-anchor="end" style="fill:var(--ink);font-weight:700">${esc(lab)}</text>`
    + `<line class="cross" x1="0" x2="0" y1="${Tp}" y2="${Tp + ph}" stroke="var(--mut)" stroke-width="1" visibility="hidden"/><rect x="0" y="0" width="${W}" height="${H}" fill="transparent"/>`;
  let tip = wrap.querySelector('.tip'); if (!tip) { tip = document.createElement('div'); tip.className = 'tip'; tip.hidden = true; wrap.appendChild(tip); }
  const cross = svg.querySelector('.cross');
  const show = (ev) => {
    const r = svg.getBoundingClientRect(), mx = (ev.clientX - r.left) * (W / r.width);
    let i = 0, bd = Infinity; pts.forEach((_, k) => { const dd = Math.abs(x(k) - mx); if (dd < bd) { bd = dd; i = k; } });
    cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i)); cross.setAttribute('visibility', 'visible');
    tip.textContent = ''; const a = document.createElement('b'); a.textContent = tipText(pts[i].v, pts[i]); tip.append(a, document.createElement('br'), long(pts[i].date));
    tip.hidden = false;
    const wr = wrap.getBoundingClientRect();
    tip.style.left = `${Math.min(Math.max(r.left - wr.left + x(i) * (r.width / W), 90), wr.width - 90)}px`;
    tip.style.top = `${r.top - wr.top + y(pts[i].v) * (r.height / H) - 10}px`;
  };
  svg.onpointermove = show; svg.onpointerdown = show; svg.onpointerleave = () => { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); };
}
function drawChart(wrap, pts, key, kind) {
  const svg = wrap.querySelector('svg'), W = svg.clientWidth || 300, H = 240, L = 48, R = 12, Tp = 14, B = 28;
  const vals = pts.map((p) => p[key]);
  let lo = kind === 'bar' ? 0 : Math.min(...vals), hi = Math.max(...vals);
  if (kind === 'line') { const padv = (hi - lo) * 0.15 || hi * 0.1 || 1; lo = Math.max(0, lo - padv); hi += padv; }
  const ticks = niceTicks(lo, hi); lo = ticks[0]; hi = ticks.at(-1);
  const pw = W - L - R, ph = H - Tp - B;
  const x = (i) => L + (pts.length === 1 ? pw / 2 : (kind === 'bar' ? (i + 0.5) * (pw / pts.length) : (i / (pts.length - 1)) * pw));
  const y = (v) => Tp + ph - ((v - lo) / (hi - lo || 1)) * ph;
  const grid = ticks.map((t) => `<line x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}" stroke="var(--line)" stroke-width="1"/><text x="${L - 8}" y="${y(t) + 4}" text-anchor="end">${t >= 1000 ? `${Math.round(t / 100) / 10}k` : t}</text>`).join('');
  const every = Math.max(1, Math.ceil(pts.length / Math.max(2, Math.floor(pw / 70))));
  const xl = pts.map((p, i) => (i % every === 0 ? `<text x="${x(i)}" y="${H - 8}" text-anchor="middle">${esc(fmt(p.date, { day: 'numeric', month: 'short' }))}</text>` : '')).join('');
  let marks = '';
  if (kind === 'line') {
    const d = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i)},${y(p[key])}`).join('');
    marks = `<path d="${d}" fill="none" stroke="var(--redink)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>` +
      pts.map((p, i) => `<circle cx="${x(i)}" cy="${y(p[key])}" r="4" fill="var(--redink)" stroke="var(--card)" stroke-width="2"/>`).join('');
    const lp = pts.at(-1); marks += `<text x="${Math.min(x(pts.length - 1), W - R)}" y="${y(lp[key]) - 10}" text-anchor="end" style="fill:var(--ink);font-weight:700">${esc(kgTxt(lp[key]))}</text>`;
  } else {
    const bw = Math.max(4, Math.min(28, (pw / pts.length) * 0.6));
    marks = pts.map((p, i) => { const top = y(p[key]), base = y(0), h = Math.max(0, base - top), r = Math.min(4, h, bw / 2), cx = x(i) - bw / 2;
      return `<path d="M${cx},${base}V${top + r}Q${cx},${top} ${cx + r},${top}H${cx + bw - r}Q${cx + bw},${top} ${cx + bw},${top + r}V${base}Z" fill="var(--redink)" opacity="${workout(p.n).deload ? 0.45 : 1}"/>`; }).join('');
  }
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.innerHTML = grid + xl + marks + `<line class="cross" x1="0" x2="0" y1="${Tp}" y2="${Tp + ph}" stroke="var(--mut)" stroke-width="1" visibility="hidden"/><rect x="${L}" y="${Tp}" width="${pw}" height="${ph}" fill="transparent"/>`;
  let tip = wrap.querySelector('.tip'); if (!tip) { tip = document.createElement('div'); tip.className = 'tip'; tip.hidden = true; wrap.appendChild(tip); }
  const cross = svg.querySelector('.cross');
  const showTip = (ev) => {
    const r = svg.getBoundingClientRect(), mx = (ev.clientX - r.left) * (W / r.width);
    let i = 0, bd = Infinity; pts.forEach((_, k) => { const dd = Math.abs(x(k) - mx); if (dd < bd) { bd = dd; i = k; } });
    const p = pts[i];
    cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i)); cross.setAttribute('visibility', 'visible');
    tip.textContent = ''; const a = document.createElement('b'); a.textContent = kind === 'line' ? kgTxt(p.e1) : `${Math.round(p.vol)} kg`; tip.append(a, document.createElement('br'), `${fmt(p.date, { day: 'numeric', month: 'short' })} · best set ${p.best.reps} × ${p.best.kg} kg`);
    tip.hidden = false;
    const wr = wrap.getBoundingClientRect();
    tip.style.left = `${Math.min(Math.max(r.left - wr.left + x(i) * (r.width / W), 80), wr.width - 80)}px`;
    tip.style.top = `${r.top - wr.top + y(p[key]) * (r.height / H) - 10}px`;
  };
  svg.onpointermove = showTip; svg.onpointerdown = showTip; svg.onpointerleave = () => { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); };
}

// ---------- coach: clients ----------
// the WhatsApp messages are in public/messages.js; this fills them in for one client
let coachSet = { phone: null, bank: '' }; // the coach's settings (Clients tab)
const lastClients = new Map();            // the client list on screen, by id
const dLong = (d) => fmt(d, { weekday: 'long', day: 'numeric', month: 'long' });
const msgCtx = (c, x = {}) => { const s = c.summary || {}, a = x.intake || c.intake || {};
  return { first: firstName(c.name), name: c.name, username: c.username, pw: x.pw, url: location.origin, pkg: a.package, len: a.length, offer: !!a.offer, offerOpen: offerNow(), bank: coachSet.bank || '',
    sessName: s.lastSession?.name || '', sessNote: s.lastSession?.note || '', sessWhen: s.lastSession?.date === today() ? 'today' : 'yesterday',
    week: c.planAt ? (s.week ?? 0) : null, lastWeek: c.planAt && s.start && s.start < mondayOf(today()) ? (s.lastWeek ?? 0) : null, nextTest: s.nextTest ? dLong(s.nextTest) : '', planEnds: s.planEnds ? dLong(s.planEnds) : '', readyBy: dLong(!c.planAt && planDue((c.payments || []).map((p) => p.on), today())?.due || addDays(today(), 7)), // 7 days from their first payment
    payDue: (() => { const p = payStateOf(c); return p?.due ? dLong(p.due) : ''; })(), health: a.health || [], medical: a.medical || '', injuries: a.injuries || '', last: s.last ? dLong(s.last) : '', done14: s.done14 ?? 0, days14: s.days14 ?? 0, pauseDays: s.pauseDays ?? 0, movedTo: s.moved?.to ? dLong(s.moved.to) : '', ...skipInfo(s) }; };
const skipInfo = (s) => { const sk = (s.skips || []).filter((x) => x.date >= addDays(today(), -6)); return { skipCount: sk.length, skipWhy: [...new Set(sk.map((x) => SKIP[x.reason]?.toLowerCase()).filter(Boolean))].join(', ') }; };
// the WhatsApp quick link on each To do item: [flag, template, button]; done: tapping it also moves the item to Resolved (Undo brings it back)
const QUICK = [[/^Session done/, 'session', 'Send check-in', 'done'], [/^Weekly check-in/, 'checkin', 'Send check-in', 'done'], [/^Quiet/, 'quiet', 'Send check-in', 'done'], [/^Low consistency/, 'consistency', 'Send check-in', 'done'], [/^Skipped/, 'skipped', 'Send check-in', 'done'],
[/^Pauses over 2 weeks/, 'pauseLong', 'Send message'], [/^Health check/, 'doctor', "Ask for doctor's go-ahead"],
  [/^Asked to delete/, 'deleteAsk', 'Ask them to confirm'], [/^No plan 30 days/, 'goingAhead', 'Ask if going ahead'], [/^Has not logged in/, 'loginNudge', 'Send log-in reminder', 'done'],
  [/^Has not agreed/, 'agree', 'Send reminder', 'done'], [/^No plan yet/, 'answers', 'Send reminder', 'done'], [/^Plan ends/, 'renew', 'Ask to carry on', 'done']];
const quickBtn = (c, txt, key) => { const q = QUICK.find(([re]) => re.test(txt)); if (!q) return '';
  return `<a class="resbtn wa" href="${esc(waTo(phoneOf(c), MSG[q[1]](msgCtx(c))))}" target="_blank" rel="noopener"${q[3] ? ` data-wasent="${esc(key)}"` : ''}>💬 ${esc(q[2])}</a>`; };
const phoneOf = (c) => c.intake?.phone || null;
function showCred(c, pw, what, intake) {
  const phone = intake?.phone || null, text = MSG[what === 'Account created' ? 'welcome' : 'newPassword'](msgCtx(c, { pw, intake }));
  $('cred').innerHTML = `<div class="newcred"><b>${esc(what)}: ${esc(c.name)}</b>
    <span>Username <code>${esc(c.username)}</code></span><span>Temporary password <code>${esc(pw)}</code></span>
    <span class="note">This password is shown only now. Send it to them; they choose their own when they log in.</span>
    <details class="msg"><summary>See the message</summary><pre>${esc(text)}</pre></details>
    <div class="acts"><a class="btn" href="${esc(waTo(phone, text))}" target="_blank" rel="noopener">💬 Send ${phone ? `to ${esc(phoneShow(phone))} ` : ''}on WhatsApp</a> <button type="button" class="btn ghost" id="copyCred">Copy message</button></div></div>`;
  $('copyCred').onclick = async () => { try { await navigator.clipboard.writeText(text); $('copyCred').textContent = 'Copied'; } catch { $('copyCred').textContent = 'Copy did not work: select the text instead'; } };
  $('cred').scrollIntoView({ block: 'center' });
}

// ---- Dashboard charts (coach only). Colours: on track green, need you red, paused grey, not started amber:
// each shown with its name and number, never colour alone. Bars and rings grow in (skipped if the phone asks for less motion).
const DASH_COL = { ok: 'var(--ok)', need: 'var(--redink)', paused: '#8a8a8a', wait: '#b7791f' };
function weekStarts() { const t = today(), mon = addDays(t, -((parse(t).getDay() + 6) % 7)); return [...Array(8)].map((_, i) => addDays(mon, -7 * (7 - i))); }
function donut(parts, total, label) {
  const R = 52, C = 2 * Math.PI * R, live = parts.filter((p) => p.n > 0); let off = 0;
  const arcs = live.map((p) => { const len = (p.n / total) * C, gap = live.length > 1 ? 2 : 0;
    const a = `<circle class="arc" r="${R}" cx="70" cy="70" fill="none" stroke="${p.col}" stroke-width="18" style="--len:${Math.max(0, len - gap)};--C:${C}" stroke-dashoffset="${-off}" data-tip="${esc(`${p.label}: ${p.n} of ${total}`)}"/>`;
    off += len; return a; }).join('');
  return `<svg viewBox="0 0 140 140" class="donut" role="img" aria-label="${esc(parts.map((p) => `${p.label} ${p.n}`).join(', '))}">
    <circle r="${R}" cx="70" cy="70" fill="none" stroke="var(--soft)" stroke-width="18"/><g transform="rotate(-90 70 70)">${arcs}</g>
    <text x="70" y="70" text-anchor="middle" class="dn" data-count="${total}">${total}</text><text x="70" y="90" text-anchor="middle" class="dl">${esc(label)}</text></svg>`;
}
// the chart filter: all clients, clients with one goal, or one client (kept between visits)
const cOpen = new Set(); // client tiles left open
const resolved = new Set(JSON.parse(localStorage.getItem('ac-resolved') || '[]')); // To do items the coach has dealt with
const resolvedList = (items) => items.length ? `<details class="resd"><summary>Resolved (${items.length})</summary><ul>${items.map(([c, [, txt], key]) => `<li><span><b>${esc(c.name)}</b>: ${esc(txt.split(': ')[0].split(' (')[0])}</span><button type="button" class="resbtn" data-unres="${esc(key)}">Undo</button></li>`).join('')}</ul></details>` : '';
// what the coach does about each flag on the To do list
function todoFor(txt) {
  const r = [[/^Forgot their password/, 'tap New password, then send it to them on WhatsApp'],
    [/^Asked to delete/, 'ask them to confirm, then tap Delete account'],
    [/^Health check/, "ask for a doctor's go-ahead before they train (see their answers); tap Resolved once you have it"],
    [/^Under 18/, 'WhatsApp their parent or guardian, then tick Parent confirmed'],
    [/^New client/, 'tap Send welcome: their package, the total and your banking details'],
    [/^Build their plan: due today/, 'their plan is due today (the welcome promised 7 days): build and load it'],
    [/^Build their plan/, 'their payment is in: build their plan and load it by the date. Reminders at 7, 5, 3 and 1 day left: Resolved hides this one until the next'],
    [/^Plan overdue/, 'it was due 7 days after their payment: build and load their plan now'],
    [/^Session done/, 'Full support: check in after the session they ticked done'],
    [/^Weekly check-in/, 'send the weekly check-in on WhatsApp; a new one comes every Monday'],
    [/^Payment due/, 'send the reminder; tap Paid when the money is in'],
    [/^Payment late/, "more than 7 days: pause their program (the terms), then send the message; tap Paid when it's in (that ends the pause)"],
    [/^Pauses over 2 weeks/, 'the terms allow 2 weeks per package: talk to them, then OK it or agree the end date; tap Resolved once sorted (more pause days bring it back)'],
    [/^No plan 30 days/, "if they aren't going ahead, delete their account (the privacy notice promises this); if they are, tap Resolved"],
    [/^Send the payment details/, 'tap Send on WhatsApp and send it: their package, your banking details and the 7 days'],
    [/^Answers in/, 'build their plan from their answers'],
    [/^Plan finished/, 'build the next block'],
    [/^Plan ends/, 'start on the next block, or ask if they want to carry on'],
    [/^Quiet/, 'send a check-in, or add a pause if they are away'],
    [/^Has not logged in yet \(signed up\)/, 'send a log-in reminder (their username); if they lost the password, tap New password on their tile'],
    [/^Has not logged in/, 'send a log-in reminder; if they lost the password, tap New password on their tile'],
    [/^Has not agreed/, 'send a reminder to log in and tick the notice and terms'],
    [/^No plan yet/, 'remind them to answer the questions in the app'],
    [/^Low consistency/, 'send a check-in: is the plan too much for their week?'],
    [/^Skipped/, 'send a check-in: does the plan need a change or a pause?'],
    [/^Test day up next/, 'book it with them on WhatsApp, then tap Fill it in on the day']];
  return (r.find(([re]) => re.test(txt)) || [])[1] || '';
}
let dashFilter = localStorage.getItem('ac-dash') || 'all', dashLast = null;
const goalKey = (c) => String(c.intake?.goal || '').trim().toLowerCase();
function dashView(people, g) {
  dashLast = { people, g };
  const goals = new Map();
  for (const c of people) { const k = goalKey(c); if (!goals.has(k)) goals.set(k, { label: k ? String(c.intake.goal).trim() : 'No goal given yet', n: 0 }); goals.get(k).n++; }
  const opts = [['all', `All clients (${people.length})`]];
  const gOpts = [...goals.entries()].sort((a, b) => (a[0] === '') - (b[0] === '') || a[1].label.localeCompare(b[1].label)).map(([k, v]) => [`goal:${k}`, `${v.label} (${v.n})`]);
  const cOpts = [...people].sort((a, b) => a.name.localeCompare(b.name)).map((c) => [`client:${c.id}`, c.name]);
  if (![...opts, ...gOpts, ...cOpts].some(([v]) => v === dashFilter)) dashFilter = 'all';
  const pick = dashFilter === 'all' ? people
    : dashFilter.startsWith('goal:') ? people.filter((c) => goalKey(c) === dashFilter.slice(5))
      : people.filter((c) => `client:${c.id}` === dashFilter);
  const keep = (arr) => arr.filter((c) => pick.includes(c));
  const o = (list) => list.map(([v, l]) => `<option value="${esc(v)}"${v === dashFilter ? ' selected' : ''}>${esc(l)}</option>`).join('');
  return `<label class="dfilter">Show <select id="dashSel">${o(opts)}<optgroup label="By goal">${o(gOpts)}</optgroup><optgroup label="One client">${o(cOpts)}</optgroup></select></label>
    ${dashCharts(pick, { onTrack: keep(g.onTrack), attention: keep(g.attention), pausedNow: keep(g.pausedNow) }, pick.length === 1 ? pick[0] : null)}`;
}
document.addEventListener('change', (e) => {
  if (e.target.id !== 'dashSel' || !dashLast) return;
  dashFilter = e.target.value; localStorage.setItem('ac-dash', dashFilter);
  $('dashCharts').innerHTML = dashView(dashLast.people, dashLast.g);
  animateDash(true);
});
function dashCharts(people, g, one) {
  const notStarted = people.filter((c) => !c.planAt), need = g.attention.filter((c) => !c.summary?.pause && c.planAt);
  const parts = [
    { label: 'On track', n: g.onTrack.length, col: DASH_COL.ok },
    { label: 'Need you', n: need.length, col: DASH_COL.need },
    { label: 'Paused', n: g.pausedNow.length, col: DASH_COL.paused },
    { label: 'Not started', n: notStarted.length, col: DASH_COL.wait },
  ];
  const total = parts.reduce((a, p) => a + p.n, 0) || 1;
  const ws = weekStarts(), wk = ws.map((_, i) => people.reduce((a, c) => a + (c.summary?.weeks?.[i] || 0), 0));
  const top = Math.max(...wk, 1), best = wk.indexOf(Math.max(...wk));
  const bars = wk.map((v, i) => `<div class="vb${i === 7 ? ' now' : ''}" data-tip="${esc(`${v} workout${v === 1 ? '' : 's'} · week of ${fmt(ws[i], { day: 'numeric', month: 'short' })}${i === 7 ? ' (so far)' : ''}`)}">
      <span class="vv">${i === 7 || (i === best && v) ? v : ''}</span><i style="--h:${(v / top) * 100}%"></i><span class="vl">${i === 7 ? 'This wk' : esc(fmt(ws[i], { day: 'numeric', month: 'short' }))}</span></div>`).join('');
  const withPlan = people.filter((c) => c.planAt && c.summary?.pct14 != null).sort((a, b) => b.summary.pct14 - a.summary.pct14);
  const rows = withPlan.map((c) => { const v = c.summary.pct14, col = v >= 80 ? DASH_COL.ok : v >= 60 ? DASH_COL.wait : DASH_COL.need;
    return `<div class="hb" data-tip="${esc(`${c.name}: ${c.summary.done14} of ${c.summary.days14} days`)}"><span class="hn">${esc(firstName(c.name))}</span><span class="ht"><i style="--w:${v}%;background:${col}"></i></span><b>${v}%</b></div>`; }).join('');
  const thisWeek = wk[7], lastWeek = wk[6], diff = thisWeek - lastWeek;
  return `<div class="dgrid">
    <div class="chart dcard"><h3>${one ? esc(one.name) : 'Your clients'}</h3><p>${one ? 'Where they stand today' : 'Where everyone stands today'}${one ? '' : '. Each client is counted once'}${one ? '' : notStarted.some((c) => g.attention.includes(c)) ? ', so anyone not started shows there, not under Need you' : ''}.</p>
      <div class="dwrap">${donut(parts, total, total === 1 ? 'client' : 'clients')}
      <ul class="dleg">${parts.map((p) => `<li${p.n ? '' : ' class="zero"'}><i style="background:${p.col}"></i><span>${p.label}</span><b>${p.n}</b><small>${Math.round((p.n / total) * 100)}%</small></li>`).join('')}</ul></div></div>
    <div class="chart dcard"><h3>Workouts done</h3><p>${one ? esc(firstName(one.name)) : dashFilter === 'all' ? 'All clients' : `These ${people.length} clients`}, week by week. This week: <b>${thisWeek}</b>${lastWeek || thisWeek ? ` (${diff > 0 ? `<span class="up">▲ ${diff}</span>` : diff < 0 ? `<span class="down">▼ ${-diff}</span>` : 'same as'} ${diff ? 'on' : ''} last week)` : ''}.</p>
      <div class="vbars" role="img" aria-label="${esc(wk.map((v, i) => `${fmt(ws[i], { day: 'numeric', month: 'short' })}: ${v}`).join(', '))}">${bars}</div></div>
    ${rows ? `<div class="chart dcard wide"><h3>Consistency, last 14 days</h3><p>Days trained out of days on the plan (paused days left out). Green 80% and up, amber 60 to 79%, red under 60%.</p><div class="hbars">${rows}</div></div>` : ''}
  </div>`;
}
function clientViz(s) {
  const v = s.pct14, R = 22, C = 2 * Math.PI * R, col = v == null ? 'var(--line)' : v >= 80 ? DASH_COL.ok : v >= 60 ? DASH_COL.wait : DASH_COL.need;
  const ws = weekStarts(), top = Math.max(...s.weeks, 1);
  const strip = [...(s.strip || '')].map((k, i) => { const d = addDays(today(), i - 13);
    return `<i class="sd ${k === 'd' ? 'on' : k === 'p' ? 'pz' : ''}" title="${esc(`${fmt(d, { weekday: 'short', day: 'numeric', month: 'short' })}: ${k === 'd' ? 'workout done' : k === 'p' ? 'paused' : 'no workout'}`)}"></i>`; }).join('');
  return `<div class="cviz">
    <div class="ring" title="Last 14 days: ${v == null ? 'not started' : `${v}%`}"><svg viewBox="0 0 56 56"><circle r="${R}" cx="28" cy="28" fill="none" stroke="var(--soft)" stroke-width="6"/>
      <circle class="arc" r="${R}" cx="28" cy="28" fill="none" stroke="${col}" stroke-width="6" stroke-linecap="round" transform="rotate(-90 28 28)" style="--len:${((v || 0) / 100) * C};--C:${C}"/>
      <text x="28" y="32" text-anchor="middle">${v == null ? '–' : `${v}%`}</text></svg><small>14 days</small></div>
    <div class="spark"><div class="sb">${s.weeks.map((n, i) => `<i style="--h:${(n / top) * 100}%" title="${esc(`Week of ${fmt(ws[i], { day: 'numeric', month: 'short' })}: ${n} workout${n === 1 ? '' : 's'}`)}"></i>`).join('')}</div><small>Workouts a week, last 8 weeks</small></div>
    <div class="cstrip"><div>${strip}</div><small>Last 14 days: <i class="sd on"></i> done <i class="sd pz"></i> paused</small></div>
  </div>`;
}
function animateDash(chartsOnly) {
  const box = $('v-clients'); box.classList.remove('go');
  requestAnimationFrame(() => requestAnimationFrame(() => box.classList.add('go')));
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  for (const el of box.querySelectorAll(chartsOnly ? '#dashCharts [data-count]' : '.stats b, [data-count]')) {
    const to = +(el.dataset.count ?? el.textContent); if (!Number.isFinite(to) || calm || to < 2) continue;
    const t0 = performance.now(), run = (now) => { const k = Math.min(1, (now - t0) / 700); el.textContent = Math.round(to * (1 - (1 - k) ** 3)); if (k < 1) requestAnimationFrame(run); };
    el.textContent = '0'; requestAnimationFrame(run);
  }
  // tap or hover a bar, slice or row to see its number
  let tip = $('dash').querySelector(':scope > .tip');
  if (!tip) { tip = document.createElement('div'); tip.className = 'tip'; tip.hidden = true; $('dash').appendChild(tip); }
  const show = (e) => { const el = e.target.closest('#dash [data-tip]'); if (!el) { tip.hidden = true; return; }
    const r = el.getBoundingClientRect(), w = $('dash').getBoundingClientRect();
    tip.textContent = el.dataset.tip; tip.hidden = false;
    tip.style.left = `${Math.min(Math.max((e.clientX || r.left + r.width / 2) - w.left, 90), w.width - 90)}px`; tip.style.top = `${(e.clientY || r.top) - w.top - 12}px`; };
  $('dash').onpointermove = show; $('dash').onpointerdown = show; $('dash').onpointerleave = () => { tip.hidden = true; };
}
// which messages suit a client's package (no package chosen: all of them)
const msgFits = (k, pkg, via) => (k === 'joined' ? via === 'signup' : k === 'payment' && via === 'signup' ? false : !pkg || (k === 'checkin' ? pkg !== 'once6' : k === 'monthly' || k === 'latePause' ? !!PACKAGES[pkg]?.monthly : true)); // sign-ups get the welcome, not the payment details
// under 18: the parent or guardian, with a button to ask them to confirm
// monthly payments: the first one the coach ticks sets the date each month (see payState in packages.js)
const payStateOf = (c) => payState(c.intake?.package, c.intake?.length, (c.payments || []).map((p) => p.on), today());
function payBox(c) { // on a client's tile: tick each payment as it comes in (6-week programs: paid once-off, a record only, no flags)
  const a = c.intake || {}, pk = PACKAGES[a.package]; if (c.role === 'coach' || !pk) return '';
  const pays = c.payments || [], st = payStateOf(c), last = pays[pays.length - 1], dm = { day: 'numeric', month: 'short' }, L = lenOf(a.package, a.length);
  const line = !pk.monthly ? `Once-off payment: ${esc(a.package === 'once6' && L ? `${rands(pk.rand * L)} (${L === 1 ? '6 weeks' : `${L} × 6 weeks, back to back`})` : pk.price)}. ${pays.length ? '<b>Paid ✓</b>' : 'Tick it when it comes in.'}`
    : !st ? 'No payments ticked yet. Tick the first one when it comes in: its date sets their payment date each month.'
    : st.status === 'done' ? `All ${st.months} months paid ✓${a.offer ? ' (plus the free month)' : ''}`
    : `Paid ${st.paid}${st.months ? ` of ${st.months}` : ''} month${(st.months || st.paid) === 1 ? '' : 's'}. Next payment due <b>${esc(fmt(st.due, { weekday: 'short', ...dm }))}</b>${st.status === 'late' ? ' (late)' : st.status === 'due' ? (st.late > 0 ? ' (in the 7 days\' grace)' : ' (soon)') : ''}.`;
  return `<div class="set paybox"><h3>Payments</h3><p class="note">${line}</p>${pays.length ? `<p class="meta">Paid: ${pays.map((x) => esc(fmt(x.on, { ...dm, year: 'numeric' }))).join(', ')}</p>` : ''}
    ${st?.status === 'done' ? '' : `<div class="payrow"><label class="field">Paid on<input type="date" data-paydate="${c.id}" value="${today()}" max="${today()}"></label><button type="button" class="btn" data-paid="${c.id}">✓ Paid</button></div>`}
    ${last ? `<button type="button" class="linkish" data-payundo="${c.id}:${last.id}" data-when="${esc(fmt(last.on, dm))}">Undo the last payment (${esc(fmt(last.on, dm))})</button>` : ''}<p class="err" data-paymsg="${c.id}" role="alert"></p></div>`;
}
const PAUSE_DAYS = 14; // the terms: pauses move the end date by up to 2 weeks per package
// a sign-up who still has no plan 30 days on: the privacy notice says the coach deletes the account of anyone who doesn't go ahead
const STALE_DAYS = 30, staleSignup = (c) => c.role !== 'coach' && !c.disabled && !c.planAt && c.intake?.via === 'signup' && !(c.payments || []).length && !!c.createdAt && addDays(new Date(Date.parse(c.createdAt) + 2 * 3600e3).toISOString().slice(0, 10), STALE_DAYS) <= today();
const welcomeDue = (c) => c.role !== 'coach' && !c.disabled && c.intake?.via === 'signup' && !c.intake.welcomed; // a new client from the sign-up link
const welcomeRow = (c) => (c.intake?.via === 'signup' ? `<li><span>Signed up</span><span>${esc(long(c.intake.at.slice(0, 10)))}${c.intake.from ? ` (shared by ${esc(c.intake.from)})` : ''}<br>${c.intake.welcomed ? `✓ Welcome sent ${esc(fmt(c.intake.welcomed, { day: 'numeric', month: 'short' }))} <button type="button" class="linkish" data-unwelcome="${c.id}">Undo</button>` : `<a class="btn wa" href="${esc(waTo(phoneOf(c), MSG.joined(msgCtx(c))))}" target="_blank" rel="noopener" data-welcome="${c.id}">💬 Send welcome</a>`}</span></li>` : '');
const guardianDue = (c) => c.role !== 'coach' && !c.disabled && !!c.intake?.guardian && !c.intake.guardianConfirmed;
const guardianRow = (a, name, cid) => (a?.guardian ? `<li><span>Under 18</span><span>Parent or guardian: ${esc(a.guardian)}<br><a href="${esc(waTo(a.guardianPhone, MSG.guardian({ guardian: a.guardian, name })))}" target="_blank" rel="noopener">💬 Ask ${esc(firstName(a.guardian))} to confirm (${esc(phoneShow(a.guardianPhone))})</a>${cid == null ? '' : a.guardianConfirmed ? `<br>✓ Parent confirmed ${esc(fmt(a.guardianConfirmed, { day: 'numeric', month: 'short' }))} <button type="button" class="linkish" data-gundo="${cid}">Undo</button>` : `<br><button type="button" class="btn ghost" data-gconf="${cid}">✓ Parent confirmed</button>`}</span></li>` : '');
const contactRows = (c) => `${welcomeRow(c)}${guardianRow(c.intake, c.name, c.id)}${c.intake?.phone ? `<li><span>WhatsApp</span><span><a href="${esc(waTo(c.intake.phone, `Hi ${firstName(c.name)}! `))}" target="_blank" rel="noopener">${esc(phoneShow(c.intake.phone))}</a></span></li>` : ''}${c.intake?.package ? `<li><span>Package</span><span>${esc(pkgLine(c.intake.package, c.intake.length))}${offerFor(c.intake.package, c.intake.offer) ? `<br>🎁 ${esc(offerText(c.intake.package, c.intake.length))} (${esc(OFFER.label)})` : ''}</span></li>` : ''}${c.intake?.from ? `<li><span>Shared by</span><span>${esc(c.intake.from)}</span></li>` : ''}`;
function waMenu(c) {
  const ctx = msgCtx(c), phone = phoneOf(c);
  return `<details class="cpause wam"><summary>💬 WhatsApp messages</summary>
    <p class="note">Tap one: WhatsApp opens with the message ready${phone ? ` in ${esc(phoneShow(phone))}'s chat` : ''}. Check it, then send.${phone ? '' : ' <b>No WhatsApp number yet</b>: pick their chat when WhatsApp opens, and ask them to add their number in the app (My profile, My answers).'}${coachSet.bank ? '' : ' Add your banking details below (Sign-ups, packages and payments) so the payment messages include them.'}</p>
    <div class="acts">${TILE_MSGS.filter(([k]) => msgFits(k, c.intake?.package, c.intake?.via)).map(([k, label]) => `<a class="wa" href="${esc(waTo(phone, MSG[k](ctx)))}" target="_blank" rel="noopener">${esc(label)}</a>`).join('')}</div>
  </details>`;
}
function renderSettings() {
  const url = `${location.origin}/#join`, f = $('setForm');
  $('joinUrl').textContent = url; $('openJoin').href = url; $('shareJoin').href = waTo(null, MSG.packages({ url: location.origin, offerOpen: offerNow() }));
  $('friendUrl').textContent = friendLink(location.origin); $('openFriend').href = friendLink(location.origin);
  $('pkgList').innerHTML = `<pre class="pkgtxt">${esc(packagesList(offerNow()).replace(/\*/g, ''))}</pre>`;
  if (!f.dataset.filled) { f.dataset.filled = 1; $('stPhone').value = phoneShow(coachSet.phone); }
  // the banking details are never shown on this page (the coach's decision): they go into the payment messages by themselves, and Claude changes them
  $('stBankState').innerHTML = coachSet.bank ? '<b>Banking details: saved ✓</b> (hidden here). They go into your payment messages by themselves, with "Reference: Apex - " and the client\'s name. To change them, ask Claude.'
    : '<b>Banking details: not added yet.</b> Until they are, the payment messages say you will send them. To add them, ask Claude.';
  if (!coachSet.phone) $('stState').textContent = 'Add your WhatsApp number so the Message Breeze button reaches you.'; // otherwise leave "Saved." showing
}
$('copyFriend').onclick = async () => { try { await navigator.clipboard.writeText(friendLink(location.origin)); $('copyFriend').textContent = 'Copied'; } catch { $('copyFriend').textContent = 'Copy did not work: select the link instead'; } };
$('copyJoin').onclick = async () => { try { await navigator.clipboard.writeText(`${location.origin}/#join`); $('copyJoin').textContent = 'Copied'; } catch { $('copyJoin').textContent = 'Copy did not work: select the link instead'; } };
$('setForm').onsubmit = async (e) => {
  e.preventDefault(); $('stErr').textContent = ''; $('stState').textContent = '';
  try { const { settings } = await call('PUT', '/api/coach/settings', { phone: $('stPhone').value }); /* only the number: the banking details stay as they are */ coachSet = settings; $('setForm').dataset.filled = ''; renderSettings(); $('stState').textContent = 'Saved.'; renderClients(); }
  catch (err) { $('stErr').textContent = err.message; }
};
// the client management dashboard (the coach's decision): a tab after Clients with the To do (the same list and buttons) and the note
let gotoAfter = null, manageTodo = null;
const saveResolved = () => localStorage.setItem('ac-resolved', JSON.stringify([...resolved]));
function showManage() {
  const box = $('manageTodo'); if (!box || manageTodo == null) return;
  box.innerHTML = manageTodo || '<p class="set">✓ Nothing needs you right now.</p>'; const pend = $('pendNote'); if (pend) pend.hidden = !!manageTodo; // the list says it all
  for (const a of box.querySelectorAll('[data-wasent]')) a.addEventListener('click', () => setTimeout(() => { resolved.add(a.dataset.wasent); saveResolved(); renderClients(); }, 400));
  for (const a of box.querySelectorAll('[data-welcome]')) a.addEventListener('click', () => setTimeout(() => todoAct('POST', `/api/coach/clients/${a.dataset.welcome}/welcomed`, { sent: true }), 400));
  for (const x of box.querySelectorAll('[data-res],[data-unres]')) x.onclick = () => { if (x.dataset.res) resolved.add(x.dataset.res); else resolved.delete(x.dataset.unres); saveResolved(); renderClients(); };
  for (const x of box.querySelectorAll('[data-welcomed]')) x.onclick = () => todoAct('POST', `/api/coach/clients/${x.dataset.welcomed}/welcomed`, { sent: true });
  for (const x of box.querySelectorAll('[data-gconf]')) x.onclick = () => todoAct('POST', `/api/coach/clients/${x.dataset.gconf}/guardian`, { confirmed: true });
  for (const x of box.querySelectorAll('[data-paid]')) x.onclick = () => { x.disabled = true; todoAct('POST', `/api/coach/clients/${x.dataset.paid}/payments`, { date: today() }); };
  for (const x of box.querySelectorAll('[data-paypause]')) x.onclick = () => {
    if (!confirm(`Pause ${x.dataset.name}'s program for a late payment? Their next workout waits until you end the pause, and they can't end it themselves.`)) return;
    const t0 = today(); todoAct('POST', `/api/coach/clients/${x.dataset.paypause}/pauses`, { from: t0, to: addDays(t0, 89), reason: 'payment', note: '' }, 'They already have a pause now. End it first, then pause for the payment.');
  };
  for (const a of box.querySelectorAll('[data-goto]')) a.onclick = (e) => { e.preventDefault(); gotoAfter = a.dataset.goto; cOpen.add(a.dataset.goto); location.hash = 'clients'; }; // their tile, on the Clients tab
}
async function todoAct(method, path, data, busy) { try { await call(method, path, data); renderClients(); } catch (e) { alert(e.status === 409 && busy ? busy : e.message); renderClients(); } }
async function renderClients() {
  const list = $('clientList');
  if (!list.dataset.t) { list.dataset.t = 1; list.addEventListener('toggle', (e) => { const d = e.target; if (!d.dataset?.cid) return; d.open ? cOpen.add(d.dataset.cid) : cOpen.delete(d.dataset.cid); }, true); }
  try {
    const [{ clients, privacyVersion }, { settings }] = await Promise.all([call('GET', '/api/coach/clients'), call('GET', '/api/coach/settings')]);
    coachSet = settings; lastClients.clear(); for (const c of clients) lastClients.set(c.id, c);
    renderSettings();
    const payOf = (c) => (c.role === 'coach' || c.disabled ? null : payStateOf(c)?.status);
    waiting = { newClients: clients.filter(welcomeDue).length, guardians: clients.filter(guardianDue).length, payDue: clients.filter((c) => payOf(c) === 'due').length, payLate: clients.filter((c) => payOf(c) === 'late').length };
    const due = clients.filter((c) => c.role !== 'coach' && !c.disabled && !c.planAt).map((c) => planDue((c.payments || []).map((p) => p.on), today())).filter(Boolean);
    Object.assign(waiting, { plans: due.length, plansLate: due.filter((d) => d.left < 0).length }); showPending();
    const t = today(), ago = (d) => { const n = Math.round((parse(t) - parse(d)) / 864e5); return n <= 0 ? 'today' : n === 1 ? 'yesterday' : `${n} days ago`; };
    // what needs the coach: most urgent first
    const rawFlags = (c) => {
      const f = [], s = c.summary || {}, waitTest = !!(c.planAt && !s.pause && (s.testUp || (s.moved && s.moved.to <= today())));
      if (c.role === 'coach') return f;
      if (c.resetAsked) f.push(['bad', `Forgot their password (${fmt(c.resetAsked.slice(0, 10), { day: 'numeric', month: 'short' })}): tap New password and send it to them`, 0]);
      if (c.consent?.deleteAsked) f.push(['bad', `Asked to delete their account (${fmt(c.consent.deleteAsked.slice(0, 10), { day: 'numeric', month: 'short' })})`, 0]);
      if (c.disabled) f.push(['off', 'Switched off', 9]);
      else if (c.mustChange) f.push(['warn', c.intake?.via === 'signup' ? 'Has not logged in yet (signed up)' : 'Has not logged in yet', 3]);
      else if (!c.consent?.version || c.consent.version < privacyVersion) f.push(['warn', 'Has not agreed to the privacy notice and terms yet', 2]);
      if (s.pause) f.push(['off', `⏸️ Paused until ${fmt(s.pause.to, { day: 'numeric', month: 'short' })} (${REASON[s.pause.reason].toLowerCase()})`, 8]);
      if (welcomeDue(c)) f.push(['bad', 'New client: send the welcome message (their package, the total and your banking details)', 0, 'sticky']);
      if (staleSignup(c)) f.push(['warn', 'No plan 30 days after signing up: delete their account?', 4]);
      const pay = payStateOf(c), dm = { day: 'numeric', month: 'short' }; // only Paid clears these
      if (pay?.status === 'late') f.push(['bad', `Payment late: due ${fmt(pay.due, dm)} (${pay.late} days ago)`, 0, 'sticky']);
      else if (pay?.status === 'due') f.push(['warn', `Payment due ${fmt(pay.due, dm)}${pay.late > 0 ? ` (${pay.late} day${pay.late === 1 ? '' : 's'} late)` : pay.late === 0 ? ' (today)' : ''}`, 2, 'sticky']);
      if (s.pauseDays > PAUSE_DAYS) f.push(['warn', `Pauses over 2 weeks: ${s.pauseDays} days on this package`, 4]); // the terms: up to 2 weeks per package, longer needs the coach's OK
      if (guardianDue(c)) f.push(['bad', 'Under 18: confirm with their parent or guardian before they start', 0, 'sticky']);
      if (healthYes(c.intake).length) f.push(['bad', `Health check: ${healthYes(c.intake).length} yes: get a doctor's go-ahead`, 0]);
      const pd = c.planAt ? null : planDue((c.payments || []).map((p) => p.on), t); // paid, no plan yet: reminders at 7, 5, 3 and 1 day left (Resolved hides one until the next); due today and overdue stay until their plan is loaded
      if (!c.planAt && !pd && c.intake && c.intake.via !== 'signup') f.push(['bad', 'Send the payment details: package and banking details', 1]);
      if (pd) f.push(pd.left < 0 ? ['bad', `Plan overdue: due ${fmt(pd.due, dm)} (${-pd.left} day${pd.left === -1 ? '' : 's'} ago)`, 0, 'sticky']
        : pd.left === 0 ? ['bad', `Build their plan: due today (${fmt(pd.due, dm)})`, 0, 'sticky']
        : [pd.left <= 3 ? 'bad' : 'warn', `Build their plan: ${pd.left} day${pd.left === 1 ? '' : 's'} left (due ${fmt(pd.due, dm)})`, pd.left <= 3 ? 0 : 2]);
      if (!c.planAt && !c.intake) f.push(['warn', 'No plan yet: waiting for their answers', 5]);
      else if (!c.planAt && !pd) f.push(['bad', 'Answers in: ready for their plan', 1]);
      else if (s.planLeft != null && s.planLeft <= 0) f.push(['bad', 'Plan finished: build the next block', 1]);
      else if (s.planLeft != null && s.planLeft <= 14) f.push(['warn', `Plan ends ${fmt(s.planEnds, { day: 'numeric', month: 'short' })} (${s.planLeft} workout${s.planLeft === 1 ? '' : 's'} left)`, 3]);
      else if (s.pause) { /* nothing to chase while paused */ }
      else if (waitTest) { /* they wait for the coach to fill in their test day: not quiet */ }
      else if (s.quietDays >= 3) f.push(['bad', s.last ? `Quiet: last workout ${ago(s.last)}` : `Quiet: no workout for ${s.quietDays} days`, 1]);
      else if (s.pct14 != null && s.pct14 < 60 && s.days14 >= 7) f.push(['warn', `Low consistency: ${s.pct14}% in 14 days`, 4]);
      const sk7 = (s.skips || []).filter((x) => x.date >= addDays(t, -6)); // skipped in the last 7 days, newest first
      if (sk7.length) f.push([sk7.some((x) => x.reason === 'injured' || x.reason === 'sick') ? 'bad' : 'warn', `Skipped ${sk7.length === 1 ? 'a workout' : `${sk7.length} workouts`} (${[...new Set(sk7.map((x) => SKIP[x.reason].toLowerCase()))].join(', ')}): ${sk7.map((x) => `${fmt(x.date, { day: 'numeric', month: 'short' })}${x.note ? ` "${x.note}"` : ''}`).join('; ')}`, 2]);
      // the weekly check-in (the coach's decision: everyone on a Monday). From Monday until it's sent that week; not 6-week programs (their follow-up is at the end), not while paused
      if (c.planAt && !s.pause && s.start && s.start <= t && msgFits('checkin', c.intake?.package, c.intake?.via)) f.push(['warn', `Weekly check-in (Mon ${fmt(mondayOf(t), { day: 'numeric', month: 'short' })})`, 4]);
      // Full support: a check-in after each session they tick done (today's or yesterday's latest), until it's sent
      const ls = s.lastSession; if (c.planAt && c.intake?.package === 'full' && ls && ls.date >= addDays(t, -1)) f.push(['warn', `Session done: ${ls.name || 'a workout'} (${ls.date === t ? 'today' : 'yesterday'})${ls.note ? `: "${ls.note}"` : ''}`, 3]);
      // test days are the coach's to fill in: up next (or a moved one that is due), the client waits for him
      if (waitTest) f.push(['warn', `Test day up next (${s.testUp ? fmt(s.testUp.on, { weekday: 'short', day: 'numeric', month: 'short' }) : `moved to ${fmt(s.moved.to, { day: 'numeric', month: 'short' })}`}): book it with them, then fill it in from their dashboard`, 3, 'sticky']);
      return f;
    };
    // the coach can mark a To do item Resolved; it comes back by itself if the situation changes
    const fkey = (c, [, txt]) => { const kind = txt.split(': ')[0].split(' (')[0].replace(/^Plan ends.*/, 'Plan ends').replace(/^Skipped.*/, 'Skipped').replace(/^Test day moved.*/, 'Test day moved'), s = c.summary || {};
      const anchor = { 'Pauses over 2 weeks': s.pauseDays, 'No plan 30 days after signing up': c.createdAt, 'Forgot their password': c.resetAsked, 'Asked to delete their account': c.consent?.deleteAsked, 'Health check': c.intake?.at, 'Answers in': c.intake?.at, 'Send the payment details': c.intake?.at, 'Build their plan': (() => { const p = planDue((c.payments || []).map((x) => x.on), t); return p ? `${p.due}/${planReminder(p.left)}` : ''; })(),
        'Plan finished': s.planEnds, 'Plan ends': s.planEnds, Quiet: s.last || 'none', 'Low consistency': mondayOf(t), 'Weekly check-in': mondayOf(t), 'Session done': s.lastSession ? `${s.lastSession.date}/${s.lastSession.n}` : '', Skipped: s.skips?.[0]?.date, 'Test day moved': s.moved?.to, 'Has not agreed to the privacy notice and terms yet': privacyVersion }[kind] || '';
      return `${c.id}|${kind}|${anchor}`; };
    const flags = (c) => rawFlags(c).filter((x) => x[0] === 'off' || x[3] === 'sticky' || !resolved.has(fkey(c, x))); // sticky: only their own button clears it
    const resolvedNow = clients.flatMap((c) => rawFlags(c).filter((x) => x[0] !== 'off' && resolved.has(fkey(c, x))).map((x) => [c, x, fkey(c, x)]));
    const rank = (c) => (c.role === 'coach' ? -1 : Math.min(99, ...flags(c).map((x) => x[2])));
    const sorted = [...clients].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
    const people = clients.filter((c) => c.role !== 'coach' && !c.disabled), attention = people.filter((c) => flags(c).some((x) => x[0] !== 'off'));
    const pausedNow = people.filter((c) => c.summary?.pause);
    const onTrack = people.filter((c) => c.planAt && !flags(c).length);
    const tested = people.filter((c) => c.summary?.nextTest && Math.round((parse(c.summary.nextTest) - parse(t)) / 864e5) <= 7);
    const todoBlock0 = attention.length ? `<div class="set todo" id="todo"><h3>To do (${attention.length} client${attention.length === 1 ? '' : 's'})</h3><p class="meta">Most urgent first. Tap a name to open their tile.</p><ul>${[...attention].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name)).map((c) => `<li><a href="#clients" data-goto="${c.id}">${esc(c.name)}</a>${flags(c).filter((x) => x[0] !== 'off').map(([k, txt]) => `<span class="tdo ${k}${/^(Send the payment details|Under 18|New client|Forgot their password|Payment due|Payment late|Test day up next)/.test(txt) || quickBtn(c, txt, '') ? ' two' : ''}"><span><b>${esc(/^(Skipped|Test day up next|Pauses over|Payment due|Payment late|Build their plan|Plan overdue|Weekly check-in|Session done)/.test(txt) ? txt.replace(/: book it with them.*$/, '') : txt.split(': ')[0].split(' (')[0])}</b>${todoFor(txt) ? ` <em>→ ${esc(todoFor(txt))}</em>` : ''}</span>${/^(No plan 30 days|Asked to delete)/.test(txt) ? `<span class="tbtns">${quickBtn(c, txt, fkey(c, [k, txt]))}<button type="button" class="resbtn" data-del="${c.id}" data-name="${esc(c.name)}">🗑️ Delete account</button><button type="button" class="resbtn" data-res="${esc(fkey(c, [k, txt]))}">✓ Resolved</button></span>` : /^(Build their plan: due today|Plan overdue)/.test(txt) ? '' : /^Test day up next/.test(txt) ? `<span class="tbtns"><a class="resbtn wa" href="${esc(waTo(phoneOf(c), MSG.testDay(msgCtx(c))))}" target="_blank" rel="noopener">💬 Book the test</a><button type="button" class="resbtn" data-tests="${c.id}">📋 Fill it in</button></span>` : /^Payment due/.test(txt) ? `<span class="tbtns"><a class="resbtn wa" href="${esc(waTo(phoneOf(c), MSG.monthly(msgCtx(c))))}" target="_blank" rel="noopener">💬 Send reminder</a><button type="button" class="resbtn" data-paid="${c.id}">✓ Paid</button></span>` : /^Payment late/.test(txt) ? `<span class="tbtns">${c.summary?.pause?.reason === 'payment' ? `<a class="resbtn wa" href="${esc(waTo(phoneOf(c), MSG.latePause(msgCtx(c))))}" target="_blank" rel="noopener">💬 Send message</a>` : c.planAt ? `<button type="button" class="resbtn" data-paypause="${c.id}" data-name="${esc(firstName(c.name))}">⏸️ Pause program</button>` : ''}<button type="button" class="resbtn" data-paid="${c.id}">✓ Paid</button></span>` : /^Forgot their password/.test(txt) ? `<span class="tbtns"><button type="button" class="resbtn" data-reset="${c.id}">🔑 New password</button><button type="button" class="resbtn" data-res="${esc(fkey(c, [k, txt]))}">✓ Resolved</button></span>` : quickBtn(c, txt, '') ? `<span class="tbtns">${quickBtn(c, txt, fkey(c, [k, txt]))}<button type="button" class="resbtn" data-res="${esc(fkey(c, [k, txt]))}">✓ Resolved</button></span>` : /^New client/.test(txt) ? `<span class="tbtns"><a class="resbtn wa" href="${esc(waTo(phoneOf(c), MSG.joined(msgCtx(c))))}" target="_blank" rel="noopener" data-welcome="${c.id}">💬 Send welcome</a><button type="button" class="resbtn" data-welcomed="${c.id}">✓ Sent</button></span>` : /^Under 18/.test(txt) ? `<span class="tbtns"><a class="resbtn wa" href="${esc(waTo(c.intake.guardianPhone, MSG.guardian({ guardian: c.intake.guardian, name: c.name })))}" target="_blank" rel="noopener">💬 Ask ${esc(firstName(c.intake.guardian))}</a><button type="button" class="resbtn" data-gconf="${c.id}">✓ Parent confirmed</button></span>` : /^Send the payment details/.test(txt) ? `<span class="tbtns"><a class="resbtn wa" href="${esc(waTo(phoneOf(c), MSG.payment(msgCtx(c))))}" target="_blank" rel="noopener" data-wasent="${esc(fkey(c, [k, txt]))}">💬 Send on WhatsApp</a><button type="button" class="resbtn" data-res="${esc(fkey(c, [k, txt]))}">✓ Resolved</button></span>` : `<button type="button" class="resbtn" data-res="${esc(fkey(c, [k, txt]))}">✓ Resolved</button>`}</span>`).join('')}</li>`).join('')}</ul>${resolvedList(resolvedNow)}</div>` : people.length ? `<p class="flag good">Everyone is on track.</p>${resolvedNow.length ? `<div class="set todo">${resolvedList(resolvedNow)}</div>` : ''}` : '';
    const todoBlock = todoBlock0; manageTodo = todoBlock.replace('id="todo"', 'id="manageTodoList"'); showManage();
    $('dash').innerHTML = `<div class="stats">
        <div><b>${people.length}</b><span>Active clients</span></div>
        <div><b>${onTrack.length}</b><span>On track</span></div>
        ${attention.length ? `<a href="#clients" class="tolink" data-todo><b>${attention.length}</b><span>Need you · see what to do ›</span></a>` : `<div><b>0</b><span>Need you</span></div>`}
        <div><b>${tested.length}</b><span>Test day within 7 days</span></div>
        ${pausedNow.length ? `<div><b>${pausedNow.length}</b><span>Paused now</span></div>` : ''}
      </div>
      ${todoBlock}
      ${people.length ? `<div id="dashCharts">${dashView(people, { onTrack, attention, pausedNow })}</div>` : ''}`;
    list.innerHTML = sorted.map((c) => { const s = c.summary || {}, fl = flags(c);
      return `<details class="client tile${fl.some((x) => x[0] === 'bad') ? ' needs' : ''}" data-cid="${c.id}"${cOpen.has(String(c.id)) ? ' open' : ''}>
      <summary><div class="top"><span><b class="cname">${esc(c.name)}</b>${c.role === 'coach' ? ' <small>you</small>' : ''}</span>${fl.some((x) => x[0] === 'bad') ? '<span class="pill bad">Needs you</span>' : ''}</div>
      ${c.planAt ? `<ul class="info dsum basic">
        <li><span>Workouts this week</span><span>${s.week ?? 0}</span></li>
        <li><span>Streak</span><span>${s.streak ? `${s.streak} day${s.streak === 1 ? '' : 's'}` : '0'}</span></li>
        <li><span>Start</span><span>${s.start ? esc(fmt(s.start, { day: 'numeric', month: 'short', year: 'numeric' })) : '–'}</span></li>
        <li><span>End</span><span>${s.planEnds ? esc(fmt(s.planEnds, { day: 'numeric', month: 'short', year: 'numeric' })) : '–'}</span></li>
      </ul>` : '<p class="note">No plan yet.</p>'}</summary>
      <div class="tbody">
      ${fl.length ? `<div>${fl.map(([k, txt]) => `<span class="pill ${k}">${esc(txt)}</span>`).join('')}</div>` : c.planAt ? '<div><span class="pill ok">On track</span></div>' : ''}
      ${c.planAt && s.weeks ? clientViz(s) : ''}
      ${c.planAt ? `<ul class="info dsum">
        <li><span>Workouts done</span><span>${c.done}</span></li>
        <li><span>Last workout</span><span>${s.last ? `${esc(ago(s.last))} · ${esc(fmt(s.last, { weekday: 'short', day: 'numeric', month: 'short' }))}` : 'None yet'}</span></li>
        <li><span>Last 14 days</span><span>${s.pct14 == null ? '–' : `${s.pct14}% (${s.done14} of ${s.days14} days)`}</span></li>
        ${s.next ? `<li><span>Up next</span><span>${esc(s.next)}</span></li>` : ''}
        ${s.skips?.length ? `<li><span>Skipped (14 days)</span><span>${s.skips.map((x) => `${esc(fmt(x.date, { day: 'numeric', month: 'short' }))}: ${esc(skipWhy(x))}`).join('<br>')}</span></li>` : ''}
        ${s.moved ? `<li><span>Test day moved</span><span>to ${esc(fmt(s.moved.to, { weekday: 'short', day: 'numeric', month: 'short' }))}: ${esc(skipWhy(s.moved))}</span></li>` : ''}
        ${s.nextTest ? `<li><span>Next test day</span><span>${esc(fmt(s.nextTest, { weekday: 'short', day: 'numeric', month: 'short' }))}${s.nextTest === t ? ' (today)' : ''}</span></li>` : ''}
        <li><span>Username</span><span>${esc(c.username)}</span></li>${contactRows(c)}
      </ul>` : `<ul class="info dsum"><li><span>Username</span><span>${esc(c.username)}</span></li>${contactRows(c)}</ul>`}
      <div class="acts">${c.planAt ? `<button type="button" data-edit="${c.id}">✏️ ${c.role === 'coach' ? 'Edit my plan' : 'Edit plan'}</button>` : ''}${c.role === 'coach' ? '' : `<button type="button" data-view="${c.id}">View their plan</button>${c.planAt ? `<button type="button" data-tests="${c.id}">📋 Tests and assessments</button>` : ''}<button type="button" data-reset="${c.id}">New password</button><button type="button" data-off="${c.id}" data-now="${c.disabled ? 1 : 0}">${c.disabled ? 'Switch on' : 'Switch off'}</button><button type="button" class="danger" data-del="${c.id}" data-name="${esc(c.name)}">Delete</button>`}</div>
      ${c.role === 'coach' ? '' : waMenu(c)}
      ${c.intake ? `<details class="cpause"><summary>Their answers (${esc(fmt(c.intake.at.slice(0, 10), { day: 'numeric', month: 'short' }))})</summary>${answersList(c.intake)}</details>` : ''}
      ${payBox(c)}
      ${c.role === 'coach' || !c.planAt ? '' : s.pause?.reason === 'payment' ? `<div class="acts"><button type="button" class="btn" data-payend="${c.id}:${s.pause.id}">▶️ Payment is in: end the pause</button></div>` : `<div class="acts"><button type="button" class="btn ghost" data-paypause="${c.id}" data-name="${esc(firstName(c.name))}">⏸️ Pause: payment late</button></div><p class="err" data-payerr="${c.id}" role="alert"></p>`}
      ${c.role === 'coach' ? '' : `<details class="cpause"><summary>Add a pause (holiday, illness, injury)</summary><div class="xadd">
        <label class="field">First day<input class="inp" type="date" data-pf value="${t}"></label><label class="field">Last day<input class="inp" type="date" data-pt value="${addDays(t, 6)}"></label>
        <label class="field">Reason<select class="inp" data-pw><option value="">Choose</option>${reasonOpts()}</select></label>
        <label class="field">Note (optional)<input class="inp" data-pn maxlength="120"></label>
        <button type="button" class="btn ghost" data-cpause="${c.id}">Pause ${esc(firstName(c.name))}'s plan</button></div><p class="err" role="alert"></p></details>`}
    </div></details>`; }).join('');
    animateDash();
    const dash = $('dash');
    const welcomed = async (id, sent) => { try { await call('POST', `/api/coach/clients/${id}/welcomed`, { sent }); renderClients(); } catch (e) { alert(e.message); } };
    for (const a of document.querySelectorAll('#v-clients [data-welcome]')) a.addEventListener('click', () => setTimeout(() => welcomed(a.dataset.welcome, true), 400)); // WhatsApp opens; the flag clears
    for (const b of document.querySelectorAll('#v-clients [data-welcomed], #v-clients [data-unwelcome]')) b.onclick = () => welcomed(b.dataset.welcomed || b.dataset.unwelcome, !!b.dataset.welcomed);
    for (const a of dash.querySelectorAll('[data-wasent]')) a.addEventListener('click', () => { // WhatsApp opens; the item moves to Resolved (Undo brings it back)
      setTimeout(() => { resolved.add(a.dataset.wasent); localStorage.setItem('ac-resolved', JSON.stringify([...resolved])); renderClients(); }, 400);
    });
    for (const x of dash.querySelectorAll('[data-res],[data-unres]')) x.onclick = () => {
      if (x.dataset.res) resolved.add(x.dataset.res); else resolved.delete(x.dataset.unres);
      localStorage.setItem('ac-resolved', JSON.stringify([...resolved])); renderClients();
    };
    dash.querySelector('[data-todo]')?.addEventListener('click', (e) => { e.preventDefault(); $('todo')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
    for (const a of dash.querySelectorAll('[data-goto]')) a.onclick = (e) => {
      e.preventDefault(); const d = list.querySelector(`[data-cid="${a.dataset.goto}"]`); if (!d) return;
      d.open = true; cOpen.add(a.dataset.goto); d.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    if (gotoAfter && view() === 'clients') { const d = list.querySelector(`[data-cid="${gotoAfter}"]`); gotoAfter = null; if (d) { d.open = true; setTimeout(() => d.scrollIntoView({ block: 'start' }), 50); } }
    for (const b of document.querySelectorAll('#v-clients [data-gconf], #v-clients [data-gundo]')) b.onclick = async () => { // under 18: the parent confirmed (or undo)
      const yes = !!b.dataset.gconf;
      try { await call('POST', `/api/coach/clients/${b.dataset.gconf || b.dataset.gundo}/guardian`, { confirmed: yes }); renderClients(); } catch (e) { alert(e.message); }
    };
    for (const b of document.querySelectorAll('#v-clients [data-paypause]')) b.onclick = async () => { // the terms: 7 days late, then the program waits (on the tile and in To do)
      if (!confirm(`Pause ${b.dataset.name}'s program for a late payment? Their next workout waits until you end the pause, and they can't end it themselves.`)) return;
      const t0 = today(), err = list.querySelector(`[data-payerr="${b.dataset.paypause}"]`), say = (m) => (err && list.contains(b) ? (err.textContent = m) : alert(m));
      try { await call('POST', `/api/coach/clients/${b.dataset.paypause}/pauses`, { from: t0, to: addDays(t0, 89), reason: 'payment', note: '' }); renderClients(); }
      catch (e) { say(e.status === 409 ? 'They already have a pause now. End it first, then pause for the payment.' : e.message); }
    };
    for (const b of document.querySelectorAll('#v-clients [data-paid]')) b.onclick = async () => { // a payment is in (the date on the tile, or today from To do)
      const id = b.dataset.paid, inp = b.closest('.paybox')?.querySelector('[data-paydate]'), msg = list.querySelector(`[data-paymsg="${id}"]`);
      b.disabled = true;
      try { await call('POST', `/api/coach/clients/${id}/payments`, { date: inp?.value || today() }); renderClients(); }
      catch (e) { b.disabled = false; if (msg && b.closest('.paybox')) msg.textContent = e.message; else alert(e.message); }
    };
    for (const b of list.querySelectorAll('[data-payundo]')) b.onclick = async () => {
      const [cid, pid] = b.dataset.payundo.split(':');
      if (!confirm(`Undo the payment of ${b.dataset.when}?`)) return;
      try { await call('DELETE', `/api/coach/clients/${cid}/payments/${pid}`); renderClients(); } catch (e) { alert(e.message); }
    };
    for (const b of list.querySelectorAll('[data-payend]')) b.onclick = async () => {
      const [cid, pid] = b.dataset.payend.split(':');
      try { await call('PATCH', `/api/coach/clients/${cid}/pauses/${pid}`); renderClients(); } catch (e) { alert(e.message); }
    };
    for (const b of list.querySelectorAll('[data-cpause]')) b.onclick = async () => {
      const box = b.closest('details'), v = (q) => box.querySelector(q).value, err = box.querySelector('.err');
      if (!v('[data-pw]')) { err.textContent = 'Choose a reason.'; return; }
      try { await call('POST', `/api/coach/clients/${b.dataset.cpause}/pauses`, { from: v('[data-pf]'), to: v('[data-pt]'), reason: v('[data-pw]'), note: v('[data-pn]') }); renderClients(); }
      catch (e) { err.textContent = e.message; }
    };
  } catch (err) { list.innerHTML = `<p class="err">${esc(err.message)}</p>`; }
  renderBackups();
  try { const { key } = await call('GET', '/api/coach/key'); $('keyState').textContent = key ? `A key was made on ${fmt(key.createdAt.slice(0, 10), { day: 'numeric', month: 'long', year: 'numeric' })}.` : 'No key yet.'; } catch { /* */ }
}
$('newClient').onsubmit = async (e) => {
  e.preventDefault(); $('ncErr').textContent = '';
  try {
    const r = await call('POST', '/api/coach/clients', { name: $('ncName').value, username: $('ncUser').value });
    $('ncName').value = $('ncUser').value = '';
    showCred(r.client, r.tempPassword, 'Account created'); renderClients();
  } catch (err) { $('ncErr').textContent = err.message; }
};
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-view],[data-tests],[data-edit],[data-reset],[data-off],[data-del]');
  if (!b || me?.role !== 'coach') return;
  try {
    if (b.dataset.view) return viewClient(+b.dataset.view);
    if (b.dataset.tests) return viewClient(+b.dataset.tests, 'tests');
    if (b.dataset.edit) return openEdit(+b.dataset.edit);
    if (b.dataset.reset) { if (!confirm('Make a new temporary password? Their old password stops working.')) return; const r = await call('POST', `/api/coach/clients/${b.dataset.reset}/reset`); showCred(r.client, r.tempPassword, 'New password', lastClients.get(+b.dataset.reset)?.intake); }
    if (b.dataset.off) await call('POST', `/api/coach/clients/${b.dataset.off}/disable`, { disabled: b.dataset.now !== '1' });
    if (b.dataset.del) { if (!confirm(`Delete ${b.dataset.name} and everything they logged? This cannot be undone.`)) return; await call('DELETE', `/api/coach/clients/${b.dataset.del}`); $('cred').innerHTML = ''; }
    renderClients();
  } catch (err) { alert(err.message); }
});
async function viewClient(id, focus) {
  const data = await call('GET', `/api/coach/clients/${id}`);
  mine = mine || { ...S };
  S = { plan: data.plan, w: data.workouts || {}, readOnly: true, who: data.user, body: data.body || EMPTY_BODY, intake: data.intake };
  memo = new Map(); T = S.plan ? timeline() : null;
  if (S.plan) sel = { n: T.cur, date: T.dateOf[T.cur] }, weekRef = mondayOf(T.dateOf[T.cur]), monthRef = T.dateOf[T.cur].slice(0, 7);
  $('viewing').hidden = false; $('viewingTxt').textContent = `Looking at ${data.user.name}'s plan`; $('editPlan').hidden = !data.plan;
  location.hash = 'home'; refresh(true); scrollTo({ top: 0 });
  if (focus === 'tests') $('testsCard')?.scrollIntoView({ block: 'start' });
}
// the logo and name go home: your own dashboard, at the top
$('homeLink').onclick = (e) => {
  e.preventDefault();
  if (!me || $('s-app').hidden) return;
  if (mine) { $('backMine').onclick(); }
  location.hash = 'home'; refresh(true); scrollTo({ top: 0 });
};
$('backMine').onclick = () => {
  chartRO?.disconnect(); charts = []; // the client's charts must not redraw with your own data
  S = mine; mine = null; memo = new Map(); T = S.plan ? timeline() : null;
  if (S.plan) sel = { n: T.cur, date: T.dateOf[T.cur] }, weekRef = mondayOf(T.dateOf[T.cur]), monthRef = T.dateOf[T.cur].slice(0, 7);
  $('viewing').hidden = true; location.hash = 'clients'; refresh(true);
};
$('keyNew').onclick = async () => {
  if (!confirm('Make a new key for Claude? Any old key stops working.')) return;
  try {
    const { key } = await call('POST', '/api/coach/key');
    $('keyOut').innerHTML = `<div class="newcred"><b>Your new key (shown only now)</b><code>${esc(key)}</code><span class="note">Paste it into the secure form Claude shows you, not into a chat.</span><button type="button" class="btn ghost" id="copyKey">Copy key</button></div>`;
    $('copyKey').onclick = async () => { try { await navigator.clipboard.writeText(key); $('copyKey').textContent = 'Copied'; } catch { /* */ } };
    renderClients();
  } catch (err) { alert(err.message); }
};
$('keyDel').onclick = async () => { if (!confirm('Remove the key? Claude can no longer load plans until you make a new one.')) return; await call('DELETE', '/api/coach/key'); $('keyOut').innerHTML = ''; renderClients(); };

// ---------- forgot password: the recovery code, or ask the coach ----------
let afterCode = null;
const CODE_INTRO = 'If you ever forget your password, this code lets you choose a new one yourself. <b>Save it now</b>: take a screenshot or write it down. It is shown only once.';
function showCode(code, then, intro = CODE_INTRO) {
  afterCode = then; $('s-code').querySelector('p').innerHTML = intro; $('rcode').textContent = code; $('rcSaved').checked = false; $('rcErr').textContent = ''; $('rcCopy').textContent = 'Copy the code';
  show('code'); scrollTo({ top: 0 });
}
$('rcCopy').onclick = async () => { try { await navigator.clipboard.writeText($('rcode').textContent); $('rcCopy').textContent = 'Copied'; } catch { $('rcCopy').textContent = 'Copy did not work: write it down'; } };
$('rcGo').onclick = async () => {
  if (!$('rcSaved').checked) { $('rcErr').textContent = 'Save the code first, then tick the box.'; return; }
  const go = afterCode; afterCode = null; $('rcode').textContent = ''; if (go) await go();
};
$('forgotBtn').onclick = () => { $('fUser').value = $('lUser').value.trim(); $('fErr').textContent = $('fAskMsg').textContent = ''; show('forgot'); scrollTo({ top: 0 }); };
$('fBack').onclick = () => { show('login'); };
$('forgotForm').onsubmit = async (e) => {
  e.preventDefault(); $('fErr').textContent = '';
  const a = $('fNew').value;
  if (!$('fCode').value.trim()) { $('fErr').textContent = 'Type your recovery code, or tap "Ask my coach" below.'; return; }
  if (!goodPassword(a)) { $('fErr').textContent = PASSWORD_RULE; return; }
  if (a !== $('fNew2').value) { $('fErr').textContent = 'The two new passwords are not the same.'; return; }
  try {
    const { user, recovery } = await call('POST', '/api/recover', { username: $('fUser').value.trim(), code: $('fCode').value, next: a });
    $('fCode').value = $('fNew').value = $('fNew2').value = '';
    showCode(recovery, () => start(user), '<b>Your password is changed.</b> Your old recovery code is used up, so here is a new one. <b>Save it now</b>: take a screenshot or write it down. It is shown only once.');
  } catch (err) { $('fErr').textContent = err.status ? err.message : 'Could not reach the server. Check your connection and try again.'; }
};
$('fAsk').onclick = async () => {
  const u = $('fUser').value.trim(); $('fAskMsg').textContent = '';
  if (!u) { $('fAskMsg').textContent = 'Type your username above first.'; return; }
  try { await call('POST', '/api/forgot', { username: u }); $('fAskMsg').textContent = 'Done. Your coach will send you a new temporary password. Log in with it, then choose your own password.'; }
  catch (err) { $('fAskMsg').textContent = err.status ? err.message : 'Could not reach the server. Check your connection and try again.'; }
};
async function renderRecovery() {
  try {
    const { recovery } = await call('GET', '/api/recovery');
    $('recState').textContent = recovery ? `You have a recovery code (made on ${long(recovery.at.slice(0, 10))}). Lost it? Make a new one.` : 'You have no recovery code yet. Make one below and save it.';
    $('recBox').querySelector('details').open = !recovery;
  } catch { $('recState').textContent = ''; }
}
$('recNew').onclick = async () => {
  $('recErr').textContent = '';
  try {
    const { code } = await call('POST', '/api/recovery', { password: $('recPw').value }); $('recPw').value = '';
    $('recOut').innerHTML = `<div class="newcred"><b>Your new recovery code (shown only now)</b><code>${esc(code)}</code><span class="note">Take a screenshot or write it down.</span></div>`;
    renderRecovery();
  } catch (err) { $('recErr').textContent = err.message; }
};

// ---------- plan editor (coach): swap a move, change its sets and reps ----------
let ED = null; // { id, name, plan (the draft), dirty, open: Set of open days }
async function openEdit(id) {
  const d = await call('GET', `/api/coach/clients/${id}`);
  if (!d.plan) { alert('There is no plan to edit yet.'); return; }
  ED = { id, name: d.user.name, self: d.user.id === me.id, plan: JSON.parse(JSON.stringify(d.plan)), dirty: false, open: new Set() };
  location.hash = 'edit'; refresh(); scrollTo({ top: 0 });
}
const edHasDemo = (name) => { const m = ED.plan.demos?.[name], key = m ? (Array.isArray(m) ? m[0] : m) : name; return !!demoLib[key]; };
const edAt = (path) => { let a = ED.plan; for (const k of path.slice(0, -1)) a = a[k]; return [a, path.at(-1)]; };
function renderEdit() {
  const box = $('editBox'); if (!ED) { box.innerHTML = ''; return; }
  const p = ED.plan, who = ED.self ? 'my' : `${esc(firstName(ED.name))}'s`, moves = planMoves(p);
  const counts = {}; for (const m of moves) counts[m.name] = (counts[m.name] || 0) + 1;
  const names = Object.keys(counts).sort((a, b) => a.localeCompare(b));
  const skip = p.tests?.skip || {};
  const phaseTip = (p.phases || []).map((ph, i) => `Block ${i + 1} (${esc(ph.name)}): C ${esc(ph.C || '')}, B ${esc(ph.B || '')}, A ${esc(ph.A || '')}, P ${esc(ph.P || '')}`).join('<br>');
  const row = (m) => `<div class="edrow"><input class="inp" aria-label="Move" list="libList" maxlength="100" data-ed="${m.path.join('.')}" data-part="0" value="${esc(m.name)}"><input class="inp dose" aria-label="Sets and reps" maxlength="60" data-ed="${m.path.join('.')}" data-part="1" value="${esc(m.dose ?? '')}"><span class="eddemo" data-dm="${m.path.join('.')}">${edHasDemo(m.name) ? '▶ demo' : 'no demo'}</span></div>`;
  const kindTip = { lift: 'Lift days change to the next version every block.', cardio: 'Cardio days change to the next version every cycle. The deload cycle uses its own list.', free: 'One option per cycle. "Stretch and mobility" can always replace it.' };
  box.innerHTML = `<div class="bar"><h2>Edit ${who} plan</h2></div>
    <p class="note">Swap a move or change its sets and reps. Workouts already finished keep what was done; the change shows from the next workout on. Nothing changes until you tap Save.</p>
    <div class="set"><h3>Swap a move everywhere</h3>
      <label class="field">Move in the plan<select class="inp" id="swFrom"><option value="">Choose</option>${names.map((n) => `<option value="${esc(n)}">${esc(n)} (${counts[n]}×)</option>`).join('')}</select></label>
      <label class="field">New move (pick a move with a demo, or type your own)<input class="inp" id="swTo" list="libList" maxlength="100" autocomplete="off"></label>
      <button type="button" class="btn ghost" id="swGo">Swap everywhere</button><p class="note" id="swMsg" role="status"></p></div>
    <details class="set"><summary><b>What C, B, A and P mean</b></summary><p class="note">In lift days the sets and reps can be a letter that follows the block: C main lift, B big-muscle accessory, A accessory, P pull-ups. Or type your own, like 3 × 12 or 20 min.<br>${phaseTip}</p></details>
    ${p.days.map((d, di) => { const mv = moves.filter((m) => m.di === di); if (!mv.length) return '';
      const secs = [...new Set(mv.map((m) => m.sec))];
      return `<details class="set edday" data-di="${di}" ${ED.open.has(di) ? 'open' : ''}><summary><b>${esc(d.name)}</b> <span class="mut">· ${mv.length} moves</span></summary>
        ${kindTip[d.kind] ? `<p class="note">${kindTip[d.kind]}</p>` : ''}
        ${secs.map((sec) => `<h4 class="edsec">${esc(sec)}</h4>${mv.filter((m) => m.sec === sec).map(row).join('')}`).join('')}</details>`; }).join('')}
    ${p.tests ? `<details class="set edday" data-di="t" ${ED.open.has('t') ? 'open' : ''}><summary><b>Test day</b> <span class="mut">· skip a lift for an injury${Object.keys(skip).length ? ` (${Object.keys(skip).length} skipped)` : ''}</span></summary>
      <p class="note">Every client tests the same three lifts: barbell back squat, flat barbell bench press and barbell deadlift. Tick one to leave it out of ${ED.self ? 'my' : 'their'} test days, for example after a knee or back injury. The reason shows on the test day. Untick it when they are ready again.</p>
      ${TEST_LIFTS.map(([k, l]) => `<div class="edskip"><label class="chk"><input type="checkbox" data-eds="${k}" ${skip[k] != null ? 'checked' : ''}> Skip the ${esc(l.toLowerCase())} test (${esc(TEST_MOVES[k][1])})</label>
        <input class="inp" maxlength="80" data-edsr="${k}" placeholder="Reason, e.g. knee injury" value="${esc(skip[k] ?? '')}" ${skip[k] != null ? '' : 'hidden'} aria-label="Reason for skipping the ${esc(l.toLowerCase())} test"></div>`).join('')}</details>` : ''}
    <div class="edsave"><button type="button" class="btn" id="edSave">Save changes</button> <button type="button" class="btn ghost" id="edCancel">Cancel</button><p class="status" id="edMsg" role="status"></p></div>
    <datalist id="libList">${Object.keys(demoLib).sort((a, b) => a.localeCompare(b)).map((n) => `<option value="${esc(n)}">`).join('')}</datalist>`;
  $('edMsg').textContent = ED.dirty ? 'Changes not saved yet.' : '';
}
$('editBox').addEventListener('toggle', (e) => { const d = e.target.closest?.('details.edday'); if (d) { const k = d.dataset.di === 't' ? 't' : +d.dataset.di; if (d.open) ED.open.add(k); else ED.open.delete(k); } }, true);
$('editBox').addEventListener('input', (e) => {
  const t = e.target; if (!ED) return;
  if (t.dataset.ed) {
    const path = t.dataset.ed.split('.').map((k) => (/^\d+$/.test(k) ? +k : k)); const [arr, i] = edAt(path);
    arr[i][+t.dataset.part] = t.value;
    if (t.dataset.part === '0') { const dm = $('editBox').querySelector(`[data-dm="${t.dataset.ed}"]`); if (dm) dm.textContent = edHasDemo(t.value.trim()) ? '▶ demo' : 'no demo'; }
  } else if (t.dataset.eds) {
    const k = t.dataset.eds, T0 = ED.plan.tests, r = $('editBox').querySelector(`[data-edsr="${k}"]`);
    T0.skip = T0.skip || {};
    if (t.checked) { T0.skip[k] = r.value.trim(); r.hidden = false; r.focus(); } else { delete T0.skip[k]; r.hidden = true; }
    if (!Object.keys(T0.skip).length) delete T0.skip;
  } else if (t.dataset.edsr) { if (ED.plan.tests.skip?.[t.dataset.edsr] != null) ED.plan.tests.skip[t.dataset.edsr] = t.value.trim(); }
  else return;
  ED.dirty = true; $('edMsg').textContent = 'Changes not saved yet.';
});
$('editBox').addEventListener('click', async (e) => {
  const id = e.target.id; if (!ED) return;
  if (id === 'swGo') {
    const from = $('swFrom').value, to = $('swTo').value.trim();
    if (!from || !to) { $('swMsg').textContent = 'Choose the move to swap out and type or pick the new one.'; return; }
    if (from === to) { $('swMsg').textContent = 'That is the same move.'; return; }
    const n = swapEverywhere(ED.plan, from, to); ED.dirty = true;
    const isTest = Object.entries(ED.plan.tests || {}).some(([k, v]) => ['squat', 'chest', 'deadlift'].includes(k) && v === from);
    renderEdit();
    $('swMsg').textContent = `Swapped in ${n} place${n === 1 ? '' : 's'}: ${to}${edHasDemo(to) ? ' (has a demo)' : ' (no demo)'}. Tap Save to keep it.${isTest ? ` ${from} is also a test-day lift: change it under Test day if it should change too.` : ''}`;
  }
  if (id === 'edCancel') { if (ED.dirty && !confirm('Leave without saving your changes?')) return; closeEdit(); }
  if (id === 'edSave') {
    const bad = planMoves(ED.plan).find((m) => !String(m.name).trim() || !String(m.dose ?? '').trim());
    if (bad) { $('edMsg').textContent = `Every move needs a name and its sets and reps (${ED.plan.days[bad.di].name}, ${bad.sec}).`; return; }
    for (const m of planMoves(ED.plan)) { const [arr, i] = edAt(m.path); arr[i][0] = String(arr[i][0]).trim(); arr[i][1] = String(arr[i][1]).trim(); }
    ED.plan.updatedAt = today();
    $('edSave').disabled = true; $('edMsg').textContent = 'Saving…';
    try {
      await call('PUT', `/api/coach/clients/${ED.id}/plan`, { plan: ED.plan });
      const fresh = JSON.parse(JSON.stringify(ED.plan));
      if (S.who?.id === ED.id) { S.plan = fresh; if (!S.readOnly) saveCache(); }
      if (mine?.who?.id === ED.id) mine.plan = fresh;
      memo = new Map(); T = S.plan ? timeline() : null;
      ED.dirty = false; const who = ED.self ? 'You see' : `${firstName(ED.name)} sees`; closeEdit(); alert(`Saved. ${who} the change from the next workout on.`);
    } catch (err) { $('edMsg').textContent = err.message; $('edSave').disabled = false; }
  }
});
function closeEdit() { const back = S.readOnly && S.who?.id === ED?.id ? 'week' : 'clients'; ED = null; location.hash = back; refresh(true); }
addEventListener('beforeunload', (e) => { if (ED?.dirty) { e.preventDefault(); e.returnValue = ''; } });
$('editPlan').onclick = () => { if (S.readOnly && S.who) openEdit(S.who.id).catch((err) => alert(err.message)); };

// ---------- backups (coach) ----------
async function renderBackups() {
  try {
    const { automatic, last, list } = await call('GET', '/api/coach/backups');
    const when = (t) => `${fmt(t.slice(0, 10), { day: 'numeric', month: 'long', year: 'numeric' })}, ${new Date(t).toLocaleTimeString('en-ZA', { hour: '2-digit', minute: '2-digit' })}`;
    $('bkState').textContent = !automatic ? 'Weekly backups are not switched on yet.'
      : last ? `Last backup: ${when(last)}. ${list.length} saved.` : 'No backup yet: the first one runs on Monday night.';
    $('bkNow').hidden = !automatic;
  } catch { $('bkState').textContent = ''; }
}
$('bkNow').onclick = async () => {
  $('bkNow').disabled = true;
  try { await call('POST', '/api/coach/backups'); await renderBackups(); } catch (err) { alert(err.message); }
  $('bkNow').disabled = false;
};
$('bkGet').onclick = async () => {
  try {
    const r = await fetch('/api/coach/backup', { credentials: 'same-origin' }); if (!r.ok) throw new Error('Could not make the copy. Please try again.');
    const url = URL.createObjectURL(await r.blob()), a = document.createElement('a');
    a.href = url; a.download = `apex-coaching-backup-${new Date().toISOString().slice(0, 10)}.json`; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  } catch (err) { alert(err.message); }
};

// ---------- install ----------
let installEvt = null;
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; $('installBox').style.display = 'block'; });
$('installBtn').onclick = async () => { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice; installEvt = null; $('installBox').style.display = 'none'; };
if (matchMedia('(display-mode: standalone)').matches) { $('installHelp').hidden = true; $('installed').hidden = false; }

// ---------- drawing the page ----------
function selectN(n, scroll) {
  sel = { n, date: T.dateOf[n] }; weekRef = mondayOf(T.dateOf[n]); monthRef = T.dateOf[n].slice(0, 7);
  if (!['week', 'month'].includes(view())) location.hash = view() === 'year' ? 'month' : 'week';
  refresh(true);
  if (scroll) $('detail').scrollIntoView({ block: 'start' });
}
function refresh(detail) {
  renderHeader();
  const v = view(), planView = PLAN_VIEWS.includes(v);
  const needsPlan = planView && v !== 'progress' && v !== 'activity' && !S.plan;
  for (const k of VIEWS) { $(`v-${k}`).hidden = k !== v || needsPlan; $(`t-${k}`)?.classList.toggle('on', k === v); }
  const on = $(`t-${v}`), bar = on?.parentElement; // keep the chosen tab in sight on a narrow phone
  if (on && bar) bar.scrollLeft = Math.max(0, on.offsetLeft - (bar.clientWidth - on.offsetWidth) / 2);
  $('v-noplan').hidden = !needsPlan;
  if (needsPlan) renderNoPlan();
  $('detail').hidden = !S.plan || !['week', 'month', 'year'].includes(v);
  if (v === 'progress') renderProgress();
  else if (v === 'activity') renderActivity();
  else if (v === 'home' && S.plan) renderHome();
  else if (planView && S.plan) { if (v === 'week') renderWeek(); else if (v === 'month') renderMonth(); else renderYear(); }
  if (v === 'library') renderLibrary();
  if (v === 'clients' || v === 'manage') renderClients();
  if (v === 'edit') renderEdit();
  if (v === 'profile') { showMyData(); renderRecovery(); $('recOut').innerHTML = ''; }
  if (v === 'help') $('saveWhere').textContent = navigator.onLine ? 'Your log is saved online, so it is the same on every device you log in on.' : 'Offline: your log is kept on this phone until you are back online.';
  if (detail) renderDetail();
}

// ---------- start ----------
(async () => {
  $('offline').hidden = navigator.onLine;
  try {
    if (publicPage()) return showPublic(); // the sign-up and friend links, logged in or not
    const data = await call('GET', '/api/me');
    if (data.user.mustChange) return start(data.user);
    coachPhone = data.coachPhone || null;
    if (needsConsent(data)) { me = data.user; return askConsent(data); }
    me = data.user; S = { plan: data.plan, w: data.workouts || {}, readOnly: false, who: me, body: data.body || EMPTY_BODY, consent: data.consent, intake: data.intake, payments: data.payments || [] };
    await flushPending(); openApp();
  } catch (err) {
    if (err.status === 401 || err.status === 403) { show('login'); return; }
    const c = readJSON(CACHE); // offline: carry on from what this phone has
    if (c?.user) { me = c.user; S = { plan: c.plan, w: c.w || {}, readOnly: false, who: me, body: c.body || EMPTY_BODY }; for (const [n, d] of Object.entries(pending().items)) S.w[n] = d; openApp(); $('offline').hidden = false; }
    else { show('login'); $('lErr').textContent = 'Could not reach the server. Check your connection.'; }
  }
})();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
