import { httpError } from './httpError.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isId = (value) => typeof value === 'string' && UUID.test(value);
const isMissing = (value) => value === undefined || value === null || value === '';

/** Reads one field of a request each. Every one refuses a wrong value with a message for the person. */
export function readText(value, name, { max = 4000, required = false } = {}) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (required && !text) throw httpError(400, `${name} is required.`);
  if (text.length > max) throw httpError(400, `${name} must not exceed ${max.toLocaleString('en-US')} characters.`);
  return text;
}

export function readId(value, name, { required = false } = {}) {
  if (isMissing(value)) {
    if (required) throw httpError(400, `${name} is required.`);
    return null;
  }
  if (!isId(value)) throw httpError(400, `${name} is not valid.`);
  return value;
}

export function readIds(value, name, { max = 200, required = false } = {}) {
  if (isMissing(value)) value = [];
  if (!Array.isArray(value) || !value.every(isId)) throw httpError(400, `${name} is not valid.`);
  const ids = [...new Set(value)];
  if (required && !ids.length) throw httpError(400, `${name} is required.`);
  if (ids.length > max) throw httpError(400, `${name}: at most ${max}.`);
  return ids;
}

export function readChoice(value, choices, name, fallback) {
  if (isMissing(value) && fallback !== undefined) return fallback;
  if (!choices.includes(value)) throw httpError(400, `${name} must be one of: ${choices.join(', ')}.`);
  return value;
}

/** A calendar day as YYYY-MM-DD. */
export function readDay(value, name, { required = false } = {}) {
  if (isMissing(value)) {
    if (required) throw httpError(400, `${name} is required.`);
    return null;
  }
  const date = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : null;
  // 31 February would silently become a day in March.
  if (!date || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw httpError(400, `${name} must be a valid date.`);
  }
  return value;
}

export function readNumber(value, name, { min = -Infinity, max = Infinity, whole = false, required = false, fallback = null } = {}) {
  if (isMissing(value)) {
    if (required) throw httpError(400, `${name} is required.`);
    return fallback;
  }
  const number = Number(value);
  if (!Number.isFinite(number) || number < min || number > max || (whole && !Number.isInteger(number))) {
    throw httpError(400, `${name} must be ${whole ? 'a whole number' : 'a number'}${Number.isFinite(min) ? ` from ${min}` : ''}${Number.isFinite(max) ? ` to ${max}` : ''}.`);
  }
  return number;
}

/** How many rows a list may have. */
export const readLimit = (value, fallback, max) => Math.min(readNumber(value, 'The number of results', { min: 1, whole: true, fallback }), max);

export function readList(value, name, { max = 50 } = {}) {
  if (isMissing(value)) return [];
  if (!Array.isArray(value)) throw httpError(400, `${name} is not valid.`);
  if (value.length > max) throw httpError(400, `${name}: at most ${max}.`);
  return value;
}

/** An address on the web that people may click. Only https, so never "javascript:". */
export function readLink(value, name) {
  const text = readText(value, name, { max: 1000 });
  if (!text) return null;
  if (!URL.canParse(text) || new URL(text).protocol !== 'https:' || /\s/.test(text)) throw httpError(400, `${name} must start with https://.`);
  return text;
}
