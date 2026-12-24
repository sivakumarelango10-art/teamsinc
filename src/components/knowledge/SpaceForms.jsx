import React, { useEffect, useState } from 'react';
import { departmentsApi } from '../../api/departmentsApi';
import { knowledgeApi } from '../../api/knowledgeApi';
import { projectsApi } from '../../api/projectsApi';
import { usersApi } from '../../api/usersApi';
import { showError } from '../../utils/notices';
import MemberPicker from '../chat/MemberPicker';
import { CheckField, FIELD, Field, FormDialog } from '../common/FormDialog';
import { ACCESS_LABELS, folderTree } from './knowledgeText';

export const SpaceDialog = ({ space, onSaved, onClose }) => {
  const [values, setValues] = useState({ name: '', description: '', access: 'WORKSPACE', departmentId: '', projectId: '', needsApproval: false, reviewDays: '', ...space, ...(space && { reviewDays: space.reviewDays ?? '' }) });
  const [editors, setEditors] = useState(() => (space?.members || []).filter(({ canEdit }) => canEdit).map(({ profileId }) => profileId));
  const [readers, setReaders] = useState(() => (space?.members || []).filter(({ canEdit }) => !canEdit).map(({ profileId }) => profileId));
  const [lists, setLists] = useState({ people: [], departments: [], projects: [] });
  const set = (field, value) => setValues((prev) => ({ ...prev, [field]: value }));
  useEffect(() => {
    Promise.all([usersApi.getUsers(), departmentsApi.getDepartments(), projectsApi.getProjects()])
      .then(([people, departments, projects]) => setLists({ people: people.filter((person) => person.is_active !== false), departments, projects }))
      .catch((err) => showError(err, 'People, departments and projects could not be loaded.'));
  }, []);
  const save = async () => {
    const isRestricted = values.access === 'RESTRICTED';
    const members = [...editors.map((profileId) => ({ profileId, canEdit: true })), ...(isRestricted ? readers.filter((id) => !editors.includes(id)).map((profileId) => ({ profileId, canEdit: false })) : [])];
    const { id } = await knowledgeApi.saveSpace(space?.id, { ...values, members });
    await onSaved(id);
  };
  return (
    <FormDialog title={space ? 'Change this space' : 'New space'} submitLabel={space ? 'Save space' : 'Create space'} failure="The space could not be saved." canSubmit={values.name.trim().length > 1} onSubmit={save} onClose={onClose}>
      <Field label="Name"><input data-autofocus required minLength={2} maxLength={100} value={values.name} onChange={(e) => set('name', e.target.value)} className={FIELD} /></Field>
      <Field label="What belongs in it" optional><input maxLength={500} value={values.description} onChange={(e) => set('description', e.target.value)} className={FIELD} /></Field>
      <Field label="Who can read it"><select value={values.access} onChange={(e) => set('access', e.target.value)} className={FIELD}>{Object.entries(ACCESS_LABELS).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></Field>
      {values.access === 'DEPARTMENT' && <Field label="Department"><select required value={values.departmentId || ''} onChange={(e) => set('departmentId', e.target.value)} className={FIELD}><option value="">Choose</option>{lists.departments.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></Field>}
      {values.access === 'PROJECT' && <Field label="Project"><select required value={values.projectId || ''} onChange={(e) => set('projectId', e.target.value)} className={FIELD}><option value="">Choose</option>{lists.projects.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></Field>}
      {values.access === 'RESTRICTED' && <fieldset><legend className="mb-1.5 text-xs font-semibold text-neutral-300">Who can read it</legend><MemberPicker people={lists.people} selectedIds={readers} onChange={setReaders} /></fieldset>}
      <fieldset><legend className="mb-1.5 text-xs font-semibold text-neutral-300">Who can write in it</legend><MemberPicker people={lists.people} selectedIds={editors} onChange={setEditors} /></fieldset>
      <CheckField label="Articles need approval" hint="Somebody else checks a text before readers see it" checked={values.needsApproval} onChange={(value) => set('needsApproval', value)} />
      <Field label="Ask the owner to check an article again after so many days" optional><input type="number" min={7} max={1095} value={values.reviewDays} onChange={(e) => set('reviewDays', e.target.value)} className={FIELD} /></Field>
    </FormDialog>
  );
};

export const FolderDialog = ({ space, folder, onSaved, onClose }) => {
  const [name, setName] = useState(folder?.name || '');
  const [parentId, setParentId] = useState(folder?.parentId || '');
  return (
    <FormDialog title={folder ? 'Change this folder' : `New folder in ${space.name}`} submitLabel="Save folder" failure="The folder could not be saved." canSubmit={Boolean(name.trim())} onSubmit={async () => { await knowledgeApi.saveFolder(folder?.id, { spaceId: space.id, name, parentId }); await onSaved(); }} onClose={onClose}>
      <Field label="Name"><input data-autofocus required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} className={FIELD} /></Field>
      <Field label="Inside" optional><select value={parentId} onChange={(e) => setParentId(e.target.value)} className={FIELD}><option value="">The space itself</option>{folderTree(space.folders).filter(({ id }) => id !== folder?.id).map(({ id, path }) => <option key={id} value={id}>{path}</option>)}</select></Field>
    </FormDialog>
  );
};
