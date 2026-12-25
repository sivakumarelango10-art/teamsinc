import { lazy } from 'react';

/**
 * Checks whether an error is caused by a missing chunk / dynamic import failure
 * typically due to a new production deployment replacing chunk hashes.
 */
export function isChunkLoadError(error) {
  if (!error) return false;
  const message = (error.message || '').toLowerCase();
  const name = (error.name || '').toLowerCase();

  return (
    name === 'chunkloaderror' ||
    name === 'typeerror' && message.includes('dynamically imported module') ||
    message.includes('failed to fetch dynamically imported module') ||
    message.includes('importing a module script failed') ||
    message.includes('error loading dynamically imported module') ||
    message.includes('loading chunk') ||
    message.includes('unable to preload css') ||
    message.includes('loading dynamic import') ||
    message.includes('failed to load module script')
  );
}

/** Loads the page again, at most once in 20 seconds. Returns whether it does. */
function reloadOnce(key) {
  if (navigator.onLine === false) return false; // the browser would show its own error page
  try {
    const last = Number(sessionStorage.getItem(key));
    if (last && Date.now() - last <= 20_000) return false;
    sessionStorage.setItem(key, String(Date.now()));
  } catch {
    return false; // storage is blocked, so nothing would stop it from loading again and again
  }
  window.location.reload();
  return true;
}

/** Lets the page load itself again when a part is missing, also when it did so a moment ago. */
export function forgetReloads() {
  try {
    for (const key of Object.keys(sessionStorage)) if (/^teamsync_(reload|preload)_/.test(key)) sessionStorage.removeItem(key);
  } catch {
    // Storage is blocked, so there are no markers.
  }
}

/**
 * For 'vite:preloadError': a part of the page is missing, because a new version was released. The failure is not
 * cancelled: Vite would then hand on nothing in the place of the page, and React would crash before it loads again.
 */
export function reloadForNewVersion(event) {
  console.warn('[TeamSync] A part of the page could not be loaded:', event.payload);
  reloadOnce('teamsync_preload_reload');
}

/**
 * Wraps React.lazy() with automated chunk-loading error recovery.
 *
 * If a new deployment has replaced asset hashes while the user has an open tab,
 * navigating to a lazy-loaded route can fail with "Failed to fetch dynamically imported module".
 *
 * This utility:
 * 1. Catches the chunk fetch failure.
 * 2. Uses sessionStorage to prevent infinite reload loops (one-time bounded recovery).
 * 3. Automatically reloads the current page to retrieve the fresh HTML entry point & chunk manifest.
 * 4. Cleans up reload markers on successful component loading.
 */
export function lazyWithRetry(componentImport, componentName = 'chunk') {
  return lazy(async () => {
    const reloadKey = `teamsync_reload_${componentName}`;

    try {
      const module = await componentImport();

      // On successful import, clear any prior reload markers for this module
      if (typeof window !== 'undefined' && window.sessionStorage) {
        try {
          sessionStorage.removeItem(reloadKey);
        } catch {
      // Storage is blocked, so there are no markers.
    }
      }

      return module;
    } catch (error) {
      console.warn(`[TeamSync] Dynamic import failure detected for ${componentName}:`, error);

      // Until the page has loaded again, nothing is shown in its place.
      if (isChunkLoadError(error) && reloadOnce(reloadKey)) return new Promise(() => {});

      // If already reloaded or not a chunk error, bubble error to ChunkErrorBoundary
      throw error;
    }
  });
}
