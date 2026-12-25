import React, { useEffect, useRef, useState } from 'react';
import {
  Circle, Maximize, MessageSquare, Mic, MicOff, Minimize, Monitor, Paperclip, PhoneOff, Smile, Square, Users,
  Video, VideoOff, Wand2, X
} from 'lucide-react';
import useWebRTC from '../../hooks/useWebRTC';
import { isDirectRoom } from '../../api/callApi';
import { isRecordingSupported } from '../../utils/mediaRecording';
import { startCallRecording } from '../../utils/callRecorder';
import ParticipantTile from './ParticipantTile';
import InCallChatDrawer from './InCallChatDrawer';
import InCallFilesDrawer from './InCallFilesDrawer';
import InCallParticipantsDrawer from './InCallParticipantsDrawer';

const NO_ANSWER_MS = 45_000;
const QUICK_REACTIONS = ['👍', '❤️', '😂', '👏', '😮', '🎉', '🔥', '🚀'];
const FILTERS = [
  { id: 'none', label: 'Normal' },
  { id: 'studio', label: 'Studio' },
  { id: 'warm', label: 'Warm' },
  { id: 'cool', label: 'Cool' },
  { id: 'vibrant', label: 'Vibrant' },
  { id: 'sepia', label: 'Sepia' },
  { id: 'noir', label: 'B&W' },
  { id: 'neon', label: 'Neon' }
];

const formatTimer = (seconds) => [Math.floor(seconds / 60), seconds % 60].map((n) => String(n).padStart(2, '0')).join(':');

const gridClass = (count) => {
  if (count === 1) return 'grid-cols-1 max-w-3xl';
  if (count === 2) return 'grid-cols-1 sm:grid-cols-2 max-w-5xl';
  if (count <= 4) return 'grid-cols-2 max-w-5xl';
  return 'grid-cols-2 md:grid-cols-3 max-w-6xl';
};

const HeaderButton = ({ icon: Icon, label, isActive = false, badge = null, className = '', onClick }) => (
  <button
    type="button"
    onClick={onClick}
    aria-label={label}
    aria-pressed={isActive}
    title={label}
    className={`relative flex cursor-pointer items-center gap-1.5 rounded-xl border p-2 transition ${
      isActive ? 'border-white bg-white text-black' : 'border-neutral-800 bg-neutral-900 text-neutral-300 hover:bg-neutral-800 hover:text-white'
    } ${className}`}
  >
    <Icon className="h-4 w-4" />
    {badge}
  </button>
);

const CONTROL_TONES = {
  normal: 'border border-neutral-700 bg-neutral-850 text-white hover:bg-neutral-750',
  danger: 'bg-red-500 text-always-white hover:bg-red-400',
  active: 'bg-emerald-500 text-always-black hover:bg-emerald-400'
};
const ControlButton = ({ icon: Icon, label, tone = 'normal', onClick }) => (
  <button
    type="button"
    onClick={onClick}
    aria-label={label}
    title={label}
    className={`flex h-11 w-11 cursor-pointer items-center justify-center rounded-full shadow-md btn-icon-smooth ${CONTROL_TONES[tone]}`}
  >
    <Icon className="h-5 w-5" />
  </button>
);

