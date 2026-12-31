export const DEFAULT_THEME = 'default';
export const THEMES = [
  { value: 'default', label: 'Default', description: 'The original TeamSinc look: black with white buttons.' },
  { value: 'dark', label: 'Dark', description: 'Softer dark grey, easier on the eyes than pure black.' },
  { value: 'light', label: 'Light', description: 'White pages with black text and buttons.' }
];

// index.html reads this before the first paint, so a light page never flashes black.
const STORAGE_KEY = 'teamsync_theme';

const known = (value) => (THEMES.some((theme) => theme.value === value) ? value : DEFAULT_THEME);

/** The theme this device showed last, until the saved one has been loaded. */
export function readDeviceTheme() {
  try {
    return known(localStorage.getItem(STORAGE_KEY));
  } catch {
    return DEFAULT_THEME; // storage is blocked
  }
}

export function showTheme(theme) {
  const root = document.documentElement;
  // Every element would fade to its new colour at its own speed.
  root.classList.add('theme-switching');
  root.dataset.theme = known(theme);
  void getComputedStyle(root).color; // applies the colours while the fades are off
  root.classList.remove('theme-switching');
  // The title bar of the installed app
  document.querySelector('meta[name="theme-color"]').content = getComputedStyle(document.body).backgroundColor;
  try {
    localStorage.setItem(STORAGE_KEY, known(theme));
  } catch {
    // Storage is blocked: the account still remembers the theme.
  }
}
