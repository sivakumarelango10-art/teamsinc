# Production readiness report, 25 December 2026

It describes the state of that day. Every tracked file is listed in the [inspection ledger](production-readiness-ledger.md).

## A. Summary

**Verdict: conditionally production ready.** What the team uses every day works, is protected and has been released. Four things that only the owner can do are missing for an unconditional yes, see [I](#i-what-only-the-owner-can-do).

| | |
| --- | --- |
| Starting commit | `7cf7fc9` |
| Released code | `3c19343`, `aa39680` (a correction of a test), `1ea484e` (this report and F73), and the commit that added F74 |
| Database | Unchanged. No migration was needed; 057 stays the newest |
| Serious defect found | 1: saving the members of a department before the list had loaded removed all of them. Corrected |
| Known open defects | Low only, see [C](#c-findings) |

What people notice:

- The app shows a start screen at once, shapes of the content while a page loads, and says why something failed, with a way to try again.
- A chat message that could not be sent stays there and is never stored twice. After a lost connection the chat catches up.
- Pages no longer show zero or "nothing yet" when the data could not be read.

## B. Inspection of the repository

| | |
| --- | --- |
| Files today | 696 (675 at the start) |
| Read completely | 508 |
| Read in part | 125 |
| Excluded: images, video, lock file | 63 |
| Added, changed, deleted | 22, 111, 1 |
| Not changed, because nothing needed it | 563 |
| With something open | 6 |

What counts as complete, partial and excluded, and the reason for each, is written at the top of the ledger. Not every line of the migrations 004 to 057 and of the older tests was read. The finished database was inspected instead of the first, and the second were all run.

## C. Findings

Severity: High loses data or gives access, Medium shows something wrong or stops somebody, Low is everything else. "Browser" means that the correction was checked in a real browser, not by an automatic test.

### Corrected

| No. | Severity | Where | Cause | Correction | Guarded by |
| --- | --- | --- | --- | --- | --- |
| F26 | High | `DepartmentMembersModal`, `departmentsApi` | The whole list was sent, also when it had not loaded | Save only after loading, and only what changed is sent | `department-members.test.js` |
| F1 | Medium | `meetingService` | A repeated meeting with an impossible weekday was calculated without end | Weekdays and time zones are checked, answer 400 | `meeting-access.test.js` |
| F7, F11 | Medium | `apiRequest`, `supabase`, `notices` | Requests had no time limit; every failure was "check your connection" | Time limits, and one place that tells failures apart. A change that ran out of time is not repeated by itself | `failures.test.js` |
| F8 | Medium | `AuthContext`, `AppRoutes` | A dropped connection asked people to sign in again | Own page with "Try again"; it also tries again when the connection is back | Browser |
| F42 | Medium | 15 dashboards and lists | A failed load was shown as zero or "nothing yet" | `useLoaded` and `Loaded`: loading, reason with "Try again", or content | Browser |
| F19, F23, F24 | Medium | `TeamChat`, `roomMessages`, `chatOutbox` | Messages that came while offline were missing; a failed one vanished with its file; typing was blocked while sending | An outbox, an id chosen by the page, catching up after a gap | `chat-outbox.test.js` |
| F17, F21, F40 | Medium | `NotificationsMenu`, chat lists, `TaskDetailsModal` | Loading and failed looked like empty | Shown as what it is | Browser |
| F68 | Medium | `index.html`, `main.jsx` | The app waited for the font service and did not start without it | Fonts load beside the app | `public-pages.test.js` |
| F18, F71 | Medium | `Sidebar`, `Navbar`, `DashboardLayout` | The closed menu could be reached with the keyboard; the bar was too wide at 320 px | Hidden when closed, Escape closes it, a link to the content | Browser |
| F35 | Medium | `ImageCropperModal` | Editor, preview and saved picture used different calculations | One calculation for the three | `image-crop.test.js` |
| F48 | Medium | `Users` | The form closed although saving had failed | It stays open and shows the reason | Browser |
| F70 | Medium | `PushPermissionPrompt` | The question covered "Leave" in a call on a phone | Not shown during a call | Browser |
| F73 | Medium | `supabase/schema.sql` | The base schema began by deleting people, tasks and departments. It was meant for an empty database, but nothing stopped it in another one | It deletes nothing any more and is one transaction, so in a database that is in use it changes nothing. It was not run in production | `base-schema.test.js` |
| F74 | Medium | `lazyWithRetry`, `main.jsx` | After a release, somebody with an open tab saw "This page stopped working" for a moment before the page loaded again. Found in the recorded problems right after this release | The failure is no longer cancelled, so the page waits until it has loaded again. Repeated in a browser before and after | `chunk-loading-recovery.test.js` |
| F46 | Low | Chat, bug reports | Stored addresses were used as links without a check. The security policy of the page already stopped scripts | Only web addresses open | `web-address.test.js` |
| F2 | Low | Ticket and meeting routes | A missing body or a wrong date was answered with 500 | 400 with a reason | `ticket-requests.test.js` |
| F3, F5 | Low | `workflowService`, Copilot tools | Expense automations could not be tried; impossible dates passed | Added; checked | `automations`, `copilot-engine` |
| F6 | Low | `middleware/auth` | A failure while looking up the account was not recorded | Recorded, answer 503 | `reliability.test.js` |
| F69 | Low | `Login`, `AppRoutes` | After signing in, the dashboard opened instead of the wanted page | The wanted page opens once, never one of another role | `return-path.test.js` |
| F72 | Low | `failures.test.js` | The test depended on Node 24, CI uses 22 | Corrected in the test | Suite on both |
| F9, F10, F12 to F16, F22, F25, F27 to F34, F36 to F39, F41, F43 to F45, F47, F49, F50, F52 to F56, F58, F60 to F62, F64 to F67 | Low | See the ledger | Missing busy signs, double sending, areas that only a mouse could use, raw error texts, outdated words on the features page | Corrected one by one | Browser and lint |

Numbers that are missing were checked and are no defects.

### Open

| No. | Severity | What | Why it stays |
| --- | --- | --- | --- |
| F4, O1 | Low | A webhook of the ticket API that could not be delivered is marked for another try, but nothing tries again | No webhook is configured in production |
| O2 | Low | A voice message that cannot be played has no "Try again" | Closing and opening the chat helps |
| O3 | Low | `logo.png` is 192 kB | Slower first view of the public pages only |
| O4 | **Needs the owner** | Four legal values are placeholders | They cannot be invented |
| O5 | Low | The Copilot prepares outside services while a database transaction is open | No effect measured at the present size |
| O6 | Low | Creating a ticket and its history are two steps. When the second fails, the caller gets an error although the ticket exists | Rare, and nothing is lost |
| – | Low | Two storage buckets are created by hand in a new project | Written down in the README |
| – | Low | Chat files may have any type | The bucket is private and links expire |
| – | Low | 70 foreign keys have no index of their own | Tables are small; add them when a measurement shows a need |

## D. Loading and failures

How it is built: [architecture.md](architecture.md#loading-and-failures-in-the-page).

| Pattern | State |
| --- | --- |
| A. Start of the app | Start screen with name and mark in the HTML itself, checked also with the font service blocked |
| B. Change of page | The menu stays, a thin line shows the work |
| C, D. Dashboards, projects, tasks | Shapes of the content; what is there stays while it loads again |
| E. Chat | Shapes of messages; sending shows at once; "Not sent" with "Try again" and "Remove" |
| F. Files | A sign while a file is on its way; no percentage, because none is known |
| G. Copilot | Shows its steps, can be stopped, keeps the question after a failure |
| H. Meetings, attendance | Shapes, and an own message for a refused camera |
| I. Refresh in the background | Thin line; a failure says that what you see may be old |

No internet, no answer, too slow, no session, no permission, not found, empty and a failure of the server each have their own words. Loading screens follow the theme a person chose, so they are white on black by default and black on white in the light theme.

## E. Database and security

- 126 public tables, all with row level security and a primary key; 204 policies and 112 restrictive ones for active accounts. 13 tables have no policy, so only the server reads them.
- All 160 functions, 74 triggers and all grants were read. No way to gain access was found. Visitors have no rights on tables.
- 50 migrations are recorded in production. 001 to 005 and 009 are older than the record, and 008 is invalid and replaced by 016. Nothing was repeated or invented.
- Tried with made-up people against the real rules: nobody can make themselves Founder; a Member cannot change others or see foreign tasks; a Founder or Admin outside a group can neither read it nor add themselves; a member of a group cannot become its owner; leadership pages, attendance reports and the portal are refused.
- Connections to MCP servers refuse unencrypted, local and internal addresses. Copilot actions run with the rights of the person and ask before they reach several people, take something away or change access.
- The secret scan finds nothing in what is published. One matter about old credentials was reported to the owner privately.

### Environment variables

Names only. "Set" means that the name exists in production, not that the value was read.

| Name | Needed | Side | Purpose | Production | Secret |
| --- | --- | --- | --- | --- | --- |
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | Yes | Page and server | Database and sign-in | Set | No |
| `VITE_VAPID_PUBLIC_KEY` | For push | Page | Push messages | Set | No |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | No | Server | Only when they differ from the two above | The first is set | No |
| `DATABASE_URL`, `DIRECT_URL` | Yes | Server | Database | Set | Yes |
| `AI_KEYS_SECRET` | Yes | Server | Encrypts AI keys and connections | Set | Yes |
| `GROQ_API_KEY`, `GEMINI_API_KEY_FOUNDER`, `_ADMIN`, `_ADVISOR` | For AI | Server | Shared AI | Set | Yes |
| `GEMINI_API_KEY_MEMBER`, `GEMINI_API_KEY` | No | Server | Shared AI | Not set | Yes |
| `TEAMSYNC_API_KEY` | For tickets | Server | Ticket API | Set | Yes |
| `TEAMSYNC_WEBHOOK_URL`, `TEAMSYNC_WEBHOOK_SECRET`, `TEAMSYNC_ALLOWED_ORIGINS` | No | Server | Webhook of the ticket API | Not set | The secret |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | For Google | Server | Gmail, Calendar, Drive | **Missing** | The secret |
| `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET` | For GitHub | Server | GitHub | **Missing** | The secret |
| `RESEND_API_KEY`, `MAIL_FROM` | For e-mail | Server | E-mail of automations | **Missing** | The key |
| `TURN_URLS` with `TURN_SECRET`, or `TURN_USERNAME` and `TURN_CREDENTIAL` | Advised | Server | Calls through strict networks | Not set | Yes |
| `APP_URL`, `DATABASE_SSL_CA`, `GITHUB_TOKEN`, `GITHUB_REPOSITORY`, `VITE_MAINTENANCE` | No | Mixed | Special cases, see the README | Not set | The token |
| `TEAMSYNC_API_URL`, `SUPABASE_PUBLISHABLE_KEY` | No | – | Not used by the code, can be removed | Set | No |
| `SEND_PUSH_SECRET`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | For push | Supabase function | Push messages | Set | Yes |

## F. Evidence of the tests

| Check | Result |
| --- | --- |
| `npm test` | 764 of 764, none skipped, on Node 22 like CI |
| `npx eslint .` | No finding |
| `npm run check:migrations` | 57 consistent |
| `npm audit`, `npm ls` | 0 known weaknesses, tree complete |
| `npm run build` | Works, 7 public pages |
| Type check | None: the project is plain JavaScript |
| Gitleaks | Nothing in the published files |
| CI | `aa39680` and `1ea484e`: success. `3c19343` failed because of F72 |
| Smoke check of the live site | 7 of 7 |

In a real browser, with the production build, an isolated copy of the database and made-up people:

- About 290 visits of pages for the four roles at desktop, tablet, phone and 320 px: no sideways scrolling, no errors in the console. Tablet was not tried with every role.
- Chat between two people, a group, a project with a task that arrives live on a phone, profile, theme, upload, attendance with camera, a voice call, keyboard only, and reduced motion.
- Failures: 503, 500, 403, a broken gateway, no connection, an expired session, a blocked font service. Each says what happened and recovers.

Live, without an account: ten addresses at 1280, 375 and 320 px. No errors, service worker active, 0.13 to 1.1 s until loaded.

Stand-ins were used for the sign-in with Google, the camera and the AI in the page. The real AI was asked 11 questions about made-up data earlier that day and answered all of them correctly.

**Load**, measured on an isolated copy with 100 people before this work: 1,993 requests at 41 per second, no failure of the server; half of the reads within 22 ms and 95 % within 63 ms; live messages within 262 ms and 643 ms. The queries were not changed since.

## G. Features

| Feature | State | Remark |
| --- | --- | --- |
| Start, loading, failures, offline | PASS | Browser |
| Roles and protected pages | PASS | Browser and API, local copy |
| Dashboards, projects, tasks | PASS | Browser, local copy |
| Direct and group chat, files | PASS | Browser, local copy |
| Profile, settings, themes | PASS | Browser, local copy |
| Notifications of the bell | PASS | Browser, local copy |
| Public pages | PASS | Live |
| Sign-in with Google | CODE VERIFIED | Not repeated with a real account after this release |
| Departments, daily plan, bugs, reports | CODE VERIFIED | Pages opened, changes covered by tests |
| Meetings, notes, calendar | CODE VERIFIED | Pages opened, rules covered by tests |
| Requests, leave, time, expenses, capacity, knowledge, goals, incidents, recognition, skills, joining and leaving, clients, insights | CODE VERIFIED | Pages opened, rules covered by tests |
| Portal for clients | CODE VERIFIED | Refusals tried, no real client |
| Automations | CODE VERIFIED | Ran in the load test; e-mail is missing |
| Copilot | CODE VERIFIED | Real AI outside the page, stand-in inside it. The free key allows about 7 questions in 30 s |
| MCP servers | CODE VERIFIED | One public server from a local copy, none in production |
| Ticket API | CODE VERIFIED | Repeating a failed webhook: NOT IMPLEMENTED |
| Voice and video calls | PENDING DEVICE TEST | Voice works between two browsers on one computer; different networks not tried |
| Attendance with photo | PENDING DEVICE TEST | Works with a pretend camera |
| Push for chat and calls | PASS | Confirmed by the owner on two devices with an earlier release |
| Push for the bell | PENDING DEVICE TEST | Never triggered in production so far |
| Gmail, Calendar, Drive, GitHub | BLOCKED | Credentials are missing |
| E-mail of automations | BLOCKED | Credentials are missing |
| Legal pages | BLOCKED | Four values are missing; the pages say that they are a draft |

No feature is known to fail.

## H. Deployment

| | |
| --- | --- |
| Way | Pushed to `main`, no pull request, no rewritten history |
| Vercel | Production, `aa39680` and `1ea484e`, success |
| Health | `/api/health` answers 200, database ok |
| Background work | 144 runs in the last two hours, all succeeded |
| Recorded problems since the release | Two, both F74 and the same as the two of 23 December. A tab that is still open from before this correction can record it once more |
| Not looked at | The logs of Vercel itself: the connection has no access to that team |
| Way back | Promote the previous deployment (`7cf7fc9`) in Vercel. The database did not change, so nothing else is needed |

The checks above were repeated for every commit after `aa39680`.

## I. What only the owner can do

Before an unconditional yes:

1. The credential matter from the private report.
2. The four legal values in `src/pages/legal/legalDetails.js`, then a check by a lawyer.
3. On real phones: attendance with photo, a call between two networks, and a notification of the bell.
4. Make sure that two-step verification is on for the Founder.

When wanted:

5. Google, GitHub and Resend: create the credentials and enter them in Vercel ([integrations.md](integrations.md), [operations.md](operations.md)).
6. A TURN server for calls through strict networks.
7. A paid AI key when several people use the Copilot at once.
8. A check of the site every few minutes by an outside service. The one in GitHub ran 4 to 8 hours apart.
9. Switch on Dependabot for updates of packages.

## J. Verdict

**CONDITIONALLY PRODUCTION READY.** The team can go on using it. The conditions are points 1 to 4 above.
