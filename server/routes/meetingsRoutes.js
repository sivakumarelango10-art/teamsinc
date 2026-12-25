import express from 'express';
import { requireUserAuth } from '../middleware/auth.js';
import * as meetings from '../services/meetingService.js';
import { withBody } from '../utils/answer.js';
import { httpError } from '../utils/httpError.js';

const router = express.Router();

function requireFounderOrAdmin(req, res, next) {
  if (!['FOUNDER', 'ADMIN'].includes(req.user.role)) throw httpError(403, 'Forbidden: Only the Founder and Admins can manage meetings.');
  next();
}

router.use(requireUserAuth, withBody);

// The named paths come before /:id.
/** Everything the Meeting Hub shows, in one request. */
router.get('/hub', async (req, res) => {
  const [list, stats, notifications] = await Promise.all([
    meetings.listMeetings(req.user), meetings.getMeetingStats(req.user, req.query.timezone), meetings.listNotifications(req.user)
  ]);
  res.json({ success: true, meetings: list, stats, notifications });
});

router.get('/stats', async (req, res) => {
  res.json({ success: true, stats: await meetings.getMeetingStats(req.user, req.query.timezone) });
});

router.get('/overlap', requireFounderOrAdmin, async (req, res) => {
  const { startTime, endTime, excludeId } = req.query;
  if (!startTime || !endTime) throw httpError(400, 'Both startTime and endTime are required.');
  res.json({ success: true, ...await meetings.checkMeetingOverlap(startTime, endTime, excludeId || null) });
});

router.get('/notifications', async (req, res) => {
  res.json({ success: true, notifications: await meetings.listNotifications(req.user) });
});

router.patch('/notifications/:id/read', async (req, res) => {
  await meetings.markNotificationAsRead(req.params.id, req.user);
  res.json({ success: true });
});

router.get('/', async (req, res) => {
  res.json({ success: true, meetings: await meetings.listMeetings(req.user) });
});

router.get('/:id', async (req, res) => {
  res.json({ success: true, meeting: await meetings.getMeetingById(req.params.id, req.user) });
});

router.post('/', requireFounderOrAdmin, async (req, res) => {
  res.status(201).json({ success: true, meeting: await meetings.createMeeting(req.body, req.user) });
});

router.post('/bulk', requireFounderOrAdmin, async (req, res) => {
  res.status(201).json({ success: true, ...await meetings.createMultipleSessions(req.body, req.user) });
});

router.patch('/:id', requireFounderOrAdmin, async (req, res) => {
  res.json({ success: true, meeting: await meetings.updateMeeting(req.params.id, req.body, req.user) });
});

router.patch('/:id/cancel', requireFounderOrAdmin, async (req, res) => {
  res.json({ success: true, meeting: await meetings.cancelMeeting(req.params.id, req.body?.reason, req.user) });
});

router.delete('/:id', requireFounderOrAdmin, async (req, res) => {
  await meetings.deleteMeeting(req.params.id);
  res.json({ success: true, deletedMeetingId: req.params.id });
});

router.post('/:id/respond', async (req, res) => {
  res.json({ success: true, meeting: await meetings.respondToInvitation(req.params.id, req.user, req.body?.status) });
});

export default router;
