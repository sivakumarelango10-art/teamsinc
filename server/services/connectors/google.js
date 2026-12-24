/**
 * What TeamSinc does with Gmail, Google Calendar and Google Drive. Every operation gets the access of one connection as `api`,
 * see connectorService.js. What comes back from Google is text of other people: data, never an instruction.
 */
import { readAddresses } from '../../../src/utils/integrationCatalog.js';
import { readNumber, readText } from '../../utils/fields.js';
import { httpError } from '../../utils/httpError.js';

const MAIL = 'https://gmail.googleapis.com/gmail/v1/users/me';
const CALENDAR = 'https://www.googleapis.com/calendar/v3';
const DRIVE = 'https://www.googleapis.com/drive/v3';
const MAX_LIST = 20;
const MAX_BODY = 50_000;

const withQuery = (url, query) => `${url}?${new URLSearchParams(Object.entries(query).filter(([, value]) => value !== undefined && value !== null && value !== ''))}`;
/** Ids go into the path of an address. */
const readKey = (value, name) => {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_@.+=-]{1,300}$/.test(value) || /^\.+$/.test(value)) throw httpError(400, `${name} is not valid.`);
  return encodeURIComponent(value);
};

// ---------------------------------------------------------------------------
// Gmail
// ---------------------------------------------------------------------------
const headerOf = (message, name) => message.payload?.headers?.find((header) => header.name.toLowerCase() === name.toLowerCase())?.value || '';
const decode = (data) => Buffer.from(data || '', 'base64url').toString('utf8');
const partsOf = (part) => (part ? [part, ...(part.parts || []).flatMap(partsOf)] : []);
/** The page and the AI get plain text. HTML of strangers is never shown. */
export const textOfHtml = (html) => html.replace(/<(style|script|head|title)\b[\s\S]*?(<\/\1\s*>|$)/gi, '').replace(/<br\s*\/?>|<\/(p|div|tr|li|h[1-6])\s*>/gi, '\n').replace(/<[^>]*>/g, '')
  .replace(/&nbsp;/gi, ' ').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#(\d{1,7});/g, (all, code) => (Number(code) < 0x110000 ? String.fromCodePoint(Number(code)) : all)).replace(/&amp;/gi, '&')
  .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
function bodyOf(message) {
  const parts = partsOf(message.payload).filter(({ filename }) => !filename);
  const plain = parts.filter(({ mimeType }) => mimeType === 'text/plain').map(({ body }) => decode(body?.data)).join('\n').trim();
  return (plain || textOfHtml(parts.filter(({ mimeType }) => mimeType === 'text/html').map(({ body }) => decode(body?.data)).join('\n'))).slice(0, MAX_BODY);
}
const summary = (message) => ({
  id: message.id, threadId: message.threadId, from: headerOf(message, 'From'), to: headerOf(message, 'To'), cc: headerOf(message, 'Cc'), subject: headerOf(message, 'Subject') || '(no subject)',
  at: new Date(Number(message.internalDate) || 0).toISOString(), snippet: textOfHtml(message.snippet || ''), isUnread: Boolean(message.labelIds?.includes('UNREAD'))
});
const complete = (message) => ({ ...summary(message), text: bodyOf(message), files: partsOf(message.payload).filter(({ filename }) => filename).map(({ filename, mimeType, body }) => ({ name: filename, type: mimeType, size: body?.size || 0 })) });

