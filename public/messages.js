// The WhatsApp messages. The app never sends anything itself: the coach taps a button and WhatsApp opens with the
// message ready (wa.me), and clients message the coach the same way (Message Breeze). Plain English, no diet talk.
import { PACKAGES, OFFERED, pkgLine, costText, lenOf, rands, OFFER, offerFor, offerText } from './packages.js';

export const waTo = (phone, text) => `https://wa.me/${phone || ''}?text=${encodeURIComponent(text)}`;
const SIGN = 'Coach Breeze';
const s = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

// offerOpen: the offer can still be had (it shows on the packages); a client's own package shows it if they got it (c.offer)
const bonusLine = (k) => `\n🎁 ${OFFER.label}: ${offerText(k, k === 'coach2' ? 2 : null)} (sign up by 31 January)`;
export const packagesList = (offerOpen = false) => OFFERED.map((k) => { const p = PACKAGES[k]; return `*Option ${p.n}: ${p.name}*: ${p.price}\n${p.what.map((w) => `• ${w}`).join('\n')}${offerOpen && OFFER.pkgs.includes(k) ? bonusLine(k) : ''}`; }).join('\n\n');
// the reference is the coach's format: Apex - Name Surname
const bankBlock = ({ bank, name }) => (bank ? `${bank.trim()}\nReference: Apex - ${name}` : 'Reply to this message and I will send you the banking details.');
const payBlock = (c) => {
  const p = PACKAGES[c.pkg];
  const what = p?.what.filter((w) => !/^(Take one|Choose \d)/.test(w)) || [];
  return `${p ? `*Your package*\n${pkgLine(c.pkg, c.len)}\n${what.map((w) => `• ${w}`).join('\n')}${lenOf(c.pkg, c.len) && p.monthly ? `\nTotal: ${costText(c.pkg, c.len)}` : ''}${offerFor(c.pkg, c.offer) ? `\n🎁 ${offerText(c.pkg, c.len)} (${OFFER.label})` : ''}` : `*Packages*\n${packagesList(c.offerOpen)}\n\nReply with the option you'd like.`}

*Payment*
${bankBlock(c)}
Please send me the proof of payment here. Your program takes about 7 days to be ready once payment is made, and it will show in the app.`;
};
const homeScreen = `iPhone: open the link in Safari, tap Share (the square with the arrow), then "Add to Home Screen".
Android: open the link in Chrome, tap ⋮ (top right), then "Install app" or "Add to Home screen".`;
const pwRule = 'Exactly 4 letters and 2 numbers, with at least 1 capital letter (for example Gymx24). Capitals matter.';

// ---- from the coach to a client (c: first, name, username, pw, url, pkg, len, offer, offerOpen, bank, week, nextTest, planEnds, readyBy) ----
export const MSG = {
  // a new account the coach made himself: log-in, then the questions
  welcome: (c) => `Hi ${c.first}! Welcome to Apex Coaching 💪 This is where your personal training plan lives.

*1. Open the app*
${c.url}

*2. Log in*
Username: ${c.username}
Temporary password: ${c.pw}

*3. Choose your own password*
${pwRule}

*4. Put it on your home screen*
${homeScreen}

*5. Answer the questions*
Read and agree to the privacy notice, then answer the questions about your goals, training and health (about 5 minutes). I build your plan from your answers.

Each day: warm up, do the exercises in order, cool down, then tap Finish. Questions? Just WhatsApp me.
${SIGN}`,
  newPassword: (c) => `Hi ${c.first}! Here's a new password for Apex Coaching.

App: ${c.url}
Username: ${c.username}
Temporary password: ${c.pw}

Log in and choose your own password: exactly 4 letters and 2 numbers, with at least 1 capital letter.
${SIGN}`,
  // a profile made from a sign-up: log-in, their package and the banking details
  profileReady: (c) => `Hi ${c.first}! Welcome to Apex Coaching 💪 Your profile is ready.

*1. Open the app*
${c.url}

*2. Log in*
Username: ${c.username}
Temporary password: ${c.pw}
Then choose your own password. ${pwRule}

*3. Put it on your home screen*
${homeScreen}

${payBlock(c)}

Questions? Just WhatsApp me.
${SIGN}`,
  payment: (c) => `Hi ${c.first}! Thanks for answering your questions 💪

${payBlock(c)}
${SIGN}`,
  latePause: (c) => `Hi ${c.first}, your monthly payment is now more than 7 days late, so your program is paused for now, as the terms say. It carries on as soon as your payment is in.

${bankBlock(c)}
Please send me the proof of payment here. Thank you!
${SIGN}`,
  paid: (c) => `Hi ${c.first}, thank you, your payment is in ✅

I'm building your personal program now. It will be ready in the app in about 7 days${c.readyBy ? ` (by ${c.readyBy})` : ''}, and I'll let you know as soon as it's there.
${SIGN}`,
  ready: (c) => `Hi ${c.first}! Your Apex Coaching program is ready 💪

Open the app and log in: ${c.url}
Start on My dashboard. Each day: warm up, do the exercises in order, cool down, then tap Finish. Start light while you find your working weights.

Questions? Just WhatsApp me.
${SIGN}`,
  checkin: (c) => `Hi ${c.first}, time for your weekly check-in 💪
${c.week != null ? `\nThis week in the app: ${s(c.week, 'workout')} done.\n` : ''}
Please reply with:
1. How did the workouts feel: easy, just right or hard?
2. Any pain or niggles?
3. How are your energy and sleep?
4. Anything that got in the way, or anything you'd like to change?
${SIGN}`,
  followUp: (c) => `Hi ${c.first}! Well done on reaching the end of ${PACKAGES[c.pkg]?.monthly ? 'this block of your program' : 'your 6 weeks'} 🎉

Time for your follow-up. Please do your test day in the app${c.nextTest ? ` (it's set for ${c.nextTest})` : ''}, so we can see how far you've come.${PACKAGES[c.pkg]?.monthly ? ' We will also do your body fat and full body assessment.' : ''} Then I'll send you your results and we'll chat about what's next.
${SIGN}`,
  renew: (c) => `Hi ${c.first}! Your Apex Coaching program ends ${c.planEnds ? `on ${c.planEnds}` : 'soon'}. You've put in great work 💪

Would you like to carry on? Here are the options:

${packagesList(c.offerOpen)}

Reply with the option you'd like and I'll build your next program.
${SIGN}`,
  monthly: (c) => { const p = PACKAGES[c.pkg] || PACKAGES.full, L = lenOf(c.pkg, c.len); return `Hi ${c.first}! A friendly reminder that this month's payment for your ${p.short} package (${rands(p.rand)}) is due.${offerFor(c.pkg, c.offer) && L ? ` You pay for ${L} months and train for ${L + 1} 🎁` : ''}

${bankBlock(c)}
Please send me the proof of payment here. Thank you!
${SIGN}`; },
  // under 18: ask the parent or guardian to confirm (c: guardian, name)
  guardian: (c) => `Hi ${c.guardian.split(' ')[0]}! This is Coach Breeze from Apex Coaching 💪

${c.name} has signed up for a personal training program with me, and said that you, as their parent or guardian, agree.

Please reply to confirm that you agree. The program only starts once you have confirmed. For the coaching packages, a parent or guardian needs to be at home during the assessments.

Any questions, just reply here.
${SIGN}`,
  // someone who registered interest, or asked the coach: their sign-up code (c: first, code, until, url)
  code: (c) => `Hi ${c.first}! Thanks for your interest in Apex Coaching 💪

Here is your sign-up code: *${c.code}*
It works until ${c.until}.

Tap this link to sign up (your code is filled in for you):
${c.url}/#join?code=${c.code}

Choose your package and answer the questions: about 10 minutes.
${SIGN}`,
  // to anyone: the packages and the sign-up link
  packages: (c) => `Apex Coaching by Coach Breeze 💪 Your own training program in an app, built for you.

${packagesList(c.offerOpen)}

Interested? Register here and I'll WhatsApp you your sign-up code: ${c.url}/#join`,
};
// the templates on a client's tile, in the order the coach needs them
export const TILE_MSGS = [['payment', 'Payment details'], ['paid', 'Payment received'], ['ready', 'Program ready'], ['checkin', 'Weekly check-in'], ['followUp', 'Follow-up and tests'], ['renew', 'Program ending: carry on?'], ['monthly', 'Monthly payment reminder'], ['latePause', 'Payment late: program paused']];

