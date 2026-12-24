import express from 'express';
import { requireClientAuth } from '../middleware/auth.js';
import { limitPortal } from '../middleware/rateLimiter.js';
import * as portal from '../services/portalService.js';
import { answer, withBody } from '../utils/answer.js';

/** For clients only. The routes of the workspace refuse them, and this one refuses members. */
const router = express.Router();
router.use(requireClientAuth, limitPortal, withBody);

router.get('/', answer('portal', ({ client }) => portal.openPortal(client)));
router.post('/requests', answer('portal', ({ client, body }) => portal.sendRequest(client, body), 201));
router.post('/messages', answer('portal', ({ client, body }) => portal.sendMessage(client, body), 201));
router.post('/items/:id/review', answer('portal', ({ client, params, body }) => portal.reviewItem(client, params.id, body)));

export default router;
