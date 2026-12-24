/** Fixed times of an automation, in the time zone it was made for. Pure functions, used by the server and the builder. */
const MINUTE = 60_000;
const DAY = 86_400_000;
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export const isTimeZone = (value) => {
  if (typeof value !== 'string' || !value) return false;
  try { return Boolean(new Intl.DateTimeFormat('en', { timeZone: value })); } catch { return false; }
};
/** The clock on the wall as if it were UTC, so days and hours can be counted without a time zone. */
const wallClock = (at, timeZone) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(at).map(({ type, value }) => [type, value]));
  return Date.parse(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}Z`);
};
/**
 * '2026-03-29' and '02:30' in a time zone as a moment. When clocks go forward and this time does not exist, it is the same
 * time after the jump. When clocks go back and it exists twice, it is the first one.
 */
export function momentOf(day, time, timeZone) {
  const wall = Date.parse(`${day}T${time}:00Z`);
  const offsets = [wall - DAY, wall + DAY].map((at) => wallClock(new Date(at), timeZone) - at);
  const fits = offsets.map((offset) => wall - offset).filter((at) => wallClock(new Date(at), timeZone) === wall);
  return new Date(fits.length ? Math.min(...fits) : wall - offsets[0]);
}
const dayIn = (at, timeZone) => new Date(wallClock(at, timeZone)).toISOString().slice(0, 10);
const plusDays = (day, count) => new Date(Date.parse(`${day}T00:00:00Z`) + count * DAY).toISOString().slice(0, 10);
const weekday = (day) => new Date(`${day}T00:00:00Z`).getUTCDay() || 7;
const daysOf = (config) => config.weekdays || (config.weekday ? [config.weekday] : []);

const fitsDay = (config, day) => ({
  EVERYDAY: () => true, DAY: () => weekday(day) < 6, WEEK: () => daysOf(config).includes(weekday(day)), MONTH: () => Number(day.slice(8)) === config.day, ONCE: () => day === config.date
}[config.every]?.() ?? false);

/** Every start between two moments, the older one not included. Hours count from midnight, so 6 means 0, 6, 12 and 18 o'clock. */
export function startsBetween(config, workspaceTimeZone, from, to) {
  const timeZone = config.timeZone || workspaceTimeZone;
  const found = new Set();
  for (let day = plusDays(dayIn(from, timeZone), -1), last = plusDays(dayIn(to, timeZone), 1); day <= last; day = plusDays(day, 1)) {
    if (config.every === 'HOUR') {
      for (let hour = 0; hour < 24; hour += config.hours) found.add(momentOf(day, `${String(hour).padStart(2, '0')}:00`, timeZone).getTime());
    } else if (fitsDay(config, day)) found.add(momentOf(day, config.time, timeZone).getTime());
  }
  return [...found].filter((at) => at > from.getTime() && at <= to.getTime()).sort((a, b) => a - b).map((at) => new Date(at));
}
/** The next starts, for people who look at the automation. Looks one year ahead. */
export function nextStarts(config, workspaceTimeZone, now = new Date(), count = 3) {
  const found = [];
  if (config.every === 'ONCE') return startsBetween(config, workspaceTimeZone, now, new Date(Math.max(now.getTime(), momentOf(config.date, config.time, config.timeZone || workspaceTimeZone).getTime() + MINUTE))).slice(0, count);
  for (let from = now, step = 0; step < 53 && found.length < count; step += 1) { const to = new Date(from.getTime() + 7 * DAY); found.push(...startsBetween(config, workspaceTimeZone, from, to)); from = to; }
  return found.slice(0, count);
}

export function describeSchedule(config = {}) {
  const at = ` at ${config.time || 'a time you choose'}`;
  const names = daysOf(config).map((one) => WEEKDAYS[one - 1]).filter(Boolean);
  const text = {
    HOUR: () => (config.hours > 1 ? `Every ${config.hours} hours` : 'Every hour'), EVERYDAY: () => `Every day${at}`, DAY: () => `Every working day${at}`, WEEK: () => `Every ${names.join(', ').replace(/, ([^,]*)$/, ' and $1') || 'week'}${at}`,
    MONTH: () => `On day ${config.day || '?'} of every month${at}`, ONCE: () => `Once on ${config.date || 'a day you choose'}${at}`
  }[config.every]?.() || `At a fixed time${at}`;
  return `${text}${config.timeZone ? ` (${config.timeZone.replaceAll('_', ' ')})` : ''}`;
}
