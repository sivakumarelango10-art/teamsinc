import { cleanUpDeletedFiles } from './storageCleanupApi.js';
import { callsTo, workspaceFiles } from './workspaceApi.js';

const { get, post, put, remove } = callsTo('/clients');
const client = async (call) => (await call).client;
const withCleanUp = async (call) => { const result = await call; cleanUpDeletedFiles(); return result; };

/** Every change answers the whole client as it is now. */
export const clientsApi = {
  /** { clients, deals, followUps, requests, canManage } */
  getOverview: () => get(''),
  get: (id) => client(get(`/${id}`)),
  create: (values) => client(post('', values)),
  save: (id, values) => client(put(`/${id}`, values)),
  remove: (id) => withCleanUp(remove(`/${id}`)),
  /** null when the person cannot see the client any more. */
  setTeam: (id, values) => client(put(`/${id}/team`, values)),
  saveContact: (id, contactId, values) => client(contactId ? put(`/${id}/contacts/${contactId}`, values) : post(`/${id}/contacts`, values)),
  removeContact: (id, contactId) => client(remove(`/${id}/contacts/${contactId}`)),
  setAccess: (id, contactId, isActive) => client(put(`/${id}/contacts/${contactId}/access`, { isActive })),
  saveDeal: (id, dealId, values) => client(dealId ? put(`/${id}/deals/${dealId}`, values) : post(`/${id}/deals`, values)),
  moveDeal: (id, dealId, values) => client(put(`/${id}/deals/${dealId}/stage`, values)),
  removeDeal: (id, dealId) => client(remove(`/${id}/deals/${dealId}`)),
  addNote: (id, values) => client(post(`/${id}/notes`, values)),
  setFollowUp: (id, noteId, isDone) => client(put(`/${id}/notes/${noteId}/follow-up`, { isDone })),
  removeNote: (id, noteId) => client(remove(`/${id}/notes/${noteId}`)),
  saveProject: (id, projectId, values) => client(put(`/${id}/projects/${projectId}`, values)),
  removeProject: (id, projectId) => withCleanUp(client(remove(`/${id}/projects/${projectId}`))),
  saveItem: (id, itemId, values, files = []) => workspaceFiles.saveWith(files, (saved) => client(itemId ? put(`/${id}/items/${itemId}`, { ...values, files: saved }) : post(`/${id}/items`, { ...values, files: saved }))),
  removeItem: (id, itemId) => withCleanUp(client(remove(`/${id}/items/${itemId}`))),
  setRequest: (id, requestId, values) => client(put(`/${id}/requests/${requestId}`, values)),
  sendMessage: (id, values) => client(post(`/${id}/messages`, values)),
  /** What the client sees. */
  getPortal: async (id) => (await get(`/${id}/portal`)).portal
};
