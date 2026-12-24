import express from 'express';
import { requireUserAuth } from '../middleware/auth.js';
import * as time from '../services/timeService.js';
import { answer, withBody } from '../utils/answer.js';

const router = express.Router();
router.use(requireUserAuth, withBody);

router.get('/timer', answer('timer', ({ user }) => time.getTimer(user)));
router.post('/timer', answer('timer', ({ user, body }) => time.startTimer(user, body), 201));
router.post('/timer/:step', answer(null, ({ user, params }) => time.changeTimer(user, params.step)));
router.get('/week', answer(null, ({ user, query }) => time.getWeek(user, query)));
router.post('/week/submit', answer(null, ({ user, body }) => time.submitWeek(user, body)));
router.post('/week/reopen', answer(null, ({ user, body }) => time.reopenWeek(user, body)));
router.get('/sheets', answer('sheets', ({ user, query }) => time.listSheets(user, query)));
router.get('/report', answer(null, ({ user, query }) => time.getTimeReport(user, query)));
router.post('/entries', answer('id', ({ user, body }) => time.saveEntry(user, null, body), 201));
router.put('/entries/:id', answer('id', ({ user, params, body }) => time.saveEntry(user, params.id, body)));
router.delete('/entries/:id', answer(null, async ({ user, params }) => { await time.deleteEntry(user, params.id); return {}; }));

export default router;
