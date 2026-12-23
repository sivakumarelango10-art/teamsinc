import React, { useCallback, useEffect, useState } from 'react';
import { Settings, SlidersHorizontal } from 'lucide-react';
import { Link } from 'react-router-dom';
import { aiKeysApi } from '../../api/aiKeysApi';
import { describeError, showError } from '../../utils/notices';
import { AiKeyDialog } from '../settings/AiKeyDialog';
import { WorkspaceModelDialog } from './WorkspaceModelDialog';

const ICON_BUTTON = 'shrink-0 rounded-lg border border-neutral-800 p-2 text-neutral-300 transition hover:bg-neutral-900 hover:text-white disabled:opacity-50';

/**
 * Switches the AI that answers: another key, provider, model or effort. The choice is the same in every AI feature and
 * is remembered. `hasWorkspace` says whether the shared AI answers this person here.
 */
export const AiPicker = ({ settings, onChange, disabled, hasWorkspace }) => {
  const [isSaving, setIsSaving] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const { workspace, preferred, fallback, providers } = settings;
  const usable = settings.keys.filter(({ isEnabled }) => isEnabled);
  // Someone without access to the workspace AI here is answered by their first key.
  const current = preferred === 'workspace' && !hasWorkspace ? usable[0]?.id : preferred;
  const saved = usable.find(({ id }) => id === current);
  const canEdit = Boolean(saved) || (current === 'workspace' && workspace.canChoose);

  const choose = async (id) => {
    setIsSaving(true);
    try {
      onChange(await aiKeysApi.choose({ preferred: id, fallback }));
    } catch (err) {
      showError(err, 'The AI could not be changed.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="flex items-center gap-2">
      <select value={current} onChange={(e) => choose(e.target.value)} disabled={disabled || isSaving} aria-label="AI that answers" className="min-w-0 flex-1 truncate rounded-lg border border-neutral-800 bg-neutral-900 px-2.5 py-2 text-xs text-white outline-none transition focus:border-white disabled:opacity-60">
        {hasWorkspace && <option value="workspace">Workspace AI: {workspace.model || 'automatic'}</option>}
        {usable.map(({ id, label, model }) => <option key={id} value={id}>{label}: {model}</option>)}
      </select>
      {canEdit && (
        <button type="button" onClick={() => setIsEditing(true)} disabled={disabled || isSaving} aria-label="Change model or effort" title="Change model or effort" className={ICON_BUTTON}>
          <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
      <Link to="/settings#ai-keys" aria-label="AI settings and usage" title="AI settings and usage" className={ICON_BUTTON}><Settings className="h-4 w-4" aria-hidden="true" /></Link>
      {isEditing && (saved ? <AiKeyDialog providers={providers} saved={saved} onSave={async (values) => onChange(await aiKeysApi.change(saved.id, values))} onClose={() => setIsEditing(false)} />
        : <WorkspaceModelDialog workspace={workspace} onSave={async (choice) => onChange(await aiKeysApi.choose({ preferred, fallback, ...choice }))} onClose={() => setIsEditing(false)} />)}
    </div>
  );
};

/** The same for a feature that has not loaded the AI settings itself. Outside the Copilot, everybody can use the workspace AI. */
export const AiChoice = ({ disabled }) => {
  const [settings, setSettings] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    setError('');
    try {
      setSettings(await aiKeysApi.get());
    } catch (err) {
      setError(describeError(err, 'Your AI settings could not be loaded.'));
    }
  }, []);
  useEffect(() => { load(); }, [load]);
  if (error) return <p role="alert" className="text-xs text-red-300">{error} <button type="button" onClick={load} className="font-semibold text-white underline underline-offset-4">Try again</button></p>;
  if (!settings) return <p role="status" className="py-2 text-xs text-neutral-400">Loading your AI settings</p>;
  return <AiPicker settings={settings} onChange={setSettings} disabled={disabled} hasWorkspace={settings.workspace.isReady} />;
};
