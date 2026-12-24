# Clients and the portal

Two separate things use the same tables (migration 051):

- `/clients` is part of the workspace: clients, contacts, deals, history, follow-ups, and what is shared.
- `/portal` is for the clients themselves. It has its own sign-in check, its own routes and its own page.

## Who may do what

| | Founder, Admin | Owner of the client | Team of the client | Other members | Contact with portal access |
| --- | --- | --- | --- | --- | --- |
| Read the client, deals and history | all | yes | yes | no | no |
| Change details, contacts, deals, notes; answer messages | yes | yes | yes | no | no |
| Choose owner and team, share something, delete a deal | yes | yes | no | no | no |
| Let a contact into the portal, or take it away | yes | no | no | no | no |
| Delete a client | yes | no | no | no | no |
| Make a task of a request | yes | no (tasks are created by the Founder and Admins) | no | no | no |
| Read what was shared, send requests and messages, accept or ask for changes | preview | preview | preview | no | their own organisation |

Everybody can add a client and becomes its owner. A project can be connected by somebody who is part of the project.

## Why a client cannot reach the workspace

- A client has a row in `client_accounts` and **no profile**. Every table keeps its restrictive "Active accounts only" policy, which needs a profile. `tests/clients.test.js` reads every table as a client and expects nothing.
- `requireUserAuth` needs a profile, so every route of the workspace answers 403. `requireClientAuth` needs a client account and is used by `/api/v1/portal` only. Members get 403 there.
- One email address is a member or a client, never both. Triggers on `profiles` and `client_accounts` refuse the second one, so a client never turns into a member unnoticed.
- `handle_new_user()` lets an invited address sign in and creates no profile.
- `portalService.js` names the client of the session in every statement. It gives out only words written for the client. The name of the project, tasks, deals, amounts, notes and email addresses of the team are not selected.
- The storage gives a client a file only while it belongs to an entry that is shared with their organisation (`private.client_may_open_file`).
- Taking the access away deletes the account of the portal and ends the sessions.

## Sharing

An entry is progress, a milestone, a document or a deliverable. It appears when its project is set to "Show it in the portal", or at once when it belongs to no project. The client can be asked to accept milestones and deliverables. An answer counts for what the client saw: a change asks again. What the client did is in `workspace_audit` with `actor_kind = 'CLIENT'`.

## Not included

- Clients do not get emails or push messages. The invitation is copied and sent by a person.
- Clients cannot upload files.
- The portal asks for news every 30 seconds instead of listening to the database.