// ---- from a client to the coach (Message Breeze) ----
const pick = (k, len) => pkgLine(k, len).replace(/^Option/, 'option');
export const ASK = {
  bank: (c) => `Hi Breeze! It's ${c.name}. I've answered the Apex Coaching questions and I'd like ${pick(c.pkg, c.len) || 'to hear about the packages'}. Please send me the banking details.`,
  paid: (c) => `Hi Breeze! It's ${c.name}. I've made the payment${pick(c.pkg, c.len) ? ` for ${pick(c.pkg, c.len)}` : ''}. Here is my proof of payment:`,
  hello: (c) => `Hi Breeze! It's ${c.name}. `,
  newCode: () => "Hi Breeze! My Apex Coaching sign-up code doesn't work. Please send me a new one.",
  code: (c) => `Hi Breeze! It's ${c.name}. ${c.from ? `${c.from} shared the Apex Coaching link with me. ` : ''}I've registered my interest: please send me my sign-up code.`,
};
// ---- from a client to a friend: the friend link (they register interest, then ask the coach for a code) ----
export const friendLink = (url, name) => `${url}/#friend${name ? `?from=${encodeURIComponent(name)}` : ''}`;
export const SHARE = {
  friend: (c) => `Hi! I'm training with Apex Coaching: Coach Breeze builds you your own training program, and you follow it in an app 💪

If you're interested, register here and ask Breeze for your sign-up code:
${friendLink(c.url, c.name)}`,
};
