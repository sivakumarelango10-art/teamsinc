import React, { useEffect, useState } from 'react';
import { departmentsApi } from '../../api/departmentsApi';
import { integrationsApi } from '../../api/integrationsApi';
import { useAuth } from '../../hooks/useAuth';
import { SERVICES } from '../../utils/integrationCatalog';
import { showError } from '../../utils/notices';
import { CheckField, Field, FIELD, FormDialog } from '../common/FormDialog';

const toggled = (list, key, isOn) => (isOn ? [...list, key] : list.filter((one) => one !== key));

/** Chooses what TeamSinc may do and for whom, then goes to the sign-in page of the service. `current` is connected again. */
export const ConnectDialog = ({ service, current, isForOthers = false, onClose }) => {
  const { profile } = useAuth();
  const { name, rights: offered } = SERVICES[service];
  const [rights, setRights] = useState(current?.rights || ['read']);
  const [chosen, setScope] = useState(current?.scope || '');
  const [departmentId, setDepartmentId] = useState(current?.departmentId || '');
  const [sharedRights, setSharedRights] = useState(current?.sharedRights || []);
  const [departments, setDepartments] = useState([]);
  const leads = ['FOUNDER', 'ADMIN'].includes(profile.role);
  const scope = chosen || (!isForOthers ? 'PERSONAL' : leads ? 'WORKSPACE' : 'DEPARTMENT');
  useEffect(() => { departmentsApi.getDepartments().then(setDepartments).catch((err) => showError(err, 'The departments could not be loaded.')); }, []);
  const own = departments.filter(({ manager_id: managerId }) => leads || managerId === profile.id);
  const kinds = [...(isForOthers ? [] : [['PERSONAL', 'Personal: only I can use it']]), ...(own.length ? [['DEPARTMENT', 'Department: its people can use it']] : []), ...(leads ? [['WORKSPACE', 'Workspace: everybody can use it']] : [])];

  const go = async () => {
    window.location.assign(await integrationsApi.startSignIn({ provider: service, rights, scope, departmentId: scope === 'DEPARTMENT' ? departmentId : null, sharedRights: scope === 'PERSONAL' ? [] : sharedRights.filter((right) => rights.includes(right)) }));
    return false; // the page is left, so the button stays busy no longer than needed
  };
  return (
    <FormDialog title={`${current ? 'Connect again' : 'Connect'}: ${name}`} submitLabel={`Continue to ${service === 'github' ? 'GitHub' : 'Google'}`} failure="The sign-in could not be started." canSubmit={rights.length > 0 && (scope !== 'DEPARTMENT' || Boolean(departmentId))} onSubmit={go} onClose={onClose}>
      <fieldset className="space-y-2">
        <legend className="mb-1.5 text-xs font-semibold text-neutral-300">What TeamSinc may do</legend>
        {Object.entries(offered).map(([key, [label, hint]]) => <CheckField key={key} label={label} hint={hint} checked={rights.includes(key)} onChange={(isOn) => setRights((prev) => toggled(prev, key, isOn))} />)}
      </fieldset>
      {!current && kinds.length > 1 && <Field label="Who can use it"><select value={scope} onChange={(e) => setScope(e.target.value)} className={FIELD}>{kinds.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></Field>}
      {!current && scope === 'DEPARTMENT' && <Field label="Department"><select required value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} className={FIELD}><option value="">Choose a department</option>{own.map(({ id, name: label }) => <option key={id} value={id}>{label}</option>)}</select></Field>}
      {scope !== 'PERSONAL' && (
        <fieldset className="space-y-2">
          <legend className="mb-1.5 text-xs font-semibold text-neutral-300">What the others may do with your account</legend>
          {Object.entries(offered).filter(([key]) => rights.includes(key)).map(([key, [label]]) => <CheckField key={key} label={label} checked={sharedRights.includes(key)} onChange={(isOn) => setSharedRights((prev) => toggled(prev, key, isOn))} />)}
          <p className="text-[11px] leading-relaxed text-amber-300">The others work with this account and see what it can see. Use an account of the team, not your private one.</p>
        </fieldset>
      )}
      <p className="text-[11px] leading-relaxed text-neutral-400">You sign in at {service === 'github' ? 'GitHub' : 'Google'}. TeamSinc never sees your password, keeps the access encrypted on the server and removes it when you disconnect.</p>
    </FormDialog>
  );
};
