# Changes

## 31 December 2026: corrections after a review

- The check "Supabase Preview" failed after every push, because the database listed its migrations under other numbers than the files. How it works and what to do for a new migration: [docs/operations.md](docs/operations.md#supabase-and-github).
- The screenshot of a bug report can be opened only by people who may read the report (060). Before, everybody in the workspace could.
- A request can be due "today" in the time zone of the workspace, also between midnight and morning.
- A ticket from another system is saved together with its history or not at all, and a message that the other system could not take is sent again.
- A voice message that cannot be played offers "Try again", and one that was only interrupted is no longer called unavailable.
- The leadership briefing counts towards the limit of AI requests.
- Microphone and camera stay off when somebody switches them off while a call is still connecting. Before, both came on again once the call had started.
- A call that starts while the list of calls is loading is no longer closed by mistake, and a voice recording that cannot start releases the microphone.
- A direct message that arrives while the page is in the background is announced, and counts as read only when the page is shown again.
- On a shared computer, push messages go only to the person who used it last (061), also when the person before did not sign out.
- The text before an attendance photo names the real time it is kept: a month.

## 25 December 2026: loading, failures and the chat

- One start screen from the first moment, shapes of the content instead of spinners, and a thin line while a page refreshes. What is already there stays readable ([docs/architecture.md](docs/architecture.md)).
- A page that cannot load says why (no internet, no answer, not allowed, no session, a failure of the server) and offers to try again. Requests end after a time limit instead of loading for ever.
- A chat message that was not sent stays in the chat with "Try again" and "Remove", and is never stored twice. After a lost connection the chat catches up.
- After signing in, the page that was wanted before opens instead of the dashboard. The keyboard reaches the content directly with "Skip to the content", and the question about notifications no longer covers the buttons of a call on a phone.
- The app opens as fast when the font service does not answer. Before, it did not open at all.
- Corrected: automations about expenses can be tried, impossible dates are refused, a failure while the account is looked up is no longer called an expired session, and lists no longer show zero when they could not be read.
- After an update, an open tab loads the page again without showing an error first.
- `supabase/schema.sql` no longer deletes tables. In a database that is in use it changes nothing.
- What was inspected, corrected and tested, and what is still open: [docs/production-readiness-report.md](docs/production-readiness-report.md).

## 25 December 2026: the workspace expansion

- Automation studio with a canvas, branches, waits, approvals, webhooks, versions and automations of members ([docs/workspace-modules.md](docs/workspace-modules.md)).
- Integrations with Gmail, Google Calendar and Meet, Google Drive, GitHub and MCP servers ([docs/integrations.md](docs/integrations.md)).
- Joining and leaving, clients with a portal ([docs/clients.md](docs/clients.md)), skills and learning, expenses, and a leadership overview.
- The Copilot and the search know all of them. The menu has groups that open and close.
- Pages about clients (055) and group chats (057) answer several times faster, measured with 100 people ([docs/operations.md](docs/operations.md)).
- An overloaded sign-in service is no longer reported as an expired session.

## 25 December 2026: the workspace modules

New, described in [docs/workspace-modules.md](docs/workspace-modules.md):

- Requests and approvals, leave and availability, time and timesheets, capacity, knowledge base, goals, a page for each meeting with notes and AI proposals, incidents, recognition with suggestions and surveys, and automations.
- A search over everything (`/`), and choices for notifications and the workspace under Settings.
- The Copilot can look up and do work in every module.
- Notifications of the bell also arrive as push messages.
- A page for each task (`/tasks/:id`), and goals in the reports of the Founder.

Faster and safer:

- Tasks, recognition and goals load several times faster with many records (047).
- Pages about one person listen only to their own rows, so chats stay live with 100 people.
- CI checks migrations, and a smoke test looks at the site after each deployment.
