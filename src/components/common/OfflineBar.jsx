import React, { useSyncExternalStore } from 'react';
import { WifiOff } from 'lucide-react';

const subscribe = (listener) => {
  window.addEventListener('online', listener);
  window.addEventListener('offline', listener);
  return () => {
    window.removeEventListener('online', listener);
    window.removeEventListener('offline', listener);
  };
};

/** Says why nothing new arrives, and goes away by itself. */
export const OfflineBar = () => {
  const isOnline = useSyncExternalStore(subscribe, () => navigator.onLine);
  return (
    <div role="status" className="empty:hidden">
      {!isOnline && <p className="flex items-center justify-center gap-2 border-b border-neutral-800 bg-neutral-900 px-4 py-2 text-center text-xs text-neutral-200"><WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> You are offline. What you see may be old, and changes cannot be saved.</p>}
    </div>
  );
};
