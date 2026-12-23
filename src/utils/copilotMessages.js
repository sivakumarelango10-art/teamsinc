const YES = /^(yes|yes please|yep|yeah|ok|okay|sure|confirm|do it|go ahead|proceed)[.!]?$/i;
const NO = /^(no|no thanks|nope|cancel|stop|never ?mind|don'?t do it)[.!]?$/i;

/** 'yes', 'no' or null. Anything with more words than a plain answer goes to the Copilot. */
export const readAnswer = (text) => (YES.test(text.trim()) ? 'yes' : NO.test(text.trim()) ? 'no' : null);

const WORDS = { done: 'was done', cancelled: 'was cancelled', waiting: 'still needs a confirmation' };

/** What the AI sees of a message later: also what became of the cards. */
export const toTurn = ({ role, text, sent, actions = [] }) => ({
  role, text: [sent || text, ...actions.map(({ title, card, status }) => `[${title} "${card.title}" ${WORDS[status]}]`)].join('\n')
});
