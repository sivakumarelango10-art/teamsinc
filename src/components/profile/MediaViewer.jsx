import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useDialog } from '../../hooks/useDialog';

const BUTTON = 'rounded-full bg-black/60 p-2.5 text-white transition hover:bg-neutral-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white';

/** Full-size view of a list of pictures, { id, url }. Arrow keys go through the list. */
export const MediaViewer = ({ items, index, label, onIndexChange, onClose }) => {
  const item = items[index];
  const dialogRef = useDialog(Boolean(item), onClose);

  useEffect(() => {
    const move = ({ key }) => {
      if (key === 'ArrowLeft' && index > 0) onIndexChange(index - 1);
      if (key === 'ArrowRight' && index < items.length - 1) onIndexChange(index + 1);
    };
    document.addEventListener('keydown', move);
    return () => document.removeEventListener('keydown', move);
  }, [index, items.length, onIndexChange]);

  if (!item) return null;
  return createPortal(
    <div ref={dialogRef} data-theme="default" role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} className="fixed inset-0 z-50 flex items-center justify-center bg-always-black/95 outline-none" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <img key={item.id} src={item.url} alt={label} referrerPolicy="no-referrer" className="max-h-[88dvh] max-w-full object-contain" />
      <button type="button" onClick={onClose} aria-label="Close" className={`absolute right-3 top-3 ${BUTTON}`}><X className="h-5 w-5" /></button>
      {index > 0 && <button type="button" onClick={() => onIndexChange(index - 1)} aria-label="Previous" className={`absolute left-3 top-1/2 ${BUTTON}`}><ChevronLeft className="h-5 w-5" /></button>}
      {index < items.length - 1 && <button type="button" onClick={() => onIndexChange(index + 1)} aria-label="Next" className={`absolute right-3 top-1/2 ${BUTTON}`}><ChevronRight className="h-5 w-5" /></button>}
    </div>,
    document.body
  );
};
