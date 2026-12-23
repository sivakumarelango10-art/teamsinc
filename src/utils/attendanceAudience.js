/** Attendance is taken for active Members and Admins. The server applies the same rule when it starts. */
export const canBeMarked = (person) => person.is_active && ['MEMBER', 'ADMIN'].includes(person.role);

/** The people an audience stands for. memberships: { [departmentId]: [person, ...] } */
export function choosePeople({ type, ids }, people, memberships) {
  const eligible = people.filter(canBeMarked);
  if (type === 'ALL') return eligible;
  const chosen = new Set(type === 'MEMBERS' ? ids : ids.flatMap((id) => (memberships[id] || []).map((person) => person.id)));
  return eligible.filter((person) => chosen.has(person.id));
}
