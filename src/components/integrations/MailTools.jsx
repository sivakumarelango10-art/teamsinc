import React, { useCallback, useState } from 'react';
import { Mail, Paperclip, PenLine, Reply } from 'lucide-react';
import { integrationsApi } from '../../api/integrationsApi';
import { useLoaded } from '../../hooks/useLoaded';
import { formatFileSize } from '../../utils/fileSize';
import { readAddresses } from '../../utils/integrationCatalog';
import { showNotice } from '../../utils/notices';
import { CheckField, Field, FIELD, FormDialog } from '../common/FormDialog';
import { ActionButton, Loaded, Nothing, Panel, PRIMARY, QUIET, RecordDialog, SearchField, showTime } from '../workspace/ui';

const nameOf = (from) => from.replace(/\s*<[^>]*>\s*$/, '').replace(/^"|"$/g, '') || from;

/** Writes an email or an answer. It says who gets it, and the button sends it. */
const WriteDialog = ({ connection, replyTo, onClose }) => {
  const [values, setValues] = useState({ to: '', cc: '', subject: '', text: '' });
  const [all, setAll] = useState(false);
  const call = (operation, input) => integrationsApi.use('gmail', operation, input, connection.id);
  const load = useCallback(() => (replyTo ? integrationsApi.use('gmail', 'prepareReply', { messageId: replyTo.id, all }, connection.id) : Promise.resolve(null)), [replyTo, all, connection.id]);
  const target = useLoaded(load, { failure: 'The email could not be opened.' });
  const set = (key) => (e) => setValues((prev) => ({ ...prev, [key]: e.target.value }));
  const people = readAddresses(values.to).list;
  const send = async () => {
    await (replyTo ? call('reply', { messageId: replyTo.id, all, text: values.text }) : call('send', values));
    showNotice('The email was sent.');
  };
  const saveDraft = async () => { await call('draft', values); onClose(); };
  return (
    <FormDialog title={replyTo ? `Answer: ${replyTo.subject}` : 'Write an email'} submitLabel={replyTo ? 'Send the answer' : people.length > 1 ? `Send to ${people.length} addresses` : 'Send'} failure="The email could not be sent." canSubmit={Boolean(values.text.trim() && (replyTo ? target.data : values.to.trim() && values.subject.trim()))} onSubmit={send} onClose={onClose}>
      <p className="text-xs text-neutral-400">From {connection.account}</p>
      {replyTo ? <>
        <Loaded {...target} isEmpty={!target.data} empty={null}>{target.data && <p className="break-words text-xs text-neutral-200">To {target.data.to.join(', ')}{target.data.cc.length > 0 && `, copy to ${target.data.cc.join(', ')}`}</p>}</Loaded>
        <CheckField label="Answer everybody in this email" checked={all} onChange={setAll} />
      </> : <>
        <Field label="To"><input data-autofocus value={values.to} onChange={set('to')} placeholder="name@example.com, name@example.com" className={FIELD} /></Field>
        <Field label="Copy to" optional><input value={values.cc} onChange={set('cc')} className={FIELD} /></Field>
        <Field label="Subject"><input maxLength={300} value={values.subject} onChange={set('subject')} className={FIELD} /></Field>
      </>}
      <Field label="Text"><textarea rows={8} value={values.text} onChange={set('text')} className={FIELD} /></Field>
      {!replyTo && <ActionButton onAction={saveDraft} done="The draft is in your Gmail." failure="The draft could not be saved." disabled={!values.text.trim() && !values.subject.trim()} className={`${QUIET} w-full`}>Save as a draft in Gmail</ActionButton>}
    </FormDialog>
  );
};

