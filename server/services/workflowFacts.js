/**
 * What an automation knows about the record that started it, read with the rights of its owner:
 * facts for the conditions, words for the texts, people that can be reached, and the records an action can change.
 */
import { showMoney } from '../../src/utils/clients.js';
import { expenseReference } from '../../src/utils/expenses.js';
import { getProjectHealth, summarizeTasks } from '../../src/utils/projectMetrics.js';
import { readPath } from '../../src/utils/workflowRules.js';
import { readAs } from '../db.js';
import { goalLink, getGoal } from './goalService.js';
import { incidentLink } from './incidentService.js';
import { requestLink } from './requestService.js';
import { appUrl } from '../utils/appUrl.js';
import { httpError } from '../utils/httpError.js';
import { dayInWords, weekdayOf } from '../utils/workdays.js';

const say = (value) => (value ? value.charAt(0) + value.slice(1).toLowerCase().replaceAll('_', ' ') : '');
const DAYS_LEFT = (column, today) => `(${column}::date - ${today}::date)`;
const DEPARTMENTS_OF = (person) => `COALESCE((SELECT array_agg(m.department_id) FROM public.department_members m WHERE m.user_id = ${person}), '{}')`;
const MANAGERS_OF = (person) => `COALESCE((SELECT array_agg(DISTINCT d.manager_id) FROM public.department_members m JOIN public.departments d ON d.id = m.department_id WHERE m.user_id = ${person} AND d.manager_id IS NOT NULL AND d.manager_id <> ${person}), '{}')`;
const NAME_OF = (person) => `(SELECT p.full_name FROM public.profiles p WHERE p.id = ${person})`;
const NAMES_OF_DEPARTMENTS = (person) => `(SELECT string_agg(d.name, ', ' ORDER BY d.name) FROM public.department_members m JOIN public.departments d ON d.id = m.department_id WHERE m.user_id = ${person})`;
const PROJECT = (id) => `(SELECT x.name FROM public.projects x WHERE x.id = ${id})`;
const one = async (run, sql, params) => (await run(sql, params))[0];

