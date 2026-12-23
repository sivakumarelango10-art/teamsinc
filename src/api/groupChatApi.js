import { supabase } from './supabase.js';

export const GROUP_NAME_MIN = 2;
export const GROUP_NAME_MAX = 80;
export const GROUP_DESCRIPTION_MAX = 500;
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const PHOTO_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

/** Raised when the database does not have the group chat migration yet. */
export class GroupChatUnavailableError extends Error {
  constructor() {
    super('Group chat needs a database update before it can be used.');
    this.name = 'GroupChatUnavailableError';
  }
}

export function validateGroupDetails({ name, description = '' }) {
  const length = String(name || '').trim().length;
  if (length < GROUP_NAME_MIN) return `Enter a group name with at least ${GROUP_NAME_MIN} characters.`;
  if (length > GROUP_NAME_MAX) return `Keep the group name under ${GROUP_NAME_MAX} characters.`;
  if (String(description || '').length > GROUP_DESCRIPTION_MAX) return `Keep the description under ${GROUP_DESCRIPTION_MAX} characters.`;
  return '';
}

export function validateGroupPhoto(file) {
  if (!PHOTO_TYPES[file?.type]) return 'Choose a PNG, JPG or WebP image.';
  if (file.size > MAX_PHOTO_BYTES) return 'Choose an image smaller than 5 MB.';
  return '';
}

/** What a chat role may do. The database enforces the same rules; this only decides what to show. */
export function getGroupPermissions(role) {
  const isOwner = role === 'OWNER';
  const canManage = isOwner || role === 'ADMIN';
  return {
    canManage,
    canChangeRoles: isOwner,
    canRemove: (member) => (isOwner ? member.role !== 'OWNER' : canManage && member.role === 'MEMBER')
  };
}

async function callRpc(name, params) {
  if (!supabase) throw new GroupChatUnavailableError();
  const { data, error } = await supabase.rpc(name, params);
  if (error) {
    // PGRST202: function not in the API schema. 42P01 / 42883: missing table or function.
    if (['PGRST202', '42P01', '42883'].includes(error.code)) throw new GroupChatUnavailableError();
    throw error;
  }
  return data;
}

export const groupChatApi = {
  async getMyGroups() {
    return (await callRpc('get_my_chat_groups')) || [];
  },

  async getMembers(groupId) {
    const { data, error } = await supabase
      .from('chat_group_members')
      .select('id, user_id, role, joined_at, profile:profiles!chat_group_members_user_id_fkey(id, full_name, email, role, avatar_url)')
      .eq('group_id', groupId)
      .order('joined_at', { ascending: true });
    if (error) throw error;
    const rank = { OWNER: 0, ADMIN: 1, MEMBER: 2 };
    return (data || []).sort((a, b) => rank[a.role] - rank[b.role]
      || (a.profile?.full_name || '').localeCompare(b.profile?.full_name || ''));
  },

  /** Creates the group with the caller as owner and returns its id. */
  createGroup({ name, description = '', avatarUrl = null, memberIds }) {
    return callRpc('create_chat_group', {
      p_name: name.trim(), p_description: description.trim(), p_avatar_url: avatarUrl, p_member_ids: memberIds
    });
  },

  updateGroup(groupId, { name, description = '', avatarUrl = null }) {
    return callRpc('update_chat_group', {
      p_group_id: groupId, p_name: name.trim(), p_description: description.trim(), p_avatar_url: avatarUrl
    });
  },

  addMembers: (groupId, userIds) => callRpc('add_chat_group_members', { p_group_id: groupId, p_user_ids: userIds }),
  removeMember: (groupId, userId) => callRpc('remove_chat_group_member', { p_group_id: groupId, p_user_id: userId }),
  setMemberRole: (groupId, userId, role) => callRpc('set_chat_group_member_role', { p_group_id: groupId, p_user_id: userId, p_role: role }),
  leaveGroup: (groupId) => callRpc('leave_chat_group', { p_group_id: groupId }),
  markRead: (groupId) => callRpc('mark_chat_group_read', { p_group_id: groupId }),

  async uploadPhoto(file) {
    const problem = validateGroupPhoto(file);
    if (problem) throw new Error(problem);
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('Sign in again to upload an image.');
    const path = `avatars/${user.id}/group_${crypto.randomUUID()}.${PHOTO_TYPES[file.type]}`;
    const { error } = await supabase.storage.from('avatars').upload(path, file, { contentType: file.type, cacheControl: '3600' });
    if (error) throw new Error('The group image could not be uploaded. Please try again.');
    return supabase.storage.from('avatars').getPublicUrl(path).data.publicUrl;
  }
};

export default groupChatApi;
