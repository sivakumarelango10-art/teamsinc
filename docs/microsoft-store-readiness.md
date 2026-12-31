# TeamSinc in the Microsoft Store: readiness audit

Written on 31 December 2026 for commit `116f9dc`, before any change to the code. Steps 1 and 2 of the plan are live since 31 December 2026 (commit `f821069`). Step 3 was released the same day with migration 058. Section 2 shows the state before them. Status words: **READY**, **NEEDS IMPROVEMENT**, **MISSING**, **BLOCKER**.

## Result

The route "MSIX or PWA app" fits. PWABuilder can build the package from the live site, so no EXE, MSI or packaging project of our own is needed, and no rewrite. It cannot build it today, because the site has no web app manifest.

The technical part is small. The hard part is certification: Microsoft needs an account to test with, the legal pages are drafts, and the Store asks for a way to report content that the app does not have.

## 1. What the application is

| Area | Finding |
| --- | --- |
| Framework | React 18.3 with Vite 6, JavaScript. **Not Next.js**: there is no App Router or Pages Router, and nothing here needs one |
| Pages | One app (`app.html`, React Router 7) and seven public pages written at build time |
| Backend | Express 5 behind `/api`, on Vercel, same address as the site |
| Data, files, live updates | Supabase: Postgres with row level security, Storage, Realtime, one Edge Function for push |
| Sign-in | Google only, for people the Founder registered. Two-step code for sensitive actions of the Founder |
| Payments | None. Expenses are only recorded |
| Outside services | Google Gemini, Groq and OpenRouter (AI), Google Fonts, Vercel Analytics after consent. Gmail, Calendar, Drive and GitHub are built but have no credentials |
| Address | `https://team.sincommunity.in`, public |

## 2. Findings

### As an installable app

| Point | Status | Detail |
| --- | --- | --- |
| HTTPS | READY | Valid certificate, HTTP is redirected, HSTS is set |
| Web app manifest | **BLOCKER** | None exists. Edge 159 reports `no-manifest`; PWABuilder requires one with name, short name, icons and start address |
| Icons | MISSING | A 512 × 512 logo exists on a white square. 192, maskable and the Windows tile sizes are missing. They can be made from the existing logo |
| Service worker | NEEDS IMPROVEMENT | `public/sw.js` is active for the whole site and handles push only. It stores nothing, so no private data can leak from it, but there is no offline page |
| Start without internet | NEEDS IMPROVEMENT | The browser's own error page appears |
| Start address | NEEDS IMPROVEMENT | `/` is the public page. The installed app should start at `/login`, which opens the workspace for people who are signed in |
| Name | NEEDS IMPROVEMENT | The app is called TeamSinc, but push notifications still say "TeamSync" in three places of `sw.js` |
| Title bar colour | MISSING | No `theme-color` |

### On Windows

| Point | Status | Detail |
| --- | --- | --- |
| 1280 × 720, 1366 × 768, 1920 × 1080, 2560 × 1440 | READY for public pages | Start page, sign-in, features and privacy in Edge 159: no sideways scroll, no errors in the console |
| The same sizes when signed in | Not tested | Earlier tests of all four roles covered desktop, phone and 320 px, not 1920 and 2560 |
| Google sign-in | READY up to Google's page | It opens in the same window. The way back into an installed window needs a test with a real account |
| Going back | NEEDS IMPROVEMENT | An installed window has a small back button only. To be tested on every main page |
| Camera, microphone, screen sharing | READY in the browser | Allowed by our headers. To be tested in the installed window |
| Notifications | READY in the browser | Never yet confirmed on a real device for the bell |
| Uploads, downloads, outside links | To be tested when installed | About 30 places open a link in a new window or save a file |
| Windows versions | READY | The main package needs Windows 10 version 2004 (build 19041) or newer. PWABuilder adds a "classic" package for older ones |

### Speed and security

| Point | Status | Detail |
| --- | --- | --- |
| Tests, lint, build | READY | 764 of 764 tests passed for this commit on 25 December |
| Content Security Policy and other headers | READY | A manifest and icons from our own address are already allowed |
| Session | READY | Supabase keeps it in the storage of the browser, as before. The installed app shares it with Edge |
| Bundles | READY | Parts load per page. The largest, for charts, is 405 kB before compression |
| Logo | NEEDS IMPROVEMENT | `logo.png` is 192 kB and appears late on the sign-in page |

### For certification (Microsoft Store Policies 7.20)

| Policy | Status | Detail |
| --- | --- | --- |
| 10.3.1 A working demo account | **BLOCKER** | Only registered Google accounts can sign in. A tester on an unknown computer is often stopped by Google's own check. And there is one workspace only: a tester signed in as a Member would see real colleagues and the general chat |
| 10.5.1 Privacy policy | READY | Public and complete: Elango S, India, with a contact address and one month for attendance photos. Not checked by a lawyer |
| 11.12 Content of users | NEEDS IMPROVEMENT | People can report messages and profiles (migration 058). The Founder and Admins cannot remove a reported direct message yet |
| 11.16 Live AI | NEEDS IMPROVEMENT | Answers of the Copilot can be reported. The use of AI must also be named in the listing and in Partner Center |
| 10.14 Account type | Decision of the owner | **Individual** account, publisher "Elango SINC". Organisations must use a Company account, and an Individual account cannot be changed into one later. Microsoft may ask about it, because the site says that TeamSinc is a product of SINC |
| 10.1.1 Published by the owner of the website | To be confirmed | The account must belong to SINC, which owns `sincommunity.in` |
| 10.1.1, 10.1.4 Honest and useful listing | NEEDS IMPROVEMENT | The description must say in its first lines that an invitation is needed. Otherwise people install it and cannot get in |
| 11.11 Age rating | To be done in Partner Center | Questionnaire. To answer with yes: people talk to each other, share files, and AI creates content |

