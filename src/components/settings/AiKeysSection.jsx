import React, { useCallback, useEffect, useState } from 'react';
import { formatDistanceToNow } from 'date-fns';
import { Loader2, Plus } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { aiKeysApi } from '../../api/aiKeysApi';
import { canUseCopilot, statusOf } from '../../utils/aiKeys';
import { modeLabel } from '../../utils/aiModels';
import { describeError, showError, showNotice } from '../../utils/notices';
import ConfirmModal from '../common/ConfirmModal';
import { WorkspaceModelDialog } from '../ai/WorkspaceModelDialog';
import { Field, FIELD } from '../common/FormDialog';
import { AiKeyDialog } from './AiKeyDialog';
import { AiUsage } from './AiUsage';

const WARNING = 'rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs leading-relaxed text-amber-300';
const BUTTON = 'rounded-xl border border-neutral-700 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-neutral-900 disabled:opacity-50';
const PRIMARY = 'flex items-center justify-center gap-2 rounded-xl bg-white px-3.5 py-2 text-xs font-bold text-black transition hover:bg-neutral-200 disabled:opacity-50';

/** What the provider said is left. Nothing is calculated here. */
const Limits = ({ quota, quotaAt, quotaNote }) => (quota ? (
  <p className="mt-1.5 text-xs leading-relaxed text-neutral-400">
    {quota.map(({ name, limit, remaining, resetsIn }) => `${name}: ${remaining.toLocaleString()} of ${limit.toLocaleString()} left${resetsIn ? ` (resets: ${resetsIn})` : ''}`).join(', ')}.
    {' '}Reported by the provider {formatDistanceToNow(new Date(quotaAt), { addSuffix: true })}.
  </p>
) : <p className="mt-1.5 text-xs leading-relaxed text-neutral-400">{quotaNote || 'The provider reported no limits for this key.'}</p>);

