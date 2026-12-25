# Changes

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
