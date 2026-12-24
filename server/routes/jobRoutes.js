import express from 'express';
import { limitIntegrations } from '../middleware/rateLimiter.js';
import { requireJobSecret, runJobs } from '../services/jobService.js';
import { answer, withBody } from '../utils/answer.js';

const router = express.Router();

/** Called by the database, never by a page. */
router.post('/run', limitIntegrations, withBody, answer('result', async (req) => {
  await requireJobSecret(req.get('x-job-secret'));
  return runJobs({ only: req.body.only });
}));

export default router;
