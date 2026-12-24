import React, { useCallback, useState } from 'react';
import { workspaceApi } from '../../api/workspaceApi';
import { useLoaded } from '../../hooks/useLoaded';
import { showNotice } from '../../utils/notices';
import { Field, FIELD } from '../common/FormDialog';
import { ActionButton, Loaded, PRIMARY } from '../workspace/ui';

const ZONES = Intl.supportedValuesOf('timeZone');

/** For the Founder and Admins: the day of the workspace and the names of the severities. */
export const WorkspaceSettings = () => {
  const load = useCallback(() => workspaceApi.getSettings(), []);
  const state = useLoaded(load, { failure: 'The workspace settings could not be loaded.' });
  const [changed, setChanged] = useState({});
  const { timezone, severityLabels = {} } = { ...state.data, ...changed };

  const save = async () => {
    await workspaceApi.saveSettings({ timezone, severityLabels });
    showNotice('The workspace settings were saved.', 'success');
    await state.reload();
    setChanged({});
  };

  return (
    <section className="rounded-2xl border border-neutral-800 bg-neutral-950 p-5 sm:p-6">
      <h2 className="text-lg font-bold text-white">Workspace</h2>
      <p className="mt-1 text-xs leading-relaxed text-neutral-400">For everybody. Only the Founder and Admins see this.</p>
      <div className="mt-5">
        <Loaded {...state} isEmpty={!state.data}>
          <div className="space-y-4">
            <Field label="Time zone">
              <select value={timezone || ''} onChange={(e) => setChanged((prev) => ({ ...prev, timezone: e.target.value }))} className={FIELD}>
                {[...new Set([timezone, ...ZONES])].filter(Boolean).map((zone) => <option key={zone} value={zone}>{zone.replaceAll('_', ' ')}</option>)}
              </select>
              <span className="block font-normal text-neutral-400">Decides when a day starts for deadlines, leave, timesheets and automations.</span>
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              {['P0', 'P1', 'P2', 'P3'].map((key) => (
                <Field key={key} label={`Name of severity ${key}`}>
                  <input value={severityLabels[key] || ''} maxLength={40} onChange={(e) => setChanged((prev) => ({ ...prev, severityLabels: { ...severityLabels, [key]: e.target.value } }))} className={FIELD} />
                </Field>
              ))}
            </div>
            <div className="flex justify-end"><ActionButton className={PRIMARY} onAction={save} failure="The workspace settings could not be saved." disabled={!Object.keys(changed).length}>Save</ActionButton></div>
          </div>
        </Loaded>
      </div>
    </section>
  );
};
