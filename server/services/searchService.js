/** One search over the whole workspace. It reads as the person, so row level security decides what can be found. */
import { readAs } from '../db.js';
import { readChoice, readText } from '../utils/fields.js';
import { httpError } from '../utils/httpError.js';

const DATE = (value) => `to_char(${value}, 'DD Mon YYYY')`;
const words = (value) => `initcap(replace(${value}, '_', ' '))`;

/**
 * kind: [heading, SELECT id, title, detail, link and at, columns that are searched]. The first column counts most.
 * Details hold nothing that a list of the module would not show.
 */
const KINDS = {
  tasks: ['Tasks', `SELECT x.id, x.title, concat_ws(', ', CASE x.status::text WHEN 'TODO' THEN 'To do' ELSE ${words('x.status::text')} END, p.full_name, 'due ' || ${DATE('x.deadline')}) AS detail, '/tasks/' || x.id AS link, x.updated_at AS at
    FROM public.tasks x LEFT JOIN public.profiles p ON p.id = x.assigned_to`, ['x.title', 'x.description']],
  projects: ['Projects', `SELECT x.id, x.name AS title, concat_ws(', ', ${words('x.status')}, 'due ' || ${DATE('x.due_date')}) AS detail, '/projects?project=' || x.id AS link, x.updated_at AS at FROM public.projects x`, ['x.name', 'x.description']],
  people: ['People', `SELECT x.id, x.full_name AS title, concat_ws(', ', ${words('x.role::text')}, (SELECT string_agg(d.name, ', ' ORDER BY d.name) FROM public.department_members m JOIN public.departments d ON d.id = m.department_id WHERE m.user_id = x.id)) AS detail, '/profile/' || x.id AS link, x.created_at AS at
    FROM public.profiles x`, ['x.full_name'], 'x.is_active'],
  departments: ['Departments', `SELECT x.id, x.name AS title, left(x.description, 120) AS detail, '/leave?view=calendar&department=' || x.id AS link, x.created_at AS at FROM public.departments x`, ['x.name', 'x.description']],
  meetings: ['Meetings', `SELECT x.id, x.title, concat_ws(', ', ${DATE("x.start_time AT TIME ZONE COALESCE((SELECT timezone FROM public.workspace_settings), 'UTC')")}, CASE WHEN x.status = 'CANCELLED' THEN 'cancelled' END) AS detail, '/meetings/' || x.id AS link, x.start_time AS at
    FROM public.meetings x LEFT JOIN public.meeting_workspaces w ON w.meeting_id = x.id`, ['x.title', 'x.description', 'w.notes']],
  articles: ['Articles', `SELECT x.id, x.title, s.name AS detail, '/knowledge?article=' || x.id AS link, x.published_at AS at FROM public.kb_articles x JOIN public.kb_spaces s ON s.id = x.space_id`, ['x.title', "array_to_string(x.tags, ' ')", 'x.body'], 'x.version > 0 AND NOT x.is_archived'],
  requests: ['Requests', `SELECT x.id, x.title, concat_ws(', ', 'REQ-' || lpad(x.number::text, 4, '0'), ${words('x.status')}, p.full_name) AS detail, '/requests?request=' || x.id AS link, x.updated_at AS at
    FROM public.requests x JOIN public.profiles p ON p.id = x.requester_id`, ['x.title', "'REQ-' || lpad(x.number::text, 4, '0')", 'x.description']],
  incidents: ['Incidents', `SELECT x.id, x.title, concat_ws(', ', 'INC-' || x.number, x.severity, ${words('x.status')}) AS detail, '/incidents?incident=' || x.id AS link, x.detected_at AS at FROM public.incidents x`, ['x.title', "'INC-' || x.number", 'x.service', 'x.description']],
  clients: ['Clients', `SELECT x.id, x.name AS title, concat_ws(', ', ${words('x.status')}, NULLIF(x.industry, '')) AS detail, '/clients?client=' || x.id AS link, x.created_at AS at FROM public.clients x`, ['x.name', 'x.industry', 'x.notes', "(SELECT string_agg(k.full_name, ' ') FROM public.client_contacts k WHERE k.client_id = x.id)"]],
  journeys: ['Joining and leaving', `SELECT x.id, x.full_name AS title, concat_ws(', ', CASE x.kind WHEN 'ONBOARDING' THEN 'joins on ' ELSE 'leaves on ' END || ${DATE('x.day')}, ${words('x.status')}) AS detail, '/lifecycle?journey=' || x.id AS link, x.created_at AS at FROM public.journeys x`, ['x.full_name', "CASE x.kind WHEN 'ONBOARDING' THEN 'joining onboarding' ELSE 'leaving offboarding' END"]],
  skills: ['Skills', `SELECT x.id, x.name AS title, (SELECT count(*) || CASE count(*) WHEN 1 THEN ' person' ELSE ' people' END FROM public.get_skill_levels() l WHERE l.skill_id = x.id) AS detail, '/skills?tab=directory&skill=' || x.id AS link, x.created_at AS at FROM public.skills x`, ['x.name', 'x.description']],
  learning: ['Learning paths', `SELECT x.id, x.title, left(x.objective, 120) AS detail, '/skills?tab=learning&path=' || x.id AS link, x.created_at AS at FROM public.learning_paths x`, ['x.title', 'x.objective']],
  expenses: ['Expenses', `SELECT x.id, x.title, concat_ws(', ', 'EXP-' || lpad(x.number::text, 4, '0'), x.amount || ' ' || x.currency, p.full_name, ${words('x.status')}) AS detail, '/expenses?expense=' || x.id AS link, x.created_at AS at
    FROM public.expenses x LEFT JOIN public.profiles p ON p.id = x.profile_id`, ['x.title', "'EXP-' || lpad(x.number::text, 4, '0')", 'x.purpose']],
  goals: ['Goals', `SELECT x.id, x.title, concat_ws(', ', p.full_name, 'until ' || ${DATE('x.target_on')}) AS detail, '/goals?goal=' || x.id AS link, x.created_at AS at FROM public.goals x LEFT JOIN public.profiles p ON p.id = x.owner_id`,
    ['x.title', 'x.description', "(SELECT string_agg(r.title, ' ') FROM public.key_results r WHERE r.goal_id = x.id)"]],
  time: ['Time records', `SELECT x.id, COALESCE(NULLIF(x.description, ''), t.title, y.name, 'Time') AS title, concat_ws(', ', p.full_name, ${DATE('x.work_date')}, round(x.seconds / 3600.0, 1) || ' h') AS detail, '/time?week=' || x.work_date || '&person=' || x.profile_id AS link, x.created_at AS at
    FROM public.time_entries x JOIN public.profiles p ON p.id = x.profile_id LEFT JOIN public.tasks t ON t.id = x.task_id LEFT JOIN public.projects y ON y.id = x.project_id`, ['x.description', 't.title', 'y.name']]
};
export const SEARCH_KINDS = Object.keys(KINDS);

