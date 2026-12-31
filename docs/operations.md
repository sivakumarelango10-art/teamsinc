# Operations

## When something fails

Every answer of the API has an `X-Request-Id`. A failure also carries it in its body:

```json
{ "success": false, "error": "An unexpected server error occurred.", "category": "server_error", "requestId": "3f9a1c0b72de", "retry": true }
```

- `category`: `invalid_request`, `sign_in_required`, `not_allowed`, `not_found`, `conflict`, `gone`, `too_large`, `too_many_requests`, `unavailable` or `server_error`.
- `retry` is there when the same request can work later (429 and 5xx). `Retry-After` says when, if it is known.
- The page shows the reference with server errors. Search the logs in Vercel for it: each failure is one line of JSON with the reference, method, path, status and cleaned message.
- Repeated problems are counted in `system_issues`, with the reference of the last one. The Founder and Admins ask the Copilot "Which problems does the app have?" ([copilot.md](copilot.md)).

## Monitoring

- `GET /api/health` answers 200, or 503 when the database cannot be reached.
- The workflow **Uptime** opens the live site every 30 minutes at best; GitHub often starts it hours later. When it fails, GitHub sends an e-mail to the person who last changed its schedule. Check in GitHub under Settings, Notifications, Actions that these e-mails are on. A dedicated service is faster; point it at `/api/health`.

## Maintenance

Set `VITE_MAINTENANCE=1` in Vercel and deploy again. People see a notice and the API answers 503 with `Retry-After`; `/api/health` keeps working. Remove the variable and deploy again to open the app.

## Background work

The database wakes the server every five minutes and right after an event that an automation waits for: `pg_cron` runs `private.wake_background_runner()`, which calls `POST /api/v1/jobs/run` with a secret that only the database holds (`private.background_runner`). `server/services/jobService.js` does the work: automations, reminders of approvals, goals, articles, timers and incidents, new incidents from repeated problems, and messages about tickets that another system could not take (up to five tries). Several calls at once do nothing twice.

- `SELECT last_run_at, last_result FROM private.background_runner` shows the last run. If `last_run_at` is old, look at `cron.job_run_details` and `net._http_response`.
- A job that is listed in `cron.job` but has no run was planned inside a very large transaction, and pg_cron missed it. Planning it once more in a transaction of its own (056) is enough. Therefore apply migrations one by one, or run 056 again at the end.
- If the address of the app changes, change `url` in that table. To replace the secret, change `secret`; nothing else holds it.
- An automation that fails for a passing reason is tried again as often as its settings say, then its owner is told. Founder and Admins see each step under Automations, Runs, and can repeat a run there.
- Connections with Google and GitHub need their own values in Vercel, see [integrations.md](integrations.md).
- E-mails need `RESEND_API_KEY` and `MAIL_FROM` in Vercel. Without them the page says that e-mail is not set up.

Notifications of the bell also arrive as push messages. The trigger `notifications_push` (046) calls the Edge Function `send-push` with the same secret as the trigger for messages. After changing the function: `supabase functions deploy send-push --project-ref <ref>`.

## After a deployment

The workflow **Smoke** runs after each production deployment, and by hand: `npm run smoke`. It opens every page, checks the health of API and database, that private data is refused without a session, and the security headers. It changes nothing.

`npm run check:migrations` (also in CI) refuses a changed or renamed migration that is already on `main`, and a gap in the numbers.

## Supabase and GitHub

The Supabase project is connected with the repository. After each push to `main`, the check **Supabase Preview** compares `supabase/migrations/` with the list of the database (`supabase_migrations.schema_migrations`), by the number at the start of the file name. **It applies every file that is missing in the list to the live database, without asking.** Therefore, for each new migration:

1. Try it on the live database in a transaction that is rolled back, and get the approval of the owner.
2. Apply it and record it in the same transaction: `INSERT INTO supabase_migrations.schema_migrations (version, name) VALUES ('060', '060_private_uploads')`. The version is the number of the file, not a date.
3. Push.

- "Remote migration versions not found in local migrations directory" means that the list has a version without a file. Until 31 December 2026 versions were recorded as dates, and the check failed after every push.
- "Found local migration files to be inserted before the last migration" means that an older file is missing in the list. 008 is listed although it was never applied: it is invalid, and 016 replaces it. Never remove it from the list, or Supabase tries to apply it.
- To stop the automatic part, switch off "Deploy to production" in the GitHub integration of the project.

