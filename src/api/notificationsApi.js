import { supabase } from './supabase.js';

const MAX_LISTED = 30;

/** Notifications about tasks, requests and everything else that has a page. Row security limits them to the signed-in person. */
export const notificationsApi = {
  async getNotifications() {
    const { data, error } = await supabase
      .from('collaboration_notifications')
      .select('id, type, title, message, reference_id, metadata, is_read, created_at')
      .order('created_at', { ascending: false })
      .limit(MAX_LISTED);
    if (error) throw error;
    return data;
  },

  async markAsRead(ids) {
    const { error } = await supabase.from('collaboration_notifications').update({ is_read: true }).in('id', ids);
    if (error) throw error;
  }
};