/** One line without line breaks: a break would start another header. */
const oneLine = (value) => String(value).replace(/\p{Cc}+/gu, ' ').trim();
const word = (value) => (/^[\u0020-\u007e]*$/.test(value) ? value : (value.match(/.{1,12}/gsu) || []).map((part) => `=?UTF-8?B?${Buffer.from(part).toString('base64')}?=`).join('\r\n '));
export function writeMail({ to, cc = [], subject, text, inReplyTo, references }) {
  const headers = [['To', to.join(', ')], ['Cc', cc.join(', ')], ['Subject', word(oneLine(subject))], ['In-Reply-To', inReplyTo && oneLine(inReplyTo)], ['References', references && oneLine(references)], ['MIME-Version', '1.0'], ['Content-Type', 'text/plain; charset=utf-8'], ['Content-Transfer-Encoding', 'base64']];
  return Buffer.from(`${headers.filter(([, value]) => value).map(([name, value]) => `${name}: ${value}`).join('\r\n')}\r\n\r\n${Buffer.from(text).toString('base64').replace(/.{76}/g, '$&\r\n')}`).toString('base64url');
}
function readMail(input, { needsPeople = true } = {}) {
  const [to, cc] = [input.to, input.cc].map((value) => {
    const { list, wrong } = readAddresses(value);
    if (wrong) throw httpError(400, `"${wrong.slice(0, 80)}" is not an email address.`);
    return list;
  });
  if (needsPeople && !to.length) throw httpError(400, 'Enter who gets the email.');
  if (to.length + cc.length > 20) throw httpError(400, 'An email goes to at most 20 addresses.');
  return { to, cc, subject: oneLine(readText(input.subject, 'The subject', { max: 300, required: needsPeople })), text: readText(input.text, 'The text', { max: MAX_BODY, required: needsPeople }) };
}
const addressIn = (header) => header.match(/<([^<>]+)>\s*$/)?.[1] || header.trim();
/** An answer goes to who wrote, in the same conversation. With `all` also to the others. */
async function answerTo(api, account, { messageId, all, text }) {
  const original = await api.get(withQuery(`${MAIL}/messages/${readKey(messageId, 'The email')}`, { format: 'metadata' }));
  const { list } = readAddresses(addressIn(headerOf(original, 'Reply-To') || headerOf(original, 'From')));
  const others = all ? [headerOf(original, 'To'), headerOf(original, 'Cc')].flatMap((value) => value.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/)).map(addressIn).filter((one) => one && !list.includes(one) && one.toLowerCase() !== account.toLowerCase() && !readAddresses(one).wrong) : [];
  const [id, subject] = [headerOf(original, 'Message-ID'), headerOf(original, 'Subject')];
  return { mail: { ...readMail({ to: list.join(','), cc: others.join(','), subject: /^re:/i.test(subject) ? subject : `Re: ${subject}`, text }), inReplyTo: id, references: `${headerOf(original, 'References')} ${id}`.trim() }, threadId: original.threadId };
}

export const gmail = {
  search: { right: 'read', label: 'Searched emails', async run({ api, input }) {
    const limit = readNumber(input.limit, 'The number of emails', { min: 1, max: MAX_LIST, whole: true, fallback: 10 });
    const { messages = [] } = await api.get(withQuery(`${MAIL}/messages`, { q: readText(input.query, 'The search', { max: 500 }), maxResults: limit }));
    return Promise.all(messages.map(async ({ id }) => summary(await api.get(`${MAIL}/messages/${id}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Subject`))));
  } },
  thread: { right: 'read', label: 'Opened a conversation', async run({ api, input }) {
    const { id, messages = [] } = await api.get(withQuery(`${MAIL}/threads/${readKey(input.threadId, 'The conversation')}`, { format: 'full' }), { maxBytes: 8_000_000 });
    return { id, subject: messages[0] ? summary(messages[0]).subject : '', count: messages.length, messages: messages.slice(-MAX_LIST).map(complete) };
  } },
  draft: { right: 'write', label: 'Saved a draft', async run({ api, input }) {
    const { id, message } = await api.post(`${MAIL}/drafts`, { message: { raw: writeMail(readMail(input, { needsPeople: false })) } });
    return { id, messageId: message.id };
  } },
  send: { right: 'write', label: 'Sent an email', isOutside: true, async run({ api, input }) {
    const { id, threadId } = await api.post(`${MAIL}/messages/send`, { raw: writeMail(readMail(input)) });
    return { id, threadId };
  } },
  /** Who an answer would go to, to show it before it is sent. */
  prepareReply: { right: 'read', label: 'Prepared an answer', run: async ({ api, account, input }) => { const { mail: { to, cc, subject } } = await answerTo(api, account, { ...input, text: input.text || '-' }); return { to, cc, subject }; } },
  reply: { right: 'write', alsoNeeds: 'read', label: 'Answered an email', isOutside: true, async run({ api, account, input }) {
    const { mail, threadId } = await answerTo(api, account, input);
    const sent = await api.post(`${MAIL}/messages/send`, { raw: writeMail(mail), threadId });
    return { id: sent.id, threadId: sent.threadId, to: mail.to };
  } }
};

