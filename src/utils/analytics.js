import { inject } from '@vercel/analytics';
import { allowsAnalytics, watchChoice } from './cookieChoice.js';

/** The address without ids, searches and tokens: it says which kind of page was opened, not whose. */
export function cleanAddress(address) {
  const { origin, pathname } = new URL(address);
  return origin + pathname.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '[id]');
}

/** Loads the page statistics after somebody agreed to them, and sends nothing any more once that is withdrawn. */
export function watchAnalytics() {
  let isLoaded = false;
  const update = () => {
    if (isLoaded || !allowsAnalytics()) return;
    isLoaded = true;
    inject({ beforeSend: (event) => (allowsAnalytics() ? { ...event, url: cleanAddress(event.url) } : null) });
  };
  update();
  watchChoice(update);
}
