import { apiRequest } from './apiRequest.js';
import { cleanUpDeletedFiles } from './storageCleanupApi.js';
import { callsTo, workspaceFiles } from './workspaceApi.js';

const { get, post, put, remove } = callsTo('/meeting-rooms');
const room = async (call) => (await call).room;

/** Preparation, shared notes and results of one meeting. Every change returns the whole room. */
export const meetingRoomApi = {
  getRoom: (id) => room(get(`/${id}`)),
  saveFrame: (id, frame) => room(put(`/${id}/frame`, frame)),
  /** { notes, version }: the notes everybody has now, joined with what others wrote in between. */
  saveNotes: (id, change) => put(`/${id}/notes`, change),
  setParticipants: (id, personIds) => room(put(`/${id}/participants`, { personIds })),
  addItem: (id, item) => room(post(`/${id}/items`, item)),
  changeItem: (id, itemId, changes) => room(apiRequest(`/meeting-rooms/${id}/items/${itemId}`, { method: 'PATCH', body: changes })),
  removeItem: (id, itemId) => room(remove(`/${id}/items/${itemId}`)),
  makeTask: (id, itemId, values) => room(post(`/${id}/items/${itemId}/task`, values)),
  addFiles: (id, files) => workspaceFiles.saveWith(files, (saved) => room(post(`/${id}/files`, { files: saved }))),
  async removeFile(id, fileId) {
    const changed = await room(remove(`/${id}/files/${fileId}`));
    cleanUpDeletedFiles();
    return changed;
  },
  /** Proposals of the AI from the notes. Nothing is saved before acceptReview. */
  review: async (id) => (await post(`/${id}/review`)).proposal,
  acceptReview: (id, accepted) => room(post(`/${id}/review/accept`, accepted))
};
