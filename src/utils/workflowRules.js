/** Checks, explains and evaluates an automation. Pure functions: nothing here runs text as code. */
import { ACTIONS, entityOf, EVERY, FIELDS, OPERATORS, PEOPLE_OF, TRIGGERS, WORDS_OF } from './workflowCatalog.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isId = (value) => typeof value === 'string' && UUID.test(value);
const ROLES = { 'role:FOUNDER': 'the Founder', 'role:ADMIN': 'the Admins', 'role:FOUNDING_ADVISOR': 'the Founding Advisors' };
export const ROLE_REFS = ROLES;
const MAX = { groups: 5, rules: 10, actions: 10, text: 2000, line: 200, items: 30 };
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/** Only what the catalogue lists itself, never something every object has, such as `constructor`. */
const entry = (list, key) => (list && typeof key === 'string' && Object.hasOwn(list, key) ? list[key] : undefined);
const wholeNumber = (value, min, max) => { const number = Number(value); return value !== '' && value !== null && value !== undefined && Number.isInteger(number) && number >= min && number <= max ? number : null; };

/**
 * Reads what a person or the Copilot wrote and returns { workflow, problems }. The workflow holds only known parts,
 * so nothing unexpected can reach the engine. It may run only without problems.
 */
export function checkWorkflow(input = {}) {
  const problems = [];
  const say = (text) => problems.push(text);
  const line = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
  const name = line(input.name, 120);
  if (name.length < 3) say('Give the automation a name with at least 3 characters.');
  const trigger = entry(TRIGGERS, input.trigger) ? input.trigger : null;
  if (!trigger) say('Choose when it starts.');
  const entity = entityOf(trigger);

  const config = input.triggerConfig || {};
  let triggerConfig = {};
  if (trigger === 'SCHEDULE') {
    triggerConfig = { every: EVERY.some(([key]) => key === config.every) ? config.every : null, time: /^([01]\d|2[0-3]):[0-5]\d$/.test(config.time) ? config.time : null };
    if (!triggerConfig.every || !triggerConfig.time) say('Choose how often and at what time it starts.');
    if (triggerConfig.every === 'WEEK' && !(triggerConfig.weekday = wholeNumber(config.weekday, 1, 7))) say('Choose the day of the week.');
    if (triggerConfig.every === 'MONTH' && !(triggerConfig.day = wholeNumber(config.day, 1, 28))) say('Choose a day of the month from 1 to 28.');
  } else if (trigger && TRIGGERS[trigger][3]) {
    for (const [key, [label, min, max]] of Object.entries(TRIGGERS[trigger][3])) {
      triggerConfig[key] = wholeNumber(config[key], min, max);
      if (triggerConfig[key] === null) say(`${label}: a whole number from ${min} to ${max}.`);
    }
  }

  const match = (value) => (value === 'ANY' ? 'ANY' : 'ALL');
  const groups = (Array.isArray(input.conditions?.groups) ? input.conditions.groups : []).slice(0, MAX.groups + 1).map((group) => ({ match: match(group?.match), rules: (Array.isArray(group?.rules) ? group.rules : []).slice(0, MAX.rules + 1).map((rule) => checkRule(rule || {}, entity, say)) })).filter(({ rules }) => rules.length);
  if (groups.length > MAX.groups || groups.some(({ rules }) => rules.length > MAX.rules)) say(`At most ${MAX.groups} groups with ${MAX.rules} conditions each.`);

  const wanted = Array.isArray(input.actions) ? input.actions : [];
  if (!wanted.length) say('Add at least one action.');
  if (wanted.length > MAX.actions) say(`At most ${MAX.actions} actions.`);
  const actions = wanted.slice(0, MAX.actions).map((action, index) => checkAction(action || {}, entity, (text) => say(`Action ${index + 1}: ${text}`)));

  const settings = {
    needsApproval: input.settings?.needsApproval === true, hourlyLimit: wholeNumber(input.settings?.hourlyLimit ?? 20, 1, 100), maxRetries: wholeNumber(input.settings?.maxRetries ?? 2, 0, 5), tells: ['FAILURE', 'ALWAYS', 'NEVER'].includes(input.settings?.tells) ? input.settings.tells : 'FAILURE'
  };
  if (settings.hourlyLimit === null) say('The limit is a whole number from 1 to 100 runs in an hour.');
  if (settings.maxRetries === null) say('It can try again 0 to 5 times.');
  return { workflow: { name, description: line(input.description, 1000), trigger, triggerConfig, conditions: { match: match(input.conditions?.match), groups }, actions, settings }, problems };
}

