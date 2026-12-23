import React, { useCallback, useEffect, useState } from 'react';
import { Camera } from 'lucide-react';
import { attendanceApi } from '../../api/attendanceApi';
import { useAuth } from '../../hooks/useAuth';
import { useCountdown } from '../../hooks/useCountdown';
import { useRealtime } from '../../hooks/useRealtime';
import { AttendanceCaptureModal } from './AttendanceCaptureModal';

/** Shown on every page while an attendance window waits for this person. */
export const ActiveAttendanceBanner = () => {
  const { role } = useAuth();
  const isExpected = role === 'ADMIN' || role === 'MEMBER';
  const [session, setSession] = useState(null);
  const [isCapturing, setIsCapturing] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setSession(await attendanceApi.getActiveSession());
    } catch (err) {
      console.error('Could not check for open attendance:', err); // checked again on the next change
    }
  }, []);

  useEffect(() => {
    if (!isExpected) return undefined;
    refresh();
    // Phones drop live updates while the app is in the background.
    const refreshWhenVisible = () => document.visibilityState === 'visible' && refresh();
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => document.removeEventListener('visibilitychange', refreshWhenVisible);
  }, [isExpected, refresh]);
  useRealtime('meeting_attendance', refresh, { enabled: isExpected });

  const { seconds, label } = useCountdown(session?.secondsLeft ?? 0, session?.id, () => {
    setIsCapturing(false);
    refresh();
  });
  const isWaiting = session?.status === 'UNMARKED' && seconds > 0;
  if (!isWaiting && !isCapturing) return null;

  return (
    <>
      {isWaiting && (
        <section aria-label="Attendance is open" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white px-4 py-3 text-black">
          <div className="min-w-0">
            <p className="truncate text-sm font-bold">Attendance is open for {session.meetingTitle}</p>
            <p className="text-xs text-neutral-700"><span role="timer" className="font-semibold tabular-nums">{label}</span> left to mark yourself present with a photo</p>
          </div>
          <button type="button" onClick={() => setIsCapturing(true)} className="flex items-center gap-2 rounded-xl bg-black px-4 py-2.5 text-xs font-bold text-white transition hover:bg-neutral-800">
            <Camera className="h-4 w-4" /> Mark attendance
          </button>
        </section>
      )}
      {isCapturing && <AttendanceCaptureModal session={session} timeLeft={label} onClose={() => setIsCapturing(false)} onMarked={refresh} />}
    </>
  );
};
