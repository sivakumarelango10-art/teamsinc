import { callsTo } from './workspaceApi.js';

const { get } = callsTo('/search');

/** Finds tasks, people, articles and everything else the person may see: [{ kind, label, hasMore, items }]. */
export const searchApi = { search: async (q, kind) => (await get('', { q, kind })).groups };
