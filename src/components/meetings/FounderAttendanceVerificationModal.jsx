import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, CheckCircle2, Copy, Fingerprint, Loader2, ShieldCheck, Smartphone, X } from 'lucide-react';
import { founderVerificationApi } from '../../api/founderVerificationApi';
import { useDialog } from '../../hooks/useDialog';
import { chooseVerificationStep, describeVerificationProblem, qrImageSource } from '../../utils/founderVerification';
import { showNotice } from '../../utils/notices';

const PRIMARY = 'flex w-full items-center justify-center gap-2 rounded-xl bg-white py-2.5 text-sm font-bold text-black transition hover:bg-neutral-200 disabled:opacity-50';
const SECONDARY = 'flex w-full items-center justify-center gap-2 rounded-xl border border-neutral-700 py-2.5 text-sm font-semibold text-white transition hover:bg-neutral-900 disabled:opacity-50';
const SUBTITLES = {
  loading: 'Checking your verification',
  'not-enrolled': 'Set-up required, once',
  'app-enrol': 'Set-up in progress',
  'app-verify': 'Waiting for your code',
  'passkey-verify': 'Waiting for your passkey',
  'passkey-add': 'Verified',
  verified: 'Verified',
  unavailable: 'Your passkey cannot be used here',
  failed: 'Verification failed'
};

const Title = ({ icon: Icon, children, text }) => (
  <div className="space-y-2 text-center">
    <Icon className="mx-auto h-9 w-9 text-neutral-300" aria-hidden="true" />
    <p className="text-sm font-semibold text-white">{children}</p>
    {text && <p className="text-xs leading-relaxed text-neutral-400">{text}</p>}
  </div>
);

/**
 * Confirms the Founder's second factor before attendance starts. Calls `onVerified` once Supabase has
 * confirmed it; the server checks the same thing again.
 */
