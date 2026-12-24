import React, { useEffect, useRef, useState } from 'react';
import { Send } from 'lucide-react';
import { ITEM_KINDS, REQUEST_STATUSES, REVIEW_LABELS } from '../../utils/clients';
import { FIELD } from '../common/FormDialog';
import { ActionButton, Ago, Bar, Chip, FileList, PANEL, PRIMARY, showDay } from '../workspace/ui';
import { REQUEST_TONES, REVIEW_TONES } from './clientText';

/** Something shared with the client, as the client sees it. `actions` are the buttons of whoever looks at it. */
export const SharedItem = ({ item, isNew = false, actions }) => (
  <li className="space-y-2 px-4 py-4 text-xs sm:px-5">
    <div className="flex flex-wrap items-center gap-2">
      <h4 className="min-w-0 break-words text-sm font-semibold text-white">{item.title}</h4>
      <span className="text-neutral-400">{ITEM_KINDS[item.kind]}</span>
      {isNew && <Chip tone="info">New</Chip>}
      {item.review !== 'NONE' && <Chip tone={REVIEW_TONES[item.review]}>{REVIEW_LABELS[item.review]}</Chip>}
    </div>
    {item.percent !== null && <div className="flex max-w-sm items-center gap-3"><div className="flex-1"><Bar value={item.percent} label={`Progress: ${item.title}`} /></div><span className="tabular-nums text-neutral-300">{item.percent}%</span></div>}
    {item.body && <p className="max-w-prose whitespace-pre-wrap break-words leading-relaxed text-neutral-300">{item.body}</p>}
    {item.feedback && <p className="max-w-prose whitespace-pre-wrap break-words border-l border-neutral-700 pl-3 leading-relaxed text-neutral-300"><span className="font-semibold text-white">{item.reviewedBy || 'The client'}:</span> {item.feedback}</p>}
    <FileList files={item.files} />
    <p className="text-neutral-400">{item.dueOn && <>For {showDay(item.dueOn)}, </>}{item.dueOn ? 'shared' : 'Shared'} <Ago at={item.sharedAt} />{item.reviewedAt && <>, answered <Ago at={item.reviewedAt} /></>}</p>
    {actions && <div className="flex flex-wrap gap-2 pt-1">{actions}</div>}
  </li>
);

/** Groups what was shared by project; what belongs to no project comes last. */
export const SharedProjects = ({ projects, items, isNew = () => false, actionsOf, headerOf }) => {
  const known = new Set(projects.map(({ id }) => id));
  const groups = [...projects.map((project) => [project, items.filter(({ projectId }) => projectId === project.id)]), [null, items.filter(({ projectId }) => !known.has(projectId))]];
  return groups.filter(([project, own]) => project || own.length).map(([project, own]) => (
    <section key={project?.id || 'general'} className={PANEL}>
      <header className="flex flex-wrap items-start justify-between gap-3 px-4 py-4 sm:px-5">
        <div className="min-w-0 flex-1 basis-60 space-y-1">
          <h3 className="break-words text-base font-bold text-white">{project ? project.title : projects.length ? 'For all projects' : 'Shared with you'}</h3>
          {project?.summary && <p className="max-w-prose whitespace-pre-wrap break-words text-xs leading-relaxed text-neutral-300">{project.summary}</p>}
          {project?.deliverOn && <p className="text-xs text-neutral-400">Expected delivery {showDay(project.deliverOn)}</p>}
        </div>
        {project && headerOf?.(project)}
      </header>
      {own.length > 0
        ? <ul className="divide-y divide-neutral-800 border-t border-neutral-800">{own.map((item) => <SharedItem key={item.id} item={item} isNew={isNew(item)} actions={actionsOf?.(item)} />)}</ul>
        : <p className="border-t border-neutral-800 px-4 py-4 text-xs text-neutral-400 sm:px-5">Nothing shared yet.</p>}
    </section>
  ));
};

/** Messages between a client and the people who look after them. `isMine` decides the side, the name is always written. */
export const Conversation = ({ messages, isMine, onSend, empty, label = 'Message' }) => {
  const [text, setText] = useState('');
  const end = useRef(null);
  const last = messages.at(-1)?.id;
  useEffect(() => { const list = end.current; if (list) list.scrollTop = list.scrollHeight; }, [last]);
  return (
    <div className="space-y-3">
      {messages.length === 0 ? <p className="text-xs text-neutral-400">{empty}</p> : (
        <ol ref={end} tabIndex={0} aria-label="Messages" className="max-h-96 space-y-3 overflow-y-auto pr-1">
          {messages.map((message) => (
            <li key={message.id} className={`flex flex-col ${isMine(message) ? 'items-end' : 'items-start'}`}>
              <p className="px-1 text-[11px] text-neutral-400">{message.name}, <Ago at={message.at} /></p>
              <p className={`mt-1 max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${isMine(message) ? 'bg-white text-black' : 'border border-neutral-800 bg-neutral-900 text-neutral-100'}`}>{message.body}</p>
            </li>
          ))}
        </ol>
      )}
      <div className="flex items-end gap-2">
        <textarea rows={2} maxLength={4000} value={text} onChange={(event) => setText(event.target.value)} aria-label={label} placeholder={label} className={FIELD} />
        <ActionButton className={PRIMARY} disabled={!text.trim()} failure="The message could not be sent." onAction={async () => { await onSend(text); setText(''); }}><Send className="h-3.5 w-3.5" aria-hidden="true" /> Send</ActionButton>
      </div>
    </div>
  );
};

/** A request with its own conversation. */
export const RequestCard = ({ request, projectTitle, messages, isMine, onSend, actions }) => {
  const own = messages.filter(({ requestId }) => requestId === request.id);
  const [isOpen, setIsOpen] = useState(false);
  return (
    <li className="space-y-2 px-4 py-4 text-xs sm:px-5">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="min-w-0 break-words text-sm font-semibold text-white">{request.title}</h4>
        <Chip tone={REQUEST_TONES[request.status]}>{REQUEST_STATUSES[request.status]}</Chip>
      </div>
      {request.description && <p className="max-w-prose whitespace-pre-wrap break-words leading-relaxed text-neutral-300">{request.description}</p>}
      <p className="text-neutral-400">Request {request.number}{projectTitle && `, ${projectTitle}`}{request.contactName && `, from ${request.contactName}`}, <Ago at={request.createdAt} /></p>
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button type="button" aria-expanded={isOpen} onClick={() => setIsOpen(!isOpen)} className="py-1 font-semibold text-white underline underline-offset-2">{isOpen ? 'Hide messages' : own.length ? `${own.length} ${own.length === 1 ? 'message' : 'messages'}` : 'Write a message'}</button>
        {actions}
      </div>
      {isOpen && <div className="pt-2"><Conversation messages={own} isMine={isMine} onSend={(body) => onSend({ body, requestId: request.id })} empty="No messages about this request yet." label={`Message about "${request.title}"`} /></div>}
    </li>
  );
};
