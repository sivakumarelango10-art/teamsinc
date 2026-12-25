import React from 'react';
import { ErrorState, RetryButton } from './ErrorState';
import { RefreshLine, SectionSkeleton } from './loading';

/**
 * Loading, a failure with a way out, nothing there, or the content. It takes what useLoaded returns.
 * `isEmpty` says that there is nothing to show yet. Content that is there stays, also when loading it again fails.
 */
export const Loaded = ({ data, loading, error, kind, reload, isEmpty, empty, skeleton = <SectionSkeleton />, children }) => {
  if (isEmpty && error) return <ErrorState kind={kind} onRetry={reload}>{error}</ErrorState>;
  if (isEmpty && loading) return skeleton;
  return (
    <>
      {error && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs text-red-300">
          <span>{error}{data !== null && <span className="block">What you see may be old.</span>}</span>
          <RetryButton onRetry={reload} className="inline-flex items-center gap-1.5 font-semibold underline" />
        </div>
      )}
      {loading && !error && <RefreshLine />}
      {isEmpty ? empty : children}
    </>
  );
};
