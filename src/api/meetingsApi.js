import { apiRequest } from './apiRequest.js';
import { cleanUpDeletedFiles } from './storageCleanupApi.js';

const send = (method, path, body) => apiRequest(`/meetings${path}`, { method, body });

/** Meetings, invitations and their notifications. The server only returns meetings the user may see. */
export const meetingsApi = {
  getMeetings: async () => (await apiRequest('/meetings')).meetings,
  getMeetingById: async (id) => (await apiRequest(`/meetings/${id}`)).meeting,
  getMeetingStats: async () => (
    await apiRequest(`/meetings/stats?${new URLSearchParams({ timezone: Intl.DateTimeFormat().resolvedOptions().timeZone })}`)
  ).stats,
  checkOverlap: (startTime, endTime) => apiRequest(`/meetings/overlap?${new URLSearchParams({ startTime, endTime })}`),

  createMeeting: async (meeting) => (await send('POST', '', meeting)).meeting,
  createMultipleSessions: async (series) => (await send('POST', '/bulk', series)).meetings,
  updateMeeting: async (id, changes) => (await send('PATCH', `/${id}`, changes)).meeting,
  cancelMeeting: async (id, reason) => (await send('PATCH', `/${id}/cancel`, { reason })).meeting,
  async deleteMeeting(id) {
    await send('DELETE', `/${id}`);
    cleanUpDeletedFiles();
  },
  respondToInvitation: async (id, status) => (await send('POST', `/${id}/respond`, { status })).meeting,

  getNotifications: async () => (await apiRequest('/meetings/notifications')).notifications,
  markNotificationAsRead: (id) => send('PATCH', `/notifications/${id}/read`)
};
