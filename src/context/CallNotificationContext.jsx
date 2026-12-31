import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Phone, PhoneOff, Video } from 'lucide-react';
import { RefreshLine } from '../components/common/loading';
import { useAuth } from '../hooks/useAuth';
import { useDialog } from '../hooks/useDialog';
import { callApi, isDirectRoom } from '../api/callApi';
import { supabase } from '../api/supabase';
import { lazyWithRetry } from '../utils/lazyWithRetry';
import { showNotice } from '../utils/notices';
import notificationService from '../utils/notificationService';

const VideoCallModal = lazyWithRetry(() => import('../components/call/VideoCallModal'), 'VideoCallModal');

const RING_MS = 45_000;
const REFRESH_MS = 60_000;

const CallNotificationContext = createContext(null);

const IncomingCallDialog = ({ call, isInAnotherCall, onJoin, onDecline }) => {
  const dialogRef = useDialog(true, onDecline);
  const isVoice = call.call_type === 'voice';
  const Icon = isVoice ? Phone : Video;
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-always-black/80 p-4 backdrop-blur-md animate-fadeIn">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="incoming-call-name"
        tabIndex={-1}
        className="flex w-full max-w-sm flex-col items-center rounded-3xl border border-emerald-500/50 bg-neutral-950 p-6 text-center shadow-2xl focus:outline-none"
      >
        <div className="relative mb-4">
          <div className="flex h-20 w-20 items-center justify-center rounded-full border-2 border-emerald-400 bg-neutral-900 text-2xl font-bold text-white">
            {call.caller_name.charAt(0).toUpperCase()}
          </div>
          <span className="absolute inset-0 rounded-full border-2 border-emerald-400 opacity-75 motion-safe:animate-ping" />
        </div>
        <p className="text-xs font-semibold text-emerald-400">Incoming {isVoice ? 'voice' : 'video'} call</p>
        <h3 id="incoming-call-name" className="mt-1 max-w-full truncate text-base font-bold text-white">{call.caller_name}</h3>
        <p className="max-w-full truncate text-xs text-neutral-400">{isDirectRoom(call.room_id) ? 'Private call' : call.room_title}</p>
        <div className="mt-6 flex w-full items-center gap-4">
          <button
            type="button"
            onClick={onDecline}
            className="flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-2xl border border-neutral-800 bg-neutral-900 py-3 text-xs font-bold text-neutral-300 transition hover:text-white"
          >
            <PhoneOff className="h-4 w-4 text-red-400" /> Decline
          </button>
          <button
            type="button"
            data-autofocus
            onClick={onJoin}
            className="flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-2xl bg-emerald-500 py-3 text-xs font-bold text-always-black transition hover:bg-emerald-400"
          >
            <Icon className="h-4 w-4" /> {isInAnotherCall ? 'Leave and join' : 'Join'}
          </button>
        </div>
      </div>
    </div>
  );
};

