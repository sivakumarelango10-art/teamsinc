import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ACTIONS, entityOf, FIELDS, PEOPLE_OF, TEMPLATES, TRIGGERS, WORDS_OF } from '../src/utils/workflowCatalog.js';
import { checkWorkflow, describeWorkflow, evaluateConditions, fillWords, fitsRule } from '../src/utils/workflowRules.js';

const ID = '11111111-1111-4111-8111-111111111111';
const notify = { type: 'notify', config: { people: ['ref:person'], title: 'Late', text: '{{name}}' } };
const base = { name: 'Late tasks', trigger: 'TASK_OVERDUE', actions: [notify] };
const problems = (values) => checkWorkflow({ ...base, ...values }).problems;
const rules = (...list) => ({ match: 'ALL', groups: [{ match: 'ALL', rules: list }] });

describe('Rules of an automation', () => {
  it('knows fields, people and words for every start', () => {
    for (const trigger of Object.keys(TRIGGERS)) for (const list of [FIELDS, PEOPLE_OF, WORDS_OF]) assert.ok(list[entityOf(trigger)], trigger);
  });
  it('has templates that work, apart from what only the person can choose', () => {
    for (const template of TEMPLATES) assert.deepEqual(checkWorkflow(template).problems, template.key === 'bug-assignment' ? ['Action 1: "Who does it" is missing.'] : [], template.key);
  });
  it('refuses what does not fit the start', () => {
    assert.deepEqual(problems({}), []);
    for (const [values, message] of [
      [{ trigger: 'DROP TABLE' }, /Choose when/], [{ name: 'x' }, /name/], [{ actions: [] }, /at least one action/], [{ actions: [{ type: 'run_sql', config: { sql: 'x' } }] }, /choose what to do/],
      [{ conditions: rules({ field: 'constructor', operator: 'is', value: 'x' }) }, /does not have/], [{ conditions: rules({ field: 'priority', operator: 'gt', value: 'HIGH' }) }, /how to compare/], [{ conditions: rules({ field: 'priority', operator: 'is', value: 'Critical' }) }, /choose a value/], [{ conditions: rules({ field: 'daysLeft', operator: 'lt', value: '1; DROP' }) }, /choose a value/],
      [{ trigger: 'SCHEDULE', triggerConfig: { every: 'WEEK', time: '09:00' }, actions: [{ type: 'notify', config: { people: ['role:ADMIN'], title: 'a', text: 'b' } }] }, /day of the week/], [{ trigger: 'SCHEDULE', triggerConfig: { every: 'DAY', time: '09:00' } }, /To/], [{ trigger: 'BUG_CREATED', actions: [{ type: 'set_task_status', config: { status: 'COMPLETED' } }] }, /needs a start with a task/],
      [{ actions: [{ ...notify, config: { ...notify.config, text: '{{password}}' } }] }, /{{password}}/], [{ settings: { hourlyLimit: 100000 } }, /limit/], [{ actions: [{ type: 'create_meeting', config: { title: 'a', people: [ID], days: 1, time: '10:00', minutes: 30, link: 'javascript:alert(1)' } }] }, /not valid/]
    ]) assert.match(problems(values).join('\n'), message, JSON.stringify(values));
  });
  it('drops everything it does not know', () => {
    const { workflow } = checkWorkflow({ ...base, owner_id: ID, actions: [{ ...notify, config: { ...notify.config, sql: 'x' } }], settings: { asRoot: true } });
    assert.deepEqual(Object.keys(workflow).sort(), ['actions', 'conditions', 'description', 'name', 'settings', 'trigger', 'triggerConfig']);
    assert.deepEqual(Object.keys(workflow.actions[0].config).sort(), Object.keys(ACTIONS.notify.fields).sort());
    assert.equal(workflow.settings.asRoot, undefined);
  });
  it('combines conditions with and and or', () => {
    const facts = { priority: 'HIGH', daysLeft: -2, department: [ID] };
    const rule = (field, operator, value) => ({ field, operator, value });
    const group = (match, ...list) => ({ match, rules: list });
    const [yes, no] = [rule('priority', 'is', 'HIGH'), rule('daysLeft', 'gt', 0)];
    const passes = (match, ...groups) => evaluateConditions({ match, groups }, facts).passed;
    assert.equal(passes('ALL'), true);
    assert.equal(passes('ALL', group('ALL', yes, no)), false);
    assert.equal(passes('ALL', group('ANY', yes, no), group('ALL', rule('department', 'is', ID))), true);
    assert.equal(passes('ANY', group('ALL', no), group('ALL', yes)), true);
  });
  it('treats something unknown as not fitting', () => {
    assert.equal(fitsRule({ operator: 'lt', value: 50 }, null), false, 'no attendance is not a low attendance');
    assert.equal(fitsRule({ operator: 'is_not', value: 'HIGH' }, undefined), true);
    assert.equal(fitsRule({ operator: 'empty' }, []), true);
    assert.equal(fitsRule({ operator: 'contains', value: 'LOGIN' }, 'Fix login'), true);
  });
  it('fills words once and explains itself', () => {
    assert.equal(fillWords('{{name}} of {{ person }}', { name: '{{person}}', person: 'Asha' }), '{{person}} of Asha');
    assert.equal(fillWords('Due {{deadline}}', {}), 'Due (not set)');
    assert.equal(describeWorkflow(checkWorkflow({ ...base, conditions: rules({ field: 'department', operator: 'is', value: ID }) }).workflow, { [ID]: 'Backend' }), 'When: A task becomes overdue.\nOnly if: Department is Backend.\nThen: Send a notification to the assigned person "Late".');
  });
});
