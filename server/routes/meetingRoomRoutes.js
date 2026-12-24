import express from 'express';
import { requireUserAuth } from '../middleware/auth.js';
import { limitAi } from '../middleware/rateLimiter.js';
import * as rooms from '../services/meetingRoomService.js';
import { answer, withBody } from '../utils/answer.js';

const router = express.Router();
router.use(requireUserAuth, withBody);

router.get('/:id', answer('room', ({ user, params }) => rooms.getRoom(user, params.id)));
router.put('/:id/frame', answer('room', ({ user, params, body }) => rooms.saveFrame(user, params.id, body)));
router.put('/:id/notes', answer(null, ({ user, params, body }) => rooms.saveNotes(user, params.id, body)));
router.put('/:id/participants', answer('room', ({ user, params, body }) => rooms.setParticipants(user, params.id, body.personIds)));
router.post('/:id/items', answer('room', ({ user, params, body }) => rooms.addItem(user, params.id, body), 201));
router.patch('/:id/items/:itemId', answer('room', ({ user, params, body }) => rooms.changeItem(user, params.id, params.itemId, body)));
router.delete('/:id/items/:itemId', answer('room', ({ user, params }) => rooms.removeItem(user, params.id, params.itemId)));
router.post('/:id/items/:itemId/task', answer('room', ({ user, params, body }) => rooms.makeTask(user, params.id, params.itemId, body), 201));
router.post('/:id/files', answer('room', ({ user, params, body }) => rooms.addMeetingFiles(user, params.id, body.files), 201));
router.delete('/:id/files/:fileId', answer('room', ({ user, params }) => rooms.removeMeetingFile(user, params.id, params.fileId)));
router.post('/:id/review', limitAi, answer('proposal', ({ user, params }) => rooms.reviewMeeting(user, params.id)));
router.post('/:id/review/accept', answer('room', ({ user, params, body }) => rooms.acceptReview(user, params.id, body), 201));

export default router;