## 3. What is needed from the owner

Never send passwords, codes, keys or identity documents.

| Item | Needed | Where it comes from | Form |
| --- | --- | --- | --- |
| Type and state of the developer account | Yes | [Partner Center](https://partner.microsoft.com/dashboard), Account settings | "Company" or "Individual", verified or not |
| Reserved product name | Yes | Apps and games > New product > MSIX or PWA app | Proposal: TeamSinc |
| Package ID | Yes, for the package | The product > Product management > Product identity, `Package/Identity/Name` | Copy exactly |
| Publisher ID | Yes, for the package | Same page, `Package/Identity/Publisher` | Starts with `CN=` |
| Publisher display name | Yes, for the package | Same page | Copy exactly |
| Legal name and address | Yes | Registration of the organisation | Text |
| Contact address for privacy and support | Yes | The organisation | E-mail address that somebody reads |
| Governing law and courts | Yes | The organisation, with its lawyer | Text |
| How long attendance photos are kept | Yes | Decision of the organisation | For example a number of days |
| Who may see the app in the Store | Yes | Decision, see below | Private or public audience |
| How Microsoft tests the app | Yes | Decision, see below | Demo workspace or account |
| Original logo as a vector file | Optional | The designer | SVG. Without it the 512 px logo is used |

**Audience.** Private audience: only people on a list see and install the app; each needs a personal Microsoft account. It can become public later. The way back from public to private is not possible. Certification applies to both.

**Testing by Microsoft.**

- *Demo workspace (recommended):* a second copy of the app with invented data on its own address, with its own database, reached by a link on the sign-in page. Testers get a user name and password for it. Real data stays out of reach.
- *Account in the real workspace:* quicker, but testers see real people and messages, and Google may refuse the sign-in.

## 4. Plan

Nothing is pushed or deployed without approval.

1. **Installable app (live).** Manifest, title bar colour, icons from the existing logo, "TeamSinc" in notifications, a lighter logo.
2. **Offline page (live).** The service worker stores one offline page and its icon under a version number and removes older ones. It never stores `/api`, Supabase or any page with data. Push stays as it is.
3. **Reporting (released).** "Report" on messages, profiles and Copilot answers, which reaches the Founder and Admins ([how it works](workspace-modules.md#reported-content-058)). Migration 058 was applied before the code.
4. **Legal values (done).** Given by the owner on 31 December 2026. Photos are now really removed after a month.
5. **Demo workspace.** Code, content and setup are built but not published ([demo-workspace.md](demo-workspace.md)). The projects, the address and the setup are still open ([plan](demo-workspace-plan.md)).
6. **Tests.** The whole suite, the four Windows sizes with every role, the installed app in Edge: sign-in, back, files, links, calls, notifications, offline.
7. **Release** after approval, then the PWABuilder report for the live address.
8. **Package** with the three identity values, tested on this computer with the test package of PWABuilder and the Windows App Certification Kit.
9. **Listing**: description, short description, at least four screenshots of 1366 × 768 or larger as PNG with invented data, 300 × 300 icon, age rating answers, notes for certification, steps for Partner Center.
10. **Submission** by the owner. Microsoft names 24 to 48 hours as typical for the review.

After publication, normal releases of the site reach the installed app at once. A new package is needed only when the manifest changes.

### PWABuilder report for the live site (31 December 2026)

Result: 0 errors, 1 warning, "Your PWA is store ready". The other hints (5 optional, 9 about extra abilities) are not needed for a package.

The warning says that no service worker was found. For the start page this is true and intended: public pages load nothing of the app. For `/login`, where the installed app starts, the log of PWABuilder shows that its own test browser crashed (`TargetClosedException`). In Edge, `/login` registers the service worker. No package was generated, because it needs the three identity values.

### What steps 1 and 2 changed

| File | Change |
| --- | --- |
| `public/manifest.webmanifest` | New. Name, icons, start at `/login`, shortcuts to chats and meetings, pictures |
| `public/icon-192.png`, `icon-512.png`, `icon-maskable-512.png` | New, drawn from the existing logo |
| `public/logo.png` | The same picture in 7 kB instead of 192 kB |
| `public/offline.html` | New |
| `public/sw.js` | Offline page, removal of its own older versions, "TeamSinc" in notifications |
| `index.html`, `src/theme/themes.js` | Link to the manifest; the title bar takes the colour of the theme |
| `src/pages/legal/` | The offline page is listed on `/cookies` |
| `tests/installable-app.test.js` | New |

Tested in Edge with the built site and the headers of `vercel.json`: no installation errors, the update from the live service worker, only two files stored after visits and a call of the API, offline page and "Try again", title bar in all three themes. Not tested yet: an app that is really installed, the signed-in pages at the four Windows sizes, PWABuilder (it needs the published address).

When `offline.html` or `favicon.png` changes, raise the number in `OFFLINE_CACHE` in `sw.js`.

## 5. Sources

- [Publish a PWA to the Microsoft Store](https://learn.microsoft.com/en-us/microsoft-edge/progressive-web-apps/how-to/microsoft-store)
- [Turn your website into a high quality PWA](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/pwa/turn-your-website-pwa)
- [Submission checklist for PWAs](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/pwa/create-app-submission)
- [Microsoft Store Policies 7.20](https://learn.microsoft.com/en-us/windows/apps/publish/store-policies)
- [Developer accounts](https://learn.microsoft.com/en-us/windows/apps/publish/partner-center/open-a-developer-account)
- [Visibility options](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/visibility-options)
- [Screenshots and images](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/screenshots-and-images)
- [Classic package](https://github.com/pwa-builder/pwabuilder-windows-chromium-docs/blob/master/classic-package.md)
