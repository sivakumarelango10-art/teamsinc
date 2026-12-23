import { apiRequest } from './apiRequest.js';

const post = (path, body = {}) => apiRequest(`/collaboration${path}`, { method: 'POST', body });
const get = (path) => apiRequest(`/collaboration${path}`);

/** Polls, notes, progress reports and task transfers. The server decides who may see and change them. */
export const collaborationApi = {
  createPoll: async (poll) => (await post('/polls', poll)).poll,
  getPoll: async (id) => (await get(`/polls/${id}`)).poll,
  votePoll: async (id, optionIds) => (await post(`/polls/${id}/vote`, { option_ids: optionIds })).poll,
  closePoll: async (id) => (await post(`/polls/${id}/close`)).poll,

  createNote: async (note) => (await post('/notes', note)).note,
  getNote: async (id) => (await get(`/notes/${id}`)).note,
  getTaskNotes: async (taskId) => (await get(`/tasks/${taskId}/notes`)).notes,
  toggleTodoItem: (id, isCompleted) => apiRequest(`/collaboration/todos/${id}/toggle`, { method: 'PATCH', body: { is_completed: isCompleted } }),

  submitProgressReport: async (report) => (await post('/reports', report)).report,
  getTaskReports: async (taskId) => (await get(`/tasks/${taskId}/reports`)).reports,

  createTransferRequest: async (transfer) => (await post('/transfers', transfer)).transfer,
  getTransfer: async (id) => (await get(`/transfers/${id}`)).transfer,
  acceptTransfer: async (id) => (await post(`/transfers/${id}/accept`)).transfer,
  rejectTransfer: async (id, reason) => (await post(`/transfers/${id}/reject`, { rejection_reason: reason })).transfer,
  cancelTransfer: async (id) => (await post(`/transfers/${id}/cancel`)).transfer,
  getTaskTransfers: (taskId) => get(`/tasks/${taskId}/transfers`)
};
