/**
 * The leadership page: what every module already knows, on one page. Nothing is stored here. All of it is read with the
 * rights of the person, so parts a role may not see are null instead of a wrong zero.
 */
import { readAs } from '../db.js';
import { levelName } from '../../src/utils/skills.js';
import { buildPortfolio } from '../../src/utils/projectMetrics.js';
import { ACCEPTED, UNDECIDED } from '../../src/utils/expenses.js';
import { checkBriefing, factsOf, findConcerns } from '../utils/briefing.js';
import { httpError } from '../utils/httpError.js';
import { addDays } from '../utils/workdays.js';
import { writeJson } from './aiText.js';
import { getCapacity } from './capacityService.js';
import { listBudgets } from './expenseService.js';
import { incidentFigures, incidentLink } from './incidentService.js';
import { workspaceToday } from './leaveService.js';
import { requestLink } from './requestService.js';
import { listSkillGaps } from './skillService.js';
import { isLeader, isManager, person } from './workspaceService.js';

const OPEN_TASK = "t.status NOT IN ('COMPLETED', 'CANCELLED')";
const OPEN_INCIDENT = "i.status NOT IN ('RESOLVED', 'CLOSED')";

async function readOrganization(run, today) {
  const [counts] = await run(`SELECT (SELECT count(*) FROM public.profiles WHERE is_active)::int AS people, (SELECT count(*) FROM public.departments)::int AS departments`);
  const activity = await run(
    `SELECT to_char(d, 'YYYY-MM-DD') AS day, (SELECT count(*) FROM public.tasks t WHERE t.created_at >= d AND t.created_at < d + interval '1 day')::int AS tasks
     FROM generate_series($1::date - 13, $1::date, interval '1 day') d ORDER BY d`, [today]);
  return { ...counts, newTasks: activity };
}

async function readTasks(run, today, link) {
  const [figures] = await run(
    `SELECT count(*) FILTER (WHERE ${OPEN_TASK})::int AS open, count(*) FILTER (WHERE t.status = 'COMPLETED')::int AS completed, count(*) FILTER (WHERE ${OPEN_TASK} AND t.deadline < $1)::int AS overdue,
       count(*) FILTER (WHERE ${OPEN_TASK} AND t.deadline BETWEEN $1 AND $1::date + 7)::int AS "dueSoon" FROM public.tasks t`, [today]);
  const byStatus = await run(`SELECT t.status, count(*)::int AS count FROM public.tasks t WHERE ${OPEN_TASK} GROUP BY t.status`);
  const byDepartment = await run(
    `SELECT d.id, COALESCE(d.name, 'No department') AS name, count(*)::int AS open, count(*) FILTER (WHERE t.deadline < $1)::int AS overdue
     FROM public.tasks t LEFT JOIN public.departments d ON d.id = t.department_id WHERE ${OPEN_TASK} GROUP BY d.id, d.name ORDER BY open DESC, name`, [today]);
  const blocked = await run(
    `SELECT t.id, t.title, t.status, t.deadline::text, x.name AS project, ${person('p')} AS person FROM public.tasks t LEFT JOIN public.projects x ON x.id = t.project_id LEFT JOIN public.profiles p ON p.id = t.assigned_to
     WHERE t.status IN ('BLOCKED', 'ON_HOLD') ORDER BY t.deadline LIMIT 8`);
  return { ...figures, link, byStatus, byDepartment, blocked: blocked.map((task) => ({ ...task, link: `/tasks/${task.id}` })) };
}

