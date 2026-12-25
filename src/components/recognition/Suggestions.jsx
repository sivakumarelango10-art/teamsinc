import React, { useCallback, useState } from 'react';
import { Lightbulb, MessageSquare, ThumbsUp, Trash2 } from 'lucide-react';
import { recognitionApi } from '../../api/recognitionApi';
import { useAuth } from '../../hooks/useAuth';
import { useLoaded } from '../../hooks/useLoaded';
import { today } from '../../utils/calendarDays';
import { showError, showNotice } from '../../utils/notices';
import ConfirmModal from '../common/ConfirmModal';
import { CheckField, FIELD, Field, FormDialog } from '../common/FormDialog';
import { ActionButton, Ago, Chip, Loaded, Nothing, Panel, Person, QUIET, Select } from '../workspace/ui';

const STATUS = { NEW: ['New', 'quiet'], DISCUSSING: ['In discussion', 'info'], PLANNED: ['Planned', 'warn'], DONE: ['Done', 'good'], DECLINED: ['Not now', 'quiet'] };
const STATUS_OPTIONS = Object.entries(STATUS).map(([key, [name]]) => [key, name]);
export const showMonth = (month) => new Date(`${month}-01T12:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });

export const SuggestionDialog = ({ onSaved, onClose }) => {
  const [values, setValues] = useState({ body: '', audience: 'ALL', isAnonymous: false });
  return (
    <FormDialog title="Make a suggestion" submitLabel="Send suggestion" failure="The suggestion could not be sent." canSubmit={values.body.trim().length > 4} onClose={onClose}
      onSubmit={async () => { await recognitionApi.addSuggestion(values); if (values.isAnonymous) showNotice('Sent. It appears within a day.'); await onSaved(); }}>
      <Field label="What should be better, and how?"><textarea data-autofocus required rows={6} maxLength={3000} value={values.body} onChange={(e) => setValues({ ...values, body: e.target.value })} className={FIELD} /></Field>
      <Field label="Who can read it"><select value={values.audience} onChange={(e) => setValues({ ...values, audience: e.target.value })} className={FIELD}><option value="ALL">Everybody</option><option value="LEADERS">Only the Founder, Admins and Founding Advisors</option></select></Field>
      <CheckField label="Send without my name" checked={values.isAnonymous} onChange={(isAnonymous) => setValues({ ...values, isAnonymous })} hint="TeamSinc does not store who wrote it or when, only the month. It appears some hours later, within a day. You cannot change it afterwards. What you write can still show who you are, so leave out details that only you know." />
    </FormDialog>
  );
};
const AnswerDialog = ({ suggestion, onSaved, onClose }) => {
  const [values, setValues] = useState({ status: suggestion.status, reply: suggestion.reply });
  return (
    <FormDialog title="Answer this suggestion" submitLabel="Save answer" failure="The answer could not be saved." onSubmit={async () => { await recognitionApi.answer(suggestion.id, values); await onSaved(); }} onClose={onClose}>
      <Field label="Status"><select data-autofocus value={values.status} onChange={(e) => setValues({ ...values, status: e.target.value })} className={FIELD}>{STATUS_OPTIONS.map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></Field>
      <Field label="Answer" optional><textarea rows={4} maxLength={2000} value={values.reply} onChange={(e) => setValues({ ...values, reply: e.target.value })} className={FIELD} /></Field>
    </FormDialog>
  );
};

const Discussion = ({ suggestion, onChanged }) => {
  const [text, setText] = useState('');
  const [isSending, setIsSending] = useState(false);
  return (
    <div className="space-y-3 rounded-xl border border-neutral-800 p-3 text-xs">
      {suggestion.comments.map((comment) => <div key={comment.id} className="space-y-1"><p className="flex flex-wrap items-center gap-2 text-neutral-400"><Person person={comment.author} fallback="Former member" /><Ago at={comment.at} /></p><p className="whitespace-pre-wrap break-words leading-relaxed text-neutral-200">{comment.body}</p></div>)}
      {suggestion.isAnonymous && <p className="text-neutral-400">The author stays unknown. A comment here shows your name.</p>}
      <form className="flex gap-2" onSubmit={async (event) => { event.preventDefault(); if (isSending) return; setIsSending(true); try { await recognitionApi.comment(suggestion.id, text); setText(''); await onChanged(); } catch (err) { showError(err, 'The comment could not be saved.'); } finally { setIsSending(false); } }}>
        <input value={text} maxLength={2000} onChange={(e) => setText(e.target.value)} aria-label="Comment" placeholder="Write a comment" className={`${FIELD} text-xs`} /><button type="submit" disabled={isSending || !text.trim()} className={QUIET}>Send</button>
      </form>
    </div>
  );
};

/** Suggestions by month. The team talks about them here and in its monthly discussion. */
export const Suggestions = () => {
  const { profile, isFounder, isAdmin, isFoundingAdvisor } = useAuth();
  const [month, setMonth] = useState('');
  const [status, setStatus] = useState('');
  const [openId, setOpenId] = useState('');
  const [dialog, setDialog] = useState(null);
  const load = useCallback(() => recognitionApi.getSuggestions({ month, status }), [month, status]);
  const state = useLoaded(load, { tables: ['suggestions', 'suggestion_comments'], failure: 'The suggestions could not be loaded.' });
  const suggestions = state.data || [];
  const months = Array.from({ length: 12 }, (_, index) => { const day = new Date(`${today().slice(0, 7)}-15T12:00:00`); day.setMonth(day.getMonth() - index); return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}`; });
  const isLeader = isFounder || isAdmin || isFoundingAdvisor;
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Select label="Month" value={month} onChange={setMonth} options={[['', 'Every month'], ...months.map((value) => [value, showMonth(value)])]} />
        <Select label="Status" value={status} onChange={setStatus} options={[['', 'Every status'], ...STATUS_OPTIONS]} />
      </div>
      <Loaded {...state} isEmpty={!suggestions.length} empty={<Nothing icon={Lightbulb} title="No suggestions yet">Write down what slows you down and how it could be better.</Nothing>}>
        <Panel><ul className="divide-y divide-neutral-800">
          {suggestions.map((item) => (
            <li key={item.id} className="space-y-2.5 px-4 py-4">
              <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-neutral-100">{item.body}</p>
              {item.reply && <div className="rounded-xl border border-neutral-800 p-3 text-xs leading-relaxed text-neutral-200"><p className="mb-1 flex items-center gap-2 text-neutral-400">Answer by <Person person={item.replyBy} fallback="the leadership" /></p><p className="whitespace-pre-wrap break-words">{item.reply}</p></div>}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-neutral-400">
                <Chip tone={STATUS[item.status][1]}>{STATUS[item.status][0]}</Chip>{item.isAnonymous ? <span>Without a name</span> : <Person person={item.author} fallback="Former member" />}<span>{showMonth(item.month)}</span>{item.audience === 'LEADERS' && <Chip>Leadership only</Chip>}
                <span className="ml-auto flex flex-wrap items-center gap-3">
                  <ActionButton aria-pressed={item.hasMyVote} className={`flex items-center gap-1 font-semibold hover:text-white ${item.hasMyVote ? 'text-sky-300' : ''}`} failure="Your vote could not be saved." onAction={async () => { await recognitionApi.vote(item.id, !item.hasMyVote); await state.reload(); }}><ThumbsUp className="h-3.5 w-3.5" /> {item.hasMyVote ? 'You agree' : 'I agree'}{item.votes > 0 && ` (${item.votes})`}</ActionButton>
                  <button type="button" aria-expanded={openId === item.id} className="flex items-center gap-1 font-semibold hover:text-white" onClick={() => setOpenId(openId === item.id ? '' : item.id)}><MessageSquare className="h-3.5 w-3.5" /> Discuss{item.comments.length > 0 && ` (${item.comments.length})`}</button>
                  {isLeader && <button type="button" className="font-semibold hover:text-white" onClick={() => setDialog({ type: 'answer', item })}>Answer</button>}
                  {(item.author?.id === profile?.id || isFounder || isAdmin) && <button type="button" aria-label="Remove this suggestion" className="hover:text-white" onClick={() => setDialog({ type: 'remove', item })}><Trash2 className="h-3.5 w-3.5" /></button>}
                </span>
              </div>
              {openId === item.id && <Discussion suggestion={item} onChanged={state.reload} />}
            </li>
          ))}
        </ul></Panel>
      </Loaded>
      {dialog?.type === 'answer' && <AnswerDialog suggestion={dialog.item} onSaved={state.reload} onClose={() => setDialog(null)} />}
      <ConfirmModal isOpen={dialog?.type === 'remove'} title="Remove this suggestion?" message="The suggestion and its comments are deleted. This cannot be undone." onCancel={() => setDialog(null)}
        onConfirm={async () => { try { await recognitionApi.removeSuggestion(dialog.item.id); await state.reload(); } catch (err) { showError(err, 'The suggestion could not be removed.'); } setDialog(null); }} />
    </>
  );
};
