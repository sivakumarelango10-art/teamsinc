import React, { useCallback, useEffect, useRef, useState } from 'react';
import { format, formatDistanceToNow } from 'date-fns';
import { ExternalLink, FolderGit2, Images, Pencil, Plus, Trash2 } from 'lucide-react';
import { showcaseApi } from '../../api/showcaseApi';
import { useRealtime } from '../../hooks/useRealtime';
import { describeLink, POST_KINDS } from '../../utils/showcase';
import { describeError, showNotice } from '../../utils/notices';
import Avatar from '../common/Avatar';
import ConfirmModal from '../common/ConfirmModal';
import LoadingSpinner from '../common/LoadingSpinner';
import PersonLink from '../common/PersonLink';
import { ShowcaseMedia } from './ShowcaseMedia';
import { ShowcasePostForm } from './ShowcasePostForm';
import { Badge, EmptyState, panelClass, primaryButton, quietButton } from './ui';

const PAGE = 10;
const FILTERS = [{ value: 'ALL', label: 'All' }, ...POST_KINDS];
const iconButton = 'rounded-lg p-2 text-neutral-500 hover:bg-neutral-800 hover:text-white';

function Post({ post, onEdit, onDelete }) {
  const author = post.author?.full_name || 'Former member';
  return (
    <article className={panelClass + ' overflow-hidden'} aria-label={post.title}>
      <header className="flex items-center gap-3 p-4">
        <Avatar src={post.author?.avatar_url} name={author} rounded="rounded-full" />
        <div className="min-w-0 flex-1">
          <PersonLink person={post.author} className="block truncate text-xs font-semibold text-white">{author}</PersonLink>
          <p className="mt-0.5 text-[11px] text-neutral-500">
            <time dateTime={post.created_at} title={format(new Date(post.created_at), 'PPp')}>{formatDistanceToNow(new Date(post.created_at), { addSuffix: true })}</time>
            {post.updated_at !== post.created_at && ' (edited)'}
          </p>
        </div>
        <Badge label={POST_KINDS.find((kind) => kind.value === post.kind)?.label} />
        {onEdit && <button type="button" onClick={onEdit} aria-label={'Edit ' + post.title} className={iconButton}><Pencil className="h-3.5 w-3.5" /></button>}
        {onDelete && <button type="button" onClick={onDelete} aria-label={'Delete ' + post.title} className={iconButton}><Trash2 className="h-3.5 w-3.5" /></button>}
      </header>
      <div className="px-4 pb-4">
        <h3 className="break-words text-lg font-bold leading-snug text-white">{post.title}</h3>
        {post.body && <p className="mt-1.5 whitespace-pre-line break-words text-sm leading-relaxed text-neutral-300">{post.body}</p>}
      </div>
      <ShowcaseMedia media={post.media} title={post.title} />
      {post.links.length > 0 && (
        <ul className="flex flex-wrap gap-2 p-4">
          {post.links.map((link) => {
            const { isRepository, label, host } = describeLink(link);
            const Icon = isRepository ? FolderGit2 : ExternalLink;
            return (
              <li key={link} className="max-w-full">
                <a href={link} target="_blank" rel="noopener noreferrer" title={link} className={quietButton + ' max-w-full'}>
                  <Icon className="h-4 w-4 shrink-0" /><span className="truncate">{label}</span>{isRepository && <span className="font-normal text-neutral-500">{host}</span>}
                </a>
              </li>
            );
          })}
        </ul>
      )}
    </article>
  );
}

/** What the team shows the whole workspace. The database decides who may post, change and delete. */
export function ProjectShowcase({ projectId, currentUserId, canPost, canModerate }) {
  const [kind, setKind] = useState('ALL');
  const [limit, setLimit] = useState(PAGE);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [form, setForm] = useState(null); // { post? }
  const [toDelete, setToDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const requestRef = useRef(0);

  const load = useCallback(async () => {
    const request = ++requestRef.current;
    try {
      const next = await showcaseApi.getPosts(projectId, { kind, limit });
      if (request !== requestRef.current) return;
      setResult(next);
      setError('');
    } catch (err) {
      console.error('Failed to load the showcase:', err);
      if (request === requestRef.current) setError(describeError(err, 'The showcase could not be loaded.'));
    }
  }, [projectId, kind, limit]);
  useEffect(() => { load(); }, [load]);
  useRealtime('project_posts', load);

  const deletePost = async () => {
    setDeleting(true);
    try {
      await showcaseApi.deletePost(toDelete.id);
      showNotice('Post deleted.');
      setToDelete(null);
      await load();
    } catch (err) {
      console.error('Failed to delete the post:', err);
      showNotice(describeError(err, 'The post could not be deleted.'), 'error');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-2xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="Show posts of type" className="flex max-w-full gap-1.5 overflow-x-auto pb-1">
          {FILTERS.map(({ value, label }) => (
            <button key={value} type="button" aria-pressed={kind === value} onClick={() => { setKind(value); setLimit(PAGE); }} className={'shrink-0 rounded-full border px-3 py-1.5 text-[11px] font-semibold transition ' + (kind === value ? 'border-white bg-white text-black' : 'border-neutral-800 text-neutral-400 hover:text-white')}>{label}</button>
          ))}
        </div>
        {canPost && <button type="button" onClick={() => setForm({})} className={primaryButton}><Plus className="h-3.5 w-3.5" /> New post</button>}
      </div>

      {error && <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-red-900/60 bg-red-950/30 p-3 text-xs text-red-300">{error}<button type="button" onClick={load} className={quietButton}>Try again</button></div>}
      {!result && !error && <LoadingSpinner text="Loading the showcase..." />}
      {result?.posts.length === 0 && (
        <div className={panelClass}>
          <EmptyState icon={Images} title={kind === 'ALL' ? 'Nothing to show yet' : 'No posts of this type'}>
            {kind !== 'ALL' ? 'Choose another type to see more.' : canPost ? 'Publish photos, videos, links or news for the whole workspace.' : 'Posts of the project team appear here.'}
          </EmptyState>
        </div>
      )}
      {result?.posts.map((post) => {
        const isOwn = post.author_id === currentUserId;
        return <Post key={post.id} post={post} onEdit={isOwn && canPost ? () => setForm({ post }) : null} onDelete={isOwn || canModerate ? () => setToDelete(post) : null} />;
      })}
      {result?.hasMore && <div className="flex justify-center"><button type="button" onClick={() => setLimit((current) => current + PAGE)} className={quietButton}>Show older posts</button></div>}

      {form && <ShowcasePostForm projectId={projectId} authorId={currentUserId} initial={form.post} onClose={() => setForm(null)} onSaved={() => { showNotice(form.post ? 'Post updated.' : 'Post published.'); load(); }} />}
      <ConfirmModal
        isOpen={Boolean(toDelete)}
        title="Delete this post?"
        message={toDelete?.media.length ? 'The post and its photos and videos will be deleted for everyone.' : 'The post will be deleted for everyone.'}
        loading={deleting}
        onConfirm={deletePost}
        onCancel={() => setToDelete(null)}
      />
    </div>
  );
}
