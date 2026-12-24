import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTestDatabase } from './helpers/testDatabase.js';
import { startTestApi } from './helpers/testApi.js';
import { remindOfLearning } from '../server/services/learningService.js';
import { remindOfCertificates } from '../server/services/skillService.js';
import { transaction } from '../server/db.js';
import { findGaps, progressOf } from '../src/utils/skills.js';

describe('Rules about skills', () => {
  it('counts only people of the team who reach the level', () => {
    const levels = [{ profileId: 'a', skillId: 's', level: 3 }, { profileId: 'b', skillId: 's', level: 1 }, { profileId: 'outside', skillId: 's', level: 4 }];
    const [gap] = findGaps([{ skillId: 's', level: 2, people: 2 }], levels, ['a', 'b']);
    assert.deepEqual([gap.missing, gap.have.map(({ profileId }) => profileId), gap.near.map(({ profileId }) => profileId)], [1, ['a'], ['b']]);
    assert.equal(findGaps([{ skillId: 'x', level: 1, people: 1 }], levels, [])[0].missing, 1);
  });
  it('finishes a path without its optional steps', () => {
    const steps = [{ id: 1 }, { id: 2 }, { id: 3, isOptional: true }];
    assert.deepEqual(progressOf(steps, [1]), { done: 1, total: 2, percent: 50, isComplete: false });
    assert.equal(progressOf(steps, [1, 2]).isComplete, true);
    assert.equal(progressOf([{ id: 3, isOptional: true }], [3]).isComplete, false);
  });
});

