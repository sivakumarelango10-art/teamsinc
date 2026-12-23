import { useEffect, useRef } from 'react';
import { supabase } from '../api/supabase';

const HIDDEN_MS = 30_000;

/**
 * Calls onUpdate when one of the tables changes. Bursts of changes end in a single call. Also called when changes
 * may have been missed: after the connection came back, and when the page is shown again after a while.
 *
 * @param {string | string[]} tables
 * @param {() => void} onUpdate
 * @param {{ debounceMs?: number, enabled?: boolean }} [options]
 */
export const useRealtime = (tables, onUpdate, { debounceMs = 200, enabled = true } = {}) => {
  const onUpdateRef = useRef(onUpdate);
  onUpdateRef.current = onUpdate;
  const tableNames = [tables].flat().join(',');

  useEffect(() => {
    if (!enabled) return undefined;
    let timer, hiddenSince;
    let isInterrupted = false;
    const update = () => {
      clearTimeout(timer);
      timer = setTimeout(() => onUpdateRef.current(), debounceMs);
    };
    const channel = supabase.channel(`live:${tableNames}:${crypto.randomUUID()}`);
    for (const table of tableNames.split(',')) {
      channel.on('postgres_changes', { event: '*', schema: 'public', table }, update);
    }
    channel.subscribe((status) => {
      if (status !== 'SUBSCRIBED') isInterrupted = true;
      else if (isInterrupted) {
        isInterrupted = false;
        update();
      }
    });
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') hiddenSince = Date.now();
      else if (hiddenSince && Date.now() - hiddenSince > HIDDEN_MS) update();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      clearTimeout(timer);
      supabase.removeChannel(channel);
    };
  }, [tableNames, debounceMs, enabled]);
};
