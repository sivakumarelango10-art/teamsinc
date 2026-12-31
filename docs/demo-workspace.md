# Demo workspace

The same app with its own address, its own database and invented people, for Microsoft's testers and anybody who wants to try TeamSinc. Why it exists and what is still open: [demo-workspace-plan.md](demo-workspace-plan.md).

| Part | Where |
| --- | --- |
| Password form, notice line, link from the live site | `src/utils/demo.js` (`VITE_DEMO`, `VITE_DEMO_URL`) |
| Invented content | `supabase/demo/content.sql` |
| Nightly reset | `supabase/demo/reset.sql` |
| Setup and its safeguards | `scripts/demo/workspace.js`, started by `scripts/demo/setup.js` |
| Tests | `tests/demo-pages.test.js`, `tests/demo-workspace.test.js` |

**The files in `supabase/demo/` are not migrations and must never become one.** They delete everything. They stop with an error in a database that the setup has not marked as a demo.

## Accounts

| Address | Role | Password in `.env.demo` |
| --- | --- | --- |
| founder@example.com (Asha Raman) | Founder | `DEMO_FOUNDER_PASSWORD` |
| daniel@example.com (Daniel Okoye) | Member | `DEMO_MEMBER_PASSWORD` |
| mira@example.com (Mira Lindqvist) | Member | `DEMO_SECOND_MEMBER_PASSWORD` |

The other eight people exist only as profiles. Nobody can sign in as them.

## Set it up

1. In the new Supabase project: turn off new sign-ups, keep the e-mail provider on, and leave Google off. Turn on the extensions `pg_cron` and `pg_net`.
2. Create `.env.demo` in this folder. Git ignores it.

   | Name | Value |
   | --- | --- |
   | `VITE_DEMO` | `1` |
   | `APP_URL` | The address of the demo |
   | `VITE_SUPABASE_URL` | The address of the demo project |
   | `DIRECT_URL` | Its database address (session pooler, port 5432) |
   | `SUPABASE_SECRET_KEY` | Its secret key, only for creating the accounts |

   The three passwords are created and added by the script.
3. `node scripts/demo/setup.js --check` says what is missing. It connects to nothing.
4. `node scripts/demo/setup.js` does the rest: base schema, migrations one by one, buckets, accounts, content, and the reset every night at 20:30 UTC (two o'clock in India). It ends with a first reset, so a problem shows at once.
5. In the Vercel project of the demo: `VITE_DEMO`, `APP_URL`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `DATABASE_URL`, `DIRECT_URL`, a new `AI_KEYS_SECRET` and a new `TEAMSYNC_API_KEY`. For the Copilot an AI key of its own with a spending limit. Never a value of the live project, and never `SUPABASE_SECRET_KEY`.
6. Add the address of the demo database to `media-src` and `connect-src` in `vercel.json`. Without it the browser blocks the demo.
7. For the link on the live site, set `VITE_DEMO_URL` in the live Vercel project and deploy again.

## After a new migration

Run `node scripts/demo/setup.js` again. It empties the demo, applies what is missing and fills it. A migration that only reaches the live database breaks the demo, because both run the same code.

If a migration changes a table that `content.sql` fills, the tests fail and show the line.

## What a reset does

- Deletes all rows of the app, puts back what the migrations created (departments, kinds of leave and so on), and creates the content with dates counted from today.
- Restores addresses and passwords of the three accounts, removes second factors and signs everybody out.
- Queues all uploaded files. SQL cannot delete files, so the app of the Founder removes them at the next sign-in of that account.