const LOADERS = {
  async TASK(run, id, { previousStatus, previousPerson }, today) {
    const row = await one(run, `SELECT t.*, t.deadline::date::text AS due, ${DAYS_LEFT('t.deadline', '$2')} AS days, ${NAME_OF('t.assigned_to')} AS person, (SELECT is_active FROM public.profiles WHERE id = t.assigned_to) AS active, d.name AS department, d.manager_id, x.name AS project, x.owner_id AS project_owner,
        ${MANAGERS_OF('t.assigned_to')} AS managers, ${DEPARTMENTS_OF('t.assigned_to')} AS departments,
        EXISTS (SELECT 1 FROM public.leaves l JOIN public.leave_categories c ON c.id = l.category_id WHERE l.profile_id = t.assigned_to AND l.status = 'APPROVED' AND c.effect <> 'REMOTE' AND $2::date BETWEEN l.starts_on AND l.ends_on) AS away
      FROM public.tasks t LEFT JOIN public.departments d ON d.id = t.department_id LEFT JOIN public.projects x ON x.id = t.project_id WHERE t.id = $1`, [id, today]);
    if (!row) return null;
    return {
      facts: { title: row.title, status: row.status, previousStatus, priority: row.priority, isOverdue: row.days < 0 && !['COMPLETED', 'CANCELLED'].includes(row.status), daysLeft: row.days, progress: row.progress_percentage ?? 0, person: row.assigned_to, personIsActive: row.active, personIsAway: row.away, department: row.department_id ? [row.department_id] : row.departments, project: row.project_id },
      words: { name: row.title, person: row.person, status: say(row.status), priority: say(row.priority), deadline: dayInWords(row.due), project: row.project, department: row.department }, path: `/tasks/${id}`,
      people: { person: [row.assigned_to], previousPerson: [previousPerson], creator: [row.assigned_by], manager: row.manager_id ? [row.manager_id] : row.managers, projectOwner: [row.project_owner] },
      record: { taskId: id, projectId: row.project_id, departmentId: row.department_id }
    };
  },

  async PROJECT(run, id, { previousStatus, person, milestone }, today) {
    const row = await one(run, `SELECT x.*, x.start_date::text, x.due_date::text, ${DAYS_LEFT('x.due_date', '$2')} AS days, ${NAME_OF('x.owner_id')} AS owner, ${NAME_OF('$3::uuid')} AS person,
        COALESCE((SELECT array_agg(m.user_id) FROM public.project_members m WHERE m.project_id = x.id), '{}') AS team, COALESCE((SELECT array_agg(d.department_id) FROM public.project_departments d WHERE d.project_id = x.id), '{}') AS departments,
        COALESCE((SELECT json_agg(json_build_object('status', t.status, 'deadline', t.deadline::date::text)) FROM public.tasks t WHERE t.project_id = x.id), '[]') AS tasks
      FROM public.projects x WHERE x.id = $1`, [id, today, person || null]);
    if (!row) return null;
    const now = new Date(`${today}T12:00:00`);
    const summary = summarizeTasks(row.tasks, now);
    const health = getProjectHealth(row, summary, now);
    return {
      facts: { name: row.name, status: row.status, previousStatus, health: health.key, priority: row.priority, isOverdue: row.days !== null && row.days < 0, daysLeft: row.days, progress: summary.progress, openTasks: summary.open, overdueTasks: summary.overdue, owner: row.owner_id, department: row.departments, project: id },
      words: { name: row.name, owner: row.owner, status: say(row.status), health: health.label, due: dayInWords(row.due_date), progress: summary.progress, openTasks: summary.open, overdueTasks: summary.overdue, person: row.person, milestone }, path: `/projects?project=${id}`,
      people: { owner: [row.owner_id], team: row.team, person: [person] }, record: { projectId: id }
    };
  },

  async PERSON(run, id, { department, project }) {
    const row = await one(run, `SELECT p.*, ${DEPARTMENTS_OF('p.id')} AS departments, ${NAMES_OF_DEPARTMENTS('p.id')} AS names, ${MANAGERS_OF('p.id')} AS managers, (SELECT d.manager_id FROM public.departments d WHERE d.id = $2::uuid) AS manager, (SELECT d.name FROM public.departments d WHERE d.id = $2::uuid) AS department,
        ${PROJECT('$3::uuid')} AS project, (SELECT x.owner_id FROM public.projects x WHERE x.id = $3::uuid) AS project_owner, (SELECT count(*)::int FROM public.tasks t WHERE t.assigned_to = p.id AND t.status NOT IN ('COMPLETED', 'CANCELLED')) AS open
      FROM public.profiles p WHERE p.id = $1`, [id, department || null, project || null]);
    if (!row) return null;
    return {
      facts: { name: row.full_name, role: row.role, isActive: row.is_active, department: department ? [department] : row.departments, openTasks: row.open, project },
      words: { name: row.full_name, role: say(row.role), department: row.department || row.names, project: row.project }, path: `/profile/${id}`,
      people: { person: [id], manager: row.manager ? [row.manager] : row.managers, projectOwner: [row.project_owner] }, record: { projectId: project || null, departmentId: department || null }
    };
  },

  async MEETING(run, id) {
    const row = await one(run, `SELECT m.*, to_char(m.start_time AT TIME ZONE m.timezone, 'DD Mon YYYY, HH24:MI') AS starts, ${NAME_OF('m.created_by')} AS organiser, w.project_id,
        (SELECT count(*)::int FROM public.meeting_attendance a WHERE a.meeting_id = m.id AND a.status = 'PRESENT') AS present, (SELECT count(*)::int FROM public.meeting_attendance a WHERE a.meeting_id = m.id) AS listed,
        (SELECT count(*)::int FROM public.meeting_items i WHERE i.meeting_id = m.id AND i.kind = 'ACTION' AND NOT i.is_done) AS actions, COALESCE((SELECT array_agg(i.profile_id) FROM public.meeting_participants i WHERE i.meeting_id = m.id), '{}') AS invited
      FROM public.meetings m LEFT JOIN public.meeting_workspaces w ON w.meeting_id = m.id WHERE m.id = $1`, [id]);
    if (!row) return null;
    // Without attendance there is no figure. An unknown figure fits no condition.
    const attendance = row.listed ? Math.round((row.present / row.listed) * 100) : null;
    return {
      facts: { title: row.title, department: row.department_id, isWeekly: row.is_weekly_meeting === true, attendance, present: row.listed ? row.present : null, openActions: row.actions, project: row.project_id },
      words: { name: row.title, start: row.starts, organiser: row.organiser, attendance: attendance === null ? 'unknown' : `${attendance}%`, present: row.present, openActions: row.actions }, path: `/meetings/${id}`,
      people: { organiser: [row.created_by], invited: row.invited }, record: { meetingId: id, projectId: row.project_id, departmentId: row.department_id }
    };
  },

  async REQUEST(run, id) {
    const row = await one(run, `SELECT r.*, c.name AS category, ${NAME_OF('r.requester_id')} AS person, to_char(r.due_at, 'DD Mon YYYY') AS due, r.status = 'PENDING' AND r.due_at < now() AS late, ${DEPARTMENTS_OF('r.requester_id')} AS departments, ${MANAGERS_OF('r.requester_id')} AS managers, s.approver_id, s.approver_role,
        CASE WHEN s.id IS NOT NULL AND s.approver_id IS NULL THEN (SELECT array_agg(p.id) FROM public.profiles p WHERE p.is_active AND p.id <> r.requester_id AND p.role = ANY(CASE WHEN s.approver_role = 'FOUNDER' THEN ARRAY['FOUNDER'] ELSE ARRAY['FOUNDER', 'ADMIN'] END)) END AS leaders
      FROM public.requests r JOIN public.request_categories c ON c.id = r.category_id LEFT JOIN public.request_stages s ON s.request_id = r.id AND s.status = 'CURRENT' WHERE r.id = $1`, [id]);
    if (!row) return null;
    return {
      facts: { title: row.title, category: row.category, priority: row.priority, isOverdue: row.late, person: row.requester_id, department: row.department_id ? [row.department_id] : row.departments, project: row.project_id },
      words: { name: row.title, reference: `REQ-${String(row.number).padStart(4, '0')}`, category: row.category, person: row.person, priority: say(row.priority), due: row.due }, path: requestLink(id),
      people: { person: [row.requester_id], approvers: row.approver_id ? [row.approver_id] : row.leaders || [], manager: row.managers }, record: { projectId: row.project_id, departmentId: row.department_id }
    };
  },

  async BUG(run, id) {
    const row = await one(run, `SELECT b.*, COALESCE(${NAME_OF('b.reported_by')}, b.reporter_name) AS person FROM public.bug_reports b WHERE b.id = $1`, [id]);
    return row && { facts: { title: row.title, severity: row.severity, person: row.reported_by }, words: { name: row.title, severity: say(row.severity), person: row.person }, path: '/admin/bugs', people: { person: [row.reported_by] }, record: { bugId: id } };
  },
  async INCIDENT(run, id) {
    const row = await one(run, 'SELECT * FROM public.incidents WHERE id = $1', [id]);
    // Texts of an automation reach people who may not see a security incident.
    const name = row?.type === 'SECURITY' ? 'a security incident' : row?.title;
    return row && { facts: { title: row.title, severity: row.severity, type: row.type, service: row.service, isAutomatic: row.source === 'SYSTEM' }, words: { name, reference: `INC-${row.number}`, severity: row.severity, service: row.type === 'SECURITY' ? '' : row.service }, path: incidentLink(id), people: { owner: [row.owner_id], person: [row.reporter_id] }, record: { incidentId: id } };
  },
  async ARTICLE(run, id) {
    const row = await one(run, `SELECT a.*, s.name AS space, ${NAME_OF('a.owner_id')} AS owner FROM public.kb_articles a JOIN public.kb_spaces s ON s.id = a.space_id WHERE a.id = $1`, [id]);
    return row && { facts: { title: row.title, space: row.space, category: row.category, isFirstVersion: row.version <= 1 }, words: { name: row.title, space: row.space, owner: row.owner }, path: `/knowledge?article=${id}`, people: { owner: [row.owner_id] }, record: {} };
  },
  async LEAVE(run, id, _data, today) {
    const due = (extra) => `EXISTS (SELECT 1 FROM public.projects x WHERE x.status NOT IN ('COMPLETED', 'CANCELLED') AND x.due_date BETWEEN l.starts_on AND l.ends_on ${extra} AND (x.owner_id = l.profile_id OR EXISTS (SELECT 1 FROM public.project_members m WHERE m.project_id = x.id AND m.user_id = l.profile_id)))`;
    const row = await one(run, `SELECT l.*, l.starts_on::text AS first, l.ends_on::text AS last, l.days::float AS length, ${DAYS_LEFT('l.starts_on', '$2')} AS until, c.name AS category, ${NAME_OF('l.profile_id')} AS person, ${DEPARTMENTS_OF('l.profile_id')} AS departments, ${MANAGERS_OF('l.profile_id')} AS managers,
        ${due('')} AS overlaps, ${due("AND x.priority IN ('HIGH', 'URGENT')")} AS important FROM public.leaves l JOIN public.leave_categories c ON c.id = l.category_id WHERE l.id = $1`, [id, today]);
    return row && {
      facts: { category: row.category, days: row.length, daysUntil: row.until, person: row.profile_id, department: row.departments, overlapsDeadline: row.overlaps, overlapsImportantDeadline: row.important },
      words: { name: `${row.category} of ${row.person}`, person: row.person, category: row.category, from: dayInWords(row.first), to: dayInWords(row.last), days: row.length }, path: '/leave', people: { person: [row.profile_id], manager: row.managers }, record: {}
    };
  },
  async TIMESHEET(run, id) {
    const row = await one(run, `SELECT s.*, s.week_start::text AS week, ${NAME_OF('s.profile_id')} AS person, ${DEPARTMENTS_OF('s.profile_id')} AS departments, ${MANAGERS_OF('s.profile_id')} AS managers FROM public.timesheets s WHERE s.id = $1`, [id]);
    const hours = row && Math.round(row.seconds / 360) / 10;
    return row && { facts: { hours, person: row.profile_id, department: row.departments }, words: { name: `Timesheet of ${row.person}`, person: row.person, week: dayInWords(row.week), hours }, path: '/time', people: { person: [row.profile_id], manager: row.managers }, record: {} };
  },
  async EXPENSE(run, id) {
    const row = await one(run, `SELECT e.*, e.amount::float8 AS amount, e.spent_on::text AS day, c.name AS category, ${NAME_OF('e.profile_id')} AS person, ${MANAGERS_OF('e.profile_id')} AS managers, x.name AS project, x.owner_id AS project_owner, d.manager_id
      FROM public.expenses e JOIN public.expense_categories c ON c.id = e.category_id LEFT JOIN public.projects x ON x.id = e.project_id LEFT JOIN public.departments d ON d.id = e.department_id WHERE e.id = $1`, [id]);
    return row && {
      facts: { title: row.title, category: row.category, amount: row.amount, currency: row.currency, paidBy: row.paid_by, person: row.profile_id, department: row.department_id, project: row.project_id },
      words: { name: row.title, reference: expenseReference(row.number), person: row.person, amount: showMoney(row.amount, row.currency), category: row.category, project: row.project, spentOn: dayInWords(row.day) }, path: `/expenses?expense=${id}`,
      people: { person: [row.profile_id], manager: row.manager_id ? [row.manager_id] : row.managers, projectOwner: [row.project_owner] }, record: { projectId: row.project_id, departmentId: row.department_id }
    };
  },
  async SCHEDULE(_run, _id, _data, today) {
    return { facts: {}, words: { date: dayInWords(today), name: dayInWords(today) }, path: '', people: {}, record: {} };
  },
  /** What another service sent. It is data and never more than a text or a number. */
  async HOOK(_run, _id, { data }, today) {
    return { facts: {}, words: { date: dayInWords(today), name: 'a call from another service' }, path: '', people: {}, record: {}, data: data ?? {} };
  }
};

