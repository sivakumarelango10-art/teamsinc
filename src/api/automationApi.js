import { callsTo } from './workspaceApi.js';

const { get, post, put, remove } = callsTo('/automations');
const workflow = async (call) => (await call).workflow;
const run = async (call) => (await call).run;

export const automationApi = {
  getWorkflows: async (filters) => (await get('', filters)).workflows,
  getWorkflow: (id) => workflow(get(`/${id}`)),
  /** Groups, people, departments, projects, key results and templates for the builder. */
  getOptions: async () => (await get('/options')).options,
  save: (id, values) => workflow(id ? put(`/${id}`, values) : post('', values)),
  setStatus: (id, status) => workflow(put(`/${id}/status`, { status })),
  copy: (id) => workflow(post(`/${id}/copy`)),
  remove: (id) => remove(`/${id}`),
  /** What it would do with the newest record. Nothing happens. */
  tryOut: async (values) => (await post('/try', values)).result,
  getRuns: async (filters) => (await get('/runs', filters)).runs,
  getRun: (id) => run(get(`/runs/${id}`)),
  cancelRun: (id) => run(post(`/runs/${id}/cancel`)),
  repeatRun: (id) => run(post(`/runs/${id}/repeat`)),
  getReports: async () => (await get('/reports')).reports,
  getReport: async (id) => (await get(`/reports/${id}`)).report
};
