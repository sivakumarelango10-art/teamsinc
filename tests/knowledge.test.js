import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTestDatabase } from './helpers/testDatabase.js';
import { startTestApi } from './helpers/testApi.js';
import { remindOfOldArticles, searchKnowledge } from '../server/services/knowledgeService.js';
import { bestSections, compareTexts, findDuplicates } from '../server/utils/textSimilarity.js';
import { transaction } from '../server/db.js';

const DEPLOY = '# Deployment\n\nWe release from the main branch.\n\n## Before a release\nRun every test and ask the release manager.\n\n## Rollback\nOpen the hosting page and choose the previous version.';

describe('Comparing texts', () => {
  it('finds copies and different texts', () => {
    assert.equal(compareTexts({ title: 'How we deploy', body: DEPLOY }, { title: 'Release guide', body: `${DEPLOY}\nOne more line.` }).isDuplicate, true);
    assert.equal(compareTexts({ title: 'Holiday rules', body: 'Ask your manager two weeks before you leave.' }, { title: 'Deployment', body: DEPLOY }).isDuplicate, false);
  });
  it('finds every pair that looks the same', () => {
    const texts = [{ id: 1, title: 'How we deploy', body: DEPLOY }, { id: 2, title: 'Holidays', body: 'Ask your manager.' }, { id: 3, title: 'Release guide', body: `${DEPLOY}\nMore.` }];
    assert.deepEqual(findDuplicates(texts).map(({ articles }) => articles.map(({ id }) => id)), [[1, 3]]);
  });
  it('picks the part of an article that fits the question', () => {
    assert.equal(bestSections(DEPLOY, 'How do I do a rollback?', 1)[0].heading, 'Rollback');
    assert.equal(bestSections('```\n# not a heading\n```', 'x').length, 1);
  });
});

