/** Raise this when the optional purposes change: everybody is asked again. */
export const CHOICE_VERSION = 1;
const STORAGE_KEY = 'teamsync_cookie_choice';

let unsaved = null; // only when the browser blocks storage
const listeners = new Set();

/** What this device chose: { version, analytics, decidedAt }, or null when nobody has chosen yet. */
export function readChoice() {
  let choice;
  try {
    choice = JSON.parse(localStorage.getItem(STORAGE_KEY));
  } catch {
    choice = unsaved; // storage is blocked, or the entry is damaged
  }
  return choice?.version === CHOICE_VERSION && typeof choice.analytics === 'boolean' ? choice : null;
}

// The browser setting "Global Privacy Control" already is an answer.
const refusesByBrowser = () => navigator.globalPrivacyControl === true;

export const needsChoice = () => !readChoice() && !refusesByBrowser();
export const allowsAnalytics = () => readChoice()?.analytics === true;

export function saveChoice({ analytics }) {
  const choice = { version: CHOICE_VERSION, analytics, decidedAt: new Date().toISOString() };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(choice));
  } catch {
    unsaved = choice; // lasts until the page is closed
  }
  listeners.forEach((listener) => listener());
}

/** Runs the listener after every change. Returns a function that stops it. */
export function watchChoice(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
