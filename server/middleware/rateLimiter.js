// Headers are caller-supplied, except this one on Vercel, whose proxy always overwrites it.
const addressOf = (req) => (process.env.VERCEL && req.headers['x-real-ip']) || req.socket.remoteAddress;
const personOf = (req) => req.user.id;

const WINDOW_MS = 60_000;

/**
 * Allows `maxRequests` a minute for each caller. The count is kept in memory, so every running server counts
 * for itself: it slows down floods and is not an exact quota.
 */
function limitRequests({ maxRequests, callerOf, message }) {
  const callers = new Map();
  const recentOf = (times, now) => times.filter((time) => now - time < WINDOW_MS);

  setInterval(() => {
    const now = Date.now();
    for (const [caller, times] of callers) if (!recentOf(times, now).length) callers.delete(caller);
  }, 5 * WINDOW_MS).unref();

  return (req, res, next) => {
    const now = Date.now();
    const caller = callerOf(req);
    const recent = recentOf(callers.get(caller) || [], now);
    res.setHeader('X-RateLimit-Limit', maxRequests);
    res.setHeader('X-RateLimit-Remaining', Math.max(0, maxRequests - recent.length - 1));
    res.setHeader('X-RateLimit-Reset', Math.ceil((now + WINDOW_MS) / 1000));
    if (recent.length >= maxRequests) {
      const retryAfterSeconds = Math.max(1, Math.ceil((recent[0] + WINDOW_MS - now) / 1000));
      res.setHeader('Retry-After', retryAfterSeconds);
      return res.status(429).json({ success: false, error: message, retryAfterSeconds });
    }
    callers.set(caller, [...recent, now]);
    return next();
  };
}

export const limitIntegrations = limitRequests({ maxRequests: 60, callerOf: addressOf, message: 'Too Many Requests: Rate limit exceeded. Please retry later.' });
// After requireUserAuth.
export const limitAi = limitRequests({ maxRequests: 20, callerOf: personOf, message: 'AI request limit reached. Please try again shortly.' });
/** Lists of models come from the cache or cost no tokens, so they do not use up the questions to the AI. */
export const limitModelLists = limitRequests({ maxRequests: 40, callerOf: personOf, message: 'Too many lists of models were requested. Please try again in a minute.' });
/** The search asks while somebody writes. */
export const limitSearches = limitRequests({ maxRequests: 90, callerOf: personOf, message: 'Too many searches. Please try again in a minute.' });
export const limitReports = limitRequests({ maxRequests: 10, callerOf: personOf, message: 'Too many error reports.' });
/** After requireClientAuth. The portal looks for news every half minute. */
export const limitPortal = limitRequests({ maxRequests: 60, callerOf: (req) => req.client.contactId, message: 'Too many requests. Please try again in a minute.' });
