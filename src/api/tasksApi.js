import { supabase } from './supabase.js';
import { deleteRow } from './deleteRow.js';

const TASK_SELECT = `
  *,
  assignee:profiles!tasks_assigned_to_fkey(id, full_name, email, role, avatar_url),
  creator:profiles!tasks_assigned_by_fkey(id, full_name, email, role, avatar_url),
  department:departments(id, name)
`;

export const tasksApi = {
  async getTasks({ assigned_to, department_id } = {}) {
    let query = supabase.from('tasks').select(TASK_SELECT).order('created_at', { ascending: false });
    if (assigned_to) query = query.eq('assigned_to', assigned_to);
    if (department_id) query = query.eq('department_id', department_id);
    const { data, error } = await query;
    if (error) throw error;
    return data;
  },

  async getTaskById(id) {
    const { data, error } = await supabase.from('tasks').select(TASK_SELECT).eq('id', id).single();
    if (error) throw error;
    return data;
  },

  /** assigned_to and assigned_by are profile ids. */
  async createTask({ title, description, status, priority, deadline, assigned_to, assigned_by, department_id, estimated_hours }) {
    const { data, error } = await supabase
      .from('tasks')
      .insert({
        title: title.trim(),
        description: description || '',
        status: status || 'TODO',
        priority: priority || 'MEDIUM',
        deadline,
        assigned_to,
        assigned_by,
        department_id: department_id || null,
        estimated_hours: estimated_hours || null
      })
      .select(TASK_SELECT)
      .single();
    if (error) throw error;
    return data;
  },

  async updateTask(id, updates) {
    const { data, error } = await supabase
      .from('tasks')
      .update({ ...updates, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select(TASK_SELECT)
      .single();
    if (error) throw error;
    return data;
  },

  updateTaskStatus: (id, status) => tasksApi.updateTask(id, { status }),
  deleteTask: (id) => deleteRow('tasks', id)
};
