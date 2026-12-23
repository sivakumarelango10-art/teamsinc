import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { openPrivateChannel } from '../api/privateChannel';
import { supabase } from '../api/supabase';
import { useAuth } from '../hooks/useAuth';

const HEARTBEAT_MS = 5 * 60_000;
const SYNC_DELAY_MS = 150;

const PresenceContext = createContext(null);

const areSameMembers = (left, right) =>
  left.size === right.size && [...left].every((value) => right.has(value));

export const PresenceProvider = ({ children }) => {
  const { profile } = useAuth();
  const [onlineEmails, setOnlineEmails] = useState(() => new Set());
  const profileId = profile?.id;
  const email = profile?.email?.toLowerCase();

  useEffect(() => {
    if (!profileId || !email) return undefined;

    let syncTimer;
    const channel = openPrivateChannel('online-presence', {
      config: { presence: { key: email } },
      listen: (room) => room.on('presence', { event: 'sync' }, () => {
        clearTimeout(syncTimer);
        syncTimer = setTimeout(() => {
          const next = new Set(Object.keys(room.presenceState()));
          setOnlineEmails((prev) => (areSameMembers(prev, next) ? prev : next));
        }, SYNC_DELAY_MS);
      }),
      onStatus: (status, room) => {
        if (status === 'SUBSCRIBED') room.track({ online_at: new Date().toISOString() });
      }
    });

    const saveLastSeen = async () => {
      const { error } = await supabase.from('profiles').update({ last_seen_at: new Date().toISOString() }).eq('id', profileId);
      if (error) console.warn('Could not update "last seen":', error.message);
    };
    // People online are shown as online, so the exact time only matters once they leave.
    const saveWhenHidden = () => document.visibilityState === 'hidden' && saveLastSeen();
    saveLastSeen();
    const heartbeat = setInterval(saveLastSeen, HEARTBEAT_MS);
    document.addEventListener('visibilitychange', saveWhenHidden);

    return () => {
      clearTimeout(syncTimer);
      clearInterval(heartbeat);
      document.removeEventListener('visibilitychange', saveWhenHidden);
      channel.close();
      setOnlineEmails(new Set());
    };
  }, [profileId, email]);

  const isUserOnline = useCallback((target) => {
    const other = target?.toLowerCase();
    return Boolean(other) && (other === email || onlineEmails.has(other));
  }, [email, onlineEmails]);

  // Counts this person even before the server has confirmed them.
  const onlineCount = onlineEmails.size + (email && !onlineEmails.has(email) ? 1 : 0);
  const value = useMemo(() => ({ isUserOnline, onlineCount }), [isUserOnline, onlineCount]);

  return <PresenceContext.Provider value={value}>{children}</PresenceContext.Provider>;
};

export const usePresence = () => {
  const context = useContext(PresenceContext);
  if (!context) throw new Error('usePresence must be used within PresenceProvider');
  return context;
};
