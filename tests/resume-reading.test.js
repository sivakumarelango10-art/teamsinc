import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { query } from '../server/db.js';
import { toProfileValues } from '../server/services/resumeService.js';
import { docxWith, pdfWith } from './helpers/resumeFiles.js';
import { startTestApi } from './helpers/testApi.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const ANSWER = {
  full_name: 'Ann K', email: 'ann@example.test', phone: '98765 43210', phone_country: 'IN', linkedin: '', github: 'github.com/ann-k', instagram: '',
  summary: 'Student developer', college: 'IIT Madras', degree: 'B.Tech', specialization: 'Computer Science', study_year: '3', graduation_year: '2027',
  skills: ['React', 'SQL'], certifications: ['AWS Cloud Practitioner'], projects: [{ title: 'Campus map', description: 'React app' }],
  experience: [{ kind: 'INTERNSHIP', title: 'Developer', organization: 'Acme', period: 'Summer 2026', description: 'Built tests' }]
};
const LINES = ['Ann K', 'B.Tech Computer Science, IIT Madras'];
const KEYS = ['GEMINI_API_KEY', 'GEMINI_API_KEY_MEMBER', 'GEMINI_API_KEY_ADMIN', 'GROQ_API_KEY'];

describe('Reading a resume', () => {
  const savedKeys = KEYS.map((name) => process.env[name]);
  let api, restoreFetch, ann, ben;
  let file, gemini, groq, calls; // what storage and the two providers answer, and which requests they got

  const status = (code) => () => Response.json({ error: { message: 'secret details' } }, { status: code });
  const geminiSays = (text) => () => Response.json({ candidates: [{ content: { parts: [{ text }] } }] });
  const groqSays = (content) => () => Response.json({ choices: [{ message: { content } }] });
  const read = (user = ann) => api.request(user, 'POST', '/api/v1/ai/resume');

  before(async () => {
    await useTestDatabase();
    [ann, ben] = (await query("SELECT id, auth_user_id FROM public.profiles WHERE role = 'MEMBER' AND is_active ORDER BY full_name LIMIT 2")).rows;
    await query("INSERT INTO public.profile_details (profile_id, resume_path, resume_name, college) VALUES ($1, $2, 'cv.pdf', 'Old college')", [ann.id, `${ann.id}/resume/cv.pdf`]);
    api = await startTestApi();
    const inner = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      const url = String(input);
      const answer = url.includes('/storage/v1/') ? () => file && new Response(file)
        : url.startsWith('https://generativelanguage.googleapis.com/') ? gemini
        : url.startsWith('https://api.groq.com/') ? groq : null;
      if (!answer) return inner(input, init);
      calls.push({ url, headers: init.headers, body: init.body && JSON.parse(init.body) });
      return answer() || new Response('', { status: 404 });
    };
    restoreFetch = () => { globalThis.fetch = inner; };
  });
  after(async () => {
    restoreFetch();
    await api.close();
    KEYS.forEach((name, index) => (savedKeys[index] === undefined ? delete process.env[name] : (process.env[name] = savedKeys[index])));
  });
  beforeEach(() => {
    for (const name of KEYS) process.env[name] = `test-${name}`;
    calls = [];
    file = pdfWith(LINES);
    gemini = geminiSays(JSON.stringify(ANSWER));
    groq = groqSays(JSON.stringify(ANSWER));
  });
  const providers = () => calls.slice(1).map(({ url }) => (url.includes('groq') ? 'groq' : 'gemini'));

  it('reads the caller’s own file with Gemini and changes nothing in the profile', async () => {
    const { status: code, body } = await read();
    assert.equal(code, 200, body.error);
    assert.deepEqual([body.provider, body.email, body.values.college, body.values.github], ['Google Gemini', 'ann@example.test', 'IIT Madras', 'https://github.com/ann-k']);
    assert.deepEqual(body.values.phone, { country: 'IN', number: '98765 43210' });
    assert.match(calls[0].url, new RegExp(`/authenticated/profile-media/${ann.id}/resume/cv\\.pdf$`));
    assert.match(calls[0].headers.Authorization, /^Bearer /);
    const { contents, generationConfig } = calls[1].body;
    assert.equal(contents[0].parts[0].inline_data.mime_type, 'application/pdf');
    assert.match(contents[0].parts[1].text, /IIT Madras[\s\S]*https:\/\/github\.com\/ann-k/);
    assert.equal(generationConfig.responseFormat.text.schema.additionalProperties, false);
    assert.equal((await query('SELECT college FROM public.profile_details WHERE profile_id = $1', [ann.id])).rows[0].college, 'Old college');
  });

  it('falls back to Groq when Gemini fails, answers nonsense or has no key', async () => {
    for (const broken of [status(500), status(429), geminiSays('not json'), geminiSays('null'), geminiSays('{}'), () => Promise.reject(new TypeError('offline'))]) {
      calls = [];
      gemini = broken;
      const { body } = await read();
      assert.deepEqual([body.provider, providers()], ['Groq', ['gemini', 'groq']]);
    }
    const { messages, response_format: format } = calls.at(-1).body;
    assert.match(messages[1].content, /IIT Madras/);
    assert.equal(format.json_schema.strict, true);
    for (const name of KEYS.slice(0, 3)) process.env[name] = 'your-gemini-api-key';
    calls = [];
    assert.equal((await read()).body.provider, 'Groq');
    assert.deepEqual(providers(), ['groq']);
  });

  it('reads Word files as text, with their links', async () => {
    file = await docxWith(LINES);
    process.env.GROQ_API_KEY = 'your-groq-api-key';
    assert.equal((await read()).status, 200);
    assert.match(calls[1].body.contents[0].parts[0].text, /B\.Tech Computer Science[\s\S]*linkedin\.com\/in\/ann-k/);
    assert.equal(calls[1].body.contents[0].parts.length, 1);
  });

  it('reads a scan with Gemini only', async () => {
    file = pdfWith([]);
    gemini = status(500);
    assert.equal((await read()).status, 502);
    assert.ok(!providers().includes('groq'));
  });

  it('explains files that cannot be read without asking a provider', async () => {
    for (const [content, message] of [
      [Buffer.from('\xD0\xCF\x11\xE0', 'latin1'), /PDF and \.docx/], [Buffer.from('%PDF-1.4 broken'), /damaged/], [Buffer.from('PK broken'), /damaged/],
      [pdfWith(LINES, undefined, 16), /16 pages/]
    ]) {
      calls = [];
      file = content;
      const { status: code, body } = await read();
      assert.equal(code, 422);
      assert.match(body.error, message);
      assert.equal(calls.length, 1);
    }
    file = null;
    assert.equal((await read()).status, 404);
  });

  it('reports failures without the details of the provider', async () => {
    [gemini, groq] = [status(401), status(500)];
    const failed = await read();
    assert.equal(failed.status, 502);
    assert.doesNotMatch(failed.body.error, /secret/);
    assert.deepEqual(providers(), ['gemini', 'groq', 'gemini', 'groq', 'gemini']);
    groq = status(429);
    assert.equal((await read()).status, 429);
    [gemini, groq] = [geminiSays('{}'), groqSays('{}')];
    assert.match((await read()).body.error, /No profile information/);
  });

  it('refuses people without a session, a resume or a configured key', async () => {
    assert.equal((await read(null)).status, 401);
    assert.match((await read(ben)).body.error, /Upload your resume first/);
    for (const name of KEYS) process.env[name] = 'your-api-key';
    assert.equal((await read()).status, 503);
    assert.equal(calls.length, 0);
  });

  it('takes nothing over unchecked from an answer', () => {
    const values = toProfileValues({
      full_name: ` Ann \n K ${'x'.repeat(100)}`, phone: '+91 98765 43210', phone_country: 'US', github: 'https://evil.com/x', linkedin: 'ann-k', instagram: { a: 1 },
      study_year: '12', graduation_year: '20270', skills: ['C, C++', '', 7, null, ...Array(80).fill('x')], experience: [{ title: '' }, null, { title: 'Dev', kind: 'BOSS', extra: 1 }], projects: 'none'
    });
    assert.equal(values.full_name.length, 60);
    assert.deepEqual(values.phone, { country: 'IN', number: '098765 43210' });
    assert.deepEqual([values.github, values.linkedin, values.instagram], ['https://evil.com/x', 'https://www.linkedin.com/in/ann-k', '']);
    assert.deepEqual([values.study_year, values.graduation_year, values.college], ['', '', '']);
    assert.deepEqual(values.experience, [{ kind: 'WORK', title: 'Dev', organization: '', period: '', description: '' }]);
    assert.deepEqual(values.projects, []);
    assert.deepEqual([toProfileValues({ study_year: '3rd year' }).study_year, toProfileValues({ skills: [null] }).skills], ['3', '']);
    assert.ok(values.skills.startsWith('C C++, 7') && values.skills.split(', ').length <= 50);
  });
});
