export const MEETING_TYPES = [
  { value: 'GENERAL', label: 'General' },
  { value: 'FOUNDER_ALL_HANDS', label: 'Founder all-hands' },
  { value: 'SPRINT_PLANNING', label: 'Sprint planning' },
  { value: 'CODE_REVIEW', label: 'Code review' },
  { value: 'ONE_ON_ONE', label: 'One-on-one' },
  { value: 'LEADERSHIP_ALIGNMENT', label: 'Leadership alignment' },
  { value: 'DEPARTMENT_SYNC', label: 'Department sync' }
];

const AUDIENCES = { ALL: 'Everyone', LEADERSHIP: 'Leadership', DEPARTMENT: 'One department', INVITED: 'Invited people' };

const inWords = (value) => value.charAt(0) + value.slice(1).toLowerCase().replaceAll('_', ' ');
export const getMeetingTypeLabel = (type) => MEETING_TYPES.find(({ value }) => value === type)?.label || inWords(type);
/** Older meetings are stored without the "_ONLY" ending. */
export const getAudienceLabel = (visibility) => AUDIENCES[visibility.replace('_ONLY', '')] || inWords(visibility);

const STARTING_SOON_MS = 15 * 60 * 1000;
/** Milliseconds until a meeting starts soon, starts or ends, which changes its status without a change in the database. */
export function msUntilStatusChange(meetings, now = Date.now()) {
  const moments = meetings.filter(({ status }) => status === 'SCHEDULED').flatMap(({ startTime, endTime }) => {
    const start = Date.parse(startTime);
    return [start - STARTING_SOON_MS, start, Date.parse(endTime)];
  }).filter((moment) => moment > now);
  return moments.length ? Math.min(...moments) - now : null;
}

const TIME = { hour: '2-digit', minute: '2-digit' };
export const formatMeetingTime = ({ startTime, endTime }) =>
  `${new Date(startTime).toLocaleTimeString([], TIME)} - ${new Date(endTime).toLocaleTimeString([], TIME)}`;
