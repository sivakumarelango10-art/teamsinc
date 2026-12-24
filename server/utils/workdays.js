/** Calendar days are strings, 'YYYY-MM-DD': a day has no time zone. Weekdays: 1 is Monday, 7 is Sunday. */
const DAY_MS = 86_400_000;
const toUtc = (day) => Date.parse(`${day}T00:00:00Z`);
export const addDays = (day, count) => new Date(toUtc(day) + count * DAY_MS).toISOString().slice(0, 10);
export const weekdayOf = (day) => new Date(toUtc(day)).getUTCDay() || 7;
export const mondayOf = (day) => addDays(day, 1 - weekdayOf(day));
export const daysBetween = (from, to) => Array.from({ length: Math.max(0, Math.round((toUtc(to) - toUtc(from)) / DAY_MS) + 1) }, (_, i) => addDays(from, i));
export const todayIn = (timeZone, now = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

/** The days of a period on which somebody with this schedule works. */
export const workdaysIn = (from, to, { weekdays }, holidays = new Set()) => daysBetween(from, to).filter((day) => weekdays.includes(weekdayOf(day)) && !holidays.has(day));

export const WORKING_SHARE = { FULL: 0, MORNING: 0.5, AFTERNOON: 0.5 };
/** '2026-12-28' as '28 Dec 2026', for texts that people read. */
export const dayInWords = (day) => (day ? new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '');
