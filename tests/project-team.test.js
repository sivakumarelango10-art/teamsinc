import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { chooseDepartments, EMPTY_TEAM, teamToSave } from '../src/utils/projectTeam.js';

const person = (id) => ({ id });
const departments = [
  { id: 'dev', members: ['ann', 'ben', 'me'].map(person) },
  { id: 'design', members: ['ben', 'cat'].map(person) }
];
const people = ['ann', 'ben', 'cat', 'dan'].map(person); // everyone but the owner

describe('Choosing a project team', () => {
  it('ticks everyone in the chosen departments, once each and without the owner', () => {
    const team = chooseDepartments(EMPTY_TEAM, ['dev', 'design'], departments, people);
    assert.deepEqual(teamToSave(team), { department_ids: ['dev', 'design'], member_ids: ['ann', 'ben', 'cat'] });
  });

  it('keeps somebody unticked when another department is added, and drops people who left the selection', () => {
    const dev = chooseDepartments(EMPTY_TEAM, ['dev'], departments, people);
    const both = chooseDepartments({ ...dev, departmentMemberIds: ['ann'] }, ['dev', 'design'], departments, people);
    assert.deepEqual(both.departmentMemberIds, ['ann', 'cat']);
    assert.deepEqual(chooseDepartments(both, ['design'], departments, people).departmentMemberIds, ['cat']);
  });

  it('saves only the way of choosing that is shown', () => {
    const team = { ...chooseDepartments(EMPTY_TEAM, ['dev'], departments, people), memberIds: ['dan'], mode: 'members' };
    assert.deepEqual(teamToSave(team), { department_ids: [], member_ids: ['dan'] });
  });
});
