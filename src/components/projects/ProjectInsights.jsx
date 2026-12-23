import React, { useMemo } from 'react';
import { CalendarRange, Users } from 'lucide-react';
import { format } from 'date-fns';
import Avatar from '../common/Avatar';
import { buildTimeline, getWorkload } from '../../utils/projectMetrics';
import { EmptyState, formatDate, panelClass } from './ui';
import PersonLink from '../common/PersonLink';

const TONES = {
  neutral: 'bg-neutral-400', active: 'bg-emerald-500', warning: 'bg-amber-500', danger: 'bg-red-500', done: 'bg-sky-500', milestone: 'bg-violet-400'
};

/** rows: { id, label, detail, start, end, tone, isPoint, onClick } */
export function Timeline({ rows, emptyText }) {
  const timeline = useMemo(() => buildTimeline(rows), [rows]);
  if (!timeline.rows.length) {
    return <section className={panelClass}><EmptyState icon={CalendarRange} title="Nothing to plot yet">{emptyText}</EmptyState></section>;
  }
  return (
    <section className={panelClass + ' overflow-x-auto p-4'}>
      <div className="min-w-[640px]">
        <div className="grid grid-cols-[200px_1fr] text-[10px] text-neutral-500">
          <span />
          <div className="relative h-5">
            {timeline.marks.map((m) => <span key={m.left} className="absolute" style={{ left: m.left + '%' }}>{format(m.date, 'MMM yy')}</span>)}
          </div>
        </div>
        <ul>
          {timeline.rows.map((row) => {
            const Tag = row.onClick ? 'button' : 'div';
            return (
              <li key={row.id}>
                <Tag {...(row.onClick ? { type: 'button', onClick: row.onClick } : {})} className={'grid w-full grid-cols-[200px_1fr] items-center border-t border-neutral-800/60 py-2 text-left ' + (row.onClick ? 'hover:bg-neutral-900/60' : '')}>
                  <span className="min-w-0 pr-3">
                    <span className="block truncate text-xs font-semibold text-white">{row.label}</span>
                    <span className="block truncate text-[10px] text-neutral-500">{row.isPoint ? formatDate(row.end) : `${format(row.start, 'MMM d')} – ${format(row.end, 'MMM d, yyyy')}`}{row.detail ? ` · ${row.detail}` : ''}</span>
                  </span>
                  <span className="relative block h-6">
                    {timeline.marks.map((m) => <span key={m.left} className="absolute inset-y-0 w-px bg-neutral-800/70" style={{ left: m.left + '%' }} />)}
                    {row.isPoint
                      ? <span className={'absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rotate-45 rounded-sm ' + TONES[row.tone]} style={{ left: Math.min(99, row.left + row.width / 2) + '%' }} />
                      : <span className={'absolute top-1/2 h-2.5 -translate-y-1/2 rounded-full ' + TONES[row.tone]} style={{ left: row.left + '%', width: row.width + '%' }} />}
                    {timeline.today !== null && <span className="absolute inset-y-0 w-px bg-white" style={{ left: timeline.today + '%' }} />}
                  </span>
                </Tag>
              </li>
            );
          })}
        </ul>
        {timeline.today !== null && <p className="mt-2 text-right text-[10px] text-neutral-500">White line: today</p>}
      </div>
    </section>
  );
}

export function Workload({ tasks }) {
  const rows = useMemo(() => getWorkload(tasks), [tasks]);
  const busiest = Math.max(1, ...rows.map((r) => r.total));
  if (!rows.length) return <EmptyState icon={Users} title="No work assigned yet">Assign tasks to see who is carrying what.</EmptyState>;
  return (
    <ul className="space-y-3">
      {rows.map((row) => (
        <li key={row.userId} className="flex items-center gap-3">
          <Avatar src={row.person?.avatar_url} name={row.person?.full_name || 'U'} size="sm" rounded="rounded-full" />
          <div className="min-w-0 flex-1">
            <div className="flex justify-between gap-2 text-xs">
              <PersonLink person={row.person} className="truncate font-semibold text-white">{row.person?.full_name || 'Unassigned'}</PersonLink>
              <span className="shrink-0 text-neutral-400">{row.open} open{row.overdue > 0 && <span className="text-red-300"> · {row.overdue} overdue</span>} · {row.completed} done</span>
            </div>
            <div className="mt-1.5 flex h-1.5 gap-px overflow-hidden rounded-full bg-neutral-800">
              <span className="bg-red-500" style={{ width: (row.overdue / busiest) * 100 + '%' }} />
              <span className="bg-amber-400" style={{ width: ((row.open - row.overdue) / busiest) * 100 + '%' }} />
              <span className="bg-sky-500" style={{ width: (row.completed / busiest) * 100 + '%' }} />
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}
