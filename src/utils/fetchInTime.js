import { timeoutError } from './failures.js';

/** fetch that gives up when the answer is not complete after `ms`. Without a limit, a page could wait forever. */
export function fetchInTime(url, init = {}, ms) {
  const controller = new AbortController();
  const { signal } = init;
  const stop = () => controller.abort(signal.reason);
  if (signal?.aborted) stop();
  else signal?.addEventListener('abort', stop, { once: true });
  // Not cleared when the headers arrive: the content can get stuck as well. Afterwards it does nothing.
  const timer = setTimeout(() => controller.abort(timeoutError()), ms);
  timer.unref?.();
  return fetch(url, { ...init, signal: controller.signal });
}
