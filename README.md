# TeamSync

TeamSync is a role-aware collaboration workspace for coordinating people, meetings, tasks, communication, and operational work.

**Production workspace:** https://team.sincommunity.in  
**Repository:** https://github.com/sivakumarelango10-art/teamsinc

## What is included

- **Role-based workspace:** Founder, Admin, Founding Advisor, and Member experiences.
- **Tasks and planning:** Task assignment, status tracking, daily plans, progress reports, and task handovers.
- **Project Management Hub:** Project portfolio, ownership, department grouping, team membership, milestones, linked tasks, progress tracking, and overdue risk indicators.
- **Issue and bug management:** Report bugs, attach context, triage issues, and route work to departments.
- **Chat:** Channels, private groups with their own roles and settings, one-to-one chats, @mentions, voice messages, files and polls.
- **Profiles:** Photo, bio, links, international phone number, education, skills, experience and resume, with the owner choosing who sees them. A resume can fill in the profile after review.
- **Meetings and attendance:** Scheduling, invitations, and photo attendance with a dashboard, history and reports.
- **Collaboration:** Polls, shared notes, checklists, notifications, and task-transfer workflows.
- **Goals, time and capacity:** Goals with key results, a timer and weekly timesheets, leave with a calendar, and who has room for more work.
- **Requests and approvals:** One inbox for every decision, with several steps and a full history.
- **Knowledge base:** Spaces, articles with versions and drafts, reviews and search.
- **Automations:** A studio with a canvas: events, schedules and webhooks start steps with conditions, waits and approvals. Personal, for a department or for the workspace, with versions and a record of every run.
- **Integrations and MCP:** Gmail, Google Calendar with Meet, Google Drive and GitHub with rights the person chooses, and MCP servers whose tools an Admin allows one by one.
- **Joining and leaving:** Checklists, approvals, handover of work, equipment and the end of access.
- **Clients:** Clients, deals and follow-ups, and a separate portal where a client sees only what was shared.
- **Skills and learning:** Skills with confirmation, what teams are missing, certificates and learning paths.
- **Expenses:** Receipts, approval, paying back, budgets and reports.
- **Leadership overview:** The state of projects, work, approvals and incidents, with a briefing that links every statement to its source.
- **Incidents, recognition and surveys:** Reports with a timeline and postmortem, thanks, suggestions and anonymous surveys.
- **Search:** One search over everything the person may see (`/`).
- **AI Copilot:** Answers questions with live workspace data the person may see, and does work in every module with their rights, searches the web with `/research`, and helps Founders and Admins find problems of the app.
- **Personal AI keys:** Everyone can use their own Gemini, Groq and OpenRouter keys, with their own models, limits and usage. The model lists come from the providers.
- **Realtime and calling:** Supabase Realtime, WebRTC calling, and browser push notifications.
- **Progressive Web App:** Service worker and installable workspace shell.

## Technology

| Layer | Technology |
| --- | --- |
| Frontend | React 18, Vite 6, React Router, Tailwind CSS |
| API | Node.js 22+, Express 5 |
| Data | Supabase PostgreSQL, Supabase Auth, Supabase Storage, Row Level Security |
| Realtime | Supabase Realtime |
| AI | Google Gemini, Groq and OpenRouter through the authenticated server API |
| Hosting | Vercel |

## Requirements

- Node.js 22 or newer (use an LTS release).
- npm.
- A Supabase project for authentication and database-backed features.
- Gemini API credentials for AI features.
- A PostgreSQL connection string for the Express API and database-backed integration tests.

## Local setup

1. Clone the repository and install dependencies:

   ```bash
   git clone https://github.com/sivakumarelango10-art/teamsinc.git
   cd teamsinc
   npm ci
   ```

2. Create the local environment file:

   ```bash
   cp .env.example .env
   ```

   On Windows PowerShell:

   ```powershell
   Copy-Item .env.example .env
   ```

3. Configure the required values in `.env`. Keep private credentials out of source control and never expose them through a `VITE_` variable.

4. Start the frontend:

   ```bash
   npm run dev
   ```

   The Vite development server listens on port 5173. The Vite configuration also mounts the Express API middleware for local development.

5. In a separate terminal, start the standalone API when needed:

   ```bash
   npm run api
   ```

   The standalone API uses `PORT` or `API_PORT`, defaulting to port 3001.

## Environment variables

The `.env.example` file is the canonical template.

### Browser-safe values

| Variable | Purpose |
| --- | --- |
| `VITE_SUPABASE_URL` | Supabase project URL used by the browser client |
| `VITE_SUPABASE_ANON_KEY` | Supabase publishable/anon key; rely on RLS for data access |
| `VITE_VAPID_PUBLIC_KEY` | Public VAPID key for push subscription |

### Server-only values

