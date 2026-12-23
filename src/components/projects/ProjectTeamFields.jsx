import React from 'react';
import { Building2, Check, UserPlus } from 'lucide-react';
import MemberPicker from '../chat/MemberPicker';
import { chooseDepartments } from '../../utils/projectTeam';
import { labelClass } from './ui';

const MODES = [
  { value: 'departments', label: 'Select by department', hint: 'Everyone in the departments you choose', icon: Building2 },
  { value: 'members', label: 'Select by members', hint: 'Only the people you choose', icon: UserPlus }
];

export function DepartmentPicker({ departments, selectedIds, onChange, disabled }) {
  const toggle = (id) => onChange(selectedIds.includes(id) ? selectedIds.filter((x) => x !== id) : [...selectedIds, id]);
  return (
    <fieldset disabled={disabled}>
      <legend className={labelClass}>Departments</legend>
      {departments.length === 0 && <p className="text-xs text-neutral-500">There are no departments yet.</p>}
      <div className="flex flex-wrap gap-2">
        {departments.map((d) => {
          const isSelected = selectedIds.includes(d.id);
          return (
            <button
              key={d.id} type="button" role="checkbox" aria-checked={isSelected} onClick={() => toggle(d.id)}
              className={'inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-white ' + (isSelected ? 'border-white bg-white text-black' : 'border-neutral-800 text-neutral-300 hover:border-neutral-600')}
            >
              {isSelected && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
              {d.name}
              <span className={isSelected ? 'text-neutral-600' : 'text-neutral-500'}>{d.members.length} {d.members.length === 1 ? 'person' : 'people'}</span>
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

/** Who works on a new project: everyone in some departments, or people chosen one by one. */
export function ProjectTeamFields({ departments, people, team, onChange, disabled }) {
  const change = (values) => onChange({ ...team, ...values });
  const inDepartments = new Set(departments.filter((d) => team.departmentIds.includes(d.id)).flatMap((d) => d.members.map((m) => m.id)));

  return (
    <div className="space-y-4 border-t border-neutral-800 pt-4">
      <fieldset disabled={disabled}>
        <legend className={labelClass}>Project team</legend>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {MODES.map(({ value, label, hint, icon: Icon }) => (
            <label key={value} className="flex cursor-pointer items-center gap-3 rounded-xl border border-neutral-800 p-3 transition hover:border-neutral-600 has-[:checked]:border-white has-[:checked]:bg-neutral-900 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-white">
              <input type="radio" name="team-mode" value={value} checked={team.mode === value} onChange={() => change({ mode: value })} className="sr-only" />
              <Icon className="h-4 w-4 shrink-0 text-neutral-400" aria-hidden="true" />
              <span><span className="block text-xs font-semibold text-white">{label}</span><span className="block text-[11px] text-neutral-400">{hint}</span></span>
            </label>
          ))}
        </div>
      </fieldset>

      {team.mode === 'departments' ? (
        <>
          <DepartmentPicker departments={departments} selectedIds={team.departmentIds} onChange={(ids) => onChange(chooseDepartments(team, ids, departments, people))} disabled={disabled} />
          {team.departmentIds.length > 0 && (
            <div>
              <p className="mb-2 text-xs text-neutral-400">Everyone in these departments is selected. Untick people who are not needed.</p>
              <MemberPicker people={people.filter((p) => inDepartments.has(p.id))} selectedIds={team.departmentMemberIds} onChange={(ids) => change({ departmentMemberIds: ids })} disabled={disabled} emptyText="Nobody else is in these departments yet. You can still create the project." />
            </div>
          )}
        </>
      ) : (
        <MemberPicker people={people} selectedIds={team.memberIds} onChange={(ids) => change({ memberIds: ids })} disabled={disabled} emptyText="There is nobody else in the workspace yet." />
      )}
      <p className="text-[11px] text-neutral-500">You own the project. People can be in any number of projects.</p>
    </div>
  );
}
