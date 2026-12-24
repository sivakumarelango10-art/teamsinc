import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { BookOpen, FolderPlus, Pencil, Plus, Settings2, Star, Trash2 } from 'lucide-react';
import { knowledgeApi } from '../../api/knowledgeApi';
import { ArticleEditor } from '../../components/knowledge/ArticleEditor';
import { Insights } from '../../components/knowledge/Insights';
import { ArticleReader } from '../../components/knowledge/ArticleReader';
import { ACCESS_LABELS, CATEGORY_LABELS, folderTree } from '../../components/knowledge/knowledgeText';
import { FolderDialog, SpaceDialog } from '../../components/knowledge/SpaceForms';
import ConfirmModal from '../../components/common/ConfirmModal';
import { FIELD, Field, FormDialog } from '../../components/common/FormDialog';
import { Ago, Chip, Loaded, Nothing, Page, PANEL, Person, PRIMARY, QUIET, SearchField, Select, Tabs } from '../../components/workspace/ui';
import { useAuth } from '../../hooks/useAuth';
import { useLoaded } from '../../hooks/useLoaded';
import { showError } from '../../utils/notices';

const BOXES = [['all', 'All articles'], ['favourites', 'Favourites'], ['recent', 'Recently read'], ['drafts', 'My drafts'], ['reviews', 'To approve'], ['outdated', 'To check again'], ['archived', 'Archive']];
const EMPTY = {
  all: ['No articles yet', 'Write down what people ask again and again: how you work, what you decided, where things are.'], favourites: ['No favourites', 'Open an article and add it to your favourites. You hear about it when it changes.'],
  recent: ['Nothing read yet', 'Articles you open appear here.'], drafts: ['No drafts', 'What you are writing appears here until you publish it.'], reviews: ['Nothing to approve', 'Drafts that wait for your decision appear here.'],
  outdated: ['Everything is up to date', 'Articles whose check is due appear here.'], archived: ['The archive is empty', 'Archived articles appear here for the people who can change them.']
};

const NewArticleDialog = ({ spaces, start, onCreated, onClose }) => {
  const [spaceId, setSpaceId] = useState(start.spaceId || spaces[0].id);
  const [folderId, setFolderId] = useState(start.folderId || '');
  const [title, setTitle] = useState('');
  const space = spaces.find(({ id }) => id === spaceId) || spaces[0];
  return (
    <FormDialog title="New article" submitLabel="Start writing" failure="The article could not be created." canSubmit={title.trim().length > 1} onSubmit={async () => onCreated(await knowledgeApi.createArticle({ spaceId: space.id, folderId, title, body: '' }))} onClose={onClose}>
      <Field label="Title"><input data-autofocus required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} className={FIELD} /></Field>
      <Field label="Space"><select value={space.id} onChange={(e) => { setSpaceId(e.target.value); setFolderId(''); }} className={FIELD}>{spaces.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></Field>
      {space.folders.length > 0 && <Field label="Folder" optional><select value={folderId} onChange={(e) => setFolderId(e.target.value)} className={FIELD}><option value="">No folder</option>{folderTree(space.folders).map(({ id, path }) => <option key={id} value={id}>{path}</option>)}</select></Field>}
      <p className="text-xs leading-relaxed text-neutral-400">Only you see the draft until you publish it.</p>
    </FormDialog>
  );
};

