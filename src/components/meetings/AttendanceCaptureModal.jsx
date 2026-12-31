import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Camera, CheckCircle2, Loader2, RotateCcw, X } from 'lucide-react';
import { attendanceApi } from '../../api/attendanceApi';
import { useCountdown } from '../../hooks/useCountdown';
import { useDialog } from '../../hooks/useDialog';
import { describeError } from '../../utils/notices';

const MAX_WIDTH = 1280;
const PRIMARY = 'flex flex-1 items-center justify-center gap-2 rounded-xl bg-white py-3 text-sm font-bold text-black transition hover:bg-neutral-200 disabled:opacity-50';
const SECONDARY = 'flex flex-1 items-center justify-center gap-2 rounded-xl border border-neutral-700 py-3 text-sm font-semibold text-white transition hover:bg-neutral-900 disabled:opacity-50';
const ASK_ADMIN = 'If it still does not work, ask an Admin to mark you present.';

const describeCameraError = ({ name }) => {
  if (name === 'NotAllowedError') return `Camera access is blocked. Allow the camera for this site in your browser settings, then try again. ${ASK_ADMIN}`;
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No camera was found on this device. Use your phone, or ask an Admin to mark you present.';
  if (name === 'NotReadableError') return `Another app is using the camera. Close it, then try again. ${ASK_ADMIN}`;
  return `The camera could not be opened. ${ASK_ADMIN}`;
};

/** The current camera picture as a JPEG file. */
const takePicture = (video) => new Promise((resolve, reject) => {
  const scale = Math.min(1, MAX_WIDTH / video.videoWidth);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);
  canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
  canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The photo could not be taken. Please try again.'))), 'image/jpeg', 0.82);
});

/**
 * Consent, live camera, review, "Mark attendance". The camera runs only while its picture is shown.
 * isRecorded, isStopped: somebody else marked this person, or the window is gone, while the dialog was open.
 */
