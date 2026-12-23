/** Sorting, filtering and describing the models of an AI provider. Only what the provider said is used; `null` means it said nothing. */
export const MODES = [
  { value: 'minimal', label: 'Minimal', hint: 'Answers almost at once' },
  { value: 'low', label: 'Low', hint: 'Fast and cheap' },
  { value: 'normal', label: 'Normal', hint: 'Balanced' },
  { value: 'high', label: 'High', hint: 'Thinks longer, uses more tokens' },
  { value: 'xhigh', label: 'Extra high', hint: 'For hard problems, slow' },
  { value: 'max', label: 'Maximum', hint: 'Slowest and most expensive' }
];
export const modeLabel = (mode) => MODES.find(({ value }) => value === mode)?.label || mode;

const LONG_CONTEXT = 200_000;
const LOW_PRICE = 1;
const nameHas = (pattern) => ({ id, label }) => pattern.test(`${id} ${label}`);
/** `isStated` says whether the provider says anything about it; a filter that would have to guess is not offered. */
export const FILTERS = [
  { id: 'tools', label: 'Can do things in the Copilot', isStated: ({ tools }) => tools !== null, test: ({ tools }) => tools === true },
  { id: 'reasoning', label: 'Reasoning', isStated: ({ reasoning, modes }) => reasoning !== null || modes.length > 1, test: ({ reasoning, modes }) => reasoning || modes.length > 1 },
  { id: 'vision', label: 'Reads pictures', isStated: ({ inputs }) => inputs !== null, test: ({ inputs }) => inputs?.includes('image') },
  { id: 'audio', label: 'Reads audio', isStated: ({ inputs }) => inputs !== null, test: ({ inputs }) => inputs?.includes('audio') },
  { id: 'long', label: '200,000 tokens or more', isStated: ({ context }) => context !== null, test: ({ context }) => context >= LONG_CONTEXT },
  { id: 'free', label: 'Free', isStated: ({ price }) => price !== null, test: ({ price }) => price?.input === 0 && price.output === 0 },
  { id: 'budget', label: 'Up to $1 per million tokens', isStated: ({ price }) => price !== null, test: ({ price }) => price && Math.max(price.input, price.output) <= LOW_PRICE },
  { id: 'fast', label: 'Small and fast, by name', isStated: () => true, test: nameHas(/\b(flash|mini|lite|nano|instant|small|haiku|air)\b/i) },
  { id: 'coding', label: 'Coding, by name', isStated: () => true, test: nameHas(/\b(code|coder|coding|codex|codestral|devstral)\b/i) }
];
export const filtersFor = (models) => FILTERS.filter(({ isStated, test }) => models.some(isStated) && models.some(test));

const last = (value, missing) => (value ?? null) === null ? missing : value;
export const SORTS = [
  { id: 'recommended', label: 'Recommended first' },
  { id: 'latest', label: 'Newest first', isStated: ({ created }) => created !== null, compare: (a, b) => last(b.created, '').localeCompare(last(a.created, '')) },
  { id: 'price', label: 'Cheapest first', isStated: ({ price }) => price !== null, compare: (a, b) => last(a.price?.output, Infinity) - last(b.price?.output, Infinity) || 0 },
  { id: 'context', label: 'Longest context first', isStated: ({ context }) => context !== null, compare: (a, b) => last(b.context, -1) - last(a.context, -1) },
  { id: 'name', label: 'By name', isStated: () => true, compare: (a, b) => a.label.localeCompare(b.label) }
];
export const sortsFor = (models) => SORTS.filter(({ isStated }) => !isStated || models.some(isStated));

export function findModels(models, { search = '', filters = [], sort = 'recommended', recommended = '' } = {}) {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const active = FILTERS.filter(({ id }) => filters.includes(id));
  const found = models.filter((model) => {
    const text = `${model.id} ${model.label} ${model.description || ''}`.toLowerCase();
    return words.every((word) => text.includes(word)) && active.every(({ test }) => test(model));
  });
  const { compare } = SORTS.find(({ id }) => id === sort);
  return compare ? found.sort(compare) : found.sort((a, b) => Number(b.id === recommended) - Number(a.id === recommended));
}

const tokens = (value) => (value >= 1_000_000 ? `${+(value / 1_000_000).toFixed(1)}M` : `${Math.round(value / 1000)}K`);
const dollars = (value) => `$${value < 0.01 && value > 0 ? value.toPrecision(1) : +value.toFixed(2)}`;
export const priceText = (price) => (!price ? 'price not stated' : price.input === 0 && price.output === 0 ? 'free' : `${dollars(price.input)} in, ${dollars(price.output)} out per million tokens`);

/** One line of facts, for example "1M context, $0.1 in, $0.4 out per million tokens, new 2026-11-02". */
export function factsOf({ context, price, created, inputs }) {
  const more = inputs?.filter((input) => input !== 'text') || [];
  return [context !== null && `${tokens(context)} context`, price && priceText(price), more.length > 0 && `reads ${more.join(', ')}`, created && `from ${created}`].filter(Boolean).join(', ');
}
