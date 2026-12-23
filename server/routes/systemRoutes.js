import express from 'express';
import { requireUserAuth } from '../middleware/auth.js';
import { limitReports } from '../middleware/rateLimiter.js';
import { recordIssue, resolveIssue } from '../services/issueService.js';
import { httpError } from '../utils/httpError.js';

const router = express.Router();
router.use(requireUserAuth);

/** An error in the page of a signed-in person. The text is cleaned before it is stored. */
router.post('/page-errors', limitReports, async (req, res) => {
  const { message, page } = req.body || {};
  if (typeof message !== 'string' || !message.trim() || typeof page !== 'string') throw httpError(400, 'An error report needs a message and a page.');
  await recordIssue({ kind: 'page_error', source: page.slice(0, 500), message: message.slice(0, 2000), requestId: req.requestId });
  return res.status(201).json({ success: true, reference: req.requestId });
});

router.post('/issues/:id/resolve', async (req, res) => {
  if (!['FOUNDER', 'ADMIN'].includes(req.user.role)) throw httpError(403, 'Only the Founder and Admins can mark problems as solved.');
  return res.status(200).json({ success: true, issue: await resolveIssue(req.params.id, req.user.id) });
});

export default router;
