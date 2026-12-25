import { useCallback, useEffect, useRef, useState } from 'react';
import { failureKind } from '../utils/failures';
import { describeError } from '../utils/notices';
import { useRealtime } from './useRealtime';

/**
 * Loads data for a page and again when one of `tables` changes. `load` has to be stable (useCallback): a new one
 * loads again, and so does a new `version`. A slower answer to an older question is dropped. After a lost connection
 * it loads by itself. `setData` changes what is shown before the server has answered. Give the result to <Loaded>.
 */
export function useLoaded(load, { tables = [], version, failure = 'This could not be loaded.' } = {}) {
  const [state, setState] = useState({ data: null, error: '', kind: null, loading: true });
  const latest = useRef(0);

  const reload = useCallback(async () => {
    const id = ++latest.current;
    try {
      const data = await load();
      if (id === latest.current) setState({ data, error: '', kind: null, loading: false });
    } catch (err) {
      console.error(failure, err);
      // What is on the page stays there; the message says that it may be old.
      if (id === latest.current) setState((prev) => ({ ...prev, error: describeError(err, failure), kind: failureKind(err), loading: false }));
    }
  }, [load, failure]);

  useEffect(() => {
    setState((prev) => ({ ...prev, loading: true }));
    reload();
    return () => { latest.current += 1; };
  }, [reload, version]);
  useRealtime(tables, reload, { enabled: tables.length > 0, debounceMs: 400 });

  const isDisconnected = ['offline', 'unreachable', 'timeout'].includes(state.kind);
  useEffect(() => {
    if (!isDisconnected) return undefined;
    window.addEventListener('online', reload);
    return () => window.removeEventListener('online', reload);
  }, [isDisconnected, reload]);

  const setData = useCallback((change) => setState((prev) => ({ ...prev, data: typeof change === 'function' ? change(prev.data) : change })), []);

  return { ...state, reload, setData };
}
