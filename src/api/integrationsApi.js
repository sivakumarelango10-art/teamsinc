import { callsTo } from './workspaceApi.js';

const { get, post, put, remove } = callsTo('/integrations');

export const integrationsApi = {
  /** { setup, connections }: what the server can connect, and what this person may use. */
  getAll: () => get(''),
  getActivity: async (filters) => (await get('/activity', filters)).activity,
  /** The address of the sign-in page at Google or GitHub. */
  startSignIn: async (wish) => (await post('/sign-in', wish)).url,
  finishSignIn: async (answer) => (await post('/sign-in/finish', answer)).connection,
  saveSettings: (id, settings) => put(`/${id}`, settings),
  disconnect: async (id) => (await remove(`/${id}`)).result,
  /** Returns how many events changed. */
  syncNow: async (id) => (await post(`/${id}/sync`)).changes,
  /** One operation of a service, for example use('gmail', 'search', { query }). */
  use: async (service, operation, input, connectionId) => (await post(`/use/${service}/${operation}`, { input, connectionId })).result,

  createMeetLink: async (meeting) => (await post('/meet', meeting)).meet.link,
  addMeetLink: async (meetingId) => (await post(`/meet/${meetingId}`)).meet.link,
  importEvent: async (values) => (await post('/calendar/import', values)).meeting,
  importDocument: async (values) => (await post('/drive/import', values)).article,

  getServers: async () => (await get('/mcp')).servers,
  saveServer: (id, values) => (id ? put(`/mcp/${id}`, values) : post('/mcp', values)),
  switchServer: (id, isOn) => put(`/mcp/${id}/status`, { isOn }),
  checkServer: async (id) => (await post(`/mcp/${id}/check`)).result,
  deleteServer: (id) => remove(`/mcp/${id}`),
  changeTool: (id, values) => put(`/mcp/tools/${id}`, values),
  useTool: async (id, input, isConfirmed) => (await post(`/mcp/tools/${id}/use`, { input, isConfirmed })).result
};
