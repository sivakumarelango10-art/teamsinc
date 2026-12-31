# How TeamSync is built

## The way of a request

1. The page calls Supabase directly for the older parts (tasks, projects, chats, profiles) or the API (`/api/v1`) for everything else. Only `src/api/` does this.
2. The API runs as one function on Vercel (`api/index.js` → `server/app.js`). `requireUserAuth` asks Supabase whether the session is real and loads the role and state of the account from the database. Nothing about identity comes from the page.
3. A route in `server/routes/` checks the input and calls a service. The rules and the SQL are in `server/services/`.
4. Reads use `readAs()`: the role `authenticated` with row level security, in a read-only transaction. Writes run in `transaction()` after the service has checked the rights, because the server's own pool bypasses row level security.
5. Realtime tells other open pages that a table changed. They load again through the same checks.

## Who may do what

There are three separate kinds of rights:

| Kind | Where | Values |
| --- | --- | --- |
| Workspace role | `profiles.role` | Founder, Admin, Founding Advisor (reads what leaders read), Member |
| Responsibility | `departments.manager_id`, `projects.owner_id`, `clients.owner_id` and teams | Decides about the people, project or client it names |
| Chat role | `chat_group_members.role` | Owner, admin or member of one group |

Clients are none of these. They sign in to `/portal` with an entry in `client_accounts`, have no profile, and every other address of the API refuses them. The details for each module are in [workspace-modules.md](workspace-modules.md).

## Database

- Every table in `public` has row level security. Tables with policies also have the restrictive policy "Active accounts only". A table without any policy is for the server only.
- Tables of the modules are opened with `private.open_for_reading(table, condition, live)`: browsers may read what the condition allows and never write.
- Functions with raised rights have a fixed `search_path`, and visitors cannot run any. `tests/workspace-security.test.js` checks this for every table and function.
- `private` holds what no browser may reach: the secret of the background work, `tell_automations`, `my_clients()` and similar helpers.
- Files are in private storage. `workspace_files` says which record a file belongs to, and `private.can_see_record()` who may open it. Deleting a record puts its files on the list that `cleanUpDeletedFiles()` works through.
- Migrations only go forward. Trying them inside a transaction that is rolled back shows problems before they reach production.

## Loading and failures in the page

- `useLoaded()` loads the data of a page, and `<Loaded>` shows a shape while it loads, the reason and "Try again" when it fails, or the content. After the first time the old content stays while new data arrives.
- `src/components/common/loading.jsx` holds what people see: `AppLoader` (also written into `index.html`, so that there is no blank page before the code arrives), `RouteLoader`, the skeletons, `InlineLoader` and `RefreshLine`. The fonts from outside are loaded beside the app, never before it. None of them shows a percentage. They appear a moment late, so a fast answer does not flicker, and respect reduced motion.
- `failureKind()` in `src/utils/failures.js` tells no internet, no answer in time, no session, not allowed, not found and a failure of the server apart. `ErrorState` has the words for each.
- Every request has a time limit (`fetchInTime.js`; the AI gets longer). A change that ran into it is never sent again by itself, because it may have been saved.
- `src/api/chatOutbox.js` sends chat messages one after the other. The page chooses the id of a message, so a repeated one is stored once.

## Events and background work

A change that an automation may wait for writes a row to `workflow_events` in the same transaction, so an event is never lost and never invented. The database then wakes the server, and every five minutes in any case. A run is taken with a lock and a unique key for each event, so two servers never do the same work twice. Details: [operations.md](operations.md), "Background work".

## API

Every answer is JSON. A success has the named result, a failure has `error` with a sentence for the person. 400 is wrong input, 401 no session, 403 not allowed, 404 does not exist or not visible, 409 does not fit the present state, 429 too many requests, 503 something outside does not answer. A failure of the server never shows its reason; the request id in the header `X-Request-Id` leads to it under recorded problems.

| Address under `/api/v1` | Who |
| --- | --- |
| `requests`, `leave`, `time`, `capacity`, `knowledge`, `goals`, `meetings`, `meeting-rooms`, `incidents`, `recognition`, `automations`, `integrations`, `lifecycle`, `clients`, `skills`, `expenses`, `content-reports`, `search`, `workspace`, `collaboration`, `attendance`, `ai`, `calls` | Signed-in members; each route limits it further |
| `insights` | Founder, Admins, Founding Advisors |
| `system` | Reports of errors from the page |
| `portal` | Clients with an open portal |
| `tickets` | Other systems, with `TEAMSYNC_API_KEY` |
| `hooks/:token` | Whoever knows the secret address of an automation |
| `jobs/run` | The database, with its secret |

The routes in `server/routes/` are short and are the complete list of addresses.

## When something does not work

| What happens | Look at |
| --- | --- |
| Reminders or automations are late | `SELECT last_run_at, last_result FROM private.background_runner`. When it is empty or old, compare `cron.job` with `cron.job_run_details`. If the job is listed but never ran, plan it again as in migration 056 |
| An automation did nothing | Automations, Runs: each step has its reason. A paused automation says why at the top |
| A connection stopped | Integrations shows the state and "Connect again". [integrations.md](integrations.md) lists the usual reasons |
| A page says "does not exist or you do not have access" | The person has no right to the record. The API does not tell which of the two it is |
| Changes of others appear only after loading again | The table has to be in the publication `supabase_realtime`, and `useRealtime` needs a filter for pages about one person |
| Push messages do not arrive | The Edge Function `send-push` must be up to date, and the person must have turned push on in this browser |
| Something failed on the server | Ask the Copilot "Is the app healthy?" as Founder or Admin, or read `system_issues` |
