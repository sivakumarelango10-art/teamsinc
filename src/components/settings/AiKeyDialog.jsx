import React, { useMemo, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { EffortPicker, ModelPicker, useModels } from '../ai/ModelPicker';
import { Field, FIELD, FormDialog } from '../common/FormDialog';

const MIN_KEY_LENGTH = 16;

/** Adds a key, or changes `saved`. `onSave(values)` may throw; `values` holds only what was changed. */
export const AiKeyDialog = ({ providers, saved, onSave, onClose }) => {
  const [providerId, setProviderId] = useState(saved?.provider || providers[0].id);
  const [key, setKey] = useState('');
  const [label, setLabel] = useState(saved?.label || '');
  const [mode, setMode] = useState(saved?.mode || 'normal');
  const [checkedKey, setCheckedKey] = useState(''); // a complete typed key, whose own list of models is shown
  const provider = providers.find(({ id }) => id === providerId);
  const typedKey = key.trim();
  const current = useMemo(() => (saved ? { ...provider.defaultModel, id: saved.model, label: saved.model, tools: null, price: null, ...saved.info, modes: saved.modes } : provider.defaultModel), [saved, provider]);
  const [model, setModel] = useState(current);
  const savedId = saved?.id;
  const list = useModels(useMemo(() => (checkedKey ? { ...(savedId && { keyId: savedId }), provider: providerId, key: checkedKey } : savedId ? { keyId: savedId } : { provider: providerId }), [savedId, providerId, checkedKey]));

  const chooseProvider = (id) => {
    setProviderId(id);
    setModel(providers.find((candidate) => candidate.id === id).defaultModel);
    setKey('');
    setCheckedKey('');
  };
  const usedMode = model.modes.includes(mode) ? mode : 'normal';

  const submit = () => {
    const values = { key: typedKey || undefined, label: label.trim() || undefined, model: model.id, mode: usedMode };
    if (!saved) return onSave({ provider: providerId, ...values });
    return onSave({ ...values, model: model.id === saved.model ? undefined : model.id, mode: usedMode === saved.mode ? undefined : usedMode });
  };

  return (
    <FormDialog
      title={saved ? `Change ${saved.label}` : 'Add an AI key'}
      submitLabel={saved ? 'Save' : 'Test and add'}
      failure="The key could not be saved."
      canSubmit={Boolean(saved || typedKey)}
      onSubmit={submit}
      onClose={onClose}
    >
      {!saved && (
        <Field label="Provider">
          <select value={providerId} onChange={(e) => chooseProvider(e.target.value)} className={FIELD}>
            {providers.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
        </Field>
      )}
      <Field label={saved ? 'New API key' : 'API key'} optional={Boolean(saved)}>
        <input
          type="password" value={key} onChange={(e) => setKey(e.target.value)} onBlur={() => setCheckedKey(typedKey.length >= MIN_KEY_LENGTH ? typedKey : '')} className={FIELD} data-autofocus
          placeholder={saved ? `Keep the key ending in ${saved.lastFour}` : 'Paste your key'}
          autoComplete="off" autoCapitalize="none" spellCheck={false} data-1p-ignore data-lpignore="true" data-bwignore
        />
      </Field>
      <a href={provider.keyPage} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-xs font-semibold text-white underline underline-offset-4">
        Get a key from {provider.name} <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
      </a>
      <Field label="Name" optional>
        <input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={40} placeholder={`For example ${provider.name} (college account)`} className={FIELD} />
      </Field>
      <ModelPicker list={list} current={current} recommended={provider.defaultModel.id} providerName={provider.name} value={model.id} onChange={setModel} />
      <EffortPicker modes={model.modes} value={usedMode} onChange={setMode} />
      <p className="text-xs leading-relaxed text-neutral-400">
        A short test request checks a new key or model first. The key is stored encrypted, used only for you and never shown again. Your AI questions, with the workspace details they need, then go to {provider.name} under your account.
      </p>
    </FormDialog>
  );
};
