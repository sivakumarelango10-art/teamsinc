import React, { useCallback, useState } from 'react';
import { Pencil, Plus, Trash2, UsersRound } from 'lucide-react';
import { skillsApi } from '../../api/skillsApi';
import { useLoaded } from '../../hooks/useLoaded';
import { LEVELS, levelName } from '../../utils/skills';
import { ActionButton, Chip, Loaded, Nothing, Panel, Person, QUIET, Select } from '../workspace/ui';
import { Level, NeedDialog } from './SkillParts';

const ICON = 'rounded-lg p-2 text-neutral-400 transition hover:bg-neutral-900 hover:text-white';
const count = (number, one, many) => `${number} ${number === 1 ? one : many}`;
const People = ({ label, people }) => (people.length > 0 && <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5"><span className="text-neutral-400">{label}</span>{people.map(({ person, level }) => <span key={person.id} className="inline-flex items-center gap-2"><Person person={person} /><Level value={level} muted /></span>)}</div>);

const Need = ({ need, team, onEdit, onOpenPath, onChanged }) => (
  <li className="space-y-2.5 px-4 py-4 text-xs">
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <p className="min-w-0 flex-1 basis-48 text-sm font-semibold text-white">{need.name}<span className="ml-2 text-xs font-normal text-neutral-400">{count(need.people, 'person', 'people')}, {levelName(need.level).toLowerCase()}</span></p>
      <Chip tone={need.missing ? 'warn' : 'good'}>{need.missing ? `${count(need.missing, 'person', 'people')} missing` : 'Covered'}</Chip>
      {team.canChange && <div className="flex"><button type="button" className={ICON} onClick={onEdit} aria-label={`Change ${need.name}`}><Pencil className="h-3.5 w-3.5" /></button><ActionButton className={ICON} failure="This could not be removed." aria-label={`Remove ${need.name}`} onAction={async () => { await skillsApi.removeNeed(team.type, team.id, need.skillId); await onChanged(); }}><Trash2 className="h-3.5 w-3.5" /></ActionButton></div>}
    </div>
    <People label="In the team" people={need.have} />
    <People label="Could grow into it" people={need.near} />
    <People label="Can help from outside" people={need.helpers} />
    {need.paths.length > 0 && <p className="flex flex-wrap gap-x-3 gap-y-1 text-neutral-400">To learn it: {need.paths.map(({ id, title }) => <button key={id} type="button" onClick={() => onOpenPath(id)} className="font-semibold text-sky-300 hover:underline">{title}</button>)}</p>}
    {need.missing > 0 && !need.near.length && !need.helpers.length && !need.paths.length && <p className="text-neutral-400">Nobody in the workspace has written this skill down at this level, and there is no learning path for it.</p>}
  </li>
);

/** How many people have a skill, by level. The numbers are written in the bar, so the shade is not the only sign. */
const SHADES = ['bg-neutral-800 text-white', 'bg-neutral-600 text-always-white', 'bg-neutral-400 text-black', 'bg-white text-black'];
const Distribution = ({ skills, people }) => (
  <div className="space-y-3 px-4 py-4">
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-neutral-400" aria-hidden="true">{LEVELS.map(([level, name]) => <li key={level} className="flex items-center gap-1.5"><span className={`h-2.5 w-2.5 rounded-sm ${SHADES[level - 1].split(' ')[0]}`} />{name}</li>)}</ul>
    <ul className="space-y-2">{skills.map((skill) => (
      <li key={skill.id} className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)] items-center gap-3 text-xs">
        <span className="truncate text-neutral-200" title={skill.name}>{skill.name}</span>
        <span className="flex h-5 gap-0.5" role="img" aria-label={`${skill.name}: ${skill.levels.map((number, index) => number && `${number} ${LEVELS[index][1]}`).filter(Boolean).join(', ')}`}>
          {skill.levels.map((number, index) => number > 0 && <span key={LEVELS[index][0]} style={{ width: `${(number / people) * 100}%` }} className={`flex items-center justify-center rounded text-[10px] font-bold tabular-nums ${SHADES[index]}`}>{number}</span>)}
        </span>
      </li>
    ))}</ul>
  </div>
);

const Team = ({ type, id, skills, onOpenPath, reloadSkills }) => {
  const [dialog, setDialog] = useState(null);
  const load = useCallback(() => skillsApi.getTeam(type, id), [type, id]);
  const state = useLoaded(load, { failure: 'This team could not be loaded.' });
  const team = state.data;
  const missing = team?.gaps.filter((need) => need.missing).length;
  return (
    <Loaded {...state} isEmpty={!team} empty={null}>
      {team && (
        <div className="space-y-5">
          <Panel title={!team.gaps.length ? 'What the team needs' : missing ? `${count(missing, 'skill is', 'skills are')} missing` : 'Everything the team needs is covered'} actions={team.canChange && <button type="button" className={QUIET} onClick={() => setDialog({})}><Plus className="h-3.5 w-3.5" /> Needed skill</button>}>
            {team.gaps.length ? <ul className="divide-y divide-neutral-800">{team.gaps.map((need) => <Need key={need.id} need={need} team={team} onOpenPath={onOpenPath} onEdit={() => setDialog({ need })} onChanged={state.reload} />)}</ul>
              : <p className="px-4 py-4 text-xs text-neutral-400">{team.canChange ? 'Write down which skills this team needs. Then you see here what is missing and who could learn it.' : 'Nobody has written down yet what this team needs.'}</p>}
          </Panel>
          <Panel title={`Skills of ${count(team.people, 'person', 'people')}`}>
            {team.distribution.length ? <Distribution skills={team.distribution} people={team.people} /> : <p className="px-4 py-4 text-xs text-neutral-400">Nobody in this team has written down skills yet.</p>}
            {team.withoutSkills.length > 0 && team.distribution.length > 0 && <p className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-neutral-800 px-4 py-3 text-xs text-neutral-400">Nothing written down yet by {team.withoutSkills.map((person) => <Person key={person.id} person={person} />)}</p>}
          </Panel>
          <p className="max-w-prose text-xs leading-relaxed text-neutral-400">This counts only what people and their managers wrote down. A missing entry does not mean that somebody cannot do it.</p>
        </div>
      )}
      {dialog && <NeedDialog team={team} need={dialog.need} skills={skills} onSaved={() => { state.reload(); reloadSkills(); }} onClose={() => setDialog(null)} />}
    </Loaded>
  );
};

export const TeamSkills = ({ value, onChange, ...rest }) => {
  const teams = useLoaded(skillsApi.getTeams, { failure: 'The teams could not be loaded.' });
  const list = teams.data || [];
  const chosen = list.find(({ type, id }) => `${type}:${id}` === value) || list[0];
  return (
    <Loaded {...teams} isEmpty={!list.length} empty={<Nothing icon={UsersRound} title="You are in no department or project yet">When you are, you see here which skills the team has and needs.</Nothing>}>
      {chosen && <div className="space-y-4">
        <Select label="Team" value={`${chosen.type}:${chosen.id}`} onChange={onChange} options={list.map(({ type, id, name }) => [`${type}:${id}`, `${type === 'project' ? 'Project' : 'Department'}: ${name}`])} className="w-full sm:w-auto" />
        <Team key={chosen.id} type={chosen.type} id={chosen.id} {...rest} />
      </div>}
    </Loaded>
  );
};
