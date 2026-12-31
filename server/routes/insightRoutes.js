import express from 'express';
import { requireUserAuth } from '../middleware/auth.js';
import { limitAi } from '../middleware/rateLimiter.js';
import { getInsights, writeBriefing } from '../services/insightService.js';
import { answer, withBody } from '../utils/answer.js';

const router = express.Router();
router.use(requireUserAuth, withBody);

router.get('/', answer('insights', ({ user }) => getInsights(user)));
router.post('/briefing', limitAi, answer('briefing', ({ user }) => writeBriefing(user)));

export default router;
