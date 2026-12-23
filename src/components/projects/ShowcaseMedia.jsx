import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, ImageOff, Play, X } from 'lucide-react';
import { useDialog } from '../../hooks/useDialog';

const TILES = 4;
const roundButton = 'rounded-full border border-neutral-700 bg-black/70 p-2.5 text-white transition hover:bg-neutral-800';

function Viewer({ media, start, title, onClose }) {
  const [index, setIndex] = useState(start);
  const ref = useDialog(true, onClose);
  const item = media[index];
  const move = (step) => setIndex((current) => (current + step + media.length) % media.length);

  useEffect(() => {
    const onKey = (event) => {
      if (media.length < 2 || event.target.tagName === 'VIDEO') return; // there the arrows seek
      if (event.key === 'ArrowLeft') move(-1);
      if (event.key === 'ArrowRight') move(1);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  return createPortal(
    <div ref={ref} data-theme="default" tabIndex={-1} role="dialog" aria-modal="true" aria-label={`Photos and videos of ${title}`} className="fixed inset-0 z-[100] flex items-center justify-center bg-always-black/95 p-3 outline-none sm:p-12" onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      {item.type === 'video'
        ? <video key={item.path} src={item.url} controls autoPlay playsInline className="max-h-full max-w-full rounded-lg" />
        : <img src={item.url} alt={`${title}, ${index + 1} of ${media.length}`} className="max-h-full max-w-full rounded-lg object-contain" />}
      <button type="button" onClick={onClose} aria-label="Close" className={'absolute right-3 top-3 ' + roundButton}><X className="h-5 w-5" /></button>
      {media.length > 1 && (
        <>
          <button type="button" onClick={() => move(-1)} aria-label="Previous" className={'absolute left-3 top-1/2 -translate-y-1/2 ' + roundButton}><ChevronLeft className="h-5 w-5" /></button>
          <button type="button" onClick={() => move(1)} aria-label="Next" className={'absolute right-3 top-1/2 -translate-y-1/2 ' + roundButton}><ChevronRight className="h-5 w-5" /></button>
          <p aria-live="polite" className="absolute bottom-4 rounded-full bg-black/70 px-3 py-1 text-xs font-semibold text-white">{index + 1} of {media.length}</p>
        </>
      )}
    </div>,
    document.body
  );
}

/** The photos and videos of a post: up to four tiles that open a viewer. A single video plays in place. */
export function ShowcaseMedia({ media, title }) {
  const [opened, setOpened] = useState(null);
  const available = media.filter((item) => item.url);
  const missing = media.length - available.length;
  if (!media.length) return null;

  const tiles = available.slice(0, TILES);
  return (
    <div className="border-y border-neutral-800 bg-black">
      {available.length === 1 && available[0].type === 'video' ? (
        <video src={available[0].url} controls playsInline preload="metadata" aria-label={title} className="max-h-[34rem] w-full" />
      ) : tiles.length > 0 && (
        <div className={'grid gap-0.5 ' + (tiles.length > 1 ? 'grid-cols-2' : '')}>
          {tiles.map((item, index) => {
            const hidden = index === TILES - 1 ? available.length - TILES : 0;
            const shape = tiles.length === 1 ? 'max-h-[34rem]' : tiles.length === 3 && index === 0 ? 'col-span-2 aspect-video' : 'aspect-square sm:aspect-[4/3]';
            return (
              <button key={item.path} data-theme="default" type="button" onClick={() => setOpened(index)} aria-label={`Open ${item.type === 'video' ? 'video' : 'photo'} ${index + 1} of ${available.length}`} className={'relative overflow-hidden focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white ' + shape}>
                {item.type === 'video'
                  ? <video src={item.url} preload="metadata" muted playsInline tabIndex={-1} className="h-full w-full object-cover" />
                  : <img src={item.url} alt="" loading="lazy" className={'h-full w-full ' + (tiles.length === 1 ? 'max-h-[34rem] object-contain' : 'object-cover')} />}
                {item.type === 'video' && !hidden && <span className="absolute inset-0 m-auto flex h-12 w-12 items-center justify-center rounded-full bg-black/70 text-white"><Play className="h-5 w-5" /></span>}
                {hidden > 0 && <span className="absolute inset-0 flex items-center justify-center bg-black/70 text-xl font-bold text-white">+{hidden}</span>}
              </button>
            );
          })}
        </div>
      )}
      {missing > 0 && <p className="flex items-center gap-2 p-4 text-xs text-neutral-400"><ImageOff className="h-4 w-4" />{missing === 1 ? 'A photo or video is' : `${missing} photos or videos are`} no longer available.</p>}
      {opened !== null && <Viewer media={available} start={opened} title={title} onClose={() => setOpened(null)} />}
    </div>
  );
}