## Addresses

`vercel.json` lists the pages of the app. **A new top-level route has to be added there**, otherwise it answers 404 with `public/404.html`; `tests/public-pages.test.js` checks this.

## Public pages and search engines

The start page, `/features`, `/help`, `/about` and the legal pages can be read without an account. `build/publicPages.js` writes each one as a complete HTML file at the end of `npm run build`, so crawlers need no JavaScript; the app itself is `app.html`. `src/pages/public/pageList.js` holds their titles and descriptions. A new public page also goes into `public/sitemap.xml`, `public/llms.txt` and `vercel.json`; `tests/public-pages.test.js` checks that they agree.

- The start page has none of the code of the app. `public/start.js` sends people who are signed in, or return from the Google sign-in, on to `/login`.
- The start page looks like `/login`: both use `SignInScreen.jsx`. Its button opens `/login#google`, which starts the Google sign-in at once. `/login#password` opens the form for accounts with a password.
- Nobody can request an account with a password (059). "Add user" in the Supabase dashboard is refused as well.
- The pictures on `/about` are in `public/screens/`: the real app with invented people and content, never a picture of the live workspace. Each has a `-phone` version for small screens.
- Every other address answers with `X-Robots-Tag: noindex`, and their data needs a sign-in anyway.
- The pages say that TeamSinc is a product of SINC and who founded and developed it. Name, address, profiles and founder of SINC are in `SINC` in `pageList.js`; the search data uses the same ids for SINC and its founder as the website of SINC. A link from that website to `https://team.sincommunity.in/` helps the most.
- `public/robots.txt` lets search crawlers in and asks crawlers that collect training data to stay out. To allow training, delete that group.
- Look at the built pages with `npm run build` and `npm run preview`.

Search engines find the pages faster when the owner registers the site, once. The DNS of `sincommunity.in` already holds a Google verification record. If Google Search Console shows the domain property `sincommunity.in`, it includes `team.sincommunity.in`; otherwise add the property `https://team.sincommunity.in` and confirm it. Open **Sitemaps** and send `https://team.sincommunity.in/sitemap.xml`. Then use **URL inspection** and **Request indexing** for the start page. In Bing Webmaster Tools, import the property from Search Console, or do the same steps. Neither step guarantees that a page is listed.

## Secrets

CI scans all files and every commit since 23 December 2026 with Gitleaks and `.gitleaks.toml`. If it finds a real secret, first replace that secret at its provider, then remove it from the code. Removing it alone is not enough, because the repository is public.

## Legal pages and cookies

- `src/pages/legal/legalDetails.js` holds the name, contact, governing law and photo retention. The owner gave them on 31 December 2026. A lawyer has not checked the pages. Whoever changes the photo retention there also changes `removeOldPhotos`.
- `src/utils/cookieChoice.js` keeps the choice on the device. Page statistics (Vercel Web Analytics) load only after "Accept". When a new optional purpose is added, describe it on `/cookies` and raise `CHOICE_VERSION`, so that everybody is asked again.

## Quality of the Copilot

`npm run eval:ai` asks the real AI eleven questions about made-up data, among them facts, missing data, changes, unclear names, text planted by others, rights and language. The free plan of Gemini allows about seven in half a minute; run them in groups with `--test-name-pattern`. Run it after changing the instructions, tools or default model. It uses the Gemini key in `.env`.

## Load

### With group chats, attendance and the Copilot, 25 December 2026

The same setup as below, plus 12 groups with 2,400 messages, people who read their groups and attendance, and the Copilot with a stand-in for the AI that needs about a second. 100 people, 1,993 requests, 41 a second:

| | p50 | p95 | p99 | Server errors |
| --- | --- | --- | --- | --- |
| Reading (1,488) | 22 ms | 63 ms | 121 ms | 0 |
| Writing (459) | 23 ms | 64 ms | 85 ms | 0 |
| Messages of a group | 8 ms | 35 ms | 71 ms | 0 |
| Automation finished after its event (54) | 329 ms | 1,070 ms | 1,182 ms | 0 |
| Chat message on the screens of 25 people (1,125) | 262 ms | 643 ms | 771 ms | 0 |

Eight requests were refused, all of them rightly (a second timer, a Founding Advisor who wrote in the general channel). 55 attempts to read the group of others showed nothing. Nothing was saved twice.