/** Goals have their own way to work out progress, so they are read through their service. */
async function loadGoal(user, id) {
  const goal = await getGoal(user, id).catch((err) => { if (err.statusCode === 404) return null; throw err; });
  return goal && {
    facts: { title: goal.title, progress: goal.progress, health: goal.progress >= 100 ? 'DONE' : goal.health?.state, owner: goal.owner?.id, department: goal.department?.id, project: goal.project?.id },
    words: { name: goal.title, owner: goal.owner?.full_name, progress: goal.progress }, path: goalLink(id), people: { owner: [goal.owner?.id], manager: [goal.department?.managerId] }, record: { goalId: id, projectId: goal.project?.id }
  };
}

/** Returns null when the owner of the automation cannot see the record, or it is gone. */
export async function loadFacts(user, entity, id, data, { today, hour }) {
  const loaded = entity === 'GOAL' ? await loadGoal(user, id) : await readAs(user, (run) => LOADERS[entity](run, id, data, today));
  if (!loaded) return null;
  if (loaded.path) loaded.words.link = `${appUrl()}${loaded.path}`;
  Object.assign(loaded.facts, { weekday: String(weekdayOf(today)), hour });
  loaded.people.me = [user.id];
  return loaded;
}

/** Looks up a field of a condition or a word of a text: from the record, from an earlier step (`s1.text`) or from what another service sent (`data.name`). */
export const finder = (loaded, states, kind) => (key) => {
  if (Object.hasOwn(loaded[kind], key)) return loaded[kind][key];
  if (key.endsWith('.text') && !key.startsWith('data.')) return Object.hasOwn(states, key.slice(0, -5)) ? states[key.slice(0, -5)].text : undefined;
  return loaded.data && key.startsWith('data.') ? readPath(loaded.data, key.slice(5)) : undefined;
};

/** The active people behind 'me', 'ref:person', 'role:ADMIN' and ids. */
export async function resolvePeople(client, wanted, { people }) {
  const list = [wanted].flat().filter(Boolean).map((value) => (value === 'me' ? 'ref:me' : value));
  const ids = list.flatMap((value) => (value.startsWith('ref:') ? people[value.slice(4)] || [] : value.startsWith('role:') ? [] : [value])).filter(Boolean);
  const roles = list.filter((value) => value.startsWith('role:')).map((value) => value.slice(5));
  const { rows } = await client.query('SELECT id, full_name AS name, email FROM public.profiles WHERE is_active AND (id = ANY($1::uuid[]) OR role = ANY($2::text[])) ORDER BY full_name', [[...new Set(ids)], roles]);
  return rows;
}
export async function resolvePerson(client, wanted, loaded) {
  const [person] = await resolvePeople(client, wanted, loaded);
  if (!person) throw httpError(409, 'The person of this action does not exist here or does not have an active account.');
  return person;
}
