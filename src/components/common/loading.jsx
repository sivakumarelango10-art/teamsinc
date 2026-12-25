/**
 * What people see while something loads. Pages use <Loaded>, which chooses between these, an error and the content.
 * Nothing here shows a percentage: how long an answer takes is not known.
 */
import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2 } from 'lucide-react';

const SLOW_MS = 8_000;
const BLOCK = 'rounded-lg bg-neutral-850';
const CARD = 'rounded-2xl border border-neutral-800 bg-neutral-950';
const times = (count) => Array.from({ length: count }, (_, index) => index);

/** Says after a while that it takes long. Requests end by themselves, see fetchInTime. */
const Slow = ({ children }) => {
  const [isSlow, setIsSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setIsSlow(true), SLOW_MS);
    return () => clearTimeout(timer);
  }, []);
  return isSlow && children;
};

/** The start of the app. index.html shows the same before any code has arrived, so nothing jumps. */
export const AppLoader = ({ text = 'Opening your workspace' }) => (
  <div role="status" className="app-loader">
    <img src="/favicon.png" alt="" width="48" height="48" />
    <p className="app-loader-name">TeamSinc</p>
    <div className="loading-line" aria-hidden="true" />
    <p className="app-loader-text">{text}</p>
    <Slow>
      <p className="app-loader-text">This takes longer than usual. Your connection may be slow.</p>
      <button type="button" onClick={() => window.location.reload()} className="rounded-xl border border-neutral-700 px-4 py-2.5 text-xs font-semibold text-white hover:bg-neutral-900">Load again</button>
    </Slow>
  </div>
);

/** A shape of the content that is coming. It appears a moment later, so a fast answer does not flicker. */
const Skeleton = ({ label, className = '', children }) => (
  <div role="status" className="appear-late w-full">
    <span className="sr-only">Loading {label}</span>
    <div aria-hidden="true" className={`animate-pulse ${className}`}>{children}</div>
    <Slow><p className="pt-4 text-center text-xs text-neutral-400">This takes longer than usual. Your connection may be slow.</p></Slow>
  </div>
);

export const SectionSkeleton = ({ label = 'the content', rows = 3 }) => (
  <Skeleton label={label} className={`${CARD} space-y-3 p-5`}>{times(rows).map((i) => <div key={i} className={`${BLOCK} h-10`} />)}</Skeleton>
);

const Row = () => (
  <div className="flex items-center gap-4 px-5 py-4">
    <div className={`${BLOCK} h-9 w-9 shrink-0`} />
    <div className="min-w-0 flex-1 space-y-2"><div className={`${BLOCK} h-3 w-2/5`} /><div className={`${BLOCK} h-2.5 w-3/5`} /></div>
    <div className={`${BLOCK} hidden h-6 w-20 sm:block`} />
  </div>
);

export const TableSkeleton = ({ label = 'the list', rows = 6 }) => (
  <Skeleton label={label} className={`${CARD} divide-y divide-neutral-850`}>{times(rows).map((i) => <Row key={i} />)}</Skeleton>
);

export const CardsSkeleton = ({ label = 'the list', cards = 6 }) => (
  <Skeleton label={label} className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
    {times(cards).map((i) => <div key={i} className={`${CARD} space-y-4 p-5`}><div className={`${BLOCK} h-4 w-3/5`} /><div className={`${BLOCK} h-3 w-full`} /><div className={`${BLOCK} h-3 w-4/5`} /><div className={`${BLOCK} h-8 w-full`} /></div>)}
  </Skeleton>
);

/** A greeting, a row of figures and two lists, as on every dashboard. */
export const DashboardSkeleton = ({ label = 'your dashboard' }) => (
  <Skeleton label={label} className="space-y-6">
    <div className={`${CARD} space-y-3 p-6 sm:p-8`}><div className={`${BLOCK} h-7 w-3/5 max-w-sm`} /><div className={`${BLOCK} h-3 w-4/5 max-w-xl`} /></div>
    <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">{times(4).map((i) => <div key={i} className={`${CARD} space-y-3 p-5`}><div className={`${BLOCK} h-3 w-1/2`} /><div className={`${BLOCK} h-7 w-1/3`} /></div>)}</div>
    <div className="grid gap-6 lg:grid-cols-2">{times(2).map((i) => <div key={i} className={`${CARD} divide-y divide-neutral-850`}>{times(4).map((row) => <Row key={row} />)}</div>)}</div>
  </Skeleton>
);

const BUBBLES = ['w-3/5', 'ml-auto w-2/5', 'w-1/2', 'ml-auto w-3/5', 'w-2/5'];
export const ChatSkeleton = ({ label = 'the messages' }) => (
  <Skeleton label={label} className="space-y-4 p-4">{BUBBLES.map((width, i) => <div key={i} className={`h-12 max-w-md rounded-2xl bg-neutral-850 ${width}`} />)}</Skeleton>
);

/** The code of a page is on its way. The menu around it stays usable. */
export const RouteLoader = () => (
  <div role="status" className="appear-late flex min-h-[50vh] flex-1 flex-col items-center justify-center gap-4">
    <div className="loading-line" aria-hidden="true" />
    <p className="text-xs text-neutral-400">Opening the page</p>
    <Slow><p className="text-xs text-neutral-400">This takes longer than usual. Your connection may be slow.</p></Slow>
  </div>
);

export const InlineLoader = ({ children = 'Loading' }) => (
  <span role="status" className="inline-flex items-center gap-2 text-xs text-neutral-400"><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />{children}</span>
);

/** New data is on its way while the old stays readable. A line at the top of the window, so nothing moves. */
export const RefreshLine = () => createPortal(
  <div role="status" className="appear-late fixed inset-x-0 top-0 z-50"><div className="loading-line is-wide" aria-hidden="true" /><span className="sr-only">Updating</span></div>,
  document.body
);
