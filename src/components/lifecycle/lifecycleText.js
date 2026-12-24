export const STATUS_LABELS = { REQUESTED: 'Waits for approval', ACTIVE: 'Running', DONE: 'Complete', DECLINED: 'Declined', CANCELLED: 'Stopped' };
export const STATUS_TONES = { REQUESTED: 'warn', ACTIVE: 'info', DONE: 'good', DECLINED: 'bad', CANCELLED: 'quiet' };
export const DOER_LABELS = { PERSON: 'The person', MENTOR: 'The mentor', MANAGER: 'The manager', ADMIN: 'An Admin' };
export const ITEM_LABELS = { STEP: 'A step to tick', TASK: 'A task in TeamSinc', PROFILE: 'Fill in the profile', DOCUMENT: 'Hand in a document', ARTICLE: 'Read an article' };
export const ASSET_LABELS = { LAPTOP: 'Laptop', PHONE: 'Phone', ACCESSORY: 'Accessory', KEY: 'Key or card', LICENCE: 'Licence', OTHER: 'Other' };
export const ASSET_STATE_LABELS = { IN_ORDER: 'In order', BROKEN: 'Broken', LOST: 'Lost', RETIRED: 'Retired' };
export const WORK_LABELS = { tasks: ['task', 'tasks'], projects: ['project', 'projects'], departments: ['department to manage', 'departments to manage'], goals: ['goal', 'goals'], articles: ['article', 'articles'], paths: ['learning path', 'learning paths'], incidents: ['incident', 'incidents'], clients: ['client', 'clients'], bugs: ['bug report', 'bug reports'], tickets: ['ticket', 'tickets'] };
export const count = (number, [one, many]) => `${number} ${number === 1 ? one : many}`;

/** What happened, for the history. */
export const historyWords = ({ action, detail }) => ({
  'journey.requested': 'asked for it', 'journey.started': 'started the checklist', 'journey.changed': `changed the day or the mentor`,
  'journey.step': { DONE: `ticked "${detail.title}"`, OPEN: `opened "${detail.title}" again${detail.note ? `: ${detail.note}` : ''}`, SKIPPED: `left out "${detail.title}": ${detail.note}` }[detail.state],
  'journey.document': `added a document to "${detail.title}"`, 'journey.document_removed': `removed a document from "${detail.title}"`,
  'journey.handed_over': `gave ${count(detail.count, WORK_LABELS[detail.kind] || ['item', 'items'])} to ${detail.to}`,
  'journey.access_ended': 'ended the access', 'journey.completed': 'completed it', 'journey.cancelled': 'stopped it'
})[action];
