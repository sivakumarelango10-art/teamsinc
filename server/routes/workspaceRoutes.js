import express from 'express';
import { requireUserAuth } from '../middleware/auth.js';
import * as workspace from '../services/workspaceService.js';
import { answer, withBody } from '../utils/answer.js';

const router = express.Router();
router.use(requireUserAuth, withBody);

router.get('/settings', answer('settings', () => workspace.getWorkspaceSettings()));
router.put('/settings', answer('settings', ({ user, body }) => workspace.saveWorkspaceSettings(user, body)));
router.put('/notification-preferences', answer('preferences', ({ user, body }) => workspace.saveNotificationPreferences(user, body)));

export default router;
