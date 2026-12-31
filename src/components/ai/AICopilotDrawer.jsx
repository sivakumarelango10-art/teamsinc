import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, CircleAlert, Copy, Flag, Loader2, RotateCcw, Send, Square, X } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { aiKeysApi } from '../../api/aiKeysApi';
import { useAuth } from '../../hooks/useAuth';
import { useCopilotChat } from '../../hooks/useCopilotChat';
import { useDialog } from '../../hooks/useDialog';
import { canUseCopilot } from '../../utils/aiKeys';
import { describeError, showError } from '../../utils/notices';
import MarkdownRenderer from '../common/MarkdownRenderer';
import ReportDialog from '../common/ReportDialog';
import ActionCard from './ActionCard';
import { AiPicker } from './AiPicker';

const SLIDE_MS = 420;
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

/** The steps that really run on the server, in their order. */
const Steps = ({ running: { kind, steps } }) => {
  const isBetween = !steps.some(({ isRunning }) => isRunning);
  return (
    <div role="status" className="space-y-1.5 text-xs text-neutral-400">
      {steps.map(({ label, isRunning, isOk }, index) => (
        <p key={index} className="flex items-center gap-2">
          {isRunning ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : isOk ? <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" /> : <CircleAlert className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />}
          {label}{!isRunning && !isOk && ': did not work'}
        </p>
      ))}
      {isBetween && <p className="flex items-center gap-2"><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> {kind === 'research' ? 'Searching the web. This can take up to a minute.' : 'Waiting for the AI'}</p>}
    </div>
  );
};

const Answer = ({ message, isLast, isBusy, onDecide, onPick }) => {
  const [isCopied, setIsCopied] = useState(false);
  const [isReporting, setIsReporting] = useState(false);
  const { text, steps = [], sources = [], searches = [], actions = [], choices, changedNothing, notice, provider, model, isResearch } = message;
  const source = model && `${provider === 'workspace' ? 'Workspace AI' : 'Your key'}, ${model}`;
  const failed = choices ? [] : steps.filter(({ isOk }) => !isOk);
  // What was done or prepared is on its card.
  const done = [...new Set(steps.filter(({ isOk, isAction }) => isOk && !isAction).map(({ label }) => label))];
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
      {changedNothing && <p className="mt-2 text-[11px] text-amber-300">Nothing was changed or sent for this answer.</p>}
      {actions.map((action) => <ActionCard key={action.id} action={action} onDecide={onDecide} />)}
      {choices && isLast && (
        <div role="group" aria-label="Who do you mean?" className="mt-3 flex flex-col items-start gap-1.5">
          {choices.map((person) => (
            <button key={person.id} type="button" onClick={() => onPick(message, person)} disabled={isBusy} className="rounded-lg border border-neutral-700 px-3 py-1.5 text-left text-xs font-semibold text-white transition hover:bg-neutral-900 disabled:opacity-50">
              {person.name} <span className="font-normal text-neutral-400">{person.detail}</span>
            </button>
          ))}
        </div>
      )}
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
          {source && <p className="break-words">{source}</p>}
        </div>
        <div className="flex shrink-0">
          <button type="button" onClick={() => setIsReporting(true)} aria-label="Report answer" title="Report answer" className="rounded p-1 transition hover:text-white"><Flag className="h-3.5 w-3.5" aria-hidden="true" /></button>
          <button type="button" onClick={copy} aria-label="Copy answer" title="Copy answer" className="rounded p-1 transition hover:text-white">
            {isCopied ? <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
          </button>
        </div>
      </div>
      {isReporting && <ReportDialog subject={{ kind: 'AI_ANSWER', content: text, model: source }} onClose={() => setIsReporting(false)} />}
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
  const { pathname, search } = useLocation();

  const [shouldRender, setShouldRender] = useState(isOpen);
  const [isSlideActive, setIsSlideActive] = useState(false);
  const [settings, setSettings] = useState(null);
  const [settingsError, setSettingsError] = useState('');
  const [input, setInput] = useState('');
  const { messages, running, ask: send, decide, reset, stop } = useCopilotChat(profile?.id);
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
  const address = pathname + search;
  const openedOn = useRef(address);
  useEffect(() => {
    if (openedOn.current !== address && isOpen) onClose();
    openedOn.current = address;
  }, [address, isOpen, onClose]);

  const isReady = Boolean(settings) && canUseCopilot(settings);
  useEffect(() => { if (isSlideActive) endRef.current?.scrollIntoView({ block: 'end' }); }, [messages, running, isSlideActive]);
  useEffect(() => { if (isSlideActive && isReady && !running) inputRef.current?.focus({ preventScroll: true }); }, [isSlideActive, isReady, running]);

  const ask = (text, options) => {
    setInput('');
    send(text, { ...options, onSetupNeeded: loadSettings });
  };
  const pick = ({ questionId, question }, person) => ask(question.text, { shown: `${person.name} (${person.detail})`, again: { questionId, picked: [...question.picked, person.id] } });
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
            <div className="border-b border-neutral-800 px-4 py-2.5"><AiPicker settings={settings} onChange={setSettings} disabled={Boolean(running)} hasWorkspace={settings.workspace.inCopilot} /></div>
            <div className="flex-1 space-y-3.5 overflow-y-auto p-4" role="log" aria-label="Chat with the Copilot">
              {!messages.length && (
                <div className="space-y-2 pt-6 text-center">
                  <p className="text-sm font-bold text-white">What can I do for you, {profile?.full_name?.split(' ')[0]}?</p>
                  <p className="mx-auto max-w-sm text-xs leading-relaxed text-neutral-400">I look things up and do them for you: send messages, create and change tasks, projects, meetings and bug reports, with the same rights as you. I ask first when it reaches several people or is not clear. Start with <code className="text-neutral-200">/research</code> to search the web.</p>
                </div>
              )}
              {messages.map((message, index) => {
                if (message.role === 'user') return <div key={message.id} className="flex justify-end"><p className="max-w-[92%] whitespace-pre-wrap break-words rounded-2xl rounded-br-sm border border-neutral-700 bg-neutral-800 px-3.5 py-2.5 text-xs text-white">{message.text}</p></div>;
                if (!message.isError) return <Answer key={message.id} message={message} isLast={index === messages.length - 1} isBusy={Boolean(running)} onDecide={decide} onPick={pick} />;
                return (
                  <div key={message.id} role="alert" className="max-w-[92%] rounded-2xl rounded-bl-sm border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-red-300">
                    {message.text}
                    <button type="button" onClick={() => ask(message.retry.text, message.retry)} disabled={Boolean(running)} className="ml-1 font-semibold text-white underline underline-offset-4 disabled:opacity-50">Try again</button>
                    {message.actions.map((action) => <ActionCard key={action.id} action={action} onDecide={decide} />)}
                  </div>
                );
              })}
              {running && <Steps running={running} />}
              <div ref={endRef} />
            </div>

            <div className="border-t border-neutral-800 p-3">
              <div className="mb-2.5 flex gap-1.5 overflow-x-auto [scrollbar-width:none]">
                {suggestions.map(({ label, prompt }) => (
                  <button key={label} type="button" onClick={() => ask(prompt, { shown: label })} disabled={Boolean(running)} className="shrink-0 rounded-lg border border-neutral-800 bg-neutral-900 px-2.5 py-1.5 text-[11px] font-medium text-neutral-300 transition hover:border-neutral-600 hover:text-white disabled:opacity-50">{label}</button>
                ))}
                <button type="button" onClick={() => { setInput('/research '); inputRef.current?.focus(); }} disabled={Boolean(running)} className="shrink-0 rounded-lg border border-neutral-800 bg-neutral-900 px-2.5 py-1.5 text-[11px] font-medium text-neutral-300 transition hover:border-neutral-600 hover:text-white disabled:opacity-50">Search the web</button>
              </div>
              <form onSubmit={(e) => { e.preventDefault(); if (!running) ask(input); }} className="flex items-end gap-2">
                <textarea
                  ref={inputRef} rows={1} value={input} onChange={(e) => setInput(e.target.value)} maxLength={8000} aria-label="Message to the Copilot" placeholder="Ask, or say what to do"
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (!running) ask(input); } }}
                  className="max-h-32 min-h-[42px] flex-1 resize-none rounded-xl border border-neutral-800 bg-neutral-900 px-3.5 py-2.5 text-sm text-white placeholder-neutral-500 outline-none transition [field-sizing:content] focus:border-white"
                />
                {running ? <button type="button" onClick={stop} aria-label="Stop" title="Stop" className="shrink-0 rounded-xl border border-neutral-700 p-3 text-white transition hover:bg-neutral-900"><Square className="h-4 w-4" aria-hidden="true" /></button>
                  : <button type="submit" disabled={!input.trim()} aria-label="Send" className="shrink-0 rounded-xl bg-white p-3 text-black transition hover:bg-neutral-200 disabled:opacity-40"><Send className="h-4 w-4" aria-hidden="true" /></button>}
              </form>
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export default AICopilotDrawer;
