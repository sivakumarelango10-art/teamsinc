import React, { useCallback, useState } from 'react';
import { integrationsApi } from '../../api/integrationsApi';
import { useLoaded } from '../../hooks/useLoaded';
import { SCOPES, SERVICES } from '../../utils/integrationCatalog';
import { CheckField, FormDialog } from '../common/FormDialog';
import { Facts, Loaded, showTime } from '../workspace/ui';

const Repositories = ({ connection, value, onChange }) => {
  const load = useCallback(() => integrationsApi.use('github', 'repositories', {}, connection.id), [connection.id]);
  const list = useLoaded(load, { failure: 'The repositories could not be loaded.' });
  // A watched repository that is not in the list any more can still be taken out.
  const names = [...new Set([...value, ...(list.data || []).map(({ name }) => name)])];
  return (
    <fieldset className="space-y-2">
      <legend className="mb-1.5 text-xs font-semibold text-neutral-300">Tell me when a workflow run fails in</legend>
      <Loaded {...list} isEmpty={!names.length} empty={<p className="text-xs text-neutral-400">This connection reaches no repository. Choose some in the settings of the GitHub App.</p>}>
        <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">{names.map((name) => <CheckField key={name} label={name} checked={value.includes(name)} onChange={(isOn) => onChange(isOn ? [...value, name] : value.filter((one) => one !== name))} />)}</div>
      </Loaded>
      <p className="text-[11px] text-neutral-400">At most 10 repositories. TeamSinc looks every ten minutes.</p>
    </fieldset>
  );
};

/** What the background work does with a connection, and what others may do through it. */
export const ConnectionSettings = ({ connection, onSaved, onConnectAgain, onClose }) => {
  const { provider, scope, settings, isMine } = connection;
  const { name, rights: offered } = SERVICES[provider];
  const [syncMeetings, setSyncMeetings] = useState(settings.syncMeetings === true);
  const [watched, setWatched] = useState(settings.watchRepositories || []);
  const [sharedRights, setSharedRights] = useState(connection.sharedRights);
  const save = async () => {
    await integrationsApi.saveSettings(connection.id, {
      ...(scope !== 'PERSONAL' && { sharedRights }), ...(isMine && provider === 'calendar' && { syncMeetings }), ...(isMine && provider === 'github' && { watchRepositories: watched })
    });
    await onSaved();
  };
  return (
    <FormDialog title={`Configure ${name}`} submitLabel="Save" failure="The settings could not be saved." onSubmit={save} onClose={onClose}>
      <Facts items={[
        ['Account', connection.account], ['Kind of connection', scope === 'DEPARTMENT' ? `${SCOPES[scope]}: ${connection.department}` : SCOPES[scope]], ['TeamSinc may', connection.rights.map((right) => offered[right][0].toLowerCase()).join(', ')],
        ['Connected since', showTime(connection.createdAt)], ['Last used', connection.lastUsedAt && showTime(connection.lastUsedAt)], ['Last synchronised', connection.lastSyncedAt && showTime(connection.lastSyncedAt)]
      ]} />
      {isMine && provider === 'calendar' && (connection.rights.includes('write')
        ? <CheckField label="Copy my TeamSinc meetings into this calendar" hint="New, changed and cancelled meetings follow within ten minutes. Changes in Google are not copied back." checked={syncMeetings} onChange={setSyncMeetings} />
        : <p className="text-xs text-neutral-400">To copy meetings into this calendar, connect it again with the right to change events.</p>)}
      {isMine && provider === 'github' && connection.status === 'ACTIVE' && <Repositories connection={connection} value={watched} onChange={setWatched} />}
      {scope !== 'PERSONAL' && (
        <fieldset className="space-y-2">
          <legend className="mb-1.5 text-xs font-semibold text-neutral-300">What the others may do with it</legend>
          {connection.rights.map((right) => <CheckField key={right} label={offered[right][0]} checked={sharedRights.includes(right)} onChange={(isOn) => setSharedRights((prev) => (isOn ? [...prev, right] : prev.filter((one) => one !== right)))} />)}
        </fieldset>
      )}
      {isMine && <button type="button" onClick={onConnectAgain} className="text-xs font-semibold text-white underline underline-offset-4">Change the rights or the account</button>}
    </FormDialog>
  );
};
