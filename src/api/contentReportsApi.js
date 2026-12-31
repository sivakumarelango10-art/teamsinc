import { callsTo } from './workspaceApi.js';

const { get, post, put } = callsTo('/content-reports');

export const contentReportsApi = {
  /** Open ones first. */
  getReports: async () => (await get('')).reports,
  /** { kind, subjectId, reason, note }, for a Copilot answer { kind, content, model, reason, note } */
  send: (values) => post('', values),
  /** { status: 'ACTED' | 'DISMISSED', answer } */
  decide: (id, values) => put(`/${id}`, values)
};
