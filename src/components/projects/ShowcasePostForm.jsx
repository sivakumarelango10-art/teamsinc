import React, { useEffect, useRef, useState } from 'react';
import { ImagePlus, X } from 'lucide-react';
import { showcaseApi } from '../../api/showcaseApi';
import { checkLinks, checkMedia, MAX_MEDIA, MEDIA_EXTENSIONS, POST_KINDS } from '../../utils/showcase';
import { Field, FIELD, FormDialog } from '../common/FormDialog';
import { Options } from './ui';

export function ShowcasePostForm({ projectId, authorId, initial, onSaved, onClose }) {
  const [form, setForm] = useState({
    kind: initial?.kind || 'UPDATE', title: initial?.title || '', body: initial?.body || '', links: (initial?.links || []).join('\n')
  });
  // Stored files have a path; new ones have the file and a local preview.
  const [media, setMedia] = useState(initial?.media || []);
  const [mediaProblem, setMediaProblem] = useState('');
  const fileInput = useRef(null);
  const previews = useRef([]);
  useEffect(() => () => previews.current.forEach((url) => URL.revokeObjectURL(url)), []);

  const bind = (name) => ({ value: form[name], onChange: (event) => setForm((prev) => ({ ...prev, [name]: event.target.value })) });

  const addFiles = (event) => {
    const chosen = [...event.target.files];
    event.target.value = '';
    const good = chosen.filter((file) => !checkMedia(file));
    const free = MAX_MEDIA - media.length;
    setMediaProblem([
      ...chosen.map(checkMedia).filter(Boolean),
      ...(good.length > free ? [`A post holds at most ${MAX_MEDIA} photos and videos.`] : [])
    ].join(' '));
    const added = good.slice(0, free).map((file) => {
      const url = URL.createObjectURL(file);
      previews.current.push(url);
      return { path: url, file, url, type: file.type.startsWith('video/') ? 'video' : 'image' };
    });
    setMedia((prev) => [...prev, ...added]);
  };

  const submit = async () => {
    const title = form.title.trim();
    if (title.length < 2) throw new Error('Enter a title with at least 2 characters.');
    const { links, problem } = checkLinks(form.links);
    if (problem) throw new Error(problem);
    await showcaseApi.savePost({
      id: initial?.id, projectId, authorId, kind: form.kind, title, body: form.body.trim(), links, media: media.map((item) => item.file || item.path)
    });
    onSaved();
  };

  return (
    <FormDialog title={initial ? 'Edit post' : 'New showcase post'} submitLabel={initial ? 'Save changes' : 'Publish'} failure="The post could not be saved." onSubmit={submit} onClose={onClose}>
      <p className="text-xs leading-relaxed text-neutral-400">Everyone in the workspace can see this post, also people outside the project team.</p>
      <Field label="Type"><select className={FIELD} {...bind('kind')}><Options items={POST_KINDS} /></select></Field>
      <Field label="Title"><input data-autofocus className={FIELD} maxLength={140} {...bind('title')} /></Field>
      <Field label="Text" optional><textarea className={FIELD} rows={4} maxLength={4000} {...bind('body')} /></Field>
      <Field label="Links, one per line" optional><textarea className={FIELD} rows={2} placeholder="github.com/your-team/project" {...bind('links')} /></Field>
      <div className="space-y-2">
        <p className="text-xs font-semibold text-neutral-300">Photos and videos <span className="font-normal text-neutral-500">(optional)</span></p>
        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {media.map((item, index) => (
            <li key={item.path} className="relative aspect-square overflow-hidden rounded-xl border border-neutral-800 bg-black">
              {item.type === 'video' ? <video src={item.url} muted playsInline preload="metadata" className="h-full w-full object-cover" /> : <img src={item.url} alt="" className="h-full w-full object-cover" />}
              <button type="button" onClick={() => setMedia((prev) => prev.filter((other) => other !== item))} aria-label={`Remove ${item.type === 'video' ? 'video' : 'photo'} ${index + 1}`} className="absolute right-1 top-1 rounded-full bg-always-black/80 p-1.5 text-always-white hover:bg-always-black"><X className="h-3.5 w-3.5" /></button>
            </li>
          ))}
          {media.length < MAX_MEDIA && (
            <li>
              <button type="button" onClick={() => fileInput.current.click()} className="flex aspect-square w-full flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-neutral-700 text-[11px] font-semibold text-neutral-400 hover:border-neutral-500 hover:text-white"><ImagePlus className="h-5 w-5" /> Add</button>
            </li>
          )}
        </ul>
        <input ref={fileInput} type="file" multiple accept={Object.keys(MEDIA_EXTENSIONS).join(',')} onChange={addFiles} className="hidden" aria-label="Choose photos and videos" />
        <p className="text-[11px] text-neutral-500">Photos up to 10 MB, videos up to 50 MB.</p>
        {mediaProblem && <p role="alert" className="text-xs text-red-300">{mediaProblem}</p>}
      </div>
    </FormDialog>
  );
}
