/** Joining and leaving: what the page and the server both have to know. */
export const JOURNEY_KINDS = ['ONBOARDING', 'OFFBOARDING'];
export const ITEM_KINDS = ['STEP', 'TASK', 'PROFILE', 'DOCUMENT', 'ARTICLE'];
export const DOERS = ['PERSON', 'MENTOR', 'MANAGER', 'ADMIN'];
export const ASSET_KINDS = ['LAPTOP', 'PHONE', 'ACCESSORY', 'KEY', 'LICENCE', 'OTHER'];
export const ASSET_STATES = ['IN_ORDER', 'BROKEN', 'LOST', 'RETIRED'];
/** Kinds that only make sense for somebody who joins and does them personally. */
export const PERSONAL_KINDS = ['TASK', 'PROFILE', 'DOCUMENT', 'ARTICLE'];

/** The day an item is due: days after the first day, or days before the last day. */
export function dueDay(kind, day, days) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + (kind === 'ONBOARDING' ? days : -days));
  return date.toISOString().slice(0, 10);
}

/** Fills {name} and {department} of a welcome message. */
export const fillWelcome = (text, { name, department }) => text.replaceAll('{name}', name.split(' ')[0]).replaceAll('{department}', department || 'the team');

/** What a profile still misses before the item "Complete your profile" is done. */
export const missingInProfile = ({ hasPicture, hasPhone, hasBio }) => [[hasPicture, 'a picture'], [hasPhone, 'a phone number'], [hasBio, 'a few words about you']].filter(([has]) => !has).map(([, name]) => name);

/** Steps that count: skipped ones are settled as well. */
export function progressOf(items) {
  const done = items.filter(({ state }) => state !== 'OPEN').length;
  return { done, total: items.length, percent: items.length ? Math.round((done / items.length) * 100) : 100 };
}
