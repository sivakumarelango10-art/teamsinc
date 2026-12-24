import express from 'express';
import { requireUserAuth } from '../middleware/auth.js';
import { addMeetLink, createMeetLink, importEvent, syncNow } from '../services/calendarSync.js';
import * as connections from '../services/connectorService.js';
import { importDocument } from '../services/driveImport.js';
import { canSendMail } from '../services/mailService.js';
import * as mcp from '../services/mcpService.js';
import { answer, withBody } from '../utils/answer.js';
import { readLimit } from '../utils/fields.js';

const router = express.Router();
router.use(requireUserAuth, withBody);

router.get('/', answer(null, async ({ user }) => ({ setup: { ...await connections.listSetup(user), canSendMail: canSendMail() }, connections: await connections.listConnections(user) })));
router.get('/activity', answer('activity', ({ user, query }) => connections.listActivity(user, { integrationId: query.connection, serverId: query.server, limit: readLimit(query.limit, 50, 200) })));
router.post('/sign-in', answer(null, ({ user, body }) => connections.startSignIn(user, body)));
router.post('/sign-in/finish', answer('connection', ({ user, body }) => connections.finishSignIn(user, body), 201));

// Before /:id.
router.get('/mcp', answer('servers', ({ user }) => mcp.listServers(user)));
router.post('/mcp', answer('server', ({ user, body }) => mcp.addServer(user, body), 201));
router.put('/mcp/:id', answer(null, async ({ user, params, body }) => { await mcp.changeServer(user, params.id, body); return {}; }));
router.put('/mcp/:id/status', answer(null, async ({ user, params, body }) => { await mcp.switchServer(user, params.id, body.isOn); return {}; }));
router.post('/mcp/:id/check', answer('result', ({ user, params }) => mcp.checkServer(user, params.id)));
router.delete('/mcp/:id', answer(null, async ({ user, params }) => { await mcp.deleteServer(user, params.id); return {}; }));
router.put('/mcp/tools/:id', answer(null, async ({ user, params, body }) => { await mcp.changeTool(user, params.id, body); return {}; }));
// Somebody pressed the button of exactly this call, so it is confirmed.
router.post('/mcp/tools/:id/use', answer('result', ({ user, params, body }) => mcp.callTool(user, params.id, body.input, { isConfirmed: body.isConfirmed === true })));

router.post('/meet', answer('meet', ({ user, body }) => createMeetLink(user, body), 201));
router.post('/meet/:meetingId', answer('meet', ({ user, params }) => addMeetLink(user, params.meetingId), 201));
router.post('/calendar/import', answer('meeting', ({ user, body }) => importEvent(user, body), 201));
router.post('/drive/import', answer('article', ({ user, body }) => importDocument(user, body), 201));

/** Every operation of a service, for example POST /use/gmail/search. The list in connectorService.js decides what exists. */
router.post('/use/:service/:operation', answer('result', ({ user, params, body }) => connections.operate(user, params.service, params.operation, body.input || {}, { integrationId: body.connectionId })));

router.put('/:id', answer(null, async ({ user, params, body }) => { await connections.saveSettings(user, params.id, body); return {}; }));
router.post('/:id/sync', answer('changes', ({ user, params }) => syncNow(user, params.id)));
router.delete('/:id', answer('result', ({ user, params }) => connections.disconnect(user, params.id)));

export default router;
