import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BadgeCheck, GraduationCap, Handshake, Receipt, UserPlus, Activity, BookOpen, Building2, CheckSquare, ClipboardCheck, FolderKanban, Loader2, Search, Target, Timer, User, Video } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { searchApi } from '../../api/searchApi';
import { useDialog } from '../../hooks/useDialog';
import { describeError } from '../../utils/notices';

const ICONS = { tasks: CheckSquare, projects: FolderKanban, people: User, departments: Building2, meetings: Video, articles: BookOpen, requests: ClipboardCheck, incidents: Activity, goals: Target, clients: Handshake, journeys: UserPlus, skills: BadgeCheck, learning: GraduationCap, expenses: Receipt, time: Timer };
const isWriting = (target) => target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

const SearchDialog = ({ onClose }) => {
  const [text, setText] = useState('');
  const [kind, setKind] = useState(''); // '' for everything
  const [state, setState] = useState({ groups: null, error: '', isLoading: false });
  const [active, setActive] = useState(0);
  const navigate = useNavigate();
  const id = useId();
  const ref = useDialog(true, onClose);
  const listRef = useRef(null);
  const words = text.trim();

  useEffect(() => {
    if (words.length < 2) { setState({ groups: null, error: '', isLoading: false }); return undefined; }
    let isCurrent = true; // an answer to older words is dropped
    setState((prev) => ({ ...prev, isLoading: true }));
    const timer = setTimeout(async () => {
      try {
        const groups = await searchApi.search(words, kind);
        if (isCurrent) { setState({ groups, error: '', isLoading: false }); setActive(0); }
      } catch (err) {
        console.error('The search failed:', err);
        if (isCurrent) setState({ groups: null, error: describeError(err, 'The search did not work.'), isLoading: false });
      }
    }, 250);
    return () => { isCurrent = false; clearTimeout(timer); };
  }, [words, kind]);

  const { groups, error, isLoading } = state;
  // What the arrow keys go through: results, and "Show more" after a group that has more.
  const options = (groups || []).flatMap((group) => [...group.items.map((item) => ({ ...item, kind: group.kind })), ...(group.hasMore && !kind ? [{ id: `more-${group.kind}`, more: group.kind }] : [])]);
  const choose = (option) => {
    if (!option) return;
    if (option.more) { setKind(option.more); ref.current?.querySelector('input')?.focus(); return; }
    onClose();
    navigate(option.link);
  };
  useEffect(() => { listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [active]);
  const handleKeys = (event) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step && options.length) { event.preventDefault(); setActive((prev) => (prev + step + options.length) % options.length); }
    if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); choose(options[active]); }
  };
  const optionId = (index) => `${id}-${index}`;
  let index = -1;
  const optionProps = () => { index += 1; const own = index; return { id: optionId(own), role: 'option', 'aria-selected': own === active, onMouseMove: () => { if (own !== active) setActive(own); }, onClick: () => choose(options[own]) }; };

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-always-black/80 p-3 pt-[8vh] animate-fadeIn sm:p-4 sm:pt-[12vh]" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={ref} role="dialog" aria-modal="true" aria-label="Search TeamSinc" tabIndex={-1} className="flex max-h-[76vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-neutral-800 bg-neutral-950 outline-none">
        <div className="flex items-center gap-3 border-b border-neutral-800 px-4">
          {isLoading ? <Loader2 className="h-4 w-4 shrink-0 animate-spin text-neutral-400 motion-reduce:animate-none" aria-hidden="true" /> : <Search className="h-4 w-4 shrink-0 text-neutral-400" aria-hidden="true" />}
          <input
            data-autofocus type="text" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={handleKeys} maxLength={100} autoComplete="off" spellCheck={false} placeholder="Search tasks, people, articles and more"
            role="combobox" aria-label="What are you looking for?" aria-expanded={options.length > 0} aria-controls={`${id}-list`} aria-autocomplete="list" aria-activedescendant={options.length ? optionId(active) : undefined}
            className="min-w-0 flex-1 !outline-none bg-transparent py-4 text-base text-white placeholder:text-neutral-500 sm:text-sm"
          />
          {kind && <button type="button" onClick={() => setKind('')} className="shrink-0 rounded-lg border border-neutral-700 px-2.5 py-1 text-xs font-semibold text-neutral-200 transition hover:bg-neutral-900">Search everything</button>}
          <button type="button" onClick={onClose} className="shrink-0 rounded-lg px-2 py-1 text-xs font-semibold text-neutral-400 transition hover:bg-neutral-900 hover:text-white">Close</button>
        </div>
        <div className="min-h-0 overflow-y-auto p-2">
          <p role="status" className={options.length ? 'sr-only' : 'px-3 py-8 text-center text-sm text-neutral-400'}>
            {error || (words.length < 2 ? 'Write at least two characters. You find what you may open.' : !groups ? 'Searching' : options.length ? `${options.filter(({ more }) => !more).length} results` : `Nothing found for "${words}".`)}
          </p>
          <div ref={listRef} id={`${id}-list`} role="listbox" aria-label="Results">
            {(groups || []).map((group) => {
              const Icon = ICONS[group.kind];
              return (
                <div key={group.kind} role="group" aria-labelledby={`${id}-${group.kind}`} className="pb-2">
                  <h3 id={`${id}-${group.kind}`} className="px-3 pb-1 pt-2 text-xs font-semibold text-neutral-400">{group.label}</h3>
                  {group.items.map((item) => {
                    const props = optionProps();
                    return (
                      <div key={item.id} {...props} className={`flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 ${props['aria-selected'] ? 'bg-neutral-800' : ''}`}>
                        <Icon className="h-4 w-4 shrink-0 text-neutral-400" aria-hidden="true" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-semibold text-white">{item.title}</span>
                          {item.detail && <span className="block truncate text-xs text-neutral-400">{item.detail}</span>}
                        </span>
                      </div>
                    );
                  })}
                  {group.hasMore && (kind
                    ? <p className="px-3 py-2 text-xs text-neutral-400">There are more. Write another word to narrow it down.</p>
                    : (() => { const props = optionProps(); return <div {...props} className={`cursor-pointer rounded-xl px-3 py-2 text-xs font-semibold text-neutral-300 ${props['aria-selected'] ? 'bg-neutral-800' : ''}`}>Show more of {group.label.toLowerCase()}</div>; })())}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};

/** The search in the bar at the top. The key / opens it from everywhere. */
export const GlobalSearch = () => {
  const [isOpen, setIsOpen] = useState(false);
  const close = useCallback(() => setIsOpen(false), []);
  useEffect(() => {
    const handleKey = (event) => {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || isWriting(event.target) || document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      event.preventDefault();
      setIsOpen(true);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, []);
  return (
    <>
      <button type="button" onClick={() => setIsOpen(true)} aria-label="Search" aria-haspopup="dialog" aria-keyshortcuts="/" title="Search (press /)" className="flex items-center gap-2 rounded-xl border border-neutral-800 p-2 text-xs font-medium text-neutral-400 transition hover:border-neutral-700 hover:bg-neutral-900 hover:text-white">
        <Search className="h-4 w-4 text-white" aria-hidden="true" />
        <span className="hidden xl:inline">Search</span>
      </button>
      {isOpen && <SearchDialog onClose={close} />}
    </>
  );
};
