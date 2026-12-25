/**
 * Brings the messages on screen up to date with `latest`, the newest `limit` stored ones, oldest first. `known` holds
 * the ids that were on screen when they were asked for: what is missing in `latest` was deleted, anything else arrived
 * live since then. Older messages stay when they connect to `latest`.
 */
export function mergeLatest(shown, latest, { limit, known }) {
  const isWhole = latest.length < limit;
  const start = isWhole ? 0 : Math.max(0, shown.findIndex(({ id }) => id === latest[0].id));
  const ids = new Set(latest.map(({ id }) => id));
  const arrived = shown.slice(start).filter(({ id }) => !known.has(id) && !ids.has(id));
  return [...shown.slice(0, start), ...latest, ...arrived];
}
