import { useCallback, useEffect, useRef, useState } from 'react';
import { callApi } from '../api/callApi';
import { openPrivateChannel } from '../api/privateChannel';
import { onPageClose } from '../api/supabase';
import { CallMesh, MAX_CALL_PEOPLE } from '../utils/callMesh';
import { createSpeakingDetector } from '../utils/speakingDetector';

const KEEP_ALIVE_MS = 30_000;
const GONE_AFTER_MS = 10_000; // a phone changing networks is briefly missing from the room
const CAMERA = { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } };
const MICROPHONE = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
const ME = 'me';

/** Opens what is available: both devices, else only one, else nothing (listening still works). */
async function openDevices(withCamera) {
  if (!navigator.mediaDevices?.getUserMedia) {
    return { tracks: [], notice: 'This browser cannot use a microphone or camera here. You can still listen and chat.' };
  }
  const attempts = [
    withCamera && [{ audio: MICROPHONE, video: CAMERA }, ''],
    [{ audio: MICROPHONE }, withCamera ? 'Your camera is unavailable or blocked, so you joined with voice only.' : ''],
    withCamera && [{ video: CAMERA }, 'Your microphone is unavailable or blocked, so others cannot hear you.']
  ].filter(Boolean);
  for (const [constraints, notice] of attempts) {
    try {
      return { tracks: (await navigator.mediaDevices.getUserMedia(constraints)).getTracks(), notice };
    } catch (err) {
      console.warn('[Call] Device not available:', err.name, err.message);
    }
  }
  return { tracks: [], notice: 'Microphone access is blocked or no microphone was found. You can listen; allow access in your browser to speak.' };
}

/**
 * One call: devices, people, signals and in-call extras.
 * onEnded() runs when the call was ended for everyone.
 */
