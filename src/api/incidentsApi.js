import { cleanUpDeletedFiles } from './storageCleanupApi.js';
import { callsTo, workspaceFiles } from './workspaceApi.js';

const { get, post, put, remove } = callsTo('/incidents');
const incident = async (call) => (await call).incident;

export const incidentsApi = {
  /** { incidents, figures, severityLabels } */
  getIncidents: (filters) => get('', filters),
  getIncident: (id) => incident(get(`/${id}`)),
  report: ({ files = [], ...values }) => workspaceFiles.saveWith(files, (saved) => incident(post('', { ...values, files: saved }))),
  change: (id, values) => incident(put(`/${id}`, values)),
  setStatus: (id, values) => incident(post(`/${id}/status`, values)),
  addUpdate: (id, update) => incident(post(`/${id}/updates`, update)),
  addFiles: (id, files) => workspaceFiles.saveWith(files, (saved) => incident(post(`/${id}/files`, { files: saved }))),
  async remove(id) {
    await remove(`/${id}`);
    cleanUpDeletedFiles();
  },
  /** task: 'summary', 'timeline', 'postmortem' ({ text }) or 'causes' ({ causes }). Nothing is saved. */
  assist: (id, task) => post(`/${id}/assist`, { task })
};
