import express from 'express';
import ticketsRoutes from './routes/ticketsRoutes.js';
import docsRoutes from './routes/docsRoutes.js';
import usersRoutes from './routes/usersRoutes.js';
import meetingsRoutes from './routes/meetingsRoutes.js';
import collaborationRoutes from './routes/collaborationRoutes.js';
import attendanceRoutes from './routes/attendanceRoutes.js';
import aiRoutes from './routes/aiRoutes.js';

export const app = express();

// 1. Core Security & Parsing Middleware
app.disable('x-powered-by');
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));

// Exact CORS allowlist. Add preview/custom app origins with TEAMSYNC_ALLOWED_ORIGINS.
const DEFAULT_ALLOWED_ORIGINS = [
  'https://teamsync-fawn.vercel.app',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:3000',
  'http://127.0.0.1:3000'
];

function getAllowedOrigins() {
  const configured = (process.env.TEAMSYNC_ALLOWED_ORIGINS || '').split(',').map((origin) => origin.trim()).filter(Boolean);
  return new Set([...DEFAULT_ALLOWED_ORIGINS, ...configured].map((origin) => origin.replace(/\/$/, '')));
}

app.use((req, res, next) => {
  const origin = req.headers.origin;
  res.vary('Origin');
  if (origin) {
    if (!getAllowedOrigins().has(origin.replace(/\/$/, ''))) return res.status(403).json({ success: false, error: 'Origin is not allowed.' });
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-api-key, Idempotency-Key, X-TeamSync-Signature, X-TeamSync-Timestamp');
  res.setHeader('Access-Control-Max-Age', '600');
  if (req.method === 'OPTIONS') return res.status(204).end();
  return next();
});
// 3. Health Check Endpoints (GET /health & GET /api/health)
const handleHealth = async (req, res) => {
  let dbStatus = 'ok';
  try {
    const { query } = await import('./db.js');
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

// 4. Mount API Routes
app.use('/api/v1/users', usersRoutes);
app.use('/api/v1/tickets', ticketsRoutes);
app.use('/api/v1/meetings', meetingsRoutes);
app.use('/api/v1/collaboration', collaborationRoutes);
app.use('/api/v1/attendance', attendanceRoutes);
app.use('/api/v1/ai', aiRoutes);
app.use('/api', docsRoutes);

// 5. 404 Handler for API
app.use('/api', (req, res) => {
  res.status(404).json({
    success: false,
    error: `API route "${req.method} ${req.originalUrl}" not found.`
  });
});

// 6. Global Error Handler
app.use(async (err, req, res, next) => {
  const statusCode = err.statusCode || 500;
  const isProd = process.env.NODE_ENV === 'production';
  const { sanitizeDbErrorMessage } = await import('./db.js');
  const safeMessage = sanitizeDbErrorMessage(err);

  // Safe logging: never log sensitive headers, connection strings, or passwords
  console.error(`[API Error] ${req.method} ${req.path} - ${statusCode}:`, safeMessage);

  res.status(statusCode).json({
    success: false,
    error: statusCode === 500 && isProd
      ? 'An unexpected server error occurred.'
      : safeMessage || 'Internal Server Error'
  });
});

export default app;
