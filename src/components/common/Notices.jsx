import React from 'react';
import { AlertCircle, Info, X } from 'lucide-react';
import { dismissNotice, useNotices } from '../../utils/notices';

const Notices = () => {
  const notices = useNotices();
  return (
    <div className="pointer-events-none fixed inset-x-4 bottom-6 z-[110] flex flex-col items-center gap-2">
      {notices.map(({ id, text, type }) => {
        const isError = type === 'error';
        const Icon = isError ? AlertCircle : Info;
        return (
          <div
            key={id}
            role={isError ? 'alert' : 'status'}
            className={`pointer-events-auto flex max-w-md items-center gap-3 rounded-2xl border bg-neutral-900 py-2 pl-4 pr-2 text-xs font-semibold text-white shadow-xl animate-fadeIn ${
              isError ? 'border-red-800' : 'border-neutral-700'
            }`}
          >
            <Icon className={`h-4 w-4 shrink-0 ${isError ? 'text-red-400' : 'text-neutral-400'}`} aria-hidden="true" />
            <span className="min-w-0 break-words">{text}</span>
            <button
              type="button"
              onClick={() => dismissNotice(id)}
              aria-label="Dismiss message"
              className="shrink-0 rounded-lg p-1.5 text-neutral-400 transition hover:bg-neutral-800 hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
};

export default Notices;
