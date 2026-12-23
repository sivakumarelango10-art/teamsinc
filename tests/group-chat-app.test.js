import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { getGroupPermissions, validateGroupDetails } from '../src/api/groupChatApi.js';

const read = (path) => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

describe('Group chat in the app', () => {
  it('gives each chat role only its own permissions', () => {
    const can = (role, target) => {
      const p = getGroupPermissions({ my_role: role });
      return [p.canManage, p.canChangeRoles, p.canRemove({ role: target })];
    };
    assert.deepEqual(can('OWNER', 'ADMIN'), [true, true, true]);
    assert.deepEqual(can('ADMIN', 'ADMIN'), [true, false, false]);
    assert.deepEqual(can('ADMIN', 'MEMBER'), [true, false, true]);
    assert.deepEqual(can('MEMBER', 'MEMBER'), [false, false, false]);
    assert.deepEqual(can('FOUNDER', 'MEMBER'), [false, false, false], 'workspace roles mean nothing here');
  });

  it('follows the group permission settings', () => {
    const open = { who_can_edit: 'EVERYONE', who_can_send: 'EVERYONE', who_can_add: 'EVERYONE' };
    const closed = { who_can_edit: 'ADMINS', who_can_send: 'ADMINS', who_can_add: 'ADMINS' };
    const can = (group) => {
      const p = getGroupPermissions(group);
      return [p.canEdit, p.canSend, p.canAdd, p.canDelete];
    };
    assert.deepEqual(can({ my_role: 'MEMBER', ...open }), [true, true, true, false]);
    assert.deepEqual(can({ my_role: 'MEMBER', ...closed }), [false, false, false, false]);
    assert.deepEqual(can({ my_role: 'ADMIN', ...closed }), [true, true, true, false]);
    assert.deepEqual(can({ my_role: 'OWNER', ...closed }), [true, true, true, true]);
    assert.deepEqual(can(null), [false, false, false, false]);
  });

  it('validates names before sending', () => {
    assert.match(validateGroupDetails({ name: '   ' }), /at least 2/);
    assert.equal(validateGroupDetails({ name: 'Launch team' }), '');
  });

  it('announces calls only through records protected by row level security', () => {
    const source = read('src/context/CallNotificationContext.jsx');
    assert.match(source, /'postgres_changes'/);
    assert.doesNotMatch(source, /'broadcast'/);
  });

  it('sends pushes only to people in the room', () => {
    const source = read('supabase/functions/send-push/index.ts');
    assert.match(source, /if \(!match\) return \[\];/);
    assert.equal(source.match(/getRoomRecipients\(roomId\)/g).length, 3);
    assert.doesNotMatch(source, /allowedRoles/);
  });
});