const useWebRTC = ({ callId, roomId, currentUser, isVoiceCall, onEnded }) => {
  const [localStream] = useState(() => new MediaStream());
  const [screenStream, setScreenStream] = useState(null);
  const [media, setMedia] = useState({ isAudioMuted: false, isVideoOff: isVoiceCall, isScreenSharing: false, isRecording: false });
  const [people, setPeople] = useState([]);
  const [speaking, setSpeaking] = useState(() => new Set());
  const [reactions, setReactions] = useState([]);
  const [messages, setMessages] = useState([]);
  const [files, setFiles] = useState([]);
  const [status, setStatus] = useState('connecting'); // connecting | joined | reconnecting | full
  const [notice, setNotice] = useState('');

  const session = useRef(null);
  const mediaRef = useRef(media);
  const onEndedRef = useRef(onEnded);
  onEndedRef.current = onEnded;
  const meRef = useRef(null);
  meRef.current = { id: currentUser.id, name: currentUser.full_name, email: currentUser.email, role: currentUser.role, avatarUrl: currentUser.avatar_url };

  /** Others read mute, camera and screen state from the presence entry, also when they join later. */
  const updateMedia = useCallback((change) => {
    mediaRef.current = { ...mediaRef.current, ...change };
    setMedia(mediaRef.current);
    session.current?.announce();
  }, []);

  useEffect(() => {
    const myId = crypto.randomUUID();
    const roster = new Map(); // what people in the call last reported about themselves
    const left = new Set();
    const met = new Map([[meRef.current.id, meRef.current]]);
    const outbox = [];
    const goneTimers = new Map();
    let isActive = true;
    let isJoined = false;
    let wasJoined = false;
    let connection = null;
    let presence = null;
    let mesh = null;
    let detector = null;
    let wakeLock = null;

    const send = (event, payload = {}) => {
      if (isJoined) connection.send(event, { ...payload, from: myId });
      else outbox.push([event, payload]);
    };

    const publish = () => {
      if (!isActive || !mesh) return;
      setPeople([...mesh.peers].map(([id, { pc, stream }]) => {
        detector?.watch(id, stream);
        const { user, media: theirMedia } = roster.get(id) || {};
        return { ...user, ...theirMedia, id, userId: user?.id, stream, isConnected: pc.connectionState === 'connected' };
      }));
    };

    const drop = (id) => {
      clearTimeout(goneTimers.get(id));
      goneTimers.delete(id);
      roster.delete(id);
      detector?.unwatch(id);
      mesh.remove(id);
    };

    // Losing the signalling connection does not interrupt the sound, so people are only removed
    // once their audio and video connection is gone too.
    const dropIfStillGone = (id) => {
      if (goneTimers.has(id)) return;
      goneTimers.set(id, setTimeout(() => {
        goneTimers.delete(id);
        if (id in presence.presenceState()) return;
        if (mesh.peers.get(id)?.pc.connectionState === 'connected') dropIfStillGone(id);
        else drop(id);
      }, GONE_AFTER_MS));
    };

    const syncPeople = (channel) => {
      const present = Object.entries(channel.presenceState()).filter(([id]) => id !== myId && !left.has(id));
      if (!wasJoined && present.length >= MAX_CALL_PEOPLE) {
        setStatus('full');
        connection.close();
        return;
      }
      wasJoined = true;
      const presentIds = new Set(present.map(([id]) => id));
      for (const [id, { user }] of [...roster]) {
        if (presentIds.has(id)) continue;
        // Someone who reloaded the page is back under a new id, so nobody needs to wait for the old one.
        const isBack = present.some(([otherId, entries]) => !roster.has(otherId) && entries.at(-1).user.id === user.id);
        if (isBack) drop(id);
        else dropIfStillGone(id);
      }
      for (const [id, entries] of present) {
        const entry = entries.at(-1);
        roster.set(id, entry);
        met.set(entry.user.id, entry.user);
        mesh.connect(id);
      }
      publish();
    };

    const listen = (channel) => {
      const on = (event, handler) => channel.on('broadcast', { event }, ({ payload }) => isActive && handler(payload));
      channel.on('presence', { event: 'sync' }, () => isActive && syncPeople(channel));
      on('signal', ({ from, to, ...signal }) => to === myId && !left.has(from) && mesh.receive(from, signal));
      on('hello', ({ from }) => mesh.resend(from));
      on('bye', ({ from }) => { left.add(from); drop(from); });
      on('ended', () => onEndedRef.current());
      on('reaction', ({ reaction }) => setReactions((all) => [...all.slice(-15), reaction]));
      on('chat', ({ message }) => setMessages((all) => [...all, message]));
      on('file', ({ file }) => setFiles((all) => [...all, file]));
    };

    const onStatus = (channelStatus, channel) => {
      isJoined = channelStatus === 'SUBSCRIBED';
      if (!isJoined) {
        if (channelStatus !== 'CLOSED') setStatus('reconnecting');
        return;
      }
      presence = channel;
      setStatus('joined');
      session.current.announce();
      // Offers sent while this device was offline never arrived: ask for them and repeat ours.
      send('hello');
      for (const id of mesh.peers.keys()) mesh.resend(id);
      for (const [event, payload] of outbox.splice(0)) send(event, payload);
    };

    const keepAlive = async () => {
      // One person per call is enough; everyone agrees that it is the one with the lowest id.
      if (!isJoined || [...roster.keys()].some((id) => id < myId)) return;
      try {
        if (!await callApi.keepAlive(callId, [...met.values()]) && isActive) onEndedRef.current();
      } catch (err) {
        console.warn('[Call] Could not refresh the call record:', err.message);
      }
    };

    const keepScreenOn = async () => {
      if (document.hidden || !navigator.wakeLock) return;
      try {
        wakeLock = await navigator.wakeLock.request('screen');
        if (!isActive) wakeLock.release();
      } catch (err) {
        console.info('[Call] The screen may turn off during the call:', err.message);
      }
    };

    const sayGoodbye = () => isJoined && send('bye');

    const join = async () => {
      const [{ tracks, notice: deviceNotice }, iceServers] = await Promise.all([openDevices(!isVoiceCall), callApi.getIceServers()]);
      if (!isActive) {
        tracks.forEach((track) => track.stop());
        return;
      }
      setNotice(deviceNotice);
      detector = createSpeakingDetector(setSpeaking);
      mesh = new CallMesh({
        myId,
        createConnection: () => new RTCPeerConnection({ iceServers }),
        send: (to, signal) => send('signal', { to, ...signal }),
        onChange: publish
      });
      session.current = {
        send,
        mesh,
        detector,
        met,
        announce: () => isJoined && presence.track({ user: meRef.current, media: mediaRef.current })
      };
      // Microphone or camera may have been switched off while the call was connecting: they stay off.
      const { isAudioMuted, isVideoOff } = mediaRef.current;
      for (const track of tracks) {
        if (track.kind === 'video' && isVideoOff) {
          track.stop();
          continue;
        }
        if (track.kind === 'audio') track.enabled = !isAudioMuted;
        localStream.addTrack(track);
        mesh.setTrack(track.kind, track);
      }
      detector.watch(ME, localStream);
      const has = (kind) => tracks.some((track) => track.kind === kind);
      updateMedia({ isAudioMuted: isAudioMuted || !has('audio'), isVideoOff: isVideoOff || !has('video') });
      connection = openPrivateChannel(`call:${roomId}`, { config: { presence: { key: myId } }, listen, onStatus });
    };

    join().catch((err) => {
      console.error('[Call] Could not join:', err);
      if (isActive) setNotice('The call could not be joined. Leave and try again.');
    });
    keepScreenOn();
    const keepAliveTimer = setInterval(keepAlive, KEEP_ALIVE_MS);
    const stopWaitingForClose = onPageClose(sayGoodbye);
    document.addEventListener('visibilitychange', keepScreenOn);

    return () => {
      isActive = false;
      sayGoodbye();
      session.current = null;
      clearInterval(keepAliveTimer);
      goneTimers.forEach((timer) => clearTimeout(timer));
      stopWaitingForClose();
      document.removeEventListener('visibilitychange', keepScreenOn);
      wakeLock?.release();
      mesh?.close();
      detector?.close();
      connection?.close();
      localStream.getTracks().forEach((track) => { track.stop(); localStream.removeTrack(track); });
    };
  }, [callId, roomId, isVoiceCall, localStream, updateMedia]);

  // Stops a screen share that is still running when the call closes.
  useEffect(() => () => screenStream?.getTracks().forEach((track) => track.stop()), [screenStream]);

  const setLocalTrack = useCallback((kind, track) => {
    localStream.getTracks().filter((t) => t.kind === kind).forEach((t) => { t.stop(); localStream.removeTrack(t); });
    if (track) localStream.addTrack(track);
    // While the screen is shared, the camera is only shown on this device.
    if (kind === 'audio' || !mediaRef.current.isScreenSharing) session.current?.mesh.setTrack(kind, track);
    if (kind === 'audio') session.current?.detector.watch(ME, localStream);
  }, [localStream]);

  /** Returns whether the device could be opened. */
  const openDevice = useCallback(async (kind) => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia(kind === 'audio' ? { audio: MICROPHONE } : { video: CAMERA });
      const [track] = stream.getTracks();
      if (!session.current) {
        track.stop();
        return false;
      }
      setLocalTrack(kind, track);
      setNotice('');
      return true;
    } catch (err) {
      console.warn('[Call] Device not available:', err.name, err.message);
      setNotice(`Your ${kind === 'audio' ? 'microphone' : 'camera'} is blocked, missing or used by another app. Allow it in your browser settings and try again.`);
      return false;
    }
  }, [setLocalTrack]);

  const toggleAudio = useCallback(async () => {
    const isAudioMuted = !mediaRef.current.isAudioMuted;
    let track = localStream.getAudioTracks()[0];
    // An unplugged headset ends its track, so unmuting picks up the microphone in use now.
    if (!isAudioMuted && track?.readyState !== 'live') {
      if (!await openDevice('audio')) return;
      track = localStream.getAudioTracks()[0];
    }
    if (track) track.enabled = !isAudioMuted;
    updateMedia({ isAudioMuted });
  }, [localStream, openDevice, updateMedia]);

  const toggleVideo = useCallback(async () => {
    if (mediaRef.current.isVideoOff) {
      if (await openDevice('video')) updateMedia({ isVideoOff: false });
    } else {
      setLocalTrack('video', null); // releases the camera, so its light goes off
      updateMedia({ isVideoOff: true });
    }
  }, [openDevice, setLocalTrack, updateMedia]);

  const stopScreenShare = useCallback(() => {
    setScreenStream(null);
    updateMedia({ isScreenSharing: false });
    session.current?.mesh.setTrack('video', localStream.getVideoTracks()[0] || null);
  }, [localStream, updateMedia]);

  const toggleScreenShare = useCallback(async () => {
    if (mediaRef.current.isScreenSharing) {
      stopScreenShare();
      return;
    }
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setNotice('This device cannot share its screen from the browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 30 } } });
      const [track] = stream.getVideoTracks();
      if (!session.current) {
        track.stop();
        return;
      }
      track.onended = stopScreenShare; // the browser's own "Stop sharing" button
      setScreenStream(stream);
      updateMedia({ isScreenSharing: true });
      await session.current.mesh.setTrack('video', track);
    } catch (err) {
      if (err.name !== 'NotAllowedError') setNotice('The screen could not be shared. Please try again.'); // NotAllowedError: cancelled
    }
  }, [stopScreenShare, updateMedia]);

  const sendReaction = useCallback((emoji) => {
    const reaction = { id: crypto.randomUUID(), emoji, senderName: meRef.current.name, left: 35 + Math.random() * 30 };
    setReactions((all) => [...all.slice(-15), reaction]);
    session.current?.send('reaction', { reaction });
  }, []);

  const sendMessage = useCallback((text) => {
    const message = { id: crypto.randomUUID(), text, senderId: meRef.current.id, senderName: meRef.current.name, createdAt: new Date().toISOString() };
    setMessages((all) => [...all, message]);
    session.current?.send('chat', { message });
  }, []);

  /** Announces a file that was already posted in the room's chat. */
  const announceFile = useCallback((details) => {
    const file = { ...details, senderName: meRef.current.name };
    setFiles((all) => [...all, file]);
    session.current?.send('file', { file });
  }, []);

  return {
    localStream, screenStream, people, speaking, reactions, messages, files, status, notice, ...media,
    isSpeaking: speaking.has(ME) && !media.isAudioMuted,
    dismissNotice: () => setNotice(''),
    setIsRecording: (isRecording) => updateMedia({ isRecording }),
    getEveryoneMet: () => [...(session.current?.met.values() || [])],
    announceEnd: () => session.current?.send('ended'),
    toggleAudio, toggleVideo, toggleScreenShare, sendReaction, sendMessage, announceFile
  };
};

export default useWebRTC;
