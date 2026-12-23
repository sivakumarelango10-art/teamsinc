import React, { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { aiKeysApi } from '../../api/aiKeysApi';
import { describeError, showError, showNotice } from '../../utils/notices';
import ConfirmModal from '../common/ConfirmModal';
import { Field, FIELD } from '../common/FormDialog';
import { AiKeyDialog } from './AiKeyDialog';

const GOOD = 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300';
const WARNING = 'border-amber-500/30 bg-amber-500/10 text-amber-300';
const BAD = 'border-red-500/30 bg-red-500/10 text-red-300';
const STATUS = {
  connected: ['Connected', GOOD], limited: ['Limit reached', WARNING], unavailable: ['Provider unavailable', WARNING],
  model: ['Model not available', WARNING], denied: ['Access refused', BAD], invalid: ['Key not accepted', BAD]
};
const NOT_CONNECTED = ['Not connected', 'border-neutral-700 text-neutral-400'];
const BUTTON = 'rounded-xl border border-neutral-700 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-neutral-900 disabled:opacity-50';

const modelLabel = ({ models, key }) => models.find(({ id }) => id === key.model)?.label || key.model;

const ProviderRow = ({ provider, available, busy, onTest, onEdit, onRemove }) => {
  const { name, key } = provider;
  const [label, colours] = key ? STATUS[key.status] : NOT_CONNECTED;
  return (
    <li className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-bold text-white">{name}</h3>
          <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${colours}`}>{label}</span>
        </div>
        {key && <p className="mt-1 break-words text-xs text-neutral-400">{modelLabel(provider)}, key ending in <span className="font-mono text-neutral-300">{key.lastFour}</span></p>}
      </div>
      <div className="flex shrink-0 gap-2">
        {key ? (
          <>
            <button type="button" onClick={onTest} disabled={Boolean(busy)} aria-label={`Test ${name}`} className={`${BUTTON} flex items-center gap-2`}>
              {busy === provider.id && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />} Test
            </button>
            <button type="button" onClick={onEdit} disabled={Boolean(busy)} aria-label={`Change ${name}`} className={BUTTON}>Change</button>
            <button type="button" onClick={onRemove} disabled={Boolean(busy)} aria-label={`Remove ${name}`} className={BUTTON}>Remove</button>
          </>
        ) : (
          <button type="button" onClick={onEdit} disabled={!available} aria-label={`Add ${name} key`} className={BUTTON}>Add key</button>
        )}
      </div>
    </li>
  );
};

export const AiKeysSection = () => {
  const [settings, setSettings] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(null); // the provider being tested or removed, or 'choice'
  const [editing, setEditing] = useState(null);
  const [removing, setRemoving] = useState(null);

  const load = useCallback(async () => {
    setError('');
    try {
      setSettings(await aiKeysApi.get());
    } catch (err) {
      setError(describeError(err, 'Your AI settings could not be loaded.'));
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const run = async (id, action, failure) => {
    setBusy(id);
    try {
      setSettings(await action());
      return true;
    } catch (err) {
      showError(err, failure);
      return false;
    } finally {
      setBusy(null);
    }
  };

  const test = async ({ id, name }) => {
    if (await run(id, () => aiKeysApi.test(id), 'The key could not be tested.')) showNotice(`${name} works.`, 'success');
    else await load(); // the failure changed the status
  };
  const remove = async () => {
    await run(removing.id, () => aiKeysApi.remove(removing.id), 'The key could not be removed.');
    setRemoving(null);
  };
  const choose = (change) => {
    const next = { preferred: settings.preferred, fallback: settings.fallback, ...change };
    if (next.preferred === next.fallback) next.fallback = 'workspace';
    run('choice', () => aiKeysApi.choose(next), 'Your choice could not be saved.');
  };

  const connected = settings?.providers.filter(({ key }) => key) || [];
  const providerOptions = (without) => connected.filter(({ id }) => id !== without)
    .map((provider) => <option key={provider.id} value={provider.id}>{provider.name}: {modelLabel(provider)}</option>);

  return (
    <section aria-labelledby="ai-keys" className="rounded-2xl border border-neutral-800 bg-neutral-950 p-5 sm:p-6">
      <h2 id="ai-keys" className="text-lg font-bold text-white">AI</h2>
      <p className="mt-1 text-xs leading-relaxed text-neutral-400">You can use the shared workspace AI without a key. With your own key, AI answers use your account and its limits. Nobody else can use or see your key.</p>

      {error && <p role="alert" className="mt-4 text-xs text-red-300">{error} <button type="button" onClick={load} className="font-semibold text-white underline underline-offset-4">Try again</button></p>}
      {!settings && !error && <p role="status" className="mt-5 flex items-center gap-2 text-xs text-neutral-400"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Loading your AI settings</p>}

      {settings && (
        <>
          {!settings.available && <p className={`mt-4 rounded-xl border p-3 text-xs ${WARNING}`}>Personal keys are not set up on the server yet. The workspace AI keeps working.</p>}
          <ul className="mt-3 divide-y divide-neutral-800">
            {settings.providers.map((provider) => (
              <ProviderRow
                key={provider.id} provider={provider} available={settings.available} busy={busy}
                onTest={() => test(provider)} onEdit={() => setEditing(provider)} onRemove={() => setRemoving(provider)}
              />
            ))}
          </ul>
          {connected.length > 0 && (
            <div className="grid gap-4 border-t border-neutral-800 pt-5 sm:grid-cols-2">
              <Field label="Answers first">
                <select value={settings.preferred} onChange={(e) => choose({ preferred: e.target.value })} disabled={Boolean(busy)} className={FIELD}>
                  <option value="workspace">Workspace AI</option>
                  {providerOptions()}
                </select>
              </Field>
              {settings.preferred !== 'workspace' && (
                <Field label="If that fails">
                  <select value={settings.fallback} onChange={(e) => choose({ fallback: e.target.value })} disabled={Boolean(busy)} className={FIELD}>
                    <option value="workspace">Workspace AI</option>
                    {providerOptions(settings.preferred)}
                    <option value="none">Show me the error</option>
                  </select>
                </Field>
              )}
            </div>
          )}
        </>
      )}

      {editing && (
        <AiKeyDialog
          provider={editing}
          onSave={async (input) => {
            const next = await aiKeysApi.save(editing.id, input);
            setSettings(next);
            const isLimited = next.providers.find(({ id }) => id === editing.id).key.status === 'limited';
            showNotice(isLimited ? `${editing.name} is saved, but its limit is reached right now.` : `${editing.name} is connected.`, isLimited ? 'info' : 'success');
          }}
          onClose={() => setEditing(null)}
        />
      )}
      <ConfirmModal
        isOpen={Boolean(removing)}
        title={`Remove your ${removing?.name} key?`}
        message="It is deleted from TeamSinc. To make it unusable everywhere, delete it at the provider too."
        confirmText="Remove"
        onConfirm={remove}
        onCancel={() => setRemoving(null)}
        loading={Boolean(busy)}
      />
    </section>
  );
};