function checkRule({ field, operator, value }, entity, say) {
  const [label, type, choices] = entry(FIELDS[entity], field) || [];
  if (!label) { say('A condition uses something this start does not have.'); return { field: String(field ?? ''), operator: '', value: null }; }
  const rule = { field, operator, value: null };
  if (!entry(OPERATORS[type], operator)) { say(`"${label}": choose how to compare.`); return rule; }
  if (operator === 'empty') return rule;
  const fits = (one) => ({ text: () => typeof one === 'string' && one.trim() && one.length <= MAX.line, number: () => one !== '' && one !== null && typeof one !== 'boolean' && Number.isFinite(Number(one)), flag: () => typeof one === 'boolean', choice: () => choices.some(([key]) => key === one) }[type] || (() => isId(one)))();
  const values = operator === 'in' ? value : [value];
  if (!Array.isArray(values) || !values.length || values.length > 30 || !values.every(fits)) { say(`"${label}": choose a value.`); return rule; }
  rule.value = operator === 'in' ? values : type === 'number' ? Number(value) : type === 'text' ? value.trim() : value;
  return rule;
}

export const wordsIn = (text) => [...String(text ?? '').matchAll(/\{\{\s*([\w ]*?)\s*\}\}/g)].map(([, word]) => word);
const isRef = (value, entity) => (typeof value === 'string') && (isId(value) || (value.startsWith('ref:') && Boolean(entry(PEOPLE_OF[entity], value.slice(4)))));

function checkAction({ type, config = {} }, entity, say) {
  const action = entry(ACTIONS, type);
  if (!action) { say('choose what to do.'); return { type: null, config: {} }; }
  if (action.entity && action.entity !== entity) say(`"${action.label}" needs a start with a task.`);
  if (action.needs && !PEOPLE_OF[entity]?.[action.needs]) say(`"${action.label}" does not fit this start, because it has no department.`);
  const result = {};
  for (const [key, [label, kind, { isRequired, min, max, choices } = {}]] of Object.entries(action.fields)) {
    const value = config[key];
    const isEmpty = value === undefined || value === null || value === '' || (Array.isArray(value) && !value.length);
    if (isEmpty) {
      result[key] = kind === 'people' || kind === 'list' ? [] : '';
      if (isRequired) say(`"${label}" is missing.`);
      continue;
    }
    const wrong = () => { result[key] = ''; say(`"${label}" is not valid.`); };
    if (kind === 'line' || kind === 'words') {
      result[key] = typeof value === 'string' ? value.trim() : '';
      const unknown = wordsIn(value).filter((word) => !WORDS_OF[entity]?.includes(word));
      if (unknown.length) say(`"${label}" uses {{${unknown[0]}}}, which this start does not have.`);
      if (result[key].length > (kind === 'line' ? MAX.line : MAX.text)) say(`"${label}" is too long.`);
    } else if (kind === 'list') {
      result[key] = (Array.isArray(value) ? value : String(value).split('\n')).map((item) => String(item).trim().slice(0, MAX.line)).filter(Boolean);
      if (!result[key].length || result[key].length > MAX.items) say(`"${label}": 1 to ${MAX.items} lines.`);
    } else if (kind === 'people') {
      result[key] = Array.isArray(value) ? [...new Set(value)] : [];
      if (!Array.isArray(value) || value.length > 50 || !value.every((one) => ROLES[one] || isRef(one, entity))) wrong();
    } else if (kind === 'person') { if (isRef(value, entity)) result[key] = value; else wrong(); }
    else if (kind === 'choice') { if (choices.some(([one]) => one === value)) result[key] = value; else wrong(); }
    else if (kind === 'number') { result[key] = Number(value); if (!Number.isFinite(result[key]) || result[key] < min || result[key] > max) say(`"${label}": a number from ${min} to ${max}.`); }
    else if (kind === 'time') { if (/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) result[key] = value; else wrong(); }
    else if (kind === 'link') { if (typeof value === 'string' && value.length <= 500 && /^https:\/\/\S+$/i.test(value)) result[key] = value; else wrong(); }
    else if (kind === 'goalResult') { if (typeof value === 'string' && value.split(':').length === 2 && value.split(':').every(isId)) result[key] = value; else wrong(); }
    else if (isId(value)) result[key] = value;
    else wrong();
  }
  return { type, config: result };
}

