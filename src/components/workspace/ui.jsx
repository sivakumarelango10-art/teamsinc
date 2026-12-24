import React, { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, FileText, Loader2, Paperclip, RefreshCw, Search, Trash2, X } from 'lucide-react';
import { format, formatDistanceToNow } from 'date-fns';
import { MAX_FILE_BYTES, workspaceFiles } from '../../api/workspaceApi';
import { useDialog } from '../../hooks/useDialog';
import { formatFileSize } from '../../utils/fileSize';
import { showError, showNotice } from '../../utils/notices';
import Avatar from '../common/Avatar';
import PersonLink from '../common/PersonLink';

export const PRIMARY = 'inline-flex items-center justify-center gap-2 rounded-xl bg-white px-4 py-2.5 text-xs font-bold text-black transition hover:bg-neutral-200 disabled:opacity-50';
export const QUIET = 'inline-flex items-center justify-center gap-2 rounded-xl border border-neutral-800 bg-neutral-950 px-3.5 py-2.5 text-xs font-semibold text-neutral-200 transition hover:border-neutral-600 hover:bg-neutral-900 disabled:opacity-50';
export const DANGER = 'inline-flex items-center justify-center gap-2 rounded-xl border border-red-500/40 px-3.5 py-2.5 text-xs font-semibold text-red-300 transition hover:bg-red-500/10 disabled:opacity-50';
export const PANEL = 'rounded-2xl border border-neutral-800 bg-neutral-950';
export const SELECT = 'min-w-0 max-w-full rounded-xl border border-neutral-800 bg-neutral-950 px-3 py-2.5 text-xs text-neutral-200 outline-none transition focus:border-neutral-500';

