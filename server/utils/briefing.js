/** Turns the figures of the leadership page into single facts, and checks that a briefing says nothing else. No database and no network. */
import { showMoney } from '../../src/utils/clients.js';

export const AREAS = { changes: 'What changed', risks: 'Risks', overdue: 'Overdue work', approvals: 'Waiting for a decision', projects: 'Projects', incidents: 'Incidents' };
const showDay = (day) => new Date(`${String(day).slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** What needs somebody, the most serious first. Every entry comes from one record or one count and leads to it. */
export function findConcerns({ incidents, projects, approvals, tasks, meetings, automations, money, people }) {
  const list = [];
  const add = (area, tone, text, detail, link, at = null) => list.push({ area, tone, text, detail, link, at });
  for (const incident of incidents.open.filter(({ severity }) => ['P0', 'P1'].includes(severity))) {
    add('incidents', 'bad', `${incident.reference} ${incident.title}`, `${incident.severity}, ${incident.status.toLowerCase()}${incident.owner ? '' : ', nobody has taken it'}`, incident.link, incident.detectedAt);
  }
  for (const project of projects.concerns.filter(({ health }) => health === 'OFF_TRACK')) add('projects', 'bad', `${project.name} is off track`, project.reasons.join('. '), project.link);
  for (const milestone of projects.overdueMilestones) add('overdue', 'bad', `Milestone "${milestone.title}" is late`, `${milestone.project}, was due ${showDay(milestone.dueDate)}`, milestone.link);
  if (tasks.overdue) add('overdue', 'bad', `${plural(tasks.overdue, 'task is', 'tasks are')} overdue`, `Of ${plural(tasks.open, 'open task')}`, tasks.link);
  if (approvals?.overdue) add('approvals', 'bad', `${plural(approvals.overdue, 'decision is', 'decisions are')} late`, `Of ${plural(approvals.pending, 'request')} that wait`, '/requests?box=overdue');
  for (const project of projects.concerns.filter(({ health }) => health === 'AT_RISK')) add('projects', 'warn', `${project.name} is at risk`, project.reasons.join('. '), project.link);
  for (const task of tasks.blocked) add('risks', 'warn', `"${task.title}" is ${task.status === 'BLOCKED' ? 'blocked' : 'on hold'}`, `Due ${showDay(task.deadline)}${task.project ? `, ${task.project}` : ''}`, task.link);
  for (const failure of automations?.failing || []) add('risks', 'warn', `The automation "${failure.name}" failed ${plural(failure.failed, 'time')} in 7 days`, failure.error, failure.link, failure.at);
  for (const budget of (money?.budgets || []).filter(({ spent, waiting, amount }) => spent + waiting > amount)) {
    add('risks', 'warn', `${budget.projectName} ${budget.spent > budget.amount ? 'is above its budget' : 'would go above its budget'}`, `${showMoney(budget.spent, budget.currency)} approved and ${showMoney(budget.waiting, budget.currency)} waiting, of ${showMoney(budget.amount, budget.currency)}`, '/expenses?tab=report');
  }
  if (people.overloaded.length) add('risks', 'warn', `${plural(people.overloaded.length, 'person has', 'people have')} more planned work than time this week`, 'Move or postpone some of it', '/capacity');
  if (meetings.overdueActions) add('overdue', 'warn', `${plural(meetings.overdueActions, 'follow-up')} of meetings ${meetings.overdueActions === 1 ? 'is' : 'are'} late`, `Of ${meetings.openActions} open`, '/meetings');
  for (const gap of people.skillGaps) add('risks', 'warn', `${gap.team} needs ${gap.missing} more with ${gap.skill}`, `${gap.have} of ${gap.people} at the level "${gap.level}"`, gap.link);
  return list.map((concern, index) => ({ key: `c${index + 1}`, ...concern }));
}

/** Everything a briefing may use: [{ id, area, text, link, at }]. */
export function factsOf(insights) {
  const { concerns, changes, organization, approvals, projects, tasks, meetings, incidents, people, automations, money } = insights;
  const facts = [
    ...changes.map(({ text, link, at }) => ({ area: 'changes', text, link, at })),
    ...concerns.slice(0, 40).map(({ area, text, detail, link, at }) => ({ area, text: detail ? `${text}. ${detail}` : text, link, at })),
    { area: 'projects', text: `${plural(projects.active, 'active project')}: ${projects.onTrack} on track, ${projects.atRisk} at risk, ${projects.offTrack} off track`, link: '/projects' },
    { area: 'overdue', text: `${plural(tasks.open, 'open task')}, ${tasks.overdue} of them overdue, ${tasks.dueSoon} due in the next 7 days`, link: tasks.link },
    { area: 'incidents', text: `${plural(incidents.open.length, 'open incident')}, ${plural(incidents.last30Days, 'incident')} in the last 30 days`, link: '/incidents' },
    { area: 'changes', text: `${plural(meetings.upcoming.length, 'meeting')} in the next 7 days`, link: '/meetings' },
    { area: 'risks', text: `${people.away} of ${plural(organization.people, 'person', 'people')} away today`, link: '/leave?view=calendar' }
  ];
  if (approvals) facts.push({ area: 'approvals', text: `${plural(approvals.pending, 'request')} waiting for a decision, ${approvals.overdue} of them late`, link: '/requests?box=all' }, ...approvals.oldest.map((request) => ({ area: 'approvals', text: `${request.reference} ${request.title} by ${request.requester}, ${request.approver ? `waits for ${request.approver}` : 'waits for a decision'}`, link: request.link, at: request.at })));
  if (automations) facts.push({ area: 'changes', text: `Automations ran ${plural(automations.runs, 'time')} in 30 days: ${automations.succeeded} successful, ${automations.failed} failed`, link: '/automation?tab=runs' });
  for (const row of money?.totals || []) if (row.payable) facts.push({ area: 'approvals', text: `${showMoney(row.payable, row.currency)} approved and not paid back yet`, link: '/expenses?tab=payable' });
  return facts.map((fact, index) => ({ id: `F${index + 1}`, at: null, ...fact }));
}

const numbersIn = (text) => (String(text).match(/\d+(?:[.,]\d+)*/g) || []).map((number) => number.replaceAll(',', ''));

/**
 * Keeps only statements that name their facts and use no other number than these facts do.
 * Returns { sections: [{ key, title, items: [{ text, sources }] }], dropped }.
 */
export function checkBriefing(answer, facts) {
  const known = new Map(facts.map((fact) => [fact.id, fact]));
  let dropped = 0;
  const sections = Object.entries(AREAS).map(([key, title]) => {
    const said = Array.isArray(answer?.[key]) ? answer[key].slice(0, 8) : [];
    const items = said.flatMap((item) => {
      const text = typeof item?.text === 'string' ? item.text.trim().slice(0, 400) : '';
      const sources = [...new Set(Array.isArray(item?.facts) ? item.facts : [])].map((id) => known.get(id)).filter(Boolean);
      const allowed = new Set(sources.flatMap((fact) => numbersIn(fact.text)));
      if (text && sources.length && numbersIn(text).every((number) => allowed.has(number))) return [{ text, sources }];
      dropped += 1;
      return [];
    });
    return { key, title, items };
  });
  return { sections: sections.filter(({ items }) => items.length), dropped };
}
