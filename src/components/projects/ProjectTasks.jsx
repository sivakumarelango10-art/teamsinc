import React, { memo, useMemo, useState } from 'react';
import { Columns3, Download, List, ListChecks, Pencil, Search, Trash2 } from 'lucide-react';
import { BOARD_COLUMNS, isOverdueTask, selectTasks, TASK_STATUSES } from '../../utils/projectMetrics';
import { Badge, EmptyState, formatDate, inputClass, Options, panelClass, PRIORITIES, quietButton, selectClass } from './ui';

function StatusSelect({ task, disabled, onChange }) {
  return (
    <select aria-label={'Status for ' + task.title} disabled={disabled} className="rounded-lg border border-neutral-800 bg-black px-2 py-1.5 text-[11px] text-neutral-200 disabled:opacity-50" value={task.status} onChange={(e) => onChange(task, e.target.value)}>
      <Options items={TASK_STATUSES} />
    </select>
  );
}

function TaskActions({ task, onEdit, onDelete }) {
  return (
    <>
      <button type="button" onClick={() => onEdit(task)} aria-label={'Edit ' + task.title} className="rounded-lg p-1.5 text-neutral-500 hover:bg-neutral-800 hover:text-white"><Pencil className="h-3.5 w-3.5" /></button>
      <button type="button" onClick={() => onDelete(task)} aria-label={'Delete ' + task.title} className="rounded-lg p-1.5 text-neutral-500 hover:bg-red-950/30 hover:text-red-300"><Trash2 className="h-3.5 w-3.5" /></button>
    </>
  );
}

function DueDate({ task }) {
  const overdue = isOverdueTask(task);
  return <span className={overdue ? 'font-semibold text-red-300' : ''}>{overdue ? 'Overdue ' : 'Due '}{formatDate(task.deadline)}</span>;
}

const TaskRow = memo(function TaskRow({ task, canManage, canUpdate, onStatus, onEdit, onDelete }) {
  return (
    <div className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0 flex-1">
        <p className={'text-sm font-semibold ' + (task.status === 'COMPLETED' ? 'text-neutral-500 line-through' : 'text-white')}>{task.title}</p>
        {task.description && <p className="mt-1 line-clamp-2 text-xs text-neutral-500">{task.description}</p>}
        <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-neutral-500">
          <span>{task.assignee?.full_name || 'Unassigned'}</span><span>·</span><Badge value={task.priority} /><span>·</span><DueDate task={task} />
        </div>
      </div>
      <div className="flex items-center gap-1">
        <StatusSelect task={task} disabled={!canUpdate} onChange={onStatus} />
        {canManage && <TaskActions task={task} onEdit={onEdit} onDelete={onDelete} />}
      </div>
    </div>
  );
});

const TaskCard = memo(function TaskCard({ task, canManage, canUpdate, onStatus, onEdit, onDelete }) {
  return (
    <li
      draggable={canUpdate}
      onDragStart={(e) => { e.dataTransfer.setData('text/plain', task.id); e.dataTransfer.effectAllowed = 'move'; }}
      className={'rounded-xl border border-neutral-800 bg-black/70 p-3 ' + (canUpdate ? 'cursor-grab active:cursor-grabbing' : '')}
    >
      <p className="break-words text-xs font-semibold leading-snug text-white">{task.title}</p>
      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-neutral-500"><Badge value={task.priority} /><DueDate task={task} /></div>
      <p className="mt-2 truncate text-[11px] text-neutral-400">{task.assignee?.full_name || 'Unassigned'}</p>
      <div className="mt-2 flex items-center gap-1">
        {/* The select does the same as dragging, for keyboards and touch screens. */}
        <StatusSelect task={task} disabled={!canUpdate} onChange={onStatus} />
        {canManage && <TaskActions task={task} onEdit={onEdit} onDelete={onDelete} />}
      </div>
    </li>
  );
});

