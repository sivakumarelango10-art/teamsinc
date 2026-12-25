import React, { useCallback, useEffect, useRef, useState } from 'react';
import { meetingRoomApi } from '../../api/meetingRoomApi';
import { describeError } from '../../utils/notices';
import { mergeText } from '../../utils/textMerge';
import MarkdownRenderer from '../common/MarkdownRenderer';
import { Ago, PANEL, QUIET } from '../workspace/ui';

const SAVE_AFTER_MS = 1200;
const MAX_WAIT_MS = 60_000;
const STATES = { idle: '', waiting: 'Not saved yet', saving: 'Saving', saved: 'Saved for everybody' };

/** Notes that several people write at once. Changes of others are joined with what is typed here, line by line. */
export const SharedNotes = ({ room, onSaved }) => {
  const { id } = room.meeting;
  const [text, setText] = useState(room.notes);
  const [state, setState] = useState('idle');
  const [isPreview, setIsPreview] = useState(false);
  const known = useRef({ notes: room.notes, version: room.notesVersion }); // what the server had last
  const typed = useRef(room.notes);
  const isSaving = useRef(false);
  const failures = useRef(0); // in a row; each one doubles the pause before the next attempt
  const area = useRef(null);

  const show = useCallback((next) => {
    if (next === typed.current) return;
    const cursor = area.current?.selectionStart;
    const isInside = document.activeElement === area.current;
    // The cursor stays behind the same words when somebody else writes above it.
    const shift = next.length - typed.current.length;
    const wasAbove = cursor !== undefined && !next.startsWith(typed.current.slice(0, cursor));
    typed.current = next;
    setText(next);
    if (isInside) requestAnimationFrame(() => area.current?.setSelectionRange(Math.max(0, cursor + (wasAbove ? shift : 0)), Math.max(0, cursor + (wasAbove ? shift : 0))));
  }, []);
  const take = useCallback(({ notes, version }) => {
    if (version < known.current.version) return;
    const joined = mergeText(known.current.notes, typed.current, notes);
    known.current = { notes, version };
    show(joined);
  }, [show]);
  const save = useCallback(async () => {
    if (isSaving.current || typed.current === known.current.notes) return;
    isSaving.current = true;
    setState('saving');
    const sent = typed.current;
    try {
      const saved = await meetingRoomApi.saveNotes(id, { base: known.current.notes, text: sent, version: known.current.version });
      const later = typed.current;
      failures.current = 0;
      known.current = saved;
      show(mergeText(sent, later, saved.notes));
      setState(typed.current === saved.notes ? 'saved' : 'waiting');
      onSaved?.();
    } catch (err) {
      failures.current += 1;
      setState(describeError(err, 'The notes could not be saved. They are still on this page.'));
    } finally {
      isSaving.current = false;
    }
  }, [id, show, onSaved]);

  useEffect(() => { if (!isSaving.current) take({ notes: room.notes, version: room.notesVersion }); }, [room.notes, room.notesVersion, take]);
  useEffect(() => {
    if (text === known.current.notes) return undefined;
    const timer = setTimeout(save, Math.min(MAX_WAIT_MS, SAVE_AFTER_MS * 2 ** failures.current));
    return () => clearTimeout(timer);
  }, [text, save, state]);
  useEffect(() => {
    const warn = (event) => { if (typed.current !== known.current.notes) { event.preventDefault(); save(); } };
    window.addEventListener('beforeunload', warn);
    return () => { window.removeEventListener('beforeunload', warn); save(); };
  }, [save]);

  return (
    <section className={PANEL}>
      <header className="flex flex-wrap items-center gap-3 border-b border-neutral-800 px-4 py-3">
        <h2 className="text-sm font-bold text-white">Shared notes</h2>
        <p role="status" className={`min-w-0 flex-1 text-xs ${state in STATES ? 'text-neutral-400' : 'text-red-300'}`}>{STATES[state] ?? state}{state === 'idle' && room.notesUpdatedBy && <>{room.notesUpdatedBy.full_name}, <Ago at={room.notesUpdatedAt} /></>}</p>
        <button type="button" className={QUIET} onClick={() => setIsPreview(!isPreview)}>{isPreview ? 'Write' : 'Preview'}</button>
      </header>
      {isPreview ? <div className="min-h-64 p-5"><MarkdownRenderer content={text || 'Nothing is written yet.'} className="article-text break-words" /></div>
        : <textarea ref={area} value={text} maxLength={100000} onChange={(e) => { typed.current = e.target.value; setText(e.target.value); setState('waiting'); }} aria-label="Shared notes" placeholder="Everybody in this meeting can write here at the same time." className="block min-h-64 w-full resize-y rounded-b-2xl bg-transparent p-4 text-sm leading-relaxed text-neutral-100 outline-none placeholder:text-neutral-500" style={{ height: '22rem' }} />}
    </section>
  );
};
