/**
 * To be filled in by the organisation, then checked by a lawyer. While a value starts with "[", the pages
 * mark it and say that they are a draft.
 */
export const ORGANISATION = '[Legal name and address of the organisation]';
export const CONTACT = '[Contact address for privacy and legal questions]';
export const JURISDICTION = '[Governing law and courts]';
export const PHOTO_RETENTION = '[How long attendance photos are kept]';

export const LAST_UPDATED = '23 December 2026';
export const IS_DRAFT = [ORGANISATION, CONTACT, JURISDICTION, PHOTO_RETENTION].some((value) => value.startsWith('['));
