import { addDays as add, endOfMonth, startOfMonth, startOfWeek } from 'date-fns';
import { parseDay, toDayString } from './projectMetrics.js';

/** Calendar days as 'YYYY-MM-DD', in the time zone of the person who looks. */
export const today = () => toDayString(new Date());
export const addDays = (day, count) => toDayString(add(parseDay(day), count));
export const mondayOf = (day) => toDayString(startOfWeek(parseDay(day), { weekStartsOn: 1 }));
export const weekdayOf = (day) => parseDay(day).getDay() || 7;
export const monthOf = (day) => [toDayString(startOfMonth(parseDay(day))), toDayString(endOfMonth(parseDay(day)))];
export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function daysBetween(from, to) {
  const days = [];
  for (let day = from; day <= to; day = addDays(day, 1)) days.push(day);
  return days;
}

/** 7384 seconds are '2:03'. */
export const showHours = (seconds) => `${Math.floor(seconds / 3600)}:${String(Math.floor((seconds % 3600) / 60)).padStart(2, '0')}`;

/** '1:30', '1.5', '1,5', '1h 30m' and '45m' as seconds, or null when it is none of these. */
export function readHours(text) {
  const value = String(text).trim().toLowerCase().replace(',', '.');
  const clock = /^(\d{1,2}):([0-5]\d)$/.exec(value);
  if (clock) return clock[1] * 3600 + clock[2] * 60;
  const parts = /^(?:(\d+(?:\.\d+)?)\s*h)?\s*(?:(\d+)\s*m(?:in)?)?$/.exec(value);
  if (value && parts && (parts[1] || parts[2])) return Math.round((parts[1] || 0) * 3600) + (parts[2] || 0) * 60;
  return /^\d+(\.\d+)?$/.test(value) ? Math.round(Number(value) * 3600) : null;
}
