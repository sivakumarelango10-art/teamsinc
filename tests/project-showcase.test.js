import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase } from './helpers/testDatabase.js';
import { checkLinks, checkMedia, describeLink, mediaTypeOf } from '../src/utils/showcase.js';

const DENIED = /permission denied|row-level security/i;
const BUCKET = 'project-showcase';

for (const liveLike of [false, true]) {
  describe(`Project showcase (${liveLike ? 'live-like policies' : 'repository schema'})`, () => {
    let t, founder, admin, advisor, ann, ben, cat, project;

    const upload = async (user, projectId = project, folder = user.id) => {
      const name = `${projectId}/${folder}/${crypto.randomUUID()}.png`;
      await t.as(user, `INSERT INTO storage.objects (bucket_id, name, owner_id, metadata) VALUES ($1, $2, $3, '{"size": 100}')`, [BUCKET, name, user.auth_user_id]);
      return name;
    };
    const post = async (user, over = {}) => (await t.as(user,
      `INSERT INTO public.project_posts (project_id, author_id, kind, title, body, links, media) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [over.project || project, (over.author || user).id, over.kind || 'UPDATE', over.title || 'First flight', 'It flew', over.links || [], over.media || []])).rows[0];
    const changed = async (user, sql, params) => (await t.as(user, `${sql} RETURNING id`, params)).rows.length;
    const seesFile = async (user, name) => (await t.as(user, 'SELECT 1 FROM storage.objects WHERE name = $1', [name])).rows.length === 1;
    const pending = async (user) => (await t.as(user, 'SELECT name FROM public.get_pending_file_deletions()')).rows.map((r) => r.name);

    before(async () => {
      t = await createTestDatabase({ liveLike });
      founder = await t.createUser('Fay', 'FOUNDER');
      admin = await t.createUser('Adam', 'ADMIN');
      advisor = await t.createUser('Ava', 'FOUNDING_ADVISOR');
      ann = await t.createUser('Ann');
      ben = await t.createUser('Ben');
      cat = await t.createUser('Cat');
      project = (await t.query("INSERT INTO public.projects (name, owner_id) VALUES ('Rover', $1) RETURNING id", [admin.id])).rows[0].id;
      for (const user of [ann, ben]) await t.query('INSERT INTO public.project_members (project_id, user_id) VALUES ($1, $2)', [project, user.id]);
    });
    after(() => t.close());

    it('lets the team, the owner and leadership publish, and nobody else', async () => {
      for (const user of [founder, admin, ann]) assert.equal((await post(user)).author_id, user.id);
      for (const user of [cat, advisor]) await assert.rejects(post(user), DENIED);
      await assert.rejects(post(ann, { author: ben }), DENIED);
      await assert.rejects(t.as(null, 'SELECT 1 FROM public.project_posts'), DENIED);
      await t.query('INSERT INTO public.tasks (title, deadline, assigned_to, assigned_by, project_id) VALUES ($1, CURRENT_DATE, $2, $3, $4)', ['One task', cat.id, admin.id, project]);
      await assert.rejects(post(cat), DENIED, 'a task in the project is not membership');
    });

    it('shows posts and their files to everyone signed in', async () => {
      const file = await upload(ann);
      assert.deepEqual([await seesFile(ann, file), await seesFile(cat, file)], [true, false], 'private until it is published');
      const { id } = await post(ann, { media: [file] });
      for (const user of [founder, advisor, ben, cat]) {
        assert.equal((await t.as(user, 'SELECT 1 FROM public.project_posts WHERE id = $1', [id])).rows.length, 1);
        assert.equal(await seesFile(user, file), true);
      }
      assert.equal((await t.as(cat, 'SELECT 1 FROM public.project_members WHERE project_id = $1', [project])).rows.length, 0, 'the rest stays private');
      const stranger = { auth_user_id: crypto.randomUUID(), email: 'x@example.test' };
      assert.equal((await t.as(stranger, 'SELECT 1 FROM public.project_posts')).rows.length, 0, 'a login without a profile sees nothing');
      assert.equal(await seesFile(stranger, file), false);
    });

    it('accepts only files the author uploaded for this project', async () => {
      const other = (await t.query("INSERT INTO public.projects (name, owner_id) VALUES ('Other', $1) RETURNING id", [ann.id])).rows[0].id;
      await assert.rejects(upload(cat), DENIED);
      await assert.rejects(upload(ann, project, ben.id), DENIED);
      const bens = await upload(ben);
      await assert.rejects(post(ann, { media: [bens] }), /uploaded/);
      await assert.rejects(post(ann, { media: [await upload(ann, other)] }), /uploaded/);
      await assert.rejects(post(ann, { media: [`${project}/${ann.id}/missing.png`] }), /uploaded/);
      const mine = await upload(ann);
      await post(ann, { media: [mine] });
      await assert.rejects(post(ann, { media: [mine] }), /another post/);
      await assert.rejects(post(ann, { media: Array(11).fill(mine) }), /10 photos/);
      assert.equal(await changed(ann, 'DELETE FROM storage.objects WHERE name = $1', [mine]), 0, 'a published file goes with its post');
      assert.equal(await changed(ben, 'DELETE FROM storage.objects WHERE name = $1', [bens]), 1, 'an unused upload can be taken back');
      const { rows: [bucket] } = await t.query('SELECT public, file_size_limit, allowed_mime_types FROM storage.buckets WHERE id = $1', [BUCKET]);
      assert.equal(bucket.public, false);
      assert.equal(Number(bucket.file_size_limit), 52428800);
      assert.ok(!bucket.allowed_mime_types.some((type) => /svg|html/.test(type)));
    });

    it('accepts only safe links', async () => {
      assert.deepEqual((await post(ann, { links: ['https://github.com/a/b'] })).links, ['https://github.com/a/b']);
      for (const link of ['javascript:alert(1)', 'http://a.example', 'https://a b.example', 'https://']) await assert.rejects(post(ann, { links: [link] }), /https/);
      await assert.rejects(post(ann, { links: Array(6).fill('https://a.example') }), /5 links/);
      await assert.rejects(post(ann, { title: ' ' }), /check constraint/);
      await assert.rejects(post(ann, { kind: 'SECRET' }), /check constraint/);
    });

    it('lets people change only their own posts, and leadership remove any', async () => {
      const { id } = await post(ann);
      const edit = (user) => changed(user, "UPDATE public.project_posts SET title = 'Changed' WHERE id = $1", [id]);
      const remove = (user, postId = id) => changed(user, 'DELETE FROM public.project_posts WHERE id = $1', [postId]);
      assert.deepEqual([await edit(ben), await edit(founder), await edit(ann)], [0, 0, 1]);
      await assert.rejects(t.as(ann, 'UPDATE public.project_posts SET author_id = $1 WHERE id = $2', [ben.id, id]), DENIED);
      await assert.rejects(t.as(ann, "UPDATE public.project_posts SET created_at = now() WHERE id = $1", [id]), DENIED);
      assert.deepEqual([await remove(ben), await remove(cat), await remove(advisor), await remove(ann)], [0, 0, 0, 1]);
      for (const user of [founder, admin]) assert.equal(await remove(user, (await post(ann)).id), 1);

      const last = await post(ben);
      await t.query('DELETE FROM public.project_members WHERE user_id = $1', [ben.id]);
      assert.equal(await changed(ben, "UPDATE public.project_posts SET title = 'Left' WHERE id = $1", [last.id]), 0);
      assert.equal(await remove(ben, last.id), 1, 'people can always take their own words back');
    });

    it('queues files for removal when they leave a post, or the post or project goes', async () => {
      const [one, two] = [await upload(ann), await upload(ann)];
      const { id } = await post(ann, { media: [one, two] });
      await t.as(ann, 'UPDATE public.project_posts SET media = $1 WHERE id = $2', [[two], id]);
      assert.deepEqual(await pending(ann), [one]);
      assert.equal(await seesFile(cat, one), false);
      await t.as(founder, 'DELETE FROM public.project_posts WHERE id = $1', [id]);
      assert.deepEqual(await pending(founder), [two]);
      assert.equal(await changed(founder, 'DELETE FROM storage.objects WHERE name = $1', [two]), 1);

      const three = await upload(ann);
      await post(ann, { media: [three] });
      await t.as(admin, 'DELETE FROM public.projects WHERE id = $1', [project]);
      assert.ok((await pending(admin)).includes(three));
      assert.equal((await t.query('SELECT 1 FROM public.project_posts WHERE project_id = $1', [project])).rows.length, 0);
    });

    it('finds uploads that never became a post', async () => {
      const id = (await t.query("INSERT INTO public.projects (name, owner_id) VALUES ('Third', $1) RETURNING id", [ann.id])).rows[0].id;
      const [used, unused] = [await upload(ann, id), await upload(ann, id)];
      await post(ann, { project: id, media: [used] });
      await t.query("UPDATE storage.objects SET created_at = now() - interval '2 days' WHERE name = ANY ($1)", [[used, unused]]);
      await t.as(founder, 'SELECT * FROM public.check_unused_storage(true)');
      const queued = await pending(founder);
      assert.deepEqual([queued.includes(used), queued.includes(unused)], [false, true]);
    });
  });
}

describe('Showcase form rules', () => {
  it('completes and checks links', () => {
    assert.deepEqual(checkLinks('github.com/a/b\n\n https://demo.example/x '), { links: ['https://github.com/a/b', 'https://demo.example/x'], problem: '' });
    for (const text of ['javascript:alert(1)', 'http://a.example', 'not a link', 'localhost']) assert.match(checkLinks(text).problem, /is not/, text);
    assert.match(checkLinks(Array.from({ length: 6 }, (_, i) => `a${i}.example`).join('\n')).problem, /5 links/);
  });

  it('names links by where they really go', () => {
    assert.deepEqual(describeLink('https://github.com/meta/astryx/tree/main'), { isRepository: true, label: 'meta/astryx', host: 'github.com' });
    assert.deepEqual(describeLink('https://www.demo.example/'), { isRepository: false, label: 'demo.example', host: 'demo.example' });
    assert.equal(describeLink('https://github.com@evil.example/a/b').host, 'evil.example');
  });

  it('checks files before they are uploaded', () => {
    const file = (type, mb) => ({ name: 'x', type, size: mb * 1024 * 1024 });
    assert.equal(checkMedia(file('image/png', 9)), '');
    assert.match(checkMedia(file('image/png', 11)), /10 MB/);
    assert.equal(checkMedia(file('video/mp4', 49)), '');
    assert.match(checkMedia(file('video/mp4', 51)), /50 MB/);
    assert.match(checkMedia(file('image/svg+xml', 1)), /photo/);
    assert.deepEqual([mediaTypeOf('a/b/c.mp4'), mediaTypeOf('a/b/c.webp')], ['video', 'image']);
  });
});
