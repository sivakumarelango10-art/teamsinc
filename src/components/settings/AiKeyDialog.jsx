import React, { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { Field, FIELD, FormDialog } from '../common/FormDialog';

const OTHER = 'other';

/** Adds a key, or replaces it or its model. `onSave({ key, model })` may throw. */
export const AiKeyDialog = ({ provider, onSave, onClose }) => {
  const { name, keyPage, models, key: saved } = provider;
  const isKnown = !saved || models.some(({ id }) => id === saved.model);
  const [key, setKey] = useState('');
  const [choice, setChoice] = useState(isKnown ? saved?.model || models[0].id : OTHER);
  const [otherModel, setOtherModel] = useState(isKnown ? '' : saved.model);
  const model = choice === OTHER ? otherModel.trim() : choice;

  return (
    <FormDialog
      title={saved ? `Change ${name}` : `Add ${name}`}
      submitLabel={saved ? 'Test and save' : 'Test and add'}
      failure="The key could not be saved."
      canSubmit={Boolean(model && (saved || key.trim()))}
      onSubmit={() => onSave({ key: key.trim() || undefined, model })}
      onClose={onClose}
    >
      <Field label={saved ? 'New API key' : 'API key'} optional={Boolean(saved)}>
        <input
          type="password" value={key} onChange={(e) => setKey(e.target.value)} className={FIELD} data-autofocus
          placeholder={saved ? `Keep the key ending in ${saved.lastFour}` : 'Paste your key'}
          autoComplete="off" autoCapitalize="none" spellCheck={false} data-1p-ignore data-lpignore="true" data-bwignore
        />
      </Field>
      <a href={keyPage} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-xs font-semibold text-white underline underline-offset-4">
        Get a key from {name} <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
      </a>
      <Field label="Model">
        <select value={choice} onChange={(e) => setChoice(e.target.value)} className={FIELD}>
          {models.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
          <option value={OTHER}>Another model</option>
        </select>
      </Field>
      {choice === OTHER && (
        <Field label={`Model name as ${name} writes it`}>
          <input value={otherModel} onChange={(e) => setOtherModel(e.target.value)} placeholder={models[0].id} maxLength={100} autoCapitalize="none" spellCheck={false} className={FIELD} />
        </Field>
      )}
      <p className="text-xs leading-relaxed text-neutral-400">
        A short test request checks the key first. The key is stored encrypted, used only for you and never shown again. Your AI questions, with the workspace details they need, then go to {name} under your account.
      </p>
    </FormDialog>
  );
};
