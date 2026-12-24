# Integrations and MCP

The page `/integrations` connects Gmail, Google Calendar with Google Meet, Google Drive, GitHub and MCP servers. Pages, automations, the Copilot and the background work use the same connections.

## What an administrator has to set up once

Nothing works before this, because only the owner of the Google and GitHub accounts can do it. The page says which value is missing. `AI_KEYS_SECRET` has to be there too.

### Google (Gmail, Calendar, Meet, Drive)

1. Open <https://console.cloud.google.com/>, choose the project and switch on **Gmail API**, **Google Calendar API** and **Google Drive API**.
2. In **Google Auth Platform**, fill in the consent screen. Add these scopes: `gmail.readonly`, `gmail.compose`, `calendar.calendarlist.readonly`, `calendar.events.readonly`, `calendar.events.owned`, `drive.readonly`.
3. Create a client of the kind **Web application** with exactly this redirect address: `https://team.sincommunity.in/integrations/callback`. Do not reuse the client of the sign-in.
4. Put its two values into Vercel as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` and deploy again.

Reading Gmail and Drive are restricted scopes. With the audience **Internal** (one Google Workspace organisation) nothing else is needed. With **External** and the status **Testing**, up to 100 people you list can connect, and Google ends their access after seven days. For everybody else Google has to verify the app, which includes a security assessment.

### GitHub

1. Create a **GitHub App** (Settings, Developer settings). Callback address: `https://team.sincommunity.in/integrations/callback`. Keep **Expire user authorization tokens** on and **Webhook** off.
2. Repository permissions, all read-only: Actions, Checks, Contents, Deployments, Metadata. **Issues** needs read and write if people may create issues.
3. Install the app for the repositories it may see.
4. Put the client id and a client secret into Vercel as `GITHUB_APP_CLIENT_ID` and `GITHUB_APP_CLIENT_SECRET` and deploy again.

## How a connection works

- The person signs in at Google or GitHub (OAuth 2.0 with PKCE). The state in the address belongs to that person, works once and for ten minutes.
- Only the scopes for the chosen rights are asked for. Rights the person unticks at Google are missing here too.
- The access is encrypted (AES-256-GCM) in the schema `private` and never reaches the browser, the AI or a log. It is renewed on the server. When it is lost, the connection says "Connect again" and its owner is told.
- **Personal**: only its owner can see or use it, not even the Founder. **Department** and **Workspace**: the others get only the rights the owner shared. A connection stops when the account of its owner is deactivated.
- **Disconnect** deletes the access and withdraws it at the service. Google withdraws everything of one account at once, so this happens with the last connection of that account.
- `integration_log` keeps who used what and when, without content, for 180 days.

Everything goes through `operate()` in `server/services/connectorService.js`. A new operation is one entry in `server/services/connectors/`. Do not call Google or GitHub from anywhere else.

## Calendar and Meet

- A person can copy their TeamSinc meetings into their calendar. It goes one way, so there is no loop. The id of an event comes from the meeting, so a repeated copy finds the first event. An event that somebody deletes from the calendar does not come back.
- The Founder and Admins make Google Meet links in the form of a meeting or on its page, and make a meeting from an event.
- Recordings and transcripts of Google Meet are not offered. They depend on the Google Workspace plan and need further scopes.

## MCP servers

The Founder and Admins add servers that speak the Model Context Protocol over HTTPS.

- Only public addresses are called, with the address checked again when the connection opens, at most 20 seconds, 1 MB and no redirects.
- A new server and all of its tools are off. Each tool is allowed one by one, with or without a question before each use. Automations only get tools without a question.
- A tool that changes its name, text or input is switched off before the next use, until an administrator allows it again.
- The input has to fit the schema of the tool. Answers are shortened, cleaned of hidden characters and treated as data: they never change what somebody may do.
- One person can make 20 calls in a minute. Servers are checked every 30 minutes; the administrators are told once when one does not answer.
