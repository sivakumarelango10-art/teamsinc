import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Bold, Code, Heading2, Image, Italic, Link2, List, ListOrdered, Paperclip, Sparkles, Table, Trash2 } from 'lucide-react';
import { knowledgeApi } from '../../api/knowledgeApi';
import { describeError, showError, showNotice } from '../../utils/notices';
import ConfirmModal from '../common/ConfirmModal';
import { FIELD, Field } from '../common/FormDialog';
import { ActionButton, Chip, FileList, PANEL, PRIMARY, QUIET } from '../workspace/ui';
import { ArticleText } from './ArticleText';
import { CATEGORY_LABELS, folderTree } from './knowledgeText';

const SAVE_AFTER_MS = 2000;
// [icon, name, text before, text after, what stands there when nothing is selected, starts a line]
const TOOLS = [
  [Heading2, 'Heading', '## ', '', 'Heading', true], [Bold, 'Bold', '**', '**', 'bold'], [Italic, 'Italic', '*', '*', 'italic'], [List, 'List', '- ', '', 'Point', true], [ListOrdered, 'Numbered list', '1. ', '', 'Step', true],
  [Code, 'Code block', '```\n', '\n```', 'code', true], [Link2, 'Link', '[', '](https://)', 'text'], [Table, 'Table', '| Column | Column |\n| --- | --- |\n| ', ' | Text |', 'Text', true]
];

