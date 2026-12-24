import React, { useEffect, useState } from 'react';
import { workspaceFiles } from '../../api/workspaceApi';
import MarkdownRenderer, { MarkdownImages } from '../common/MarkdownRenderer';

const Picture = ({ file, alt }) => {
  const [url, setUrl] = useState('');
  const [hasFailed, setHasFailed] = useState(false);
  const path = file?.path;
  useEffect(() => {
    if (!path) return undefined;
    let isCurrent = true;
    workspaceFiles.getUrl(path).then((address) => { if (isCurrent) setUrl(address); }).catch((err) => {
      console.error('A picture of an article could not be loaded:', err);
      if (isCurrent) setHasFailed(true);
    });
    return () => { isCurrent = false; };
  }, [path]);
  if (!file || hasFailed) return <span className="italic text-neutral-400">[This picture is not available{alt ? `: ${alt}` : ''}]</span>;
  return url ? <img src={url} alt={alt} loading="lazy" className="my-3 block h-auto max-w-full rounded-xl border border-neutral-800" /> : <span className="my-3 block h-40 animate-pulse rounded-xl bg-neutral-900" />;
};

/** The text of an article with its pictures. */
export const ArticleText = ({ body, files }) => {
  // The component must stay the same between renders, or every picture would load again.
  const [Context] = useState(() => { const holder = { files: [] }; const Shown = ({ id, alt }) => <Picture file={holder.files.find((file) => file.id === id)} alt={alt} />; return { holder, Shown }; });
  Context.holder.files = files;
  return <MarkdownImages.Provider value={Context.Shown}><MarkdownRenderer content={body} className="article-text break-words" /></MarkdownImages.Provider>;
};
