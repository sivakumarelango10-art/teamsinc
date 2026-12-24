import express from 'express';
import { requireUserAuth } from '../middleware/auth.js';
import * as clients from '../services/clientService.js';
import { portalOf } from '../services/portalService.js';
import { answer, withBody } from '../utils/answer.js';

const router = express.Router();
router.use(requireUserAuth, withBody);

router.get('/', answer(null, ({ user }) => clients.getOverview(user)));
router.post('/', answer('client', ({ user, body }) => clients.createClient(user, body), 201));
router.get('/:id', answer('client', ({ user, params }) => clients.getClient(user, params.id)));
router.put('/:id', answer('client', ({ user, params, body }) => clients.saveClient(user, params.id, body)));
router.delete('/:id', answer(null, async ({ user, params }) => { await clients.deleteClient(user, params.id); return {}; }));
router.put('/:id/team', answer('client', ({ user, params, body }) => clients.setTeam(user, params.id, body)));

router.post('/:id/contacts', answer('client', ({ user, params, body }) => clients.saveContact(user, params.id, null, body), 201));
router.put('/:id/contacts/:contactId', answer('client', ({ user, params, body }) => clients.saveContact(user, params.id, params.contactId, body)));
router.delete('/:id/contacts/:contactId', answer('client', ({ user, params }) => clients.deleteContact(user, params.id, params.contactId)));
router.put('/:id/contacts/:contactId/access', answer('client', ({ user, params, body }) => clients.setAccess(user, params.id, params.contactId, body)));

router.post('/:id/deals', answer('client', ({ user, params, body }) => clients.saveDeal(user, params.id, null, body), 201));
router.put('/:id/deals/:dealId', answer('client', ({ user, params, body }) => clients.saveDeal(user, params.id, params.dealId, body)));
router.put('/:id/deals/:dealId/stage', answer('client', ({ user, params, body }) => clients.moveDeal(user, params.id, params.dealId, body)));
router.delete('/:id/deals/:dealId', answer('client', ({ user, params }) => clients.deleteDeal(user, params.id, params.dealId)));

router.post('/:id/notes', answer('client', ({ user, params, body }) => clients.addNote(user, params.id, body), 201));
router.put('/:id/notes/:noteId/follow-up', answer('client', ({ user, params, body }) => clients.setFollowUp(user, params.id, params.noteId, body)));
router.delete('/:id/notes/:noteId', answer('client', ({ user, params }) => clients.deleteNote(user, params.id, params.noteId)));

router.put('/:id/projects/:projectId', answer('client', ({ user, params, body }) => clients.saveProject(user, params.id, params.projectId, body)));
router.delete('/:id/projects/:projectId', answer('client', ({ user, params }) => clients.removeProject(user, params.id, params.projectId)));
router.post('/:id/items', answer('client', ({ user, params, body }) => clients.saveItem(user, params.id, null, body), 201));
router.put('/:id/items/:itemId', answer('client', ({ user, params, body }) => clients.saveItem(user, params.id, params.itemId, body)));
router.delete('/:id/items/:itemId', answer('client', ({ user, params }) => clients.deleteItem(user, params.id, params.itemId)));
router.put('/:id/requests/:requestId', answer('client', ({ user, params, body }) => clients.setRequest(user, params.id, params.requestId, body)));
router.post('/:id/messages', answer('client', ({ user, params, body }) => clients.writeMessage(user, params.id, body), 201));

/** What the client sees, for the people who look after them. */
router.get('/:id/portal', answer('portal', async ({ user, params }) => {
  await clients.requireClient(user, params.id);
  return portalOf(params.id);
}));

export default router;
