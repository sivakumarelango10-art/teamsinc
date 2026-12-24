import React, { useState } from 'react';
import { BadgeCheck, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { skillsApi } from '../../api/skillsApi';
import { SKILL_KINDS } from '../../utils/skills';
import { showError } from '../../utils/notices';
import Avatar from '../common/Avatar';
import ConfirmModal from '../common/ConfirmModal';
import { Nothing, PANEL, QUIET, SearchField, Select } from '../workspace/ui';
import { Level, SkillDialog } from './SkillParts';

const ICON = 'rounded-lg p-1.5 text-neutral-400 transition hover:bg-neutral-900 hover:text-white';

/** Every skill of the workspace and who has it. */
export const Directory = ({ directory, skillId, reload, onOpenPerson }) => {
  const [words, setWords] = useState(() => directory.skills.find(({ id }) => id === skillId)?.name || '');
  const [kind, setKind] = useState('');
  const [dialog, setDialog] = useState(null);
  const wanted = words.trim().toLowerCase();
  const shown = directory.skills.filter((skill) => (!kind || skill.kind === kind) && (!wanted || skill.name.toLowerCase().includes(wanted) || skill.people.some(({ person }) => person.full_name.toLowerCase().includes(wanted))));
  const remove = async () => {
    try { await skillsApi.removeSkill(dialog.skill.id); await reload(); } catch (err) { showError(err, 'The skill could not be deleted.'); }
    setDialog(null);
  };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <SearchField label="Search a skill or a person" value={words} onChange={setWords} />
        <Select label="Kind" value={kind} onChange={setKind} options={[['', 'Every kind'], ...Object.entries(SKILL_KINDS)]} />
        {directory.canManage && <button type="button" className={QUIET} onClick={() => setDialog({ type: 'edit' })}><Plus className="h-3.5 w-3.5" /> Skill</button>}
      </div>
      {!shown.length ? <Nothing icon={Search} title={directory.skills.length ? 'Nothing found' : 'No skills yet'}>{directory.skills.length ? 'Try other words or another kind.' : 'Skills appear here when people add them to their own list.'}</Nothing> : (
        <ul className={`${PANEL} divide-y divide-neutral-800`}>{shown.map((skill) => (
          <li key={skill.id} className="grid gap-x-6 gap-y-2.5 px-4 py-4 text-xs md:grid-cols-[13rem_minmax(0,1fr)]">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0"><p className="break-words text-sm font-semibold text-white">{skill.name}</p><p className="mt-0.5 text-neutral-400">{skill.description || SKILL_KINDS[skill.kind]}</p></div>
              {directory.canManage && <div className="flex shrink-0"><button type="button" className={ICON} onClick={() => setDialog({ type: 'edit', skill })} aria-label={`Change ${skill.name}`}><Pencil className="h-3.5 w-3.5" /></button><button type="button" className={ICON} onClick={() => setDialog({ type: 'delete', skill })} aria-label={`Delete ${skill.name}`}><Trash2 className="h-3.5 w-3.5" /></button></div>}
            </div>
            {skill.people.length ? <ul className="flex flex-wrap gap-x-6 gap-y-2.5">{skill.people.map(({ person, level, verifiedAt }) => (
              <li key={person.id} className="flex items-center gap-2.5">
                <button type="button" onClick={() => onOpenPerson(person.id)} className="flex items-center gap-1.5 font-semibold text-neutral-200 hover:text-white hover:underline"><Avatar src={person.avatar_url} name={person.full_name} size="xs" rounded="rounded-full" />{person.full_name}</button>
                <Level value={level} muted={!verifiedAt} />{verifiedAt && <BadgeCheck className="h-3.5 w-3.5 text-emerald-300" aria-label="Confirmed" />}
              </li>
            ))}</ul> : <p className="text-neutral-400">Nobody has this skill yet.</p>}
          </li>
        ))}</ul>
      )}
      {dialog?.type === 'edit' && <SkillDialog skill={dialog.skill} onSaved={reload} onClose={() => setDialog(null)} />}
      <ConfirmModal isOpen={dialog?.type === 'delete'} title={`Delete ${dialog?.skill?.name}?`} message="It disappears from the list of everybody who has it, with the evidence and confirmations, and from what teams need. Learning paths stay. This cannot be undone." onCancel={() => setDialog(null)} onConfirm={remove} />
    </div>
  );
};
