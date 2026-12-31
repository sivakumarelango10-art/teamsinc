# TeamSync

Workspace app: React 18 + Vite + Tailwind in `src/`, Express 5 API in `server/` (deployed through `api/index.js` on Vercel), Supabase for Postgres, Auth (Google; a password only for test accounts), Realtime and Storage. Plain JavaScript, ES modules.

## Commands

- `npm run dev`: app and API on port 5173
- `npm run verify`: lint, all tests and the build. CI runs the same checks.
- `node --test tests/<name>.test.js`: one test file

## Layout

- `src/api/`: the only place that talks to Supabase or the API. `apiRequest.js` calls the server, `deleteRow.js` deletes and fails when nothing was deleted.
- `src/pages/`, `src/components/<area>/`, `src/hooks/`, `src/context/`, `src/utils/` (pure functions, unit-tested)
- `server/routes/` check who may call; `server/services/` hold the rules and SQL. The server's database pool bypasses row level security, so each route must check permissions itself.
- `supabase/migrations/`: forward-only. `supabase/functions/send-push`: push notifications.
- `supabase/demo/`, `scripts/demo/`: content, nightly reset and setup of the demo workspace. Never migrations, never for the live database (`docs/demo-workspace.md`).

## Rules

- Never edit a migration that exists; add the next number. Never apply 008, it is invalid and replaced by 016. Applying to production needs the owner's approval.
- New tables get row level security, and tables with policies also the restrictive "Active accounts only" policy (see 033). Group, call, attendance and collaboration rules live in the database or the API, never only in the page.
- Chat roles (owner, admin, member of one group) are separate from workspace roles (Founder, Admin, Founding Advisor, Member).
- Deleting a record must also remove its files: extend the triggers in 024 and call `cleanUpDeletedFiles()`.
- Do not hide failures: no silent fallback data, show them with `showError`.
- AI requests go through `askAi()` or `answerQuestion()`. A Copilot lookup reads with `readAs()`. An action goes into `copilotActionTools.js` and runs through `copilotEngine.js` with the rights of the person; it needs a confirmation when it reaches several people, takes something away or changes access (`docs/copilot.md`).
- A new top-level page address also goes into `vercel.json`, a public one also into `pageList.js` and the sitemap (`docs/operations.md`). Something new stored in the browser goes on the `/cookies` page.
- Dialogs use `useDialog` or `FormDialog`; people are shown with `PersonLink`.
- Database tests use `tests/helpers/testDatabase.js` (in-memory Postgres with every migration), API tests also `testApi.js`. Tests exercise the real code, not a copy of it.

## Before calling a task done

1. List every part of the request and check that each one works from the page down to the database.
2. For a bug, write the failing test first.
3. Cover the refused cases too: another role, someone outside the group, a deleted record.
4. Run `npm run verify`, open the changed page at phone and desktop width, and read the console.
5. Say which parts were not done or not checked.
