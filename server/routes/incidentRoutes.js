import express from 'express';
import { requireUserAuth } from '../middleware/auth.js';
import { limitAi } from '../middleware/rateLimiter.js';
import * as incidents from '../services/incidentService.js';
import { getWorkspaceSettings } from '../services/workspaceService.js';
import { answer, withBody } from '../utils/answer.js';

const router = express.Router();
router.use(requireUserAuth, withBody);

router.get('/', answer(null, async ({ user, query }) => {
  const [list, figures, { severityLabels }] = await Promise.all([incidents.listIncidents(user, query), incidents.incidentFigures(user), getWorkspaceSettings()]);
  return { incidents: list, figures, severityLabels };
}));
router.post('/', answer('incident', ({ user, body }) => incidents.reportIncident(user, body), 201));
router.get('/:id', answer('incident', ({ user, params }) => incidents.getIncident(user, params.id)));
router.put('/:id', answer('incident', ({ user, params, body }) => incidents.changeIncident(user, params.id, body)));
router.delete('/:id', answer(null, async ({ user, params }) => { await incidents.deleteIncident(user, params.id); return {}; }));
router.post('/:id/status', answer('incident', ({ user, params, body }) => incidents.setIncidentStatus(user, params.id, body)));
router.post('/:id/updates', answer('incident', ({ user, params, body }) => incidents.addIncidentUpdate(user, params.id, body), 201));
router.post('/:id/files', answer('incident', ({ user, params, body }) => incidents.addIncidentFiles(user, params.id, body.files), 201));
router.post('/:id/assist', limitAi, answer(null, ({ user, params, body }) => incidents.assistIncident(user, params.id, body)));

export default router;
