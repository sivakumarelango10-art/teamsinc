import { cleanUpDeletedFiles } from './storageCleanupApi.js';
import { callsTo, workspaceFiles } from './workspaceApi.js';

const { get, post, put, remove } = callsTo('/skills');
const path = async (call) => (await call).path;

export const skillsApi = {
  /** { skills: [{ id, name, kind, people }], canManage } */
  getDirectory: () => get(''),
  saveSkill: (id, values) => (id ? put(`/list/${id}`, values) : post('', values)),
  removeSkill: (id) => remove(`/list/${id}`),

  getProfile: async (id) => (await get(`/people/${id || 'me'}`)).profile,
  saveOwn: (values) => put('/mine', values),
  removeOwn: (skillId) => remove(`/mine/${skillId}`),
  assess: (profileId, values) => put(`/people/${profileId}/assessment`, values),
  saveCertificate: (id, values, files) => workspaceFiles.saveWith(files, (saved) => (id ? put(`/certificates/${id}`, { ...values, files: saved }) : post('/certificates', { ...values, files: saved }))),
  async removeCertificate(id) {
    await remove(`/certificates/${id}`);
    cleanUpDeletedFiles();
  },

  getTeams: async () => (await get('/teams')).teams,
  /** type: 'department' or 'project' */
  getTeam: async (type, id) => (await get(`/teams/${type}/${id}`)).team,
  saveNeed: (type, id, values) => put(`/teams/${type}/${id}/needs`, values),
  removeNeed: (type, id, skillId) => remove(`/teams/${type}/${id}/needs/${skillId}`),

  /** { paths, mine, others, canShare } */
  getLearning: () => get('/learning'),
  getPath: (id) => path(get(`/learning/${id}`)),
  savePath: async (id, values) => (await (id ? put(`/learning/${id}`, values) : post('/learning', values))).id,
  removePath: (id) => remove(`/learning/${id}`),
  /** Without people it starts the path for the signed-in person. */
  assign: (id, values) => path(post(`/learning/${id}/people`, values)),
  unassign: (id, profileId) => remove(`/learning/${id}/people/${profileId || 'me'}`),
  setStep: (id, stepId, isDone) => path(put(`/learning/${id}/steps/${stepId}`, { isDone })),
  /** A draft by the AI. Nothing is saved. */
  suggest: (wish) => path(post('/learning/suggest', wish))
};
