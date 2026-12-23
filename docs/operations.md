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
- The workflow **Uptime** opens the live site every 30 minutes. When it fails, GitHub sends an e-mail to the person who last changed its schedule. Check in GitHub under Settings, Notifications, Actions that these e-mails are on. A dedicated service is faster; point it at `/api/health`.

## Maintenance

Set `VITE_MAINTENANCE=1` in Vercel and deploy again. People see a notice and the API answers 503 with `Retry-After`; `/api/health` keeps working. Remove the variable and deploy again to open the app.

## Addresses

`vercel.json` lists the pages of the app. **A new top-level route has to be added there**, otherwise it answers 404 with `public/404.html`; `tests/public-pages.test.js` checks this.

## Public pages and search engines

The start page, `/features`, `/help`, `/about` and the legal pages can be read without an account. `build/publicPages.js` writes each one as a complete HTML file at the end of `npm run build`, so crawlers need no JavaScript; the app itself is `app.html`. `src/pages/public/pageList.js` holds their titles and descriptions. A new public page also goes into `public/sitemap.xml`, `public/llms.txt` and `vercel.json`; `tests/public-pages.test.js` checks that they agree.

- The start page has none of the code of the app. `public/start.js` sends people who are signed in, or return from the Google sign-in, on to `/login`.
- The start page looks like `/login`: both use `SignInScreen.jsx`. Its button opens `/login#google`, which starts the Google sign-in at once.
- The pictures on `/about` are in `public/screens/`: the real app with invented people and content, never a picture of the live workspace. Each has a `-phone` version for small screens.
- Every other address answers with `X-Robots-Tag: noindex`, and their data needs a sign-in anyway.
- The pages say that TeamSinc is a product of SINC and who founded and developed it. Name, address, profiles and founder of SINC are in `SINC` in `pageList.js`; the search data uses the same ids for SINC and its founder as the website of SINC. A link from that website to `https://team.sincommunity.in/` helps the most.
- `public/robots.txt` lets search crawlers in and asks crawlers that collect training data to stay out. To allow training, delete that group.
- Look at the built pages with `npm run build` and `npm run preview`.

Search engines find the pages faster when the owner registers the site, once. The DNS of `sincommunity.in` already holds a Google verification record. If Google Search Console shows the domain property `sincommunity.in`, it includes `team.sincommunity.in`; otherwise add the property `https://team.sincommunity.in` and confirm it. Open **Sitemaps** and send `https://team.sincommunity.in/sitemap.xml`. Then use **URL inspection** and **Request indexing** for the start page. In Bing Webmaster Tools, import the property from Search Console, or do the same steps. Neither step guarantees that a page is listed.

## Secrets

CI scans all files and every commit since 23 December 2026 with Gitleaks and `.gitleaks.toml`. If it finds a real secret, first replace that secret at its provider, then remove it from the code. Removing it alone is not enough, because the repository is public.

## Legal pages and cookies

- `src/pages/legal/legalDetails.js` holds the name, contact, governing law and photo retention. The pages say "draft" until all four are filled in. Have them checked by a lawyer.
- `src/utils/cookieChoice.js` keeps the choice on the device. Page statistics (Vercel Web Analytics) load only after "Accept". When a new optional purpose is added, describe it on `/cookies` and raise `CHOICE_VERSION`, so that everybody is asked again.

## Quality of the Copilot

`npm run eval:ai` asks the real AI six questions about made-up data: facts, missing data, preparing a change, text planted by others, rights and language. Run it after changing the instructions, tools or default model. It uses the Gemini key in `.env`.

## Load

Measured on 23 December 2026 on one computer, with made-up data (2,000 tasks, 20,000 messages): the real API in two processes with the connection limits of Vercel, the PostgREST version of Supabase and a Postgres with 60 connections. It leaves out the internet, Vercel's cold starts and Realtime.

| 100 people | Requests/s | p50 | p95 | p99 | Failed | Connections |
| --- | --- | --- | --- | --- | --- | --- |
| Normal use, a click every 1 to 3 seconds: reading | 44 | 22 ms | 52 ms | 137 ms | 0 | 22 of 60 |
| The same: writing | | 20 ms | 55 ms | 70 ms | 0 | |
| All send their attendance twice in the same second | 359 | 414 ms | 535 ms | 543 ms | 0 | 23 of 60 |
| No pauses at all: reading | 144 | 289 ms | 2,730 ms | 4,215 ms | 0 | 23 of 60 |

Attendance ended with exactly 100 records and every confirmed message was stored once. Without any pauses, the lists that pages read directly from Supabase become slow first, not the API or the connections.
