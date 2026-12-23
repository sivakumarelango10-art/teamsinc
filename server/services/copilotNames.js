import { toolError } from './copilotInput.js';

/** Finds out whether a person named somebody or something in their own words. */
const COMMON = new Set(['task', 'tasks', 'project', 'projects', 'meeting', 'meetings', 'report', 'reports', 'department', 'departments', 'team', 'group', 'chat', 'message',
  'the', 'and', 'for', 'with', 'from', 'this', 'that', 'into', 'about', 'create', 'send', 'assign', 'update', 'change', 'please', 'new', 'all', 'our', 'your']);
export const wordsOf = (value) => String(value).toLowerCase().normalize('NFKC').split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
const isSame = (a, b) => a === b || (Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a)));

/** The words of a name that the person wrote. */
export const namedWords = (name, said) => wordsOf(name).filter((word) => word.length > 1 && !COMMON.has(word) && said.some((other) => isSame(word, other)));

const DAYS = /^(\d+(st|nd|rd|th)?|today|tonight|tomorrow|week|weekend|month|quarter|year|eod|eow|eom|(mon|tues?|wed(nes)?|thu(rs)?|fri|sat(ur)?|sun)(day)?s?|(jan|feb|mar|apr|may|june?|july?|aug|sept?|oct|nov|dec)[a-z]*)$/;
/** Whether the person said something about a day. Other languages are not recognised, and then the person is asked. */
export const saysADay = (said) => said.some((word) => DAYS.test(word));

/** The places where a name was written, as words next to each other: "Ann Smith", or just "Ann". */
function mentionsOf(name, said) {
  const parts = wordsOf(name).filter((word) => word.length > 1);
  const mentions = [];
  said.forEach((word, index) => {
    if (!parts.some((part) => isSame(part, word))) return;
    const last = mentions.at(-1);
    if (last?.end === index) last.end += 1;
    else mentions.push({ start: index, end: index + 1 });
  });
  return mentions;
}

/**
 * Whether the person asking named this one. Refuses when what was written fits somebody else just as well.
 * "Ann Smith" is only a mention of Ann Smith, although "Ann" alone would also fit Ann Jones.
 */
export function isClearlyNamed(person, everyone, { said, picked, isConfirmed }) {
  if (isConfirmed || picked.includes(person.id)) return true;
  const others = everyone.filter(({ id }) => id !== person.id).map((other) => ({ other, places: mentionsOf(other.name, said) }));
  const fits = (place, isFit) => others.filter(({ places }) => places.some(({ start, end }) => start <= place.start && end >= place.end && isFit(end - start, place.end - place.start))).map(({ other }) => other);
  const mentions = mentionsOf(person.name, said)
    .filter((place) => !fits(place, (theirs, own) => theirs > own).length)
    .map((place) => ({ isFullName: place.end - place.start > 1, others: fits(place, (theirs, own) => theirs === own) }));
  if (mentions.some((mention) => mention.isFullName && !mention.others.length)) return true;
  const unclear = mentions.find((mention) => mention.others.length);
  if (!unclear) return mentions.length > 0;
  const choices = [person, ...unclear.others].slice(0, 6).map(({ id, name, detail }) => ({ id, name, detail }));
  throw toolError(`Several people fit: ${choices.map(({ name, detail }) => `${name} (${detail})`).join(', ')}. Ask which one is meant; the person can pick one on the page. Nothing was done.`, { choices });
}
