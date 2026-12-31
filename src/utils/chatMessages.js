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

/** Direct messages are stored without the name, role and picture of the sender. `people` are the known profiles by id and e-mail address. */
export function withSender(message, people) {
  const { sender_name: name, sender_role: role, sender_avatar_url: picture } = message;
  if (name && role && picture) return message;
  const sender = { ...people[message.sender_id] || people[message.sender_email?.toLowerCase()], ...message.sender };
  return { ...message, sender_name: name || sender.full_name || 'Team Member', sender_role: role || sender.role, sender_avatar_url: picture || sender.avatar_url };
}