// ---------------------------------------------------------------------------
// Running
// ---------------------------------------------------------------------------
const COMPARE = {
  is: (actual, value) => actual === value, is_not: (actual, value) => actual !== value, in: (actual, value) => value.includes(actual),
  contains: (actual, value) => actual.includes(value), not_contains: (actual, value) => !actual.includes(value),
  gt: (actual, value) => actual > value, gte: (actual, value) => actual >= value, lt: (actual, value) => actual < value, lte: (actual, value) => actual <= value
};
/** A field that is not known fits only "is empty" and "is not". A person can be in several departments: one that fits is enough. */
export function fitsRule({ operator, value }, actual) {
  const list = (Array.isArray(actual) ? actual : [actual]).filter((one) => one !== null && one !== undefined && one !== '');
  if (operator === 'empty') return !list.length;
  if (!list.length) return operator === 'is_not' || operator === 'not_contains';
  const lower = (one) => (typeof one === 'string' && !UUID.test(one) ? one.toLowerCase() : one);
  const wanted = Array.isArray(value) ? value.map(lower) : lower(value);
  return ['is_not', 'not_contains'].includes(operator) ? list.every((one) => COMPARE[operator](lower(one), wanted)) : list.some((one) => COMPARE[operator](lower(one), wanted));
}
const combine = (match, results) => !results.length || (match === 'ANY' ? results.some(Boolean) : results.every(Boolean));
export function evaluateConditions({ match, groups }, facts) {
  const checked = groups.map((group) => ({ match: group.match, rules: group.rules.map((rule) => ({ ...rule, passed: fitsRule(rule, facts[rule.field]) })) }));
  return { passed: combine(match, checked.map((group) => combine(group.match, group.rules.map(({ passed }) => passed)))), groups: checked };
}
/** Puts the words of the record into a text. Each word is used once as it is: a title that contains {{...}} stays a title. */
export const fillWords = (text, words) => String(text).replace(/\{\{\s*([\w ]*?)\s*\}\}/g, (_, word) => String(words[word] ?? '').trim() || '(not set)');

// ---------------------------------------------------------------------------
// Explaining
// ---------------------------------------------------------------------------
/** `names` turns ids into names: { [id]: name }. */
export function describeRule({ field, operator, value }, entity, names = {}) {
  const [label, type, choices = []] = FIELDS[entity]?.[field] || [field, 'text'];
  const show = (one) => (type === 'flag' ? (one ? 'yes' : 'no') : choices.find(([key]) => key === one)?.[1] || names[one] || (isId(one) ? 'a record that was deleted' : String(one ?? '')));
  return `${label} ${OPERATORS[type]?.[operator] || operator}${operator === 'empty' ? '' : ` ${(Array.isArray(value) ? value : [value]).map(show).join(' or ')}`}`;
}
export function describeTrigger({ trigger, triggerConfig = {} }) {
  if (trigger === 'SCHEDULE') return `${{ DAY: 'Every working day', WEEK: `Every ${WEEKDAYS[triggerConfig.weekday - 1] || 'week'}`, MONTH: `On day ${triggerConfig.day} of every month` }[triggerConfig.every] || 'At a fixed time'} at ${triggerConfig.time || 'a time you choose'}`;
  if (trigger === 'PROJECT_DUE_SOON') return `A project is due in ${triggerConfig.days ?? 'some'} days`;
  return TRIGGERS[trigger]?.[1] || 'Nothing chosen';
}
export const describePerson = (value, entity, names = {}) => ROLES[value] || (String(value).startsWith('ref:') ? PEOPLE_OF[entity]?.[value.slice(4)] : names[value]) || 'somebody who is not here any more';
export function describeAction({ type, config }, entity, names = {}) {
  const action = ACTIONS[type];
  if (!action) return 'Nothing chosen';
  const people = [config.people, config.person].flat().filter(Boolean).map((one) => describePerson(one, entity, names));
  const status = type === 'set_task_status' && ACTIONS[type].fields.status[2].choices.find(([key]) => key === config.status)?.[1];
  return [action.label, status && `to ${status}`, people.length && `${['create_task', 'create_checklist'].includes(type) ? 'for' : type === 'add_project_member' ? '' : 'to'} ${people.join(', ')}`.trim(), config.groupId && `to ${names[config.groupId] || 'a group'}`, config.title && `"${config.title}"`].filter(Boolean).join(' ');
}
export function describeWorkflow(workflow, names) {
  const entity = entityOf(workflow.trigger);
  const { match, groups } = workflow.conditions;
  const join = (list, how) => list.join(how === 'ANY' ? ' or ' : ' and ');
  const conditions = groups.map((group) => { const text = join(group.rules.map((rule) => describeRule(rule, entity, names)), group.match); return groups.length > 1 && group.rules.length > 1 ? `(${text})` : text; });
  return [`When: ${describeTrigger(workflow)}.`, groups.length > 0 && `Only if: ${join(conditions, match)}.`, workflow.settings.needsApproval && 'An Admin approves each run first.', `Then: ${workflow.actions.map((action) => describeAction(action, entity, names)).join('; ')}.`].filter(Boolean).join('\n');
}
