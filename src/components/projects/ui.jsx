import React from 'react';
import { X } from 'lucide-react';
import { format } from 'date-fns';
import { parseDay } from '../../utils/projectMetrics';
import { useDialog } from '../../hooks/useDialog';

export const PROJECT_STATUSES = [
  { value: 'PLANNING', label: 'Planning' },
  { value: 'ACTIVE', label: 'Active' },
  { value: 'ON_HOLD', label: 'On hold' },
  { value: 'COMPLETED', label: 'Completed' },
  { value: 'CANCELLED', label: 'Cancelled' }
];
export const PRIORITIES = [
  { value: 'LOW', label: 'Low' },
  { value: 'MEDIUM', label: 'Medium' },
  { value: 'HIGH', label: 'High' },
  { value: 'URGENT', label: 'Urgent' }
];
export const MILESTONE_STATUSES = [
  { value: 'PENDING', label: 'Pending' },
  { value: 'IN_PROGRESS', label: 'In progress' },
  { value: 'COMPLETED', label: 'Completed' }
];

const NEUTRAL = 'bg-neutral-500/10 text-neutral-300 border-neutral-500/30';
const styles = {
  ACTIVE: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30',
  ON_HOLD: 'bg-amber-500/10 text-amber-300 border-amber-500/30',
  COMPLETED: 'bg-sky-500/10 text-sky-300 border-sky-500/30',
  IN_PROGRESS: 'bg-amber-500/10 text-amber-300 border-amber-500/30',
  BLOCKED: 'bg-red-500/10 text-red-300 border-red-500/30',
  UNDER_REVIEW: 'bg-violet-500/10 text-violet-300 border-violet-500/30',
  URGENT: 'bg-red-500/10 text-red-300 border-red-500/30',
  HIGH: 'bg-orange-500/10 text-orange-300 border-orange-500/30',
  ON_TRACK: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30',
  AT_RISK: 'bg-amber-500/10 text-amber-300 border-amber-500/30',
  OFF_TRACK: 'bg-red-500/10 text-red-300 border-red-500/30'
};

export const inputClass = 'w-full rounded-xl border border-neutral-800 bg-black px-3.5 py-2.5 text-sm text-white placeholder:text-neutral-600 outline-none transition focus:border-neutral-500';
export const selectClass = 'rounded-xl border border-neutral-800 bg-black px-3 py-2.5 text-xs text-neutral-200 outline-none focus:border-neutral-500';
export const labelClass = 'mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-neutral-400';
export const quietButton = 'inline-flex items-center gap-2 rounded-xl border border-neutral-800 bg-neutral-950 px-3 py-2 text-xs font-semibold text-neutral-300 hover:bg-neutral-900 disabled:opacity-50';
export const primaryButton = 'inline-flex items-center gap-2 rounded-xl bg-white px-4 py-2.5 text-xs font-bold text-black hover:bg-neutral-200 disabled:opacity-50';
export const panelClass = 'rounded-2xl border border-neutral-800 bg-neutral-950';

export function formatDate(value) {
  const date = parseDay(value);
  return date ? format(date, 'MMM d, yyyy') : 'Not set';
}

const titleCase = (value) => {
  const text = String(value || '').replaceAll('_', ' ').toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
};

export function Badge({ value, label, title }) {
  return (
    <span title={title} className={'inline-flex items-center rounded-full border px-2.5 py-1 text-[10px] font-bold ' + (styles[value] || NEUTRAL)}>
      {label || titleCase(value)}
    </span>
  );
}

export function ProgressBar({ value = 0, label = 'Progress' }) {
  const safeValue = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <div role="progressbar" aria-label={label} aria-valuenow={safeValue} aria-valuemin={0} aria-valuemax={100} className="h-2 overflow-hidden rounded-full bg-neutral-800">
      <div className="h-full rounded-full bg-white transition-all duration-500" style={{ width: safeValue + '%' }} />
    </div>
  );
}

export function Modal({ title, description, onClose, children, wide = false }) {
  const ref = useDialog(true, onClose);
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto bg-always-black/80 p-4 backdrop-blur-sm" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section ref={ref} tabIndex={-1} className={'my-auto w-full rounded-2xl border border-neutral-800 bg-neutral-950 p-5 shadow-2xl outline-none sm:p-6 ' + (wide ? 'max-w-2xl' : 'max-w-lg')} role="dialog" aria-modal="true" aria-label={title}>
        <div className="mb-5 flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-white">{title}</h2>
            {description && <p className="mt-1 text-xs leading-relaxed text-neutral-400">{description}</p>}
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-neutral-500 hover:bg-neutral-900 hover:text-white" aria-label="Close dialog"><X className="h-4 w-4" /></button>
        </div>
        {children}
      </section>
    </div>
  );
}

export function StatCard({ label, value, detail, icon: Icon }) {
  return (
    <div className={panelClass + ' p-4'}>
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500">{label}</span>
        <Icon className="h-4 w-4 text-neutral-500" />
      </div>
      <div className="mt-3 text-2xl font-bold tracking-tight text-white">{value}</div>
      <p className="mt-1 text-[11px] text-neutral-500">{detail}</p>
    </div>
  );
}

export function EmptyState({ icon: Icon, title, children }) {
  return (
    <div className="px-6 py-12 text-center">
      <Icon className="mx-auto h-8 w-8 text-neutral-600" />
      <p className="mt-3 text-sm font-semibold text-white">{title}</p>
      <p className="mt-1 text-xs text-neutral-500">{children}</p>
    </div>
  );
}

export function Options({ items }) {
  return items.map((item) => <option key={item.value} value={item.value}>{item.label}</option>);
}
