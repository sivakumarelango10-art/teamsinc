import express from 'express';
import { requireUserAuth } from '../middleware/auth.js';
import * as requests from '../services/requestService.js';
import { answer, withBody } from '../utils/answer.js';

const router = express.Router();
router.use(requireUserAuth, withBody);

/** Everything the page shows around a list. */
router.get('/overview', answer(null, async ({ user }) => {
  const [counts, categories, approvers] = await Promise.all([requests.countRequests(user), requests.listCategories(), requests.listApprovers(user)]);
  return { counts, categories, approvers };
}));
router.get('/', answer('requests', ({ user, query }) => requests.listRequests(user, query)));
router.post('/', answer('request', ({ user, body }) => requests.createRequest(user, body), 201));
router.post('/categories', answer('id', ({ user, body }) => requests.saveCategory(user, null, body), 201));
router.put('/categories/:id', answer('id', ({ user, params, body }) => requests.saveCategory(user, params.id, body)));
router.get('/:id', answer('request', ({ user, params }) => requests.getRequest(user, params.id)));
router.post('/:id/decision', answer('request', ({ user, params, body }) => requests.decide(user, params.id, body)));
router.post('/:id/forward', answer('request', ({ user, params, body }) => requests.forwardRequest(user, params.id, body)));
router.post('/:id/resubmit', answer('request', ({ user, params, body }) => requests.resubmitRequest(user, params.id, body)));
router.post('/:id/cancel', answer('request', ({ user, params }) => requests.cancelRequest(user, params.id)));
router.post('/:id/comments', answer('request', ({ user, params, body }) => requests.commentOnRequest(user, params.id, body.body), 201));

export default router;
