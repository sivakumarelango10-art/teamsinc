import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ExternalLink, Loader2 } from 'lucide-react';
import { aiKeysApi } from '../../api/aiKeysApi';
import { MODES } from '../../utils/aiKeys';
import { describeError } from '../../utils/notices';
import { Field, FIELD, FormDialog } from '../common/FormDialog';

const MIN_KEY_LENGTH = 16;

/** The models a key can use, asked from the provider. */
function useModels() {
  const [state, setState] = useState({ models: null, isLoading: false, error: '' });
  const latest = useRef(0);
  const load = useCallback(async (source) => {
    const request = ++latest.current;
    setState({ models: null, isLoading: true, error: '' });
    try {
      const models = await aiKeysApi.getModels(source);
      if (request === latest.current) setState({ models, isLoading: false, error: '' });
    } catch (err) {
      if (request === latest.current) setState({ models: null, isLoading: false, error: describeError(err, 'The models could not be loaded.') });
    }
  }, []);
  const reset = useCallback(() => {
    latest.current += 1;
    setState({ models: null, isLoading: false, error: '' });
  }, []);
  return { ...state, load, reset };
}

/** Adds a key, or changes `saved`. `onSave(values)` may throw; `values` holds only what was changed. */
export const AiKeyDialog = ({ providers, saved, onSave, onClose }) => {
  const [providerId, setProviderId] = useState(saved?.provider || providers[0].id);
  const [key, setKey] = useState('');
  const [label, setLabel] = useState(saved?.label || '');
  const [model, setModel] = useState(saved?.model || providers[0].defaultModel.id);
  const [mode, setMode] = useState(saved?.mode || 'normal');
  const { models, isLoading, error, load, reset } = useModels();
  const provider = providers.find(({ id }) => id === providerId);
  const typedKey = key.trim();

  const savedId = saved?.id;
  useEffect(() => { if (savedId) load({ keyId: savedId }); }, [savedId, load]);

  const chooseProvider = (id) => {
    setProviderId(id);
    setModel(providers.find((candidate) => candidate.id === id).defaultModel.id);
    setKey('');
    reset();
  };
  const loadForTypedKey = () => {
    if (typedKey.length >= MIN_KEY_LENGTH) load(saved ? { keyId: saved.id, key: typedKey } : { provider: providerId, key: typedKey });
  };

  // Until the list is there: the model in use, or the one the app starts with.
  const known = saved?.model === model ? { id: model, label: model, modes: saved.modes } : provider.defaultModel;
  const options = models?.some(({ id }) => id === model) ? models : [known, ...(models || [])];
  const { modes } = options.find(({ id }) => id === model);
  const usedMode = modes.includes(mode) ? mode : 'normal';

  const submit = () => {
    const values = { key: typedKey || undefined, label: label.trim() || undefined, model, mode: usedMode };
    if (!saved) return onSave({ provider: providerId, ...values });
    return onSave({ ...values, model: model === saved.model ? undefined : model, mode: usedMode === saved.mode ? undefined : usedMode });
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
          type="password" value={key} onChange={(e) => setKey(e.target.value)} onBlur={loadForTypedKey} className={FIELD} data-autofocus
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
      <div className="space-y-1.5">
        <Field label="Model">
          <select value={model} onChange={(e) => setModel(e.target.value)} className={FIELD}>
            {options.map(({ id, label: name }) => <option key={id} value={id}>{name}</option>)}
          </select>
        </Field>
        <p role="status" className="flex items-center gap-1.5 text-[11px] text-neutral-400">
          {isLoading && <><Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> Asking {provider.name} which models your key can use</>}
          {models && `${models.length} models, as ${provider.name} lists them right now.`}
          {!isLoading && !models && !error && 'Enter your key to see every model it can use.'}
          {error && <span className="text-red-300">{error}</span>}
        </p>
      </div>
      {modes.length > 1 ? (
        <fieldset>
          <legend className="text-xs font-semibold text-neutral-300">Effort</legend>
          <div className="mt-1.5 grid grid-cols-3 gap-2">
            {MODES.map(({ value, label: name, hint }) => (
              <label key={value} className={`cursor-pointer rounded-xl border p-2.5 transition focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-white ${usedMode === value ? 'border-white' : 'border-neutral-800 hover:border-neutral-600'}`}>
                <input type="radio" name="mode" value={value} checked={usedMode === value} onChange={() => setMode(value)} className="sr-only" />
                <span className="block text-xs font-semibold text-white">{name}</span>
                <span className="mt-0.5 block text-[11px] leading-snug text-neutral-400">{hint}</span>
              </label>
            ))}
          </div>
        </fieldset>
      ) : <p className="text-xs text-neutral-400">This model has no setting for how long it thinks.</p>}
      <p className="text-xs leading-relaxed text-neutral-400">
        A short test request checks a new key or model first. The key is stored encrypted, used only for you and never shown again. Your AI questions, with the workspace details they need, then go to {provider.name} under your account.
      </p>
    </FormDialog>
  );
};
