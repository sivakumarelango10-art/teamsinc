/** Finds the records that a plan of the Copilot is about, with the rights of the person who asks. */
import { day, findRow, isEmpty, isId, required, toolError } from './copilotInput.js';
import { isClearlyNamed, saysADay } from './copilotNames.js';

const MAX_PEOPLE = 50;
const ROLE_NAMES = { FOUNDER: 'Founder', ADMIN: 'Admin', FOUNDING_ADVISOR: 'Founding advisor', MEMBER: 'Member' };
const WORDS = { TODO: 'To do' };
export const say = (value) => WORDS[value] || value.charAt(0) + value.slice(1).toLowerCase().replaceAll('_', ' ');
export const details = (entries) => entries.filter(([, value]) => !isEmpty(value));
export const today = (timeZone) => new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date());

const loadPeople = (read) => read((sql) => sql(
  `SELECT p.id, p.full_name AS name, p.role, p.is_active AS "isActive",
     (SELECT string_agg(d.name, ', ' ORDER BY d.name) FROM public.department_members m JOIN public.departments d ON d.id = m.department_id WHERE m.user_id = p.id) AS departments
   FROM public.profiles p`)).then((rows) => rows.map((row) => ({ ...row, detail: [ROLE_NAMES[row.role], row.departments].filter(Boolean).join(', ') })));

/** The active people with these ids. Refuses a name that fits several people. */
export async function findPeople(ids, context) {
  const wanted = [...new Set(ids)];
  if (wanted.length > MAX_PEOPLE) throw toolError(`At most ${MAX_PEOPLE} people at once.`);
  const everyone = await loadPeople(context.read);
  const active = everyone.filter(({ isActive }) => isActive);
  return wanted.map((id) => {
    const person = everyone.find((other) => other.id === id);
    if (!person) throw toolError('There is no such person. Look up the id with find_people first.');
    if (!person.isActive) throw toolError(`The account of ${person.name} is deactivated.`);
    return { ...person, isNamed: isClearlyNamed(person, active, context) };
  });
}
export const findPerson = async (id, context) => (await findPeople([required(id, 'personId', 36)], context))[0];
export const idsOf = (value, name) => {
  if (isEmpty(value)) return [];
  if (!Array.isArray(value) || !value.every(isId)) throw toolError(`${name} has to be a list of ids from a find_ tool.`);
  return value;
};

export const findDepartment = (id, { read }) => (isEmpty(id) ? null : findRow(read, 'SELECT id, name FROM public.departments WHERE id = $1', id, 'department'));
export const findProject = (id, { read }) => (isEmpty(id) ? null : findRow(read, 'SELECT id, name FROM public.projects WHERE id = $1', id, 'project'));
export const findTask = (id, { read }) => findRow(read,
  `SELECT t.id, t.title AS name, t.status, t.priority, t.deadline::text, t.assigned_to AS "personId", p.full_name AS person, d.name AS department, pr.name AS project
   FROM public.tasks t LEFT JOIN public.profiles p ON p.id = t.assigned_to LEFT JOIN public.departments d ON d.id = t.department_id LEFT JOIN public.projects pr ON pr.id = t.project_id WHERE t.id = $1`, id, 'task');

export const deadlineOf = (value, timeZone) => {
  const deadline = day(value, 'deadline');
  if (deadline && deadline < today(timeZone)) throw toolError(`The deadline ${deadline} is in the past. Today is ${today(timeZone)}.`);
  return deadline;
};
/** An AI likes to fill in a day that nobody gave. */
export const inventedDay = (deadline, { said }) => (deadline && !saysADay(said) ? `You did not say when it is due. ${deadline} is a suggestion.` : null);

/** The one entry whose name was meant, e.g. a department or a kind of leave. */
export function byName(entries, wanted, what) {
  const words = String(wanted).trim().toLowerCase();
  const exact = entries.filter(({ name }) => name.toLowerCase() === words);
  const found = exact.length ? exact : entries.filter(({ name }) => name.toLowerCase().includes(words) || words.includes(name.toLowerCase()));
  if (found.length === 1) return found[0];
  const choices = (found.length ? found : entries).slice(0, 30).map(({ name }) => `"${name}"`).join(', ');
  throw toolError(`${found.length ? `Several fit "${wanted}"` : `There is no ${what} "${wanted}"`}. ${choices ? `Choose from: ${choices}.` : `There is no ${what} yet.`}`);
}
export const departmentNamed = async (name, { read }) => (isEmpty(name) ? null : byName(await read((sql) => sql('SELECT id, name FROM public.departments ORDER BY name')), name, 'department'));
export const personNamed = async (name, { read }) => (isEmpty(name) ? null : byName(await read((sql) => sql('SELECT id, full_name AS name FROM public.profiles WHERE is_active ORDER BY full_name')), name, 'person'));
export const page = (to, label) => ({ kind: 'page', to, label });