/** Writes the draft of an article. It is saved while the person types, and readers see it only after publishing. */
export const ArticleEditor = ({ article, space, onPublished, onDiscarded, onClose }) => {
  const { draft } = article;
  const start = draft || article;
  const [values, setValues] = useState({ title: start.title, body: start.body, tags: start.tags.join(', '), category: start.category, folderId: start.folderId || '', note: draft?.note || '' });
  const [files, setFiles] = useState(article.files);
  const [state, setState] = useState(''); // 'waiting' | 'saving' | 'saved' | a message about a failure
  const [isPreview, setIsPreview] = useState(false);
  const [similar, setSimilar] = useState([]);
  const [proposal, setProposal] = useState(null);
  const [isDiscarding, setIsDiscarding] = useState(false);
  const textRef = useRef(null);
  const savedAt = useRef(draft?.updatedAt);
  const saving = useRef(Promise.resolve());
  const isFirst = useRef(true);

  const save = useCallback((next) => {
    // One after the other, so an older text never arrives last.
    saving.current = saving.current.catch(() => {}).then(async () => {
      setState('saving');
      try {
        const saved = await knowledgeApi.saveDraft(article.id, { ...next, tags: next.tags.split(','), savedAt: savedAt.current });
        savedAt.current = saved.draft.updatedAt;
        setState('saved');
      } catch (err) {
        setState(describeError(err, 'The draft could not be saved.'));
        throw err;
      }
    });
    return saving.current;
  }, [article.id]);

  useEffect(() => {
    if (isFirst.current) { isFirst.current = false; return undefined; }
    if (values.title.trim().length < 2) { setState('The article needs a title.'); return undefined; }
    setState('waiting');
    const timer = setTimeout(() => save(values).catch(() => {}), SAVE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [values, save]);
  const set = (field) => (event) => setValues((prev) => ({ ...prev, [field]: event.target.value }));

  const insert = (before, after = '', sample = '', onNewLine = false) => {
    const area = textRef.current;
    const [from, to] = area ? [area.selectionStart, area.selectionEnd] : [values.body.length, values.body.length];
    const { body } = values;
    const lead = onNewLine && from > 0 && body[from - 1] !== '\n' ? '\n' : '';
    const text = body.slice(from, to) || sample;
    setValues((prev) => ({ ...prev, body: `${body.slice(0, from)}${lead}${before}${text}${after}${body.slice(to)}` }));
    requestAnimationFrame(() => { area?.focus(); const at = from + lead.length + before.length; area?.setSelectionRange(at, at + text.length); });
  };
  const upload = (isPicture) => async (event) => {
    const chosen = [...event.target.files];
    event.target.value = '';
    if (!chosen.length) return;
    try {
      const all = await knowledgeApi.addFiles(article.id, chosen);
      const added = all.filter(({ id }) => !files.some((file) => file.id === id));
      setFiles(all);
      if (isPicture) insert(added.map(({ id, name }) => `![${name.replace(/\.\w+$/, '').replace(/[[\]]/g, '')}](file:${id})`).join('\n'), '\n', '', true);
    } catch (err) {
      showError(err, 'The file could not be added.');
    }
  };

  const publish = async () => {
    await save(values);
    const found = (await knowledgeApi.findSimilar({ id: article.id, title: values.title, body: values.body })).filter(({ isDuplicate }) => isDuplicate);
    if (found.length && !similar.length) { setSimilar(found); return false; }
    const { outcome } = await knowledgeApi.publish(article.id);
    showNotice(outcome === 'PUBLISHED' ? 'Published.' : 'Sent for approval. Readers see it when it is approved.');
    onPublished();
    return true;
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 text-xs text-neutral-400" role="status">{{ '': draft ? 'Draft' : 'You are changing the published text', waiting: 'Not saved yet', saving: 'Saving the draft', saved: 'Draft saved. Only you see it.' }[state] ?? <span className="text-red-300">{state}</span>}</p>
        <button type="button" className={QUIET} onClick={() => setIsPreview(!isPreview)}>{isPreview ? 'Write' : 'Preview'}</button>
        <ActionButton failure="The draft could not be saved." onAction={async () => { await save(values); onClose(); }}>Close</ActionButton>
        <ActionButton className={PRIMARY} failure="The article could not be published." onAction={publish} disabled={!values.body.trim() || values.title.trim().length < 2}>{space.needsApproval ? 'Send for approval' : similar.length ? 'Publish anyway' : 'Publish'}</ActionButton>
      </div>
      {similar.length > 0 && <p role="alert" className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs leading-relaxed text-amber-300">There is already an article like this: {similar.map(({ title, spaceName }) => `"${title}" in ${spaceName}`).join(', ')}. Change that one instead, or press the button again to publish a second one.</p>}

      {isPreview ? (
        <article className={`${PANEL} p-5 sm:p-8`}><h1 className="mb-4 text-2xl font-extrabold text-white">{values.title}</h1><ArticleText body={values.body} files={files} /></article>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_17rem]">
          <div className="space-y-3">
            <input value={values.title} maxLength={200} onChange={set('title')} aria-label="Title" placeholder="Title" className={`${FIELD} text-lg font-bold`} />
            <div className={PANEL}>
              <div role="toolbar" aria-label="Formatting" className="flex flex-wrap gap-1 border-b border-neutral-800 p-1.5">
                {TOOLS.map(([Icon, name, ...parts]) => <button key={name} type="button" title={name} aria-label={name} onClick={() => insert(...parts)} className="rounded-lg p-2 text-neutral-300 transition hover:bg-neutral-900 hover:text-white"><Icon className="h-4 w-4" /></button>)}
                <label title="Picture" className="cursor-pointer rounded-lg p-2 text-neutral-300 transition focus-within:outline focus-within:outline-white hover:bg-neutral-900 hover:text-white"><Image className="h-4 w-4" aria-hidden="true" /><span className="sr-only">Picture</span><input type="file" multiple accept="image/jpeg,image/png,image/webp,image/gif" onChange={upload(true)} className="sr-only" /></label>
                <label title="Attach a file" className="cursor-pointer rounded-lg p-2 text-neutral-300 transition focus-within:outline focus-within:outline-white hover:bg-neutral-900 hover:text-white"><Paperclip className="h-4 w-4" aria-hidden="true" /><span className="sr-only">Attach a file</span><input type="file" multiple onChange={upload(false)} className="sr-only" /></label>
              </div>
              <textarea ref={textRef} value={values.body} maxLength={200000} onChange={set('body')} aria-label="Text of the article" placeholder="Write here. Use ## for a heading, - for a list and ** for bold." className="block min-h-[55vh] w-full resize-y bg-transparent p-4 font-mono text-[13px] leading-relaxed text-neutral-100 outline-none placeholder:text-neutral-500" />
            </div>
          </div>
          <aside className="space-y-4">
            <Field label="Kind"><select value={values.category} onChange={set('category')} className={FIELD}>{Object.entries(CATEGORY_LABELS).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></Field>
            <Field label="Folder" optional><select value={values.folderId} onChange={set('folderId')} className={FIELD}><option value="">No folder</option>{folderTree(space.folders).map(({ id, path }) => <option key={id} value={id}>{path}</option>)}</select></Field>
            <Field label="Tags" optional><input value={values.tags} onChange={set('tags')} placeholder="api, release" className={FIELD} /></Field>
            {article.version > 0 && <Field label="What changed" optional><input value={values.note} maxLength={500} onChange={set('note')} className={FIELD} /></Field>}
            <ActionButton className={`${QUIET} w-full`} disabled={!values.body.trim()} failure="The AI could not make a suggestion." onAction={async () => setProposal(await knowledgeApi.assist({ task: 'details', title: values.title, body: values.body }))}><Sparkles className="h-3.5 w-3.5" /> Suggest title and tags</ActionButton>
            {proposal && (
              <div className={`${PANEL} space-y-3 p-3 text-xs`}>
                <p className="text-neutral-400">Suggested by the AI. Choose what fits.</p>
                {proposal.titles.map((title) => <button key={title} type="button" onClick={() => setValues((prev) => ({ ...prev, title }))} className="block w-full rounded-lg border border-neutral-800 px-3 py-2 text-left text-neutral-200 hover:border-neutral-600">{title}</button>)}
                <div className="flex flex-wrap gap-1.5">{proposal.tags.map((tag) => <button key={tag} type="button" aria-label={`Add the tag ${tag}`} onClick={() => setValues((prev) => { const tags = prev.tags.split(',').map((item) => item.trim()).filter(Boolean); return { ...prev, tags: tags.includes(tag) ? prev.tags : [...tags, tag].join(', ') }; })}><Chip>{tag}</Chip></button>)}</div>
              </div>
            )}
            {files.length > 0 && <div><p className="mb-1.5 text-xs font-semibold text-neutral-300">Files</p><FileList files={files} onRemove={async (file) => { await knowledgeApi.removeFile(article.id, file.id); setFiles((prev) => prev.filter(({ id }) => id !== file.id)); }} /></div>}
            <button type="button" onClick={() => setIsDiscarding(true)} className="inline-flex items-center gap-2 text-xs font-semibold text-red-300 hover:underline"><Trash2 className="h-3.5 w-3.5" /> Discard the draft</button>
          </aside>
        </div>
      )}
      <ConfirmModal isOpen={isDiscarding} title="Discard this draft?" message={article.version ? 'The published text stays as it is. What you wrote in the draft is lost.' : 'This article was never published, so it is deleted.'} confirmText="Discard"
        onConfirm={async () => { try { await saving.current.catch(() => {}); if (savedAt.current || !article.version) onDiscarded(await knowledgeApi.discardDraft(article.id)); else onDiscarded(false); } catch (err) { showError(err, 'The draft could not be discarded.'); setIsDiscarding(false); } }} onCancel={() => setIsDiscarding(false)} />
    </div>
  );
};