const Conversation = ({ connection, threadId, canAnswer, onClose }) => {
  const load = useCallback(() => integrationsApi.use('gmail', 'thread', { threadId }, connection.id), [threadId, connection.id]);
  const state = useLoaded(load, { failure: 'The conversation could not be opened.' });
  const [isAnswering, setIsAnswering] = useState(false);
  const { subject, messages = [], count } = state.data || {};
  return (
    <RecordDialog wide title={subject || 'Conversation'} subtitle={count > 1 && `${count} emails${count > messages.length ? `, the newest ${messages.length} are shown` : ''}`} onClose={onClose} footer={canAnswer && messages.length > 0 && <button type="button" className={PRIMARY} onClick={() => setIsAnswering(true)}><Reply className="h-4 w-4" /> Answer</button>}>
      <Loaded {...state} isEmpty={!messages.length} empty={<p className="text-xs text-neutral-400">This conversation is empty.</p>}>
        <ol className="space-y-6">
          {messages.map((message) => (
            <li key={message.id} className="border-b border-neutral-800 pb-5 last:border-0 last:pb-0">
              <p className="break-words text-xs font-semibold text-white">{message.from}</p>
              <p className="mt-0.5 break-words text-[11px] text-neutral-400">To {message.to}{message.cc && `, copy to ${message.cc}`}, {showTime(message.at)}</p>
              <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-relaxed text-neutral-200">{message.text || 'This email has no text.'}</p>
              {message.files.length > 0 && <ul aria-label="Attached files" className="mt-3 flex flex-wrap gap-2">{message.files.map((file, index) => <li key={index} className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-neutral-800 px-2.5 py-1.5 text-[11px] text-neutral-300"><Paperclip className="h-3 w-3 shrink-0" aria-hidden="true" /><span className="truncate">{file.name}</span> <span className="shrink-0 text-neutral-400">{formatFileSize(file.size)}</span></li>)}</ul>}
            </li>
          ))}
        </ol>
      </Loaded>
      {isAnswering && <WriteDialog connection={connection} replyTo={{ id: messages.at(-1).id, subject }} onClose={() => setIsAnswering(false)} />}
    </RecordDialog>
  );
};

export const MailTools = ({ connection }) => {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [openId, setOpenId] = useState('');
  const [isWriting, setIsWriting] = useState(false);
  const canRead = connection.myRights.includes('read');
  const canWrite = connection.myRights.includes('write');
  const load = useCallback(() => (canRead ? integrationsApi.use('gmail', 'search', { query, limit: 20 }, connection.id) : Promise.resolve([])), [query, connection.id, canRead]);
  const list = useLoaded(load, { failure: 'The emails could not be loaded.' });
  const emails = list.data || [];
  return <>
    <form onSubmit={(e) => { e.preventDefault(); setQuery(search.trim()); }} className="flex flex-wrap gap-2">
      {canRead && <><SearchField label="Search like in Gmail, for example from:kim invoice" value={search} onChange={setSearch} /><button type="submit" className={QUIET}>Search</button></>}
      {canWrite && <button type="button" className={PRIMARY} onClick={() => setIsWriting(true)}><PenLine className="h-4 w-4" /> Write an email</button>}
    </form>
    {canRead && <Loaded {...list} isEmpty={!emails.length} empty={<Nothing icon={Mail} title={query ? 'No email fits this search' : 'This mailbox is empty'} />}>
      <Panel><ul className={`divide-y divide-neutral-800 ${list.loading ? 'opacity-60' : ''}`}>
        {emails.map((email) => (
          <li key={email.id} className="relative px-4 py-3.5 text-xs transition hover:bg-neutral-900/60">
            <div className="flex items-baseline justify-between gap-3"><span className={`min-w-0 truncate ${email.isUnread ? 'font-bold text-white' : 'text-neutral-300'}`}>{nameOf(email.from)}{email.isUnread && <span className="sr-only"> (not read)</span>}</span><time dateTime={email.at} className="shrink-0 text-[11px] text-neutral-400">{showTime(email.at)}</time></div>
            <button type="button" onClick={() => setOpenId(email.threadId)} className={`mt-1 block w-full truncate text-left text-sm after:absolute after:inset-0 hover:underline ${email.isUnread ? 'font-bold text-white' : 'font-medium text-neutral-100'}`}>{email.subject}</button>
            <p className="mt-1 truncate text-neutral-400">{email.snippet}</p>
          </li>
        ))}
      </ul></Panel>
    </Loaded>}
    {openId && <Conversation connection={connection} threadId={openId} canAnswer={canWrite} onClose={() => setOpenId('')} />}
    {isWriting && <WriteDialog connection={connection} onClose={() => setIsWriting(false)} />}
  </>;
};