const Knowledge = () => {
  const { isFounder, isAdmin } = useAuth();
  const [params, setParams] = useSearchParams();
  const articleId = params.get('article');
  const isWriting = params.get('write') === '1';
  const box = params.get('box') || 'all';
  const [spaceId, folderId, category, tag] = ['space', 'folder', 'category', 'tag'].map((name) => params.get(name) || '');
  const [search, setSearch] = useState(params.get('search') || '');
  const [words, setWords] = useState(search);
  const [dialog, setDialog] = useState(null);
  useEffect(() => { const timer = setTimeout(() => setWords(search.trim()), 300); return () => clearTimeout(timer); }, [search]);
  // Counted when the person stops typing for a while, so half words do not appear in the figures.
  useEffect(() => {
    if (words.length < 3) return undefined;
    const timer = setTimeout(() => knowledgeApi.recordSearch(words).catch((err) => console.error('The search could not be counted:', err)), 2500);
    return () => clearTimeout(timer);
  }, [words]);
  const change = (values) => setParams((prev) => { const next = new URLSearchParams(prev); Object.entries(values).forEach(([key, value]) => (value ? next.set(key, value) : next.delete(key))); return next; });

  const spacesState = useLoaded(knowledgeApi.getSpaces, { tables: ['kb_spaces'], failure: 'The spaces could not be loaded.' });
  const spaces = spacesState.data || [];
  const rights = useLoaded(knowledgeApi.canCreateSpace, { failure: 'Your rights could not be checked.' });
  const loadList = useCallback(() => knowledgeApi.getArticles({ box, space: spaceId, folder: folderId, category, tag, search: words }), [box, spaceId, folderId, category, tag, words]);
  const list = useLoaded(loadList, { tables: ['kb_articles'], failure: 'The articles could not be loaded.' });
  const loadArticle = useCallback(() => (articleId ? knowledgeApi.getArticle(articleId) : Promise.resolve(null)), [articleId]);
  // While somebody writes, a change elsewhere must not replace what is in the editor.
  const one = useLoaded(loadArticle, { tables: articleId && !isWriting ? ['kb_articles', 'kb_comments', 'requests'] : [], failure: 'The article could not be opened.' });
  const article = one.data?.id === articleId ? one.data : null;

  const maySpace = isFounder || isAdmin || rights.data;
  const writable = spaces.filter(({ canEdit }) => canEdit);
  const space = spaces.find(({ id }) => id === spaceId);
  const canManageSpace = space?.canEdit && (isFounder || isAdmin || space.isMine);
  const refresh = () => Promise.all([spacesState.reload(), list.reload()]);
  const backToList = () => { change({ article: '', write: '' }); refresh(); };

  if (articleId) {
    return (
      <div className="mx-auto w-full max-w-5xl pb-20">
        <Loaded {...one} isEmpty={!article} empty={null}>
          {article && (isWriting && (article.canEdit && (!article.draft || article.draft.isMine))
            ? <ArticleEditor key={article.id} article={article} space={spaces.find(({ id }) => id === article.spaceId) || { folders: [] }} onPublished={() => { change({ write: '' }); one.reload(); }} onClose={() => { change({ write: '' }); one.reload(); }} onDiscarded={(isDeleted) => { if (isDeleted) backToList(); else { change({ write: '' }); one.reload(); } }} />
            : <ArticleReader key={article.id} article={article} reload={one.reload} onEdit={async () => { await one.reload(); change({ write: '1' }); }} onBack={backToList} onOpen={(id) => change({ article: id })} onRemoved={backToList} />)}
        </Loaded>
        {!article && one.error && <button type="button" className={`${QUIET} mt-4`} onClick={backToList}>All articles</button>}
      </div>
    );
  }

  return (
    <Page wide title="Knowledge base" description="How your team works, written down once. The Copilot answers from the articles you can read, with a link to each one."
      actions={<>
        {writable.length > 0 && <button type="button" className={QUIET} onClick={() => setDialog({ type: 'insights' })}>How it is used</button>}
        {maySpace && <button type="button" className={QUIET} onClick={() => setDialog({ type: 'space' })}>New space</button>}
        {writable.length > 0 && <button type="button" className={PRIMARY} onClick={() => setDialog({ type: 'article' })}><Plus className="h-4 w-4" /> New article</button>}
      </>}>
      <Loaded {...spacesState} isEmpty={!spaces.length} empty={<Nothing icon={BookOpen} title="There is no space yet" action={maySpace && <button type="button" className={PRIMARY} onClick={() => setDialog({ type: 'space' })}>Create a space</button>}>A space holds articles for the same readers: everybody, a department, a project or chosen people. Department managers and project owners can create one for their people.</Nothing>}>
        <div className="grid gap-5 lg:grid-cols-[14rem_minmax(0,1fr)]">
          <nav aria-label="Spaces" className="min-w-0">
            <div className="lg:hidden"><Select label="Space" value={spaceId} onChange={(value) => change({ space: value, folder: '' })} options={[['', 'All spaces'], ...spaces.map(({ id, name }) => [id, name])]} className="w-full" /></div>
            <ul className="hidden space-y-0.5 lg:block">
              {[{ id: '', name: 'All spaces' }, ...spaces].map(({ id, name, articles }) => (
                <li key={id}>
                  <button type="button" aria-current={spaceId === id ? 'true' : undefined} onClick={() => change({ space: id, folder: '' })} className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-semibold transition ${spaceId === id ? 'bg-neutral-900 text-white' : 'text-neutral-300 hover:bg-neutral-900'}`}><span className="min-w-0 flex-1 truncate">{name}</span>{articles > 0 && <span className="tabular-nums text-neutral-400">{articles}</span>}</button>
                  {spaceId === id && space?.folders.length > 0 && (
                    <ul className="my-1 space-y-0.5">{folderTree(space.folders).map((folder) => <li key={folder.id}><button type="button" aria-current={folderId === folder.id ? 'true' : undefined} onClick={() => change({ folder: folderId === folder.id ? '' : folder.id })} style={{ paddingLeft: `${1.5 + folder.depth * 0.75}rem` }} className={`w-full truncate rounded-lg py-1.5 pr-3 text-left text-xs transition ${folderId === folder.id ? 'bg-neutral-900 text-white' : 'text-neutral-400 hover:text-white'}`}>{folder.name}</button></li>)}</ul>
                  )}
                </li>
              ))}
            </ul>
          </nav>

          <div className="min-w-0 space-y-4">
            {space && (
              <div className="flex flex-wrap items-center gap-2 text-xs text-neutral-400">
                <p className="min-w-0 flex-1 basis-60">{space.description && <span className="text-neutral-200">{space.description} </span>}{space.access === 'DEPARTMENT' ? `For ${space.departmentName}.` : space.access === 'PROJECT' ? `For the team of ${space.projectName}.` : `${ACCESS_LABELS[space.access]}.`}{space.needsApproval && ' Articles need approval.'}</p>
                {space.canEdit && <button type="button" className={QUIET} onClick={() => setDialog({ type: 'folder' })}><FolderPlus className="h-3.5 w-3.5" /> New folder</button>}
                {space.canEdit && folderId && <button type="button" className={QUIET} onClick={() => setDialog({ type: 'folder', folder: space.folders.find(({ id }) => id === folderId) })}><Pencil className="h-3.5 w-3.5" /> Folder</button>}
                {space.canEdit && folderId && <button type="button" className={QUIET} onClick={() => setDialog({ type: 'deleteFolder' })} aria-label="Delete this folder"><Trash2 className="h-3.5 w-3.5" /></button>}
                {canManageSpace && <button type="button" className={QUIET} onClick={() => setDialog({ type: 'space', space })}><Settings2 className="h-3.5 w-3.5" /> Space</button>}
                {canManageSpace && <button type="button" className={QUIET} onClick={() => setDialog({ type: 'deleteSpace' })} aria-label="Delete this space"><Trash2 className="h-3.5 w-3.5" /></button>}
              </div>
            )}
            <Tabs label="Articles" value={box} onChange={(value) => change({ box: value === 'all' ? '' : value })} tabs={BOXES} />
            <div className="flex flex-wrap gap-2">
              <SearchField label="Search the titles and texts" value={search} onChange={setSearch} />
              <Select label="Kind" value={category} onChange={(value) => change({ category: value })} options={[['', 'Every kind'], ...Object.entries(CATEGORY_LABELS)]} />
              {tag && <button type="button" className={QUIET} onClick={() => change({ tag: '' })}>Tag: {tag}, remove</button>}
            </div>
            <Loaded {...list} isEmpty={!list.data?.length} empty={words ? <Nothing icon={BookOpen} title="Nothing found">No article you can read fits these words. Try fewer or other words.</Nothing> : <Nothing icon={BookOpen} title={EMPTY[box][0]}>{EMPTY[box][1]}</Nothing>}>
              <ul className={`${PANEL} divide-y divide-neutral-800`}>
                {(list.data || []).map((item) => (
                  <li key={item.id} className="relative flex flex-wrap items-center gap-x-4 gap-y-1.5 px-4 py-3.5 text-xs transition hover:bg-neutral-900/60">
                    <div className="min-w-0 flex-1 basis-64">
                      <button type="button" onClick={() => change({ article: item.id, write: box === 'drafts' && !item.version ? '1' : '' })} className="text-left text-sm font-semibold text-white after:absolute after:inset-0 hover:underline">{item.draftTitle || item.title}</button>
                      {item.snippet?.trim() && <p className="mt-1 line-clamp-2 leading-relaxed text-neutral-300">{item.snippet.replace(/[#*`|]/g, '')}</p>}
                      <p className="mt-1 flex flex-wrap items-center gap-x-2 text-neutral-400"><span>{item.spaceName}</span>{item.publishedAt && <Ago at={item.publishedAt} />}</p>
                    </div>
                    {item.isFavourite && <Star className="h-3.5 w-3.5 fill-current text-amber-300" aria-label="Favourite" />}
                    {item.isOutdated && <Chip tone="warn">Check again</Chip>}{!item.version && <Chip tone="info">Draft</Chip>}<Chip>{CATEGORY_LABELS[item.category]}</Chip>
                    <span className="relative"><Person person={item.owner} fallback="No owner" /></span>
                  </li>
                ))}
              </ul>
            </Loaded>
          </div>
        </div>
      </Loaded>

      {dialog?.type === 'insights' && <Insights onOpen={(id) => { setDialog(null); change({ article: id }); }} onClose={() => setDialog(null)} />}
      {dialog?.type === 'space' && <SpaceDialog space={dialog.space} onSaved={async (id) => { await refresh(); change({ space: id }); }} onClose={() => setDialog(null)} />}
      {dialog?.type === 'folder' && <FolderDialog space={space} folder={dialog.folder} onSaved={refresh} onClose={() => setDialog(null)} />}
      {dialog?.type === 'article' && <NewArticleDialog spaces={writable} start={{ spaceId: space?.canEdit ? spaceId : '', folderId: space?.canEdit ? folderId : '' }} onCreated={({ id }) => change({ article: id, write: '1' })} onClose={() => setDialog(null)} />}
      <ConfirmModal isOpen={dialog?.type === 'deleteFolder'} title="Delete this folder?" message="Its articles stay in the space, without a folder." onCancel={() => setDialog(null)} onConfirm={async () => { try { await knowledgeApi.removeFolder(folderId); change({ folder: '' }); await refresh(); } catch (err) { showError(err, 'The folder could not be deleted.'); } setDialog(null); }} />
      <ConfirmModal isOpen={dialog?.type === 'deleteSpace'} title={`Delete ${space?.name}?`} message="A space can be deleted when it holds no articles." onCancel={() => setDialog(null)} onConfirm={async () => { try { await knowledgeApi.removeSpace(spaceId); change({ space: '', folder: '' }); await refresh(); } catch (err) { showError(err, 'The space could not be deleted.'); } setDialog(null); }} />
    </Page>
  );
};

export default Knowledge;
