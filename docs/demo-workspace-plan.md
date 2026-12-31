# Plan: demo workspace for Microsoft's testers

Written on 31 December 2026. **Step 1 is built, on this computer only: nothing is published, and no demo project exists yet.** How to set it up: [demo-workspace.md](demo-workspace.md). The plan belongs to step 5 of [microsoft-store-readiness.md](microsoft-store-readiness.md).

## Why it is needed

Microsoft requires a working demo account for a product with a sign-in (policy 10.3.1) and a server that is running during the test (10.3.2). Today only registered Google accounts can sign in, and there is one workspace, with real people in it.

## Recommendation

A second, complete copy of TeamSinc at `demo.team.sincommunity.in` with its own database and invented people. The same code runs in both, so the demo shows what people really get. The sign-in page of the live app gets one small link to it.

| Option | For | Against |
| --- | --- | --- |
| **Own address and own database (recommended)** | The demo holds no key and no data of the live workspace. A mistake in the demo cannot reach it | The installed app shows a bar with the address while the demo is open, because it is another site |
| Switch inside the live app between two databases | No such bar | The live app would have to know two databases and two sign-ins. One mistake there mixes real and invented data |
| Test account in the real workspace | Least work | Testers read real chats and names. Google may refuse the sign-in |

## What the tester does

1. Opens the installed app and chooses **Try the demo workspace** below the Google button.
2. Signs in with an e-mail address and password from the notes for certification.
3. Sees a workspace full of invented work, with a line on top: "Demo workspace. The people are invented and everything is reset every night."

Three accounts: a Founder, who sees every feature, and two Members, so that chats and calls can be tried between two people. The addresses are invented (`…@example.com`) and never get mail.

## What gets built

### In the code (the same commit serves both sites)

| Part | Change |
| --- | --- |
| Sign-in | A form for e-mail and password, first choice when `VITE_DEMO=1`. The live site shows Google first and the form at `/login#password`. Whether its Supabase project really refuses passwords gets checked |
| Link | "Try the demo workspace" on the live sign-in page, only when `VITE_DEMO_URL` is set. Without the setting it disappears |
| Line on top | Shown on every page of the demo |
| Fixed addresses | `calendarSync.js` and `workflowFacts.js` contain the live address, so links made in the demo would lead to the live site. Both will use `APP_URL`, as `oauth.js` does |
| `index.html`, `vercel.json` | Connection hint and security header name only the live database. The hint will follow the settings. The header needs the demo database as well; both sites share that file |
| Search engines | The demo answers everywhere with `noindex` |

### In the demo database

- `supabase/schema.sql` and the migrations 001 to 058 without 008, one by one, and the two storage buckets that no migration creates.
- **Migration 038 enters the live address for background work.** Without a change, the demo would call the live server every five minutes. The setup script replaces the address in the same transaction as 038, before the first call can happen.
- New sign-ups are off. Only the three accounts exist.
- Invented content: 11 people in the six departments of the app, tasks in every state, 3 projects, chats and groups, meetings, leave, goals, articles, expenses, a client and one open report. Dates count from today, so nothing looks old.
- Every night a job inside the demo database deletes everything and creates the content again. It also restores the passwords and removes sign-in factors, so nobody can lock out the next tester. Uploaded files are queued and removed by the app at the next sign-in of the Founder, because SQL cannot delete files. **This job never becomes a migration**, so it cannot reach the live database.

### Connections of the demo

| Service | In the demo |
| --- | --- |
| Copilot | On, with its own key and a spending limit. Never the live key |
| Push messages | Off at first; messages appear while the app is open. Before the submission we either set up separate keys or say so in the notes |
| E-mail, Google, GitHub | Not set up. The app already says so on those pages |
| Calls | On. Across strict networks a call can fail without a relay server, as in the live app |

## Safeguards