const FEW = 5;
const MANY = 30;
const pattern = (value) => `%${value.replace(/[\\%_]/g, '\\$&')}%`;

/** Every word has to appear somewhere. Titles that begin with the text come first, then titles that contain it, then the newest. */
export async function searchWorkspace(user, { q, kind } = {}) {
  const text = readText(q, 'The search', { required: true, max: 100 });
  if (text.length < 2) throw httpError(400, 'Write at least 2 characters.');
  const kinds = kind ? [readChoice(kind, SEARCH_KINDS, 'The kind')] : SEARCH_KINDS;
  const parts = [...new Set(text.toLowerCase().split(/\s+/))].slice(0, 6);
  const limit = kind ? MANY : FEW;
  const values = [pattern(text), pattern(text).slice(1), ...parts.map(pattern)];
  return readAs(user, async (run) => {
    const groups = [];
    for (const name of kinds) { // one connection, so one after the other
      const [label, select, columns, condition = 'true'] = KINDS[name];
      const all = `concat_ws(' ', ${columns.join(', ')})`;
      const rows = await run(
        `${select} WHERE ${condition} AND ${parts.map((_, index) => `${all} ILIKE $${index + 3}`).join(' AND ')} ORDER BY (${columns[0]} ILIKE $2) DESC NULLS LAST, (${columns[0]} ILIKE $1) DESC NULLS LAST, at DESC NULLS LAST LIMIT ${limit + 1}`, values);
      if (rows.length) groups.push({ kind: name, label, hasMore: rows.length > limit, items: rows.slice(0, limit).map(({ id, title, detail, link }) => ({ id, title, detail: detail || '', link })) });
    }
    return groups;
  });
}
