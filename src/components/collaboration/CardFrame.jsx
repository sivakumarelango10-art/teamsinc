import React from 'react';
import { ExternalLink } from 'lucide-react';
import { format } from 'date-fns';
import PersonLink from '../common/PersonLink';

/** The frame all cards in a chat or on a task share. */
export const CardFrame = ({ icon: Icon, kind, badge, title, author, createdAt, onOpenTask, children }) => (
  <article className="w-full max-w-md overflow-hidden rounded-2xl border border-neutral-800 bg-neutral-950 text-xs text-neutral-200">
    <header className="flex items-start gap-3 border-b border-neutral-800 bg-neutral-900/80 p-3.5">
      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-neutral-400" />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-2 text-[11px] text-neutral-400">{kind}{badge}</p>
        <h4 className="mt-1 break-words text-sm font-bold leading-snug text-white">{title}</h4>
      </div>
      {onOpenTask && (
        <button type="button" onClick={onOpenTask} aria-label="Open the task" title="Open the task" className="rounded-lg p-1.5 text-neutral-400 transition hover:bg-neutral-800 hover:text-white">
          <ExternalLink className="h-4 w-4" />
        </button>
      )}
    </header>
    <div className="space-y-3 p-3.5">{children}</div>
    {(author || createdAt) && (
      <footer className="flex items-center justify-between gap-3 border-t border-neutral-800 px-3.5 py-2.5 text-[11px] text-neutral-400">
        <PersonLink person={author} className="truncate">{author?.full_name}</PersonLink>
        {createdAt && <time dateTime={createdAt} className="shrink-0">{format(new Date(createdAt), 'MMM d, h:mm a')}</time>}
      </footer>
    )}
  </article>
);

/** A heading with the text people typed, or nothing when they left it empty. */
export const CardText = ({ label, text, tone = 'text-neutral-300' }) => (text ? (
  <div>
    <p className="text-[11px] font-semibold text-neutral-400">{label}</p>
    <p className={`mt-0.5 whitespace-pre-wrap break-words leading-relaxed ${tone}`}>{text}</p>
  </div>
) : null);

export const ProgressBar = ({ label, percentage }) => (
  <div>
    <div className="flex justify-between text-[11px] text-neutral-400"><span>{label}</span><span className="font-semibold text-white">{percentage}%</span></div>
    <div role="progressbar" aria-label={label} aria-valuenow={percentage} aria-valuemin={0} aria-valuemax={100} className="mt-1 h-1.5 overflow-hidden rounded-full bg-neutral-800">
      <div className="h-full rounded-full bg-white transition-[width]" style={{ width: `${percentage}%` }} />
    </div>
  </div>
);
