import { cleanUpDeletedFiles } from './storageCleanupApi.js';
import { invalidateUsersCache } from './usersApi.js';
import { callsTo, workspaceFiles } from './workspaceApi.js';

const { get, post, put, remove } = callsTo('/lifecycle');
const journey = async (call) => (await call).journey;
// These add an account or close one, so the list of people is old.
const people = async (call) => { const result = await call; invalidateUsersCache(); return result; };

export const lifecycleApi = {
  /** { journeys, departments, canManage, canPropose, myPeople? }. myPeople: ids of the people of a department manager. */
  getOverview: (kind) => get('', { kind }),
  getJourney: (id) => journey(get(`/${id}`)),
  proposeMember: (values) => people(journey(post('/members', values))),
  startOnboarding: (values) => journey(post('/onboarding', values)),
  requestLeaving: (values) => journey(post('/leaving', values)),
  change: (id, values) => journey(put(`/${id}`, values)),
  setItem: (id, itemId, values) => journey(put(`/${id}/items/${itemId}`, values)),
  addDocuments: (id, itemId, files) => workspaceFiles.saveWith(files, (saved) => journey(post(`/${id}/items/${itemId}/files`, { files: saved }))),
  async removeDocument(id, itemId, fileId) {
    const changed = await journey(remove(`/${id}/items/${itemId}/files/${fileId}`));
    cleanUpDeletedFiles();
    return changed;
  },
  /** kind: 'tasks', 'projects', … Without ids everything of this kind goes. */
  handOver: (id, values) => journey(post(`/${id}/handover`, values)),
  /** { journey, notWithdrawn: ['gmail'] } */
  endAccess: (id) => people(post(`/${id}/access`)),
  complete: (id) => journey(post(`/${id}/complete`)),
  cancel: (id) => journey(post(`/${id}/cancel`)),

  getTemplates: async () => (await get('/templates')).templates,
  saveTemplate: async (id, values) => (await (id ? put(`/templates/${id}`, values) : post('/templates', values))).templates,
  deleteTemplate: (id) => remove(`/templates/${id}`),

  getAssets: async () => (await get('/assets')).assets,
  saveAsset: async (id, values) => (await (id ? put(`/assets/${id}`, values) : post('/assets', values))).assets,
  deleteAsset: (id) => remove(`/assets/${id}`)
};
