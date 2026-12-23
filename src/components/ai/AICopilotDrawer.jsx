import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Copy, Loader2, RotateCcw, Send, X } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { aiKeysApi } from '../../api/aiKeysApi';
import { copilotApi } from '../../api/copilotApi';
import { useAuth } from '../../hooks/useAuth';
import { useDialog } from '../../hooks/useDialog';
import { canUseCopilot } from '../../utils/aiKeys';
import { readAnswer, runAction } from '../../utils/copilotActions';
import { describeError, showError } from '../../utils/notices';
import MarkdownRenderer from '../common/MarkdownRenderer';
import ActionConfirmationCard from './ActionConfirmationCard';
import { CopilotAiPicker } from './CopilotAiPicker';

const SLIDE_MS = 420;
const RESEARCH = /^\/research\b\s*/i;
const BRIEFING = 'Give me a briefing for today: what is due or late, what needs a decision, and which meetings are coming.';
const HEADER_BUTTON = 'rounded-lg p-2 text-neutral-400 transition hover:bg-neutral-900 hover:text-white';

const SUGGESTIONS = [
  { label: 'Briefing for today', prompt: BRIEFING },
  { label: 'What is late?', prompt: 'Which tasks are late, and who has them?' },
  { label: 'My next meetings', prompt: 'Which meetings do I have next?' }
];
const DIAGNOSTIC_SUGGESTIONS = [
  { label: 'Is the app healthy?', prompt: 'Check the health of the app: errors, slow requests, failed AI requests and the last builds. What should be fixed first, and why?' },
  { label: 'Slow queries', prompt: 'Which database queries are slowest, and what would make them faster?' }
];

const newMessage = (role, values) => ({ id: crypto.randomUUID(), role, at: new Date(), ...values });

/** What the AI sees of a message later: also what became of the cards. */
const asTurn = ({ role, text, actions = [] }) => ({
  role, text: [text, ...actions.map(({ type, preview, status }) => `[Card ${type} "${preview.title}": ${{ DONE: 'confirmed and done', CANCELLED: 'cancelled' }[status] || 'not confirmed'}]`)].join('\n')
});

const Answer = ({ message, onConfirm, onCancel }) => {
  const [isCopied, setIsCopied] = useState(false);
  const { text, steps = [], sources = [], searches = [], actions = [], notice, provider, model, isResearch } = message;
  const failed = steps.filter(({ isOk }) => !isOk);
  // What was prepared is on its card.
  const done = [...new Set(steps.filter(({ isOk, tool }) => isOk && !tool.startsWith('propose_')).map(({ label }) => label))];
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setIsCopied(true);
      setTimeout(() => setIsCopied(false), 2000);
    } catch (err) {
      showError(err, 'The answer could not be copied.');
    }
  };
  return (
    <div className="max-w-[92%] rounded-2xl rounded-bl-sm border border-neutral-800 bg-neutral-900/70 px-3.5 py-2.5 text-xs leading-relaxed text-neutral-200">
      {notice && <p className="mb-2 text-[11px] text-amber-300">{notice}</p>}
      <div className="break-words"><MarkdownRenderer content={text} /></div>
      {actions.map((action) => <ActionConfirmationCard key={action.id} action={action} onConfirm={() => onConfirm(message.id, action)} onCancel={() => onCancel(message.id, action)} />)}
      {sources.length > 0 && (
        <div className="mt-3 border-t border-neutral-800 pt-2">
          <h3 className="text-[11px] font-semibold text-neutral-300">Sources</h3>
          <ol className="mt-1 list-inside list-decimal space-y-0.5 text-[11px]">
            {sources.map(({ url, title }) => <li key={url} className="truncate"><a href={url} target="_blank" rel="noopener noreferrer nofollow" className="text-white underline underline-offset-2">{title}</a></li>)}
          </ol>
        </div>
      )}
      {searches.length > 0 && (
        <p className="mt-2 text-[11px] text-neutral-400">Searched for {searches.map((term, index) => (
          <React.Fragment key={term}>{index > 0 && ', '}<a href={`https://www.google.com/search?q=${encodeURIComponent(term)}`} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">{term}</a></React.Fragment>
        ))}</p>
      )}
      {isResearch && !sources.length && <p className="mt-2 text-[11px] text-amber-300">The provider returned no sources, so this may not come from the web. Check it before you rely on it.</p>}
      <div className="mt-2 flex items-end justify-between gap-3 text-[11px] text-neutral-400">
        <div className="min-w-0 space-y-0.5">
          {done.length > 0 && <p>Looked up: {done.join(', ')}</p>}
          {failed.length > 0 && <p className="text-amber-300">Did not work: {[...new Set(failed.map(({ label }) => label))].join(', ')}</p>}
          {model && <p className="break-words">{provider === 'workspace' ? 'Workspace AI' : 'Your key'}, {model}</p>}
        </div>
        <button type="button" onClick={copy} aria-label="Copy answer" title="Copy answer" className="shrink-0 rounded p-1 transition hover:text-white">
          {isCopied ? <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
        </button>
      </div>
    </div>
  );
};

