import { callsTo, workspaceFiles } from './workspaceApi.js';

const { get, post, put, remove } = callsTo('/leave');

export const leaveApi = {
  getOverview: (year) => get('/overview', { year }),
  getLeaves: async (filters) => (await get('/', filters)).leaves,
  getAvailability: (filters) => get('/availability', filters),
  /** The absences of one person in a period, without the reason. */
  getAway: async (person, from, to) => (await get('/away', { person, from, to })).away,
  apply: ({ files, ...wish }) => workspaceFiles.saveWith(files, async (saved) => (await post('/', { ...wish, files: saved })).leave),
  withdraw: async (id, reason) => (await post(`/${id}/withdraw`, { reason })).leave,
  getPolicies: (year) => get('/policies', { year }),
  saveSchedule: (schedule) => put('/schedule', schedule),
  saveEntitlements: (entitlements) => put('/entitlements', entitlements),
  saveHolidays: (days) => post('/holidays', { days }),
  removeHoliday: (id) => remove(`/holidays/${id}`),
  saveCategory: (id, category) => (id ? put(`/categories/${id}`, category) : post('/categories', category))
};