function Board({ tasks, canUpdate, onStatus, ...cardProps }) {
  const [over, setOver] = useState(null);
  const drop = (event, column) => {
    event.preventDefault();
    setOver(null);
    const task = tasks.find((t) => t.id === event.dataTransfer.getData('text/plain'));
    if (task && canUpdate(task) && !column.includes.includes(task.status)) onStatus(task, column.status);
  };
  return (
    <div className="flex gap-3 overflow-x-auto p-3">
      {BOARD_COLUMNS.map((column) => {
        const rows = tasks.filter((t) => column.includes.includes(t.status));
        return (
          <section
            key={column.status}
            aria-label={column.label}
            onDragOver={(e) => { e.preventDefault(); if (over !== column.status) setOver(column.status); }}
            onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(null); }}
            onDrop={(e) => drop(e, column)}
            className={'min-h-[180px] w-60 shrink-0 rounded-xl border p-2 transition-colors lg:w-auto lg:min-w-[190px] lg:flex-1 ' + (over === column.status ? 'border-neutral-500 bg-neutral-900' : 'border-neutral-800/80 bg-neutral-900/30')}
          >
            <h3 className="flex items-center justify-between px-1 pb-2 text-[11px] font-bold text-neutral-300">{column.label}<span className="text-neutral-500">{rows.length}</span></h3>
            <ul className="space-y-2">{rows.map((task) => <TaskCard key={task.id} task={task} canUpdate={canUpdate(task)} onStatus={onStatus} {...cardProps} />)}</ul>
          </section>
        );
      })}
    </div>
  );
}

export function ProjectTasks({ tasks, canManage, currentUserId, onStatus, onEdit, onDelete, onExport }) {
  const [view, setView] = useState('board');
  const [filters, setFilters] = useState({ search: '', assignee: 'ALL', priority: 'ALL', overdueOnly: false });
  const set = (patch) => setFilters((prev) => ({ ...prev, ...patch }));
  const visible = useMemo(() => selectTasks(tasks, filters), [tasks, filters]);
  const assignees = useMemo(() => [...new Map(tasks.map((t) => [t.assigned_to, t.assignee?.full_name || 'Unassigned']))]
    .sort((a, b) => a[1].localeCompare(b[1])), [tasks]);
  const canUpdate = (task) => canManage || task.assigned_to === currentUserId;
  const shared = { canManage, onStatus, onEdit, onDelete };

  if (!tasks.length) {
    return <section className={panelClass}><EmptyState icon={ListChecks} title="No project tasks yet">Add the first deliverable to start tracking progress.</EmptyState></section>;
  }
  return (
    <section className={panelClass + ' overflow-hidden'}>
      <div className="flex flex-wrap items-center gap-2 border-b border-neutral-800 p-3">
        <div className="relative min-w-[180px] flex-1">
          <Search className="absolute left-3.5 top-3 h-4 w-4 text-neutral-500" />
          <input type="search" aria-label="Search tasks" className={inputClass + ' pl-10'} value={filters.search} onChange={(e) => set({ search: e.target.value })} placeholder="Search tasks..." />
        </div>
        <select aria-label="Filter by assignee" className={selectClass} value={filters.assignee} onChange={(e) => set({ assignee: e.target.value })}><option value="ALL">Everyone</option>{assignees.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>
        <select aria-label="Filter by priority" className={selectClass} value={filters.priority} onChange={(e) => set({ priority: e.target.value })}><option value="ALL">Any priority</option><Options items={PRIORITIES} /></select>
        <label className="flex items-center gap-2 px-1 text-xs text-neutral-300"><input type="checkbox" className="accent-white" checked={filters.overdueOnly} onChange={(e) => set({ overdueOnly: e.target.checked })} />Overdue only</label>
        <div className="flex rounded-xl border border-neutral-800 p-0.5">
          {[['board', 'Board', Columns3], ['list', 'List', List]].map(([value, label, Icon]) => (
            <button key={value} type="button" aria-pressed={view === value} onClick={() => setView(value)} className={'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold ' + (view === value ? 'bg-neutral-800 text-white' : 'text-neutral-500 hover:text-white')}><Icon className="h-3.5 w-3.5" />{label}</button>
          ))}
        </div>
        <button type="button" onClick={() => onExport(visible)} className={quietButton}><Download className="h-3.5 w-3.5" /> CSV</button>
      </div>
      {visible.length === 0
        ? <EmptyState icon={Search} title="No matching tasks">Change the search or filters to see more.</EmptyState>
        : view === 'board'
          ? <Board tasks={visible} canUpdate={canUpdate} {...shared} />
          : <div className="divide-y divide-neutral-800/80">{visible.map((task) => <TaskRow key={task.id} task={task} canUpdate={canUpdate(task)} {...shared} />)}</div>}
    </section>
  );
}