/** Shown instead of the chat when no AI can answer this person yet. */
const Setup = ({ hasKeys, onStart }) => (
  <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
    <h3 className="text-base font-bold text-white">{hasKeys ? 'None of your AI keys works right now' : 'Connect an AI to use the Copilot'}</h3>
    <p className="mt-2 max-w-sm text-xs leading-relaxed text-neutral-400">
      {hasKeys ? 'Your keys are switched off or were not accepted. Check them in Settings, or add another one.'
        : 'The Copilot answers with an AI account of your own. Google Gemini and Groq have free plans. Adding a key takes about two minutes, and you come back here afterwards.'}
    </p>
    <button type="button" onClick={onStart} data-autofocus className="mt-5 rounded-xl bg-white px-4 py-2.5 text-sm font-bold text-black transition hover:bg-neutral-200">{hasKeys ? 'Check my keys' : 'Add an AI key'}</button>
  </div>
);

const AICopilotDrawer = ({ isOpen, onClose }) => {
  const { profile, isFounder, isAdmin } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();

  const [shouldRender, setShouldRender] = useState(isOpen);
  const [isSlideActive, setIsSlideActive] = useState(false);
  const [settings, setSettings] = useState(null);
  const [settingsError, setSettingsError] = useState('');
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState([]);
  const [waitingFor, setWaitingFor] = useState(null); // 'answer', 'research' or null
  const chat = useRef(0); // an answer for a chat that was reset is dropped
  const endRef = useRef(null);
  const inputRef = useRef(null);
  const dialogRef = useDialog(isOpen && shouldRender, onClose);

  // The drawer is drawn outside the screen first, so that it can slide in.
  useEffect(() => {
    if (!isOpen) {
      setIsSlideActive(false);
      const timer = setTimeout(() => setShouldRender(false), SLIDE_MS);
      return () => clearTimeout(timer);
    }
    setShouldRender(true);
    let second;
    const first = requestAnimationFrame(() => { second = requestAnimationFrame(() => setIsSlideActive(true)); });
    const { overflow } = document.body.style;
    document.body.style.overflow = 'hidden';
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
      document.body.style.overflow = overflow;
    };
  }, [isOpen]);

  const loadSettings = useCallback(async () => {
    setSettingsError('');
    try {
      setSettings(await aiKeysApi.get());
    } catch (err) {
      setSettingsError(describeError(err, 'The Copilot could not be opened.'));
    }
  }, []);
  // Keys may have changed since the drawer was open last.
  useEffect(() => { if (isOpen) loadSettings(); }, [isOpen, loadSettings]);

  // A link in the chat or to the settings opens another page behind the drawer.
  const openedOn = useRef(pathname);
  useEffect(() => {
    if (openedOn.current !== pathname && isOpen) onClose();
    openedOn.current = pathname;
  }, [pathname, isOpen, onClose]);

  const isReady = Boolean(settings) && canUseCopilot(settings);
  useEffect(() => { if (isSlideActive) endRef.current?.scrollIntoView({ block: 'end' }); }, [messages, waitingFor, isSlideActive]);
  useEffect(() => { if (isSlideActive && isReady && !waitingFor) inputRef.current?.focus({ preventScroll: true }); }, [isSlideActive, isReady, waitingFor]);

  const add = (role, values) => setMessages((current) => [...current, newMessage(role, values)]);
  const setAction = (messageId, actionId, change) => setMessages((current) => current.map((message) => (message.id !== messageId ? message
    : { ...message, actions: message.actions.map((action) => (action.id === actionId ? { ...action, ...change } : action)) })));

  const confirm = async (messageId, action) => {
    setAction(messageId, action.id, { status: 'RUNNING', error: '' });
    try {
      const text = await runAction(action, profile);
      setAction(messageId, action.id, { status: 'DONE' });
      add('assistant', { text });
    } catch (err) {
      setAction(messageId, action.id, { status: 'PENDING', error: describeError(err, 'This did not work, so nothing was changed.') });
    }
  };
  const cancel = (messageId, action) => setAction(messageId, action.id, { status: 'CANCELLED' });

  const ask = async (wanted, shown = wanted) => {
    const text = wanted.trim();
    if (!text || waitingFor) return;
    setInput('');

    const pending = messages.flatMap(({ id, actions = [] }) => actions.filter(({ status }) => status === 'PENDING').map((action) => ({ id, action })));
    const answer = pending.length === 1 && readAnswer(text);
    if (answer) {
      add('user', { text: shown });
      if (answer === 'yes') await confirm(pending[0].id, pending[0].action);
      else cancel(pending[0].id, pending[0].action);
      return;
    }

    const isResearch = RESEARCH.test(text);
    const question = text.replace(RESEARCH, '');
    if (isResearch && !question) {
      add('assistant', { text: 'Write what to look for, for example `/research How do other teams plan sprints?`' });
      return;
    }
    const mine = newMessage('user', { text: shown, sent: text });
    const history = [...messages.filter(({ isError }) => !isError), mine];
    setMessages((current) => [...current, mine]);
    setWaitingFor(isResearch ? 'research' : 'answer');
    const current = chat.current;
    try {
      const result = isResearch ? await copilotApi.research(question) : await copilotApi.ask(history.map((message) => asTurn({ ...message, text: message.sent || message.text })));
      if (current === chat.current) add('assistant', { ...result, isResearch });
    } catch (err) {
      if (current !== chat.current) return;
      if (err.code === 'AI_SETUP_NEEDED') await loadSettings();
      add('assistant', { text: describeError(err, 'The Copilot could not answer.'), isError: true, retry: { text, shown } });
    } finally {
      if (current === chat.current) setWaitingFor(null);
    }
  };

  const reset = () => {
    chat.current += 1;
    setMessages([]);
    setWaitingFor(null);
  };
  const startSetup = () => {
    onClose();
    navigate('/settings', { state: { copilotSetup: pathname } });
  };

  if (!shouldRender) return null;
  const suggestions = [...SUGGESTIONS, ...(isFounder || isAdmin ? DIAGNOSTIC_SUGGESTIONS : [])];
  return (
    <div
      ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="TeamSinc Copilot"
      className={`fixed inset-0 z-50 flex justify-end outline-none transition-opacity duration-400 ${isSlideActive ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
    >
      <div onClick={onClose} className="fixed inset-0 bg-always-black/75" />
      <div className={`ai-drawer-glow relative z-10 flex h-full w-full max-w-lg transform-gpu flex-col border-l border-neutral-800 bg-neutral-950 text-neutral-100 transition-transform duration-400 ease-[cubic-bezier(0.16,1,0.3,1)] ${isSlideActive ? 'translate-x-0' : 'translate-x-full'}`}>
        <header className="flex items-center justify-between border-b border-neutral-800 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <img src="/ai-logo.png" alt="" className="h-9 w-9 rounded-xl border border-neutral-700 object-cover" />
            <h2 className="text-sm font-bold text-white">TeamSinc Copilot</h2>
          </div>
          <div className="flex items-center gap-1">
            {messages.length > 0 && <button type="button" onClick={reset} aria-label="Start a new chat" title="Start a new chat" className={HEADER_BUTTON}><RotateCcw className="h-4 w-4" aria-hidden="true" /></button>}
            <button type="button" onClick={onClose} aria-label="Close Copilot" title="Close (Esc)" className={HEADER_BUTTON}><X className="h-4 w-4" aria-hidden="true" /></button>
          </div>
        </header>

        {!settings && (
          <div className="flex flex-1 items-center justify-center p-8 text-center text-xs text-neutral-400">
            {settingsError ? <p role="alert" className="text-red-300">{settingsError} <button type="button" onClick={loadSettings} className="font-semibold text-white underline underline-offset-4">Try again</button></p>
              : <p role="status" className="flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Opening the Copilot</p>}
          </div>
        )}
        {settings && !isReady && <Setup hasKeys={settings.keys.length > 0} onStart={startSetup} />}
        {isReady && (
          <>
            <CopilotAiPicker settings={settings} onChange={setSettings} disabled={Boolean(waitingFor)} />
            <div className="flex-1 space-y-3.5 overflow-y-auto p-4" role="log" aria-label="Chat with the Copilot">
              {!messages.length && (
                <div className="space-y-2 pt-6 text-center">
                  <p className="text-sm font-bold text-white">What do you want to know, {profile?.full_name?.split(' ')[0]}?</p>
                  <p className="mx-auto max-w-sm text-xs leading-relaxed text-neutral-400">I look up tasks, projects, people, meetings, tickets and bug reports you can see. I can prepare changes, and you confirm them. Start with <code className="text-neutral-200">/research</code> to search the web.</p>
                </div>
              )}
              {messages.map((message) => {
                if (message.role === 'user') return <div key={message.id} className="flex justify-end"><p className="max-w-[92%] whitespace-pre-wrap break-words rounded-2xl rounded-br-sm border border-neutral-700 bg-neutral-800 px-3.5 py-2.5 text-xs text-white">{message.text}</p></div>;
                if (!message.isError) return <Answer key={message.id} message={message} onConfirm={confirm} onCancel={cancel} />;
                return (
                  <div key={message.id} role="alert" className="max-w-[92%] rounded-2xl rounded-bl-sm border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-red-300">
                    {message.text}
                    <button type="button" onClick={() => ask(message.retry.text, message.retry.shown)} disabled={Boolean(waitingFor)} className="ml-1 font-semibold text-white underline underline-offset-4 disabled:opacity-50">Try again</button>
                  </div>
                );
              })}
              {waitingFor && <p role="status" className="flex items-center gap-2 text-xs text-neutral-400"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> {waitingFor === 'research' ? 'Searching the web. This can take up to a minute.' : 'Looking it up'}</p>}
              <div ref={endRef} />
            </div>

            <div className="border-t border-neutral-800 p-3">
              <div className="mb-2.5 flex gap-1.5 overflow-x-auto [scrollbar-width:none]">
                {suggestions.map(({ label, prompt }) => (
                  <button key={label} type="button" onClick={() => ask(prompt, label)} disabled={Boolean(waitingFor)} className="shrink-0 rounded-lg border border-neutral-800 bg-neutral-900 px-2.5 py-1.5 text-[11px] font-medium text-neutral-300 transition hover:border-neutral-600 hover:text-white disabled:opacity-50">{label}</button>
                ))}
                <button type="button" onClick={() => { setInput('/research '); inputRef.current?.focus(); }} disabled={Boolean(waitingFor)} className="shrink-0 rounded-lg border border-neutral-800 bg-neutral-900 px-2.5 py-1.5 text-[11px] font-medium text-neutral-300 transition hover:border-neutral-600 hover:text-white disabled:opacity-50">Search the web</button>
              </div>
              <form onSubmit={(e) => { e.preventDefault(); ask(input); }} className="flex items-end gap-2">
                <textarea
                  ref={inputRef} rows={1} value={input} onChange={(e) => setInput(e.target.value)} maxLength={8000} aria-label="Question for the Copilot" placeholder="Ask about your workspace"
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); ask(input); } }}
                  className="max-h-32 min-h-[42px] flex-1 resize-none rounded-xl border border-neutral-800 bg-neutral-900 px-3.5 py-2.5 text-sm text-white placeholder-neutral-500 outline-none transition [field-sizing:content] focus:border-white"
                />
                <button type="submit" disabled={!input.trim() || Boolean(waitingFor)} aria-label="Send" className="shrink-0 rounded-xl bg-white p-3 text-black transition hover:bg-neutral-200 disabled:opacity-40"><Send className="h-4 w-4" aria-hidden="true" /></button>
              </form>
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export default AICopilotDrawer;
