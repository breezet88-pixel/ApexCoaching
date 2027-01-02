// The WhatsApp messages. The app never sends anything itself: the coach taps a button and WhatsApp opens with the
// message ready (wa.me), and clients message the coach the same way (Message Breeze). Plain English, no diet talk.
import { PACKAGES, OFFERED, pkgLine, costText, lenOf, rands, OFFER, offerFor, offerText } from './packages.js';

export const waTo = (phone, text) => `https://wa.me/${phone || ''}?text=${encodeURIComponent(text)}`;
const SIGN = 'Coach Breeze'; // always after a blank line (the coach's decision)
const s = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

// offerOpen: the offer can still be had (it shows on the packages); a client's own package shows it if they got it (c.offer)
const bonusLine = (k) => `\n🎁 ${OFFER.label}: ${offerText(k, k === 'coach2' ? 2 : null)} (sign up by 31 January)`;
export const packagesList = (offerOpen = false) => OFFERED.map((k) => { const p = PACKAGES[k]; return `*Option ${p.n}: ${p.name}*: ${p.price}\n${p.what.map((w) => `• ${w}`).join('\n')}${offerOpen && OFFER.pkgs.includes(k) ? bonusLine(k) : ''}`; }).join('\n\n');
// the reference is the coach's format: Apex - Name Surname
const bankBlock = ({ bank, name }) => (bank ? `${bank.trim()}\nReference: Apex - ${name}` : 'Reply to this message and I will send you the banking details.');
// their package (with what's included, or short: the package, the total and the offer)
const pkgBlock = (c, short) => {
  const p = PACKAGES[c.pkg];
  const what = short ? [] : p?.what.filter((w) => !/^(Take one|Choose \d)/.test(w)) || [];
  return p ? `*Your package*\n${pkgLine(c.pkg, c.len)}${what.map((w) => `\n• ${w}`).join('')}${lenOf(c.pkg, c.len) && p.monthly ? `\nTotal: ${costText(c.pkg, c.len)}` : ''}${offerFor(c.pkg, c.offer) ? `\n🎁 ${offerText(c.pkg, c.len)} (${OFFER.label})` : ''}` : `*Packages*\n${packagesList(c.offerOpen)}\n\nReply with the option you'd like.`;
};
const payBlock = (c) => {
  return `${pkgBlock(c)}

*Payment*
${bankBlock(c)}
Please send me the proof of payment here. Your program takes about 7 days to be ready once payment is made, and it will show in the app.`;
};
const homeScreen = `iPhone: open the link in Safari, tap Share (the square with the arrow), then "Add to Home Screen".
Android: open the link in Chrome, tap ⋮ (top right), then "Install app" or "Add to Home screen".`;
const pwRule = 'Exactly 4 letters and 2 numbers, with at least 1 capital letter (for example Gymx24). Capitals matter.';

// ---- from the coach to a client (c: first, name, username, pw, url, pkg, len, offer, offerOpen, bank, week, nextTest, planEnds, readyBy) ----
// the health questions (in the same order as HEALTH in app.js), as the doctor message says them back: [what they said yes to, the details to ask for]
const SAID = [['a heart problem or high blood pressure', "what the heart problem or blood pressure condition is, and whether it's under control"],
  ['chest pain (resting, in daily life or when you exercise)', 'when you get the chest pain'],
  ['losing your balance from dizziness, or fainting, in the last 12 months', 'what happened when you were dizzy or fainted'],
  ['another long-term medical condition', 'which condition it is'],
  ['prescribed medicine for a long-term condition', 'which medicine you take, and what for'],
  ['a bone, joint or muscle problem in the last 12 months', 'which bone, joint or muscle it is, and what happened'],
  ['a doctor saying you should only exercise with medical supervision', 'what your doctor said'],
  ['being pregnant, or having had a baby in the last 6 months', "how far along you are, or when your baby was born"]];
