import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { getGroupPermissions, validateGroupDetails } from '../src/api/groupChatApi.js';
import { callApi, isPrivateCallRoom } from '../src/api/callApi.js';

const read = (path) => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

describe('Group chat in the app', () => {
  it('gives each chat role only its own permissions', () => {
    const can = (role, target) => {
      const p = getGroupPermissions(role);
      return [p.canManage, p.canChangeRoles, p.canRemove({ role: target })];
    };
    assert.deepEqual(can('OWNER', 'ADMIN'), [true, true, true]);
    assert.deepEqual(can('ADMIN', 'ADMIN'), [true, false, false]);
    assert.deepEqual(can('ADMIN', 'MEMBER'), [true, false, true]);
    assert.deepEqual(can('MEMBER', 'MEMBER'), [false, false, false]);
    assert.deepEqual(can('FOUNDER', 'MEMBER'), [false, false, false], 'workspace roles mean nothing here');
  });

  it('validates names before sending', () => {
    assert.match(validateGroupDetails({ name: '   ' }), /at least 2/);
    assert.equal(validateGroupDetails({ name: 'Launch team' }), '');
  });

  it('treats direct and group calls as private', async () => {
    assert.equal(isPrivateCallRoom('dm_1'), true);
    assert.equal(isPrivateCallRoom('group_1'), true);
    assert.equal(isPrivateCallRoom('general'), false);
    assert.equal(await callApi.resolvePrivateCall({ room_id: 'group_not-a-uuid' }), null);
  });

  it('never announces private call details on the shared topic', () => {
    const source = read('src/context/CallNotificationContext.jsx');
    const announcement = source.slice(source.indexOf("broadcastGlobal('incoming_call', isPrivateCallRoom"));
    const privatePayload = announcement.slice(announcement.indexOf('{'), announcement.indexOf('}'));
    assert.doesNotMatch(privatePayload, /name|email|title/);
  });

  it('sends pushes only to people in the room', () => {
    const source = read('supabase/functions/send-push/index.ts');
    assert.match(source, /if \(!match\) return \[\];/);
    assert.equal(source.match(/getRoomRecipients\(roomId\)/g).length, 3);
    assert.doesNotMatch(source, /allowedRoles/);
  });
});
