import express from 'express';
import { requireUserAuth } from '../middleware/auth.js';
import * as capacity from '../services/capacityService.js';
import { answer, withBody } from '../utils/answer.js';

const router = express.Router();
router.use(requireUserAuth, withBody);

router.get('/', answer(null, ({ user, query }) => capacity.getCapacity(user, query)));
router.get('/suggestions', answer('people', ({ user, query }) => capacity.suggestPeople(user, query)));
router.post('/allocations', answer('id', ({ user, body }) => capacity.saveAllocation(user, null, body), 201));
router.put('/allocations/:id', answer('id', ({ user, params, body }) => capacity.saveAllocation(user, params.id, body)));
router.delete('/allocations/:id', answer(null, async ({ user, params }) => { await capacity.deleteAllocation(user, params.id); return {}; }));

export default router;
