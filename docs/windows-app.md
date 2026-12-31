# TeamSinc as an installed app

TeamSinc can be installed from the browser and packaged for Windows. Both open the live site in a window of its own: there is no second code base, and a normal release of the site reaches the installed app at once.

## What belongs to it

| File | Purpose |
| --- | --- |
| `public/manifest.webmanifest` | Name, icons, start address, shortcuts and pictures |
| `public/icon-192.png`, `icon-512.png`, `icon-maskable-512.png` | Icons, drawn from the logo |
| `public/sw.js` | Service worker: push messages and the offline page |
| `public/offline.html` | Shown when a page cannot be loaded without internet |
| `src/theme/themes.js` | The title bar takes the colour of the theme |
| `tests/installable-app.test.js` | Checks the manifest, the pictures and the service worker |

## Rules

- **Keep `"id": "/"` in the manifest.** The browser derives the identity of the app from it. With another value, installed apps no longer belong to the site.
- The app starts at `/login`, which opens the workspace for people who are signed in. The start page is for visitors.
- The service worker stores only the offline page and its icon. It never stores `/api`, Supabase or a page with data.
- When `offline.html` or `favicon.png` changes, raise the number in `OFFLINE_CACHE` in `sw.js`.

## Package for Windows

The package contains only a manifest, the icons and the start address. Microsoft Edge runs the app. It needs Windows 10 version 2004 or newer.

[PWABuilder](https://www.pwabuilder.com) makes the package from the address of the site. The identity of the product comes from the owner's Partner Center account and is not kept in this repository.

A new package is needed only when the name, the icons, the start address or the identity changes. Each one needs a higher version number, and the last of its four parts stays 0.

## Test before a release

Install the app and check: sign-in and staying signed in, going back, uploads and downloads, links to other sites, camera and microphone, notifications, and the offline page.

## Sources

- [Publish a PWA to the Microsoft Store](https://learn.microsoft.com/en-us/microsoft-edge/progressive-web-apps/how-to/microsoft-store)
- [Submission checklist for PWAs](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/pwa/create-app-submission)
- [Microsoft Store Policies](https://learn.microsoft.com/en-us/windows/apps/publish/store-policies)
