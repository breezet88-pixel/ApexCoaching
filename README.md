# Apex Coaching

Personal training plans from Coach Breeze, with log-ins. Each client logs in, follows their own plan in order and logs every set (reps, kg, time). The coach creates accounts, resets passwords and sees every client's log and progress. It installs on a phone's home screen like Apex Training.

Separate from Apex Training (the free public workout app). No link to any betting project.

## How it works

- **One Cloudflare Worker** (`worker/index.js`) serves the app (`public/`) and the `/api` server, with a **D1 database** (`apex-coaching`).
- **Accounts:** one coach, made from the `COACH_PASSWORD` secret (username `coach`), and clients the coach creates in the **Clients** tab. A new client gets a temporary password and must choose their own at first log-in.
- **Password rule** (the coach's choice): exactly 4 letters and 2 numbers, at least 1 capital letter, capitals count (e.g. `Brz4k7`). Temporary passwords follow it too. Wrong tries are limited (8 per username, 40 per IP address, per 15 minutes).
- **Security:** PBKDF2 password hashes, session tokens stored only as SHA-256 hashes, HttpOnly + Secure + SameSite=Strict cookie, changes only from this site, strict Content-Security-Policy (`public/_headers`). Each client can only read and write their own plan and workouts.
- **My dashboard** (the coach's decision) is where the app opens, for clients and the coach, and where the Apex logo goes back to (`renderHome` in `public/app.js`). Under the header's next workout it shows this week as 7 days (done, up next, missed, paused; tap a day to open it), workout days this week, the day streak and best, workouts done in total, the latest weigh-in and change since the first, the plan's start and end date and workouts left, and links to This week, Progress, My activity and Exercises. When the coach opens a client, they land on that client's dashboard.
- **Skip a workout, move a test day** (the coach's decision: the client does it, with a reason the coach sees). Under the current workout, "Can't do this workout?" asks why (injured, sick, no time, other, plus an optional note). Skipping marks it skipped and unlocks the next one; it never counts as done (not in workouts done, streaks, the report or the coach's numbers) and the latest one can be undone. A test day can instead be moved to a date in the next 6 weeks: the other workouts carry on in order, the test waits aside (`moved` on its record) and can be done on that day or sooner. The server checks both (`SKIP_REASONS`, only test days move). The coach sees skips from the last 7 days and a moved test on the To do list (red if injured or sick), and the last 14 days of skips on the client's tile.
- **Plans** are loaded by Claude through the API with the coach's **key for Claude** (made in the Clients tab, stored as a network secret, never in files). Plans contain personal details (injuries), so they live only in the database, never in this public repository. The plan format is described at the top of `public/plan.js`; `test/fixtures/plan.json` is a generic example.
- **Body and tests:** everyone can add their height, sex (only for the rowing VO2max formula) and VO2max test choice in My profile, and log their weight on Progress (with a chart and BMI). A plan with `tests` adds a test day in front of a cycle, straight after the rest day that ends the cycle before: every `tests.every` cycles (default once a block), from cycle `tests.from`. It starts with the 7-site skinfold (leave it out with `skinfold: false`), then estimated 1-rep max (a heavy set of 3 to 5) on the same three lifts for everyone (the coach's decision, `TEST_MOVES` in `public/plan.js`): barbell back squat, flat barbell bench press and barbell deadlift (a lift can be left out for one client after an injury: tick it under Test day when editing their plan, with the reason; it is saved as `tests.skip` and the reason shows on their test day), max pull-ups, and VO2max (a watch reading, a 2 km row, or a 12-minute run). Progress shows strength and fitness charts from the test days.
- **Exercise demos** (a picture, how to do it, key points) sit in `public/demos/` (`library.json` plus the pictures). All are Coach Breeze's own drawings (`apex-*.webp`, start and end position side by side); none come from Apex Training. A plan points its own move names at a demo with `demos`; a move with no demo just shows no demo button. The **Exercises** tab (also in the menu) lists every demo under body-part headings that open and close (tap a heading to see its moves, tap a move to see its demo). Searching opens the headings with matches.
- **The order rule:** warm-up, then each exercise in order, then cool-down, then finish; only then does the next workout unlock. The server refuses logging a later workout too.
- **Offline:** the app opens offline (`public/sw.js`); logs made offline are kept on the phone and sent when back online.

## Setup (once)

1. **Cloudflare API token:** Cloudflare dashboard → My Profile → API Tokens → Create Token → "Edit Cloudflare Workers" template, and add the permission Account → **D1 → Edit**. Copy the token.
2. **Account ID:** Cloudflare dashboard → Workers & Pages → the Account ID on the right.
3. **GitHub secrets** (this repository → Settings → Secrets and variables → Actions → New repository secret):
   - `CLOUDFLARE_API_TOKEN` (step 1)
   - `CLOUDFLARE_ACCOUNT_ID` (step 2)
   - `COACH_PASSWORD` (your coach password: 4 letters and 2 numbers, at least 1 capital)
4. Actions → **Test and deploy** → Run workflow. The app is then at `https://apex-coaching.<your workers.dev subdomain>.workers.dev`.

Forgot the coach password? Change the `COACH_PASSWORD` secret and run the workflow again.

## Commands

```
npm test          # all tests (node:test, in-memory database), about 1 second
npm run dev       # the app on http://localhost:8788 with a local database (coach / Dev4me12)
```

No npm dependencies. Node 22.13 or newer (uses the built-in `node:sqlite` for tests and the dev server).

## Body fat (7-site skinfold)

Progress → My body fat → Add a skinfold test. Seven sites in mm (chest, midaxillary, triceps, subscapular, abdomen, suprailiac, thigh), with a landmark guide (`public/icons/skinfold-guide.webp`). Body fat uses Jackson-Pollock 7-site body density and the Siri equation, so it needs date of birth and sex (My profile). Fat and lean mass use a weigh-in from the same two weeks. The coach can add a test for any client from their page (`PUT /api/coach/clients/:id/skinfolds/:date`).

## Suggested weights

Main lifts (`C`) are heavier with lower reps, big-muscle accessories (`B`, for legs, back and chest) get one set more than small-muscle ones (`A`). `plan.tests.relate` links moves to a tested lift (`['squat', 0.9, 'pair']`: 90% of the squat 1-rep max, shown per dumbbell), and the workout shows a suggested weight from the latest test.

## Extras, calories and the progress report

The My activity tab logs anything done outside the plan, on its own (it never changes the plan): a class or workout type (`EXTRAS` in `public/app.js`, or your own name with "Other exercise"), how long, optional calories burnt and a note (`POST /api/activities`, `DELETE /api/activities/:id`, table `activities`). Training days also have an optional calories-burnt box. Progress opens with the progress report: consistency (days done out of days passed, missed days, streaks, days done each week), training sessions, extras by class, time and calories, and what changed in the tests, body fat and weight, for the last 4 weeks, 3 months or since the start. Each test on test day has a guide (the 3–5 rep test, a true 1-rep max, and tips per lift: `TEST_GUIDE` in `public/plan.js`).

## Privacy (POPIA) and the coach dashboard

Clients read the privacy notice and tick two boxes (the notice, and their health information for their training) the first time they log in, and again when `PRIVACY_VERSION` in `worker/index.js` goes up (`POST /api/consent`, table `consents`). My profile → My data: **Download my data** (`GET /api/export`, everything in one JSON file, no password data) and **Ask to delete my account** (`POST /api/delete-request`, which the coach sees). The coach is not asked (they are the responsible party).

The Clients tab opens with the dashboard: active clients, on track, who needs the coach (asked to delete, not logged in, not agreed to the notice, no plan, quiet for 3+ days, under 60% over 14 days), a **To do** list (tap the Need you number to jump to it: every client who needs the coach, most urgent first, each reason with what to do, `todoFor` in `public/app.js`; tap a name to open their tile; **✓ Resolved** closes an item the coach has dealt with, taking it off the list, the Need you number and the red mark until the situation changes, e.g. a quiet client trains and goes quiet again; resolved items sit under Resolved with Undo, kept on that phone), and each client's last workout, days done this week, 14-day consistency, streak, own activities, next workout and next test day. The server works these out with the plan engine (`summaryOf`, importing `public/plan.js`), in South African dates. Charts on top: a donut of where every client stands (on track, need you, paused, not started: each client counted once), workouts done by all clients week by week for 8 weeks, and each client's 14-day consistency as bars (green 80%+, amber 60–79%, red under 60%). Each client is a small tile (the coach's decision): name, workouts this week, streak, start and end of the plan, and a "Needs you" mark when something is urgent. Tapping the name opens the tile full width with everything else for that client: status, workouts done, last workout, 14 days, next workout, test day, username, the buttons (edit or view the plan, new password, switch off, delete), their answers, adding a pause, and a 14-day ring, bars for their last 8 weeks and a 14-day row of squares (`summary.weeks`, `summary.strip`). Bars and rings grow in when the page opens (not if the phone asks for less motion); tap or hover any bar, slice or row for its number. A **Show** menu above the charts picks all clients, the clients with one goal (from their answers; "No goal given yet" for the rest) or one client; the number cards and client list still show everyone, and the choice is kept on that phone.

## Pauses (holiday, illness, injury)

My profile → Pause my plan (or the coach, from a client's card on the dashboard): first and last day (up to 60 days back, up to 90 days long, no overlaps), a reason and a note (`/api/pauses`, `/api/coach/clients/:id/pauses`, table `pauses`). Planned workouts move to after the pause; paused days show in the week and month, are left out of consistency, don't break a streak and don't make a client "quiet" on the dashboard. Training during a pause still counts. "End the pause now" makes yesterday the last paused day.

## Measurements, rest timer, fixing workouts, new-client questions, PDF report

- **Measurements:** Progress → My measurements: waist, hips, chest, arm, thigh and calf in cm (any of them), with charts and a table (`/api/measures/:date`, coach: `/api/coach/clients/:id/measures/:date`, table `measures`). Changes show in the report's What changed.
- **Rest timer:** when a set's reps go in on today's workout, a countdown starts from the plan's rest (`phases[].rest`, e.g. "2–3 min on big lifts, 90 sec on the rest"; tests 3 min), with +30 s and Skip, and a buzz at the end. Each exercise also has a ⏱️ Rest button.
- **Fixing a workout:** finished workouts are locked; "✏️ Fix a mistake" opens them. Changes save as you type, the workout stays finished and shows "Corrected on …".
- **New-client questions:** a client with no plan answers the coach's questions in the app (goal, date of birth, sex, height, weight, training years, days a week, session time, gym/home/both, home kit, injuries, medical, likes, start date): `POST /api/intake`, table `intakes`. The answers fill the profile and a weigh-in; the coach sees them on the dashboard ("Answers in: ready for their plan") and in the client view, and Claude reads them from `GET /api/coach/clients/:id` (`intake`) to build the plan.
- **PDF report:** Progress → 📄 Save as PDF opens the phone's print screen with a clean layout (logo, name, period; no buttons or forms): Save as PDF or share. The PDF keeps it short (the coach's decision): weigh-ins as the first one and the latest two (no weight chart or full list), no total volume, and lifts as the best lift per body part (the highest estimated best lift, since the start; body part from the move's library demo), not per exercise. To keep it to a few pages (3 months fits on 2), the PDF drops the measurement, body-fat and test charts, the full tables and the help notes, and uses smaller cards and text; only the days-done chart stays. The app screen still shows everything. `.noprint` / `.printonly` and the `@media print` rules in `public/styles.css`.

## Health check, welcome message, plan end

- **Health check:** the new-client questions include 8 yes/no health questions (heart, chest pain, dizziness, other conditions, medicine, joints, medical supervision, pregnancy). Any "yes" shows the client "see your doctor before you start" and puts a red "Health check" flag on the coach dashboard: get a doctor's go-ahead before they train.
- **Welcome message:** when the coach adds a client, the card shows the full WhatsApp welcome (link, log-in, password rule, how to add the app to the home screen, privacy). New passwords get a short version.
- **Payment details** (accounts the coach made himself): once the client has answered the questions, the To do list shows "Send the payment details" with a **Send on WhatsApp** button: their package, the banking details and the 7 days (`MSG.payment` in `public/messages.js`).
- **Plan end:** a plan runs `blocks` blocks (default: once through its phases). The dashboard warns when 14 or fewer workouts are left, and flags "Plan finished" when it is done, so the next block gets built in time.
- **Contact:** the privacy notice gives the coach's email for questions and requests.

## Sign-up link, packages and WhatsApp messages

- **Sign-up link** (`/#join`, on the log-in screen as "Sign up here"): no account needed. The person chooses a package, gives their name and WhatsApp number, answers the questions and ticks the privacy, terms and health boxes (`POST /api/signup`: 3 sign-ups per place per 15 minutes, 30 in all, at most 100 waiting; a hidden box stops robots). The thank-you screen has a **Message Breeze** button: WhatsApp opens on their phone with a message to the coach, the package they chose and a request for the banking details.
- **New sign-ups** show at the top of the coach's Clients tab with their WhatsApp number, package and answers. **Create profile** makes the account from them (answers, height, date of birth, sex, first weigh-in and the privacy agreement move across, so the client is not asked again) and gives the temporary password with a **Send on WhatsApp** button: the log-in, their package and the banking details, straight to their number. **Remove** deletes a sign-up; one not taken on is deleted after about 2 months (never in backups).
- **Packages** (the coach's prices) are in `public/packages.js`: 1. 6-week program, R500 once-off; 2. 6-week program with support, R700; 3. 3-month program, R600 a month. Keep old keys when a package changes.
- **The January offer** (`OFFER` in `public/packages.js`): sign up by 31 January 2027 and the 3-month program gets 1 month free (pay for 3, train for 4). It shows on the packages while it runs and disappears by itself after. Anyone who signs up, or answers the questions in the app, while it runs gets `intake.offer = true` and keeps it: their payment message, tile and monthly reminder show it.
- **Friend link** (`/#friend`, with `?from=Name` when a client shares it): clients tap **Share with a friend** on their dashboard. The friend registers their interest (name, WhatsApp number, who shared it, and a box letting the coach WhatsApp them; `POST /api/interest`, same limits as the sign-up) and taps **Ask Breeze for my code**. They show under **Interested** in the Clients tab. **Make a code** gives a 6-character code (14 days, used once, only a hash kept; a new code replaces the old) with a **Send on WhatsApp** button: the code and a link that fills it in (`/#join?code=…`). The code opens the sign-up with their name and number filled in, and who shared it comes along to the sign-up and the client. 10 wrong codes from one place wait 15 minutes. Interests not signed up are deleted after about 2 months (never in backups).
- **Flags for the coach:** a number on the Clients tab and a note at the top of the coach's dashboard: new sign-ups, and interested people with no working code yet (`GET /api/coach/pending`; checked when the app opens, when it comes back to the screen, and every 5 minutes).
- **Every client leaves a WhatsApp number** (required on the sign-up, the friend link and the in-app questions), so every message button the coach taps opens that person's own chat with the message written: **Send the banking details** on a sign-up, **Send the code** on an interested person, and the messages on a client's tile and To do list. Older clients without a number are asked to add it (dashboard or waiting screen, and My profile, My answers); their tile says so. Payment messages end with "Reference: Apex - Name Surname".
- **Settings** (Clients tab, "Sign-ups, packages and payments"): the coach's WhatsApp number (for Message Breeze) and banking details (only in the coach's payment messages). They live only in D1, never in the code. The card also copies or shares the sign-up link with the packages.
- **WhatsApp messages** (`public/messages.js`): each client tile has a **WhatsApp messages** menu (payment details, payment received, program ready, weekly check-in, 6-week follow-up and tests, program ending, monthly payment reminder; only the ones that suit their package). Clients have **Message Breeze** buttons (ask for the banking details, I've paid, a general message). The app never sends a message itself: every one opens WhatsApp with the text ready, and a person taps send.

## Backups

Every Monday at 01:00 UTC (03:00 in South Africa) the Worker's cron copies every table into a second, private D1 database, `apex-coaching-backup` (binding `BACKUP`, created by the deploy workflow). The last 52 (a year) are kept. Log-in sessions, failed log-ins and the key for Claude are left out. The coach's Dashboard has a **Backups** box: when the last one ran, **Back up now**, and **Download a copy** (a JSON file of everything except password hashes; it holds health notes, so keep it private and never put it in this repo). Cloudflare's D1 Time Travel also lets you roll the main database back to any minute in the last 30 days.

## Editing a plan in the app (coach)

**✏️ Edit plan** on a client's row (or in the red bar while looking at their plan; **Edit my plan** on the coach's own row) opens the editor. **Swap a move everywhere** changes one move for another in every day, version, option, warm-up and cool-down; or change any move name or its sets and reps one by one, day by day (warm-up, moves, deload, options, cool-down, in workout order). The test-day lifts can be changed too. Move names from the Exercise library show a demo; typed names show none. Nothing changes until **Save**. A finished workout saves the move names and targets it was done with (`stampDone` / `asDone` in `public/plan.js`), so a later swap never rewrites a client's past logs or the weights suggested from them. Bigger changes (new days, blocks, phases) still go through Claude.

## Terms of use

The **Terms of use** page (menu) says clients train at their own risk, must share health changes, that the plan isn't medical advice, and limits the coach's responsibility as far as the law allows. Clients tick three boxes before they start (privacy, terms, health information); the server refuses the consent without all three. `PRIVACY_VERSION` in `worker/index.js` is 2 since the terms were added: raise it whenever the privacy notice or terms change, and every client is asked to agree again. The wording is a plain draft: have it checked by a lawyer or your insurer.

## Forgot password

When a client chooses their own password they get a **recovery code** (12 letters and numbers, `ABCD-EFGH-JKLM`), shown once; only a hash is kept. **Forgot your password?** on the log-in page takes the username, the code and a new password: the client is logged in straight away, every other device is logged out, and the used code is swapped for a new one (shown once). Five wrong codes lock it for 15 minutes. A new code can be made in My profile (needs the password). No code? **Ask my coach** puts "Forgot their password" at the top of the coach's dashboard (the answer is the same for any username, so it doesn't show who has an account); **New password** there clears it. Recovery codes are never in the downloaded backup.
