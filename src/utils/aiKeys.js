/** Words and rules for personal AI keys, shared by the settings page and the Copilot. */
const GOOD = 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300';
const WARNING = 'border-amber-500/30 bg-amber-500/10 text-amber-300';
const BAD = 'border-red-500/30 bg-red-500/10 text-red-300';
const STATUS = {
  connected: ['Connected', GOOD], limited: ['Limit reached', WARNING], unavailable: ['Provider unavailable', WARNING],
  model: ['Model not available', WARNING], denied: ['Access refused', BAD], invalid: ['Key not accepted', BAD]
};
const SWITCHED_OFF = ['Switched off', 'border-neutral-700 text-neutral-400'];

export const statusOf = ({ isEnabled, status }) => (isEnabled ? STATUS[status] : SWITCHED_OFF);

export const MODES = [
  { value: 'low', label: 'Low', hint: 'Fast and cheap' },
  { value: 'normal', label: 'Normal', hint: 'Balanced' },
  { value: 'high', label: 'High', hint: 'Thinks longer, uses more tokens' }
];

/** Whether the Copilot can answer this person at all. A key that was refused needs their attention first. */
export const canUseCopilot = ({ workspace, keys }) => workspace.inCopilot || keys.some(({ isEnabled, status }) => isEnabled && !['invalid', 'denied'].includes(status));

const OUTCOMES = { limited: 'Limit reached', invalid: 'Key not accepted', denied: 'Access refused', model: 'Model could not answer', unavailable: 'Provider unavailable', error: 'Other error' };
export const outcomeLabel = (outcome) => OUTCOMES[outcome] || outcome;
