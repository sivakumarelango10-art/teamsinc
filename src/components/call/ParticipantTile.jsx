import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Monitor, Volume2 } from 'lucide-react';
import Avatar from '../common/Avatar';

const FILTER_STYLES = {
  none: undefined,
  studio: 'brightness(1.15) contrast(1.1) saturate(1.1)',
  warm: 'sepia(0.2) saturate(1.2) brightness(1.05)',
  cool: 'hue-rotate(180deg) saturate(0.9) brightness(1.05)',
  vibrant: 'saturate(1.6) contrast(1.1)',
  sepia: 'sepia(0.7) contrast(1.1)',
  noir: 'grayscale(1) contrast(1.2) brightness(0.95)',
  neon: 'hue-rotate(90deg) contrast(1.3) saturate(1.5)'
};

const ParticipantTileComponent = ({
  stream,
  name,
  role,
  avatarUrl,
  isLocal = false,
  isAudioMuted = false,
  isVideoOff = false,
  isScreenSharing = false,
  isSpeaking = false,
  isConnecting = false,
  filter = 'none'
}) => {
  const audioRef = useRef(null);
  const [isSoundBlocked, setIsSoundBlocked] = useState(false);

  // The picture has no sound of its own: muted video may always start without a tap.
  const attachVideo = useCallback((element) => {
    if (element && element.srcObject !== stream) element.srcObject = stream;
  }, [stream]);

  const playSound = useCallback(() => {
    audioRef.current?.play().then(
      () => setIsSoundBlocked(false),
      (err) => { if (err.name === 'NotAllowedError') setIsSoundBlocked(true); }
    );
  }, []);

  useEffect(() => {
    if (!audioRef.current) return;
    audioRef.current.srcObject = stream;
    playSound();
  }, [stream, playSound]);

  return (
    <div data-theme="default" className={`relative flex h-full w-full items-center justify-center overflow-hidden rounded-2xl border bg-neutral-950 transition-colors md:rounded-3xl ${
      isSpeaking ? 'border-emerald-500 ring-2 ring-emerald-500/80' : 'border-neutral-800/80'
    }`}
    >
      {!isLocal && <audio ref={audioRef} autoPlay playsInline />}

      {isVideoOff ? (
        <Avatar src={avatarUrl} name={name} size="2xl" rounded="rounded-full" className="max-h-[60%] max-w-[60%]" />
      ) : (
        <video
          ref={attachVideo}
          autoPlay
          playsInline
          muted
          style={{ filter: FILTER_STYLES[filter] }}
          className={`h-full w-full ${isScreenSharing ? 'object-contain' : 'object-cover'} ${isLocal && !isScreenSharing ? 'scale-x-[-1]' : ''}`}
        />
      )}

      {isConnecting && (
        <p className="absolute inset-x-0 top-3 text-center text-[11px] font-semibold text-amber-200">Connecting…</p>
      )}
      {isSoundBlocked && (
        <button
          type="button"
          onClick={playSound}
          className="absolute top-3 flex cursor-pointer items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-xs font-bold text-black"
        >
          <Volume2 className="h-3.5 w-3.5" /> Tap to hear {name}
        </button>
      )}
      {isScreenSharing && (
        <p className="absolute left-3 top-3 flex items-center gap-1.5 rounded-xl border border-neutral-700 bg-neutral-900/90 px-2.5 py-1 text-xs font-semibold text-white">
          <Monitor className="h-3.5 w-3.5 text-emerald-400" /> {isLocal ? 'Your screen' : 'Screen'}
        </p>
      )}

      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between gap-2 bg-gradient-to-t from-black/90 to-transparent p-3">
        <p className="flex min-w-0 items-center gap-1.5 text-xs font-semibold text-white">
          <span className="truncate">{name}{isLocal && ' (You)'}</span>
          {role === 'FOUNDER' && <span className="shrink-0 text-[10px] text-neutral-300">Founder</span>}
        </p>
        {!(isLocal && isScreenSharing) && (
          <span
            role="img"
            aria-label={isAudioMuted ? 'Microphone off' : 'Microphone on'}
            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${isAudioMuted ? 'bg-red-500/90 text-white' : 'bg-black/60 text-emerald-400'}`}
          >
            {isAudioMuted ? <MicOff className="h-3 w-3" /> : <Mic className="h-3 w-3" />}
          </span>
        )}
      </div>
    </div>
  );
};

const ParticipantTile = React.memo(ParticipantTileComponent);
export default ParticipantTile;
