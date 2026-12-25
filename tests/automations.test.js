import { describe, it, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTestDatabase } from './helpers/testDatabase.js';
import { startTestApi } from './helpers/testApi.js';
import { TRIGGER_SERVICES, TRIGGERS } from '../src/utils/workflowCatalog.js';
import { addDays, todayIn } from '../server/utils/workdays.js';
import { runAutomations } from '../server/services/workflowEngine.js';

const today = todayIn('Asia/Kolkata');
const notify = (people = ['ref:person'], text = '{{name}}') => ({ type: 'notify', config: { people, title: 'Note', text } });
const only = (field, operator, value) => ({ match: 'ALL', groups: [{ match: 'ALL', rules: [{ field, operator, value }] }] });

describe('Automations', () => {
  let t, api, founder, admin, lead, asha, ben, department, project;
  before(async () => {
    t = await useTestDatabase();
    api = await startTestApi();
    [founder, admin, lead, asha, ben] = await Promise.all([t.createUser('Boss', 'FOUNDER'), t.createUser('Ada', 'ADMIN'), t.createUser('Lead'), t.createUser('Asha'), t.createUser('Ben')]);
    department = (await t.query("INSERT INTO public.departments (name, manager_id) VALUES ('Backend', $1) RETURNING id", [lead.id])).rows[0].id;
    await t.query('INSERT INTO public.department_members (department_id, user_id) VALUES ($1, $2)', [department, asha.id]);
    project = (await t.query("INSERT INTO public.projects (name, owner_id, due_date) VALUES ('Orbit', $1, $2) RETURNING id", [founder.id, addDays(today, 20)])).rows[0].id;
  });
  beforeEach(() => t.query('DELETE FROM public.workflows; DELETE FROM public.workflow_events; DELETE FROM public.collaboration_notifications; DELETE FROM public.tasks;').catch(async () => { for (const table of ['workflows', 'workflow_events', 'collaboration_notifications', 'tasks']) await t.query(`DELETE FROM public.${table}`); }));
  after(() => api.close());
  const send = (user, method, path = '', body = undefined) => api.request(user, method, `/api/v1/automations${path}`, body);
  const switchOn = async (values, user = admin) => {
    const created = await send(user, 'POST', '', { name: 'Test automation', actions: [notify()], ...values });
    assert.equal(created.status, 201, created.body.error);
    const { status, body } = await send(user, 'PUT', `/${created.body.workflow.id}/status`, { status: 'ACTIVE' });
    assert.equal(status, 200, body.error);
    return body.workflow;
  };
  const addTask = async (values = {}) => {
    const task = { title: 'Fix login', status: 'TODO', priority: 'HIGH', assigned_to: asha.id, assigned_by: admin.id, deadline: addDays(today, 3), department_id: department, project_id: project, ...values };
    const names = Object.keys(task);
    return (await t.query(`INSERT INTO public.tasks (${names.join(', ')}) VALUES (${names.map((_, index) => `$${index + 1}`).join(', ')}) RETURNING id`, Object.values(task))).rows[0].id;
  };
  const told = async (user, type = 'WORKFLOW') => (await t.query('SELECT message FROM public.collaboration_notifications WHERE recipient_id = $1 AND type = $2 ORDER BY created_at', [user.id, type])).rows.map(({ message }) => message);
  const runs = async () => (await t.query('SELECT * FROM public.workflow_runs ORDER BY created_at, event_id')).rows;
  const wakeAll = () => t.query("UPDATE public.workflow_runs SET try_at = now(), steps = (SELECT COALESCE(jsonb_object_agg(key, CASE WHEN value ? 'until' THEN value || '{\"until\": \"2020-01-01T00:00:00Z\"}' ELSE value END), '{}') FROM jsonb_each(steps)) WHERE status IN ('QUEUED', 'WAITING') AND try_at <> 'infinity'");
  const steps = async (id) => (await t.query('SELECT kind, status, title, detail FROM public.workflow_run_steps WHERE run_id = $1 ORDER BY id', [id])).rows;

  it('shows an automation for everybody only to those who manage it', async () => {
    assert.equal((await send(asha, 'POST', '', { name: 'Mine', scope: 'WORKSPACE', trigger: 'TASK_CREATED', actions: [notify()] })).status, 403);
    const { id } = await switchOn({ trigger: 'TASK_CREATED' });
    assert.deepEqual((await send(asha, 'GET')).body.workflows, []);
    for (const [method, path, body] of [['GET', `/${id}`], ['PUT', `/${id}`, { name: 'Taken', trigger: 'TASK_CREATED', actions: [notify()] }], ['PUT', `/${id}/status`, { status: 'PAUSED' }], ['POST', `/${id}/copy`], ['POST', `/${id}/hook`], ['POST', `/${id}/versions/1/restore`], ['DELETE', `/${id}`]]) assert.equal((await send(asha, method, path, body)).status, 404, path);
    for (const table of ['workflows', 'workflow_runs', 'workflow_run_steps', 'workflow_events']) {
      assert.equal((await t.as(asha, `SELECT 1 FROM public.${table}`)).rows.length, 0, table);
      await assert.rejects(t.as(admin, `DELETE FROM public.${table}`), /permission denied/, 'only the server writes');
    }
  });

  it('runs from the start to the notification, once', async () => {
    await switchOn({ trigger: 'TASK_CREATED', conditions: only('priority', 'in', ['HIGH', 'URGENT']), actions: [notify(['ref:person', 'role:FOUNDER'], '{{name}} in {{project}}'), { type: 'notify_manager', config: { text: '{{person}} has {{name}}' } }] });
    await addTask();
    await addTask({ title: 'Small thing', priority: 'LOW' });
    await runAutomations();
    await runAutomations();
    assert.deepEqual([await told(asha), await told(founder), await told(lead)], [['Fix login in Orbit'], ['Fix login in Orbit'], ['Asha has Fix login']]);
    const [first, second] = await runs();
    assert.deepEqual([first.status, second.status], ['SUCCEEDED', 'SKIPPED']);
    assert.deepEqual((await steps(first.id)).map(({ kind, status }) => `${kind} ${status}`), ['TRIGGER DONE', 'BRANCH DONE', 'ACTION DONE', 'ACTION DONE', 'END DONE']);
    assert.match((await steps(second.id))[1].detail, /No: Priority is one of High or Urgent/);
    const shown = (await send(admin, 'GET', `/runs/${first.id}`)).body.run;
    assert.deepEqual([shown.subject, shown.steps.length], ['Fix login', 5]);
  });

  it('writes nothing down when no automation waits', async () => {
    await addTask();
    assert.equal((await t.query('SELECT 1 FROM public.workflow_events')).rows.length, 0);
  });

  it('works once when two servers run at the same time', async () => {
    await switchOn({ trigger: 'TASK_CREATED' });
    for (let index = 0; index < 5; index += 1) await addTask({ title: `Task ${index}` });
    await Promise.all([runAutomations(), runAutomations(), runAutomations()]);
    assert.equal((await told(asha)).length, 5);
  });

  it('does not start itself again, and a chain ends', async () => {
    await switchOn({ name: 'Creates more', trigger: 'TASK_CREATED', actions: [{ type: 'create_task', config: { title: 'Next to {{name}}', person: ben.id, days: 1, priority: 'LOW' } }] });
    await addTask();
    for (let round = 0; round < 4; round += 1) await runAutomations();
    assert.equal((await t.query('SELECT 1 FROM public.tasks')).rows.length, 2);
    const other = await switchOn({ name: 'Also creates', trigger: 'TASK_CREATED', actions: [{ type: 'create_task', config: { title: 'Echo', person: ben.id, days: 1, priority: 'LOW' } }] });
    await addTask();
    for (let round = 0; round < 6; round += 1) await runAutomations();
    assert.ok((await t.query('SELECT 1 FROM public.tasks')).rows.length <= 7, 'both start each other, but not without end');
    assert.ok((await runs()).every(({ chain }) => new Set(chain).size === chain.length && chain.length <= 3));
    assert.ok((await runs()).some(({ workflow_id: id }) => id === other.id));
  });

  it('runs with the rights its owner has now', async () => {
    const helper = await t.createUser('Helper', 'ADMIN');
    const { id } = await switchOn({ trigger: 'TASK_CREATED', actions: [{ type: 'set_task_status', config: { status: 'IN_PROGRESS' } }] }, helper);
    const task = await addTask();
    await runAutomations();
    assert.equal((await t.query('SELECT status FROM public.tasks WHERE id = $1', [task])).rows[0].status, 'IN_PROGRESS');
    await t.as(founder, "UPDATE public.profiles SET role = 'MEMBER' WHERE id = $1", [helper.id]);
    const second = await addTask();
    await runAutomations();
    assert.equal((await t.query('SELECT status FROM public.tasks WHERE id = $1', [second])).rows[0].status, 'TODO');
    const { workflow } = (await send(admin, 'GET', `/${id}`)).body;
    assert.deepEqual([workflow.status, /owner/.test(workflow.pausedReason)], ['PAUSED', true]);
    assert.equal((await send(admin, 'PUT', `/${id}/status`, { status: 'ACTIVE' })).body.workflow.owner.id, admin.id, 'somebody else takes it over');
  });

  it('makes whoever changes an automation its owner, so nobody borrows the rights of the Founder', async () => {
    const workflow = await switchOn({ trigger: 'TASK_CREATED' }, founder);
    const { body } = await send(admin, 'PUT', `/${workflow.id}`, { ...workflow, name: 'Changed by Ada' });
    assert.deepEqual([body.workflow.owner.id, body.workflow.hasChanges], [founder.id, true], 'a draft changes nothing that runs');
    await addTask();
    await runAutomations();
    assert.equal((await runs())[0].definition.name, 'Test automation');
    const published = (await send(admin, 'PUT', `/${workflow.id}/status`, { status: 'ACTIVE' })).body.workflow;
    assert.deepEqual([published.owner.id, published.version, published.hasChanges], [admin.id, 2, false]);
    const old = (await send(founder, 'POST', `/${workflow.id}/versions/1/restore`)).body.workflow;
    assert.deepEqual([old.name, old.hasChanges, old.versions.length, old.owner.id], ['Test automation', true, 2, admin.id]);
    assert.equal((await send(founder, 'PUT', `/${workflow.id}`, workflow)).status, 409, 'an old version does not overwrite a newer one');
  });

  it('waits for an approval that the owner cannot give', async () => {
    await switchOn({ trigger: 'TASK_CREATED', settings: { needsApproval: true } });
    const [approved, rejected] = [await addTask({ title: 'Yes' }), await addTask({ title: 'No' })];
    await runAutomations();
    assert.deepEqual((await runs()).map(({ status }) => status), ['WAITING', 'WAITING']);
    assert.equal((await told(asha)).length, 0);
    const decide = async (user, entity, decision) => {
      const { rows: [run] } = await t.query('SELECT steps->\'approval\'->>\'requestId\' AS request_id FROM public.workflow_runs WHERE entity_id = $1', [entity]);
      return api.request(user, 'POST', `/api/v1/requests/${run.request_id}/decision`, { decision, note: 'ok' });
    };
    assert.equal((await decide(admin, approved, 'APPROVE')).status, 403);
    assert.equal((await decide(founder, approved, 'APPROVE')).status, 200);
    assert.equal((await decide(founder, rejected, 'REJECT')).status, 200);
    await runAutomations();
    assert.deepEqual(await told(asha), ['Yes']);
    assert.deepEqual((await runs()).map(({ status }) => status), ['SUCCEEDED', 'CANCELLED']);
    assert.equal((await t.query("SELECT 1 FROM public.requests r JOIN public.request_categories c ON c.id = r.category_id WHERE c.kind = 'WORKFLOW'")).rows.length, 2, 'the runs after the approval ask no second time');
  });

  it('stops at an action that cannot work, keeps what is done, and continues there', async () => {
    const { id } = await switchOn({ trigger: 'TASK_CREATED', actions: [notify(), { type: 'send_message', config: { people: [ben.id], text: 'Hi' } }, notify(['ref:creator'], 'after')] });
    await t.as(founder, 'UPDATE public.profiles SET is_active = false WHERE id = $1', [ben.id]);
    await addTask();
    await runAutomations();
    let [run] = await runs();
    assert.equal(run.status, 'FAILED');
    assert.match(run.error, /Nobody with an active account/);
    assert.equal((await told(admin, 'WORKFLOW_PROBLEM')).length, 1);
    await t.as(founder, 'UPDATE public.profiles SET is_active = true WHERE id = $1', [ben.id]);
    assert.equal((await send(admin, 'POST', `/runs/${run.id}/repeat`)).status, 200);
    await runAutomations();
    [run] = await runs();
    assert.equal(run.status, 'SUCCEEDED');
    assert.equal((await told(asha)).length, 1, 'the first action did not run again');
    assert.equal((await t.query('SELECT content FROM public.direct_messages WHERE recipient_id = $1', [ben.id])).rows[0].content, 'Hi');
    assert.equal((await send(admin, 'POST', `/runs/${run.id}/repeat`)).status, 409);
    assert.equal((await send(admin, 'GET', `/runs?workflow=${id}`)).body.runs.length, 1);
  });

  it('tries again after a failure that passes, and pauses after five that do not', async () => {
    const saved = [process.env.RESEND_API_KEY, process.env.MAIL_FROM, globalThis.fetch];
    [process.env.RESEND_API_KEY, process.env.MAIL_FROM] = ['re_test', 'TeamSinc <team@example.com>'];
    let status = 503;
    const sent = [];
    globalThis.fetch = async (url, init) => { if (!String(url).startsWith('https://api.resend.com')) return saved[2](url, init); sent.push(init.headers['Idempotency-Key']); return Response.json({ message: 'no' }, { status }); };
    try {
      const { id } = await switchOn({ trigger: 'TASK_CREATED', actions: [{ type: 'send_email', config: { people: ['ref:person'], title: 'Hi', text: '{{name}}' } }], settings: { maxRetries: 1 } });
      await addTask();
      await runAutomations();
      let [run] = await runs();
      assert.equal(run.status, 'QUEUED');
      assert.ok(run.try_at > new Date());
      status = 200;
      await wakeAll();
      await runAutomations();
      [run] = await runs();
      assert.equal(run.status, 'SUCCEEDED');
      assert.equal(new Set(sent).size, 1, 'the same key, so it cannot go out twice');
      status = 401;
      for (let index = 0; index < 5; index += 1) await addTask({ title: `Mail ${index}` });
      await runAutomations();
      assert.equal((await send(admin, 'GET', `/${id}`)).body.workflow.status, 'PAUSED');
      assert.equal((await told(founder, 'WORKFLOW_PAUSED')).length, 1);
    } finally {
      ['RESEND_API_KEY', 'MAIL_FROM'].forEach((name, index) => (saved[index] === undefined ? delete process.env[name] : (process.env[name] = saved[index])));
      globalThis.fetch = saved[2];
    }
    assert.match((await send(admin, 'POST', '/try', { name: 'Mail', trigger: 'TASK_CREATED', actions: [{ type: 'send_email', config: { people: ['ref:person'], title: 'a', text: 'b' } }] })).body.result.problems[0], /Email is not set up/);
  });

  it('continues a run whose server stopped', async () => {
    await switchOn({ trigger: 'TASK_CREATED', actions: [notify(), notify(['ref:creator'], 'second')] });
    await addTask();
    await runAutomations({ budgetMs: 0 });
    await t.query("UPDATE public.workflow_events SET processed_at = NULL");
    await runAutomations();
    await t.query("UPDATE public.workflow_runs SET status = 'RUNNING', steps = steps - 's2', finished_at = NULL, locked_until = now() - interval '1 minute'");
    await t.query("DELETE FROM public.workflow_run_steps WHERE step = 's2'");
    await runAutomations();
    assert.equal((await told(asha)).length, 1);
    assert.equal((await told(admin)).length, 2);
    assert.equal((await runs())[0].status, 'SUCCEEDED');
  });

  it('keeps to its limit in an hour and says so once', async () => {
    await switchOn({ trigger: 'TASK_CREATED', settings: { hourlyLimit: 2 } });
    for (let index = 0; index < 5; index += 1) await addTask({ title: `Many ${index}` });
    await runAutomations();
    assert.equal((await told(asha)).length, 2);
    assert.equal((await told(admin, 'WORKFLOW_PROBLEM')).length, 1);
  });

  it('notices moments in time once, and only after it was switched on', async () => {
    const late = await addTask({ deadline: addDays(today, -1), title: 'Late' });
    const { id } = await switchOn({ trigger: 'TASK_OVERDUE' });
    await runAutomations();
    assert.equal((await told(asha)).length, 0, 'what was late before does not cause a flood');
    await t.query("UPDATE public.workflows SET activated_at = now() - interval '2 days' WHERE id = $1", [id]);
    await runAutomations();
    await runAutomations();
    assert.deepEqual(await told(asha), ['Late']);
    await t.query("UPDATE public.tasks SET status = 'COMPLETED' WHERE id = $1", [late]);

    const { id: weekly } = await switchOn({ name: 'Report', trigger: 'SCHEDULE', triggerConfig: { every: 'MONTH', day: 1, time: '00:00' }, actions: [{ type: 'create_report', config: { title: 'Until {{date}}', days: 7, people: [asha.id] } }] });
    await t.query("UPDATE public.workflows SET activated_at = now() - interval '2 days', trigger_config = jsonb_build_object('every', 'MONTH', 'day', extract(day FROM now() AT TIME ZONE 'Asia/Kolkata')::int, 'time', '00:00') WHERE id = $1", [weekly]);
    await runAutomations();
    await runAutomations();
    const { reports } = (await send(asha, 'GET', '/reports')).body;
    assert.equal(reports.length, 1);
    const { report } = (await send(asha, 'GET', `/reports/${reports[0].id}`)).body;
    assert.match(report.body, /Completed in this time: 1/);
    assert.equal((await send(ben, 'GET', `/reports/${reports[0].id}`)).status, 404, 'a report is for the people it was sent to');
  });

  it('hears about every kind of event', async () => {
    const wait = async (trigger) => { await t.query('DELETE FROM public.workflows'); await switchOn({ name: trigger, trigger, triggerConfig: trigger === 'PROJECT_DUE_SOON' ? { days: 5 } : {}, actions: [notify(['role:FOUNDER'], '{{name}}')] }); await t.query("UPDATE public.workflows SET activated_at = now() - interval '2 days'"); };
    const id = async (sql, params) => (await t.query(sql, params)).rows[0].id;
    const newcomer = await t.createUser('Nia');
    const meeting = await id("INSERT INTO public.meetings (title, start_time, end_time, created_by) VALUES ('Sync', now() - interval '2 hours', now() - interval '1 hour', $1) RETURNING id", [admin.id]);
    const task = await addTask();
    const other = await id("INSERT INTO public.projects (name, owner_id, due_date, status) VALUES ('Comet', $1, $2, 'ACTIVE') RETURNING id", [founder.id, addDays(today, 5)]);
    const milestone = await id("INSERT INTO public.project_milestones (project_id, title, created_by) VALUES ($1, 'Beta', $2) RETURNING id", [other, founder.id]);
    const category = await id("SELECT id FROM public.request_categories WHERE key = 'other'");
    const request = (title) => id('INSERT INTO public.requests (category_id, requester_id, title, due_at) VALUES ($1, $2, $3, now() - interval \'1 hour\') RETURNING id', [category, asha.id, title]);
    const pending = await request('Laptop');
    const goal = await id("INSERT INTO public.goals (level, title, owner_id, created_by, starts_on, target_on) VALUES ('ORGANIZATION', 'Grow', $1, $1, $2, $3) RETURNING id", [founder.id, today, addDays(today, 30)]);
    const result = await id("INSERT INTO public.key_results (goal_id, title, kind, target_value) VALUES ($1, 'Users', 'NUMERIC', 10) RETURNING id", [goal]);
    const space = await id("INSERT INTO public.kb_spaces (name, access, created_by) VALUES ('Guides', 'WORKSPACE', $1) RETURNING id", [founder.id]);
    const change = (sql, ...params) => () => t.query(sql, params);
    const expense = await id("INSERT INTO public.expenses (profile_id, category_id, title, amount, currency, spent_on) SELECT $1, id, 'Train', 100, 'INR', $2 FROM public.expense_categories LIMIT 1 RETURNING id", [asha.id, today]);
    const setExpense = (status, more = '') => change(`UPDATE public.expenses SET status = $2, submitted_at = now()${more} WHERE id = $1`, expense, status);
    const CAUSES = {
      EXPENSE_SUBMITTED: setExpense('SUBMITTED'), EXPENSE_APPROVED: setExpense('REIMBURSEMENT_PENDING'), EXPENSE_REIMBURSED: setExpense('REIMBURSED', ', reimbursed_on = now()'), EXPENSE_REJECTED: setExpense('REJECTED', ', reimbursed_on = NULL'),
      TASK_CREATED: () => addTask(), TASK_ASSIGNED: change('UPDATE public.tasks SET assigned_to = $2 WHERE id = $1', task, ben.id), TASK_UNASSIGNED: change('UPDATE public.tasks SET assigned_to = $2 WHERE id = $1', task, asha.id), TASK_UPDATED: change("UPDATE public.tasks SET title = 'New title' WHERE id = $1", task),
      TASK_STATUS_CHANGED: change("UPDATE public.tasks SET status = 'IN_PROGRESS' WHERE id = $1", task), TASK_COMPLETED: change("UPDATE public.tasks SET status = 'COMPLETED' WHERE id = $1", task), TASK_OVERDUE: () => addTask({ deadline: addDays(today, -1) }),
      PROJECT_CREATED: change("INSERT INTO public.projects (name, owner_id) VALUES ('Nova', $1)", founder.id), PROJECT_DUE_SOON: async () => {}, PROJECT_AT_RISK: async () => { await runAutomations(); assert.equal((await runs()).length, 0, 'the first look only remembers'); await addTask({ project_id: other, deadline: addDays(today, -3), title: 'Late here' }); await addTask({ project_id: other, deadline: addDays(today, -3), title: 'Late too' }); }, PROJECT_STATUS_CHANGED: change("UPDATE public.projects SET status = 'ON_HOLD' WHERE id = $1", other), PROJECT_OVERDUE: change('UPDATE public.projects SET due_date = $2 WHERE id = $1', other, addDays(today, -1)),
      MILESTONE_COMPLETED: change("UPDATE public.project_milestones SET status = 'COMPLETED' WHERE id = $1", milestone), PROJECT_MEMBER_ADDED: change('INSERT INTO public.project_members (project_id, user_id) VALUES ($1, $2)', other, asha.id), PERSON_PROJECT: change('INSERT INTO public.project_members (project_id, user_id) VALUES ($1, $2)', other, ben.id),
      PERSON_JOINED: () => t.as(founder, 'UPDATE public.profiles SET is_active = true WHERE id = $1', [newcomer.id]), PERSON_INACTIVE: () => t.as(founder, 'UPDATE public.profiles SET is_active = false WHERE id = $1', [newcomer.id]), PERSON_DEPARTMENT: change('INSERT INTO public.department_members (department_id, user_id) VALUES ($1, $2)', department, ben.id),
      MEETING_SCHEDULED: change("INSERT INTO public.meetings (title, start_time, end_time, created_by) VALUES ('Next', now() + interval '1 day', now() + interval '2 days', $1)", admin.id), MEETING_STARTED: async () => {}, MEETING_ENDED: async () => {}, MEETING_CANCELLED: change("UPDATE public.meetings SET status = 'CANCELLED' WHERE id = $1", meeting),
      ATTENDANCE_CLOSED: async () => { const session = await id("INSERT INTO public.meeting_attendance_sessions (meeting_id, started_by, verified_at, expires_at) VALUES ($1, $2, now(), now() + interval '5 minutes') RETURNING id", [meeting, admin.id]); await t.query("UPDATE public.meeting_attendance_sessions SET status = 'CLOSED', closed_at = now() WHERE id = $1", [session]); },
      REQUEST_SUBMITTED: () => request('Chair'), REQUEST_OVERDUE: async () => {}, REQUEST_APPROVED: change("UPDATE public.requests SET status = 'APPROVED' WHERE id = $1", pending), REQUEST_REJECTED: change("UPDATE public.requests SET status = 'REJECTED' WHERE id = $1", pending),
      BUG_CREATED: change("INSERT INTO public.bug_reports (title, description, reported_by) VALUES ('Broken', 'It is broken', $1)", asha.id), INCIDENT_CREATED: change("INSERT INTO public.incidents (title, type, severity) VALUES ('Down', 'AVAILABILITY', 'P1')"),
      ARTICLE_PUBLISHED: change("INSERT INTO public.kb_articles (space_id, title, version, published_at) VALUES ($1, 'How to', 1, now())", space),
      LEAVE_SUBMITTED: change("INSERT INTO public.leaves (profile_id, category_id, starts_on, ends_on, days, basis) SELECT $1, id, $2, $2, 1, '{}' FROM public.leave_categories LIMIT 1", asha.id, addDays(today, 20)),
      TIMESHEET_SUBMITTED: change("INSERT INTO public.timesheets (profile_id, week_start, seconds) VALUES ($1, date_trunc('week', now())::date, 3600)", asha.id), GOAL_PROGRESS: change("INSERT INTO public.key_result_updates (key_result_id, goal_id, before_text, after_text, goal_progress) VALUES ($1, $2, '0', '5', 50)", result, goal)
    };
    assert.deepEqual(Object.keys(TRIGGERS).filter((key) => !CAUSES[key]), ['SCHEDULE', 'WEBHOOK', ...Object.keys(TRIGGER_SERVICES)], 'every start is tested, the last ones in integrations.test.js');
    await t.as(founder, 'UPDATE public.profiles SET is_active = false WHERE id = $1', [newcomer.id]);
    for (const trigger of Object.keys(CAUSES)) {
      if (['MEETING_STARTED', 'MEETING_ENDED'].includes(trigger)) await t.query("UPDATE public.meetings SET status = 'SCHEDULED' WHERE id = $1", [meeting]);
      await wait(trigger);
      await CAUSES[trigger]();
      await runAutomations();
      const found = await runs();
      assert.ok(found.length > 0 && found.every(({ status }) => status === 'SUCCEEDED'), `${trigger}: ${found.map(({ status, error }) => `${status} ${error}`).join(', ') || 'no run'}`);
    }
  });

  it('does everything it offers', async () => {
    const group = (await t.query("INSERT INTO public.chat_groups (name, created_by) VALUES ('Team', $1) RETURNING id", [admin.id])).rows[0].id;
    await t.query('INSERT INTO public.chat_group_members (group_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [group, admin.id]);
    const goal = (await api.request(admin, 'POST', '/api/v1/goals', { level: 'ORGANIZATION', title: 'More users', startsOn: today, targetOn: addDays(today, 60) })).body.goal;
    const result = (await api.request(admin, 'POST', `/api/v1/goals/${goal.id}/results`, { title: 'Users', kind: 'NUMERIC', start: 0, target: 100 })).body.goal.results[0];
    await switchOn({
      trigger: 'TASK_CREATED', conditions: only('title', 'is', 'Everything'), actions: [
        { type: 'send_group_message', config: { groupId: group, text: 'Look at {{name}}' } }, { type: 'assign_task', config: { person: ben.id } }, { type: 'create_checklist', config: { title: 'Steps for {{name}}', items: ['One', 'Two'], person: 'ref:person', days: 2 } },
        { type: 'create_project', config: { title: 'Project for {{name}}', people: [ben.id], days: 10 } }, { type: 'add_project_member', config: { person: ben.id } }, { type: 'create_meeting', config: { title: 'Talk', people: [ben.id], days: 1, time: '10:00', minutes: 30, link: 'https://meet.google.com/abc-defg-hij' } },
        { type: 'create_request', config: { title: 'Budget for {{name}}', text: 'Please decide' } }, { type: 'create_incident', config: { title: 'Trouble with {{name}}', type: 'OTHER', severity: 'P3' } }, { type: 'update_goal', config: { goalResult: `${goal.id}:${result.id}`, add: 5 } }
      ]
    });
    await addTask({ title: 'Everything' });
    await runAutomations();
    const [run] = await runs();
    assert.equal(run.status, 'SUCCEEDED', run.error);
    const one = async (sql, params) => (await t.query(sql, params)).rows[0];
    assert.equal((await one('SELECT content FROM public.messages WHERE group_id = $1', [group])).content, 'Look at Everything');
    assert.equal((await one("SELECT assigned_to FROM public.tasks WHERE title = 'Everything'")).assigned_to, ben.id);
    const list = await one("SELECT description, assigned_to FROM public.tasks WHERE title = 'Steps for Everything'");
    assert.deepEqual([list.description, list.assigned_to], ['- One\n- Two', ben.id], 'it uses the new person of the task');
    assert.ok(await one("SELECT 1 FROM public.projects WHERE name = 'Project for Everything'"));
    assert.ok(await one("SELECT 1 FROM public.meetings WHERE title = 'Talk' AND start_time AT TIME ZONE 'Asia/Kolkata' = $1::date + time '10:00'", [addDays(today, 1)]));
    assert.equal((await one("SELECT requester_id FROM public.requests WHERE title = 'Budget for Everything'")).requester_id, admin.id);
    assert.ok(await one("SELECT 1 FROM public.incidents WHERE title = 'Trouble with Everything'"));
    assert.equal(Number((await one('SELECT current_value FROM public.key_results WHERE id = $1', [result.id])).current_value), 5);
  });

  it('shows what would happen without doing it', async () => {
    await addTask();
    const { result } = (await send(admin, 'POST', '/try', { name: 'Trial', trigger: 'TASK_COMPLETED', conditions: only('status', 'is', 'COMPLETED'), actions: [notify()], otherwise: [notify(['ref:person'], '{{name}} is not done')] })).body;
    assert.deepEqual([result.subject, result.steps.map(({ way }) => way), result.steps[1].text], ['Fix login', ['else', 'then'], 'Fix login is not done']);
    assert.equal((await told(asha)).length, 0);
    await t.query("INSERT INTO public.expenses (profile_id, category_id, title, amount, currency, spent_on) SELECT $1, id, 'Train to Pune', 100, 'INR', $2 FROM public.expense_categories LIMIT 1", [admin.id, today]);
    const expense = (await send(admin, 'POST', '/try', { name: 'Costs', trigger: 'EXPENSE_SUBMITTED', actions: [notify(['ref:person'], '{{name}}')] })).body.result;
    assert.equal(expense.subject, 'Train to Pune', 'an expense can be tried out like every other start');
    const draft = (await send(admin, 'POST', '', { name: 'Not finished', trigger: 'TASK_CREATED', actions: [{ type: 'notify', config: {} }] })).body.workflow;
    assert.equal((await send(admin, 'PUT', `/${draft.id}/status`, { status: 'ACTIVE' })).status, 400, 'a draft with gaps cannot be switched on');
    const copy = (await send(admin, 'POST', `/${draft.id}/copy`)).body.workflow;
    assert.deepEqual([copy.name, copy.status], ['Not finished (copy)', 'DRAFT']);
    assert.equal((await send(admin, 'DELETE', `/${copy.id}`)).status, 200);
  });
});
