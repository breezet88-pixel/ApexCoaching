# CLAUDE.md

Apex Coaching: personal training plans with log-ins for Coach Breeze's clients. See README.md for how it works and the setup.

## Rules

- **Separate project.** Not part of Apex Training (breezet88-pixel/APEXTraining, the free public app) and never linked to any betting project (BreezyBets). Keep them apart in code and in chats.
- **Push straight to `main`.** Every push runs the tests and deploys to Cloudflare (`.github/workflows/deploy.yml`); the deploy step is skipped until the Cloudflare secrets exist.
- **No npm dependencies.** Plain JS, ES modules. Tests: `npm test` (node:test; `tools/d1.mjs` stands in for D1). Follow `test/api.test.mjs` for server tests.
- **Secrets never in files, commits or chat.** The coach password is the `COACH_PASSWORD` GitHub secret. The coach's key for Claude is saved as a network secret for the app's host (ask with request_credential); never add an Authorization header yourself.
- **No personal data in this public repo.** Client plans (with injuries and health notes) live only in D1. Load or change them through the API (`PUT /api/coach/clients/:id/plan`) with the key for Claude.
- **Password rule** (the coach's decision): exactly 4 letters and 2 numbers, at least 1 capital letter, case sensitive. Enforced in `worker/index.js` (`goodPassword`) and `public/app.js`.
- **Nothing about eating or diet** (the coach's decision): no food, meals, protein, calories eaten or diet advice anywhere (calories burnt in exercise are fine) in the app or in plans.
- **No push notifications or WhatsApp messages** (the coach's decision): the app does not send reminders or messages to phones. The coach sends WhatsApp messages himself with one tap (`wa.me` links): the log-in welcome, and the payment welcome once a client has answered the questions (about 7 days after payment; reply for the banking details).
- **Demos are Coach Breeze's own drawings** (the coach's decision): never add demos from Apex Training. New drawings go in `public/demos/apex-*.webp` with a `library.json` entry.
- **Tests are universal** (the coach's decision): every test day uses barbell back squat, flat barbell bench press and barbell deadlift (`TEST_MOVES` in `public/plan.js`). Plans don't set their own test lifts; `tests.relate` ratios are against these barbell lifts. For an injury, leave a lift out with `tests.skip: { squat: 'Knee injury' }`. Every plan also trains these three as main (C) lifts in every block's version, named exactly `Barbell back squat`, `Barbell bench press` and `Barbell deadlift` (so demos and suggested weights link by themselves), on days with a rack and bench; a lift skipped for an injury is left out of training too.
- **The order rule stays:** warm-up → exercises in order → cool-down → finish → next workout unlocks.
- **Copy:** English, plain, for South African users. The coach prefers one question at a time, in chat, with lettered options. "If not sure, ask."
- **Look:** light grey background and cards (no white), light red highlights, dull black header and text; the Apex logo exactly as supplied (`public/icons/apex-logo.jpg`).
- Commits end with the attribution trailer given by the session; never put a model name in commits.

## Making a client's plan

The client answers the questions in the app (read them with `GET /api/coach/clients/:id`, field `intake`), or the coach sends their WhatsApp answers (name, age, height, weight, goal, training years, days per week, gym/home/both, home kit, injuries, medical). Build a plan in the format at the top of `public/plan.js`: blocks of about 6–8 weeks (cycles × days), Hypertrophy / Strength and size / Peak hypertrophy rotation (Foundation first only for beginners), a deload as the last cycle, `blocks` set to how many blocks to run before the next plan, warm-up and cool-down on every training day, knee or other injury notes as `flags` plus `range` progressions, home-kit-only moves on home days, and on the Free day a "Stretch and mobility" option (15–30 min of stretching) that can always replace the suggestion. Defaults for what the questions don't cover: every muscle evenly, start when loaded, a mix of steady and interval cardio, first cycle to find working weights.