describe('Knowledge base', () => {
  let t, api, founder, admin, lead, member, outsider, department;
  const spaces = {};
  before(async () => {
    t = await useTestDatabase();
    api = await startTestApi();
    [founder, admin, lead, member, outsider] = await Promise.all([t.createUser('Boss', 'FOUNDER'), t.createUser('Asha', 'ADMIN'), t.createUser('Lead'), t.createUser('Mina'), t.createUser('Outsider')]);
    department = (await t.query("INSERT INTO public.departments (name, manager_id) VALUES ('Backend', $1) RETURNING id", [lead.id])).rows[0].id;
    for (const person of [lead, member]) await t.query('INSERT INTO public.department_members (department_id, user_id) VALUES ($1, $2)', [department, person.id]);
  });
  after(() => api.close());
  const send = (user, method, path, body) => api.request(user, method, `/api/v1/knowledge${path}`, body);
  const create = (user, space, values) => send(user, 'POST', '/articles', { spaceId: spaces[space], title: 'How we deploy', body: DEPLOY, ...values });
  const publish = async (user, id) => (await send(user, 'POST', `/articles/${id}/publish`)).body;
  const titles = async (user, query = '') => (await send(user, 'GET', `/articles${query}`)).body.articles.map(({ title }) => title);

  it('lets the right people open spaces', async () => {
    const make = async (user, name, values) => { const { status, body } = await send(user, 'POST', '/spaces', { name, access: 'WORKSPACE', ...values }); spaces[name] ??= body.id; return status; };
    assert.equal(await make(member, 'Mine', {}), 403);
    assert.equal(await make(lead, 'Other department', {}), 403);
    assert.equal(await make(admin, 'Company', { reviewDays: 90 }), 201);
    assert.equal(await make(lead, 'Backend', { access: 'DEPARTMENT', departmentId: department, needsApproval: true, members: [{ profileId: member.id, canEdit: true }] }), 201);
    assert.equal(await make(founder, 'Board', { access: 'RESTRICTED' }), 201);
    const names = async (user) => (await send(user, 'GET', '/spaces')).body.spaces.map(({ name, canEdit }) => `${name}${canEdit ? '*' : ''}`);
    assert.deepEqual(await names(founder), ['Backend*', 'Board*', 'Company*']);
    assert.deepEqual(await names(admin), ['Backend*', 'Company*'], 'a restricted space is not for Admins');
    assert.deepEqual(await names(member), ['Backend*', 'Company']);
    assert.deepEqual(await names(outsider), ['Company']);
  });

  it('keeps a draft with its owner until it is published', async () => {
    assert.equal((await create(member, 'Company')).status, 403);
    const { article } = (await create(admin, 'Company')).body;
    assert.equal((await send(founder, 'GET', `/articles/${article.id}`)).status, 404);
    assert.equal((await t.as(founder, 'SELECT 1 FROM public.kb_drafts')).rows.length, 0);
    assert.deepEqual(await titles(admin, '?box=drafts'), ['How we deploy']);
    const done = await publish(admin, article.id);
    assert.equal(done.outcome, 'PUBLISHED');
    assert.equal(done.article.version, 1);
    assert.ok(done.article.reviewDueOn);
    assert.deepEqual(await titles(outsider), ['How we deploy']);
    assert.equal((await send(outsider, 'PUT', `/articles/${article.id}/draft`, { title: 'Hacked' })).status, 403);
  });

  it('finds text by its words and ranks the title first', async () => {
    const other = (await create(admin, 'Company', { title: 'Office', body: 'The previous office had a rollback plan.', tags: ['Places'] })).body.article;
    await publish(admin, other.id);
    assert.deepEqual(await titles(outsider, '?search=deploying'), ['How we deploy']);
    assert.deepEqual(await titles(outsider, '?search=Office'), ['Office']);
    assert.deepEqual(await titles(outsider, '?tag=places'), ['Office']);
    assert.deepEqual(await titles(outsider, "?search=%25'%20%7C%20%26!()"), []);
    const [found] = await searchKnowledge(outsider, 'How does a rollback of the deployment work?');
    assert.equal(found.title, 'How we deploy');
    assert.ok(found.parts.some(({ text }) => text.includes('previous version')));
  });

  it('publishes in a department only after approval, and never shows it outside', async () => {
    const { article } = (await create(member, 'Backend', { title: 'Secret interface', body: 'The token service answers on port 1.' })).body;
    assert.equal((await publish(member, article.id)).outcome, 'IN_REVIEW');
    assert.equal((await send(member, 'PUT', `/articles/${article.id}/draft`, { title: 'Changed' })).status, 409, 'locked while it waits');
    const { requestId } = (await send(lead, 'GET', `/articles/${article.id}`)).body.article.draft;
    const decide = async (decision) => {
      const { stageId } = (await api.request(lead, 'GET', `/api/v1/requests/${requestId}`)).body.request;
      return api.request(lead, 'POST', `/api/v1/requests/${requestId}/decision`, { decision, note: 'Which port?', stageId });
    };
    assert.equal((await decide('REQUEST_CHANGES')).status, 200);
    const saved = await send(member, 'PUT', `/articles/${article.id}/draft`, { title: 'Secret interface', body: 'The token service answers on port 2.' });
    assert.equal(saved.status, 200);
    assert.equal((await publish(member, article.id)).article.draft.requestId, requestId, 'the same request goes on');
    assert.equal((await decide('APPROVE')).status, 200);
    assert.equal((await send(member, 'GET', `/articles/${article.id}`)).body.article.version, 1);

    assert.equal((await send(outsider, 'GET', `/articles/${article.id}`)).status, 404);
    assert.deepEqual(await titles(outsider, '?search=token'), []);
    assert.deepEqual(await searchKnowledge(outsider, 'token service port'), []);
    assert.equal((await searchKnowledge(member, 'token service port')).length, 1);
    assert.deepEqual((await send(outsider, 'POST', '/similar', { title: 'Secret interface', body: 'The token service answers on port 2.' })).body.articles, []);
    assert.equal((await send(member, 'POST', '/similar', { title: 'Secret interface', body: '' })).body.articles[0].isDuplicate, true);
    for (const table of ['kb_articles', 'kb_versions', 'kb_comments']) {
      assert.ok(!JSON.stringify((await t.as(outsider, `SELECT * FROM public.${table}`)).rows).includes('token service'), table);
    }
  });

  it('keeps versions, compares and restores them, one author at a time', async () => {
    const [{ id }] = (await send(admin, 'GET', '/articles?search=deploy')).body.articles;
    const first = await send(admin, 'PUT', `/articles/${id}/draft`, { title: 'How we deploy', body: `${DEPLOY}\n\nAsk Asha.`, note: 'Who to ask' });
    assert.equal(first.status, 200);
    const busy = await send(founder, 'PUT', `/articles/${id}/draft`, { title: 'Mine', body: 'x' });
    assert.equal(busy.status, 409);
    assert.match(busy.body.error, /Asha/);
    assert.equal((await send(founder, 'GET', `/articles/${id}`)).body.article.editedBy, 'Asha');
    assert.equal((await send(admin, 'PUT', `/articles/${id}/draft`, { title: 'Old tab', body: 'x', savedAt: '2020-01-01T00:00:00Z' })).status, 409);
    assert.equal((await send(admin, 'PUT', `/articles/${id}/draft`, { title: 'How we deploy', body: `${DEPLOY}\n\nAsk Asha first.`, note: 'Who to ask', savedAt: first.body.article.draft.updatedAt })).status, 200);
    await send(outsider, 'PUT', `/articles/${id}/favourite`, { isFavourite: true });
    assert.equal((await publish(admin, id)).article.version, 2);
    assert.equal((await t.query("SELECT 1 FROM public.collaboration_notifications WHERE recipient_id = $1 AND type = 'ARTICLE_UPDATED'", [outsider.id])).rows.length, 1);

    assert.ok(!(await send(outsider, 'GET', `/articles/${id}/versions/1`)).body.version.body.includes('Asha'));
    const restored = (await send(admin, 'POST', `/articles/${id}/versions/1/restore`)).body.article;
    assert.equal(restored.draft.body, DEPLOY);
    assert.ok(restored.body.includes('Asha'), 'readers still see version 2');
    assert.equal((await publish(admin, id)).article.version, 3);
  });

  it('lets readers comment, follow and see what they read last', async () => {
    const [{ id }] = (await send(outsider, 'GET', '/articles?search=deploy')).body.articles;
    const { comments: [comment] } = (await send(outsider, 'POST', `/articles/${id}/comments`, { body: 'Is this still right?' })).body.article;
    assert.equal((await send(member, 'DELETE', `/articles/${id}/comments/${comment.id}`)).status, 404);
    assert.equal((await send(outsider, 'DELETE', `/articles/${id}/comments/${comment.id}`)).body.article.comments.length, 0);
    await send(outsider, 'GET', `/articles/${id}`);
    assert.deepEqual(await titles(outsider, '?box=recent'), ['How we deploy']);
    assert.deepEqual(await titles(outsider, '?box=favourites'), ['How we deploy']);
    assert.deepEqual(await titles(member, '?box=favourites'), []);
  });

  it('asks the owner once to check an old article', async () => {
    await t.query("UPDATE public.kb_articles SET review_due_on = CURRENT_DATE - 1 WHERE title = 'Office'");
    assert.equal(await transaction(remindOfOldArticles), 1);
    assert.equal(await transaction(remindOfOldArticles), 0);
    const [article] = (await send(admin, 'GET', '/articles?box=outdated')).body.articles;
    assert.equal(article.isOutdated, true);
    assert.equal((await send(member, 'POST', `/articles/${article.id}/confirm`)).status, 403);
    assert.equal((await send(admin, 'POST', `/articles/${article.id}/confirm`)).body.article.isOutdated, false);
  });

  it('finds an article that uses other words, never one the person may not read', async () => {
    assert.deepEqual(await searchKnowledge(outsider, 'shipping software'), []);
    assert.equal((await searchKnowledge(outsider, 'shipping software', { related: 'release deployment' }))[0].title, 'How we deploy');
    const secret = (await create(founder, 'Board', { title: 'Release of the budget', body: 'Only for the board: release the budget in May.' })).body.article;
    await publish(founder, secret.id);
    assert.ok(!(await searchKnowledge(outsider, 'budget', { related: 'release' })).some(({ title }) => title.includes('budget')));
  });

  it('writes a summary once for each version, and only for people who may change the article', async () => {
    const inner = globalThis.fetch;
    const key = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = 'a-test-key-for-the-shared-ai';
    let asked = 0;
    globalThis.fetch = async (input, init) => {
      if (!String(input).startsWith('https://generativelanguage.googleapis.com')) return inner(input, init);
      if (!init?.body) return Response.json({ models: [{ name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] }] });
      asked += 1;
      return Response.json({ candidates: [{ content: { role: 'model', parts: [{ text: `- Summary ${asked}` }] } }] });
    };
    try {
      const { article } = (await create(admin, 'Company', { title: 'Backups', body: 'We copy the data every night.' })).body;
      await publish(admin, article.id);
      const write = (user, body) => send(user, 'POST', `/articles/${article.id}/summary`, body);
      assert.equal((await write(outsider)).status, 403);
      assert.equal((await write(admin)).body.article.summary, '- Summary 1');
      assert.equal((await write(admin)).body.article.summary, '- Summary 1');
      assert.equal(asked, 1, 'opening the page again does not ask the AI again');
      assert.equal((await send(outsider, 'GET', `/articles/${article.id}`)).body.article.summary, '- Summary 1');
      assert.equal((await write(admin, { again: true })).body.article.summary, '- Summary 2');
      assert.equal((await send(outsider, 'DELETE', `/articles/${article.id}/summary`)).status, 403);
      assert.equal((await send(admin, 'DELETE', `/articles/${article.id}/summary`)).body.article.summary, '');
      assert.equal((await write(admin)).body.article.summary, '', 'a removed summary does not come back by itself');
      await send(admin, 'PUT', `/articles/${article.id}/draft`, { title: 'Backups', body: 'We copy the data every hour.' });
      assert.equal((await publish(admin, article.id)).article.summary, null, 'a new version has no old summary');
    } finally {
      globalThis.fetch = inner;
      if (key === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = key;
    }
  });

  it('shows what is searched and read without naming anybody', async () => {
    for (const words of ['Rollback', 'rollback ', 'salary  bands', 'ab']) assert.equal((await send(member, 'POST', '/searches', { words })).status, 200);
    const { insights } = (await send(admin, 'GET', '/insights')).body;
    assert.deepEqual(insights.searches.frequent[0], { words: 'rollback', times: 2, withoutResult: 0 });
    assert.deepEqual(insights.searches.withoutResult, [{ words: 'salary bands', times: 1, withoutResult: 1 }]);
    assert.ok(insights.mostRead.every((article) => Number.isInteger(article.readers) && !JSON.stringify(article).includes(member.id)));
    const forMember = (await send(member, 'GET', '/insights')).body.insights;
    assert.equal(forMember.searches, null);
    assert.ok(![...forMember.mostRead, ...forMember.unread].some(({ spaceName }) => spaceName === 'Board'));
    assert.equal((await t.as(member, 'SELECT 1 FROM public.kb_searches')).rows.length, 0);
  });

  it('archives and deletes, and keeps a space that still has articles', async () => {
    const [{ id }] = (await send(admin, 'GET', '/articles?search=Office')).body.articles;
    assert.equal((await send(outsider, 'POST', `/articles/${id}/archive`, { isArchived: true })).status, 403);
    await send(admin, 'POST', `/articles/${id}/archive`, { isArchived: true });
    assert.equal((await send(outsider, 'GET', `/articles/${id}`)).status, 404);
    assert.equal((await send(admin, 'DELETE', `/spaces/${spaces.Company}`)).status, 409);
    await t.query("INSERT INTO public.workspace_files (entity_type, entity_id, path, name, size, type) VALUES ('article', $1, 'a/b.png', 'b.png', 1, 'image/png')", [id]);
    assert.equal((await send(admin, 'DELETE', `/articles/${id}`)).status, 200);
    assert.equal((await t.query("SELECT 1 FROM private.storage_cleanup_queue WHERE bucket_id = 'workspace-files'")).rows.length, 1, 'its picture is removed too');
  });

  it('keeps folders inside one space', async () => {
    const make = (user, values) => send(user, 'POST', '/folders', { spaceId: spaces.Company, name: 'Rules', ...values });
    assert.equal((await make(member)).status, 403);
    const { id } = (await make(admin)).body;
    const { id: inner } = (await make(admin, { name: 'Travel', parentId: id })).body;
    assert.equal((await send(admin, 'PUT', `/folders/${id}`, { spaceId: spaces.Company, name: 'Rules', parentId: inner })).status, 400);
    assert.equal((await create(lead, 'Backend', { folderId: id })).status, 400);
  });
});