const JOINT = 5; // explained in their injuries note; the rest in their medical note
const blank = (t) => /^\s*(none|no|nothing|nil|n\/?a|-)?\s*\.?\s*$/i.test(String(t || ''));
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
  // a new client from the sign-up link (their account is already made): welcome, their package, the total and the banking details
  // short (the coach's decision): no log-in (they got it on the sign-up screen), just their package and total, the banking details and the 7 days
  joined: (c) => `Hi ${c.first}! Welcome to Apex Coaching 💪 Thanks for signing up.

${pkgBlock(c, true)}

*Payment*
${bankBlock(c)}
Please send me the proof of payment here.

Your program will be ready in the app within 7 days of your payment.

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
  // Full support: after each session they tick done (the coach's decision)
  session: (c) => `Hi ${c.first}, nice work on ${c.sessWhen === 'today' ? "today's" : "yesterday's"} session${c.sessName ? `: ${c.sessName}` : ''} 💪${c.sessNote ? `

I saw your note: "${c.sessNote}"` : ''}

How did it feel: easy, just right or hard? Any pain or niggles?

${SIGN}`,
  checkin: (c) => `Hi ${c.first}, time for your weekly check-in 💪
${c.lastWeek != null ? `\nLast week in the app: ${s(c.lastWeek, 'workout')} done.\n` : c.week != null ? `\nThis week in the app: ${s(c.week, 'workout')} done.\n` : ''}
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
  monthly: (c) => { const p = PACKAGES[c.pkg] || PACKAGES.full, L = lenOf(c.pkg, c.len); return `Hi ${c.first}! A friendly reminder that this month's payment for your ${p.short} package (${rands(p.rand)}) is due${c.payDue ? ` on ${c.payDue}` : ''}.${offerFor(c.pkg, c.offer) && L ? ` You pay for ${L} months and train for ${L + 1} 🎁` : ''}

${bankBlock(c)}
Please send me the proof of payment here. Thank you!

${SIGN}`; },
  // under 18: ask the parent or guardian to confirm (c: guardian, name)
  guardian: (c) => `Hi ${c.guardian.split(' ')[0]}! This is Coach Breeze from Apex Coaching 💪

${c.name} has signed up for a personal training program with me, and said that you, as their parent or guardian, agree.

Please reply to confirm that you agree. The program only starts once you have confirmed. For the coaching packages, a parent or guardian needs to be at home during the assessments.

Any questions, just reply here.

${SIGN}`,
  // quick links on the coach's To do list: each opens WhatsApp with the text ready, the coach taps send
  quiet: (c) => `Hi ${c.first}, just checking in 💪 ${c.last ? `I see your last workout in the app was on ${c.last}.` : "I see you haven't logged a workout in the app yet."} Is everything OK?

If you're away, ill or injured, tap "Pause my plan" in the app so your plan waits for you. If something is getting in the way, reply and we'll sort it out together.

${SIGN}`,
  consistency: (c) => `Hi ${c.first}, quick check-in 💪 Over the last 2 weeks you've done ${c.done14} of your ${c.days14} workouts.

Is the plan fitting into your week? If it's too much, I can change the number of days or make the sessions shorter. Reply and let me know what would help.

${SIGN}`,
  skipped: (c) => `Hi ${c.first}, I see you skipped ${c.skipCount === 1 ? 'a workout' : `${c.skipCount} workouts`} this week${c.skipWhy ? ` (${c.skipWhy})` : ''}. Is everything OK?

Reply and let me know if the plan needs a change, or if a pause would help.

${SIGN}`,
  testDay: (c) => `Hi ${c.first}, your test day is up next in the app 💪 We do it together: I fill in your results, and then your next workout unlocks.

Which day and time suit you? Reply and let me know.

${SIGN}`,
  pauseLong: (c) => `Hi ${c.first}, I hope you're OK. Your pauses on this package now add up to ${c.pauseDays} days.

The terms allow up to 2 weeks of pauses in total per package, and a longer pause needs my OK. Reply and let me know how things are going, and we'll work out what's best: a new end date, or changes to your plan so you can keep going.

${SIGN}`,
  doctor: (c) => { const yes = (c.health || []).map((x, i) => (x === 'yes' ? i : null)).filter((i) => i != null && SAID[i]);
    const ask = yes.filter((i) => blank(i === JOINT ? c.injuries : c.medical)); // only what their notes don't already explain
    return `Hi ${c.first}, thanks for answering your questions 💪
${yes.length ? `
In the health questions, you said yes to:
${yes.map((i) => `• ${SAID[i][0]}`).join('\n')}
` : ''}${ask.length ? `
Please tell me a bit more, so I can plan your training safely:
${ask.map((i) => `• ${SAID[i][1]}`).join('\n')}
` : ''}
Because of ${yes.length === 1 ? 'this answer' : yes.length ? 'these answers' : 'what you said in the health questions'}, please ${ask.length ? 'also ' : ''}get a go-ahead from your doctor before you start training. Once you have it, send me a photo of the note here, and I'll get you started.

${SIGN}`; },
  deleteAsk: (c) => `Hi ${c.first}, I got your request to delete your Apex Coaching account.

Please reply YES to confirm, and I'll delete your account and everything you logged. This can't be undone.

${SIGN}`,
  goingAhead: (c) => `Hi ${c.first}, you signed up for Apex Coaching a month ago. Are you still keen to go ahead? 💪

If yes, reply and I'll send you the package and banking details again. If not, no problem: reply and let me know, and I'll delete your account and answers, as the privacy notice says.

${SIGN}`,
  loginNudge: (c) => `Hi ${c.first}, just checking that you managed to log in to Apex Coaching 💪

App: ${c.url}
Username: ${c.username}

Lost your temporary password? Reply and I'll send you a new one.

${SIGN}`,
  agree: (c) => `Hi ${c.first}, please open the Apex Coaching app and read and agree to the privacy notice and terms (a quick tick), so you can carry on with your plan:
${c.url}

${SIGN}`,
  answers: (c) => `Hi ${c.first}, please answer the questions in the Apex Coaching app (about 10 minutes), so I can build your plan 💪
${c.url}

${SIGN}`,
  // to anyone: the packages and the sign-up link
  packages: (c) => `Apex Coaching by Coach Breeze 💪 Your own training program in an app, built for you.

${packagesList(c.offerOpen)}

To sign up, choose your package and answer the questions here (about 10 minutes): ${c.url}/#join`,
};
// the templates on a client's tile, in the order the coach needs them
export const TILE_MSGS = [['joined', 'Welcome: package and banking details'], ['payment', 'Payment details'], ['paid', 'Payment received'], ['ready', 'Program ready'], ['checkin', 'Weekly check-in'], ['quiet', 'Missed workouts: checking in'], ['followUp', 'Follow-up and tests'], ['testDay', 'Book their test day'], ['renew', 'Program ending: carry on?'], ['monthly', 'Monthly payment reminder'], ['latePause', 'Payment late: program paused']];

