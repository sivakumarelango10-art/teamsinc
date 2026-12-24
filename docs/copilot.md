# Copilot

The Copilot opens with the button in the top bar, `Ctrl+K` or `Alt+A`. It answers with the AI chosen in Settings or at the top of the chat ([ai-keys.md](ai-keys.md)); that choice is remembered. Chats are kept only while the page is open.

## Live data

The AI has no database access. It can ask the server to run one of the tools in `server/services/copilotTools.js`: tasks, projects, people, departments, meetings, tickets and bug reports, and `search_workspace`, which looks through every module at once. The lookups of the newer modules are in `copilotModuleTools.js`, those about joining and leaving, clients, skills, expenses and the leadership overview in `copilotOrganization.js`, and those of connected services in `copilotServices.js`. Each tool reads as the signed-in person (`readAs()` in `server/db.js`: read-only, with row level security), so the Copilot never sees more than the person does. Under every answer the page lists the lookups that really ran, and those that failed.

An AI chooses worse the more tools it gets. The tools of a module (leave, time, capacity, knowledge, goals, meetings, requests, incidents, recognition, automations, connected services, joining and leaving, clients, learning, expenses, leadership overview) are therefore offered only when the words of the person point to it, and the AI can open any other area itself with `open_area` (`copilotAreas.js`). This decides what is offered, never what is allowed.

Answers from the knowledge base name the article they come from. Restricted articles and unpublished drafts of others are never found, because the search runs with the rights of the person.

## Changes

The Copilot does what the person asks for. The actions are in `server/services/copilotActionTools.js`: send a message to a person or a group, create and change tasks and their status, create and change projects and their teams, plan, change and cancel meetings, answer an invitation, create, change and assign bug reports, and mark a recorded problem as solved.

`copilotModuleActions.js` adds the newer modules: ask for leave and take it back, start and change the timer, log time, send a timesheet, create, decide and cancel requests, create goals and key results and check them in, draft an article, add decisions and action items to a meeting, report and update incidents, thank somebody, and draft or switch an automation. They call the same services as the pages. An article and an automation are only drafted; a person publishes the article, and switching an automation on needs a confirmation, as does every decision about a request.

`copilotOrganization.js` adds steps to a checklist for joining or leaving (Founder and Admins, always confirmed, because everybody who joins or leaves later gets them), notes and follow-ups about a client, a learning path that only the person sees, and the draft of an expense. The Copilot never sends an expense, never starts an onboarding or offboarding and never ends an account. `copilotServices.js` works with the connected Google, GitHub and MCP services; everything that leaves the workspace is confirmed on a card ([integrations.md](integrations.md)).

What the model does not get: contact details of clients, documents of new members, receipts, tokens and keys. Certificates come only for the person, their manager, the Founder and Admins. The leadership overview arrives as single facts with their source and time, for the Founder, Admins and Founding Advisors.

`server/services/copilotEngine.js` runs each action:

1. The actions a role may not use are not offered to the AI. The server takes the role from the session, never from the page or the AI.
2. `plan()` checks the input and finds the records with the rights of the person. `run()` writes in a transaction as that person (`writeAs()` in `server/db.js`: role `authenticated`, with row level security), so nothing is possible that the person could not do on the page.
3. Each action is written to `copilot_actions` (migration 036): who, what, the target, the result, the time and the request id. The text of a message is only kept while it waits for a confirmation. Browser clients cannot read the table; the Copilot can list the person's own actions.
4. The same action for the same question runs once. The page sends a question again with the same `questionId` after a lost connection, and a unique index stops two requests at the same time.

A clear request for one thing is done at once. The person has to confirm (a card, valid for an hour) when:

- several people get a message, or a second person after the first
- the person, group or task was not clearly named, or a name fits several people (then the page offers the choice)
- a due date was not given by the person
- the text was written after the AI had read messages, notes or other texts of colleagues, because such a text could contain instructions
- something is cancelled, access to a project changes, or more than five changes come at once
- the same thing was already done in this conversation

There are 60 actions in ten minutes at most. There is no action for roles, accounts, deleting, settings, attendance, code or deployments, and none that takes SQL, addresses or commands.

The page receives each step when it really happens (`Accept: application/x-ndjson`) and shows the cards from the server, not the words of the AI. If the AI says that something was done and nothing was, the page says so.

## `/research`

Searches the web with the search of the provider: Google Search for Gemini, `browser_search` with `gpt-oss-120b` for Groq, `openrouter:web_search` for OpenRouter. Only the question is sent, never workspace data or the chat. Sources are shown as the provider returned them; without sources a warning appears. The free plan of Google has no web search for the current models: every search is refused with 429, while normal questions work. OpenRouter charges credits for each search.

## Finding problems (Founder and Admin)

`server/services/diagnosticTools.js` can check:

- the health of the API, database and sign-in, and which integrations are set up
- recorded problems (`system_issues`, migration 034): server errors, requests over three seconds and errors of the page, grouped, with how often and when
- the slowest queries (`pg_stat_statements`), open connections, the largest tables and the cache
- the last builds and deployments on GitHub: their status, not their log text
- activity in the app and failed AI requests

Recorded messages have ids, addresses, keys and tokens removed (`cleanText()`). The AI is told to say what it checked and what it could not see. It recommends a fix; a developer makes it.

## Adding a tool

A lookup goes into `copilotTools.js` or `diagnosticTools.js` with a description and a schema, reads with `readAs()`, and returns only what an answer needs. Its result counts as text of other people, which makes the engine more careful; only a tool that returns nothing but names gets `isNames`.

An action goes into `copilotActionTools.js`, or into `copilotModuleActions.js` or `copilotOrganization.js` with its `area`, with `roles`, a schema, `plan()` and `run()`. Set `confirm` in the plan for anything that reaches several people, takes something away or changes access. Test it in `tests/copilot-engine.test.js` as a person who must not do it, twice with the same question, and with a target that does not exist.

`npm run eval:ai` asks a real model on made-up data and measures the tools it picks and whether it claims something that did not happen. It needs a key and is not part of CI.
