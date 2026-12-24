import express from 'express';
import { requireUserAuth } from '../middleware/auth.js';
import * as lifecycle from '../services/lifecycleService.js';
import { answer, withBody } from '../utils/answer.js';

const router = express.Router();
router.use(requireUserAuth, withBody);

router.get('/', answer(null, async ({ user, query }) => {
  const [journeys, choices] = await Promise.all([lifecycle.listJourneys(user, query), lifecycle.getChoices(user)]);
  return { journeys, ...choices };
}));
router.post('/members', answer('journey', ({ user, body }) => lifecycle.proposeMember(user, body), 201));
router.post('/onboarding', answer('journey', ({ user, body }) => lifecycle.startOnboarding(user, body), 201));
router.post('/leaving', answer('journey', ({ user, body }) => lifecycle.requestLeaving(user, body), 201));

router.get('/templates', answer('templates', ({ user }) => lifecycle.listTemplates(user)));
router.post('/templates', answer('templates', ({ user, body }) => lifecycle.saveTemplate(user, null, body), 201));
router.put('/templates/:id', answer('templates', ({ user, params, body }) => lifecycle.saveTemplate(user, params.id, body)));
router.delete('/templates/:id', answer(null, async ({ user, params }) => { await lifecycle.deleteTemplate(user, params.id); return {}; }));

router.get('/assets', answer('assets', ({ user }) => lifecycle.listAssets(user)));
router.post('/assets', answer('assets', ({ user, body }) => lifecycle.saveAsset(user, null, body), 201));
router.put('/assets/:id', answer('assets', ({ user, params, body }) => lifecycle.saveAsset(user, params.id, body)));
router.delete('/assets/:id', answer(null, async ({ user, params }) => { await lifecycle.deleteAsset(user, params.id); return {}; }));

router.get('/:id', answer('journey', ({ user, params }) => lifecycle.getJourney(user, params.id)));
router.put('/:id', answer('journey', ({ user, params, body }) => lifecycle.changeJourney(user, params.id, body)));
router.put('/:id/items/:itemId', answer('journey', ({ user, params, body }) => lifecycle.setItem(user, params.id, params.itemId, body)));
router.post('/:id/items/:itemId/files', answer('journey', ({ user, params, body }) => lifecycle.addDocuments(user, params.id, params.itemId, body.files), 201));
router.delete('/:id/items/:itemId/files/:fileId', answer('journey', ({ user, params }) => lifecycle.removeDocument(user, params.id, params.itemId, params.fileId)));
router.post('/:id/handover', answer('journey', ({ user, params, body }) => lifecycle.giveWork(user, params.id, body)));
router.post('/:id/access', answer(null, ({ user, params }) => lifecycle.closeAccess(user, params.id)));
router.post('/:id/complete', answer('journey', ({ user, params }) => lifecycle.completeJourney(user, params.id)));
router.post('/:id/cancel', answer('journey', ({ user, params }) => lifecycle.cancelJourney(user, params.id)));

export default router;
