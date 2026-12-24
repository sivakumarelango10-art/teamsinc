import express from 'express';
import { requireUserAuth } from '../middleware/auth.js';
import * as goals from '../services/goalService.js';
import { answer, withBody } from '../utils/answer.js';

const router = express.Router();
router.use(requireUserAuth, withBody);

router.get('/', answer(null, ({ user, query }) => goals.getOverview(user, query)));
router.post('/', answer('goal', ({ user, body }) => goals.saveGoal(user, null, body), 201));
router.get('/:id', answer('goal', ({ user, params }) => goals.getGoal(user, params.id)));
router.put('/:id', answer('goal', ({ user, params, body }) => goals.saveGoal(user, params.id, body)));
router.delete('/:id', answer(null, async ({ user, params }) => { await goals.deleteGoal(user, params.id); return {}; }));
router.post('/:id/status', answer('goal', ({ user, params, body }) => goals.closeGoal(user, params.id, body)));
router.post('/:id/checkins', answer('goal', ({ user, params, body }) => goals.checkIn(user, params.id, body), 201));
router.post('/:id/results', answer('goal', ({ user, params, body }) => goals.addResult(user, params.id, body), 201));
router.put('/:id/results/:resultId', answer('goal', ({ user, params, body }) => goals.changeResult(user, params.id, params.resultId, body)));
router.put('/:id/results/:resultId/value', answer('goal', ({ user, params, body }) => goals.updateResult(user, params.id, params.resultId, body)));
router.delete('/:id/results/:resultId', answer('goal', ({ user, params }) => goals.removeResult(user, params.id, params.resultId)));

export default router;
