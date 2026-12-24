import { cleanUpDeletedFiles } from './storageCleanupApi.js';
import { callsTo, workspaceFiles } from './workspaceApi.js';

const { get, post, put, remove } = callsTo('/knowledge');
const article = async (call) => (await call).article;

export const knowledgeApi = {
  getSpaces: async () => (await get('/spaces')).spaces,
  /** Managers of a department and owners of a project may create one as well. */
  canCreateSpace: async () => (await get('/may-create')).mayCreate,
  saveSpace: async (id, space) => (id ? put(`/spaces/${id}`, space) : post('/spaces', space)),
  removeSpace: (id) => remove(`/spaces/${id}`),
  saveFolder: (id, folder) => (id ? put(`/folders/${id}`, folder) : post('/folders', folder)),
  removeFolder: (id) => remove(`/folders/${id}`),

  getArticles: async (filters) => (await get('/articles', filters)).articles,
  getArticle: (id) => article(get(`/articles/${id}`)),
  createArticle: (values) => article(post('/articles', values)),
  saveDraft: (id, draft) => article(put(`/articles/${id}/draft`, draft)),
  async discardDraft(id) {
    const { isDeleted } = await remove(`/articles/${id}/draft`);
    if (isDeleted) cleanUpDeletedFiles();
    return isDeleted;
  },
  /** outcome: 'PUBLISHED' or 'IN_REVIEW'. */
  publish: (id) => post(`/articles/${id}/publish`),
  archive: (id, isArchived) => article(post(`/articles/${id}/archive`, { isArchived })),
  confirm: (id) => article(post(`/articles/${id}/confirm`)),
  async removeArticle(id) {
    await remove(`/articles/${id}`);
    cleanUpDeletedFiles();
  },
  getVersion: async (id, version) => (await get(`/articles/${id}/versions/${version}`)).version,
  restoreVersion: (id, version) => article(post(`/articles/${id}/versions/${version}/restore`)),
  setFavourite: (id, isFavourite) => put(`/articles/${id}/favourite`, { isFavourite }),
  comment: (id, body) => article(post(`/articles/${id}/comments`, { body })),
  removeComment: (id, commentId) => article(remove(`/articles/${id}/comments/${commentId}`)),
  addFiles: (id, files) => workspaceFiles.saveWith(files, async (saved) => (await post(`/articles/${id}/files`, { files: saved })).files),
  async removeFile(id, fileId) {
    await remove(`/articles/${id}/files/${fileId}`);
    cleanUpDeletedFiles();
  },
  /** Writes the summary with the AI unless this version has one. `again` writes a new one. */
  summarize: (id, again = false) => article(post(`/articles/${id}/summary`, { again })),
  removeSummary: (id) => article(remove(`/articles/${id}/summary`)),
  /** Counts what was searched for, without the person. */
  recordSearch: (words) => post('/searches', { words }),
  getInsights: async () => (await get('/insights')).insights,
  findSimilar: async (text) => (await post('/similar', text)).articles,
  /** task: 'summary' or 'details'. The answer is a proposal and is not saved. */
  assist: (request) => post('/assist', request)
};
