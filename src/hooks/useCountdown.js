import { useEffect, useRef, useState } from 'react';

/**
 * Counts down from a number of seconds and calls onEnd once at zero. `key` restarts it.
 * @returns {{ seconds: number, label: string }}
 */
export function useCountdown(initialSeconds, key, onEnd) {
  const [seconds, setSeconds] = useState(initialSeconds);
  const onEndRef = useRef(onEnd);
  onEndRef.current = onEnd;

  useEffect(() => {
    setSeconds(initialSeconds);
    if (!(initialSeconds > 0)) return undefined;
    const end = Date.now() + initialSeconds * 1000;
    const timer = setInterval(() => {
      const left = Math.max(0, Math.ceil((end - Date.now()) / 1000));
      setSeconds(left);
      if (left > 0) return;
      clearInterval(timer);
      onEndRef.current();
    }, 500);
    return () => clearInterval(timer);
  }, [initialSeconds, key]);

  return { seconds, label: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` };
}
