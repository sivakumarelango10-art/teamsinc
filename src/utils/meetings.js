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

const TIME = { hour: '2-digit', minute: '2-digit' };
export const formatMeetingTime = ({ startTime, endTime }) =>
  `${new Date(startTime).toLocaleTimeString([], TIME)} - ${new Date(endTime).toLocaleTimeString([], TIME)}`;