| Variable | Purpose |
| --- | --- |
| `SUPABASE_URL` | Supabase URL used by server-side Auth verification |
| `SUPABASE_ANON_KEY` | Supabase public anon/publishable key used for server-side Auth verification |
| `DATABASE_URL` | PostgreSQL pooler connection string |
| `DIRECT_URL` | Direct PostgreSQL connection string for migrations/tools |
| `TEAMSYNC_API_KEY` | API key for trusted server-to-server ticket integrations |
| `TEAMSYNC_ALLOWED_ORIGINS` | Optional. Exact origins of other sites that may call the API, comma-separated. The app's own address always works, on every domain |
| `TEAMSYNC_WEBHOOK_URL`, `TEAMSYNC_WEBHOOK_SECRET` | Optional signed webhook for ticket changes |
| `TURN_URLS` with `TURN_SECRET`, or with `TURN_USERNAME` and `TURN_CREDENTIAL` | Call relay for people on mobile data or company networks. Without it, some calls cannot connect. |
| `GEMINI_API_KEY_FOUNDER` | Gemini key for Founder AI requests |
| `GEMINI_API_KEY_ADMIN` | Gemini key for Admin and fallback AI requests |
| `GEMINI_API_KEY_ADVISOR` | Gemini key for Founding Advisor AI requests |
| `GEMINI_API_KEY_MEMBER` | Optional dedicated Gemini key for Member requests |
| `GEMINI_API_KEY` | Optional global Gemini fallback |
| `GROQ_API_KEY` | Groq key. Answers when Gemini fails or has no key, and can search the web |
| `RESEND_API_KEY`, `MAIL_FROM` | Optional. E-mail for automations: see [docs/operations.md](docs/operations.md#background-work) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET` | Optional. Connections with Google and GitHub: see [docs/integrations.md](docs/integrations.md) |
| `GITHUB_TOKEN` | Optional read-only token for the build status in the Copilot. Needed only if the repository is private |
| `AI_KEYS_SECRET` | Encrypts personal AI keys and the access to connected services, at least 32 characters. Keep it unchanged: see [docs/ai-keys.md](docs/ai-keys.md) |

**Security requirements**

- Never prefix Gemini or Groq API keys, database credentials, `TEAMSYNC_API_KEY`, or other secrets with `VITE_`. Vite embeds `VITE_` values in browser assets.
- Supabase service-role keys must never be placed in browser configuration or committed to this repository.
- Supabase Auth verifies bearer sessions on protected server APIs. The server derives the workspace role from the linked `profiles` row; user ID, email, and role headers are not trusted.
- Rotate any Gemini credentials that were previously configured as `VITE_GEMINI_API_KEY_*`, because those values may have been exposed in previously built client bundles.
- List only other sites in `TEAMSYNC_ALLOWED_ORIGINS`, each with its exact origin.
- `vercel.json` sets a Content-Security-Policy. A new outside address (font, script, API) has to be added there. `tests/security-headers.test.js` checks that it still fits `index.html`.

## Database setup

SQL migrations are stored in `supabase/migrations/`. Apply them to the intended Supabase project in numeric order, using your normal migration workflow. Review each migration before applying it to a production database and take a database backup first.

Skip `008_harden_meetings_and_tickets_rls.sql`: it contains invalid SQL and `016` replaces it.

| Migrations | Feature | More |
| --- | --- | --- |
| 006, 023, 037 | Photo attendance, with photos only the Founder can open | [docs/attendance.md](docs/attendance.md) |
| 010, 011 | Project Management Hub | [docs/project-management-hub.md](docs/project-management-hub.md) |
| 014 to 021 | Group chat, mentions, private realtime, push | [docs/group-chat.md](docs/group-chat.md) |
| 022 | Extended profiles and their privacy settings | |
| 024 | Removes files when their records are deleted | |
| 025, 026 | Closes direct access that the app does not need | |
| 027 | Several departments per project, saved together with the team | [docs/project-management-hub.md](docs/project-management-hub.md) |
| 028 | Education and experience on profiles, phone numbers in E.164, no more personal photos and videos | |
| 029 | Everyone sees all projects with their progress, only the team sees inside, and one group chat per project that follows the team | [docs/project-management-hub.md](docs/project-management-hub.md) |
| 030 | Project showcase: posts with photos, videos and links for the whole workspace | [docs/project-management-hub.md](docs/project-management-hub.md#showcase) |
| 031 | Personal settings: the colour theme | [docs/themes.md](docs/themes.md) |
| 032 | Encrypted personal AI keys and the choice of AI | [docs/ai-keys.md](docs/ai-keys.md) |
| 033 | Deactivated accounts and visitors read nothing; duplicate policies and indexes removed | |
| 034 | Several AI keys for each person, AI usage, and recorded problems of the app | [docs/copilot.md](docs/copilot.md) |
| 035 | Ends the sessions of people who lose access, keeps visitors from listing pictures, and saves the reference of an error | [docs/operations.md](docs/operations.md) |
| 036 | Record of what the Copilot did | [docs/copilot.md](docs/copilot.md) |
| 038 to 045, 048 | Requests, leave, time and capacity, knowledge base, goals, meeting notes and incidents, recognition and surveys, automations | [docs/workspace-modules.md](docs/workspace-modules.md) |
| 046 | Push messages for the notifications of the bell | [docs/operations.md](docs/operations.md#background-work) |
| 047 | Faster rules for reading tasks | [docs/operations.md](docs/operations.md#load) |
| 049 | Connections with Gmail, Google Calendar and Meet, Google Drive, GitHub and MCP servers | [docs/integrations.md](docs/integrations.md) |
| 050 | Joining and leaving with checklists, handover, equipment | [docs/workspace-modules.md](docs/workspace-modules.md) |
| 051 | Clients, deals, follow-ups and the portal for clients | [docs/clients.md](docs/clients.md) |
| 052 | Knowledge base: saved summaries and counted searches | [docs/workspace-modules.md](docs/workspace-modules.md) |
| 053 | Skills, certificates, needs of teams and learning paths | [docs/workspace-modules.md](docs/workspace-modules.md) |
| 054 | Expenses, their categories and budgets of projects | [docs/workspace-modules.md](docs/workspace-modules.md) |
| 055 | Faster rule for clients | [docs/architecture.md](docs/architecture.md) |
| 056 | Plans the background job again; run it in a transaction of its own | [docs/operations.md](docs/operations.md) |
| 057 | Faster rules for reading group chats | [docs/operations.md](docs/operations.md#load) |
| 058 | Reports of messages, profiles and Copilot answers | [docs/workspace-modules.md](docs/workspace-modules.md#reported-content-058) |
| 059 | Refuses accounts with a password that somebody requests | [docs/operations.md](docs/operations.md) |
| 060 | Screenshots of bug reports can be opened only by people who may read the report | |
| 061 | Push messages of a browser go only to the person who used it last | |

The app expects every migration except 008. Apply new ones before deploying the code that uses them, and record each one: Supabase applies what is missing in its list by itself after a push ([docs/operations.md](docs/operations.md#supabase-and-github)). A project set up from scratch also needs two storage buckets that no migration creates: `avatars` (public, 5 MB, JPEG, PNG, WebP and GIF) and `chat-attachments` (private, 50 MB).

`supabase/schema.sql` is the base below the migrations, for an empty database only. In a database that is in use it changes nothing.

## AI Copilot API

The Copilot is described in [docs/copilot.md](docs/copilot.md). `POST /api/v1/ai/generate` answers single prompts for bug routing and department suggestions.

The server verifies the Supabase session, applies a per-user request limit and asks the AI the person chose in Settings with their own key ([docs/ai-keys.md](docs/ai-keys.md)). Without one, it uses the shared keys for the role loaded from the database. If none is configured, the API says so without exposing credentials.

`POST /api/v1/ai/resume` reads the resume of the signed-in person with their own AI key, or with the shared AI. The file is sent to that provider. The server checks every value of the answer and saves nothing: the person corrects and approves the result first. Only PDF and `.docx` files can be read; scanned PDFs need Gemini.

AI-generated actions should remain subject to explicit user confirmation and the underlying database permissions. A language model response is not an authorization decision.

## Commands

| Command | Description |
| --- | --- |
| `npm ci` | Install the exact lockfile dependencies |
| `npm run dev` | Start the Vite development server |
| `npm run build` | Create the production frontend build |
| `npm run preview` | Preview the production build locally |
| `npm run api` | Start the standalone Express API |
| `npm run lint` | Check the code with ESLint |
| `npm run verify` | Migration check, lint, all tests and the build, as CI does |
| `npm run check:migrations` | Names, order and unchanged old migrations |
| `npm run smoke` | Looks at the live site from outside, without changing anything |
| `npm run eval:ai` | Asks the real AI questions about made-up data: see [docs/operations.md](docs/operations.md) |
| `npm test` | Run the complete Node test suite |
| `npm run test:security` | Run API authentication and CORS regression tests |
| `npm run security:audit` | Audit production npm dependencies for high/critical vulnerabilities |

Database tests run against an in-memory PostgreSQL built from `supabase/schema.sql` and the migrations. They need no configured database and never connect to one.

## Deployment

The repository includes `vercel.json` and `api/index.js` for Vercel routing. When the Git repository is linked to Vercel, pushes to the configured production branch can trigger a deployment automatically.

Configure browser-safe `VITE_*` variables and server-only values separately in the Vercel project settings. Verify the Vercel deployment, API health endpoint, Supabase Auth, and database connectivity after each production change.

## Repository layout

[docs/architecture.md](docs/architecture.md) explains how a request, the rights, the database and the background work fit together, and where to look when something does not work.

```text
api/                  Vercel API entry point
docs/                 Feature and operational documentation
public/               Static assets and service worker
server/               Express app, middleware, routes, and services
src/                  React application, APIs, components, pages, and utilities
supabase/functions/   Supabase Edge Functions
supabase/migrations/  Ordered SQL migrations
tests/                Unit, regression, and integration tests
```

## Contributing and security

- Keep changes small, tested, and scoped to the owning layer.
- Add regression tests for authorization boundaries and bug fixes.
- Keep schema changes in a new migration; do not edit an already-applied migration.
- Never log access tokens, API keys, passwords, or private attendance photos.
- Report suspected vulnerabilities privately to the repository maintainers rather than publishing exploit details.
