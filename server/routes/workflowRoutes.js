import express from 'express';
import { requireUserAuth } from '../middleware/auth.js';
import { limitAi } from '../middleware/rateLimiter.js';
import * as workflows from '../services/workflowService.js';
import { writeWorkflow } from '../services/workflowWriter.js';
import { answer, withBody } from '../utils/answer.js';

const router = express.Router();
router.use(requireUserAuth, withBody);

router.get('/options', answer('options', ({ user }) => workflows.getOptions(user)));
router.get('/reports', answer('reports', ({ user }) => workflows.listReports(user)));
router.get('/reports/:id', answer('report', ({ user, params }) => workflows.getReport(user, params.id)));
router.get('/runs', answer('runs', ({ user, query }) => workflows.listRuns(user, query)));
router.get('/runs/:id', answer('run', ({ user, params }) => workflows.getRun(user, params.id)));
router.post('/runs/:id/cancel', answer('run', ({ user, params }) => workflows.cancelRun(user, params.id)));
router.post('/runs/:id/repeat', answer('run', ({ user, params }) => workflows.repeatRun(user, params.id)));
router.post('/write', limitAi, answer('result', ({ user, body }) => writeWorkflow(user, body)));
router.post('/try', answer('result', ({ user, body }) => workflows.tryWorkflow(user, body)));

router.get('/', answer('workflows', ({ user, query }) => workflows.listWorkflows(user, query)));
router.post('/', answer('workflow', ({ user, body }) => workflows.saveWorkflow(user, null, body), 201));
router.get('/:id', answer('workflow', ({ user, params }) => workflows.getWorkflow(user, params.id)));
router.put('/:id', answer('workflow', ({ user, params, body }) => workflows.saveWorkflow(user, params.id, body)));
router.put('/:id/status', answer('workflow', ({ user, params, body }) => workflows.setStatus(user, params.id, body.status)));
router.post('/:id/versions/:version/restore', answer('workflow', ({ user, params }) => workflows.restoreVersion(user, params.id, params.version)));
router.post('/:id/hook', answer('hook', ({ user, params }) => workflows.renewHook(user, params.id), 201));
router.post('/:id/copy', answer('workflow', ({ user, params }) => workflows.duplicateWorkflow(user, params.id), 201));
router.delete('/:id', answer(null, async ({ user, params }) => { await workflows.deleteWorkflow(user, params.id); return {}; }));

export default router;
