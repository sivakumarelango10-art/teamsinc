import { callsTo } from './workspaceApi.js';

const { get, post, put, remove } = callsTo('/recognition');
const survey = async (call) => (await call).survey;

export const recognitionApi = {
  /** { kudos, hasMore } */
  getKudos: (filters) => get('/kudos', filters),
  sendKudos: (values) => post('/kudos', values),
  setHidden: (id, isHidden) => put(`/kudos/${id}/hidden`, { isHidden }),
  removeKudos: (id) => remove(`/kudos/${id}`),
  /** month: 'YYYY-MM' */
  getHighlights: async (month) => (await get('/highlights', { month })).highlights,

  getSuggestions: async (filters) => (await get('/suggestions', filters)).suggestions,
  addSuggestion: (values) => post('/suggestions', values),
  vote: (id, isFor) => put(`/suggestions/${id}/vote`, { isFor }),
  comment: (id, body) => post(`/suggestions/${id}/comments`, { body }),
  answer: (id, values) => put(`/suggestions/${id}/answer`, values),
  removeSuggestion: (id) => remove(`/suggestions/${id}`),

  getSurveys: async () => (await get('/surveys')).surveys,
  getSurvey: (id) => survey(get(`/surveys/${id}`)),
  createSurvey: (values) => survey(post('/surveys', values)),
  answerSurvey: (id, answers) => survey(post(`/surveys/${id}/answers`, { answers })),
  closeSurvey: (id) => survey(post(`/surveys/${id}/close`)),
  removeSurvey: (id) => remove(`/surveys/${id}`)
};