// ---------------------------------------------------------------------------
// Calendar and Meet
// ---------------------------------------------------------------------------
const SOURCE = 'teamsinc';
export const toEvent = (event) => ({
  id: event.id, title: event.summary || '(no title)', description: textOfHtml(event.description || ''), start: event.start?.dateTime || event.start?.date, end: event.end?.dateTime || event.end?.date, isAllDay: Boolean(event.start?.date), status: event.status, link: event.htmlLink,
  meetLink: event.hangoutLink || '', meetStatus: event.conferenceData?.createRequest?.status?.statusCode || (event.hangoutLink ? 'success' : ''), organiser: event.organizer?.email || '', isMine: Boolean(event.organizer?.self),
  people: (event.attendees || []).slice(0, 50).map(({ email, displayName, responseStatus }) => ({ email, name: displayName || '', answer: responseStatus })), meetingId: event.extendedProperties?.private?.[SOURCE] || null
});
const readMoment = (value, name) => { const date = new Date(typeof value === 'string' ? value : NaN); if (Number.isNaN(date.getTime())) throw httpError(400, `${name} is not a valid time.`); return date.toISOString(); };
function eventFrom(input, { isNew }) {
  const event = {};
  if (isNew || input.title !== undefined) event.summary = readText(input.title, 'The title', { max: 300, required: true });
  if (input.description !== undefined) event.description = readText(input.description, 'The description', { max: 8000 });
  if (isNew || input.start !== undefined || input.end !== undefined) {
    const [start, end] = [readMoment(input.start, 'The start'), readMoment(input.end, 'The end')];
    if (end <= start) throw httpError(400, 'The end has to be after the start.');
    Object.assign(event, { start: { dateTime: start, timeZone: input.timeZone || 'UTC' }, end: { dateTime: end, timeZone: input.timeZone || 'UTC' } });
  }
  if (input.people !== undefined) {
    const { list, wrong } = readAddresses(input.people);
    if (wrong) throw httpError(400, `"${wrong.slice(0, 80)}" is not an email address.`);
    if (list.length > 50) throw httpError(400, 'At most 50 people can be invited.');
    event.attendees = list.map((email) => ({ email }));
  }
  const minutes = readNumber(input.reminder, 'The reminder', { min: 0, max: 40_320, whole: true });
  if (minutes !== null) event.reminders = { useDefault: false, overrides: [{ method: 'popup', minutes }] };
  return event;
}
const calendarOf = (input) => `${CALENDAR}/calendars/${readKey(input.calendarId || 'primary', 'The calendar')}/events`;
/** Google writes to the invited people only when there are some. */
const tellPeople = (event) => (event?.attendees?.length ? 'all' : 'none');

