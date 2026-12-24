import { callsTo } from './workspaceApi.js';

const { get, post, put, remove } = callsTo('/goals');
const goal = async (call) => (await call).goal;

export const goalsApi = {
  /** { goals, summary, today } */
  getOverview: (filters) => get('', filters),
  getGoal: (id) => goal(get(`/${id}`)),
  saveGoal: (id, values) => goal(id ? put(`/${id}`, values) : post('', values)),
  removeGoal: (id) => remove(`/${id}`),
  /** status: ACTIVE (open again), COMPLETED (only at 100%), CLOSED or CANCELLED. */
  setStatus: (id, status, note) => goal(post(`/${id}/status`, { status, note })),
  checkIn: (id, values) => goal(post(`/${id}/checkins`, values)),
  saveResult: (id, resultId, values) => goal(resultId ? put(`/${id}/results/${resultId}`, values) : post(`/${id}/results`, values)),
  updateResult: (id, resultId, values) => goal(put(`/${id}/results/${resultId}/value`, values)),
  removeResult: (id, resultId) => goal(remove(`/${id}/results/${resultId}`))
};
