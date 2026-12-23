const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The @name being typed at the caret, or null. */
export function findMentionQuery(text, caret) {
  const match = /(?:^|\s)@([^\s@]*(?: [^\s@]*)?)$/.exec(text.slice(0, caret));
  return match ? { start: caret - match[1].length - 1, query: match[1].toLowerCase() } : null;
}

/** People whose full name, or any part of it, starts with the query. */
export function matchPeople(people, query, limit = 6) {
  return people
    .filter(({ full_name: name = '' }) => {
      const lower = name.toLowerCase();
      return lower.startsWith(query) || lower.split(' ').some((part) => part.startsWith(query));
    })
    .slice(0, limit);
}

/** Splits text into plain parts and parts that mention one of the given people. */
function splitMentions(text, people) {
  const byName = new Map(people.filter((p) => p.full_name).map((p) => [p.full_name.toLowerCase(), p]));
  if (!text || byName.size === 0) return [{ text: text || '' }];
  // Longest first, so "@Ann Lee" is not read as "@Ann".
  const names = [...byName.keys()].sort((a, b) => b.length - a.length).map(escapeRegExp).join('|');
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])@(${names})(?![\\p{L}\\p{N}])`, 'giu');
  const parts = [];
  let end = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index > end) parts.push({ text: text.slice(end, match.index) });
    parts.push({ text: match[0], person: byName.get(match[1].toLowerCase()) });
    end = match.index + match[0].length;
  }
  if (end < text.length) parts.push({ text: text.slice(end) });
  return parts;
}

export const getMentionedIds = (text, people) =>
  [...new Set(splitMentions(text, people).flatMap((part) => (part.person ? [part.person.id] : [])))];

/** Mentions as markdown links to the person's profile. */
export const linkMentions = (text, people) =>
  splitMentions(text, people).map((part) => (part.person ? `[${part.text}](/profile/${part.person.id})` : part.text)).join('');
