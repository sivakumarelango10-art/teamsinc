import { apiRequest } from './apiRequest';
import { supabase } from './supabase';

const photos = () => supabase.storage.from('weekly-attendance-photos');
const PHOTO_LINK_SECONDS = 60 * 60;

/** Adds a temporary link to every photo in a list of { photoPath }. Only the Founder gets one. */
async function withPhotoLinks(rows) {
  const paths = rows.map((row) => row.photoPath).filter(Boolean);
  if (!paths.length) return rows;
  const { data, error } = await photos().createSignedUrls(paths, PHOTO_LINK_SECONDS);
  if (error) throw error;
  const links = new Map(data.map((file) => [file.path, file.signedUrl]));
  return rows.map((row) => ({ ...row, photoUrl: links.get(row.photoPath) }));
}

export const attendanceApi = {
  getActiveSession: async () => (await apiRequest('/attendance/active-session')).session,
  /** audience: { type: 'ALL' | 'MEMBERS' | 'DEPARTMENTS', ids }. A planned meeting without one is for the people it is open to. */
  startSession: (meetingId, audience) => apiRequest(`/attendance/meetings/${meetingId}/session`, { method: 'POST', body: { audience } }),
  startDiscussion: (discussion) => apiRequest('/attendance/discussions', { method: 'POST', body: discussion }),

  /** changes: { add: [personId], remove: [personId] }, only while the window is open. */
  changePeople: (sessionId, changes) => apiRequest(`/attendance/sessions/${sessionId}/people`, { method: 'POST', body: changes }),
  stopSession: (sessionId) => apiRequest(`/attendance/sessions/${sessionId}/stop`, { method: 'POST' }),

  /** Uploads the photo to private storage and marks the signed-in person present. */
  async submitPhoto({ id, meetingId }, photo) {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('Sign in again to mark your attendance.');
    const photoPath = `${user.id}/${meetingId}/${id}/${crypto.randomUUID()}.jpg`;
    const { error } = await photos().upload(photoPath, photo, { contentType: 'image/jpeg' });
    if (error) {
      // Storage refuses a photo once this person is no longer waited for.
      throw new Error(error.statusCode === '403' ? 'This attendance is closed, or it is already recorded.' : 'The photo could not be uploaded. Check your connection and try again.', { cause: error });
    }
    try {
      await apiRequest(`/attendance/sessions/${id}/submit`, { method: 'POST', body: { photoPath, consent: true } });
    } catch (err) {
      const { error: cleanupError } = await photos().remove([photoPath]);
      if (cleanupError) console.warn('The unused attendance photo is still stored:', cleanupError.message);
      throw err;
    }
  },

  async getMeetingAttendance(meetingId) {
    const result = await apiRequest(`/attendance/meetings/${meetingId}`);
    return { ...result, people: await withPhotoLinks(result.people) };
  },
  /** records: [{ userId, status, note }] */
  markAttendance: (meetingId, records) => apiRequest(`/attendance/meetings/${meetingId}/mark`, { method: 'POST', body: { records } }),

  getMyAttendance: () => apiRequest('/attendance/mine'),

  /** Dates are local days (YYYY-MM-DD); both are included. */
  getReports({ fromDay, toDay }) {
    const params = new URLSearchParams();
    if (fromDay) params.set('from', new Date(`${fromDay}T00:00`).toISOString());
    if (toDay) {
      const end = new Date(`${toDay}T00:00`);
      end.setDate(end.getDate() + 1);
      params.set('to', end.toISOString());
    }
    return apiRequest(`/attendance/reports?${params}`);
  }
};