// ---- from a client to the coach (Message Breeze) ----
const pick = (k, len) => pkgLine(k, len).replace(/^Option/, 'option');
export const ASK = {
  // clients the coach made, once they've answered in the app: their package choice
  bank: (c) => `Hi Breeze! It's ${c.name}. I've answered the Apex Coaching questions and I'd like ${pick(c.pkg, c.len) || 'to hear about the packages'}. Please send me the banking details.`,
  paid: (c) => `Hi Breeze! It's ${c.name}. I've made the payment${pick(c.pkg, c.len) ? ` for ${pick(c.pkg, c.len)}` : ''}. Here is my proof of payment:`,
  hello: (c) => `Hi Breeze! It's ${c.name}. `,
  // a consultation about the plan (the coach's decision: requested on WhatsApp): once-off with a 6-week program, weekly with the others
  testday: (c) => `Hi Breeze! It's ${c.name}. My test day is up next in the app. I'd like to book it with you.

Days and times that suit me:
1. 
2. 
`,
  consult: (c) => `Hi Breeze! It's ${c.name}. I'd like to book ${c.pkg === 'once6' ? 'my consultation about my plan (the once-off one with my 6-week program)' : PACKAGES[c.pkg]?.monthly ? 'my online consultation for this week, about my plan' : 'a consultation about my plan'}.

Days and times that suit me:
1. 
2. 

What I'd like to ask about:
`,
};
// ---- from a client to a friend: the friend link (the sign-up, with who shared it) ----
export const friendLink = (url, name) => `${url}/#friend${name ? `?from=${encodeURIComponent(name)}` : ''}`;
export const SHARE = {
  friend: (c) => `Hi! I'm training with Apex Coaching: Coach Breeze builds you your own training program, and you follow it in an app 💪

If you're interested, sign up here: choose a package and answer the questions (about 10 minutes):
${friendLink(c.url, c.name)}`,
};
