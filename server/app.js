import express from 'express';
import { query, sanitizeDbErrorMessage } from './db.js';
import ticketsRoutes from './routes/ticketsRoutes.js';
import meetingsRoutes from './routes/meetingsRoutes.js';
import collaborationRoutes from './routes/collaborationRoutes.js';
import attendanceRoutes from './routes/attendanceRoutes.js';
import aiRoutes from './routes/aiRoutes.js';
import callsRoutes from './routes/callsRoutes.js';
import systemRoutes from './routes/systemRoutes.js';
import { addRequestReference } from './middleware/requestReference.js';
import { recordIssue, watchSlowRequests } from './services/issueService.js';

export const app = express();

// Core Security & Parsing Middleware
app.disable('x-powered-by');
app.use(addRequestReference);
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));

// Other addresses that may call the API. The page and the API share one address, which is always allowed,
// so a new domain needs no setting. Add separate ones with TEAMSYNC_ALLOWED_ORIGINS.
const DEFAULT_ALLOWED_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:3000',
  'http://127.0.0.1:3000'
];

function getAllowedOrigins() {
  const configured = (process.env.TEAMSYNC_ALLOWED_ORIGINS || '').split(',').map((origin) => origin.trim()).filter(Boolean);
  return new Set([...DEFAULT_ALLOWED_ORIGINS, ...configured].map((origin) => origin.replace(/\/$/, '')));
}

/** Browsers set Host themselves, so another site cannot pretend to be this one. */
const isSameOrigin = (origin, host) => URL.canParse(origin) && new URL(origin).host === host;

app.use((req, res, next) => {
  const origin = req.headers.origin;
  res.vary('Origin');
  if (origin) {
    if (!isSameOrigin(origin, req.headers.host) && !getAllowedOrigins().has(origin.replace(/\/$/, ''))) return res.status(403).json({ success: false, error: 'Origin is not allowed.' });
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-api-key, Idempotency-Key');
  res.setHeader('Access-Control-Max-Age', '600');
  if (req.method === 'OPTIONS') return res.status(204).end();
  return next();
});
// Health Check Endpoints (GET /health & GET /api/health)
const handleHealth = async (req, res) => {
  let dbStatus = 'ok';
  try {
    await query('SELECT 1 as alive');
  } catch {
    dbStatus = 'degraded';
  }

  res.status(dbStatus === 'ok' ? 200 : 503).json({
    status: dbStatus === 'ok' ? 'ok' : 'degraded',
    service: 'TeamSync API Engine',
    database: dbStatus,
    timestamp: new Date().toISOString()
  });
};
app.get('/health', handleHealth);
app.get('/api/health', handleHealth);

// Set VITE_MAINTENANCE=1 in Vercel and deploy again: the page shows a notice and the API answers this.
app.use('/api', (req, res, next) => {
  if (process.env.VITE_MAINTENANCE !== '1') return next();
  res.setHeader('Retry-After', '600');
  return res.status(503).json({ success: false, error: 'TeamSync is being updated. Please try again in a few minutes.', code: 'MAINTENANCE' });
});

// Mount API Routes
app.use('/api', watchSlowRequests);
app.use('/api/v1/tickets', ticketsRoutes);
app.use('/api/v1/meetings', meetingsRoutes);
app.use('/api/v1/collaboration', collaborationRoutes);
app.use('/api/v1/attendance', attendanceRoutes);
app.use('/api/v1/ai', aiRoutes);
app.use('/api/v1/calls', callsRoutes);
app.use('/api/v1/system', systemRoutes);

// 404 Handler for API
app.use('/api', (req, res) => {
  res.status(404).json({
    success: false,
    error: `API route "${req.method} ${req.originalUrl}" not found.`
  });
});

// Global Error Handler
// Values Postgres cannot read as an id, date, number or time zone come from the request.
const INVALID_INPUT_CODES = new Set(['22P02', '22007', '22008', '22003', '22023']);

app.use(async (err, req, res, _next) => {
  const isInvalidInput = INVALID_INPUT_CODES.has(err.code);
  const statusCode = err.statusCode || err.status || (isInvalidInput ? 400 : 500);
  const isProd = process.env.NODE_ENV === 'production';
  // The parser quotes the request, which can contain an AI key.
  const safeMessage = err.type === 'entity.parse.failed' ? 'The request is not valid JSON.' : sanitizeDbErrorMessage(err);

  // Safe logging: never log sensitive headers, connection strings, or passwords
  console.error(JSON.stringify({ level: 'error', requestId: req.requestId, method: req.method, path: req.path, status: statusCode, message: safeMessage }));

  // Awaited, because a server on Vercel can be paused as soon as the answer is sent.
  if (statusCode === 500) await recordIssue({ kind: 'api_error', source: `${req.method} ${req.originalUrl}`, message: safeMessage, requestId: req.requestId });

  if (err.retryAfter) res.setHeader('Retry-After', err.retryAfter);
  res.status(statusCode).json({
    success: false,
    error: isInvalidInput
      ? 'The request contains an invalid value.'
      : statusCode === 500 && isProd
      ? 'An unexpected server error occurred.'
      : safeMessage || 'Internal Server Error',
    ...(err.statusCode && err.code && { code: err.code })
  });
});
