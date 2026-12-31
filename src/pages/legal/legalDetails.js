/**
 * From the owner, 31 December 2026. Not checked by a lawyer yet. While a value starts with "[", the pages
 * mark it and say that they are a draft.
 */
export const ORGANISATION = 'Elango S, India';
export const CONTACT = 'sivakumarelango10@gmail.com';
export const JURISDICTION = 'the law of India';
export const PHOTO_RETENTION = 'one month, then the photo is removed and only the attendance stays. The file itself is deleted the next time the Founder opens the app';

export const LAST_UPDATED = '31 December 2026';
export const IS_DRAFT = [ORGANISATION, CONTACT, JURISDICTION, PHOTO_RETENTION].some((value) => value.startsWith('['));
