import React, { useCallback, useEffect, useState } from 'react';
import { Archive, ArrowLeft, CheckCircle2, Pencil, Star, Trash2 } from 'lucide-react';
import { knowledgeApi } from '../../api/knowledgeApi';
import { useAuth } from '../../hooks/useAuth';
import { useLoaded } from '../../hooks/useLoaded';
import { diffLines, shortenDiff } from '../../utils/textDiff';
import { describeError, showError } from '../../utils/notices';
import ConfirmModal from '../common/ConfirmModal';
import MarkdownRenderer from '../common/MarkdownRenderer';
import { FIELD } from '../common/FormDialog';
import { ActionButton, Ago, Chip, FileList, Heading, History, PANEL, Person, QUIET, RecordDialog, Select, showDay, showTime } from '../workspace/ui';
import { ArticleText } from './ArticleText';
import { CATEGORY_LABELS } from './knowledgeText';

const HISTORY = {
  'article.published': ({ detail }) => `published version ${detail.version}${detail.note ? `: ${detail.note}` : ''}`,
  'article.archived': () => 'archived it', 'article.restored': () => 'took it out of the archive', 'article.confirmed': ({ detail }) => `checked that it is still right, next check on ${showDay(detail.next)}`
};
const LINE = { same: 'text-neutral-300', added: 'bg-emerald-500/10 text-emerald-300', removed: 'bg-red-500/10 text-red-300 line-through decoration-red-500/40' };
const SIGN = { same: ' ', added: '+', removed: '-' };

/** An older version, compared with any other one. */
const VersionsDialog = ({ article, canRestore, onRestored, onClose }) => {
  const [older, setOlder] = useState(() => String(article.versions[1]?.version || article.version));
  const [newer, setNewer] = useState(String(article.version));
  const [shown, setShown] = useState(null);
  const options = article.versions.map(({ version, title, at }) => [version, `Version ${version}, ${showDay(at)}: ${title}`]);
  const compare = async () => {
    const [from, to] = await Promise.all([knowledgeApi.getVersion(article.id, older), knowledgeApi.getVersion(article.id, newer)]);
    setShown({ from: from.version, to: to.version, lines: shortenDiff(diffLines(`# ${from.title}\n${from.body}`, `# ${to.title}\n${to.body}`)) });
  };
  return (
    <RecordDialog wide title="Versions" subtitle={article.title} onClose={onClose} footer={canRestore && Number(older) !== article.version && <ActionButton failure="This version could not be brought back." onAction={async () => { await knowledgeApi.restoreVersion(article.id, older); onRestored(); }}>Use version {older} as a new draft</ActionButton>}>
      <ul className="space-y-2 text-xs text-neutral-300">
        {article.versions.map(({ version, note, at, author }) => <li key={version} className="flex flex-wrap items-center gap-x-3 gap-y-1"><span className="font-bold tabular-nums text-white">Version {version}</span><Person person={author} fallback="Former member" /><span className="text-neutral-400">{showTime(at)}</span>{note && <span className="basis-full text-neutral-300">{note}</span>}</li>)}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        <Select label="Older version" value={older} onChange={setOlder} options={options} className="flex-1 basis-48" /><span className="text-xs text-neutral-400">compared with</span><Select label="Newer version" value={newer} onChange={setNewer} options={options} className="flex-1 basis-48" />
        <ActionButton failure="The versions could not be compared." onAction={compare} disabled={older === newer}>Compare</ActionButton>
      </div>
      {shown && (
        <div className="overflow-x-auto rounded-xl border border-neutral-800 py-2 font-mono text-xs leading-relaxed" role="region" aria-label={`Changes from version ${shown.from} to ${shown.to}`} tabIndex={0}>
          {shown.lines.map((line, index) => (line.type === 'skipped'
            ? <p key={index} className="my-1 bg-neutral-900 px-3 py-1 font-sans text-[11px] text-neutral-400">{line.count} equal {line.count === 1 ? 'line' : 'lines'}</p>
            : <p key={index} className={`whitespace-pre-wrap break-words px-3 ${LINE[line.type]}`}><span className="sr-only">{{ added: 'Added: ', removed: 'Removed: ' }[line.type]}</span><span aria-hidden="true" className="mr-2 select-none">{SIGN[line.type]}</span>{line.text}</p>))}
        </div>
      )}
    </RecordDialog>
  );
};

