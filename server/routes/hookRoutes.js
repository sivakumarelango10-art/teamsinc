import express from 'express';
import { limitIntegrations } from '../middleware/rateLimiter.js';
import { receiveHook } from '../services/workflowService.js';
import { answer } from '../utils/answer.js';

/** The secret in the address is the permission. It starts one automation, and the answer tells nothing about it. */
const router = express.Router();
router.post('/:token', limitIntegrations, answer(null, ({ params, body, headers }) => receiveHook(params.token, body, headers['idempotency-key'] || headers['x-github-delivery']), 202));
export default router;