describe('Skills and learning', () => {
  let t, api, founder, admin, lead, member, outsider, department, project, java, path;
  before(async () => {
    t = await useTestDatabase();
    api = await startTestApi();
    [founder, admin, lead, member, outsider] = await Promise.all([t.createUser('Boss', 'FOUNDER'), t.createUser('Asha', 'ADMIN'), t.createUser('Lead'), t.createUser('Mina'), t.createUser('Outsider')]);
    department = (await t.query("INSERT INTO public.departments (name, manager_id) VALUES ('Backend', $1) RETURNING id", [lead.id])).rows[0].id;
    for (const person of [lead, member]) await t.query('INSERT INTO public.department_members (department_id, user_id) VALUES ($1, $2)', [department, person.id]);
    project = (await t.query("INSERT INTO public.projects (name, owner_id) VALUES ('Shop', $1) RETURNING id", [admin.id])).rows[0].id;
    await t.query('INSERT INTO public.project_members (project_id, user_id) VALUES ($1, $2)', [project, member.id]);
  });
  after(() => api.close());
  const send = (user, method, url, body) => api.request(user, method, `/api/v1/skills${url}`, body);
  const ok = async (user, method, url, body) => { const { status, body: answer } = await send(user, method, url, body); assert.ok(status < 300, `${status} ${answer.error}`); return answer; };
  const status = async (...args) => (await send(...args)).status;
  const bell = async (user) => (await t.query('SELECT type FROM public.collaboration_notifications WHERE recipient_id = $1 ORDER BY created_at', [user.id])).rows.map(({ type }) => type);

  it('lets people keep their own skills, and names a skill only once', async () => {
    java = (await ok(member, 'PUT', '/mine', { name: 'Java', kind: 'TECHNICAL', level: 2, evidence: 'Built the import of the shop.' })).id;
    assert.equal((await ok(lead, 'PUT', '/mine', { name: ' java ', level: 3 })).id, java);
    assert.equal(await status(member, 'PUT', '/mine', { name: 'Java', level: 5 }), 400);
    assert.equal(await status(member, 'PUT', '/mine', { level: 1 }), 400);
    await t.query("INSERT INTO public.profile_details (profile_id, skills) VALUES ($1, '{Java,Docker}') ON CONFLICT (profile_id) DO UPDATE SET skills = EXCLUDED.skills", [member.id]);
    const { profile } = await ok(member, 'GET', '/people/me');
    assert.deepEqual([profile.skills[0].selfLevel, profile.skills[0].level, profile.suggestions], [2, 2, ['Docker']]);
  });

  it('shows everybody the level, but evidence and notes only to those who lead the person', async () => {
    assert.equal(await status(member, 'PUT', `/people/${member.id}/assessment`, { skillId: java, level: 4 }), 403, 'nobody confirms their own skills');
    assert.equal(await status(outsider, 'PUT', `/people/${member.id}/assessment`, { skillId: java, level: 4 }), 403);
    assert.equal(await status(member, 'PUT', `/people/${lead.id}/assessment`, { skillId: java, level: 1 }), 403);
    await ok(lead, 'PUT', `/people/${member.id}/assessment`, { skillId: java, level: 1, note: 'Needs help with tests.' });
    assert.deepEqual(await bell(member), ['SKILL_CONFIRMED']);
    const forMember = (await ok(member, 'GET', '/people/me')).profile.skills[0];
    assert.deepEqual([forMember.selfLevel, forMember.managerLevel, forMember.level, forMember.manager.full_name, forMember.managerNote], [2, 1, 1, 'Lead', 'Needs help with tests.']);
    const forOutsider = (await ok(outsider, 'GET', `/people/${member.id}`)).profile;
    assert.equal(forOutsider.skills[0].level, 1);
    assert.ok(!JSON.stringify(forOutsider).includes('Needs help') && !JSON.stringify(forOutsider).includes('Built the import'));
    assert.equal((await t.as(outsider, 'SELECT 1 FROM public.person_skills')).rows.length, 0);
    const { skills, canManage } = await ok(outsider, 'GET', '');
    assert.equal(canManage, false);
    assert.deepEqual(skills.find(({ name }) => name === 'Java').people.map(({ person, level }) => [person.full_name, level]), [['Lead', 3], ['Mina', 1]]);
    assert.equal((await t.as(null, 'SELECT 1').then(() => t.as(null, 'SELECT * FROM public.get_skill_levels()')).catch((err) => err.message)), 'permission denied for function get_skill_levels');
  });

  it('keeps what a manager confirmed when the person removes the skill', async () => {
    await ok(member, 'DELETE', `/mine/${java}`);
    const [skill] = (await ok(member, 'GET', '/people/me')).profile.skills;
    assert.deepEqual([skill.selfLevel, skill.managerLevel, skill.evidence], [null, 1, '']);
    await ok(lead, 'PUT', `/people/${member.id}/assessment`, { skillId: java, level: null });
    assert.deepEqual((await ok(member, 'GET', '/people/me')).profile.skills, []);
    assert.equal(await status(member, 'DELETE', `/mine/${java}`), 404);
    await ok(member, 'PUT', '/mine', { skillId: java, level: 1 });
  });

  it('keeps certificates with their files private, and reminds once before they end', async () => {
    const file = `${member.auth_user_id}/${crypto.randomUUID()}.pdf`;
    await t.query("INSERT INTO storage.objects (bucket_id, name, metadata) VALUES ('workspace-files', $1, '{\"size\": 10}')", [file]);
    const soon = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
    const { id } = await ok(member, 'POST', '/certificates', { title: 'Java exam', issuer: 'School', issuedOn: '2026-01-05', expiresOn: soon, skillId: java, url: 'https://school.example/1', files: [{ path: file, name: 'exam.pdf' }] });
    assert.equal(await status(member, 'POST', '/certificates', { title: 'Bad', url: 'javascript:alert(1)' }), 400);
    assert.equal(await status(member, 'POST', '/certificates', { title: 'Bad', issuedOn: '2026-01-05', expiresOn: '2025-01-05' }), 400);
    const canOpen = async (user) => (await t.as(user, 'SELECT 1 FROM storage.objects WHERE name = $1', [file])).rows.length;
    assert.deepEqual([await canOpen(member), await canOpen(lead), await canOpen(admin), await canOpen(outsider)], [1, 1, 1, 0]);
    assert.equal((await ok(outsider, 'GET', `/people/${member.id}`)).profile.certificates.length, 0);
    assert.equal(await transaction(remindOfCertificates), 1);
    assert.equal(await transaction(remindOfCertificates), 0);
    assert.equal(await status(lead, 'DELETE', `/certificates/${id}`), 404);
    await ok(member, 'DELETE', `/certificates/${id}`);
    assert.equal((await t.query('SELECT 1 FROM private.storage_cleanup_queue WHERE name = $1', [file])).rows.length, 1);
  });

  it('shows what a department or project still needs', async () => {
    assert.equal(await status(member, 'PUT', `/teams/project/${project}/needs`, { skillId: java, level: 2, people: 1 }), 403);
    await ok(admin, 'PUT', `/teams/project/${project}/needs`, { skillId: java, level: 2, people: 1 });
    await ok(admin, 'PUT', `/teams/project/${project}/needs`, { name: 'Testing', kind: 'TECHNICAL', level: 1 });
    await ok(lead, 'PUT', `/teams/department/${department}/needs`, { skillId: java, level: 3 });
    assert.equal(await status(lead, 'PUT', `/teams/project/${project}/needs`, { skillId: java, level: 1 }), 403);
    assert.equal(await status(outsider, 'GET', `/teams/project/${project}`), 403);
    assert.equal(await status(member, 'GET', `/teams/nothing/${project}`), 400);
    const { team } = await ok(member, 'GET', `/teams/project/${project}`);
    const gap = team.gaps.find(({ name }) => name === 'Java');
    assert.equal(gap.missing, 1);
    assert.deepEqual(gap.near.map(({ person }) => person.full_name), ['Mina']);
    assert.deepEqual(gap.helpers.map(({ person }) => person.full_name), ['Lead'], 'somebody outside the team who can help');
    assert.deepEqual(team.withoutSkills.map(({ full_name: name }) => name), ['Asha']);
    const { team: backend } = await ok(lead, 'GET', `/teams/department/${department}`);
    assert.equal(backend.gaps[0].missing, 0);
    assert.deepEqual(backend.distribution.find(({ name }) => name === 'Java').levels, [1, 0, 1, 0]);
    assert.deepEqual((await ok(outsider, 'GET', '/teams')).teams, []);
    assert.deepEqual((await ok(member, 'GET', '/teams')).teams.map(({ name, canChange }) => [name, canChange]), [['Backend', false], ['Shop', false]]);
    await ok(lead, 'DELETE', `/teams/department/${department}/needs/${java}`);
    assert.equal((await ok(lead, 'GET', `/teams/department/${department}`)).team.gaps.length, 0);
  });

  const steps = [{ kind: 'COURSE', title: 'Read the guide', url: 'https://spring.example/guide', hours: 4 }, { kind: 'PRACTICE', title: 'Build a small service', hours: 8 }, { kind: 'LINK', title: 'More to read', isOptional: true }];
  it('keeps a path private until somebody who may offers it to everybody', async () => {
    const own = (await ok(member, 'POST', '/learning', { title: 'My notes', steps })).id;
    assert.equal(await status(outsider, 'GET', `/learning/${own}`), 404);
    assert.equal(await status(member, 'PUT', `/learning/${own}`, { title: 'My notes', steps, isShared: true }), 403);
    assert.equal(await status(outsider, 'PUT', `/learning/${own}`, { title: 'Mine now', steps }), 403);
    assert.equal(await status(member, 'POST', '/learning', { title: 'No steps', steps: [] }), 400);
    assert.equal(await status(member, 'POST', '/learning', { title: 'Bad', steps: [{ kind: 'LINK', title: 'Click', url: 'http://plain.example' }] }), 400);
    path = (await ok(lead, 'POST', '/learning', { title: 'Spring Boot', objective: 'Build and test a service.', skillId: java, level: 2, isShared: true, steps })).id;
    assert.deepEqual((await ok(outsider, 'GET', '/learning')).paths.map(({ title, steps: count, hours }) => [title, count, hours]), [['Spring Boot', 3, 12]]);
    const { team } = await ok(member, 'GET', `/teams/project/${project}`);
    assert.deepEqual(team.gaps.find(({ name }) => name === 'Java').paths.map(({ title }) => title), ['Spring Boot']);
  });

  it('gives a path to people one leads, counts what they finished and keeps it when steps change', async () => {
    assert.equal(await status(member, 'POST', `/learning/${path}/people`, { profileIds: [lead.id] }), 403);
    assert.equal(await status(lead, 'POST', `/learning/${path}/people`, { profileIds: [outsider.id] }), 403);
    assert.equal(await status(lead, 'POST', `/learning/${path}/people`, { profileIds: [member.id], dueOn: '2020-01-01' }), 400);
    const soon = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
    await ok(lead, 'POST', `/learning/${path}/people`, { profileIds: [member.id], dueOn: soon });
    assert.ok((await bell(member)).includes('PATH_ASSIGNED'));
    assert.equal(await transaction(remindOfLearning), 1);
    assert.equal(await transaction(remindOfLearning), 0);
    let mine = (await ok(member, 'GET', `/learning/${path}`)).path;
    const tick = (user, step, isDone = true) => send(user, 'PUT', `/learning/${path}/steps/${step.id}`, { isDone });
    assert.equal((await tick(outsider, mine.steps[0])).status, 409);
    mine = (await tick(member, mine.steps[0])).body.path;
    assert.deepEqual([mine.mine.progress.percent, mine.mine.completedAt], [50, null]);
    await ok(lead, 'PUT', `/learning/${path}`, { title: 'Spring Boot', skillId: java, level: 2, isShared: true, steps: [mine.steps[1], mine.steps[0], mine.steps[2]] });
    mine = (await ok(member, 'GET', `/learning/${path}`)).path;
    assert.equal(mine.mine.progress.percent, 50, 'a new order does not lose what is finished');
    mine = (await tick(member, mine.steps[0])).body.path;
    assert.ok(mine.mine.completedAt);
    assert.deepEqual((await bell(lead)).filter((type) => type === 'PATH_COMPLETED'), ['PATH_COMPLETED']);
    assert.equal((await tick(member, mine.steps[0], false)).body.path.mine.completedAt, null);
    assert.deepEqual((await ok(lead, 'GET', '/learning')).others.map(({ person, progress }) => [person.full_name, progress.percent]), [['Mina', 50]]);
    assert.deepEqual((await ok(outsider, 'GET', '/learning')).others, []);
    assert.deepEqual((await ok(outsider, 'GET', `/learning/${path}`)).path.learners, [], 'colleagues do not see who learns what');
    assert.equal(await status(member, 'DELETE', `/learning/${path}/people/me`), 403, 'given by the manager');
    await ok(outsider, 'POST', `/learning/${path}/people`);
    await ok(outsider, 'DELETE', `/learning/${path}/people/me`);
  });

  it('links only articles the author can read, and hides the title from others who cannot', async () => {
    const space = (await t.query("INSERT INTO public.kb_spaces (name, access, created_by) VALUES ('Board', 'RESTRICTED', $1) RETURNING id", [founder.id])).rows[0].id;
    const article = (await t.query("INSERT INTO public.kb_articles (space_id, title, body, version, owner_id) VALUES ($1, 'Secret plan', 'x', 1, $2) RETURNING id", [space, founder.id])).rows[0].id;
    const withArticle = { title: 'Board path', isShared: true, steps: [{ kind: 'ARTICLE', title: 'Read this', articleId: article }] };
    assert.equal(await status(lead, 'POST', '/learning', withArticle), 400);
    const { id } = await ok(founder, 'POST', '/learning', withArticle);
    const { path: seen } = await ok(outsider, 'GET', `/learning/${id}`);
    assert.equal(seen.steps[0].articleTitle, null);
    await ok(founder, 'DELETE', `/learning/${id}`);
  });

  it('writes a draft of a path without inventing addresses or articles', async () => {
    const inner = globalThis.fetch;
    const key = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = 'a-test-key-for-the-shared-ai';
    const answer = { title: 'Spring Boot', objective: 'Build a service.', steps: [{ kind: 'ARTICLE', title: 'Our guide', articleId: crypto.randomUUID() }, { kind: 'COURSE', title: 'Official guide', url: 'https://invented.example', hours: 3.2 }, { kind: 'NONSENSE', title: 'x' }] };
    globalThis.fetch = async (input, init) => {
      if (!String(input).startsWith('https://generativelanguage.googleapis.com')) return inner(input, init);
      if (!init?.body) return Response.json({ models: [{ name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] }] });
      return Response.json({ candidates: [{ content: { role: 'model', parts: [{ text: JSON.stringify(answer) }] } }] });
    };
    try {
      const { path: draft } = await ok(admin, 'POST', '/learning/suggest', { goal: 'Learn Spring Boot' });
      assert.deepEqual(draft.steps.map(({ kind, title, articleId, url, hours }) => [kind, title, articleId, url, hours]), [['LINK', 'Our guide', null, '', null], ['COURSE', 'Official guide', null, '', 3]]);
      assert.equal(await status(admin, 'POST', '/learning/suggest', {}), 400);
    } finally {
      globalThis.fetch = inner;
      if (key === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = key;
    }
  });

  it('lets only the Founder and Admins change the list of skills', async () => {
    assert.equal(await status(lead, 'PUT', `/list/${java}`, { name: 'Java 21', kind: 'TECHNICAL' }), 403);
    assert.equal(await status(admin, 'PUT', `/list/${java}`, { name: 'testing', kind: 'TECHNICAL' }), 409);
    await ok(admin, 'PUT', `/list/${java}`, { name: 'Java 21', kind: 'TECHNICAL', description: 'The language of the shop.' });
    assert.equal(await status(member, 'DELETE', `/list/${java}`), 403);
    await ok(admin, 'DELETE', `/list/${java}`);
    assert.equal((await t.query('SELECT 1 FROM public.person_skills')).rows.length, 0);
    assert.equal((await ok(member, 'GET', `/learning/${path}`)).path.skillId, null, 'the path stays');
  });
});
