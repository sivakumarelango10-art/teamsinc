import { useEffect, useRef } from 'react';
import { supabase } from '../api/supabase';

/**
 * Calls onUpdate when one of the tables changes. Bursts of changes end in a single call.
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
    let timer;
    const channel = supabase.channel(`live:${tableNames}:${crypto.randomUUID()}`);
    for (const table of tableNames.split(',')) {
      channel.on('postgres_changes', { event: '*', schema: 'public', table }, () => {
        clearTimeout(timer);
        timer = setTimeout(() => onUpdateRef.current(), debounceMs);
      });
    }
    channel.subscribe();
    return () => {
      clearTimeout(timer);
      supabase.removeChannel(channel);
    };
  }, [tableNames, debounceMs, enabled]);
};
