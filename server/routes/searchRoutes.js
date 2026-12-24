import express from 'express';
import { requireUserAuth } from '../middleware/auth.js';
import { limitSearches } from '../middleware/rateLimiter.js';
import { searchWorkspace } from '../services/searchService.js';
import { answer, withBody } from '../utils/answer.js';

const router = express.Router();
router.use(requireUserAuth, limitSearches, withBody);
router.get('/', answer('groups', ({ user, query }) => searchWorkspace(user, query)));

export default router;
