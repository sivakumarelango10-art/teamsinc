const isNetworkFailure = (error) => /failed to fetch|networkerror|load failed|network request failed|fetch failed/i.test(error?.message || '');

/** For a request that got no answer. The database client passes on only the text of an error. */
const TIMED_OUT = 'The server took too long to answer.';
export const timeoutError = () => new DOMException(TIMED_OUT, 'TimeoutError');

/**
 * What kind of failure it was, so that a page can offer what helps:
 * 'offline', 'unreachable', 'timeout', 'signedOut', 'forbidden', 'missing', 'server' or 'other'.
 */
export function failureKind(error) {
  if (error?.kind) return error.kind;
  if (error?.name === 'TimeoutError' || error?.message?.includes(TIMED_OUT)) return 'timeout';
  if (isNetworkFailure(error)) return globalThis.navigator?.onLine === false ? 'offline' : 'unreachable';
  const { status, code } = error || {};
  if (status === 401 || ['PGRST301', 'PGRST303'].includes(code)) return 'signedOut';
  if (status === 403 || code === '42501') return 'forbidden';
  if (status === 404 || code === 'PGRST116') return 'missing';
  return status >= 500 ? 'server' : 'other';
}
