import React, { useState } from 'react';
import { CircleAlert, FileX, Loader2, LockKeyhole, LogIn, RefreshCw, ServerCrash, Timer, WifiOff } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';

const KINDS = {
  offline: [WifiOff, 'You are offline'],
  unreachable: [WifiOff, 'TeamSinc cannot be reached'],
  timeout: [Timer, 'This took too long'],
  signedOut: [LogIn, 'Your session has ended'],
  forbidden: [LockKeyhole, 'You do not have access to this'],
  missing: [FileX, 'This is not there any more'],
  server: [ServerCrash, 'TeamSinc has a problem'],
  other: [CircleAlert, 'This could not be loaded']
};
const BUTTON = 'inline-flex items-center gap-2 rounded-xl bg-white px-4 py-2.5 text-xs font-bold text-black transition hover:bg-neutral-200 disabled:opacity-50';

/** `onRetry` may return a promise: the button shows that it works until that is settled. */
export const RetryButton = ({ onRetry, className = BUTTON }) => {
  const [isBusy, setIsBusy] = useState(false);
  const retry = async () => {
    setIsBusy(true);
    try {
      await onRetry();
    } finally {
      setIsBusy(false);
    }
  };
  const Icon = isBusy ? Loader2 : RefreshCw;
  return <button type="button" onClick={retry} disabled={isBusy} className={className}><Icon className={`h-3.5 w-3.5 ${isBusy ? 'animate-spin' : ''}`} aria-hidden="true" /> {isBusy ? 'Trying again' : 'Try again'}</button>;
};

/** In the place of content that could not be loaded. `kind` comes from failureKind, `children` says what is missing. */
export const ErrorState = ({ kind = 'other', onRetry, children }) => {
  const { logout } = useAuth();
  const [Icon, title] = KINDS[kind];
  return (
    <div role="alert" className="flex w-full flex-col items-center rounded-2xl border border-neutral-800 bg-neutral-950 px-6 py-12 text-center">
      <Icon className="h-7 w-7 text-neutral-400" aria-hidden="true" />
      <p className="mt-3 text-sm font-semibold text-white">{title}</p>
      <p className="mt-1 max-w-sm text-xs leading-relaxed text-neutral-400">{children}</p>
      <div className="mt-4">
        {kind === 'signedOut' ? <button type="button" onClick={logout} className={BUTTON}>Sign in again</button>
          : onRetry && !['forbidden', 'missing'].includes(kind) && <RetryButton onRetry={onRetry} />}
      </div>
    </div>
  );
};
