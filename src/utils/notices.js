import { useSyncExternalStore } from 'react';
import { failureKind } from './failures.js';

const NOTICE_MS = 6_000;
const MAX_NOTICES = 3;

let notices = [];
const listeners = new Set();
const publish = (next) => {
  notices = next;
  listeners.forEach((listener) => listener());
};
const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const useNotices = () => useSyncExternalStore(subscribe, () => notices);
export const dismissNotice = (id) => publish(notices.filter((notice) => notice.id !== id));

/** Shows a short message over whatever page is open. The same text is never stacked. */
export function showNotice(text, type = 'info') {
  const id = crypto.randomUUID();
  publish([...notices.filter((notice) => notice.text !== text), { id, text, type }].slice(-MAX_NOTICES));
  setTimeout(() => dismissNotice(id), NOTICE_MS);
}

const HINTS = {
  offline: 'You are offline. Check your internet connection and try again.',
  unreachable: 'TeamSinc could not be reached. Check your internet connection and try again.',
  timeout: 'The server took too long to answer.'
};

/** What to tell the user about a failure. Raw database messages stay in the console. */
export function describeError(error, fallback) {
  const hint = HINTS[failureKind(error)];
  if (hint) return `${fallback} ${hint}${error.isUnsure ? ' It may have been saved, so look before you try again.' : ''}`;
  if (error?.code === '42501') return `${fallback} You do not have permission to do this.`;
  if (error instanceof TypeError) return fallback; // a mistake in the page
  // P0001 is a message our own database functions raise for the user.
  if (error?.code && error.code !== 'P0001') return fallback;
  return error?.message || fallback;
}

export function showError(error, fallback) {
  console.error(fallback, error);
  showNotice(describeError(error, fallback), 'error');
}
