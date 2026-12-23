import { supabase } from './supabase.js';
import { shiftDay, TASK_STATUSES, toDayString } from '../utils/projectMetrics.js';

const STORAGE = {
  PROJECTS: 'teamsync_projects',
  MEMBERS: 'teamsync_project_members',
  MILESTONES: 'teamsync_project_milestones',
  TASKS: 'teamsync_project_tasks'
};

const memoryStore = new Map();

function readLocal(key) {
  try {
    const raw = typeof localStorage !== 'undefined'
      ? localStorage.getItem(key)
      : memoryStore.get(key);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function writeLocal(key, value) {
  try {
    const raw = JSON.stringify(value);
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, raw);
    else memoryStore.set(key, raw);
  } catch (error) {
    console.warn('Project workspace local storage is unavailable:', error);
  }
}

function localId(prefix) {
  return prefix + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
}

const PROJECT_FIELDS = [
  'name', 'description', 'status', 'priority',
  'start_date', 'due_date', 'department_id'
];

const TASK_SELECT = '*, assignee:profiles!tasks_assigned_to_fkey(id, full_name, email, avatar_url), department:departments(id, name)';
const TASK_FIELDS = ['title', 'description', 'assigned_to', 'priority', 'status', 'deadline'];

export const projectsApi = {
  async getProjects() {
    if (supabase) {
      const { data, error } = await supabase
        .from('projects')
        .select('*, owner:profiles!projects_owner_id_fkey(id, full_name, email, role, avatar_url), department:departments(id, name)')
        .order('created_at', { ascending: false });
      if (error) throw error;
      return data || [];
    }
    return readLocal(STORAGE.PROJECTS).sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  },

  async createProject(input) {
    const payload = {
      name: String(input.name || '').trim(),
      description: String(input.description || '').trim(),
      status: input.status || 'PLANNING',
      priority: input.priority || 'MEDIUM',
      start_date: input.start_date || null,
      due_date: input.due_date || null,
      department_id: input.department_id || null,
      owner_id: input.owner_id
    };
    if (payload.name.length < 2) throw new Error('Project name must contain at least 2 characters.');
    if (!payload.owner_id) throw new Error('A project owner is required.');
    if (payload.start_date && payload.due_date && payload.due_date < payload.start_date) {
      throw new Error('The due date cannot be earlier than the start date.');
    }

    if (supabase) {
      const { data, error } = await supabase.from('projects').insert(payload).select(
        '*, owner:profiles!projects_owner_id_fkey(id, full_name, email, role, avatar_url), department:departments(id, name)'
      ).single();
      if (error) throw error;
      return data;
    }

    const project = {
      id: localId('project'),
      ...payload,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    };
    const rows = readLocal(STORAGE.PROJECTS);
    rows.unshift(project);
    writeLocal(STORAGE.PROJECTS, rows);
    return project;
  },

  async updateProject(id, updates) {
    const payload = Object.fromEntries(PROJECT_FIELDS
      .filter((field) => Object.prototype.hasOwnProperty.call(updates, field))
      .map((field) => [field, updates[field] || (field === 'department_id' || field.endsWith('_date') ? null : '')]));
    if (payload.name !== undefined && String(payload.name).trim().length < 2) {
      throw new Error('Project name must contain at least 2 characters.');
    }
    if (supabase) {
      const { data, error } = await supabase.from('projects').update(payload).eq('id', id)
        .select('*, owner:profiles!projects_owner_id_fkey(id, full_name, email, role, avatar_url), department:departments(id, name)').single();
      if (error) throw error;
      return data;
    }
    const rows = readLocal(STORAGE.PROJECTS).map((project) => project.id === id
      ? { ...project, ...payload, updated_at: new Date().toISOString() }
      : project);
    writeLocal(STORAGE.PROJECTS, rows);
    return rows.find((project) => project.id === id) || null;
  },

  async deleteProject(id) {
    if (supabase) {
      const { error } = await supabase.from('projects').delete().eq('id', id);
      if (error) throw error;
      return true;
    }
    writeLocal(STORAGE.PROJECTS, readLocal(STORAGE.PROJECTS).filter((project) => project.id !== id));
    writeLocal(STORAGE.MEMBERS, readLocal(STORAGE.MEMBERS).filter((member) => member.project_id !== id));
    writeLocal(STORAGE.MILESTONES, readLocal(STORAGE.MILESTONES).filter((milestone) => milestone.project_id !== id));
    writeLocal(STORAGE.TASKS, readLocal(STORAGE.TASKS).filter((task) => task.project_id !== id));
    return true;
  },

  /**
   * Copies a project with its team, milestones and tasks. Work restarts from the beginning: statuses
   * are reset and every date moves by the same distance as the start date.
   */
  async duplicateProject(project, ownerId) {
    const start = toDayString(new Date());
    const move = (day) => shiftDay(day, project.start_date, start);
    const [tasks, members, milestones] = await Promise.all([
      this.getProjectTasks(project.id), this.getProjectMembers(project.id), this.getProjectMilestones(project.id)
    ]);
    const copy = await this.createProject({
      ...project,
      name: `${project.name.slice(0, 113)} (copy)`,
      status: 'PLANNING',
      start_date: project.start_date ? start : null,
      due_date: move(project.due_date),
      owner_id: ownerId
    });
    const milestoneRows = milestones.map((m) => ({
      project_id: copy.id, title: m.title, description: m.description || '', status: 'PENDING',
      due_date: move(m.due_date), sort_order: m.sort_order || 0, created_by: ownerId
    }));
    const taskRows = tasks.filter((t) => t.status !== 'CANCELLED').map((t) => ({
      project_id: copy.id, title: t.title, description: t.description || '', priority: t.priority, status: 'TODO',
      deadline: move(String(t.deadline).slice(0, 10)), assigned_to: t.assigned_to, assigned_by: ownerId, department_id: t.department_id || null
    }));

    try {
      await this.addProjectMembers(copy.id, members.map((m) => m.user_id).filter((id) => id !== ownerId));
      if (supabase) {
        for (const [table, rows] of [['project_milestones', milestoneRows], ['tasks', taskRows]]) {
          if (!rows.length) continue;
          const { error } = await supabase.from(table).insert(rows);
          if (error) throw error;
        }
      } else {
        for (const row of milestoneRows) await this.createProjectMilestone(copy.id, row);
        for (const row of taskRows) await this.createProjectTask(copy.id, row);
      }
    } catch (error) {
      // Tasks go in last and all at once, so the unfinished copy holds nothing worth keeping.
      await this.deleteProject(copy.id).catch(() => {});
      throw error;
    }
    return copy;
  },

  async getProjectTaskSummaries() {
    if (supabase) {
      const { data, error } = await supabase.from('tasks')
        .select('id, project_id, status, deadline, assigned_to')
        .not('project_id', 'is', null);
      if (error) throw error;
      return data || [];
    }
    return readLocal(STORAGE.TASKS).map(({ id, project_id, status, deadline, assigned_to }) => ({
      id, project_id, status, deadline, assigned_to
    }));
  },

  async getProjectTasks(projectId) {
    if (supabase) {
      const { data, error } = await supabase.from('tasks')
        .select(TASK_SELECT)
        .eq('project_id', projectId)
        .order('created_at', { ascending: false });
      if (error) throw error;
      return data || [];
    }
    return readLocal(STORAGE.TASKS).filter((task) => task.project_id === projectId);
  },

  async createProjectTask(projectId, input) {
    const payload = {
      project_id: projectId,
      title: String(input.title || '').trim(),
      description: String(input.description || '').trim(),
      assigned_to: input.assigned_to,
      assigned_by: input.assigned_by,
      department_id: input.department_id || null,
      priority: input.priority || 'MEDIUM',
      status: input.status || 'TODO',
      deadline: input.deadline
    };
    if (payload.title.length < 2) throw new Error('Task title must contain at least 2 characters.');
    if (!payload.assigned_to || !payload.assigned_by || !payload.deadline) {
      throw new Error('Assignee, creator, and due date are required.');
    }
    if (supabase) {
      const { data, error } = await supabase.from('tasks').insert(payload)
        .select(TASK_SELECT)
        .single();
      if (error) throw error;
      return data;
    }
    const task = { id: localId('project-task'), ...payload, created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
    const rows = readLocal(STORAGE.TASKS);
    rows.unshift(task);
    writeLocal(STORAGE.TASKS, rows);
    return task;
  },

  async updateProjectTask(taskId, updates) {
    const payload = Object.fromEntries(TASK_FIELDS.filter((field) => field in updates).map((field) => [field, updates[field]]));
    if (payload.title !== undefined && String(payload.title).trim().length < 2) throw new Error('Task title must contain at least 2 characters.');
    if (supabase) {
      const { data, error } = await supabase.from('tasks').update(payload).eq('id', taskId).select(TASK_SELECT).single();
      if (error) throw error;
      return data;
    }
    const rows = readLocal(STORAGE.TASKS).map((task) => task.id === taskId ? { ...task, ...payload, updated_at: new Date().toISOString() } : task);
    writeLocal(STORAGE.TASKS, rows);
    return rows.find((task) => task.id === taskId) || null;
  },

  async updateProjectTaskStatus(taskId, status) {
    if (!TASK_STATUSES.some((item) => item.value === status)) throw new Error('Invalid task status.');
    if (supabase) {
      const { data, error } = await supabase.from('tasks').update({ status, updated_at: new Date().toISOString() })
        .eq('id', taskId).select('id, project_id, status, deadline').single();
      if (error) throw error;
      return data;
    }
    const rows = readLocal(STORAGE.TASKS).map((task) => task.id === taskId
      ? { ...task, status, updated_at: new Date().toISOString() }
      : task);
    writeLocal(STORAGE.TASKS, rows);
    return rows.find((task) => task.id === taskId) || null;
  },

  async deleteProjectTask(taskId) {
    if (supabase) {
      const { error } = await supabase.from('tasks').delete().eq('id', taskId);
      if (error) throw error;
      return true;
    }
    writeLocal(STORAGE.TASKS, readLocal(STORAGE.TASKS).filter((task) => task.id !== taskId));
    return true;
  },

  async getProjectMembers(projectId) {
    if (supabase) {
      const { data, error } = await supabase.from('project_members')
        .select('id, project_id, user_id, member_role, created_at, profile:profiles!project_members_user_id_fkey(id, full_name, email, role, avatar_url)')
        .eq('project_id', projectId)
        .order('created_at', { ascending: true });
      if (error) throw error;
      return data || [];
    }
    return readLocal(STORAGE.MEMBERS).filter((member) => member.project_id === projectId);
  },

  async addProjectMembers(projectId, userIds) {
    const uniqueIds = Array.from(new Set((userIds || []).filter(Boolean)));
    if (uniqueIds.length === 0) return [];
    if (supabase) {
      const rows = uniqueIds.map((user_id) => ({ project_id: projectId, user_id, member_role: 'CONTRIBUTOR' }));
      const { error } = await supabase.from('project_members')
        .upsert(rows, { onConflict: 'project_id,user_id', ignoreDuplicates: true });
      if (error) throw error;
      return this.getProjectMembers(projectId);
    }
    const rows = readLocal(STORAGE.MEMBERS);
    uniqueIds.forEach((user_id) => {
      if (!rows.some((member) => member.project_id === projectId && member.user_id === user_id)) {
        rows.push({ id: localId('project-member'), project_id: projectId, user_id, member_role: 'CONTRIBUTOR', created_at: new Date().toISOString() });
      }
    });
    writeLocal(STORAGE.MEMBERS, rows);
    return this.getProjectMembers(projectId);
  },

  async updateProjectMemberRole(memberId, role) {
    if (!['MANAGER', 'CONTRIBUTOR'].includes(role)) throw new Error('Invalid project role.');
    if (supabase) {
      const { error } = await supabase.from('project_members').update({ member_role: role }).eq('id', memberId).select('id').single();
      if (error) throw error;
      return true;
    }
    writeLocal(STORAGE.MEMBERS, readLocal(STORAGE.MEMBERS).map((member) => member.id === memberId ? { ...member, member_role: role } : member));
    return true;
  },

  async removeProjectMember(memberId) {
    if (supabase) {
      const { error } = await supabase.from('project_members').delete().eq('id', memberId);
      if (error) throw error;
      return true;
    }
    writeLocal(STORAGE.MEMBERS, readLocal(STORAGE.MEMBERS).filter((member) => member.id !== memberId));
    return true;
  },

  async getProjectMilestones(projectId) {
    if (supabase) {
      const { data, error } = await supabase.from('project_milestones')
        .select('*').eq('project_id', projectId).order('sort_order').order('due_date');
      if (error) throw error;
      return data || [];
    }
    return readLocal(STORAGE.MILESTONES).filter((milestone) => milestone.project_id === projectId);
  },

  async createProjectMilestone(projectId, input) {
    const payload = {
      project_id: projectId,
      title: String(input.title || '').trim(),
      description: String(input.description || '').trim(),
      status: input.status || 'PENDING',
      due_date: input.due_date || null,
      created_by: input.created_by
    };
    if (payload.title.length < 2) throw new Error('Milestone title must contain at least 2 characters.');
    if (!payload.created_by) throw new Error('A milestone creator is required.');
    if (supabase) {
      const { data, error } = await supabase.from('project_milestones').insert(payload).select('*').single();
      if (error) throw error;
      return data;
    }
    const milestone = { id: localId('milestone'), ...payload, sort_order: 0, created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
    const rows = readLocal(STORAGE.MILESTONES);
    rows.push(milestone);
    writeLocal(STORAGE.MILESTONES, rows);
    return milestone;
  },

  async updateProjectMilestone(id, updates) {
    const payload = {};
    ['title', 'description', 'status', 'due_date', 'sort_order'].forEach((field) => {
      if (Object.prototype.hasOwnProperty.call(updates, field)) payload[field] = updates[field];
    });
    if (supabase) {
      const { data, error } = await supabase.from('project_milestones').update(payload).eq('id', id).select('*').single();
      if (error) throw error;
      return data;
    }
    const rows = readLocal(STORAGE.MILESTONES).map((milestone) => milestone.id === id
      ? { ...milestone, ...payload, updated_at: new Date().toISOString() }
      : milestone);
    writeLocal(STORAGE.MILESTONES, rows);
    return rows.find((milestone) => milestone.id === id) || null;
  },

  async deleteProjectMilestone(id) {
    if (supabase) {
      const { error } = await supabase.from('project_milestones').delete().eq('id', id);
      if (error) throw error;
      return true;
    }
    writeLocal(STORAGE.MILESTONES, readLocal(STORAGE.MILESTONES).filter((milestone) => milestone.id !== id));
    return true;
  }
};

export default projectsApi;