- **Before migration 057** the messages of a group took up to 3.4 seconds and reading as a whole 534 ms (p95), because the rule asked for the membership again for every message.
- **An overloaded sign-in service** answers 429 or 500. The API used to call that an expired session; now it answers 503, and the page repeats a read.
- The sign-in service in the containers opens connections without a limit and used up all 60. For this test it was held to 10. In Supabase, check how many connections Authentication may use before many people use the app at once.

### With clients, learning, expenses and the leadership overview, 25 December 2026

The same setup as below, plus 240 clients with 3,600 notes, 80 skills, 40 learning paths and 3,000 expenses, and people who also use the new pages. 100 people, 2,063 requests, no failure:

| | p50 | p95 | p99 | Failed |
| --- | --- | --- | --- | --- |
| Reading (1,625) | 24 ms | 84 ms | 174 ms | 0 |
| Writing (438) | 34 ms | 82 ms | 178 ms | 0 |
| Search | 93 ms | 221 ms | 405 ms | 0 |
| Automation finished after its event (68) | 168 ms | 1,026 ms | 1,055 ms | 0 |
| Chat message on the screens of 25 people (950) | 352 ms | 981 ms | 1,115 ms | 0 |

43 requests a second, at most 53 of 60 connections open. Before migration 055 the clients page took up to a second, because its rule asked for the role again for every client. The leadership overview is the heaviest page (about 0.5 seconds); only leaders open it.

### The first modules, 25 December 2026

100 people signed in at the same time on one computer: real Supabase services in containers (sign-in, PostgREST, Realtime, Postgres 17), four API processes with five connections each, and a database held to 2 cores and 1 GB, about the size of production. Made-up data: 120 people, 2,000 tasks, 100 articles, goals, requests, recorded time and automations. Each person pauses 1 to 4 seconds between clicks; 80% read, 20% write; 45 seconds.

| | p50 | p95 | p99 | Failed |
| --- | --- | --- | --- | --- |
| Reading (1,943) | 23 ms | 110 ms | 418 ms | 0 |
| Writing (440) | 24 ms | 121 ms | 462 ms | 0 |
| Search | 90 ms | 638 ms | 873 ms | 0 |
| Automation finished after its event (78) | 275 ms | 1,323 ms | 1,565 ms | 0 |
| Chat message on the screens of 25 people (1,425) | 292 ms | 951 ms | 1,740 ms | 0 |

49 requests a second, no server errors, at most 56 of 60 connections open. 20 identical timers, 10 decisions, 8 leave requests and 10 background runs sent at once were each saved exactly once.

It leaves out the internet and cold starts of Vercel. What it showed:

- **Live updates are the limit.** Supabase checks each change once for every listener without a filter. When all 100 people listened to all notifications, messages arrived 30 seconds late. Pages about one person therefore listen with a filter (`table?column=eq.value` in `useRealtime`). The free plan also delivers at most 100 live messages a second: one chat message to 100 open screens uses all of it.
- **Connections are close to the limit** of 60 when many server instances run. If "too many connections" appears, a larger database is the answer.
- A rule that calls a function for every row is slow. Use `id IN (SELECT private.my_…())`, and PL/pgSQL for functions that every rule needs (047).

### Tasks, chat and attendance, 23 December 2026

Measured on 23 December 2026 on one computer, with made-up data (2,000 tasks, 20,000 messages): the real API in two processes with the connection limits of Vercel, the PostgREST version of Supabase and a Postgres with 60 connections. It leaves out the internet, Vercel's cold starts and Realtime.

| 100 people | Requests/s | p50 | p95 | p99 | Failed | Connections |
| --- | --- | --- | --- | --- | --- | --- |
| Normal use, a click every 1 to 3 seconds: reading | 44 | 22 ms | 52 ms | 137 ms | 0 | 22 of 60 |
| The same: writing | | 20 ms | 55 ms | 70 ms | 0 | |
| All send their attendance twice in the same second | 359 | 414 ms | 535 ms | 543 ms | 0 | 23 of 60 |
| No pauses at all: reading | 144 | 289 ms | 2,730 ms | 4,215 ms | 0 | 23 of 60 |

Attendance ended with exactly 100 records and every confirmed message was stored once. Without any pauses, the lists that pages read directly from Supabase become slow first, not the API or the connections.
