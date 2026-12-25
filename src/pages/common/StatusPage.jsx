import React from 'react';
import BrandLogo from '../../components/common/BrandLogo';
import { RetryButton } from '../../components/common/ErrorState';

const PAGES = {
  forbidden: { code: 403, title: 'You do not have access to this page', text: 'It belongs to another role. If you need it for your work, ask the Founder to change your role.' },
  failed: { code: 500, title: 'This page stopped working', text: 'The problem was recorded. Load the page again; what you had saved is still there.' },
  unavailable: { code: 503, title: 'TeamSinc cannot be reached', text: 'You are still signed in, but your profile could not be loaded. Check your connection and try again in a moment.' },
  updated: { title: 'There is a new version of TeamSinc', text: 'Load the page again to use it.' },
  maintenance: { code: 503, title: 'TeamSinc is being updated', text: 'We will be back in a few minutes. Nothing you saved is lost.' }
};
const BUTTON = 'rounded-xl px-5 py-2.5 text-sm font-semibold transition';

/** A full page for a problem. It uses plain links, because it is also shown when the app itself has failed. */
export const StatusPage = ({ kind, homePath = '/', reference, onRetry = () => window.location.reload() }) => {
  const { code, title, text } = PAGES[kind];
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-10 bg-black px-6 py-12 text-center text-neutral-100">
      <BrandLogo size="default" />
      <div role={kind === 'forbidden' ? undefined : 'alert'} className="max-w-md space-y-3">
        {code && <p className="text-sm font-semibold text-neutral-400">Error {code}</p>}
        <h1 className="text-2xl font-bold text-white">{title}</h1>
        <p className="text-sm leading-relaxed text-neutral-300">{text}</p>
        {reference && <p className="text-xs text-neutral-400">Reference: <code className="select-all text-neutral-200">{reference}</code></p>}
      </div>
      <div className="flex flex-wrap justify-center gap-3">
        {kind !== 'forbidden' && <RetryButton onRetry={onRetry} className={`inline-flex items-center gap-2 ${BUTTON} bg-white text-black hover:bg-neutral-200`} />}
        {kind !== 'maintenance' && <a href={homePath} className={`${BUTTON} ${kind === 'forbidden' ? 'bg-white text-black hover:bg-neutral-200' : 'border border-neutral-700 text-white hover:bg-neutral-900'}`}>Go to the dashboard</a>}
      </div>
    </main>
  );
};
