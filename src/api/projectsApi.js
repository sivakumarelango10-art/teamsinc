import { supabase } from './supabase.js';
import { deleteRow } from './deleteRow.js';
import { cleanUpDeletedFiles } from './storageCleanupApi.js';
import { planProjectCopy, TASK_STATUSES, toDayString } from '../utils/projectMetrics.js';

const PROJECT_SELECT = '*, owner:profiles!projects_owner_id_fkey(id, full_name, email, role, avatar_url), departments:project_departments(department:departments(id, name))';
const TASK_SELECT = '*, assignee:profiles!tasks_assigned_to_fkey(id, full_name, email, avatar_url, is_active), department:departments(id, name)';
const MEMBER_SELECT = 'id, project_id, user_id, member_role, created_at, profile:profiles!project_members_user_id_fkey(id, full_name, email, role, avatar_url, is_active)';

const PROJECT_FIELDS = ['name', 'description', 'status', 'priority', 'start_date', 'due_date'];
const TASK_FIELDS = ['title', 'description', 'assigned_to', 'priority', 'status', 'deadline', 'estimated_hours'];
const MILESTONE_FIELDS = ['title', 'description', 'status', 'due_date', 'sort_order'];
const NULL_WHEN_EMPTY = ['start_date', 'due_date'];

/** The allowed fields of `values`. Empty dates are stored as null, texts are trimmed. */
const pick = (values, fields) => Object.fromEntries(fields.filter((field) => values[field] !== undefined).map((field) => [
  field,
  NULL_WHEN_EMPTY.includes(field) ? values[field] || null : typeof values[field] === 'string' ? values[field].trim() : values[field]
]));

/** The rows of a query. Failures, also those of row security, are thrown. */
async function run(query) {
  const { data, error } = await query;
  if (error) throw error;
  return data;
}

function requireName(value, what) {
  if (value !== undefined && value.length < 2) throw new Error(`${what} must contain at least 2 characters.`);
}

function requireDateOrder({ start_date: start, due_date: due }) {
  if (start && due && due < start) throw new Error('The due date cannot be earlier than the start date.');
}

const toProject = (row) => ({ ...row, departments: row.departments.map((link) => link.department).filter(Boolean) });

export const projectsApi = {
  getProjects: async () => (await run(supabase.from('projects').select(PROJECT_SELECT).order('created_at', { ascending: false }))).map(toProject),

  /**
   * Creates a project, or changes the one with this id, together with its departments and team.
   * `member_ids` join the team; nobody is taken out. Either everything is saved or nothing.
   */
  async saveProject(id, { department_ids: departmentIds, member_ids: memberIds = [], ...input }) {
    const project = pick({ name: '', ...input }, PROJECT_FIELDS);
    requireName(project.name, 'Project name');
    requireDateOrder(project);
    const savedId = await run(supabase.rpc('save_project', {
      p_project_id: id, p_project: project, p_department_ids: departmentIds, p_member_ids: memberIds
    }));
    return toProject(await run(supabase.from('projects').select(PROJECT_SELECT).eq('id', savedId).single()));
  },

  async deleteProject(id) {
    await deleteRow('projects', id);
    cleanUpDeletedFiles(); // the photos and videos of its showcase
  },

  /** Copies a project with its team, milestones and open tasks. */
  async duplicateProject(project, ownerId) {
    const [tasks, members, milestones] = await Promise.all([
      this.getProjectTasks(project.id), this.getProjectMembers(project.id), this.getProjectMilestones(project.id)
    ]);
    const plan = planProjectCopy({ project, tasks, milestones, ownerId });
    const copy = await this.saveProject(null, {
      ...plan.project,
      department_ids: project.departments.map((department) => department.id),
      member_ids: members.filter((member) => member.profile?.is_active).map((member) => member.user_id)
    });
    const inCopy = (rows) => rows.map((row) => ({ ...row, project_id: copy.id }));
    try {
      if (plan.milestones.length) await run(supabase.from('project_milestones').insert(inCopy(plan.milestones)));
      if (plan.tasks.length) await run(supabase.from('tasks').insert(inCopy(plan.tasks)));
    } catch (error) {
      // Tasks go in last and all at once, so the unfinished copy holds nothing worth keeping.
      await this.deleteProject(copy.id).catch((cleanupError) => console.error('The unfinished copy could not be removed:', cleanupError));
      throw error;
    }
    return copy;
  },

  /** Progress of every project as totals, and what the signed-in person may do there. */
  getProjectOverviews: () => run(supabase.rpc('get_project_overview', { p_today: toDayString(new Date()) })),

  getProjectTasks: (projectId) => run(
    supabase.from('tasks').select(TASK_SELECT).eq('project_id', projectId).order('created_at', { ascending: false })
  ),

  async createProjectTask(projectId, input) {
    const task = {
      ...pick({ title: '', ...input }, TASK_FIELDS), project_id: projectId, assigned_by: input.assigned_by, department_id: input.department_id || null
    };
    requireName(task.title, 'Task title');
    if (!task.assigned_to || !task.deadline) throw new Error('Choose who does the task and when it is due.');
    return run(supabase.from('tasks').insert(task).select(TASK_SELECT).single());
  },

  async updateProjectTask(taskId, updates) {
    const changes = pick(updates, TASK_FIELDS);
    requireName(changes.title, 'Task title');
    return run(supabase.from('tasks').update(changes).eq('id', taskId).select(TASK_SELECT).single());
  },

  async updateProjectTaskStatus(taskId, status) {
    if (!TASK_STATUSES.some((item) => item.value === status)) throw new Error('Invalid task status.');
    return run(supabase.from('tasks').update({ status, updated_at: new Date().toISOString() }).eq('id', taskId).select('id, status').single());
  },

  deleteProjectTask: (taskId) => deleteRow('tasks', taskId),

  getProjectMembers: (projectId) => run(supabase.from('project_members').select(MEMBER_SELECT).eq('project_id', projectId).order('created_at')),

  async addProjectMembers(projectId, userIds) {
    const members = [...new Set(userIds)].map((userId) => ({ project_id: projectId, user_id: userId, member_role: 'CONTRIBUTOR' }));
    if (members.length) await run(supabase.from('project_members').upsert(members, { onConflict: 'project_id,user_id', ignoreDuplicates: true }));
  },

  updateProjectMemberRole: (memberId, role) => run(
    supabase.from('project_members').update({ member_role: role }).eq('id', memberId).select('id').single()
  ),

  removeProjectMember: (memberId) => deleteRow('project_members', memberId),

  getProjectMilestones: (projectId) => run(
    supabase.from('project_milestones').select('*').eq('project_id', projectId).order('sort_order').order('due_date')
  ),

  async createProjectMilestone(projectId, input) {
    const milestone = { ...pick({ title: '', ...input }, MILESTONE_FIELDS), project_id: projectId, created_by: input.created_by };
    requireName(milestone.title, 'Milestone title');
    return run(supabase.from('project_milestones').insert(milestone).select('*').single());
  },

  async updateProjectMilestone(id, updates) {
    const changes = pick(updates, MILESTONE_FIELDS);
    requireName(changes.title, 'Milestone title');
    return run(supabase.from('project_milestones').update(changes).eq('id', id).select('*').single());
  },

  deleteProjectMilestone: (id) => deleteRow('project_milestones', id)
};
