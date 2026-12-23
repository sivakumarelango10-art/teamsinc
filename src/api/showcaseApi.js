import { supabase } from './supabase.js';
import { deleteRow } from './deleteRow.js';
import { cleanUpDeletedFiles } from './storageCleanupApi.js';
import { checkMedia, MEDIA_EXTENSIONS, mediaTypeOf } from '../utils/showcase.js';

const POST_SELECT = '*, author:profiles!project_posts_author_id_fkey(id, full_name, avatar_url)';
const LINK_SECONDS = 6 * 60 * 60;
const files = () => supabase.storage.from('project-showcase');

// A live update loads the posts again. Keeping the links stops it from restarting a playing video.
const knownLinks = new Map();

async function linkFiles(paths) {
  const now = Date.now();
  const missing = paths.filter((path) => !(knownLinks.get(path)?.until > now));
  if (missing.length) {
    const { data, error } = await files().createSignedUrls(missing, LINK_SECONDS);
    if (error) throw error;
    for (const { path, signedUrl } of data) if (signedUrl) knownLinks.set(path, { url: signedUrl, until: now + (LINK_SECONDS / 2) * 1000 });
  }
  return (path) => ({ path, type: mediaTypeOf(path), url: knownLinks.get(path)?.url || null });
}

export const showcaseApi = {
  /** The newest posts, each with { path, type, url } for its photos and videos. */
  async getPosts(projectId, { kind = 'ALL', limit }) {
    let query = supabase.from('project_posts').select(POST_SELECT).eq('project_id', projectId);
    if (kind !== 'ALL') query = query.eq('kind', kind);
    const { data, error } = await query.order('created_at', { ascending: false }).limit(limit + 1);
    if (error) throw error;
    const posts = data.slice(0, limit);
    const toMedia = await linkFiles(posts.flatMap((post) => post.media));
    return { posts: posts.map((post) => ({ ...post, media: post.media.map(toMedia) })), hasMore: data.length > limit };
  },

  /** Creates a post, or changes the one with this id. `media` holds stored paths and new files, in order. */
  async savePost({ id, projectId, authorId, media, ...fields }) {
    const uploaded = [];
    try {
      const paths = [];
      for (const item of media) {
        if (typeof item === 'string') {
          paths.push(item);
          continue;
        }
        const problem = checkMedia(item);
        if (problem) throw new Error(problem);
        const path = `${projectId}/${authorId}/${crypto.randomUUID()}.${MEDIA_EXTENSIONS[item.type]}`;
        const { error } = await files().upload(path, item, { contentType: item.type });
        if (error) throw new Error(`"${item.name}" could not be uploaded. Please try again.`);
        uploaded.push(path);
        paths.push(path);
      }
      const post = { ...fields, media: paths };
      const { error } = await (id
        ? supabase.from('project_posts').update(post).eq('id', id).select('id').single()
        : supabase.from('project_posts').insert({ ...post, project_id: projectId, author_id: authorId }).select('id').single());
      if (error) throw error;
    } catch (err) {
      if (uploaded.length) {
        const { error } = await files().remove(uploaded); // nobody could find them without a post
        if (error) console.error('Uploaded files of the unsaved post remain until the next storage check:', error);
      }
      throw err;
    }
    cleanUpDeletedFiles();
  },

  async deletePost(id) {
    await deleteRow('project_posts', id);
    cleanUpDeletedFiles();
  }
};
