import React from 'react';

const short = new Intl.NumberFormat('en-IN', { notation: 'compact', maximumFractionDigits: 1 });

/** One series over time as columns. rows: [{ key, label, name, value }], `label` is the short word below and `name` the full one. */
export const Columns = ({ rows, show = (value) => value, label }) => {
  const largest = Math.max(...rows.map(({ value }) => value), 0);
  return (
    <ul aria-label={label} className="flex h-44 items-end gap-0.5 p-4">
      {rows.map(({ key, label: text, name, value }) => (
        <li key={key} title={`${name}: ${show(value)}`} className="group flex h-full min-w-0 flex-1 flex-col gap-1.5 text-center text-[10px] text-neutral-400">
          <span className="sr-only">{name}: {show(value)}</span>
          <span aria-hidden="true" className="flex min-h-0 flex-1 flex-col justify-end gap-1">
            <span className="h-4 shrink-0 tabular-nums text-neutral-200">{value > 0 && short.format(value)}</span>
            <span className="mx-auto w-full max-w-9 shrink-0 rounded-t bg-white transition-opacity group-hover:opacity-80" style={{ height: largest && value ? `calc((100% - 1.25rem) * ${Math.max(value / largest, 0.02)})` : '1px', opacity: value ? undefined : 0.3 }} />
          </span>
          <span aria-hidden="true" className="truncate">{text}</span>
        </li>
      ))}
    </ul>
  );
};