export const AttendanceCaptureModal = ({ session, isRecorded, isStopped, onClose, onAnswered }) => {
  const [chosenStep, setStep] = useState('consent'); // consent | camera | review | done
  const [isOver, setIsOver] = useState(false);
  const [isReady, setIsReady] = useState(false);
  const [photo, setPhoto] = useState(null); // { blob, url }
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const videoRef = useRef(null);
  const { label: timeLeft } = useCountdown(session.secondsLeft, session.id, () => setIsOver(true));
  const isClosed = !saving && chosenStep !== 'done' && (isRecorded || isStopped || isOver);
  const step = isClosed ? 'closed' : chosenStep;
  const isFinished = step === 'done' || step === 'closed';
  const close = () => { if (!saving) onClose(); };
  const dialogRef = useDialog(true, close);

  useEffect(() => {
    if (step !== 'camera') return undefined;
    let isCancelled = false;
    let stream;
    const stop = () => stream?.getTracks().forEach((track) => track.stop());

    const open = async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser has no camera access.');
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'user', width: { ideal: MAX_WIDTH }, height: { ideal: 960 } } });
        if (isCancelled) return stop();
        stream.getVideoTracks()[0].addEventListener('ended', () => {
          setIsReady(false);
          setError('The camera was disconnected. Try again.');
        });
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        if (!isCancelled) setIsReady(true);
      } catch (err) {
        stop();
        if (isCancelled) return undefined;
        console.warn('Attendance camera:', err);
        setError(describeCameraError(err));
      }
      return undefined;
    };
    open();
    return () => {
      isCancelled = true;
      stop();
      setIsReady(false);
    };
  }, [step]);

  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo.url); }, [photo]);

  const openCamera = () => {
    setError('');
    setPhoto(null);
    setStep('camera');
  };
  // Going through "consent" for a moment restarts the camera effect.
  const retryCamera = () => {
    setStep('consent');
    setTimeout(openCamera);
  };
  const capture = async () => {
    try {
      const blob = await takePicture(videoRef.current);
      setPhoto({ blob, url: URL.createObjectURL(blob) });
      setStep('review');
    } catch (err) {
      setError(err.message);
    }
  };
  const submit = async () => {
    setSaving(true);
    setError('');
    try {
      await attendanceApi.submitPhoto(session, photo.blob);
      setPhoto(null);
      setStep('done');
    } catch (err) {
      setError(describeError(err, 'Your attendance could not be saved.'));
    } finally {
      setSaving(false);
      onAnswered(); // also after an error: the answer may have arrived although the reply did not
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-always-black/85 animate-fadeIn sm:items-center sm:p-4">
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="attendance-title" tabIndex={-1} className="flex max-h-[94dvh] w-full max-w-lg flex-col overflow-y-auto rounded-t-3xl border border-neutral-800 bg-neutral-950 outline-none sm:rounded-3xl">
        <header className="flex items-start justify-between gap-3 px-5 pb-3 pt-4">
          <div className="min-w-0">
            <h2 id="attendance-title" className="text-lg font-bold text-white">{step === 'done' ? 'You are marked present' : step === 'closed' ? (isRecorded ? 'Attendance already recorded' : 'Attendance is closed') : 'Mark your attendance'}</h2>
            <p className="truncate text-xs text-neutral-400">{session.meetingTitle}{!isFinished && `, ${timeLeft} left`}</p>
          </div>
          <button type="button" onClick={close} aria-label="Close" className="rounded-lg p-1.5 text-neutral-400 transition hover:bg-neutral-900 hover:text-white"><X className="h-5 w-5" /></button>
        </header>

        <div className="space-y-4 px-5 pb-5">
          {step === 'consent' && (
            <>
              <p className="text-sm leading-relaxed text-neutral-300">
                Your camera opens and you take one photo of your face. Only the Founder can see it, next to your name and the time.
                After you mark your attendance you cannot open it again yourself. It is stored privately and removed after a month, or earlier together with the meeting. Only your attendance stays. No video or sound is recorded.
              </p>
              <button type="button" data-autofocus onClick={openCamera} className={`w-full ${PRIMARY}`}><Camera className="h-4 w-4" /> Agree and open camera</button>
              <p className="text-xs text-neutral-500">Prefer no photo? Ask an Admin to mark you present.</p>
            </>
          )}

          {(step === 'camera' || step === 'review') && (
            <div className="relative aspect-[4/3] overflow-hidden rounded-2xl border-2 border-neutral-600 bg-black">
              {step === 'review'
                ? <img src={photo.url} alt="Your photo" className="h-full w-full object-cover" />
                : <video ref={videoRef} muted playsInline aria-label="Live camera preview" className="h-full w-full object-cover" />}
              {step === 'camera' && !isReady && !error && <p className="absolute inset-0 flex items-center justify-center text-sm text-neutral-300">Opening the camera...</p>}
            </div>
          )}

          {error && !isFinished && <p role="alert" className="text-sm text-red-300">{error}</p>}

          {step === 'camera' && (
            <div className="flex">
              {error && !isReady
                ? <button type="button" onClick={retryCamera} className={PRIMARY}><RotateCcw className="h-4 w-4" /> Try again</button>
                : <button type="button" onClick={capture} disabled={!isReady} className={PRIMARY}><Camera className="h-4 w-4" /> Take photo</button>}
            </div>
          )}
          {step === 'review' && (
            <div className="flex gap-3">
              <button type="button" onClick={openCamera} disabled={saving} className={SECONDARY}>Retake</button>
              <button type="button" onClick={submit} disabled={saving} className={PRIMARY}>{saving && <Loader2 className="h-4 w-4 animate-spin" />} Mark attendance</button>
            </div>
          )}
          {isFinished && (
            <>
              {step === 'done'
                ? <p className="flex items-center gap-2 text-sm text-emerald-300"><CheckCircle2 className="h-5 w-5 shrink-0" /> Your photo was saved. Only the Founder can see it.</p>
                : <p role="status" className="text-sm leading-relaxed text-neutral-300">{isRecorded ? 'Your attendance was recorded in the meantime. You can see it in the Meeting Hub under My Attendance.' : 'It can no longer be answered. If you were at the meeting, ask an Admin to mark you present.'}</p>}
              <button type="button" onClick={onClose} className={`w-full ${PRIMARY}`}>Done</button>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
