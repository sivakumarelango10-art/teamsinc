# Personal AI keys

Everyone can add their own key for Google Gemini, Groq and OpenRouter under **Settings**, test it, change its model, replace it and remove it. They choose which AI answers first and what happens when it fails: another own key, the workspace AI, or an error.

Without a key, or with "Workspace AI" chosen, the shared keys of the server answer as before. The first key someone adds is used at once, with the workspace AI as the fallback. When a fallback answers, a short message says why.

Own keys are used wherever that person uses the AI: the Copilot (leadership roles), bug routing, department suggestions and resume reading. Prompts then go to that provider under the person's own account and its terms.

## How it works

- `server/services/aiProviders.js`: the list of providers, how to ask them and what their errors mean. The workspace AI and resume reading use it too.
- `server/services/aiKeyCipher.js`: AES-256-GCM with a key derived from `AI_KEYS_SECRET`. Each stored key is tied to its person and provider, so a copied value cannot be decrypted in another row.
- `server/services/aiKeyService.js`: saving, testing, removing, and `askAi()`, which tries the AIs in the chosen order.
- `src/components/settings/`: the page.

| Route under `/api/v1/ai` | Purpose |
| --- | --- |
| `GET /keys` | Providers, status, model, last four characters and the chosen order |
| `PUT /keys/:provider` | Add or replace `{ key, model }`; without `key` only the model changes. Tested first, and saved only if the provider accepts it or only its limit is reached |
| `POST /keys/:provider/test` | Send a tiny request and store the status |
| `DELETE /keys/:provider` | Remove |
| `PUT /preferences` | `{ preferred, fallback }`: a provider or `workspace`; the fallback can also be `none` |

## Security

- `ai_keys` (migration 032) has row level security without policies and no grants: no browser client can read it, not even the owner of a key. Only the server's database connection can.
- Every route uses the signed-in person from the verified session. None accepts the id of another person.
- Responses contain at most the last four characters. Logs contain the provider and the kind of failure, never the provider's message, because it can repeat a key or a prompt.

## AI_KEYS_SECRET

At least 32 characters, on the server only. Without it people cannot add keys and Settings says so; the workspace AI keeps working.

Keep it unchanged. After a change the stored keys cannot be decrypted any more, and everyone has to add theirs again. Changing it is also the way to make all stored keys useless after a leak.

## Adding a provider

Add an entry to `AI_PROVIDERS`: name, page for keys, suggested models and `ask`. For an OpenAI-compatible API that is `openAiApi(url)`. The page, the routes and the database need no change.

Suggested models become outdated: check them against the provider's documentation. People can enter any other model themselves.
