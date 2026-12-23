import crypto from 'node:crypto';
import { query, sanitizeDbErrorMessage } from '../db.js';
import { httpError } from '../utils/httpError.js';

const SLOW_MS = 3000;
const RECORD_MS = 1500;

/** Removes what differs between two occurrences, and what may be personal or secret: ids, addresses, tokens and numbers. */
export const cleanText = (text, maxLength = 300) => sanitizeDbErrorMessage(String(text ?? ''))
  .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]')
  .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '[id]')
  .replace(/(https?:\/\/[^\s?#]+)[?#]\S*/gi, '$1')
  .replace(/[\w-]{24,}(?:\.[\w-]+)*/g, '[token]')
  .replace(/\d{4,}/g, '[number]')
  .replace(/\s+/g, ' ').trim().slice(0, maxLength);

/** Counts a problem. The same one is a single row, and it opens again when it comes back. Never fails: it must not hide the problem. */
export async function recordIssue({ kind, source, message, requestId = null }) {
  const cleanSource = cleanText(source.split(/[?#]/)[0], 200) || 'unknown';
  const cleanMessage = cleanText(message) || 'No message';
  const fingerprint = crypto.createHash('sha256').update([kind, cleanSource, cleanMessage].join('\n')).digest('hex');
  const save = query(
    `INSERT INTO public.system_issues (fingerprint, kind, source, message, last_request_id) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (fingerprint) DO UPDATE SET occurrences = system_issues.occurrences + 1, last_seen = now(), last_request_id = EXCLUDED.last_request_id, resolved_at = NULL, resolved_by = NULL`,
    [fingerprint, kind, cleanSource, cleanMessage, requestId]
  ).catch((err) => console.error('[Issues] A problem could not be recorded:', sanitizeDbErrorMessage(err)));
  let timer;
  await Promise.race([save, new Promise((resolve) => { timer = setTimeout(resolve, RECORD_MS); })]); // the database itself may be the problem
  clearTimeout(timer);
}

/** AI answers take long by nature; their duration is in ai_usage. */
export function watchSlowRequests(req, res, next) {
  const startedAt = Date.now();
  res.on('finish', () => {
    if (Date.now() - startedAt < SLOW_MS || req.originalUrl.startsWith('/api/v1/ai/')) return;
    recordIssue({ kind: 'slow_request', source: `${req.method} ${req.originalUrl}`, message: `Took longer than ${SLOW_MS / 1000} seconds`, requestId: req.requestId });
  });
  next();
}

export async function resolveIssue(id, profileId, run = query) {
  const { rows } = await run(
    'UPDATE public.system_issues SET resolved_at = now(), resolved_by = $2 WHERE id = $1 AND resolved_at IS NULL RETURNING id, source, message', [id, profileId]
  );
  if (!rows[0]) throw httpError(404, 'This problem does not exist or is already marked as solved.');
  return rows[0];
}
