/** Pure calculations for the Project Hub. No React and no network, so they are cheap to test. */

export const TASK_STATUSES = [
  { value: 'TODO', label: 'To do' },
  { value: 'IN_PROGRESS', label: 'In progress' },
  { value: 'ON_HOLD', label: 'On hold' },
  { value: 'BLOCKED', label: 'Blocked' },
  { value: 'UNDER_REVIEW', label: 'In review' },
  { value: 'COMPLETED', label: 'Completed' },
  { value: 'CANCELLED', label: 'Cancelled' }
];

/** Board columns. `status` is what a task becomes when it is dropped there. */
export const BOARD_COLUMNS = [
  { status: 'TODO', label: 'To do', includes: ['TODO'] },
  { status: 'IN_PROGRESS', label: 'In progress', includes: ['IN_PROGRESS'] },
  { status: 'BLOCKED', label: 'Blocked / on hold', includes: ['BLOCKED', 'ON_HOLD'] },
  { status: 'UNDER_REVIEW', label: 'In review', includes: ['UNDER_REVIEW'] },
  { status: 'COMPLETED', label: 'Completed', includes: ['COMPLETED'] }
];

const PRIORITY_RANK = { URGENT: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
const HEALTH_RANK = { OFF_TRACK: 0, AT_RISK: 1, ON_TRACK: 2, CLOSED: 3 };
const DAY_MS = 86400000;

/** Date-only values are calendar days in the viewer's time zone, not UTC midnight. */
export function parseDay(value) {
  if (!value) return null;
  const date = new Date(String(value).length === 10 ? `${value}T00:00:00` : value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function toDayString(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** A due date counts until the end of that day. */
export function isPastDue(value, now = new Date()) {
  const due = parseDay(value);
  return Boolean(due) && toDayString(due) < toDayString(now);
}

export const isOpenTask = (task) => task.status !== 'COMPLETED' && task.status !== 'CANCELLED';
export const isOverdueTask = (task, now) => isOpenTask(task) && isPastDue(task.deadline, now);

/** The plan of a day is what is due on it. Today also holds unfinished work that is late or has no date. */
export function isInDayPlan(task, day, now = new Date()) {
  const due = parseDay(task.deadline);
  if (due && toDayString(due) === day) return task.status !== 'CANCELLED';
  return day === toDayString(now) && isOpenTask(task) && (!due || toDayString(due) < day);
}

/** open = todo + started. Blocked, on hold and in review count as started, so no task drops out of the numbers. */
export function summarizeTasks(tasks, now = new Date()) {
  const summary = { total: 0, completed: 0, open: 0, todo: 0, started: 0, overdue: 0, progress: 0 };
  for (const task of tasks) {
    if (task.status === 'CANCELLED') continue; // Dropped work must not hold progress below 100%.
    summary.total += 1;
    if (task.status === 'COMPLETED') summary.completed += 1;
    else {
      summary.open += 1;
      summary[task.status === 'TODO' ? 'todo' : 'started'] += 1;
    }
    if (isOverdueTask(task, now)) summary.overdue += 1;
  }
  summary.progress = summary.total ? Math.round((summary.completed / summary.total) * 100) : 0;
  return summary;
}

/** The same numbers from the totals the database gives everyone, also people who may not see the tasks. */
function summaryFromTotals({ todo = 0, started = 0, completed = 0, overdue = 0 }) {
  const open = todo + started;
  const total = open + completed;
  return { total, completed, open, todo, started, overdue, progress: total ? Math.round((completed / total) * 100) : 0 };
}

/** Health with the reasons behind it, so the badge can explain itself. */
export function getProjectHealth(project, summary, now = new Date()) {
  if (project.status === 'COMPLETED' || project.status === 'CANCELLED') {
    return { key: 'CLOSED', label: 'Closed', reasons: [] };
  }
  const reasons = [];
  const isLate = isPastDue(project.due_date, now);
  if (isLate) reasons.push('The target date has passed');
  if (summary.overdue) reasons.push(`${summary.overdue} overdue task${summary.overdue === 1 ? '' : 's'}`);

  const start = parseDay(project.start_date);
  const due = parseDay(project.due_date);
  if (!isLate && start && due && due > start && now > start && summary.total) {
    const elapsed = Math.min(100, ((now - start) / (due - start)) * 100);
    if (elapsed - summary.progress > 25) {
      reasons.push(`${Math.round(elapsed)}% of the time used, ${summary.progress}% of tasks done`);
    }
  }
  if (isLate || (summary.open && summary.overdue / summary.open >= 0.5)) return { key: 'OFF_TRACK', label: 'Off track', reasons };
  if (reasons.length) return { key: 'AT_RISK', label: 'At risk', reasons };
  return { key: 'ON_TRACK', label: 'On track', reasons: [] };
}

function groupBy(rows, key) {
  const groups = new Map();
  for (const row of rows) {
    const list = groups.get(row[key]);
    if (list) list.push(row);
    else groups.set(row[key], [row]);
  }
  return groups;
}

/** Projects with their progress. `overviews` are the rows of get_project_overview(). */
export function buildPortfolio(projects, overviews, now = new Date()) {
  const byProject = new Map(overviews.map((row) => [row.project_id, row]));
  return projects.map((project) => {
    const overview = byProject.get(project.id) || {};
    const summary = summaryFromTotals(overview);
    return {
      ...project, summary, health: getProjectHealth(project, summary, now),
      canOpen: Boolean(overview.can_open), isMine: Boolean(overview.is_mine), chatGroupId: overview.chat_group_id || null
    };
  });
}

const compareDates = (a, b) => (a || '9999') < (b || '9999') ? -1 : (a || '9999') > (b || '9999') ? 1 : 0;

const PROJECT_SORTS = {
  newest: (a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')),
  due: (a, b) => compareDates(a.due_date, b.due_date),
  priority: (a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority],
  health: (a, b) => HEALTH_RANK[a.health.key] - HEALTH_RANK[b.health.key] || compareDates(a.due_date, b.due_date),
  progress: (a, b) => b.summary.progress - a.summary.progress,
  name: (a, b) => a.name.localeCompare(b.name)
};

export function selectProjects(portfolio, { search = '', status = 'ALL', priority = 'ALL', health = 'ALL', mine = false, sort = 'newest' } = {}) {
  const q = search.trim().toLowerCase();
  return portfolio
    .filter((p) => (!q || `${p.name} ${p.description || ''} ${(p.departments || []).map((d) => d.name).join(' ')} ${p.owner?.full_name || ''}`.toLowerCase().includes(q))
      && (status === 'ALL' || p.status === status)
      && (priority === 'ALL' || p.priority === priority)
      && (health === 'ALL' || p.health.key === health)
      && (!mine || p.isMine))
    .sort(PROJECT_SORTS[sort] || PROJECT_SORTS.newest);
}

export function selectTasks(tasks, { search = '', assignee = 'ALL', priority = 'ALL', overdueOnly = false } = {}, now = new Date()) {
  const q = search.trim().toLowerCase();
  return tasks.filter((t) => (!q || `${t.title} ${t.description || ''} ${t.assignee?.full_name || ''}`.toLowerCase().includes(q))
    && (assignee === 'ALL' || t.assigned_to === assignee)
    && (priority === 'ALL' || t.priority === priority)
    && (!overdueOnly || isOverdueTask(t, now)));
}

/** Tasks per person, busiest first. */
export function getWorkload(tasks, now = new Date()) {
  return [...groupBy(tasks, 'assigned_to')]
    .map(([userId, rows]) => ({ userId, person: rows[0].assignee || null, ...summarizeTasks(rows, now) }))
    .sort((a, b) => b.open - a.open || b.overdue - a.overdue);
}

/** Positions rows on a shared scale (percentages) with month marks. Rows without dates are left out. */
export function buildTimeline(rows, now = new Date()) {
  const dated = rows
    .map((row) => {
      const end = parseDay(row.end) || parseDay(row.start);
      const start = parseDay(row.start) || end;
      return end && { ...row, start: start > end ? end : start, end };
    })
    .filter(Boolean);
  if (!dated.length) return { rows: [], marks: [], today: null };

  const min = Math.min(...dated.map((r) => r.start.getTime()));
  const max = Math.max(...dated.map((r) => r.end.getTime())) + DAY_MS;
  const span = max - min;
  const at = (time) => ((time - min) / span) * 100;

  const marks = [];
  const first = new Date(min);
  const months = Math.ceil(span / (DAY_MS * 30));
  const step = Math.max(1, Math.ceil(months / 8));
  for (let d = new Date(first.getFullYear(), first.getMonth() + 1, 1); d.getTime() < max; d = new Date(d.getFullYear(), d.getMonth() + step, 1)) {
    marks.push({ left: at(d.getTime()), date: d });
  }
  const today = now.getTime() >= min && now.getTime() <= max ? at(now.getTime()) : null;
  return {
    rows: dated.map((r) => ({ ...r, left: at(r.start.getTime()), width: Math.max(1, at(r.end.getTime() + DAY_MS) - at(r.start.getTime())) })),
    marks,
    today
  };
}

/** Moves a date by the distance between two project start dates. */
export function shiftDay(value, fromStart, toStart) {
  const date = parseDay(value);
  const from = parseDay(fromStart);
  const to = parseDay(toStart);
  if (!date || !from || !to) return value || null;
  date.setDate(date.getDate() + Math.round((to - from) / DAY_MS));
  return toDayString(date);
}

/** CSV text. Cells that a spreadsheet would run as a formula are neutralised. */
export function toCsv(headers, rows) {
  const cell = (value) => {
    let text = String(value ?? '');
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return [headers, ...rows].map((row) => row.map(cell).join(',')).join('\r\n');
}

/**
 * The rows for a copy of a project. Work restarts from the beginning: statuses are reset and every
 * date moves by the same distance as the start date.
 */
export function planProjectCopy({ project, tasks, milestones, ownerId, now = new Date() }) {
  const start = toDayString(now);
  const move = (day) => shiftDay(day, project.start_date, start);
  return {
    project: {
      ...project,
      name: `${project.name.slice(0, 113)} (copy)`,
      status: 'PLANNING',
      start_date: project.start_date ? start : null,
      due_date: move(project.due_date)
    },
    milestones: milestones.map((m) => ({
      title: m.title, description: m.description || '', status: 'PENDING', due_date: move(m.due_date), sort_order: m.sort_order || 0, created_by: ownerId
    })),
    tasks: tasks.filter((t) => t.status !== 'CANCELLED').map((t) => ({
      title: t.title, description: t.description || '', priority: t.priority, status: 'TODO', estimated_hours: t.estimated_hours ?? null,
      deadline: move(String(t.deadline).slice(0, 10)),
      // Work of someone who has left goes to the person making the copy.
      assigned_to: t.assignee?.is_active === false ? ownerId : t.assigned_to, assigned_by: ownerId, department_id: t.department_id || null
    }))
  };
}
