# Themes

Everyone can choose Default (the original black look), Dark (softer grey) or Light under **Settings**. The choice applies at once, is stored in `user_settings` (migration 031, readable and writable by its owner only) and is loaded at every sign-in. The device remembers the last theme so the first paint has the right colours; signing out resets it.

## How it works

- `src/theme/palette.js` holds the colours of each theme. `tailwind.config.js` turns them into CSS variables, so the usual classes (`bg-neutral-900`, `text-emerald-400`) follow `<html data-theme="...">`.
- `src/theme/themes.js` lists the themes and shows one; `src/context/ThemeContext.jsx` loads and saves the choice.

## Rules for new pages

- Use the neutral scale, `black` and `white` as before. In Light, black and white swap: `bg-white text-black` is a black button with white text.
- Use `text-always-white` or `text-always-black` on solid coloured buttons, and `bg-always-black/80` behind dialogs.
- Give views over photos, videos and calls `data-theme="default"`: they stay dark in every theme.
- Do not write hex colours into pages. Charts can use `rgb(var(--neutral-600))`.

`tests/themes.test.js` checks that Default is unchanged, that text in Dark and Light has a contrast of at least 4.5:1, and that coloured buttons and dialogs use the fixed colours.

## Adding a theme

Add it to `THEMES` and `PALETTES`, and allow its name in the check of `user_settings.theme` with a new migration.
