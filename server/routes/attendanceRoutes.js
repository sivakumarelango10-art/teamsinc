import express from 'express';
import { attendanceService } from '../services/attendanceService.js';
import { requireRecentFounderMfa, requireUserAuth } from '../middleware/auth.js';

const router = express.Router();
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const verification = (req) => ({ verifiedAt: req.attendanceVerifiedAt, method: req.attendanceVerificationMethod });

router.use(requireUserAuth);
router.param('id', (req, res, next, id) => (UUID.test(id) ? next() : res.status(404).json({ success: false, error: 'Not found.' })));

router.get('/active-session', async (req, res) => {
  res.json({ session: await attendanceService.getActiveSession(req.user) });
});
router.post('/sessions/:id/submit', async (req, res) => {
  res.status(201).json(await attendanceService.submitPhoto(req.params.id, req.user, req.body));
});
router.get('/mine', async (req, res) => {
  res.json(await attendanceService.getMyAttendance(req.user));
});

// Starting attendance needs a Founder who has just confirmed their second factor.
router.post('/discussions', requireRecentFounderMfa, async (req, res) => {
  const { title, audience } = req.body || {};
  res.status(201).json(await attendanceService.startDiscussion({ title, audience }, req.user, verification(req)));
});
router.post('/meetings/:id/session', requireRecentFounderMfa, async (req, res) => {
  res.status(201).json(await attendanceService.startSession(req.params.id, req.user, verification(req), req.body?.audience));
});
// Only the Founder; the service checks the role.
router.post('/sessions/:id/people', async (req, res) => {
  res.json(await attendanceService.changePeople(req.params.id, req.body, req.user));
});
router.post('/sessions/:id/stop', async (req, res) => {
  res.json(await attendanceService.stopSession(req.params.id, req.user));
});

// Founder and Admins; the service checks the role.
router.get('/meetings/:id', async (req, res) => {
  res.json(await attendanceService.getMeetingAttendance(req.params.id, req.user));
});
router.post('/meetings/:id/mark', async (req, res) => {
  res.json(await attendanceService.markAttendance(req.params.id, req.body?.records, req.user));
});
router.get('/reports', async (req, res) => {
  res.json(await attendanceService.getReports(req.query, req.user));
});

export default router;
