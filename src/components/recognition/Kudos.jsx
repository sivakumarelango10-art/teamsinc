import React, { useCallback, useEffect, useState } from 'react';
import { Award, Eye, EyeOff, Trash2 } from 'lucide-react';
import { projectsApi } from '../../api/projectsApi';
import { recognitionApi } from '../../api/recognitionApi';
import { usersApi } from '../../api/usersApi';
import { useAuth } from '../../hooks/useAuth';
import { useLoaded } from '../../hooks/useLoaded';
import { showError } from '../../utils/notices';
import MemberPicker from '../chat/MemberPicker';
import ConfirmModal from '../common/ConfirmModal';
import { FIELD, Field, FormDialog } from '../common/FormDialog';
import { ActionButton, Ago, Chip, Loaded, Nothing, Panel, Person, QUIET, Select } from '../workspace/ui';

export const KUDOS_LABELS = { KUDOS: 'Kudos', APPRECIATION: 'Thank you', PROJECT: 'Work on a project', COLLABORATION: 'Working together', INNOVATION: 'New idea', PROBLEM_SOLVING: 'Solving a problem', MENTORSHIP: 'Helping others learn' };
const VISIBILITY = { TEAM: 'Everybody', DEPARTMENT: 'Their department', PRIVATE: 'Only them and you' };

export const KudosDialog = ({ onSaved, onClose }) => {
  const { profile } = useAuth();
  const [values, setValues] = useState({ kind: 'KUDOS', message: '', visibility: 'TEAM', projectId: '', personIds: [] });
  const [lists, setLists] = useState({ people: [], projects: [] });
  useEffect(() => { Promise.all([usersApi.getUsers(), projectsApi.getProjects()]).then(([people, projects]) => setLists({ people: people.filter(({ id, is_active: isActive }) => isActive !== false && id !== profile?.id), projects })).catch((err) => showError(err, 'People and projects could not be loaded.')); }, [profile?.id]);
  const set = (field) => (event) => setValues({ ...values, [field]: event.target.value });
  return (
    <FormDialog title="Recognise somebody" submitLabel="Send recognition" failure="The recognition could not be sent." canSubmit={values.personIds.length > 0 && values.message.trim().length > 2} onSubmit={async () => { await recognitionApi.sendKudos(values); await onSaved(); }} onClose={onClose}>
      <Field label="What for?"><select data-autofocus value={values.kind} onChange={set('kind')} className={FIELD}>{Object.entries(KUDOS_LABELS).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></Field>
      <Field label="What did they do, and how did it help?"><textarea required rows={4} maxLength={1000} value={values.message} onChange={set('message')} className={FIELD} /></Field>
      <MemberPicker people={lists.people} selectedIds={values.personIds} onChange={(personIds) => setValues((prev) => ({ ...prev, personIds }))} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Project" optional><select value={values.projectId} onChange={set('projectId')} className={FIELD}><option value="">None</option>{lists.projects.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></Field>
        <Field label="Who can see it"><select value={values.visibility} onChange={set('visibility')} className={FIELD}>{Object.entries(VISIBILITY).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></Field>
      </div>
      <p className="text-xs leading-relaxed text-neutral-400">The people you name can take it out of the feed at any time.</p>
    </FormDialog>
  );
};

export const KudosFeed = ({ box, onBox }) => {
  const { profile, isFounder, isAdmin } = useAuth();
  const [kind, setKind] = useState('');
  const [limit, setLimit] = useState(40);
  const [removing, setRemoving] = useState(null);
  const load = useCallback(() => recognitionApi.getKudos({ box, kind, limit }), [box, kind, limit]);
  const state = useLoaded(load, { tables: ['kudos', 'kudos_recipients'], failure: 'The recognitions could not be loaded.' });
  const { kudos = [], hasMore } = state.data || {};
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Select label="List" value={box} onChange={onBox} options={[['all', 'The team'], ['received', 'Sent to me'], ['sent', 'Sent by me']]} />
        <Select label="Kind" value={kind} onChange={setKind} options={[['', 'Every kind'], ...Object.entries(KUDOS_LABELS)]} />
      </div>
      <Loaded {...state} isEmpty={!kudos.length} empty={<Nothing icon={Award} title="No recognition here yet">Did somebody help you this week? Say what they did, so others see it too.</Nothing>}>
        <Panel><ul className="divide-y divide-neutral-800">
          {kudos.map((item) => {
            const mine = item.recipients.find(({ id }) => id === profile?.id);
            return (
              <li key={item.id} className="space-y-2.5 px-4 py-4">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs text-neutral-400">{item.recipients.map((person) => <Person key={person.id} person={person} />)}<Chip tone="info">{KUDOS_LABELS[item.kind]}</Chip>{item.project && <span>{item.project.name}</span>}{item.visibility !== 'TEAM' && <Chip>{VISIBILITY[item.visibility]}</Chip>}{mine?.isHidden && <Chip>Not shown to others</Chip>}</div>
                <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-neutral-100">{item.message}</p>
                <div className="flex flex-wrap items-center gap-3 text-xs text-neutral-400">
                  <span className="flex items-center gap-1.5">from <Person person={item.sender} fallback="a former member" /></span><Ago at={item.createdAt} />
                  <span className="ml-auto flex gap-3">
                    {mine && item.visibility !== 'PRIVATE' && <ActionButton className="flex items-center gap-1 font-semibold hover:text-white" failure="This could not be changed." onAction={async () => { await recognitionApi.setHidden(item.id, !mine.isHidden); await state.reload(); }}>{mine.isHidden ? <><Eye className="h-3.5 w-3.5" /> Show to others</> : <><EyeOff className="h-3.5 w-3.5" /> Hide from others</>}</ActionButton>}
                    {(item.sender?.id === profile?.id || ((isFounder || isAdmin) && item.visibility === 'TEAM')) && <button type="button" className="flex items-center gap-1 font-semibold hover:text-white" onClick={() => setRemoving(item)}><Trash2 className="h-3.5 w-3.5" /> Remove</button>}
                  </span>
                </div>
              </li>
            );
          })}
        </ul></Panel>
        {hasMore && limit < 100 && <button type="button" className={QUIET} onClick={() => setLimit(100)}>Show more</button>}
      </Loaded>
      <ConfirmModal isOpen={Boolean(removing)} title="Remove this recognition?" message="It disappears for everybody, also for the people who received it." onCancel={() => setRemoving(null)}
        onConfirm={async () => { try { await recognitionApi.removeKudos(removing.id); await state.reload(); } catch (err) { showError(err, 'The recognition could not be removed.'); } setRemoving(null); }} />
    </>
  );
};
