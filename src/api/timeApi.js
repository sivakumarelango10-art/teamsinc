import { supabase } from './supabase.js';
import { callsTo } from './workspaceApi.js';

const { get, post, put, remove } = callsTo('/time');

export const timeApi = {
  getTimer: async () => (await get('/timer')).timer,
  startTimer: async (target) => (await post('/timer', target)).timer,
  /** step: 'pause', 'resume' or 'stop'. */
  changeTimer: (step) => post(`/timer/${step}`),
  getWeek: (filters) => get('/week', filters),
  submitWeek: (week, note) => post('/week/submit', { week, note }),
  reopenWeek: (week, reason) => post('/week/reopen', { week, reason }),
  getSheets: async (filters) => (await get('/sheets', filters)).sheets,
  getReport: (filters) => get('/report', filters),
  saveEntry: async (id, entry) => (id ? put(`/entries/${id}`, entry) : post('/entries', entry)),
  removeEntry: (id) => remove(`/entries/${id}`),

  /** Open tasks of the person and the projects of their teams, to choose what the time was for. */
  async getTargets(profileId, isLeader) {
    const [tasks, projects] = await Promise.all([
      supabase.from('tasks').select('id, title, project:projects(name)').eq('assigned_to', profileId).not('status', 'in', '(COMPLETED,CANCELLED)').order('deadline'),
      supabase.from('projects').select('id, name, owner_id, members:project_members(user_id)').order('name')
    ]);
    if (tasks.error || projects.error) throw tasks.error || projects.error;
    return {
      tasks: tasks.data,
      projects: projects.data.filter(({ owner_id: owner, members }) => isLeader || owner === profileId || members.some(({ user_id: id }) => id === profileId))
    };
  }
};

const capacity = callsTo('/capacity');
export const capacityApi = {
  getCapacity: (filters) => capacity.get('/', filters),
  getSuggestions: async (filters) => (await capacity.get('/suggestions', filters)).people,
  saveAllocation: (id, allocation) => (id ? capacity.put(`/allocations/${id}`, allocation) : capacity.post('/allocations', allocation)),
  removeAllocation: (id) => capacity.remove(`/allocations/${id}`)
};
