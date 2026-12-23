/** Each way of choosing keeps its own selection, so switching between them loses nothing. */
export const EMPTY_TEAM = { mode: 'departments', departmentIds: [], departmentMemberIds: [], memberIds: [] };

/**
 * Selects these departments. People of a newly chosen department are ticked, people who are in none
 * of the chosen departments disappear, and somebody who was unticked by hand stays unticked.
 */
export function chooseDepartments(team, departmentIds, departments, people) {
  const selectable = new Set(people.map((person) => person.id));
  const membersOf = (ids) => new Set(departments.filter((d) => ids.includes(d.id)).flatMap((d) => d.members.map((m) => m.id)));
  const before = membersOf(team.departmentIds);
  const chosen = new Set(team.departmentMemberIds);
  return {
    ...team,
    departmentIds,
    departmentMemberIds: [...membersOf(departmentIds)].filter((id) => selectable.has(id) && (chosen.has(id) || !before.has(id)))
  };
}

export const teamToSave = (team) => (team.mode === 'departments'
  ? { department_ids: team.departmentIds, member_ids: team.departmentMemberIds }
  : { department_ids: [], member_ids: team.memberIds });
