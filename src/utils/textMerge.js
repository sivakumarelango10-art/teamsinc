import { diffLines } from './textDiff.js';

/** The changes from `base` to `text` as [{ start, end, lines }]: lines start..end of base were replaced. */
function changesOf(base, text, side) {
  const changes = [];
  let at = 0;
  let open = null;
  for (const { type, text: line } of diffLines(base, text)) {
    if (type === 'same') { open = null; at += 1; continue; }
    if (!open) { open = { side, start: at, end: at, lines: [] }; changes.push(open); }
    if (type === 'removed') { at += 1; open.end = at; } else open.lines.push(line);
  }
  return changes;
}
const touches = (a, b) => a.start <= b.end && b.start <= a.end;

/**
 * Joins what two people changed in the same text. `theirs` is what is saved already. Where both changed the same lines,
 * both versions stay, theirs first, so nobody's words are lost.
 */
export function mergeText(base, mine, theirs) {
  if (mine === theirs || mine === base) return theirs;
  if (theirs === base) return mine;
  const lines = base.split('\n');
  const [left, right] = [changesOf(base, theirs, 'theirs'), changesOf(base, mine, 'mine')];
  const result = [];
  let at = 0;
  while (left.length || right.length) {
    const first = !right.length || (left.length && left[0].start <= right[0].start) ? left.shift() : right.shift();
    const group = { start: first.start, end: first.end, theirs: [], mine: [] };
    group[first.side].push(first);
    // Everything that overlaps is one place in the text.
    for (let next; (next = [left, right].find((list) => list.length && touches(list[0], group)));) {
      const change = next.shift();
      group[change.side].push(change);
      group.end = Math.max(group.end, change.end);
    }
    result.push(...lines.slice(at, group.start));
    const rebuild = (changes) => {
      const text = [];
      let from = group.start;
      for (const change of changes) { text.push(...lines.slice(from, change.start), ...change.lines); from = change.end; }
      return [...text, ...lines.slice(from, group.end)];
    };
    if (!group.mine.length) result.push(...rebuild(group.theirs));
    else if (!group.theirs.length) result.push(...rebuild(group.mine));
    else {
      const [saved, own] = [rebuild(group.theirs), rebuild(group.mine)];
      const known = new Set([...saved, ...lines.slice(group.start, group.end)]);
      result.push(...saved, ...own.filter((line) => !known.has(line)));
    }
    at = group.end;
  }
  return [...result, ...lines.slice(at)].join('\n');
}
