import { callsTo, workspaceFiles } from './workspaceApi.js';

const { get, post, put } = callsTo('/requests');

/** The Approval Centre. The server decides who may see and decide a request. */
export const requestsApi = {
  getOverview: () => get('/overview'),
  getRequests: async (filters) => (await get('/', filters)).requests,
  getRequest: async (id) => (await get(`/${id}`)).request,
  create: ({ files, ...request }) => workspaceFiles.saveWith(files, async (saved) => (await post('/', { ...request, files: saved })).request),
  decide: async (request, decision, note) => (await post(`/${request.id}/decision`, { decision, note, stageId: request.stageId })).request,
  forward: async (request, personId, note) => (await post(`/${request.id}/forward`, { personId, note, stageId: request.stageId })).request,
  resubmit: async (id, { files, description }) => workspaceFiles.saveWith(files, async (saved) => (await post(`/${id}/resubmit`, { description, files: saved })).request),
  cancel: async (id) => (await post(`/${id}/cancel`)).request,
  comment: async (id, body) => (await post(`/${id}/comments`, { body })).request,
  saveCategory: (id, category) => (id ? put(`/categories/${id}`, category) : post('/categories', category))
};