/** Rings for new calls on every page and shows the call this person is in. */
export const CallNotificationProvider = ({ children }) => {
  const { profile } = useAuth();
  const navigateRef = useRef(null);
  navigateRef.current = useNavigate();
  const [ongoingCalls, setOngoingCalls] = useState([]);
  const [incomingCall, setIncomingCall] = useState(null);
  const [activeCall, setActiveCall] = useState(null);
  const dismissedIdsRef = useRef(new Set());
  const activeCallRef = useRef(null);
  activeCallRef.current = activeCall;

  const stopRinging = useCallback((callId) => {
    notificationService.stopIncomingCallRingtone();
    notificationService.closeCallNotification(callId);
    setIncomingCall((call) => (call?.id === callId ? null : call));
  }, []);

  const joinCall = useCallback((call) => {
    dismissedIdsRef.current.add(call.id);
    stopRinging(call.id);
    setActiveCall(call);
  }, [stopRinging]);

  const endCall = useCallback((callId, participants) => {
    setOngoingCalls((calls) => calls.filter((call) => call.id !== callId));
    callApi.endCall(callId, participants).catch((err) => {
      // The record is closed automatically once nobody reports in, so nothing is left open.
      console.error('[Call] Could not end the call record:', err);
    });
  }, []);

  const declineCall = useCallback((call) => {
    dismissedIdsRef.current.add(call.id);
    stopRinging(call.id);
    if (isDirectRoom(call.room_id)) endCall(call.id); // tells the only other person right away
  }, [endCall, stopRinging]);

  const ring = useCallback((call) => {
    const current = activeCallRef.current;
    const isRecent = Date.now() - new Date(call.started_at).getTime() < RING_MS;
    if (!isRecent || call.caller_email === profile.email || dismissedIdsRef.current.has(call.id) || current?.room_id === call.room_id) return;
    setIncomingCall(call);
    if (!current) notificationService.notifyIncomingCall({ call, onAccept: () => joinCall(call) });
  }, [profile?.email, joinCall]);

  const closeEndedCall = useCallback((callId) => {
    setOngoingCalls((calls) => calls.filter((call) => call.id !== callId));
    stopRinging(callId);
    if (activeCallRef.current?.id !== callId) return;
    setActiveCall(null);
    showNotice('The call has ended.');
  }, [stopRinging]);

  const refresh = useCallback(async () => {
    const callBefore = activeCallRef.current; // one that starts while the list is loading is not in it yet
    try {
      const calls = await callApi.getOngoingCalls();
      setOngoingCalls(calls);
      const isOver = (call) => call && !calls.some(({ id }) => id === call.id);
      if (isOver(callBefore)) closeEndedCall(callBefore.id);
      // Opened from the notification's Join button
      const url = new URL(window.location.href);
      const requested = calls.find(({ id }) => id === url.searchParams.get('call'));
      if (url.searchParams.has('call')) {
        url.searchParams.delete('call');
        navigateRef.current(url.pathname + url.search, { replace: true });
        if (!requested) showNotice('This call has already ended.');
      }
      if (requested) joinCall(requested);
      else calls.forEach(ring);
    } catch (err) {
      console.warn('[Call] Could not load calls in progress:', err.message);
    }
  }, [closeEndedCall, joinCall, ring]);

  useEffect(() => {
    if (!profile?.id) return undefined;
    // Row level security only delivers calls of rooms this person can use.
    const channel = supabase
      .channel(`call-updates-${crypto.randomUUID()}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'call_history' }, ({ eventType, new: call, old }) => {
        if (eventType === 'DELETE') closeEndedCall(old.id);
        else if (call.status !== 'ongoing') closeEndedCall(call.id);
        else {
          setOngoingCalls((calls) => [...calls.filter(({ id }) => id !== call.id), call]);
          if (eventType === 'INSERT') ring(call);
        }
      })
      // Also after every reconnect, because changes made while offline are not delivered later.
      .subscribe((status) => status === 'SUBSCRIBED' && refresh());
    return () => { supabase.removeChannel(channel); };
  }, [profile?.id, closeEndedCall, refresh, ring]);

  useEffect(() => notificationService.onNotificationClick(({ url, callId }) => {
    if (!callId) {
      navigateRef.current(url);
      return;
    }
    const call = ongoingCalls.find(({ id }) => id === callId);
    if (call) joinCall(call);
    else showNotice('This call has already ended.');
  }), [ongoingCalls, joinCall]);

  // Signing out ends this person's part in a call.
  useEffect(() => () => {
    setActiveCall(null);
    setIncomingCall(null);
    setOngoingCalls([]);
  }, [profile?.id]);

  // A caller whose device died cannot end the call, so calls nobody is in disappear here.
  const hasOngoingCalls = ongoingCalls.length > 0;
  useEffect(() => {
    if (!hasOngoingCalls) return undefined;
    const timer = setInterval(refresh, REFRESH_MS);
    return () => clearInterval(timer);
  }, [hasOngoingCalls, refresh]);

  useEffect(() => {
    if (!incomingCall) return undefined;
    const timer = setTimeout(() => stopRinging(incomingCall.id), RING_MS);
    return () => clearTimeout(timer);
  }, [incomingCall, stopRinging]);

  const startCall = useCallback(async ({ callType, roomId, roomTitle }) => {
    const call = await callApi.startCall({ roomId, roomTitle, callType, caller: profile });
    setActiveCall(call);
  }, [profile]);

  /** isOver: nobody is left, or the call was ended for everyone. */
  const leaveCall = useCallback(({ isOver, participants, message = '' }) => {
    if (isOver) endCall(activeCallRef.current.id, participants);
    setActiveCall(null);
    if (message) showNotice(message);
  }, [endCall]);

  const value = useMemo(() => ({ activeCall, ongoingCalls, startCall, joinCall }), [activeCall, ongoingCalls, startCall, joinCall]);

  return (
    <CallNotificationContext.Provider value={value}>
      {children}

      {incomingCall && (
        <IncomingCallDialog
          call={incomingCall}
          isInAnotherCall={Boolean(activeCall)}
          onJoin={() => joinCall(incomingCall)}
          onDecline={() => declineCall(incomingCall)}
        />
      )}

      {activeCall && (
        <React.Suspense fallback={<RefreshLine />}>
          <VideoCallModal
            key={activeCall.id}
            call={activeCall}
            currentUser={profile}
            onLeave={leaveCall}
            onEnded={() => closeEndedCall(activeCall.id)}
          />
        </React.Suspense>
      )}
    </CallNotificationContext.Provider>
  );
};

export const useCallNotification = () => {
  const context = useContext(CallNotificationContext);
  if (!context) throw new Error('useCallNotification must be used within CallNotificationProvider');
  return context;
};