const KeyRow = ({ saved, provider, busy, onTest, onSwitch, onEdit, onRemove }) => {
  const [status, colours] = statusOf(saved);
  const { id, label, model, mode, modes, lastFour, isEnabled, info, isModelGone } = saved;
  return (
    <li className="flex flex-col gap-3 py-4 lg:flex-row lg:items-center lg:justify-between">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="break-words text-sm font-bold text-white">{label}</h3>
          <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${colours}`}>{status}</span>
        </div>
        <p className="mt-1 break-words text-xs text-neutral-300">
          {provider.name}, {model}{modes.length > 1 && `, ${modeLabel(mode).toLowerCase()} effort`}, key ending in <span className="font-mono">{lastFour}</span>
        </p>
        {isModelGone && <p className="mt-1.5 text-xs text-amber-300">{provider.name} no longer lists this model. Choose another one.</p>}
        {info?.expires && <p className="mt-1.5 text-xs text-amber-300">{provider.name} takes this model offline on {info.expires}.</p>}
        {info?.tools === false && <p className="mt-1.5 text-xs text-amber-300">This model cannot use tools, so the Copilot does not work with it.</p>}
        <Limits {...saved} quotaNote={provider.quotaNote} />
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        <button type="button" onClick={onTest} disabled={Boolean(busy)} aria-label={`Test ${label}`} className={`${BUTTON} flex items-center gap-2`}>
          {busy === id && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />} Test
        </button>
        <button type="button" onClick={onEdit} disabled={Boolean(busy)} aria-label={`Change ${label}`} className={BUTTON}>Change</button>
        <button type="button" onClick={onSwitch} disabled={Boolean(busy)} aria-label={`Switch ${label} ${isEnabled ? 'off' : 'on'}`} className={BUTTON}>Switch {isEnabled ? 'off' : 'on'}</button>
        <button type="button" onClick={onRemove} disabled={Boolean(busy)} aria-label={`Remove ${label}`} className={BUTTON}>Remove</button>
      </div>
    </li>
  );
};

export const AiKeysSection = () => {
  const [settings, setSettings] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(null); // the id of a key, or 'choice'
  const [editing, setEditing] = useState(null); // a key, 'new' or 'workspace'
  const [removing, setRemoving] = useState(null);
  const navigate = useNavigate();
  const { state } = useLocation();
  const copilotSetup = state?.copilotSetup; // the page from which the Copilot sent the person here
  const isFirstVisit = Boolean(copilotSetup);

  const load = useCallback(async () => {
    setError('');
    try {
      setSettings(await aiKeysApi.get());
    } catch (err) {
      setError(describeError(err, 'Your AI settings could not be loaded.'));
    }
  }, []);
  useEffect(() => { load(); }, [load]);
  const isLoaded = Boolean(settings);
  useEffect(() => { if (isFirstVisit && isLoaded) document.getElementById('ai-keys')?.scrollIntoView({ block: 'start' }); }, [isFirstVisit, isLoaded]);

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

  const test = async ({ id, label }) => {
    if (await run(id, () => aiKeysApi.test(id), 'The key could not be tested.')) showNotice(`${label} works.`, 'success');
    else await load(); // the failure changed the status
  };
  const remove = async () => {
    await run(removing.id, () => aiKeysApi.remove(removing.id), 'The key could not be removed.');
    setRemoving(null);
  };
  const choose = (change) => run('choice', () => aiKeysApi.choose({ preferred: settings.preferred, fallback: settings.fallback, ...change }), 'Your choice could not be saved.');

  const save = async (values) => {
    const next = editing === 'new' ? await aiKeysApi.add(values) : await aiKeysApi.change(editing.id, values);
    setSettings(next);
    const { label, status } = next.keys.find(({ id }) => id === (next.savedKey || editing.id));
    showNotice(status === 'limited' ? `${label} is saved, but its limit is reached right now.` : `${label} is saved.`, status === 'limited' ? 'info' : 'success');
    if (copilotSetup && canUseCopilot(next)) navigate(copilotSetup, { state: { openCopilot: true } });
  };

  const usable = settings?.keys.filter(({ isEnabled }) => isEnabled) || [];

  return (
    <>
      <section aria-labelledby="ai-keys" className="rounded-2xl border border-neutral-800 bg-neutral-950 p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="ai-keys" className="scroll-mt-24 text-lg font-bold text-white">AI providers</h2>
          {settings?.available && <button type="button" onClick={() => setEditing('new')} className={PRIMARY}><Plus className="h-3.5 w-3.5" aria-hidden="true" /> Add key</button>}
        </div>
        <p className="mt-1 text-xs leading-relaxed text-neutral-400">
          With your own keys, AI answers use your accounts and their limits. Nobody else can use or see them.
          {settings && !settings.keys.length && (settings.workspace.inCopilot ? ' Without a key, the shared workspace AI answers.' : ' The Copilot needs a key of your own. Resume reading and bug routing also work with the shared workspace AI.')}
        </p>

        {copilotSetup && settings && !canUseCopilot(settings) && (
          <ol className="mt-4 list-inside list-decimal space-y-1 rounded-xl border border-neutral-700 bg-neutral-900 p-4 text-xs leading-relaxed text-neutral-200">
            <li>Choose Add key and pick a provider. Google Gemini and Groq have free plans.</li>
            <li>Create a key on the page of the provider and paste it.</li>
            <li>It is tested and saved, and the Copilot opens again.</li>
          </ol>
        )}
        {error && <p role="alert" className="mt-4 text-xs text-red-300">{error} <button type="button" onClick={load} className="font-semibold text-white underline underline-offset-4">Try again</button></p>}
        {!settings && !error && <p role="status" className="mt-5 flex items-center gap-2 text-xs text-neutral-400"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Loading your AI settings</p>}

        {settings && (
          <>
            {!settings.available && <p className={`mt-4 ${WARNING}`}>Personal keys are not set up on the server yet. An administrator has to add AI_KEYS_SECRET.</p>}
            <ul className="mt-3 divide-y divide-neutral-800">
              {settings.keys.map((saved) => (
                <KeyRow
                  key={saved.id} saved={saved} provider={settings.providers.find(({ id }) => id === saved.provider)} busy={busy}
                  onTest={() => test(saved)} onEdit={() => setEditing(saved)} onRemove={() => setRemoving(saved)}
                  onSwitch={() => run(saved.id, () => aiKeysApi.change(saved.id, { isEnabled: !saved.isEnabled }), 'The key could not be changed.')}
                />
              ))}
            </ul>
            {settings.workspace.canChoose && (
              <div className="flex flex-col gap-3 border-t border-neutral-800 py-4 lg:flex-row lg:items-center lg:justify-between">
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-white">Workspace AI</h3>
                  <p className="mt-1 break-words text-xs text-neutral-300">Google Gemini, {settings.workspace.model ? `${settings.workspace.model}${settings.workspace.modes.length > 1 ? `, ${modeLabel(settings.workspace.mode).toLowerCase()} effort` : ''}` : 'model chosen automatically'}</p>
                </div>
                <button type="button" onClick={() => setEditing('workspace')} disabled={Boolean(busy)} className={`${BUTTON} self-start`}>Choose model</button>
              </div>
            )}
            {settings.keys.length > 0 && (
              <div className="grid gap-4 border-t border-neutral-800 pt-5 sm:grid-cols-2">
                <Field label="Answers first">
                  <select value={settings.preferred} onChange={(e) => choose({ preferred: e.target.value })} disabled={Boolean(busy)} className={FIELD}>
                    {usable.map(({ id, label, model }) => <option key={id} value={id}>{label}: {model}</option>)}
                    <option value="workspace">Workspace AI</option>
                  </select>
                </Field>
                <Field label="If that fails">
                  <select value={settings.fallback} onChange={(e) => choose({ fallback: e.target.value })} disabled={Boolean(busy)} className={FIELD}>
                    <option value="all">Use my other keys, then the workspace AI</option>
                    <option value="keys">Use only my other keys</option>
                    <option value="workspace">Use only the workspace AI</option>
                    <option value="none">Show me the error</option>
                  </select>
                </Field>
              </div>
            )}
          </>
        )}
      </section>
      <AiUsage />

      {editing === 'workspace' && <WorkspaceModelDialog workspace={settings.workspace} onSave={async (choice) => setSettings(await aiKeysApi.choose({ preferred: settings.preferred, fallback: settings.fallback, ...choice }))} onClose={() => setEditing(null)} />}
      {editing && editing !== 'workspace' && <AiKeyDialog providers={settings.providers} saved={editing === 'new' ? null : editing} onSave={save} onClose={() => setEditing(null)} />}
      <ConfirmModal
        isOpen={Boolean(removing)}
        title={`Remove ${removing?.label}?`}
        message="It is deleted from TeamSinc. To make it unusable everywhere, delete it at the provider too."
        confirmText="Remove"
        onConfirm={remove}
        onCancel={() => setRemoving(null)}
        loading={Boolean(busy)}
      />
    </>
  );
};
