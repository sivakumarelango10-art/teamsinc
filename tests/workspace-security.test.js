/** What must hold for every address and every table, so that a new one cannot be forgotten. */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startTestApi } from './helpers/testApi.js';
import { createTestDatabase, useTestDatabase } from './helpers/testDatabase.js';

const WITHOUT_SESSION = ['/api/v1/jobs']; // called by the database, with its own secret (requests.test.js)

/** Every address of the API as [method, path], read from the routers that app.js mounts. */
async function listRoutes() {
  const source = fs.readFileSync(new URL('../server/app.js', import.meta.url), 'utf8');
  const routes = [];
  for (const [, base, name] of source.matchAll(/app\.use\('(\/api\/v1\/[\w-]+)', (\w+)\)/g)) {
    const [, file] = new RegExp(`import ${name} from '\\./(.+?)'`).exec(source);
    const router = (await import(`../server/${file}`)).default;
    for (const { route } of router.stack) {
      if (!route) continue;
      for (const method of Object.keys(route.methods)) for (const path of [route.path].flat()) routes.push([method.toUpperCase(), base, (base + path).replace(/:\w+/g, crypto.randomUUID()).replace(/\/$/, '')]);
    }
  }
  return routes;
}

describe('Every address of the API', () => {
  let t, api, routes, founder, former;
  before(async () => {
    t = await useTestDatabase();
    api = await startTestApi();
    [founder, former] = [await t.createUser('Fay', 'FOUNDER'), await t.createUser('Former', 'ADMIN')];
    await t.as(founder, 'UPDATE public.profiles SET is_active = false WHERE id = $1', [former.id]);
    routes = (await listRoutes()).filter(([, base]) => !WITHOUT_SESSION.includes(base));
  });
  after(() => api.close());

  it('refuses people who are not signed in, and accounts that were deactivated', async () => {
    assert.ok(routes.length > 150, `only ${routes.length} addresses were found`);
    const open = [];
    for (const [method, , path] of routes) {
      const body = method === 'GET' ? undefined : {};
      const answers = [(await api.request(null, method, path, body)).status, (await api.request(former, method, path, body)).status];
      // The bug webhook takes a secret instead of a session and answers 401 or 503 without one.
      // The address that starts an automation is the secret itself: a wrong one does not exist.
      if (path.startsWith('/api/v1/hooks/')) { assert.deepEqual(answers, [404, 404]); continue; }
      if (answers.some((status) => ![401, 403, 503].includes(status))) open.push([method, path, ...answers]);
    }
    assert.deepEqual(open, []);
  });

  it('answers nonsense with a message and never fails', async () => {
    const NONSENSE = ['-1', 'abc', "' OR 1=1 --", '[]', '2026-99-99', '\u0000', '99999999999999999999'];
    const NAMES = ['limit', 'from', 'to', 'week', 'month', 'day', 'person', 'department', 'departmentId', 'project', 'box', 'kind', 'status', 'q', 'search', 'space', 'folder', 'tag', 'category', 'before', 'year', 'unit', 'count', 'who', 'type', 'severity', 'sheet', 'start', 'end', 'page', 'timezone', 'sort'];
    const member = await t.createUser('Mia');
    const failed = [];
    for (const user of [founder, member]) {
      for (const [method, base, path] of routes) {
        if (['/api/v1/ai', '/api/v1/tickets', '/api/v1/calls'].includes(base) || path === '/api/v1/insights/briefing') continue; // these ask other services
        const inputs = method === 'GET' ? [...NONSENSE.map((value) => [`${path}?${new URLSearchParams(NAMES.map((name) => [name, value]))}`]), [`${path}?limit=-1`], [`${path}?limit=abc`]] : [[path, {}], [path, []], [path, Object.fromEntries([...NAMES, 'title', 'name', 'items', 'values', 'personIds', 'message'].map((name, index) => [name, [null, {}, [1], 'x', -5, true][index % 6]]))]];
        for (const [address, body] of inputs) {
          const { status, body: { error } } = await api.request(user, method, address, body);
          if (status >= 500) failed.push([user.role, method, path.replace(/[0-9a-f-]{36}/g, ':id'), status, error]);
        }
      }
    }
    assert.deepEqual([...new Set(failed.map((entry) => entry.join(' ')))], []);
  });

  it('refuses a session that belongs to nobody here', async () => {
    assert.ok([401, 403].includes((await api.request({ auth_user_id: crypto.randomUUID() }, 'GET', '/api/v1/requests')).status));
  });
});