async function readProjects(run, today) {
  const projects = await run('SELECT id, name, status, priority, start_date::text, due_date::text, created_at FROM public.projects');
  const portfolio = buildPortfolio(projects, await run('SELECT * FROM public.get_project_overview($1)', [today]), new Date(`${today}T12:00:00`));
  const active = portfolio.filter(({ status }) => !['COMPLETED', 'CANCELLED'].includes(status));
  const milestones = await run(
    `SELECT m.id, m.title, m.due_date::text AS "dueDate", x.name AS project, x.id AS "projectId" FROM public.project_milestones m JOIN public.projects x ON x.id = m.project_id
     WHERE m.status <> 'COMPLETED' AND x.status NOT IN ('COMPLETED', 'CANCELLED') AND m.due_date < $1 ORDER BY m.due_date LIMIT 20`, [today]);
  const withHealth = (key) => active.filter(({ health }) => health.key === key).length;
  const linkOf = (id) => `/projects?project=${id}`;
  return {
    total: portfolio.length, active: active.length, completed: portfolio.filter(({ status }) => status === 'COMPLETED').length, onTrack: withHealth('ON_TRACK'), atRisk: withHealth('AT_RISK'), offTrack: withHealth('OFF_TRACK'),
    concerns: active.filter(({ health }) => health.reasons.length).map(({ id, name, health }) => ({ id, name, health: health.key, reasons: health.reasons, link: linkOf(id) })),
    list: active.map(({ id, name, health, summary, due_date: dueDate }) => ({ id, name, health: health.key, progress: summary.progress, open: summary.open, overdue: summary.overdue, total: summary.total, dueDate, link: linkOf(id) }))
      .sort((a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999')).slice(0, 12),
    overdueMilestones: milestones.map((milestone) => ({ ...milestone, link: linkOf(milestone.projectId) }))
  };
}

async function readMeetings(run, today) {
  const upcoming = await run(
    `SELECT m.id, m.title, m.start_time AS at FROM public.meetings m WHERE m.status = 'SCHEDULED' AND m.end_time > now() AND m.start_time < now() + interval '7 days' ORDER BY m.start_time LIMIT 20`);
  const recent = await run(
    `SELECT m.id, m.title, m.start_time AS at, w.summary <> '' AS "hasSummary" FROM public.meetings m LEFT JOIN public.meeting_workspaces w ON w.meeting_id = m.id
     WHERE m.status <> 'CANCELLED' AND m.end_time BETWEEN now() - interval '14 days' AND now() ORDER BY m.start_time DESC LIMIT 50`);
  // A step that became a task is done when the task is done.
  const [actions] = await run(
    `SELECT count(*)::int AS open, count(*) FILTER (WHERE a.due < $1)::int AS overdue FROM (
       SELECT COALESCE(t.deadline::date, i.due_on) AS due, CASE WHEN t.id IS NULL THEN i.is_done ELSE t.status IN ('COMPLETED', 'CANCELLED') END AS done
       FROM public.meeting_items i LEFT JOIN public.tasks t ON t.id = i.task_id WHERE i.kind = 'ACTION') a WHERE NOT a.done`, [today]);
  const link = ({ id }) => `/meetings/${id}`;
  return {
    upcoming: upcoming.map((meeting) => ({ ...meeting, link: link(meeting) })), held: recent.length, withSummary: recent.filter(({ hasSummary }) => hasSummary).length,
    summaries: recent.filter(({ hasSummary }) => hasSummary).slice(0, 4).map((meeting) => ({ ...meeting, link: link(meeting) })), openActions: actions.open, overdueActions: actions.overdue
  };
}

async function readIncidents(run) {
  const open = await run(`SELECT i.id, 'INC-' || i.number AS reference, i.title, i.severity, i.status, i.detected_at AS "detectedAt", o.full_name AS owner FROM public.incidents i LEFT JOIN public.profiles o ON o.id = i.owner_id WHERE ${OPEN_INCIDENT} ORDER BY i.severity, i.detected_at LIMIT 100`);
  const repeated = await run(
    `SELECT min(i.service) AS service, count(*)::int AS count, max(i.detected_at) AS last FROM public.incidents i WHERE i.service <> '' AND i.detected_at > now() - interval '90 days'
     GROUP BY lower(i.service) HAVING count(*) > 1 ORDER BY count DESC, service LIMIT 5`);
  return { open: open.map((incident) => ({ ...incident, link: incidentLink(incident.id) })), bySeverity: ['P0', 'P1', 'P2', 'P3'].map((severity) => ({ severity, count: open.filter((incident) => incident.severity === severity).length })), repeated };
}

async function readApprovals(run) {
  const [figures] = await run("SELECT count(*)::int AS pending, count(*) FILTER (WHERE r.due_at < now())::int AS overdue FROM public.requests r WHERE r.status = 'PENDING'");
  const byKind = await run("SELECT c.name, count(*)::int AS count FROM public.requests r JOIN public.request_categories c ON c.id = r.category_id WHERE r.status = 'PENDING' GROUP BY c.name ORDER BY count DESC, c.name");
  const oldest = await run(
    `SELECT r.id, 'REQ-' || lpad(r.number::text, 4, '0') AS reference, r.title, r.submitted_at AS at, r.due_at AS "dueAt", q.full_name AS requester, a.full_name AS approver FROM public.requests r JOIN public.profiles q ON q.id = r.requester_id
     LEFT JOIN public.request_stages s ON s.request_id = r.id AND s.status = 'CURRENT' LEFT JOIN public.profiles a ON a.id = s.approver_id WHERE r.status = 'PENDING' ORDER BY r.due_at LIMIT 5`);
  return { ...figures, byKind, oldest: oldest.map((request) => ({ ...request, link: requestLink(request.id) })) };
}

/** Personal automations of others are nobody else's business and are not counted. */
async function readAutomations(run) {
  const [figures] = await run(
    `SELECT (SELECT count(*) FROM public.workflows WHERE status = 'ACTIVE')::int AS active, count(*)::int AS runs, count(*) FILTER (WHERE r.status = 'SUCCEEDED')::int AS succeeded, count(*) FILTER (WHERE r.status = 'FAILED')::int AS failed,
       count(*) FILTER (WHERE r.attempts > 1)::int AS retried FROM public.workflow_runs r WHERE r.created_at > now() - interval '30 days'`);
  const failing = await run(
    `SELECT DISTINCT ON (w.id) w.id, w.name, r.id AS "runId", r.error, r.created_at AS at, (count(*) OVER (PARTITION BY w.id))::int AS failed FROM public.workflow_runs r JOIN public.workflows w ON w.id = r.workflow_id
     WHERE r.status = 'FAILED' AND r.created_at > now() - interval '7 days' ORDER BY w.id, r.created_at DESC`);
  return { ...figures, failing: failing.sort((a, b) => b.failed - a.failed).slice(0, 5).map((row) => ({ ...row, link: `/automation?run=${row.runId}` })) };
}

async function readMoney(run, today) {
  const values = [ACCEPTED, UNDECIDED];
  const totals = await run(
    `SELECT e.currency, sum(e.amount) FILTER (WHERE e.status = ANY($1) AND e.spent_on >= date_trunc('month', $3::date) - interval '5 months')::float8 AS approved, sum(e.amount) FILTER (WHERE e.status = ANY($2))::float8 AS waiting, sum(e.amount) FILTER (WHERE e.status = 'REIMBURSEMENT_PENDING')::float8 AS payable
     FROM public.expenses e WHERE e.status = ANY($1 || $2) GROUP BY e.currency ORDER BY count(*) DESC, e.currency`, [...values, today]);
  const months = await run(
    `SELECT to_char(e.spent_on, 'YYYY-MM') AS month, e.currency, x.id AS "projectId", COALESCE(x.name, 'No project') AS project, sum(e.amount)::float8 AS sum FROM public.expenses e LEFT JOIN public.projects x ON x.id = e.project_id
     WHERE e.status = ANY($1) AND e.spent_on >= date_trunc('month', $2::date) - interval '5 months' GROUP BY 1, 2, 3, 4 ORDER BY 1`, [ACCEPTED, today]);
  return { totals: totals.map(({ currency, approved, waiting, payable }) => ({ currency, approved: approved || 0, waiting: waiting || 0, payable: payable || 0 })), months };
}

/** What happened since yesterday at this time, from the records themselves. */
const readChanges = async (run) => (await run(
  `SELECT * FROM (
     SELECT 'Incident INC-' || i.number || ' was reported: ' || i.title AS text, '/incidents?incident=' || i.id AS link, i.detected_at AS at FROM public.incidents i WHERE i.detected_at > now() - interval '1 day'
     UNION ALL SELECT 'Incident INC-' || i.number || ' was solved: ' || i.title, '/incidents?incident=' || i.id, i.resolved_at FROM public.incidents i WHERE i.resolved_at > now() - interval '1 day'
     UNION ALL SELECT 'New project: ' || x.name, '/projects?project=' || x.id, x.created_at FROM public.projects x WHERE x.created_at > now() - interval '1 day'
     UNION ALL SELECT 'New goal: ' || g.title, '/goals?goal=' || g.id, g.created_at FROM public.goals g WHERE g.created_at > now() - interval '1 day' AND g.level <> 'INDIVIDUAL'
     UNION ALL SELECT 'Article published: ' || a.title, '/knowledge?article=' || a.id, v.created_at FROM public.kb_versions v JOIN public.kb_articles a ON a.id = v.article_id AND a.version = v.version WHERE v.created_at > now() - interval '1 day'
     UNION ALL SELECT 'Summary of the meeting "' || m.title || '" was written', '/meetings/' || m.id, w.summary_at FROM public.meeting_workspaces w JOIN public.meetings m ON m.id = w.meeting_id WHERE w.summary <> '' AND w.summary_at > now() - interval '1 day'
   ) changes ORDER BY at DESC LIMIT 12`));

/** Everything the leadership page shows, with the time it was read. */
export async function getInsights(user) {
  if (!isLeader(user)) throw httpError(403, 'This page is for the Founder, Admins and Founding Advisors.');
  const manages = isManager(user);
  const today = await workspaceToday();
  const parts = await readAs(user, async (run) => ({
    organization: await readOrganization(run, today), tasks: await readTasks(run, today, manages ? '/admin/tasks' : '/founding-advisor/tasks'), projects: await readProjects(run, today), meetings: await readMeetings(run, today),
    incidents: await readIncidents(run), changes: await readChanges(run), leave: await run('SELECT a.profile_id AS "profileId", a.starts_on::text AS "startsOn", a.ends_on::text AS "endsOn", a.effect, p.full_name FROM public.get_availability($1, $2) a JOIN public.profiles p ON p.id = a.profile_id', [today, addDays(today, 14)]),
    ...(manages && { approvals: await readApprovals(run), automations: await readAutomations(run), money: await readMoney(run, today) })
  }));
  const { leave, approvals = null, automations = null, money = null, ...rest } = parts;
  const figures = await incidentFigures(user);
  const [capacity, skillGaps, budgets] = [await getCapacity(user, { count: 1 }), await listSkillGaps(user), money && await listBudgets(user)];
  const isAway = ({ startsOn, endsOn, effect }) => effect !== 'REMOTE' && startsOn <= today && endsOn >= today;
  const states = capacity.people.map(({ id, full_name: name, periods: [week] }) => ({ id, full_name: name, state: week.state, planned: week.planned, available: week.available }));
  const insights = {
    at: new Date().toISOString(), today, ...rest, approvals, automations, money: money && { ...money, budgets },
    incidents: { ...rest.incidents, minutesToResolve: figures.minutesToResolve, last30Days: figures.last30Days },
    people: {
      away: new Set(leave.filter(isAway).map(({ profileId }) => profileId)).size, remote: new Set(leave.filter((row) => row.effect === 'REMOTE' && row.startsOn <= today && row.endsOn >= today).map(({ profileId }) => profileId)).size,
      leave: leave.filter(({ effect }) => effect !== 'REMOTE').map(({ profileId, full_name: name, startsOn, endsOn }) => ({ id: profileId, full_name: name, startsOn, endsOn })),
      workload: ['OVERLOADED', 'BALANCED', 'UNDERUSED', 'AWAY'].map((state) => ({ state, count: states.filter((row) => row.state === state).length })), overloaded: states.filter(({ state }) => state === 'OVERLOADED'),
      withoutEstimate: capacity.people.reduce((sum, { withoutEstimate }) => sum + withoutEstimate, 0), skillNeeds: skillGaps.length,
      skillGaps: skillGaps.filter(({ missing }) => missing).slice(0, 8).map(({ name, level, have, ...gap }) => ({ ...gap, skill: name, level: levelName(level), have: have.length }))
    }
  };
  return { ...insights, concerns: findConcerns(insights) };
}

const BRIEFING = `Write a briefing for the people who lead the organization, from numbered facts. Answer with an object with these lists: "changes", "risks", "overdue", "approvals", "projects", "incidents". Every entry is {"text": one short sentence, "facts": the ids of the facts it is based on, like ["F3"]}.
Put the most important first, at most 5 entries in a list, and leave a list empty when no fact fits. Combine facts that belong together. Every number must stand in the facts you name. Do not judge or rank people, do not guess reasons and do not give advice the facts do not support.`;

/** A briefing in sentences. A sentence without a source, or with a number its sources do not have, is left out. */
export async function writeBriefing(user) {
  const insights = await getInsights(user);
  const facts = factsOf(insights);
  const answer = await writeJson(user, { task: BRIEFING, material: facts.map(({ id, area, text, at }) => `${id} [${area}] ${text}${at ? ` (${new Date(at).toISOString()})` : ''}`).join('\n'), read: (value) => checkBriefing(value, facts) });
  if (!answer.sections.length) throw httpError(502, 'The AI wrote nothing that the records support. Please try again.');
  return { ...answer, at: insights.at };
}