1. The setup and content scripts refuse to run when the address is that of the live database, and only run when the target is marked as a demo.
2. Its settings are in `.env.demo`, which Git already ignores. No value is copied from the live project.
3. Passwords are created by a script and handed over in that file only. You enter them in Partner Center; they never go into the code, which is public.
4. After the setup, a check proves that the demo makes no request to the live site or database.
5. Limits for file size and AI use stay as they are in the live app.

## Steps

Each step marked **asks first** waits for your yes.

| # | Step | Who | Done when |
| --- | --- | --- | --- |
| 1 | **Done.** Code changes, content and setup scripts, on this computer only | Claude | All tests pass, and the demo runs here against a test database with all three accounts |
| 2 | Publish the code; without the settings nothing changes on the live site. **asks first** | Claude | Live sign-in page looks the same |
| 3 | Create the Supabase project and the Vercel project, including any payment | You | Both exist and are empty |
| 4 | Fill in `.env.demo` and the Vercel settings of the demo | You, with a list of names | Claude's check finds every name, without showing values |
| 5 | Set up the demo database and content. **asks first** | Claude | Migrations recorded, 3 accounts sign in, no request to the live site |
| 6 | Add the DNS entry for `demo.team.sincommunity.in` | You | The address opens with a valid certificate |
| 7 | Test every page as each role, two resets in a row, and the way from the installed app in Edge to the demo and back | Claude, installed app with you | Report without open errors |
| 8 | Turn on the link on the live site. **asks first** | Claude | The link opens the demo |
| 9 | Write the notes for certification: accounts, a tour in 10 steps, limits | Claude; you add the passwords | Text ready to paste |

## Afterwards

- The demo has to stay online after the approval, because every update is tested again.
- Each push to `main` updates both sites. **A new migration must be applied to both databases**, otherwise the demo breaks. A check will compare them, and the workflows Smoke and Uptime will include the demo.

## Cost

| Item | Situation | Estimate |
| --- | --- | --- |
| Supabase | The free plan allows two active projects, and two are active: the live database and `sincapp`. Free projects are also paused when they are hardly used, which could happen during a test | Organisation already on Pro: from about 10 USD a month. Otherwise a new Pro organisation only for the demo: from 25 USD a month |
| Vercel | One repository may have several projects (25 on the Hobby plan) | No extra fee known. The Hobby plan is for personal, non-commercial use only; please check your plan, also for the live site |
| AI | Own key with a limit | Depends on the limit you set |

Check the prices before you order: [Supabase](https://supabase.com/pricing), [Vercel](https://vercel.com/pricing).

## Two things to settle with it

1. **Reported content cannot be removed by those who decide.** Policy 11.12 asks for a way to report content and to review and remove it. Today the Founder can delete messages in the channels, group owners and admins those in their group, and nobody but the author a direct message. Recommendation: a button "Remove the message" when deciding about a report, limited to that one message and recorded. It needs a migration.
2. **Starting an attendance session needs a second factor**, an authenticator app or a passkey. The rule stays. The notes explain it, and the content includes a finished session.

## Not certain

- How exactly Edge shows the demo inside the app installed from the Store. Tested in step 7. If the bar is a problem, the web app setting `scope_extensions` could remove it; Microsoft's documentation last described that as a trial.
- Whether Microsoft accepts a demo on a second address. The policies do not forbid it, but do not mention it either. The notes will explain why it is there.
- The current plans at Supabase and Vercel. They were not visible from here.

## Sources

[Microsoft Store Policies 7.20](https://learn.microsoft.com/en-us/windows/apps/publish/store-policies), [Fix certification failures](https://learn.microsoft.com/en-us/windows/apps/publish/fix-submission-failures), [Handle links in web apps, Edge](https://learn.microsoft.com/en-us/microsoft-edge/progressive-web-apps/how-to/handle-urls), [Supabase: pausing](https://supabase.com/kb/faqs/platform/free-project-pausing), [Supabase: billing](https://supabase.com/docs/guides/platform/billing-on-supabase), [Vercel: limits](https://vercel.com/docs/limits), [Vercel: fair use](https://vercel.com/docs/limits/fair-use-guidelines)
