import React from 'react';
import { X, Mic, MicOff, Video, VideoOff, Monitor, Users, ShieldAlert, Shield } from 'lucide-react';

const getRoleBadge = (r) => {
  if (r === 'FOUNDER') {
    return (
      <span className="inline-flex items-center gap-0.5 text-[9px] font-bold bg-white text-black px-1.5 py-0.5 rounded border border-white">
        <ShieldAlert className="w-2.5 h-2.5 text-black" /> Founder
      </span>
    );
  }
  if (r === 'FOUNDING_ADVISOR') {
    return (
      <span className="inline-flex items-center gap-0.5 text-[9px] font-semibold bg-purple-950/80 text-purple-200 px-1.5 py-0.5 rounded border border-purple-800">
        <Shield className="w-2.5 h-2.5 text-purple-300" /> Advisor
      </span>
    );
  }
  if (r === 'ADMIN') {
    return (
      <span className="inline-flex items-center gap-0.5 text-[9px] font-semibold bg-neutral-900 text-neutral-300 px-1.5 py-0.5 rounded border border-neutral-700">
        <Shield className="w-2.5 h-2.5" /> Admin
      </span>
    );
  }
  return null;
};

const State = ({ icon: Icon, label, className }) => (
  <span role="img" aria-label={label} title={label}><Icon className={`h-3.5 w-3.5 ${className}`} /></span>
);

const InCallParticipantsDrawer = ({ people, onClose }) => (
  <div className="absolute inset-0 z-50 flex h-full shrink-0 flex-col border-l border-neutral-800 bg-neutral-950 shadow-2xl sm:static sm:w-80">
    <div className="flex items-center justify-between border-b border-neutral-800 bg-neutral-900/80 px-4 py-3.5">
      <h3 className="flex items-center gap-2 text-sm font-bold text-white">
        <Users className="h-4 w-4 text-emerald-400" /> In call ({people.length})
      </h3>
      <button
        type="button"
        onClick={onClose}
        aria-label="Close participants"
        className="cursor-pointer rounded-lg p-1 text-neutral-400 transition hover:bg-neutral-800 hover:text-white"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
    <ul className="flex-1 space-y-2 overflow-y-auto p-3 text-xs">
      {people.map((person) => (
        <li key={person.id} className="flex items-center justify-between gap-2 rounded-xl border border-neutral-800 bg-neutral-900/60 p-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full border bg-neutral-800 font-bold text-white ${person.isSpeaking ? 'border-emerald-400' : 'border-neutral-700'}`}>
              {person.name?.charAt(0)}
            </div>
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 font-semibold text-white">
                <span className="truncate">{person.name}</span>
                {getRoleBadge(person.role)}
              </p>
              <p className="truncate text-[10px] text-neutral-400">{person.email}</p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {person.isScreenSharing && <State icon={Monitor} label="Sharing screen" className="text-emerald-400" />}
            {person.isVideoOff
              ? <State icon={VideoOff} label="Camera off" className="text-neutral-500" />
              : <State icon={Video} label="Camera on" className="text-emerald-400" />}
            {person.isAudioMuted
              ? <State icon={MicOff} label="Microphone off" className="text-red-400" />
              : <State icon={Mic} label="Microphone on" className="text-emerald-400" />}
          </div>
        </li>
      ))}
    </ul>
  </div>
);

export default InCallParticipantsDrawer;
