/** Words and rules about clients that the pages and the server share. */
export const CLIENT_KINDS = { COMPANY: 'Company', PERSON: 'Person' };
export const CLIENT_STATUSES = { PROSPECT: 'Prospect', ACTIVE: 'Active', PAUSED: 'Paused', FORMER: 'Former' };
export const STAGES = { ENQUIRY: 'Enquiry', QUALIFIED: 'Lead', PROPOSAL: 'Opportunity', NEGOTIATION: 'Negotiation', WON: 'Won', LOST: 'Lost' };
export const OPEN_STAGES = ['ENQUIRY', 'QUALIFIED', 'PROPOSAL', 'NEGOTIATION'];
export const CLOSED_STAGES = ['WON', 'LOST'];
export const NOTE_KINDS = { NOTE: 'Note', CALL: 'Call', MEETING: 'Meeting', EMAIL: 'Email', MESSAGE: 'Message' };
export const ITEM_KINDS = { UPDATE: 'Progress', MILESTONE: 'Milestone', DOCUMENT: 'Document', DELIVERABLE: 'Deliverable' };
/** Only these are something a client can accept. */
export const REVIEWED_KINDS = ['MILESTONE', 'DELIVERABLE'];
export const REVIEW_LABELS = { NONE: '', ASKED: 'Waits for the answer', ACCEPTED: 'Accepted', CHANGES: 'Changes wanted' };
export const REQUEST_STATUSES = { NEW: 'New', IN_PROGRESS: 'In progress', DONE: 'Done', DECLINED: 'Declined' };

/** Sums by currency, because amounts in different currencies cannot be added. [[currency, sum]], largest first. */
export function sumByCurrency(deals) {
  const sums = new Map();
  for (const { value, currency } of deals) if (value !== null && value !== undefined) sums.set(currency, (sums.get(currency) || 0) + Number(value));
  return [...sums].sort((a, b) => b[1] - a[1]);
}

export const showMoney = (value, currency) => new Intl.NumberFormat('en-IN', { style: 'currency', currency, maximumFractionDigits: Number.isInteger(Number(value)) ? 0 : 2 }).format(Number(value));
export const showSums = (deals) => sumByCurrency(deals).map(([currency, sum]) => showMoney(sum, currency)).join(' + ');

/** How many of the decided deals were won. Null while nothing was decided. */
export function winRate(deals) {
  const won = deals.filter(({ stage }) => stage === 'WON').length;
  const decided = won + deals.filter(({ stage }) => stage === 'LOST').length;
  return decided ? Math.round((won / decided) * 100) : null;
}
