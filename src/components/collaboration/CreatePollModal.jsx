import React, { useState } from 'react';
import { collaborationApi } from '../../api/collaborationApi';
import { CheckField, Field, FIELD, FormDialog } from '../common/FormDialog';
import { filledIn, TextListField } from './TextListField';

/** `chat` is where the poll belongs: { channel } or { conversation_id } or { group_id }. */
const CreatePollModal = ({ chat, onClose, onCreated }) => {
  const [question, setQuestion] = useState('');
  const [description, setDescription] = useState('');
  const [options, setOptions] = useState(['', '']);
  const [settings, setSettings] = useState({ is_multiple_choice: false, is_anonymous: false, allow_vote_change: true });
  const [closesAt, setClosesAt] = useState('');
  const toggle = (name) => (checked) => setSettings((prev) => ({ ...prev, [name]: checked }));

  const create = async () => {
    const given = filledIn(options);
    if (new Set(given.map((option) => option.toLowerCase())).size !== given.length) throw new Error('Each option must be different.');
    onCreated(await collaborationApi.createPoll({
      ...chat,
      ...settings,
      question: question.trim(),
      description: description.trim(),
      options: given,
      closes_at: closesAt ? new Date(closesAt).toISOString() : null
    }));
  };

  return (
    <FormDialog title="Create a poll" submitLabel="Post poll" failure="The poll could not be created." canSubmit={Boolean(question.trim()) && filledIn(options).length >= 2} onSubmit={create} onClose={onClose}>
      <Field label="Question"><input data-autofocus required maxLength={300} value={question} onChange={(e) => setQuestion(e.target.value)} className={FIELD} /></Field>
      <Field label="Details" optional><textarea rows={2} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} className={`${FIELD} resize-none`} /></Field>
      <TextListField label="Options" itemLabel="Option" items={options} onChange={setOptions} min={2} max={10} />
      <CheckField label="Multiple answers" hint="People can choose more than one option." checked={settings.is_multiple_choice} onChange={toggle('is_multiple_choice')} />
      <CheckField label="Anonymous" hint="Nobody sees who voted for what." checked={settings.is_anonymous} onChange={toggle('is_anonymous')} />
      <CheckField label="Votes can be changed" hint="Until the poll closes." checked={settings.allow_vote_change} onChange={toggle('allow_vote_change')} />
      <Field label="Closes at" optional><input type="datetime-local" value={closesAt} onChange={(e) => setClosesAt(e.target.value)} className={FIELD} /></Field>
    </FormDialog>
  );
};

export default CreatePollModal;
