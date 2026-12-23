import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../api/supabase';
import { groupChatApi, GroupChatUnavailableError } from '../api/groupChatApi';

const REFRESH_DELAY_MS = 250;

/**
 * The signed-in user's chat groups, kept current through Realtime.
 *
 * status: 'loading' | 'ready' | 'error' | 'unavailable' (database update not applied yet)
 * membersVersion increases whenever a membership or role changes, so an open panel can reload.
 */
function useChatGroups({ profileId, activeGroupId, onMessage }) {
  const [groups, setGroups] = useState([]);
  const [status, setStatus] = useState('loading');
  const [membersVersion, setMembersVersion] = useState(0);
  const requestRef = useRef(0);
  const activeGroupIdRef = useRef(activeGroupId);
  const onMessageRef = useRef(onMessage);
  activeGroupIdRef.current = activeGroupId;
  onMessageRef.current = onMessage;

  const reload = useCallback(async () => {
    const requestId = ++requestRef.current;
    if (!profileId) {
      setGroups([]);
      return [];
    }
    try {
      const rows = await groupChatApi.getMyGroups();
      if (requestId !== requestRef.current) return rows;
      // The open group is being read right now, even if its read marker is still on its way.
      setGroups(rows.map((g) => (g.id === activeGroupIdRef.current && !document.hidden ? { ...g, unread_count: 0, unread_mentions: 0 } : g)));
      setStatus('ready');
      return rows;
    } catch (err) {
      if (requestId === requestRef.current) {
        const unavailable = err instanceof GroupChatUnavailableError;
        if (!unavailable) console.error('Failed to load groups:', err);
        setStatus((prev) => (unavailable ? 'unavailable' : prev === 'ready' ? 'ready' : 'error'));
      }
      return [];
    }
  }, [profileId]);

  useEffect(() => {
    setStatus('loading');
    reload();
  }, [reload]);

  const markRead = useCallback((groupId) => {
    setGroups((prev) => prev.map((g) => (g.id === groupId && g.unread_count ? { ...g, unread_count: 0, unread_mentions: 0 } : g)));
    groupChatApi.markRead(groupId).catch((err) => console.warn('Could not mark the group as read:', err?.message));
  }, []);

  // One subscription per signed-in user. RLS limits events to the user's own groups.
  const isReady = status === 'ready';
  useEffect(() => {
    if (!supabase || !profileId || !isReady) return undefined;

    let timer = null;
    const knownRoles = new Map();
    const scheduleReload = () => {
      clearTimeout(timer);
      timer = setTimeout(reload, REFRESH_DELAY_MS);
    };
    const membersChanged = () => {
      setMembersVersion((v) => v + 1);
      scheduleReload();
    };

    const channel = supabase
      .channel(`group-inbox-${profileId}-${Math.random().toString(36).slice(2, 9)}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: 'channel=eq.group' },
        ({ new: message }) => { if (message?.group_id) onMessageRef.current?.(message); })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'chat_groups' }, scheduleReload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'chat_group_members' }, ({ eventType, new: row }) => {
        if (eventType === 'UPDATE') {
          // Read markers live on this row too. Only a role change matters to other people.
          const isReadMarker = knownRoles.get(row.id) === row.role;
          knownRoles.set(row.id, row.role);
          if (isReadMarker) return;
        }
        membersChanged();
      })
      .subscribe((state, err) => {
        if (err) console.warn('[GroupInbox] Subscription error:', err.message || err);
        // Catch up on anything missed while connecting or reconnecting.
        if (state === 'SUBSCRIBED') scheduleReload();
      });

    return () => {
      clearTimeout(timer);
      supabase.removeChannel(channel);
    };
  }, [profileId, isReady, reload]);

  return { groups, status, membersVersion, reload, markRead };
}

export default useChatGroups;
