import React, { useState, useSyncExternalStore } from 'react';
import { Link } from 'react-router-dom';
import { allowsAnalytics, needsChoice, saveChoice, watchChoice } from '../../utils/cookieChoice';
import { CheckField, FormDialog } from './FormDialog';

const CookieDialog = ({ onClose }) => {
  const [analytics, setAnalytics] = useState(allowsAnalytics);
  return (
    <FormDialog title="Cookie settings" submitLabel="Save my choice" failure="Your choice could not be saved." onSubmit={() => saveChoice({ analytics })} onClose={onClose}>
      <div className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-3 text-xs">
        <p className="font-semibold text-white">Necessary: always on</p>
        <p className="mt-1 leading-relaxed text-neutral-400">Keeps you signed in and remembers your theme, your notification device and this choice.</p>
      </div>
      <CheckField label="Page statistics" hint="Counts which kinds of pages are opened. Without your name, ids or searches." checked={analytics} onChange={setAnalytics} />
    </FormDialog>
  );
};

export const CookieSettingsButton = ({ className }) => {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setIsOpen(true)} className={className}>Change cookie settings</button>
      {isOpen && <CookieDialog onClose={() => setIsOpen(false)} />}
    </>
  );
};

const CHOICE = 'rounded-xl border border-neutral-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-neutral-800';

/** Asks once. Accepting and rejecting look the same and take one click each. */
export const CookieBanner = () => {
  const isAsking = useSyncExternalStore(watchChoice, needsChoice);
  const [isOpen, setIsOpen] = useState(false);
  if (!isAsking) return null;
  return (
    <section aria-label="Cookie choice" className="fixed inset-x-3 bottom-3 z-40 mx-auto max-w-2xl rounded-2xl border border-neutral-700 bg-neutral-900 p-4 shadow-2xl sm:p-5">
      <p className="text-sm leading-relaxed text-neutral-200">
        TeamSinc stores what it needs to keep you signed in. May it also count which pages are opened, without knowing who opened them?{' '}
        <Link to="/cookies" className="font-semibold text-white underline underline-offset-4">Read more</Link>
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" onClick={() => saveChoice({ analytics: true })} className={CHOICE}>Accept</button>
        <button type="button" onClick={() => saveChoice({ analytics: false })} className={CHOICE}>Reject</button>
        <button type="button" onClick={() => setIsOpen(true)} className="rounded-xl px-4 py-2 text-xs font-semibold text-neutral-300 transition hover:bg-neutral-800 hover:text-white">Customise</button>
      </div>
      {isOpen && <CookieDialog onClose={() => setIsOpen(false)} />}
    </section>
  );
};
