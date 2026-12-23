import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

process.env.VITE_SUPABASE_URL = 'http://supabase.test';
process.env.VITE_SUPABASE_ANON_KEY = 'test-anon-key';
const { geminiApi } = await import('../src/api/geminiApi.js');

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

const departments = [{ id: 'content', name: 'Content' }, { id: 'dev', name: 'Development' }];
const bug = { bugTitle: 'Save button does nothing', bugDescription: 'It stays grey', departments, severity: 'CRITICAL' };
const answer = (status, body) => { globalThis.fetch = async () => Response.json(body, { status }); };

test('a failed AI request is reported instead of a made-up department', async () => {
  answer(429, { error: 'AI provider rate limit reached.' });
  await assert.rejects(geminiApi.classifyAndRouteBug(bug), /rate limit/);
});

test('an unreadable AI answer is reported instead of a made-up department', async () => {
  answer(200, { text: 'Sorry, I cannot help with that.' });
  await assert.rejects(geminiApi.classifyAndRouteBug(bug), /could not be read/);
});

test('the suggested department is one of the real ones', async () => {
  answer(200, { text: '```json\n{"suggestedDepartmentName":"development","rootCauseSummary":"Handler missing"}\n```' });
  const triage = await geminiApi.classifyAndRouteBug(bug);
  assert.equal(triage.department.id, 'dev');
  assert.equal(triage.rootCauseSummary, 'Handler missing');

  answer(200, { text: '{"suggestedDepartmentId":"invented","suggestedDepartmentName":"Rocket Science"}' });
  assert.equal((await geminiApi.classifyAndRouteBug(bug)).department, null);
});
