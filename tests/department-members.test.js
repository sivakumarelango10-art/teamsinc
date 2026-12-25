import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

process.env.VITE_SUPABASE_URL = 'http://supabase.test';
process.env.VITE_SUPABASE_ANON_KEY = 'test-anon-key';
const { departmentsApi } = await import('../src/api/departmentsApi.js');

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
const record = () => {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ method: init.method, search: decodeURIComponent(new URL(url).search), body: init.body && JSON.parse(init.body) });
    return new Response(null, { status: 204 });
  };
  return calls;
};

test('saving a list that never loaded removes nobody', async () => {
  const calls = record();
  await departmentsApi.changeDepartmentMembers('sales', [], []);
  assert.deepEqual(calls, []);
});

test('only the people who were added or taken out are touched, so somebody added meanwhile stays', async () => {
  const calls = record();
  await departmentsApi.changeDepartmentMembers('sales', ['ann', 'ben'], ['ben', 'cem']);
  assert.deepEqual(calls.map(({ method }) => method), ['POST', 'DELETE'], 'new people go in first');
  assert.deepEqual(calls[0].body, [{ department_id: 'sales', user_id: 'cem' }]);
  assert.match(calls[1].search, /department_id=eq\.sales/);
  assert.match(calls[1].search, /user_id=in\.\(ann\)/);
});
