import { callsTo } from './workspaceApi.js';

const { get, post } = callsTo('/portal');
const portal = async (call) => (await call).portal;

/** For clients. Members of the workspace are refused here, clients everywhere else. */
export const portalApi = {
  open: () => portal(get('')),
  sendRequest: (values) => portal(post('/requests', values)),
  sendMessage: (values) => portal(post('/messages', values)),
  review: (id, values) => portal(post(`/items/${id}/review`, values))
};
