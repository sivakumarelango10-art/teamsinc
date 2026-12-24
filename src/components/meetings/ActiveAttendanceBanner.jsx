import React, { useCallback, useEffect, useState } from 'react';
import { Camera } from 'lucide-react';
import { attendanceApi } from '../../api/attendanceApi';
import { useAuth } from '../../hooks/useAuth';
import { useCountdown } from '../../hooks/useCountdown';
import { useRealtime } from '../../hooks/useRealtime';
import { AttendanceCaptureModal } from './AttendanceCaptureModal';

/** Shown on every page while an attendance window waits for this person. */
export const ActiveAttendanceBanner = () => {
  const { profile, role } = useAuth();
  const isExpected = role === 'ADMIN' || role === 'MEMBER';
  const [session, setSession] = useState(null);
  const [answering, setAnswering] = useState(null); // the session the dialog is open for; the banner may move on to another

  const refresh = useCallback(async () => {
    try {
      setSession(await attendanceApi.getActiveSession());
    } catch (err) {
      console.error('Could not check for open attendance:', err); // checked again on the next change
    }
  }, []);

  useEffect(() => { if (isExpected) refresh(); }, [isExpected, refresh]);
  useRealtime(`meeting_attendance?user_id=eq.${profile?.id}`, refresh, { enabled: isExpected && Boolean(profile?.id) });

  const { seconds, label } = useCountdown(session?.secondsLeft ?? 0, session?.id, refresh);
  const isWaiting = session?.status === 'UNMARKED' && seconds > 0;
  if (!isWaiting && !answering) return null;
  const isRecorded = session?.id === answering?.id && session?.status !== 'UNMARKED';

  return (
    <>
      {isWaiting && (
        <section aria-label="Attendance is open" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white px-4 py-3 text-black">
          <div className="min-w-0">
            <p className="truncate text-sm font-bold">Attendance is open for {session.meetingTitle}</p>
            <p className="text-xs text-neutral-700"><span role="timer" className="font-semibold tabular-nums">{label}</span> left to mark yourself present with a photo</p>
          </div>
          <button type="button" onClick={() => setAnswering({ ...session, secondsLeft: seconds })} className="flex items-center gap-2 rounded-xl bg-black px-4 py-2.5 text-xs font-bold text-white transition hover:bg-neutral-800">
            <Camera className="h-4 w-4" /> Mark attendance
          </button>
        </section>
      )}
      {answering && <AttendanceCaptureModal session={answering} isRecorded={isRecorded} isStopped={!session} onClose={() => setAnswering(null)} onAnswered={refresh} />}
    </>
  );
};
