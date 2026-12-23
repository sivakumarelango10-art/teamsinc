import crypto from 'node:crypto';

const CATEGORIES = { 400: 'invalid_request', 401: 'sign_in_required', 403: 'not_allowed', 404: 'not_found', 409: 'conflict', 410: 'gone', 413: 'too_large', 429: 'too_many_requests', 502: 'unavailable', 503: 'unavailable', 504: 'unavailable' };

/** Gives each request a reference. Failures carry it in their answer, so that a person can report it and the log can be searched for it. */
export function addRequestReference(req, res, next) {
  req.requestId = crypto.randomBytes(6).toString('hex');
  res.setHeader('X-Request-Id', req.requestId);
  const send = res.json.bind(res);
  res.json = (body) => {
    if (res.statusCode < 400 || !body || typeof body !== 'object') return send(body);
    return send({
      ...body,
      category: CATEGORIES[res.statusCode] || (res.statusCode < 500 ? 'invalid_request' : 'server_error'),
      requestId: req.requestId,
      ...((res.statusCode === 429 || res.statusCode >= 500) && { retry: true })
    });
  };
  next();
}
