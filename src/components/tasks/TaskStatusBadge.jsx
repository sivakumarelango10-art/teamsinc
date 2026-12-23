import React from 'react';
import { Ban, CheckCircle2, CircleDot, Clock, Eye, PauseCircle, XCircle } from 'lucide-react';
import { TASK_STATUSES } from '../../utils/projectMetrics';

const STATUS_STYLES = {
  TODO: { icon: CircleDot, classes: 'bg-neutral-950 text-neutral-400 border-neutral-800' },
  IN_PROGRESS: { icon: Clock, classes: 'bg-neutral-900 text-white border-neutral-700 font-medium' },
  ON_HOLD: { icon: PauseCircle, classes: 'bg-neutral-900 text-amber-300 border-amber-900' },
  BLOCKED: { icon: Ban, classes: 'bg-red-950/50 text-red-300 border-red-900' },
  UNDER_REVIEW: { icon: Eye, classes: 'bg-neutral-900 text-sky-300 border-sky-900' },
  COMPLETED: { icon: CheckCircle2, classes: 'bg-white text-black border-white font-bold shadow-sm' },
  CANCELLED: { icon: XCircle, classes: 'bg-neutral-950 text-neutral-500 border-neutral-800 line-through' }
};

export const TaskStatusBadge = ({ status }) => {
  const config = STATUS_STYLES[status] || STATUS_STYLES.TODO;
  const label = TASK_STATUSES.find(({ value }) => value === status)?.label || status;
  const Icon = config.icon;

  return (
    <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs border ${config.classes}`}>
      <Icon className="w-3.5 h-3.5" />
      {label}
    </span>
  );
};

export const TaskPriorityBadge = ({ priority }) => {
  const configs = {
    LOW: {
      label: 'Low',
      classes: 'bg-neutral-950 text-neutral-500 border-neutral-800'
    },
    MEDIUM: {
      label: 'Medium',
      classes: 'bg-neutral-900 text-neutral-300 border-neutral-700'
    },
    HIGH: {
      label: 'High',
      classes: 'bg-neutral-800 text-white border-neutral-600 font-semibold'
    },
    URGENT: {
      label: 'Urgent',
      classes: 'bg-white text-black border-white font-bold'
    }
  };

  const config = configs[priority] || configs.MEDIUM;

  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] uppercase tracking-wider border ${config.classes}`}>
      {config.label}
    </span>
  );
};
