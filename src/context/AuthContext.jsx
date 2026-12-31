import React, { createContext, useCallback, useEffect, useMemo, useState } from 'react';
import { authApi } from '../api/authApi';
import { portalApi } from '../api/portalApi';
import { profileApi } from '../api/profileApi';
import { cleanUpDeletedFiles } from '../api/storageCleanupApi';
import { supabase } from '../api/supabase';
import { invalidateUsersCache } from '../api/usersApi';
import { showError } from '../utils/notices';
import notificationService from '../utils/notificationService';
import { signInErrorOf } from '../utils/signInAddress';

const NOT_REGISTERED = 'This Google account is not registered in TeamSinc. Ask the Founder to add it.';
const NOT_LOADED = 'Your profile could not be loaded. Check your connection and try again.';
const DEACTIVATED = 'Your account has been deactivated by the Founder.';

export const AuthContext = createContext(null);

// The database refuses accounts nobody registered; Google then sends people back with an error.
const readRedirectError = () => {
  const reason = signInErrorOf(window.location);
  if (!reason) return '';
  return reason === 'access_denied' ? 'Google sign-in was cancelled.' : NOT_REGISTERED;
};

// "Last seen" changes all the time and is not worth refreshing the whole app for.
const isSameProfile = (left, right) =>
  ['full_name', 'email', 'role', 'avatar_url', 'is_active'].every((field) => left[field] === right[field]);

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(undefined); // undefined until the saved session has been read
  const [profile, setProfile] = useState(null);
  const [isClient, setIsClient] = useState(false); // a client of the portal has no profile and no role
  const [error, setError] = useState(readRedirectError);
  const [attempt, setAttempt] = useState(0); // counts how often the profile was asked for again
  const userId = user?.id;
  const profileId = profile?.id;

  const refuse = useCallback(async (reason) => {
    setError(reason);
    setProfile(null);
    setIsClient(false);
    await authApi.signOut();
  }, []);

  useEffect(() => {
    if (!supabase) {
      setUser(null);
      setError('TeamSinc is not configured: the Supabase address or key is missing.');
      return undefined;
    }
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      const next = session?.user ?? null;
      // A refreshed token reports the same person again.
      setUser((current) => (current && current.id === next?.id ? current : next));
    });
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    invalidateUsersCache();
    setProfile(null);
    setIsClient(false);
    if (!userId) return undefined;

    let isCurrent = true;
    authApi.getOwnProfile(userId)
      .then(async (own) => {
        if (!isCurrent) return undefined;
        if (!own) {
          // The server decides who is a client. 403 means that nobody invited this account.
          const mayOpen = await portalApi.open().then(() => true, (err) => { if (err.status === 403) return false; throw err; });
          if (!isCurrent) return undefined;
          if (!mayOpen) return refuse(NOT_REGISTERED);
          setError('');
          return setIsClient(true);
        }
        if (!own.is_active) return refuse(DEACTIVATED);
        setError('');
        setProfile(own);
        notificationService.initWebPush(own.id);
        return cleanUpDeletedFiles();
      })
      .catch((err) => {
        console.error('Could not load the signed-in profile:', err);
        if (isCurrent) setError(NOT_LOADED);
      });
    return () => { isCurrent = false; };
  }, [userId, attempt, refuse]);

  const isUnreachable = error === NOT_LOADED;
  const retry = useCallback(() => {
    setError('');
    setAttempt((count) => count + 1);
  }, []);
  useEffect(() => {
    if (!isUnreachable) return undefined;
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [isUnreachable, retry]);

  // Role, name and status changes made by others apply at once.
  useEffect(() => {
    if (!profileId) return undefined;
    const channel = supabase
      .channel(`own-profile:${profileId}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'profiles', filter: `id=eq.${profileId}` },
        ({ new: next }) => {
          if (!next.is_active) refuse(DEACTIVATED);
          else setProfile((current) => (current && isSameProfile(current, next) ? current : next));
        })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [profileId, refuse]);

  const signInWithGoogle = useCallback(async () => {
    setError('');
    await authApi.signInWithGoogle();
  }, []);

  const signInWithPassword = useCallback(async (email, password) => {
    setError('');
    await authApi.signInWithPassword(email, password);
  }, []);

  const logout = useCallback(async () => {
    try {
      // Before signing out: only the owner may remove this device's push address.
      await notificationService.onLogout(profileId);
      await authApi.signOut();
    } catch (err) {
      showError(err, 'You could not be signed out.');
    }
  }, [profileId]);

  const updateProfile = useCallback(async (updates) => {
    const updated = await profileApi.updateProfile(profileId, updates);
    setProfile(updated);
    return updated;
  }, [profileId]);

  const role = profile?.role || null;
  const value = useMemo(() => ({
    user: user ?? null,
    profile,
    role,
    isFounder: role === 'FOUNDER',
    isAdmin: role === 'ADMIN',
    isFoundingAdvisor: role === 'FOUNDING_ADVISOR',
    isClient,
    loading: user === undefined || Boolean(user && !profile && !isClient && !error),
    error,
    isUnreachable,
    retry,
    signInWithGoogle,
    signInWithPassword,
    logout,
    updateProfile
  }), [user, profile, role, isClient, error, isUnreachable, retry, signInWithGoogle, signInWithPassword, logout, updateProfile]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};
