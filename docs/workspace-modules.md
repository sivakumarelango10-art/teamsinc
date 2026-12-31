# Workspace modules

These modules share one base. The database decides who may read (row level security with the "Active accounts only" policy); browsers cannot write to these tables. The server decides who may write, in a transaction, and records it in `workspace_audit`.

| Module | Page | API (`/api/v1`) | Service | Migration |
| --- | --- | --- | --- | --- |
| Requests and approvals | `/requests` | `/requests` | `requestService.js` | 038 |
| Leave and availability | `/leave` | `/leave` | `leaveService.js` | 039 |
| Time and timesheets | `/time` | `/time` | `timeService.js` | 040 |
| Capacity | `/capacity` | `/capacity` | `capacityService.js` | 040 |
| Knowledge base | `/knowledge` | `/knowledge` | `knowledgeService.js` | 041 |
| Goals (OKR) | `/goals` | `/goals` | `goalService.js` | 042 |
| Meeting notes and AI | `/meetings/:id` | `/meeting-rooms` | `meetingRoomService.js` | 043 |
| Incidents | `/incidents` | `/incidents` | `incidentService.js` | 043 |
| Recognition, suggestions, surveys | `/recognition` | `/recognition` | `recognitionService.js`, `surveyService.js` | 044 |
| Automations | `/automation` | `/automations` | `workflowEngine.js`, `workflowService.js` | 045, 048 |
| Integrations and MCP | `/integrations` | `/integrations` | `connectorService.js`, `mcpService.js`, see [integrations.md](integrations.md) | 049 |
| Joining, leaving and equipment | `/lifecycle` | `/lifecycle` | `lifecycleService.js`, `handoverService.js` | 050 |
| Clients and deals | `/clients` | `/clients` | `clientService.js`, see [clients.md](clients.md) | 051 |
| Portal for clients | `/portal` | `/portal` | `portalService.js`, see [clients.md](clients.md) | 051 |
| Skills and learning | `/skills` | `/skills` | `skillService.js`, `learningService.js` | 053 |
| Expenses | `/expenses` | `/expenses` | `expenseService.js` | 054 |
| Reported content | `/content-reports` | `/content-reports` | `contentReportService.js` | 058 |
| Leadership overview | `/insights` | `/insights` | `insightService.js` | none, it stores nothing |

Also shared: `/search` (`searchService.js`), workspace settings, notification choices (`workspaceService.js`) and files in private storage (`workspace_files`).

## Who may do what

The manager of a department is `departments.manager_id`, not a workspace role.

- **Requests:** Everybody asks. The people named in the steps of a category decide, the Founder can decide all. Nobody decides their own request unless the Founder allowed it for that category. A step without a possible person goes to the Admins. Leave, timesheets, articles and other modules create their requests here and register what follows with `onDecision()`, so there is one inbox and one history.
- **Leave:** Everybody sees who is away. The kind and the reason are for the person, their manager and those who decide. Kinds, allowances and holidays are set by the Founder and Admins; none is prefilled as a legal entitlement.
- **Joining:** The Founder and Admins add members directly. Managers of departments propose Members for their own department, and the account is created with the approval of an Admin, never before. Only the Founder adds an Admin. The checklist comes from the department or, without one, from "Everybody". A step can be a real task, an article or the profile: those finish by themselves. Documents are for the person, the Founder and Admins; mentors and managers only see that they are there.
- **Leaving:** Everybody can ask for themselves, managers for their people, Admins for everybody. The person learns about a request of somebody else when it is decided. The reason stays in the request. Only the Founder and Admins hand over work and end the access, nobody ends their own, and only a Founder closes the account of a Founder. It can be completed when every step is settled, no work, equipment or access is left. Nothing the person did is deleted.
- **Time:** Only what a person starts or writes is recorded. A week that was sent is locked by the database; a correction after approval needs a new decision, and changes keep the old values.
- **Capacity:** Working hours less leave and holidays, against open tasks with an estimate and reserved project time. A task without an estimate is counted as such, not guessed. Leaders see everybody, managers their department, everybody else themselves.
- **Knowledge:** A space is open to all or restricted to its members. Drafts are in a table of their own, so readers can never reach one. A space can ask for approval before publishing. Two people who change the same article are told, not overwritten.
- **Goals:** For the workspace, a department or private. Progress is calculated from tasks, projects or recorded figures. A goal is completed only when the records support it.
- **Meetings:** Who may see a meeting works on its notes; simultaneous changes are joined. AI only proposes; the organiser decides what is saved.
- **Incidents:** Everybody reports. Security incidents are seen only by the leadership, the reporter and the person in charge. A guess of an AI stays marked as a guess until a person confirms it.
- **Recognition:** No rankings. Anonymous suggestions and answers are stored without a person and a time. Results appear after the end, and only with enough answers.
- **Automations:** Everybody for their own work, the manager of a department for the department, the Founder and Admins for the workspace. A personal automation is seen only by its owner. An automation runs with the rights of its owner, checked again at each run, and pauses when the owner loses them. Limits per hour and a chain check stop loops. An action and the note that it is done are saved together, so a repeated run never does it twice.

