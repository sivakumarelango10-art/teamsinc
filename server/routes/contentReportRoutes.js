import express from 'express';
import { requireUserAuth } from '../middleware/auth.js';
import * as reports from '../services/contentReportService.js';
import { answer, withBody } from '../utils/answer.js';

const router = express.Router();
router.use(requireUserAuth, withBody);

router.get('/', answer('reports', ({ user }) => reports.listReports(user)));
router.post('/', answer(null, async ({ user, body }) => { await reports.addReport(user, body); return {}; }, 201));
router.put('/:id', answer(null, async ({ user, params, body }) => { await reports.decideReport(user, params.id, body); return {}; }));

export default router;