const FounderAttendanceVerificationModal = ({ isOpen, onClose, onVerified }) => {
  const [step, setStep] = useState('loading');
  const [factor, setFactor] = useState(null);
  const [appFactor, setAppFactor] = useState(null); // the finished authenticator app, if there is one
  const [enrolment, setEnrolment] = useState(null); // the QR code and secret, only while this set-up is open
  const [code, setCode] = useState('');
  const [addPasskey, setAddPasskey] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);
  const [passkeysOff, setPasskeysOff] = useState(false);
  const onVerifiedRef = useRef(onVerified);
  onVerifiedRef.current = onVerified;
  const openRef = useRef(false);
  const unfinishedRef = useRef(null);
  const promptRef = useRef(null);
  const canUsePasskeys = !passkeysOff && founderVerificationApi.passkeysSupported();

  const fail = useCallback((error) => {
    if (!openRef.current) return;
    console.error('Founder verification:', error);
    const described = describeVerificationProblem(error);
    if (described.next === 'use-app') setPasskeysOff(true);
    setProblem(described);
  }, []);

  const finish = useCallback(async () => {
    if (!openRef.current) return;
    setStep('verified');
    await onVerifiedRef.current?.();
  }, []);

  const begin = useCallback(async () => {
    setStep('loading');
    setProblem(null);
    setCode('');
    setEnrolment(null);
    try {
      if (await founderVerificationApi.getRecentMethod()) return await finish();
      const factors = await founderVerificationApi.getFactors();
      const choice = chooseVerificationStep(factors, founderVerificationApi.passkeysSupported());
      if (!openRef.current) return undefined;
      setAppFactor(chooseVerificationStep(factors, false).factor);
      setFactor(choice.factor);
      setStep(choice.step);
    } catch (error) {
      fail(error);
      setStep('failed');
    }
    return undefined;
  }, [fail, finish]);

  useEffect(() => {
    if (!isOpen) return undefined;
    openRef.current = true;
    begin();
    return () => {
      openRef.current = false;
      promptRef.current?.abort();
      setEnrolment(null);
      const unfinished = unfinishedRef.current;
      unfinishedRef.current = null;
      // What cannot be removed now is removed before the next set-up starts.
      if (unfinished) founderVerificationApi.cancelEnrolment(unfinished).catch((error) => console.warn('An unfinished set-up is still registered:', error.message));
    };
  }, [isOpen, begin]);

  const dialogRef = useDialog(isOpen, onClose);
  if (!isOpen) return null;

  const run = async (action) => {
    setBusy(true);
    setProblem(null);
    try {
      await action();
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  };
  const withPrompt = (action) => run(async () => {
    promptRef.current = new AbortController();
    await action(promptRef.current.signal);
    if (!(await founderVerificationApi.getRecentMethod())) throw new Error('Supabase did not confirm the second factor.');
    await finish();
  });

  const enrolApp = () => run(async () => {
    const enrolled = await founderVerificationApi.enrolApp();
    unfinishedRef.current = enrolled.id;
    setCode('');
    setEnrolment(enrolled.totp);
    setFactor(enrolled);
    setStep('app-enrol');
  });
  const enrolPasskey = () => withPrompt((signal) => founderVerificationApi.enrolPasskey(signal));
  const verifyPasskey = () => withPrompt((signal) => founderVerificationApi.verifyPasskey(factor.id, signal));
  const verifyApp = (event) => {
    event.preventDefault();
    event.stopPropagation(); // React passes events through portals to the form that opened this dialog.
    run(async () => {
      setCode('');
      await founderVerificationApi.verifyApp(factor.id, code);
      unfinishedRef.current = null;
      setEnrolment(null);
      if (!(await founderVerificationApi.getRecentMethod())) throw new Error('Supabase did not confirm the second factor.');
      if (addPasskey && canUsePasskeys) setStep('passkey-add');
      else await finish();
    });
  };
  const switchToApp = () => {
    setProblem(null);
    setFactor(appFactor);
    setStep('app-verify');
  };
  const copySecret = async () => {
    try {
      await navigator.clipboard.writeText(enrolment.secret);
      showNotice('Key copied. Paste it into your authenticator app only.');
    } catch {
      showNotice('The key could not be copied. Type it into your app instead.', 'error');
    }
  };

  const codeForm = (label) => (
    <form onSubmit={verifyApp} className="space-y-3">
      <label className="block text-xs font-semibold text-neutral-300" htmlFor="founder-code">Six-digit code</label>
      <input id="founder-code" data-autofocus autoFocus inputMode="numeric" autoComplete="one-time-code" value={code} disabled={busy} aria-describedby={problem ? 'founder-problem' : undefined} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} className="w-full rounded-xl border border-neutral-700 bg-neutral-900 px-3 py-3 text-center font-mono text-xl tracking-[0.35em] text-white outline-none focus:border-white" />
      {step === 'app-verify' && canUsePasskeys && (
        <label className="flex items-center gap-2 text-xs text-neutral-300"><input type="checkbox" checked={addPasskey} onChange={(e) => setAddPasskey(e.target.checked)} className="h-4 w-4 accent-white" /> Then set up a passkey for next time</label>
      )}
      <button type="submit" disabled={busy || code.length !== 6} className={PRIMARY}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} {label}</button>
    </form>
  );

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-end justify-center bg-always-black/80 sm:items-center sm:p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="founder-verify-title" className="flex max-h-[92vh] w-full max-w-md flex-col rounded-t-3xl border border-neutral-800 bg-neutral-950 outline-none sm:rounded-3xl">
        <header className="flex shrink-0 items-center gap-3 border-b border-neutral-800 px-5 py-4">
          <ShieldCheck className="h-5 w-5 shrink-0 text-neutral-300" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <h2 id="founder-verify-title" className="text-base font-bold text-white">Verify Founder identity</h2>
            <p role="status" className="text-xs text-neutral-400">{SUBTITLES[step]}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-neutral-400 transition hover:bg-neutral-900 hover:text-white"><X className="h-5 w-5" /></button>
        </header>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
          {problem && (
            <p id="founder-problem" role="alert" className="flex items-start gap-2 rounded-xl border border-rose-800 bg-rose-950/30 p-3 text-xs leading-relaxed text-rose-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> {problem.message}
            </p>
          )}

          {step === 'loading' && <p className="flex items-center justify-center gap-2 py-8 text-sm text-neutral-400"><Loader2 className="h-4 w-4 animate-spin" /> One moment</p>}
          {step === 'verified' && <p className="flex items-center justify-center gap-2 py-6 text-sm font-semibold text-emerald-300"><CheckCircle2 className="h-5 w-5" /> You are verified for the next five minutes.</p>}

          {step === 'not-enrolled' && (
            <>
              <Title icon={ShieldCheck} text="Opening attendance needs a second proof that it is you. Set it up once; afterwards it takes a few seconds.">Add a second step</Title>
              <button type="button" onClick={enrolApp} disabled={busy} className={PRIMARY}><Smartphone className="h-4 w-4" aria-hidden="true" /> Set up an authenticator app</button>
              {canUsePasskeys && <button type="button" onClick={enrolPasskey} disabled={busy} className={SECONDARY}><Fingerprint className="h-4 w-4" aria-hidden="true" /> Set up a passkey or security key</button>}
              <p className="text-xs leading-relaxed text-neutral-500">Any authenticator app works, such as Google Authenticator, Microsoft Authenticator or 1Password.</p>
            </>
          )}

          {step === 'app-enrol' && (problem?.next === 'restart'
            ? <button type="button" onClick={enrolApp} disabled={busy} className={PRIMARY}>Get a new QR code</button>
            : (
              <>
                {enrolment && (
                  <div className="space-y-3 text-center">
                    <p className="text-xs text-neutral-300">Scan this with your authenticator app, then enter the code it shows.</p>
                    {/* Fixed white with its own margin: a scanner needs dark on light in every theme. */}
                    <img src={qrImageSource(enrolment.qr_code)} alt="QR code for your authenticator app" className="mx-auto h-52 w-52 rounded-xl bg-always-white p-3" />
                    <details className="text-left text-xs text-neutral-400">
                      <summary className="cursor-pointer text-center font-semibold text-neutral-300">I cannot scan the code</summary>
                      <p className="mt-2">Choose “Enter a set-up key” in your app and type this key. Do not share it; it is shown only now.</p>
                      <div className="mt-2 flex items-center gap-2 rounded-lg border border-neutral-800 p-2">
                        <code className="min-w-0 flex-1 break-all text-white">{enrolment.secret}</code>
                        <button type="button" onClick={copySecret} aria-label="Copy the key" className="rounded-lg p-2 text-neutral-300 hover:bg-neutral-900"><Copy className="h-4 w-4" /></button>
                      </div>
                    </details>
                  </div>
                )}
                {codeForm('Finish set-up')}
              </>
            ))}

          {step === 'app-verify' && (
            <>
              <Title icon={Smartphone} text="Open your authenticator app and enter the current code for TeamSync.">Enter your code</Title>
              {codeForm('Verify')}
              <details className="text-xs text-neutral-400">
                <summary className="cursor-pointer font-semibold text-neutral-300">I no longer have this app</summary>
                <p className="mt-2 leading-relaxed">For your safety it cannot be replaced from here. Someone with access to the Supabase project has to remove the old factor from your account; then you can set up a new one.</p>
              </details>
            </>
          )}

          {step === 'passkey-verify' && (
            <>
              <Title icon={Fingerprint} text="Your browser will ask for your fingerprint, face, PIN or security key.">Use your passkey</Title>
              {!passkeysOff && <button type="button" onClick={verifyPasskey} disabled={busy} className={PRIMARY}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} Verify with passkey</button>}
              {appFactor && <button type="button" onClick={switchToApp} disabled={busy} className={SECONDARY}><Smartphone className="h-4 w-4" aria-hidden="true" /> Use your authenticator app</button>}
            </>
          )}
          {step === 'passkey-add' && (
            <>
              <Title icon={Fingerprint} text="You are verified. Your browser will ask for your fingerprint, face, PIN or security key.">Set up a passkey</Title>
              {!passkeysOff && <button type="button" onClick={enrolPasskey} disabled={busy} className={PRIMARY}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} Set up passkey</button>}
              <button type="button" onClick={finish} disabled={busy} className={SECONDARY}>Continue without it</button>
            </>
          )}
          {step === 'unavailable' && (
            <>
              <Title icon={Fingerprint} text="This browser does not support passkeys. Open TeamSync in the browser where you set it up.">Your passkey is not available here</Title>
              <button type="button" onClick={onClose} className={SECONDARY}>Close</button>
            </>
          )}
          {step === 'failed' && <button type="button" onClick={begin} className={PRIMARY}>Try again</button>}
        </div>
      </div>
    </div>,
    document.body
  );
};

export default FounderAttendanceVerificationModal;
