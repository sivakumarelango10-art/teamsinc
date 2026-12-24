import express from 'express';
import { requireUserAuth } from '../middleware/auth.js';
import * as recognition from '../services/recognitionService.js';
import * as surveys from '../services/surveyService.js';
import { answer, withBody } from '../utils/answer.js';

const router = express.Router();
router.use(requireUserAuth, withBody);
const done = (run, status) => answer(null, async (req) => { await run(req); return {}; }, status);

router.get('/kudos', answer(null, ({ user, query }) => recognition.listKudos(user, query)));
router.post('/kudos', done(({ user, body }) => recognition.sendKudos(user, body), 201));
router.put('/kudos/:id/hidden', done(({ user, params, body }) => recognition.hideKudos(user, params.id, body.isHidden)));
router.delete('/kudos/:id', done(({ user, params }) => recognition.removeKudos(user, params.id)));
router.get('/highlights', answer('highlights', ({ user, query }) => recognition.getHighlights(user, query.month)));

router.get('/suggestions', answer('suggestions', ({ user, query }) => recognition.listSuggestions(user, query)));
router.post('/suggestions', done(({ user, body }) => recognition.addSuggestion(user, body), 201));
router.put('/suggestions/:id/vote', done(({ user, params, body }) => recognition.voteForSuggestion(user, params.id, body.isFor === true)));
router.post('/suggestions/:id/comments', done(({ user, params, body }) => recognition.commentOnSuggestion(user, params.id, body.body), 201));
router.put('/suggestions/:id/answer', done(({ user, params, body }) => recognition.answerSuggestion(user, params.id, body)));
router.delete('/suggestions/:id', done(({ user, params }) => recognition.removeSuggestion(user, params.id)));

router.get('/surveys', answer('surveys', ({ user }) => surveys.listSurveys(user)));
router.post('/surveys', answer('survey', ({ user, body }) => surveys.createSurvey(user, body), 201));
router.get('/surveys/:id', answer('survey', ({ user, params }) => surveys.getSurvey(user, params.id)));
router.post('/surveys/:id/answers', answer('survey', ({ user, params, body }) => surveys.answerSurvey(user, params.id, body.answers), 201));
router.post('/surveys/:id/close', answer('survey', ({ user, params }) => surveys.closeSurvey(user, params.id)));
router.delete('/surveys/:id', done(({ user, params }) => surveys.deleteSurvey(user, params.id)));

export default router;
