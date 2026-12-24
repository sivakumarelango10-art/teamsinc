import express from 'express';
import { requireUserAuth } from '../middleware/auth.js';
import { limitAi } from '../middleware/rateLimiter.js';
import * as knowledge from '../services/knowledgeService.js';
import { answer, withBody } from '../utils/answer.js';

const router = express.Router();
router.use(requireUserAuth, withBody);
const done = (run) => answer(null, async (req) => { await run(req); return {}; });

router.get('/spaces', answer('spaces', ({ user }) => knowledge.listSpaces(user)));
router.get('/may-create', answer('mayCreate', ({ user }) => knowledge.mayCreateSpace(user)));
router.post('/spaces', answer('id', ({ user, body }) => knowledge.saveSpace(user, null, body), 201));
router.put('/spaces/:id', answer('id', ({ user, params, body }) => knowledge.saveSpace(user, params.id, body)));
router.delete('/spaces/:id', done(({ user, params }) => knowledge.deleteSpace(user, params.id)));
router.post('/folders', answer('id', ({ user, body }) => knowledge.saveFolder(user, null, body), 201));
router.put('/folders/:id', answer('id', ({ user, params, body }) => knowledge.saveFolder(user, params.id, body)));
router.delete('/folders/:id', done(({ user, params }) => knowledge.deleteFolder(user, params.id)));

router.get('/articles', answer('articles', ({ user, query }) => knowledge.listArticles(user, query)));
router.post('/articles', answer('article', ({ user, body }) => knowledge.createArticle(user, body), 201));
router.get('/articles/:id', answer('article', ({ user, params }) => knowledge.getArticle(user, params.id, { countView: true })));
router.delete('/articles/:id', done(({ user, params }) => knowledge.deleteArticle(user, params.id)));
router.put('/articles/:id/draft', answer('article', ({ user, params, body }) => knowledge.saveDraft(user, params.id, body)));
router.delete('/articles/:id/draft', answer(null, ({ user, params }) => knowledge.discardDraft(user, params.id)));
router.post('/articles/:id/publish', answer(null, ({ user, params }) => knowledge.publishArticle(user, params.id)));
router.post('/articles/:id/archive', answer('article', ({ user, params, body }) => knowledge.archiveArticle(user, params.id, body.isArchived)));
router.post('/articles/:id/confirm', answer('article', ({ user, params, body }) => knowledge.confirmArticle(user, params.id, body)));
router.get('/articles/:id/versions/:version', answer('version', ({ user, params }) => knowledge.getVersion(user, params.id, params.version)));
router.post('/articles/:id/versions/:version/restore', answer('article', ({ user, params }) => knowledge.restoreVersion(user, params.id, params.version)));
router.put('/articles/:id/favourite', done(({ user, params, body }) => knowledge.setFavourite(user, params.id, body.isFavourite === true)));
router.post('/articles/:id/comments', answer('article', ({ user, params, body }) => knowledge.commentOnArticle(user, params.id, body.body)));
router.delete('/articles/:id/comments/:commentId', answer('article', ({ user, params }) => knowledge.deleteComment(user, params.id, params.commentId)));
router.post('/articles/:id/files', answer('files', ({ user, params, body }) => knowledge.addArticleFiles(user, params.id, body.files), 201));
router.delete('/articles/:id/files/:fileId', done(({ user, params }) => knowledge.removeArticleFile(user, params.id, params.fileId)));
router.post('/articles/:id/summary', limitAi, answer('article', ({ user, params, body }) => knowledge.summarizeArticle(user, params.id, { again: body.again === true })));
router.delete('/articles/:id/summary', answer('article', ({ user, params }) => knowledge.removeSummary(user, params.id)));
router.post('/searches', done(({ user, body }) => knowledge.recordSearch(user, body)));
router.get('/insights', answer('insights', ({ user }) => knowledge.getInsights(user)));
router.post('/similar', answer('articles', ({ user, body }) => knowledge.findSimilar(user, body)));
router.post('/assist', limitAi, answer(null, ({ user, body }) => knowledge.assist(user, body)));

export default router;