/** The summary that is kept with the published text. The person who published it has it written when they come back to the article. */
const Summary = ({ article, reload }) => {
  const { profile } = useAuth();
  const [problem, setProblem] = useState('');
  const mayWrite = article.canEdit && !article.isArchived;
  const isMissing = mayWrite && article.summary === null && article.body.trim().length > 600 && article.publishedBy?.id === profile?.id;
  const [isWriting, setIsWriting] = useState(isMissing);
  useEffect(() => {
    if (!isMissing) return undefined;
    let isOpen = true;
    setIsWriting(true);
    knowledgeApi.summarize(article.id).then(reload).catch((err) => { if (isOpen) setProblem(describeError(err, 'The AI could not write a summary.')); }).finally(() => { if (isOpen) setIsWriting(false); });
    return () => { isOpen = false; };
  }, [isMissing, article.id, article.version, reload]);
  const write = async () => { await knowledgeApi.summarize(article.id, true); setProblem(''); await reload(); };
  const button = 'font-semibold text-sky-300 hover:underline disabled:opacity-50';

  if (isWriting && !article.summary) return <p role="status" className="mb-6 text-xs text-neutral-400">The AI writes a summary of this version.</p>;
  if (!article.summary) return mayWrite && article.body.trim() && <p className="mb-6 text-xs text-neutral-400">{problem && <span role="alert">{problem} </span>}<ActionButton className={button} failure="The AI could not write a summary." onAction={write}>Write a summary</ActionButton></p>;
  return (
    <section aria-label="Summary" className="mb-7 rounded-xl border border-neutral-800 bg-neutral-900/50 px-4 py-3.5 text-sm">
      <MarkdownRenderer content={article.summary} />
      <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-neutral-400">Summary by the AI, from the text below.
        {mayWrite && <><ActionButton className={button} failure="The AI could not write a summary." onAction={write}>Write it again</ActionButton><ActionButton className={button} failure="The summary could not be removed." onAction={async () => { await knowledgeApi.removeSummary(article.id); await reload(); }}>Remove</ActionButton></>}
      </p>
    </section>
  );
};

const RelatedArticles = ({ article, onOpen }) => {
  const load = useCallback(() => knowledgeApi.findSimilar({ id: article.id, title: article.title, body: article.body }), [article.id, article.title, article.body]);
  const { data } = useLoaded(load, { failure: 'Related articles could not be loaded.' });
  if (!data?.length) return null;
  return (
    <div className="space-y-2"><Heading>Related articles</Heading>
      <ul className="space-y-1.5">{data.map((item) => <li key={item.id}><button type="button" onClick={() => onOpen(item.id)} className="text-left font-semibold text-sky-300 hover:underline">{item.title}</button><span className="block text-neutral-400">{item.spaceName}{item.isDuplicate && ', very similar'}</span></li>)}</ul>
    </div>
  );
};

