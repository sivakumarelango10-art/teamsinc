import React from 'react';

const STATUSES = {
  PRESENT: { label: 'Present', className: 'border-emerald-800 text-emerald-300' },
  ABSENT: { label: 'Absent', className: 'border-red-900 text-red-300' },
  UNMARKED: { label: 'Not marked', className: 'border-neutral-700 text-neutral-400' }
};

export const AttendanceStatus = ({ status }) => (
  <span className={`inline-block shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${STATUSES[status].className}`}>{STATUSES[status].label}</span>
);

export const getStatusLabel = (status) => STATUSES[status].label;

/** How a result was recorded, e.g. "With a photo" or "By Asha". */
export const describeMethod = ({ status, method, markedBy }) => {
  if (method === 'CAMERA_CAPTURE') return 'With a photo';
  if (markedBy) return `By ${markedBy}`;
  return status === 'ABSENT' ? 'No photo in time' : '';
};

/** The four numbers above a list of attendance results. */
export const AttendanceCounts = ({ items }) => (
  <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-neutral-800 bg-neutral-800 sm:grid-cols-4">
    {items.map(([label, value]) => (
      <div key={label} className="flex flex-col-reverse bg-black px-4 py-3">
        <dt className="text-xs text-neutral-400">{label}</dt>
        <dd className="text-2xl font-bold tabular-nums text-white">{value}</dd>
      </div>
    ))}
  </dl>
);
