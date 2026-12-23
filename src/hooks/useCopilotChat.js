import { useEffect, useSyncExternalStore } from 'react';
import { copilotApi } from '../api/copilotApi';
import { readAnswer, toTurn } from '../utils/copilotMessages';
import { describeError } from '../utils/notices';

const RESEARCH = /^\/research\b\s*/i;
const EMPTY = { messages: [], running: null };

// The chat lives outside the drawer, so it is still there after a link in it opened another page.
// It is never saved: reloading the page or signing in as somebody else ends it.
let owner = null;
let chat = EMPTY;
let stopper = null;
const listeners = new Set();
const subscribe = (listener) => { listeners.add(listener); return () => listeners.delete(listener); };
const set = (change) => { chat = { ...chat, ...change }; listeners.forEach((listener) => listener()); };
const add = (role, values) => set({ messages: [...chat.messages, { id: crypto.randomUUID(), role, ...values }] });

const setCard = (id, change) => set({
  messages: chat.messages.map((message) => (message.actions?.some((action) => action.id === id)
    ? { ...message, actions: message.actions.map((action) => (action.id === id ? { ...action, ...change } : action)) } : message))
});
const waiting = () => chat.messages.flatMap(({ actions = [] }) => actions.filter(({ status }) => status === 'waiting'));

async function decide(id, isConfirmed) {
  setCard(id, { isBusy: true, error: '' });
  try {
    setCard(id, { ...(await (isConfirmed ? copilotApi.confirm(id) : copilotApi.cancel(id))), isBusy: false });
  } catch (err) {
    setCard(id, { isBusy: false, error: describeError(err, 'This did not work, so nothing was changed.') });
  }
}

function reset() {
  stopper?.abort();
  stopper = null;
  chat = EMPTY;
  listeners.forEach((listener) => listener());
}

/** Sends a question. `again` is a question that is sent another time: { questionId, picked }. */
async function ask(wanted, { shown = wanted, again, onSetupNeeded } = {}) {
  const text = wanted.trim();
  if (!text || chat.running) return;
  const cards = waiting();
  const answer = !again && cards.length === 1 && readAnswer(text);
  if (answer) {
    add('user', { text: shown });
    await decide(cards[0].id, answer === 'yes');
    return;
  }

  const isResearch = RESEARCH.test(text);
  const topic = text.replace(RESEARCH, '');
  if (isResearch && !topic) {
    add('assistant', { text: 'Write what to look for, for example `/research How do other teams plan sprints?`' });
    return;
  }
  const { questionId = crypto.randomUUID(), picked = [] } = again || {};
  add('user', { text: shown, sent: text });
  const known = chat.messages.filter(({ isError }) => !isError);
  const mine = new AbortController();
  stopper = mine;
  set({ running: { kind: isResearch ? 'research' : 'answer', steps: [] } });
  const isCurrent = () => stopper === mine; // the chat may have been reset meanwhile
  const onStep = ({ number, card, ...step }) => {
    if (!isCurrent()) return;
    const steps = [...chat.running.steps];
    steps[number] = step;
    set({ running: { ...chat.running, steps } });
  };
  try {
    const result = isResearch ? await copilotApi.research(topic, mine.signal)
      : await copilotApi.ask({ questionId, picked, messages: known.map(toTurn), hasReadTexts: known.some(({ hasReadTexts }) => hasReadTexts) }, { onStep, signal: mine.signal });
    if (isCurrent()) add('assistant', { ...result, isResearch, question: { text, picked } });
  } catch (err) {
    if (!isCurrent()) return;
    if (err.code === 'AI_SETUP_NEEDED') onSetupNeeded?.();
    const wasStopped = mine.signal.aborted;
    // Something may have been done before it failed. What is on the server counts, not what was seen here.
    let actions = [];
    let isUnsure = false;
    if (!isResearch && (wasStopped || !err.status || err.status >= 500)) {
      try {
        actions = await copilotApi.loadActions(questionId);
      } catch {
        isUnsure = true; // said below
      }
    }
    if (!isCurrent()) return;
    const problem = wasStopped ? 'You stopped this.' : describeError(err, 'The Copilot could not answer.');
    const outcome = isUnsure ? ' It is not known whether something was done before. Check it in the app, or try again: nothing is done twice.' : actions.length ? ' This was done or prepared before:' : '';
    add('assistant', { text: problem + outcome, isError: true, actions, retry: { text, shown, again: { questionId, picked } } });
  } finally {
    if (isCurrent()) {
      stopper = null;
      set({ running: null });
    }
  }
}

export function useCopilotChat(profileId) {
  const { messages, running } = useSyncExternalStore(subscribe, () => chat);
  useEffect(() => {
    if (owner !== profileId && owner !== null) reset();
    owner = profileId;
  }, [profileId]);
  return { messages: owner === profileId ? messages : EMPTY.messages, running, ask, decide, reset, stop: () => stopper?.abort() };
}