const VideoCallModal = ({ call, currentUser, onLeave, onEnded }) => {
  const [openDrawer, setOpenDrawer] = useState(null); // 'chat' | 'files' | 'people'
  const [openMenu, setOpenMenu] = useState(null); // 'reactions' | 'filters'
  const [filter, setFilter] = useState('none');
  const [seconds, setSeconds] = useState(0);
  const [recordingSince, setRecordingSince] = useState(0);
  const [hasMetSomeone, setHasMetSomeone] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const containerRef = useRef(null);
  const recordingRef = useRef(null);

  const isDirect = isDirectRoom(call.room_id);
  const isHost = call.caller_email === currentUser.email;
  const title = isDirect && !isHost ? `Call with ${call.caller_name}` : call.room_title;

  const rtc = useWebRTC({ callId: call.id, roomId: call.room_id, currentUser, isVoiceCall: call.call_type === 'voice', onEnded });
  const { people, localStream, screenStream, isScreenSharing } = rtc;
  const count = people.length + 1;
  const peopleRef = useRef(people);
  peopleRef.current = people;

  useEffect(() => {
    const timer = setInterval(() => setSeconds((value) => value + 1), 1000);
    const handleFullscreen = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', handleFullscreen);
    return () => {
      clearInterval(timer);
      document.removeEventListener('fullscreenchange', handleFullscreen);
    };
  }, []);

  const handleStopRecording = async () => {
    const recording = recordingRef.current;
    if (!recording) return;
    recordingRef.current = null;
    setRecordingSince(0);
    rtc.setIsRecording(false);
    const file = await recording.stop();
    const url = URL.createObjectURL(file);
    Object.assign(document.createElement('a'), { href: url, download: file.name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };
  // The call may also end from elsewhere: keep what was recorded until then.
  const stopRecordingRef = useRef(null);
  stopRecordingRef.current = handleStopRecording;
  useEffect(() => () => { stopRecordingRef.current(); }, []);

  const handleStartRecording = () => {
    recordingRef.current = startCallRecording({
      getVideos: () => [...(containerRef.current?.querySelectorAll('video') || [])],
      getStreams: () => [localStream, ...peopleRef.current.map((person) => person.stream)]
    });
    setRecordingSince(seconds + 1);
    rtc.setIsRecording(true);
  };

  const leave = (isOver, message) => onLeave({ isOver, participants: rtc.getEveryoneMet(), message });
  const handleLeave = () => leave(isDirect || people.length === 0);
  const handleEndForAll = () => {
    rtc.announceEnd();
    leave(true);
  };

  // A private call is over once the other person hangs up, or does not answer.
  useEffect(() => {
    if (people.length > 0) {
      setHasMetSomeone(true);
      return undefined;
    }
    if (!isDirect) return undefined;
    if (hasMetSomeone) {
      leave(true, 'The call has ended.');
      return undefined;
    }
    const timer = setTimeout(() => leave(true, 'No answer.'), NO_ANSWER_MS);
    return () => clearTimeout(timer);
    // `leave` is new on every render and must not restart the timer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [people.length, isDirect, hasMetSomeone]);

  const toggleDrawer = (name) => setOpenDrawer((open) => (open === name ? null : name));
  const toggleMenu = (name) => setOpenMenu((open) => (open === name ? null : name));
  const handleToggleFullscreen = () => {
    const change = isFullscreen ? document.exitFullscreen() : containerRef.current.requestFullscreen();
    change.catch((err) => console.warn('[Call] Full screen is unavailable:', err.message));
  };

  const presenter = isScreenSharing ? null : people.find((person) => person.isScreenSharing);
  const isPresenting = isScreenSharing || Boolean(presenter);
  const recorders = people.filter((person) => person.isRecording).map((person) => person.name);

  const localTile = (
    <ParticipantTile
      stream={localStream}
      name={currentUser.full_name}
      role={currentUser.role}
      avatarUrl={currentUser.avatar_url}
      isLocal
      isAudioMuted={rtc.isAudioMuted}
      isVideoOff={rtc.isVideoOff}
      isSpeaking={rtc.isSpeaking}
      filter={filter}
    />
  );
  const renderPerson = (person) => (
    <ParticipantTile
      stream={person.stream}
      name={person.name}
      role={person.role}
      avatarUrl={person.avatarUrl}
      isAudioMuted={person.isAudioMuted}
      isVideoOff={person.isVideoOff && !person.isScreenSharing}
      isScreenSharing={person.isScreenSharing}
      isSpeaking={rtc.speaking.has(person.id)}
      isConnecting={!person.isConnected}
    />
  );

  return (
    <div
      ref={containerRef}
      role="dialog"
      data-theme="default"
      aria-label={title}
      className="fixed inset-0 z-50 flex select-none flex-col overflow-hidden bg-black text-white animate-fadeIn"
    >
      <header className="z-20 flex h-14 shrink-0 items-center justify-between gap-2 border-b border-neutral-800/80 bg-neutral-950/90 px-3 md:px-6">
        <div className="min-w-0">
          <h2 className="truncate text-sm font-bold">{title}</h2>
          <p className="flex items-center gap-2 truncate text-[11px] text-neutral-400">
            <span className="font-mono font-semibold text-emerald-400">{formatTimer(seconds)}</span>
            <span>{count} in call</span>
            <span className="hidden truncate sm:inline">Started by {isHost ? 'you' : call.caller_name}</span>
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          {recordingSince > 0 && (
            <span className="rounded-full border border-red-500/50 bg-red-950/80 px-2.5 py-1 text-[11px] font-bold text-red-300">
              REC {formatTimer(Math.max(0, seconds - recordingSince))}
            </span>
          )}
          <HeaderButton
            icon={MessageSquare}
            label="Call chat"
            isActive={openDrawer === 'chat'}
            onClick={() => toggleDrawer('chat')}
            badge={rtc.messages.length > 0 && openDrawer !== 'chat' && (
              <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-emerald-500 px-1 text-[9px] font-bold text-always-black">
                {rtc.messages.length}
              </span>
            )}
          />
          <HeaderButton icon={Paperclip} label="Shared files" isActive={openDrawer === 'files'} onClick={() => toggleDrawer('files')} />
          <HeaderButton icon={Users} label="People in this call" isActive={openDrawer === 'people'} onClick={() => toggleDrawer('people')} />
          {document.fullscreenEnabled && (
            <HeaderButton
              icon={isFullscreen ? Minimize : Maximize}
              label={isFullscreen ? 'Exit full screen' : 'Full screen'}
              onClick={handleToggleFullscreen}
              className="hidden md:flex"
            />
          )}
        </div>
      </header>

      <div role="status" className="shrink-0 space-y-px text-center text-xs font-medium">
        {rtc.status === 'connecting' && <p className="px-4 py-2 text-neutral-300">Connecting to the call…</p>}
        {rtc.status === 'reconnecting' && <p className="bg-amber-500/15 px-4 py-2 text-amber-200">Connection lost. Reconnecting…</p>}
        {rtc.status === 'full' && <p className="bg-red-500/15 px-4 py-2 text-red-200">This call is full. Try again when someone leaves.</p>}
        {recorders.length > 0 && <p className="bg-red-500/15 px-4 py-2 text-red-200">{recorders.join(', ')} {recorders.length > 1 ? 'are' : 'is'} recording this call.</p>}
        {rtc.notice && (
          <p className="flex items-center justify-center gap-2 bg-neutral-800 px-4 py-2 text-neutral-200">
            {rtc.notice}
            <button type="button" onClick={rtc.dismissNotice} aria-label="Dismiss" className="cursor-pointer rounded p-1 hover:bg-neutral-700"><X className="h-3.5 w-3.5" /></button>
          </p>
        )}
        {people.length === 0 && rtc.status === 'joined' && (
          <p className="px-4 py-2 text-neutral-400">{isDirect && isHost ? 'Calling…' : 'Waiting for others to join…'}</p>
        )}
      </div>

      <div className="relative flex flex-1 overflow-hidden">
        <div className="pointer-events-none absolute inset-0 z-40 overflow-hidden">
          {rtc.reactions.map((reaction) => (
            <div key={reaction.id} className="absolute bottom-20 flex -translate-x-1/2 flex-col items-center animate-floatUp" style={{ left: `${reaction.left}%` }}>
              <span className="text-4xl drop-shadow-2xl">{reaction.emoji}</span>
              <span className="mt-1 rounded-full border border-neutral-700 bg-black/60 px-2 py-0.5 text-[10px] font-bold">{reaction.senderName}</span>
            </div>
          ))}
        </div>

        <div className="flex h-full flex-1 flex-col overflow-hidden p-3 md:p-4">
          {isPresenting ? (
            <div className="flex h-full flex-1 flex-col gap-3 overflow-hidden md:flex-row">
              <div className="min-h-0 flex-1">
                {presenter
                  ? renderPerson(presenter)
                  : <ParticipantTile stream={screenStream} name={currentUser.full_name} role={currentUser.role} isLocal isScreenSharing />}
              </div>
              <div className="flex h-32 w-full shrink-0 gap-2 overflow-x-auto md:h-full md:w-60 md:flex-col md:overflow-y-auto">
                <div className="h-full w-44 shrink-0 md:h-36 md:w-full">{localTile}</div>
                {people.filter((person) => person !== presenter).map((person) => (
                  <div key={person.id} className="h-full w-44 shrink-0 md:h-36 md:w-full">{renderPerson(person)}</div>
                ))}
              </div>
            </div>
          ) : (
            <div className={`mx-auto grid h-full w-full auto-rows-fr gap-3 md:gap-4 ${gridClass(count)}`}>
              {localTile}
              {people.map((person) => <React.Fragment key={person.id}>{renderPerson(person)}</React.Fragment>)}
            </div>
          )}
        </div>

        {openDrawer === 'chat' && (
          <InCallChatDrawer messages={rtc.messages} onSendMessage={rtc.sendMessage} onClose={() => setOpenDrawer(null)} currentUserId={currentUser.id} />
        )}
        {openDrawer === 'files' && (
          <InCallFilesDrawer roomId={call.room_id} currentUser={currentUser} files={rtc.files} onShareFile={rtc.announceFile} onClose={() => setOpenDrawer(null)} />
        )}
        {openDrawer === 'people' && (
          <InCallParticipantsDrawer
            people={[
              { id: 'me', name: `${currentUser.full_name} (You)`, email: currentUser.email, role: currentUser.role, isAudioMuted: rtc.isAudioMuted, isVideoOff: rtc.isVideoOff, isScreenSharing, isSpeaking: rtc.isSpeaking },
              ...people.map((person) => ({ ...person, isSpeaking: rtc.speaking.has(person.id) }))
            ]}
            onClose={() => setOpenDrawer(null)}
          />
        )}
      </div>

      <footer className="relative z-30 flex shrink-0 items-center justify-center border-t border-neutral-800/80 bg-neutral-950/95 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:p-4">
        {openMenu === 'reactions' && (
          <div className="absolute bottom-full z-50 mb-3 flex items-center gap-1 rounded-full border border-neutral-700 bg-neutral-900 px-3 py-2 shadow-2xl animate-fadeIn sm:gap-2">
            {QUICK_REACTIONS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                aria-label={`React with ${emoji}`}
                onClick={() => { rtc.sendReaction(emoji); setOpenMenu(null); }}
                className="cursor-pointer p-1 text-2xl transition hover:scale-125"
              >
                {emoji}
              </button>
            ))}
          </div>
        )}
        {openMenu === 'filters' && (
          <div className="absolute bottom-full z-50 mb-3 w-72 rounded-2xl border border-neutral-700 bg-neutral-900 p-4 text-xs shadow-2xl animate-fadeIn">
            <h3 className="font-bold">Video filters</h3>
            <p className="mb-3 mt-1 text-[11px] text-neutral-400">These change how you see yourself. Others see your normal picture.</p>
            <div className="grid grid-cols-4 gap-1.5">
              {FILTERS.map(({ id, label }) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={filter === id}
                  onClick={() => setFilter(id)}
                  className={`cursor-pointer truncate rounded-lg border px-1 py-1.5 text-[10px] transition ${
                    filter === id ? 'border-emerald-400 bg-emerald-500 font-bold text-always-black' : 'border-neutral-800 bg-neutral-950 text-neutral-300 hover:border-neutral-700'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-center gap-2 sm:gap-3">
          <ControlButton icon={rtc.isAudioMuted ? MicOff : Mic} label={rtc.isAudioMuted ? 'Unmute microphone' : 'Mute microphone'} tone={rtc.isAudioMuted ? 'danger' : 'normal'} onClick={rtc.toggleAudio} />
          <ControlButton icon={rtc.isVideoOff ? VideoOff : Video} label={rtc.isVideoOff ? 'Turn camera on' : 'Turn camera off'} tone={rtc.isVideoOff ? 'danger' : 'normal'} onClick={rtc.toggleVideo} />
          {navigator.mediaDevices?.getDisplayMedia && (
            <ControlButton icon={Monitor} label={isScreenSharing ? 'Stop sharing screen' : 'Share screen'} tone={isScreenSharing ? 'active' : 'normal'} onClick={rtc.toggleScreenShare} />
          )}
          {isRecordingSupported() && (
            <ControlButton icon={recordingSince ? Square : Circle} label={recordingSince ? 'Stop recording' : 'Record this call'} tone={recordingSince ? 'danger' : 'normal'} onClick={recordingSince ? handleStopRecording : handleStartRecording} />
          )}
          <ControlButton icon={Smile} label="Send a reaction" onClick={() => toggleMenu('reactions')} />
          <ControlButton icon={Wand2} label="Video filters" tone={filter === 'none' ? 'normal' : 'active'} onClick={() => toggleMenu('filters')} />
          <button
            type="button"
            onClick={handleLeave}
            className="flex h-11 cursor-pointer items-center gap-2 rounded-full bg-red-600 px-5 text-xs font-bold hover:bg-red-500 btn-danger-smooth"
          >
            <PhoneOff className="h-5 w-5" /> {isDirect ? 'End call' : 'Leave'}
          </button>
          {isHost && !isDirect && people.length > 0 && (
            <button
              type="button"
              onClick={handleEndForAll}
              className="h-11 cursor-pointer rounded-full border border-red-500/50 px-4 text-xs font-semibold text-red-300 transition hover:bg-red-950/60"
            >
              End for all
            </button>
          )}
        </div>
      </footer>
    </div>
  );
};

export default VideoCallModal;
