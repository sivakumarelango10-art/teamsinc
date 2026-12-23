# Personal AI keys

Everyone can add up to ten keys of their own for Google Gemini, Groq and OpenRouter under **Settings**, also several for one provider. Each key has a name, a model and an effort, and can be tested, changed, switched off and removed. People choose which AI answers first and what happens when it fails: their other keys, the workspace AI, both, or an error. When another AI answers, a short message says why.

Own keys are used wherever that person uses the AI: the Copilot, bug routing, department suggestions and resume reading. Prompts then go to that provider under the person's own account and its terms.

Without a key, the shared keys of the server answer. In the Copilot they are for Founders, Admins and Founding Advisors; Members need a key of their own there, and the Copilot leads them through adding one.

## Models, effort, limits and usage

- The model lists come from the providers, so a new model appears without a new release. `aiModelLists.js` keeps each list for six hours in `ai_model_lists` (migration 036), one for each key and one general list for each provider; **Refresh** asks again. If the provider does not answer, the old list is shown with its age and the reason. Only the model a new key starts with is written in the code (`defaultModel`).
- Before a key is entered, OpenRouter shows its public list, Gemini the list of the workspace key, and Groq nothing, because it lists models only for a key.
- A model has only the facts its provider reports. Google and Groq report no prices, and Google does not say which models can use tools. Then a request with a tool is part of the test when the key or model is saved. What is not reported is `null` and is not shown.
- The levels of effort are Minimal, Low, Normal, High, Extra high and Maximum. Only those a model has are offered. OpenRouter reports them. For Google (`GEMINI_MODES`) and Groq (`GROQ_MODES`) they are copied from their documentation into `aiProviders.js`, because the lists do not contain them. A wrong level is refused by the test before it is saved.
- The Copilot needs a model with tools. With another one it goes on as chosen under "If that fails", or says so.
- Leadership can choose the model and effort of the workspace AI for their own requests (`user_settings.ai_workspace_model`). When another model answers, the answer says so.
- The same choice (`AiPicker.jsx`) is in the Copilot, the department suggestions, the bug routing and the resume reader.
- "Left" is only shown when the provider reports it: Groq in the headers of its answers, OpenRouter through its key page. Google reports nothing, and Settings says so.
- Every request is counted in `ai_usage` with provider, model, outcome, tokens and cost as reported, never with its content. Only OpenRouter reports costs. Nothing is estimated.

## How it works

- `server/services/aiProviders.js`: the providers, how to ask them, their models, and what their errors mean.
- `server/services/aiKeyCipher.js`: AES-256-GCM with a key derived from `AI_KEYS_SECRET`. Each stored key is tied to its person and provider, so a copied value cannot be decrypted in another row.
- `server/services/aiKeyService.js`: the keys, and `askAi()`, which tries the AIs in the chosen order. `workspaceAi.js` does the same for the shared keys.
- `server/services/aiUsageService.js`: sends a request and records it.
- `src/components/settings/`: the page.

| Route under `/api/v1/ai` | Purpose |
| --- | --- |
| `GET /keys` | Providers, keys with status, model, last four characters and reported limits, and the chosen order |
| `POST /keys` | Add `{ provider, key, label, model, mode }`. Saved only if the provider accepts it or only its limit is reached |
| `PATCH /keys/:id` | Change `key`, `label`, `model`, `mode` or `isEnabled`. A new key or model is tested first |
| `POST /keys/:id/test`, `DELETE /keys/:id` | Test, remove |
| `POST /models` | The models for `{ keyId }`, `{ provider, key }` or `{ provider }`, with `refresh` to ask again |
| `PUT /preferences` | `{ preferred, fallback, workspaceModel, workspaceMode }`: `workspace` or the id of a key; `all`, `keys`, `workspace` or `none` |
| `GET /usage?timeZone=` | The person's own totals, days, months, keys, providers, models and failures |

## Security

- `ai_keys` and `ai_usage` (migrations 032 and 034) have row level security without policies and no grants: no browser client can read them, not even the owner. Only the server's database connection can.
- Every route uses the signed-in person from the verified session. The id of someone else's key answers 404.
- Responses contain at most the last four characters. Logs contain the provider and the kind of failure, never the provider's message, because it can repeat a key or a prompt.

## AI_KEYS_SECRET

At least 32 characters, on the server only. Without it people cannot add keys and Settings says so; the workspace AI keeps working.

Keep it unchanged. After a change the stored keys cannot be decrypted any more, and everyone has to add theirs again. Changing it is also the way to make all stored keys useless after a leak.

## Adding a provider

Add an entry to `AI_PROVIDERS`: name, page for keys, default model, `modesOf`, `ask` and `listModels`. OpenAI-compatible APIs share most of it. The page, the routes and the database need no change.