export const calendar = {
  calendars: { right: 'read', label: 'Looked at the calendars', run: async ({ api }) => ((await api.get(`${CALENDAR}/users/me/calendarList?maxResults=100`)).items || []).map(({ id, summary: name, primary, accessRole }) => ({ id, name, isPrimary: Boolean(primary), canChange: accessRole === 'owner' })) },
  events: { right: 'read', label: 'Looked at events', async run({ api, input }) {
    const from = input.from ? readMoment(input.from, 'The start') : new Date().toISOString();
    const to = input.to ? readMoment(input.to, 'The end') : new Date(new Date(from).getTime() + 14 * 86_400_000).toISOString();
    const { items = [] } = await api.get(withQuery(calendarOf(input), { timeMin: from, timeMax: to, q: readText(input.search, 'The search', { max: 200 }), singleEvents: true, orderBy: 'startTime', maxResults: 100 }), { maxBytes: 4_000_000 });
    return items.filter(({ status }) => status !== 'cancelled').map(toEvent);
  } },
  event: { right: 'read', orRight: 'write', label: 'Opened an event', run: async ({ api, input }) => toEvent(await api.get(`${calendarOf(input)}/${readKey(input.eventId, 'The event')}`)) },
  createEvent: { right: 'write', label: 'Created an event', isOutside: true, async run({ api, input }) {
    const event = eventFrom(input, { isNew: true });
    if (input.id) event.id = input.id;
    if (input.meetingId) event.extendedProperties = { private: { [SOURCE]: input.meetingId } };
    if (input.withMeet) event.conferenceData = { createRequest: { requestId: input.id || crypto.randomUUID(), conferenceSolutionKey: { type: 'hangoutsMeet' } } };
    return toEvent(await api.post(withQuery(calendarOf(input), { sendUpdates: tellPeople(event), ...(input.withMeet && { conferenceDataVersion: 1 }) }), event));
  } },
  updateEvent: { right: 'write', label: 'Changed an event', isOutside: true, async run({ api, input }) {
    const event = eventFrom(input, { isNew: false });
    if (input.isRestored) event.status = 'confirmed';
    if (input.meetingId) event.extendedProperties = { private: { [SOURCE]: input.meetingId } };
    return toEvent(await api.patch(withQuery(`${calendarOf(input)}/${readKey(input.eventId, 'The event')}`, { sendUpdates: input.isQuiet ? 'none' : 'all' }), event));
  } },
  cancelEvent: { right: 'write', label: 'Cancelled an event', isOutside: true, async run({ api, input }) {
    await api.delete(withQuery(`${calendarOf(input)}/${readKey(input.eventId, 'The event')}`, { sendUpdates: input.isQuiet ? 'none' : 'all' }));
    return { isCancelled: true };
  } }
};

// ---------------------------------------------------------------------------
// Drive
// ---------------------------------------------------------------------------
const DOCUMENT = 'application/vnd.google-apps.document';
const READABLE = [DOCUMENT, 'text/plain', 'text/markdown', 'text/x-markdown', 'text/csv'];
const FILE_FIELDS = 'id,name,mimeType,size,modifiedTime,webViewLink,owners(displayName),description';
const toFile = (file) => ({ id: file.id, name: file.name, type: file.mimeType, size: Number(file.size) || null, changedAt: file.modifiedTime, link: file.webViewLink, owner: file.owners?.[0]?.displayName || '', description: file.description || '', canImport: READABLE.includes(file.mimeType) });

export const drive = {
  search: { right: 'read', label: 'Searched files', async run({ api, input }) {
    const text = readText(input.query, 'The search', { max: 200 }).replace(/[\\']/g, '\\$&');
    const { files = [] } = await api.get(withQuery(`${DRIVE}/files`, { q: `trashed = false and mimeType != 'application/vnd.google-apps.folder'${text ? ` and (name contains '${text}' or fullText contains '${text}')` : ''}`, pageSize: 25, fields: `files(${FILE_FIELDS})`, ...(!text && { orderBy: 'modifiedTime desc' }) }));
    return files.map(toFile);
  } },
  file: { right: 'read', label: 'Looked at a file', run: async ({ api, input }) => toFile(await api.get(withQuery(`${DRIVE}/files/${readKey(input.fileId, 'The file')}`, { fields: FILE_FIELDS }))) },
  read: { right: 'read', label: 'Read a file', async run({ api, input }) {
    const id = readKey(input.fileId, 'The file');
    const file = toFile(await api.get(withQuery(`${DRIVE}/files/${id}`, { fields: FILE_FIELDS })));
    if (!file.canImport) throw httpError(400, 'Only Google documents and text files can be read.');
    const text = await api.text(file.type === DOCUMENT ? withQuery(`${DRIVE}/files/${id}/export`, { mimeType: 'text/markdown' }) : `${DRIVE}/files/${id}?alt=media`);
    // Pictures come inside the text and would fill the whole article.
    return { ...file, text: text.replace(/^\uFEFF/, '').replace(/!\[[^\]]*\]\[[^\]]*\]|^\[[^\]]+\]:\s*<?data:[^\n]*$/gm, '').replace(/\r\n/g, '\n').trim() };
  } }
};
