import { callsTo } from './workspaceApi.js';

const { get, post } = callsTo('/insights');

export const insightsApi = {
  /** The figures of every module, for the Founder, Admins and Founding Advisors. Parts the role may not read are null. */
  getInsights: async () => (await get('')).insights,
  /** { sections: [{ key, title, items: [{ text, sources }] }], dropped, at, model } */
  writeBriefing: async () => (await post('/briefing')).briefing
};
