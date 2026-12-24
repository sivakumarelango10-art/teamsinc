import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ACTIONS, entityOf, FIELDS, PEOPLE_OF, TEMPLATES, TRIGGERS, WORDS_OF } from '../src/utils/workflowCatalog.js';
import { nextStarts, startsBetween } from '../src/utils/schedule.js';
import { addStep, canConnect, connect, disconnect, inOrder, removeStep, whatIsNext } from '../src/utils/workflowGraph.js';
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
    for (const template of TEMPLATES) assert.deepEqual(checkWorkflow(template).problems, { 'bug-assignment': ['Action 1: "Who does it" is missing.'], 'critical-bug': ['Action 1: "Who does it" is missing.'], 'my-requests': ['Action 1: "Group" is missing.'], 'github-failure': ['"Repository" is missing. Write it as owner/name.'] }[template.key] || [], template.key);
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
    assert.deepEqual(Object.keys(workflow).sort(), ['description', 'name', 'settings', 'start', 'steps', 'trigger', 'triggerConfig']);
    assert.deepEqual(Object.keys(workflow.steps[0].config).sort(), Object.keys(ACTIONS.notify.fields).sort());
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

  const act = (id, next = {}, text = 'x') => ({ id, kind: 'ACTION', ...notify, config: { ...notify.config, text }, next });
  const branch = (id, next) => ({ id, kind: 'BRANCH', ways: [{ id: 'yes', name: 'Yes', conditions: rules({ field: 'priority', operator: 'is', value: 'HIGH' }) }], next });
  it('refuses steps that lead back, hang loose or use what is not there yet', () => {
    const graph = (start, ...steps) => problems({ actions: undefined, start, steps }).join('\n');
    assert.equal(graph(['a'], act('a', { then: ['b'] }), act('b')), '');
    assert.match(graph(['a'], act('a', { then: ['b'] }), act('b', { then: ['a'] })), /lead back/);
    assert.match(graph(['a'], act('a', { then: ['a'] })), /lead back/);
    assert.match(graph(['a'], act('a'), act('b')), /not connected/);
    assert.match(graph(['a'], act('a', {}, '{{b.text}}'), act('b')), /not known at this point/);
    assert.match(graph(['a'], branch('a', {})), /at least one action/);
    assert.match(graph(['a'], { ...act('a'), id: '__proto__' }), /not valid/);
    assert.match(graph(['a'], { id: 'a', kind: 'DELAY', config: { amount: 1, unit: 'MINUTES' }, next: { then: ['b'] } }, act('b')), /wait 5 to/);
    const ai = { id: 'a', kind: 'ACTION', type: 'ask_ai', config: { task: 'Short', text: '{{name}}' }, next: { then: ['b'] } };
    assert.equal(graph(['a'], ai, act('b', {}, '{{a.text}}')), '');
    assert.equal(problems({ trigger: 'WEBHOOK', actions: [{ type: 'notify', config: { people: ['me'], title: 'a', text: '{{data.order.id}}' } }] }).length, 0);
    assert.match(problems({ actions: [{ type: 'notify', config: { people: ['me'], title: 'a', text: '{{data.order.id}}' } }] }).join(), /not known/);
  });
  it('finds what comes next on every way', () => {
    const flow = { start: ['q', 'z'], steps: [branch('q', { yes: ['a'], else: ['b'] }), act('a', { then: ['c'] }), act('b', { then: ['c'] }), act('c'), act('z', { failed: ['f'] }), act('f')] };
    assert.deepEqual(whatIsNext(flow, {}).ready, ['q', 'z']);
    const chosen = { q: { state: 'DONE', way: 'yes' }, z: { state: 'DONE', way: 'then' } };
    assert.deepEqual(whatIsNext(flow, chosen), { ready: ['a'], skipped: ['b', 'f'], waiting: [] });
    assert.deepEqual(whatIsNext(flow, { ...chosen, a: { state: 'WAITING' } }), { ready: [], skipped: ['b', 'f'], waiting: ['a'] });
    assert.deepEqual(whatIsNext(flow, { ...chosen, a: { state: 'DONE', way: 'then' } }).ready, ['c'], 'the way not taken holds nobody up');
    assert.deepEqual(whatIsNext(flow, { q: { state: 'DONE', way: 'else' }, z: { state: 'DONE', way: 'failed' } }).ready, ['b', 'f']);
    assert.equal(inOrder(flow).length, 6);
  });
  it('keeps to the clock on the wall when clocks change', () => {
    const berlin = { every: 'EVERYDAY', time: '02:30', timeZone: 'Europe/Berlin' };
    const starts = (config, from, to) => startsBetween(config, 'Asia/Kolkata', new Date(from), new Date(to)).map((at) => at.toISOString());
    assert.deepEqual(starts(berlin, '2026-03-28T00:00:00Z', '2026-03-31T00:00:00Z'), ['2026-03-28T01:30:00.000Z', '2026-03-29T01:30:00.000Z', '2026-03-30T00:30:00.000Z'], '02:30 does not exist on the 29th, so it is 03:30');
    assert.deepEqual(starts(berlin, '2026-10-24T12:00:00Z', '2026-10-26T12:00:00Z'), ['2026-10-25T00:30:00.000Z', '2026-10-26T01:30:00.000Z'], '02:30 comes twice on the 25th and counts once');
    assert.deepEqual(starts({ every: 'WEEK', weekdays: [1, 5], time: '09:00' }, '2026-12-20T00:00:00Z', '2026-12-28T12:00:00Z'), ['2026-12-21T03:30:00.000Z', '2026-12-25T03:30:00.000Z', '2026-12-28T03:30:00.000Z']);
    assert.equal(starts({ every: 'HOUR', hours: 6 }, '2026-12-20T00:00:00Z', '2026-12-21T00:00:00Z').length, 4);
    assert.deepEqual(nextStarts({ every: 'ONCE', date: '2027-02-01', time: '10:00' }, 'Asia/Kolkata', new Date('2026-12-25T00:00:00Z')).map((at) => at.toISOString()), ['2027-02-01T04:30:00.000Z']);
    assert.equal(nextStarts({ every: 'MONTH', day: 28, time: '10:00' }, 'Asia/Kolkata', new Date('2026-12-25T00:00:00Z')).length, 3);
  });
  it('changes the steps without breaking the ways', () => {
    let flow = { start: [], steps: [] };
    const add = (step, after) => { const made = addStep(flow, step, after); flow = made.workflow; return made.id; };
    const [a, q] = [add(act('x'), { from: 'start', way: 'start' }), add({ ...branch('x'), next: {} }, { from: 's1', way: 'then' })];
    const [yes, no] = [add(act('x'), { from: q, way: 'yes' }), add(act('x'), { from: q, way: 'else' })];
    assert.deepEqual([flow.start, flow.steps.map(({ id }) => id)], [[a], ['s1', 's2', 's3', 's4']]);
    assert.ok(flow.steps.every((one, i) => flow.steps.every((two, j) => i === j || Math.abs(one.x - two.x) >= 270 || Math.abs(one.y - two.y) >= 120)), 'no step covers another');
    assert.equal(canConnect(flow, { from: yes, way: 'then', to: a }), false, 'nothing leads back');
    assert.equal(canConnect(flow, { from: 'start', way: 'start', to: a }), false, 'not twice');
    flow = connect(flow, { from: yes, way: 'then', to: no });
    assert.deepEqual(flow.steps[2].next.then, [no]);
    assert.deepEqual(disconnect(flow, { from: yes, way: 'then', to: no }).steps[2].next.then, []);
    flow = removeStep(flow, yes);
    assert.deepEqual([flow.steps.map(({ id }) => id), flow.steps[1].next], [['s1', 's2', 's4'], { yes: [no], else: [no] }], 'what followed takes its place');
    assert.equal(add(act('x')), 's5');
    assert.deepEqual(removeStep(flow, a).start, [q]);
  });
});
