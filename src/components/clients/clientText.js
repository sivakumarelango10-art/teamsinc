import { REQUEST_STATUSES, STAGES } from '../../utils/clients';

export const CLIENT_TONES = { PROSPECT: 'info', ACTIVE: 'good', PAUSED: 'warn', FORMER: 'quiet' };
export const STAGE_TONES = { WON: 'good', LOST: 'quiet' };
export const REVIEW_TONES = { ASKED: 'warn', ACCEPTED: 'good', CHANGES: 'bad' };
export const REQUEST_TONES = { NEW: 'warn', IN_PROGRESS: 'info', DONE: 'good', DECLINED: 'quiet' };
export const FORM_OPTIONS = (words) => Object.entries(words);
/** A day like '2027-01-31' is over. */
export const isPast = (day) => Boolean(day) && day < new Date().toLocaleDateString('en-CA');

export const historyWords = ({ action, detail }) => ({
  'client.created': 'added the client',
  'client.changed': 'changed the details',
  'client.team': 'changed who looks after the client',
  'client.contact_added': `added the contact ${detail.name}`,
  'client.contact_changed': `changed the contact ${detail.name}`,
  'client.contact_removed': `removed the contact ${detail.name}`,
  'client.access_given': `let ${detail.name} into the portal`,
  'client.access_removed': `took the portal away from ${detail.name}`,
  'client.deal_added': `added the deal "${detail.title}"`,
  'client.deal_moved': `moved "${detail.title}" from ${STAGES[detail.from]} to ${STAGES[detail.stage]}`,
  'client.deal_deleted': `deleted the deal "${detail.title}"`,
  'client.project_shared': `shared the project ${detail.name}`,
  'client.project_hidden': `stopped sharing the project ${detail.name}`,
  'client.project_removed': 'removed a project',
  'client.item_shared': `shared "${detail.title}"`,
  'client.item_removed': `took back "${detail.title}"`,
  'client.request_status': `set request ${detail.number} to ${REQUEST_STATUSES[detail.status]}`,
  'client.request_sent': `sent the request "${detail.title}"`,
  'client.accepted': `accepted "${detail.title}"`,
  'client.wants_changes': `wants changes to "${detail.title}"${detail.feedback ? `: ${detail.feedback}` : ''}`
}[action]);

export const invitationFor = (contact, clientName) => `Hello ${contact.fullName},

${clientName} has a portal in TeamSinc. There you see the progress of your projects, open shared documents, send requests and write to us.

Open ${window.location.origin}/portal and sign in with the Google account ${contact.access?.email || contact.email}.`;
