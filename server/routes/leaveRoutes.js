import express from 'express';
import { requireUserAuth } from '../middleware/auth.js';
import * as leave from '../services/leaveService.js';
import { answer, withBody } from '../utils/answer.js';

const router = express.Router();
router.use(requireUserAuth, withBody);

router.get('/overview', answer(null, ({ user, query }) => leave.getLeaveOverview(user, query)));
router.get('/availability', answer(null, ({ user, query }) => leave.getAvailability(user, query)));
router.get('/away', answer('away', ({ user, query }) => leave.getAway(user, query)));
router.get('/policies', answer(null, ({ user, query }) => leave.getPolicies(user, query.year)));
router.put('/schedule', answer(null, async ({ user, body }) => { await leave.saveSchedule(user, body); return {}; }));
router.put('/entitlements', answer(null, async ({ user, body }) => { await leave.saveEntitlements(user, body); return {}; }));
router.post('/holidays', answer('saved', ({ user, body }) => leave.saveHolidays(user, body), 201));
router.delete('/holidays/:id', answer(null, async ({ user, params }) => { await leave.removeHoliday(user, params.id); return {}; }));
router.post('/categories', answer('id', ({ user, body }) => leave.saveLeaveCategory(user, null, body), 201));
router.put('/categories/:id', answer('id', ({ user, params, body }) => leave.saveLeaveCategory(user, params.id, body)));
router.get('/', answer('leaves', ({ user, query }) => leave.listLeaves(user, query)));
router.post('/', answer('leave', ({ user, body }) => leave.applyForLeave(user, body), 201));
router.post('/:id/withdraw', answer('leave', ({ user, params, body }) => leave.withdrawLeave(user, params.id, body)));

export default router;
