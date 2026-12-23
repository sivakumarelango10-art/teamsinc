import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * A card in a chat carries a copy from when it was posted. This loads its current state.
 * With `refreshMs` it stays current while the page is visible.
 */
export function useLiveCard(copy, load, refreshMs = 0) {
  const [card, setCard] = useState(copy);
  const loadRef = useRef(load);
  loadRef.current = load;
  const id = copy.id;

  const refresh = useCallback(async () => {
    try {
      setCard(await loadRef.current(id));
    } catch (error) {
      // The copy stays readable for people who may see the chat but not the task behind it.
      if (error.status !== 404) console.error('A card could not be refreshed:', error);
    }
  }, [id]);

  useEffect(() => {
    if (id) refresh();
  }, [id, refresh]);

  useEffect(() => {
    if (!refreshMs || !id) return undefined;
    const timer = setInterval(() => { if (!document.hidden) refresh(); }, refreshMs);
    return () => clearInterval(timer);
  }, [id, refresh, refreshMs]);

  return [card, setCard];
}