describe('Every table and function', () => {
  let t;
  before(async () => { t = await createTestDatabase(); });
  after(() => t.close());
  const names = async (sql) => (await t.query(sql)).rows.map(({ name }) => name);

  it('shows nothing to visitors', async () => {
    const tables = await names("SELECT quote_ident(relname) AS name FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'v')");
    await t.createUser('Fay', 'FOUNDER');
    const seen = [];
    await t.query('BEGIN');
    for (const name of tables) {
      await t.query('SAVEPOINT s');
      await t.query('SET LOCAL ROLE anon');
      try { if ((await t.query(`SELECT 1 FROM public.${name} LIMIT 1`)).rows.length) seen.push(name); } catch (err) { assert.match(err.message, /permission denied/, name); }
      await t.query('ROLLBACK TO s');
    }
    await t.query('ROLLBACK');
    assert.deepEqual(seen, []);
  });

  it('lets the browser write only where the pages have always written themselves', async () => {
    const MODULES = "'^(request|leave|holiday|time_|timesheet|capacity|kb_|goal|key_result|meeting_(workspaces|notes|action|item)|incident|recognition|survey|workflow|workspace_|integration|mcp_|journey|asset|client|skill|person_skills|certificate|learning_|expense|project_budgets)'";
    assert.deepEqual(await names(`SELECT c.relname || ' ' || p AS name FROM pg_class c, unnest(ARRAY['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) p
      WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND c.relname ~ ${MODULES} AND has_table_privilege('authenticated', c.oid, p)
        AND (p = 'TRUNCATE' OR EXISTS (SELECT 1 FROM pg_policy y WHERE y.polrelid = c.oid AND y.polpermissive AND y.polcmd IN ('*', CASE p WHEN 'INSERT' THEN 'a' WHEN 'UPDATE' THEN 'w' ELSE 'd' END)))`), []);
  });

  it('gives functions with raised rights a fixed search path, and none of them to visitors', async () => {
    assert.deepEqual(await names(`SELECT p.oid::regprocedure::text AS name FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname IN ('public', 'private') AND p.prosecdef AND NOT COALESCE(p.proconfig::text LIKE '%search_path=%', false)`), []);
    assert.deepEqual(await names(`SELECT p.oid::regprocedure::text AS name FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'private' AND p.prosecdef AND has_function_privilege('anon', p.oid, 'EXECUTE') AND has_schema_privilege('anon', 'private', 'USAGE')`), []);
  });
});

describe('Tasks of a project', () => {
  it('are open to the same people as the project itself', async () => {
    const t = await createTestDatabase();
    const people = [await t.createUser('Fay', 'FOUNDER'), await t.createUser('Ada', 'ADMIN'), await t.createUser('Lee', 'FOUNDING_ADVISOR'), await t.createUser('Owner'), await t.createUser('Helper'), await t.createUser('Stranger')];
    const [, admin, , owner, helper] = people;
    const project = async (name) => (await t.query('INSERT INTO public.projects (name, owner_id) VALUES ($1, $2) RETURNING id', [name, owner.id])).rows[0].id;
    const ids = [await project('With helper'), await project('Alone')];
    await t.query("INSERT INTO public.project_members (project_id, user_id, member_role) VALUES ($1, $2, 'CONTRIBUTOR')", [ids[0], helper.id]);
    for (const id of ids) await t.query("INSERT INTO public.tasks (title, status, priority, deadline, assigned_to, assigned_by, project_id) VALUES ('Work', 'TODO', 'LOW', '2099-01-01', $1, $1, $2)", [admin.id, id]);
    const seen = [];
    for (const person of people) seen.push((await t.as(person, 'SELECT count(*)::int AS n FROM public.tasks')).rows[0].n);
    assert.deepEqual(seen, [2, 2, 2, 2, 1, 0]);
    await t.as(people[0], 'UPDATE public.profiles SET is_active = false WHERE id = $1', [helper.id]);
    assert.equal((await t.as(helper, 'SELECT count(*)::int AS n FROM public.tasks')).rows[0].n, 0);
    await t.close();
  });
});

describe('Notifications on the devices', () => {
  it('use the webhook of the chat, and only when there is one', async () => {
    const webhook = async (options) => {
      const t = await createTestDatabase(options);
      const { rows } = await t.query("SELECT pg_get_triggerdef(oid) AS def FROM pg_trigger WHERE tgname = 'notifications_push'");
      if (rows.length) {
        const person = await t.createUser('Mia');
        await t.query('DELETE FROM supabase_functions.calls');
        const { rows: [{ id }] } = await t.query("INSERT INTO public.collaboration_notifications (recipient_id, type, title, message) VALUES ($1, 'GOAL', 'A goal', 'Look') RETURNING id", [person.id]);
        assert.deepEqual((await t.query('SELECT message_id FROM supabase_functions.calls')).rows, [{ message_id: id }]);
      }
      await t.close();
      return rows[0]?.def;
    };
    const def = await webhook({ liveLike: true });
    assert.ok(def.includes('AFTER INSERT ON public.collaboration_notifications') && def.includes('https://push.example.test') && def.includes("it''s"), def);
    assert.equal(await webhook(), undefined);
  });
});
