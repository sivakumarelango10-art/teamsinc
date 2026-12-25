import { getRolePath } from './roles.js';

// The way through Google leaves the app, so the page somebody wanted before signing in waits in the storage of the tab.
const KEY = 'teamsync_wanted_path';
const ROLE_AREA = /^\/(founder|admin|founding-advisor|member)(\/|$)/;

export function rememberWantedPath(location) {
  if (!location) return;
  try {
    sessionStorage.setItem(KEY, `${location.pathname}${location.search}${location.hash}`);
  } catch { /* storage is blocked: the dashboard opens instead */ }
}

/** Where to go after the sign-in: the page that was wanted, or the dashboard. */
export function readWantedPath(role) {
  const dashboard = getRolePath(role);
  let path = null;
  try {
    path = sessionStorage.getItem(KEY);
  } catch { /* storage is blocked */ }
  if (!path || !/^\/[^/\\]/.test(path) || path.startsWith('/login')) return dashboard;
  const [, area] = path.match(ROLE_AREA) || [];
  return area && !dashboard.startsWith(`/${area}/`) ? dashboard : path;
}

export function forgetWantedPath() {
  try {
    sessionStorage.removeItem(KEY);
  } catch { /* storage is blocked, so nothing is kept */ }
}