const TONES = {
  good: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
  warn: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
  bad: 'border-red-500/30 bg-red-500/10 text-red-300',
  info: 'border-sky-500/30 bg-sky-500/10 text-sky-300',
  quiet: 'border-neutral-500/30 bg-neutral-500/10 text-neutral-300'
};
/** A short state in words. The colour only repeats what the word says. */
export const Chip = ({ tone = 'quiet', children }) => <span className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${TONES[tone]}`}>{children}</span>;

export const PRIORITY_LABELS = { LOW: 'Low', MEDIUM: 'Medium', HIGH: 'High', URGENT: 'Urgent' };
export const PriorityChip = ({ value }) => (value === 'HIGH' || value === 'URGENT' ? <Chip tone={value === 'URGENT' ? 'bad' : 'warn'}>{PRIORITY_LABELS[value]}</Chip> : null);

/** 'YYYY-MM-DD' is a day without a time zone, so it must not be read as midnight in London. */
export const toDate = (value) => (typeof value === 'string' && value.length === 10 ? new Date(`${value}T00:00:00`) : new Date(value));
export const showDay = (value, pattern = 'd MMM yyyy') => (value ? format(toDate(value), pattern) : '');
export const showTime = (value) => format(new Date(value), 'd MMM yyyy, HH:mm');
export const Ago = ({ at }) => <time dateTime={at} title={showTime(at)}>{formatDistanceToNow(new Date(at), { addSuffix: true })}</time>;

export const Page = ({ title, description, actions, wide = false, children }) => (
  <div className={`mx-auto w-full space-y-5 pb-20 ${wide ? 'max-w-7xl' : 'max-w-5xl'}`}>
    <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <h1 className="text-2xl font-extrabold tracking-tight text-white">{title}</h1>
        {description && <p className="mt-1 max-w-2xl text-xs leading-relaxed text-neutral-400">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
    {children}
  </div>
);

/** tabs: [value, label, count?]. The open one is in the address, so it can be shared and undone with Back. */
export const Tabs = ({ tabs, value, onChange, label }) => {
  const ref = useRef(null);
  // On a phone the open tab can be outside of the visible part of the row.
  useEffect(() => {
    const open = ref.current?.querySelector('[aria-selected="true"]');
    if (open && ref.current.scrollWidth > ref.current.clientWidth) ref.current.scrollLeft = open.offsetLeft - (ref.current.clientWidth - open.offsetWidth) / 2;
  }, [value]);
  return (
  <div ref={ref} role="tablist" aria-label={label} className="relative flex gap-1 overflow-x-auto border-b border-neutral-800 pb-px">
    {tabs.map(([key, name, count]) => (
      <button key={key} type="button" role="tab" aria-selected={value === key} onClick={() => onChange(key)} className={`-mb-px flex shrink-0 items-center gap-2 border-b-2 px-3 py-2.5 text-xs font-semibold transition ${value === key ? 'border-white text-white' : 'border-transparent text-neutral-400 hover:text-white'}`}>
        {name}
        {count > 0 && <span className={`min-w-5 rounded-full px-1.5 py-0.5 text-center text-[10px] font-bold ${value === key ? 'bg-white text-black' : 'bg-neutral-800 text-neutral-200'}`}>{count}</span>}
      </button>
    ))}
  </div>
  );
};

export const SearchField = ({ value, onChange, label }) => (
  <div className="relative min-w-0 flex-1 basis-56">
    <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-500" aria-hidden="true" />
    <input type="search" value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} placeholder={label} className="w-full rounded-xl border border-neutral-800 bg-neutral-950 py-2.5 pl-9 pr-3 text-xs text-white outline-none transition placeholder:text-neutral-500 focus:border-neutral-500" />
  </div>
);

export const Select = ({ value, onChange, label, options, className = '' }) => (
  <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} className={`${SELECT} ${className}`}>
    {options.map(([key, name]) => <option key={key} value={key}>{name}</option>)}
  </select>
);

export const Panel = ({ title, actions, children, className = '' }) => (
  <section className={`${PANEL} ${className}`}>
    {(title || actions) && <header className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-800 px-4 py-3"><h2 className="text-sm font-bold text-white">{title}</h2>{actions}</header>}
    {children}
  </section>
);

/** Loading, a failure with a way out, nothing there, or the content. */
export const Loaded = ({ loading, error, reload, isEmpty, empty, children }) => {
  if (loading && isEmpty) return <div className={`${PANEL} space-y-3 p-5`} role="status" aria-label="Loading">{[1, 2, 3].map((i) => <div key={i} className="h-10 animate-pulse rounded-lg bg-neutral-900" />)}</div>;
  return (
    <>
      {error && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs text-red-300">
          <span>{error}</span>
          <button type="button" onClick={reload} className="inline-flex items-center gap-1.5 font-semibold underline"><RefreshCw className="h-3.5 w-3.5" /> Try again</button>
        </div>
      )}
      {isEmpty ? !error && empty : children}
    </>
  );
};

export const Nothing = ({ icon: Icon, title, children, action }) => (
  <div className={`${PANEL} flex flex-col items-center px-6 py-12 text-center`}>
    {Icon && <Icon className="h-7 w-7 text-neutral-500" aria-hidden="true" />}
    <p className="mt-3 text-sm font-semibold text-white">{title}</p>
    {children && <p className="mt-1 max-w-sm text-xs leading-relaxed text-neutral-400">{children}</p>}
    {action && <div className="mt-4">{action}</div>}
  </div>
);

export const Person = ({ person, fallback = 'Nobody', size = 'xs' }) => (person
  ? <span className="inline-flex min-w-0 items-center gap-1.5"><Avatar src={person.avatar_url} name={person.full_name} size={size} rounded="rounded-full" /><PersonLink person={person} className="truncate">{person.full_name}</PersonLink></span>
  : <span className="text-neutral-400">{fallback}</span>);

export const Bar = ({ value, label, tone = 'bg-white' }) => {
  const percent = Math.max(0, Math.min(100, Math.round(value)));
  return <div role="progressbar" aria-label={label} aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} className="h-1.5 overflow-hidden rounded-full bg-neutral-800"><div className={`h-full rounded-full transition-[width] duration-500 motion-reduce:transition-none ${tone}`} style={{ width: `${percent}%` }} /></div>;
};

/** Figures in one quiet line of cells. items: [label, value, detail?]. */
export const Figures = ({ items }) => (
  <dl className={`${PANEL} grid grid-cols-2 gap-px overflow-hidden bg-neutral-800 sm:grid-cols-4`}>
    {items.map(([label, value, detail]) => (
      <div key={label} className="bg-neutral-950 px-4 py-3.5">
        <dt className="text-[11px] font-medium text-neutral-400">{label}</dt>
        <dd className="mt-1 text-xl font-bold tabular-nums text-white">{value}</dd>
        {detail && <dd className="mt-0.5 text-[11px] text-neutral-400">{detail}</dd>}
      </div>
    ))}
  </dl>
);

/** A large dialog for one record. */
export const RecordDialog = ({ title, subtitle, onClose, children, footer, wide = false }) => {
  const ref = useDialog(true, onClose);
  const id = useId();
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-always-black/80 animate-fadeIn sm:items-center sm:p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1} className={`flex max-h-[92vh] w-full flex-col rounded-t-3xl border border-neutral-800 bg-neutral-950 outline-none sm:rounded-3xl ${wide ? 'max-w-4xl' : 'max-w-2xl'}`}>
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-neutral-800 px-5 py-4">
          <div className="min-w-0">
            <h2 id={id} className="break-words text-base font-bold text-white">{title}</h2>
            {subtitle && <div className="mt-1 text-xs text-neutral-400">{subtitle}</div>}
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-neutral-400 transition hover:bg-neutral-900 hover:text-white"><X className="h-5 w-5" /></button>
        </header>
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5">{children}</div>
        {footer && <footer className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-neutral-800 px-5 py-4">{footer}</footer>}
      </div>
    </div>,
    document.body
  );
};

export const Facts = ({ items }) => (
  <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
    {items.filter(([, value]) => value !== null && value !== undefined && value !== '' && value !== false).map(([label, value]) => (
      <div key={label} className="min-w-0"><dt className="text-[11px] text-neutral-400">{label}</dt><dd className="mt-0.5 break-words text-xs text-neutral-100">{value}</dd></div>
    ))}
  </dl>
);

/** A button that shows that it works and cannot be pressed twice. A failure is shown to the person. */
export const ActionButton = ({ onAction, failure, done, className = QUIET, children, disabled, ...rest }) => {
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      if (await onAction() !== false && done) showNotice(done);
    } catch (err) {
      showError(err, failure);
    } finally {
      setBusy(false);
    }
  };
  return <button type="button" onClick={run} disabled={busy || disabled} className={className} {...rest}>{busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}{children}</button>;
};

// ---------------------------------------------------------------------------
// Files and history
// ---------------------------------------------------------------------------
const ACCEPTED = 'image/jpeg,image/png,image/webp,image/gif,.pdf,.txt,.csv,.md,.zip,.doc,.docx,.xls,.xlsx,.ppt,.pptx';

/** Chooses files. They are uploaded when the form is saved. */
export const FilePicker = ({ files, onChange, label = 'Add files' }) => {
  const add = (event) => {
    const chosen = [...event.target.files];
    event.target.value = '';
    const tooLarge = chosen.find((file) => file.size > MAX_FILE_BYTES);
    if (tooLarge) showNotice(`"${tooLarge.name}" is larger than 20 MB.`, 'error');
    onChange([...files, ...chosen.filter((file) => file.size <= MAX_FILE_BYTES)].slice(0, 10));
  };
  return (
    <div className="space-y-2">
      {files.map((file, index) => (
        <div key={`${file.name}-${index}`} className="flex items-center gap-2 rounded-lg border border-neutral-800 px-3 py-2 text-xs text-neutral-200">
          <FileText className="h-4 w-4 shrink-0 text-neutral-400" aria-hidden="true" /><span className="min-w-0 flex-1 truncate">{file.name}</span><span className="text-neutral-400">{formatFileSize(file.size)}</span>
          <button type="button" onClick={() => onChange(files.filter((_, i) => i !== index))} aria-label={`Remove ${file.name}`} className="rounded p-1 text-neutral-400 hover:text-white"><X className="h-3.5 w-3.5" /></button>
        </div>
      ))}
      <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-dashed border-neutral-700 px-3.5 py-2.5 text-xs font-semibold text-neutral-200 transition focus-within:border-white hover:border-neutral-500">
        <Paperclip className="h-3.5 w-3.5" aria-hidden="true" /> {label}
        <input type="file" multiple accept={ACCEPTED} onChange={add} className="sr-only" />
      </label>
    </div>
  );
};

export const FileList = ({ files, onRemove }) => {
  const open = async (file) => {
    try {
      const url = await workspaceFiles.getUrl(file.path, { downloadAs: file.name });
      window.location.assign(url);
    } catch (err) {
      showError(err, `"${file.name}" could not be opened.`);
    }
  };
  if (!files?.length) return null;
  return (
    <ul className="space-y-1.5" aria-label="Files">
      {files.map((file) => (
        <li key={file.id} className="flex items-center gap-1 rounded-lg border border-neutral-800 text-xs text-neutral-200">
          <button type="button" onClick={() => open(file)} className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-3 py-2 text-left transition hover:bg-neutral-900">
            <Download className="h-3.5 w-3.5 shrink-0 text-neutral-400" aria-hidden="true" /><span className="min-w-0 flex-1 truncate">{file.name}</span><span className="text-neutral-400">{formatFileSize(file.size)}</span>
          </button>
          {onRemove && <ActionButton onAction={() => onRemove(file)} failure="The file could not be removed." aria-label={`Remove ${file.name}`} className="rounded p-2 text-neutral-400 hover:text-white"><Trash2 className="h-3.5 w-3.5" /></ActionButton>}
        </li>
      ))}
    </ul>
  );
};

/** What happened to a record. `words` turns an action into a sentence; actions it does not know are left out. */
export const History = ({ entries = [], words }) => {
  const known = entries.map((entry) => ({ ...entry, text: words(entry) })).filter(({ text }) => text);
  if (!known.length) return null;
  return (
    <ol className="space-y-3 border-l border-neutral-800 pl-4">
      {known.map((entry) => (
        <li key={entry.id} className="relative text-xs leading-relaxed text-neutral-300">
          <span aria-hidden="true" className="absolute -left-[1.31rem] top-1.5 h-2 w-2 rounded-full bg-neutral-600" />
          <span className="font-semibold text-white">{entry.actor?.full_name || ({ AUTOMATION: 'Automation', CLIENT: entry.detail?.contact }[entry.actorKind] || 'TeamSinc')}</span> {entry.text}
          {entry.actorKind === 'COPILOT' && ' with the Copilot'}{entry.actor && entry.actorKind === 'AUTOMATION' && ' through an automation'}
          <span className="block text-[11px] text-neutral-400">{showTime(entry.at)}</span>
        </li>
      ))}
    </ol>
  );
};

export const Heading = ({ children }) => <h3 className="text-xs font-bold text-white">{children}</h3>;
