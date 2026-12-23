import React, { useState } from 'react';
import { Settings, SlidersHorizontal } from 'lucide-react';
import { Link } from 'react-router-dom';
import { aiKeysApi } from '../../api/aiKeysApi';
import { showError } from '../../utils/notices';
import { AiKeyDialog } from '../settings/AiKeyDialog';

const ICON_BUTTON = 'shrink-0 rounded-lg border border-neutral-800 p-2 text-neutral-300 transition hover:bg-neutral-900 hover:text-white disabled:opacity-50';

/** Switches the AI during a chat: another key, provider, model or effort. The choice is remembered for next time. */
export const CopilotAiPicker = ({ settings, onChange, disabled }) => {
  const [isSaving, setIsSaving] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const usable = settings.keys.filter(({ isEnabled }) => isEnabled);
  // Someone without access to the workspace AI here is answered by their first key.
  const current = settings.preferred === 'workspace' && !settings.workspace.inCopilot ? usable[0]?.id : settings.preferred;
  const saved = usable.find(({ id }) => id === current);

  const choose = async (preferred) => {
    setIsSaving(true);
    try {
      onChange(await aiKeysApi.choose({ preferred, fallback: settings.fallback }));
    } catch (err) {
      showError(err, 'The AI could not be changed.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="flex items-center gap-2 border-b border-neutral-800 px-4 py-2.5">
      <select value={current} onChange={(e) => choose(e.target.value)} disabled={disabled || isSaving} aria-label="AI that answers" className="min-w-0 flex-1 truncate rounded-lg border border-neutral-800 bg-neutral-900 px-2.5 py-2 text-xs text-white outline-none transition focus:border-white disabled:opacity-60">
        {settings.workspace.inCopilot && <option value="workspace">Workspace AI</option>}
        {usable.map(({ id, label, model }) => <option key={id} value={id}>{label}: {model}</option>)}
      </select>
      {saved && (
        <button type="button" onClick={() => setIsEditing(true)} disabled={disabled || isSaving} aria-label="Change model or effort" title="Change model or effort" className={ICON_BUTTON}>
          <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
      <Link to="/settings#ai-keys" aria-label="AI settings and usage" title="AI settings and usage" className={ICON_BUTTON}><Settings className="h-4 w-4" aria-hidden="true" /></Link>
      {isEditing && <AiKeyDialog providers={settings.providers} saved={saved} onSave={async (values) => onChange(await aiKeysApi.change(saved.id, values))} onClose={() => setIsEditing(false)} />}
    </div>
  );
};
