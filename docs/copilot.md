# Copilot

The Copilot opens with the button in the top bar, `Ctrl+K` or `Alt+A`. It answers with the AI chosen in Settings or at the top of the chat ([ai-keys.md](ai-keys.md)); that choice is remembered. Chats are kept only while the page is open.

## Live data

The AI has no database access. It can ask the server to run one of the tools in `server/services/copilotTools.js`: tasks, projects, people, departments, meetings, tickets and bug reports. Each tool reads as the signed-in person (`readAs()` in `server/db.js`: read-only, with row level security), so the Copilot never sees more than the person does. Under every answer the page lists the lookups that really ran, and those that failed.

## Changes

The AI can only prepare a change: a task (Founder and Admin), a bug report, a new task status, or marking a recorded problem as solved. The page shows it as a card, and `src/utils/copilotActions.js` carries it out after "Confirm", with the rights of the person. There is no tool that changes code, settings or deployments.

## `/research`

Searches the web with the search of the provider: Google Search for Gemini, `groq/compound` for Groq, `openrouter:web_search` for OpenRouter. Only the question is sent, never workspace data or the chat. Sources are shown as the provider returned them; without sources a warning appears. Google allows its search only on some plans.

## Finding problems (Founder and Admin)

`server/services/diagnosticTools.js` can check:

- the health of the API, database and sign-in, and which integrations are set up
- recorded problems (`system_issues`, migration 034): server errors, requests over three seconds and errors of the page, grouped, with how often and when
- the slowest queries (`pg_stat_statements`), open connections, the largest tables and the cache
- the last builds and deployments on GitHub: their status, not their log text
- activity in the app and failed AI requests

Recorded messages have ids, addresses, keys and tokens removed (`cleanText()`). The AI is told to say what it checked and what it could not see. It recommends a fix; a developer makes it.

## Adding a tool

Add it to `copilotTools.js` or `diagnosticTools.js` with a description and a schema, read with `readAs()`, and return only what an answer needs. A tool that would change something returns a proposal; its action goes into `copilotActions.js`. Test it as a person who must not see the data in `tests/copilot.test.js`.