## Automations in more detail

`src/utils/workflowCatalog.js` lists the events, conditions and actions for the page, the server and the Copilot. A database trigger writes an event only when an active automation waits for it. The engine turns events into runs, and runs into steps. Background work is described in [operations.md](operations.md#background-work).

An automation is a graph of steps (`src/utils/workflowGraph.js`): actions, conditions with up to six ways, waits and approvals. The page edits a draft. What runs is the published version, with the rights of whoever published it. Each published version is kept and can be put back into the draft. A run holds the state of each step, so ways can wait at the same time and a restart continues where it stopped.

- **Who may do what:** `checkInput()` refuses it when somebody publishes, and `workflowActions.js` checks again when it runs. Actions that work on others (tasks, projects, e-mail, calls to other services) are for the Founder and Admins. Personal automations notify only their owner, those of a department only its people.
- **Limits:** 40 steps, 100 runs in an hour (30 for members), 20 active automations for a member, 3 runs of an automation at once, 3 automations that start each other, and none that starts itself. Starts over the hourly limit are skipped and the owner is told.
- **Webhooks:** `POST /api/v1/hooks/<secret>` starts an automation. Only the hash of the secret is stored; the address is shown once and can be replaced. What is sent is data: it is deleted when the run ends and never decides who may do what. The secret is part of the address, so request logs of the host can contain it: replace the address if somebody saw such a log.
- **Calls to other services** go through `server/utils/safeFetch.js`: HTTPS only, public addresses only (checked again after the name is resolved), no redirects, 10 seconds and 1 MB at most.
- **Records:** they name the step, its result, its duration and the kind of error. They hold no contents of messages, no answers of other services and no keys.
- **Written by the AI:** `workflowWriter.js` turns a wish into a draft. It is never saved or switched on by itself.

A new event needs an entry in the catalogue, a trigger in a new migration and its facts in `workflowFacts.js`. A new action needs an entry in the catalogue and a function in `workflowActions.js`; use an existing service, so that the same checks apply.

## Tests

Each module has a file in `tests/` that runs the real services on an in-memory Postgres. `tests/workspace-security.test.js` calls every address as a visitor, a deactivated person and with nonsense, and checks that no browser can write to a module table.

## Knowledge base: quality and search (052)

- **Summary.** The person who published an article has a summary written when they come back to it. It is kept with that version (`summary_version`), so a new version starts without one. An empty summary means that somebody removed it, and it is not written again by itself.
- **How it is used.** `kb_searches` counts words per day without the person. Only the Founder and Admins read it. Questions to the Copilot are not counted. Readers are shown as a number.
- **Search by meaning.** The Copilot sends other words for the same thing (`related`) along with the question, and Postgres searches for all of them. Row security decides first which articles exist for the person, so nothing else reaches the model. There are no embeddings: they would need the `vector` extension and a paid or quota-limited service for every article and question. With several hundred articles they are worth another look.

## Skills and learning (053)

| | Everybody | The person | Manager of the department, Founder, Admins |
| --- | --- | --- | --- |
| Skill, level, whether it is confirmed | yes | yes | yes |
| Evidence, note of the manager, certificates with files | no | yes | yes |
| Rate a skill | | own skills | confirm the skills of others, never their own |
| What a department or project needs and is missing | its team and the leadership | | change it: whoever leads it, Founder, Admins |
| Learning paths | read shared ones, write private ones | | share, give to people they lead |
| Progress of a path | no | own | people they lead |

- The level that counts is the confirmed one, otherwise the own rating.
- `findGaps()` and `progressOf()` in `src/utils/skills.js` are the only place with the rules. They count what is written down and draw no conclusions about people. The page says so.
- The AI writes a draft of a path and never an address, because it would invent some. It links an article only when the person can read it.
- The background work reminds once: three days before a path is due and 30 days before a certificate ends.

## Expenses (054)

| | The person | Manager of the department, owner of the project | Founder, Admins |
| --- | --- | --- | --- |
| Draft with its receipts | yes | no | no |
| Expense that was sent | own | of the department or project | all |
| Decide | never their own | when the steps of the category say so | when the steps say so |
| Mark as paid back | never their own | no | yes |
| Categories, limits, steps, budgets | | | yes |

- **No policy is prefilled.** The five categories have no limit and ask for no receipt until the Founder or an Admin says so. A limit counts only in its own currency. Above it, the Founder decides as well, or the expense cannot be sent.
- **TeamSinc moves no money.** "Paid back" is a note about a payment made elsewhere, with its day and reference, and can be taken back with a reason.
- An expense that was sent is not changed any more. When somebody asks for changes, the person corrects it and sends it again. Only a draft can be deleted.
- Approval is an ordinary request of the kind `EXPENSE` (`onDecision('EXPENSE', …)`). Automations hear `EXPENSE_SUBMITTED`, `EXPENSE_APPROVED`, `EXPENSE_REJECTED` and `EXPENSE_REIMBURSED`.
- Sums are always per currency. Budgets warn and stop nobody. The same amount on the same day is shown as a possible double receipt.

## Reported content (058)

Everybody can report a chat message, a direct message, a profile or a Copilot answer they can see. The Founder and Admins decide on `/content-reports`; everybody else sees their own reports there.

- The report holds a copy of the one thing it is about. Deciding gives nobody access to the chat, and no right to delete the message: the rules of the chat stay as they are.
- The person it is about is not told and cannot read or decide the report, whatever their role is. If nobody else could decide, the server refuses the report and says so.
- Copilot answers are not stored, so their text comes from the browser of the person who reports them.
- One open report for each person and thing, at most 30 reports a day for each person. Notifications name the kind and the reason, never people or words.
- The background job deletes a report 90 days after the decision.
- Messages of the client portal are not covered.

## Leadership overview

For the Founder, Admins and Founding Advisors. `getInsights()` reads the tables of the other modules with the rights of the person each time the page opens. A part the role may not read is `null`, not zero, and the page says so: advisors get no approvals, automations or expenses.

- `server/utils/briefing.js` holds the rules: `findConcerns()` decides what needs attention, `factsOf()` turns the figures into numbered facts, and `checkBriefing()` keeps only sentences of the AI that name known facts and use no other number than these facts do. The page shows the source of every sentence and says how many were left out.
- That check cannot see a wrong word, such as "early" for "late". This is why each sentence has its source next to it.
- Nothing ranks people. The page names people only for leave everybody can see and for more planned work than time. Saved time is not shown, because nothing measures it.
