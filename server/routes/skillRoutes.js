import express from 'express';
import { requireUserAuth } from '../middleware/auth.js';
import { limitAi } from '../middleware/rateLimiter.js';
import * as learning from '../services/learningService.js';
import * as skills from '../services/skillService.js';
import { answer, withBody } from '../utils/answer.js';

const router = express.Router();
router.use(requireUserAuth, withBody);
const done = (run) => answer(null, async (req) => { await run(req); return {}; });

router.get('/', answer(null, ({ user }) => skills.getDirectory(user)));
router.post('/', answer('id', ({ user, body }) => skills.saveSkill(user, null, body), 201));
router.put('/list/:id', answer('id', ({ user, params, body }) => skills.saveSkill(user, params.id, body)));
router.delete('/list/:id', done(({ user, params }) => skills.deleteSkill(user, params.id)));

router.get('/people/:id', answer('profile', ({ user, params }) => skills.getSkillProfile(user, params.id === 'me' ? null : params.id)));
router.put('/people/:id/assessment', done(({ user, params, body }) => skills.assessSkill(user, params.id, body)));
router.put('/mine', answer('id', ({ user, body }) => skills.saveOwnSkill(user, body)));
router.delete('/mine/:id', done(({ user, params }) => skills.removeOwnSkill(user, params.id)));
router.post('/certificates', answer('id', ({ user, body }) => skills.saveCertificate(user, null, body), 201));
router.put('/certificates/:id', answer('id', ({ user, params, body }) => skills.saveCertificate(user, params.id, body)));
router.delete('/certificates/:id', done(({ user, params }) => skills.deleteCertificate(user, params.id)));

router.get('/teams', answer('teams', ({ user }) => skills.listTeams(user)));
router.get('/teams/:type/:id', answer('team', ({ user, params }) => skills.getTeamSkills(user, params.type, params.id)));
router.put('/teams/:type/:id/needs', done(({ user, params, body }) => skills.saveNeed(user, params.type, params.id, body)));
router.delete('/teams/:type/:id/needs/:skillId', done(({ user, params }) => skills.deleteNeed(user, params.type, params.id, params.skillId)));

router.get('/learning', answer(null, ({ user }) => learning.getLearning(user)));
router.post('/learning/suggest', limitAi, answer('path', ({ user, body }) => learning.suggestPath(user, body)));
router.post('/learning', answer('id', ({ user, body }) => learning.savePath(user, null, body), 201));
router.get('/learning/:id', answer('path', ({ user, params }) => learning.getPath(user, params.id)));
router.put('/learning/:id', answer('id', ({ user, params, body }) => learning.savePath(user, params.id, body)));
router.delete('/learning/:id', done(({ user, params }) => learning.deletePath(user, params.id)));
router.post('/learning/:id/people', answer('path', ({ user, params, body }) => learning.assignPath(user, params.id, body)));
router.delete('/learning/:id/people/:profileId', done(({ user, params }) => learning.unassignPath(user, params.id, params.profileId === 'me' ? null : params.profileId)));
router.put('/learning/:id/steps/:stepId', answer('path', ({ user, params, body }) => learning.setStep(user, params.id, params.stepId, body.isDone === true)));

export default router;