export const ArticleReader = ({ article, onEdit, onBack, onOpen, onRemoved, reload }) => {
  const { isFounder, isAdmin, profile } = useAuth();
  const [dialog, setDialog] = useState('');
  const [comment, setComment] = useState('');
  const { draft } = article;
  const canDelete = article.canEdit && (isFounder || isAdmin || article.owner?.id === profile?.id);
  // Somebody who decides about a draft reads the draft, not the old text.
  const isReview = Boolean(draft && !draft.isMine);
  const shown = isReview || !article.version ? draft || article : article;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={onBack} className={QUIET}><ArrowLeft className="h-3.5 w-3.5" /> All articles</button>
        <span className="flex-1" />
        <ActionButton aria-pressed={article.isFavourite} failure="This could not be saved." onAction={async () => { await knowledgeApi.setFavourite(article.id, !article.isFavourite); await reload(); }}><Star className={`h-3.5 w-3.5 ${article.isFavourite ? 'fill-current text-amber-300' : ''}`} /> {article.isFavourite ? 'Favourite' : 'Add to favourites'}</ActionButton>
        {article.canEdit && !article.isArchived && !article.editedBy && !isReview && draft?.requestStatus !== 'PENDING' && <button type="button" className={QUIET} onClick={onEdit}><Pencil className="h-3.5 w-3.5" /> {draft ? 'Go on with the draft' : 'Change'}</button>}
      </div>

      {article.isArchived && <p className="rounded-xl border border-neutral-800 px-4 py-3 text-xs text-neutral-300">This article is in the archive. Readers do not see it.</p>}
      {article.editedBy && <p className="rounded-xl border border-neutral-800 px-4 py-3 text-xs text-neutral-300">{article.editedBy} is changing this article at the moment.</p>}
      {draft?.requestStatus === 'PENDING' && <p className="rounded-xl border border-sky-500/30 bg-sky-500/10 px-4 py-3 text-xs text-sky-300">{isReview ? 'This is the draft that waits for a decision.' : 'Your draft waits for approval.'} <a className="font-semibold underline" href={`/requests?request=${draft.requestId}`}>Open the request</a></p>}
      {draft?.requestStatus === 'CHANGES_REQUESTED' && draft.isMine && <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-300">Changes were asked for. <a className="font-semibold underline" href={`/requests?request=${draft.requestId}`}>Read why</a>, then go on with the draft.</p>}
      {article.isOutdated && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-300">
          <span>This article should have been checked on {showDay(article.reviewDueOn)}. It may be out of date.</span>
          {article.canEdit && <ActionButton failure="This could not be saved." done="Thank you. The next check is planned." onAction={async () => { await knowledgeApi.confirm(article.id); await reload(); }}><CheckCircle2 className="h-3.5 w-3.5" /> It is still right</ActionButton>}
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_17rem]">
        <article className={`${PANEL} min-w-0 p-5 sm:p-8`}>
          <h1 className="break-words text-2xl font-extrabold tracking-tight text-white sm:text-3xl">{shown.title}</h1>
          <p className="mb-6 mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-neutral-400"><Chip>{CATEGORY_LABELS[shown.category]}</Chip>{article.publishedAt ? <><Person person={article.publishedBy} fallback="Former member" /><Ago at={article.publishedAt} /></> : <Chip tone="info">Draft</Chip>}</p>
          {shown === article && article.version > 0 && <Summary article={article} reload={reload} />}
          {shown.body.trim() ? <ArticleText body={shown.body} files={article.files} /> : <p className="text-sm text-neutral-400">There is no text yet.</p>}
        </article>

        <aside className="min-w-0 space-y-5 text-xs">
          <div className="space-y-2"><Heading>About this article</Heading>
            <p className="text-neutral-300">In {article.spaceName}. {article.owner ? <>Looked after by <Person person={article.owner} />.</> : 'Nobody looks after it.'}</p>
            {article.version > 0 && <button type="button" className="font-semibold text-sky-300 hover:underline" onClick={() => setDialog('versions')}>Version {article.version}, all versions</button>}
            {shown.tags.length > 0 && <p className="flex flex-wrap gap-1.5">{shown.tags.map((tag) => <Chip key={tag}>{tag}</Chip>)}</p>}
          </div>
          {shown.body.trim() && <RelatedArticles article={{ id: article.id, title: shown.title, body: shown.body }} onOpen={onOpen} />}
          {article.files.length > 0 && <div className="space-y-2"><Heading>Files</Heading><FileList files={article.files} /></div>}
          {article.canEdit && article.version > 0 && (
            <div className="flex flex-wrap gap-2">
              <ActionButton failure="This could not be saved." onAction={async () => { await knowledgeApi.archive(article.id, !article.isArchived); await reload(); }}><Archive className="h-3.5 w-3.5" /> {article.isArchived ? 'Take out of the archive' : 'Archive'}</ActionButton>
              {canDelete && <button type="button" className={QUIET} onClick={() => setDialog('delete')}><Trash2 className="h-3.5 w-3.5" /> Delete</button>}
            </div>
          )}
        </aside>
      </div>

      {article.version > 0 && (
        <section className="space-y-3"><Heading>Comments</Heading>
          {article.comments.map((item) => (
            <div key={item.id} className="text-xs text-neutral-200">
              <p className="flex flex-wrap items-center gap-2"><Person person={item.author} fallback="Former member" /><span className="text-[11px] text-neutral-400"><Ago at={item.at} /></span>
                {(article.canEdit || item.author?.id === profile?.id) && <ActionButton className="text-[11px] text-neutral-400 underline hover:text-white" failure="The comment could not be deleted." onAction={async () => { await knowledgeApi.removeComment(article.id, item.id); await reload(); }}>Delete</ActionButton>}</p>
              <p className="mt-1 whitespace-pre-wrap break-words pl-7 leading-relaxed">{item.body}</p>
            </div>
          ))}
          <div className="flex items-end gap-2">
            <textarea rows={1} maxLength={4000} value={comment} onChange={(e) => setComment(e.target.value)} aria-label="Write a comment" placeholder="Ask or add something" className={FIELD} />
            <ActionButton className={`${QUIET} shrink-0`} disabled={!comment.trim()} failure="The comment could not be sent." onAction={async () => { await knowledgeApi.comment(article.id, comment); setComment(''); await reload(); }}>Send</ActionButton>
          </div>
        </section>
      )}
      {article.history.length > 0 && <section className="space-y-3"><Heading>History</Heading><History entries={article.history} words={(entry) => HISTORY[entry.action]?.(entry)} /></section>}

      {dialog === 'versions' && <VersionsDialog article={article} canRestore={article.canEdit && !draft && !article.editedBy && !article.isArchived} onRestored={() => { setDialog(''); onEdit(); }} onClose={() => setDialog('')} />}
      <ConfirmModal isOpen={dialog === 'delete'} title="Delete this article?" message="The text, all its versions, comments and files are deleted. This cannot be undone. Archive it if you may need it later." onCancel={() => setDialog('')}
        onConfirm={async () => { try { await knowledgeApi.removeArticle(article.id); onRemoved(); } catch (err) { showError(err, 'The article could not be deleted.'); setDialog(''); } }} />
    </div>
  );
};
