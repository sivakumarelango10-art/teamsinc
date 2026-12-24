/** Checks, explains and evaluates an automation. Pure functions: nothing here runs text as code. */
import { isRepository, readAddresses } from './integrationCatalog.js';
import { describeSchedule, isTimeZone } from './schedule.js';
import { ACTIONS, COMMON_FIELDS, entityOf, EVERY, FIELDS, OPERATORS, PEOPLE_OF, TRIGGERS, WORDS_OF } from './workflowCatalog.js';
import { asSteps, edgesOf, inOrder, KINDS, stepsBefore, wayName, waysOf, withPlaces } from './workflowGraph.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isId = (value) => typeof value === 'string' && UUID.test(value);
const ROLES = { 'role:FOUNDER': 'the Founder', 'role:ADMIN': 'the Admins', 'role:FOUNDING_ADVISOR': 'the Founding Advisors' };
export const ROLE_REFS = ROLES;
const MAX = { groups: 5, rules: 10, steps: 40, ways: 6, text: 2000, line: 200, items: 30 };
export const SCOPES = { PERSONAL: 'Only for me', DEPARTMENT: 'For a department', WORKSPACE: 'For everybody' };
export const DELAY_UNITS = { MINUTES: ['minutes', 5, 10_080], HOURS: ['hours', 1, 720], DAYS: ['days', 1, 60] };
export const APPROVERS = { ADMIN: 'the Founder or an Admin', FOUNDER: 'the Founder', MANAGER: 'the department manager' };
const STEP_ID = /^[a-z][a-z0-9]{0,15}$/;

/** Only what the catalogue lists itself, never something every object has, such as `constructor`. */
const entry = (list, key) => (list && typeof key === 'string' && Object.hasOwn(list, key) ? list[key] : undefined);
const wholeNumber = (value, min, max) => { const number = Number(value); return value !== '' && value !== null && value !== undefined && Number.isInteger(number) && number >= min && number <= max ? number : null; };

/**
 * Reads what a person or the Copilot wrote and returns { workflow, problems }. The workflow holds only known parts,
 * so nothing unexpected can reach the engine. It may run only without problems. `stepProblems` holds the first problem of each step.
 */
export function checkWorkflow(input = {}) {
  const problems = [];
  const stepProblems = {};
  const say = (text) => problems.push(text);
  const line = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
  const name = line(input.name, 120);
  if (name.length < 3) say('Give the automation a name with at least 3 characters.');
  const trigger = entry(TRIGGERS, input.trigger) ? input.trigger : null;
  if (!trigger) say('Choose when it starts.');
  const entity = entityOf(trigger);

  const triggerConfig = checkTrigger(trigger, input.triggerConfig || {}, say);

  const read = asSteps(input);
  const ids = new Set();
  const steps = (Array.isArray(read.steps) ? read.steps : []).slice(0, MAX.steps + 1).filter((step) => {
    const fits = step && KINDS[step.kind] && typeof step.id === 'string' && STEP_ID.test(step.id) && step.id !== 'start' && !ids.has(step.id);
    if (fits) ids.add(step.id); else say('A step is not valid.');
    return fits;
  });
  if (steps.length > MAX.steps) say(`At most ${MAX.steps} steps.`);
  const targets = (value) => [...new Set((Array.isArray(value) ? value : []).filter((id) => ids.has(id)))];
  const place = (value) => (Number.isFinite(value) ? Math.round(Math.max(-20_000, Math.min(20_000, value))) : undefined);
  const shape = { start: targets(read.start), steps: steps.map((step) => ({ ...step, next: Object.fromEntries(waysOf({ ...step, ways: Array.isArray(step.ways) ? step.ways.filter(Boolean) : [] }).map((way) => [way, targets(step.next?.[way])]).filter(([, list]) => list.length)) })) };
  const isLoop = !inOrder(shape);
  if (isLoop) say('The steps lead back to themselves. An automation has to come to an end.');
  const parts = shape.steps.map((step, index) => {
    const before = isLoop ? new Set() : stepsBefore(shape, step.id);
    const known = { entity, trigger, outputs: shape.steps.filter(({ id, type }) => before.has(id) && ACTIONS[type]?.output).map(({ id }) => id) };
    const sayHere = (text) => { stepProblems[step.id] ??= text; say(`${step.kind === 'ACTION' ? 'Action' : KINDS[step.kind]} ${shape.steps.slice(0, index + 1).filter(({ kind }) => kind === step.kind).length}: ${text}`); };
    const clean = { id: step.id, kind: step.kind, x: place(step.x), y: place(step.y), next: step.next };
    if (step.kind === 'ACTION') return { ...clean, ...checkAction(step, known, sayHere) };
    if (step.kind === 'BRANCH') return { ...clean, ways: checkWays(step.ways, known, sayHere) };
    if (step.kind === 'DELAY') return { ...clean, config: checkDelay(step.config || {}, sayHere) };
    return { ...clean, config: { approver: Object.hasOwn(APPROVERS, step.config?.approver) ? step.config.approver : 'ADMIN', text: line(step.config?.text, 1000) } };
  });
  if (!parts.some(({ kind }) => kind === 'ACTION')) say('Add at least one action.');
  const reached = new Set(edgesOf(shape).map(({ to }) => to));
  const loose = parts.filter(({ id }) => !reached.has(id));
  for (const { id } of loose) stepProblems[id] ??= 'not connected to the start.';
  if (loose.length) say(`${loose.length === 1 ? 'One step is' : `${loose.length} steps are`} not connected to the start.`);

  const settings = { hourlyLimit: wholeNumber(input.settings?.hourlyLimit ?? 20, 1, 100), maxRetries: wholeNumber(input.settings?.maxRetries ?? 2, 0, 5), tells: ['FAILURE', 'ALWAYS', 'NEVER'].includes(input.settings?.tells) ? input.settings.tells : 'FAILURE' };
  if (settings.hourlyLimit === null) say('The limit is a whole number from 1 to 100 runs in an hour.');
  if (settings.maxRetries === null) say('It can try again 0 to 5 times.');
  return { workflow: withPlaces({ name, description: line(input.description, 1000), trigger, triggerConfig, start: shape.start, steps: parts, settings }), problems, stepProblems };
}

function checkTrigger(trigger, config, say) {
  if (trigger === 'SCHEDULE') {
    const every = EVERY.some(([key]) => key === config.every) ? config.every : null;
    const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(config.time) ? config.time : null;
    const result = { every, ...(every !== 'HOUR' && { time }) };
    if (!every || (every !== 'HOUR' && !time)) say('Choose how often and at what time it starts.');
    if (every === 'HOUR' && !(result.hours = [1, 2, 3, 4, 6, 8, 12].find((hours) => hours === Number(config.hours ?? 1)))) say('Choose every 1, 2, 3, 4, 6, 8 or 12 hours.');
    if (every === 'WEEK') {
      result.weekdays = [...new Set((Array.isArray(config.weekdays) ? config.weekdays : [config.weekday]).map((day) => wholeNumber(day, 1, 7)).filter(Boolean))].sort();
      if (!result.weekdays.length) say('Choose at least one day of the week.');
    }
    if (every === 'MONTH' && !(result.day = wholeNumber(config.day, 1, 28))) say('Choose a day of the month from 1 to 28.');
    if (every === 'ONCE' && !(result.date = /^\d{4}-\d{2}-\d{2}$/.test(config.date) && !Number.isNaN(Date.parse(`${config.date}T00:00:00Z`)) ? config.date : null)) say('Choose the date.');
    if (config.timeZone) { if (isTimeZone(config.timeZone)) result.timeZone = config.timeZone; else say('This time zone does not exist.'); }
    return result;
  }
  return Object.fromEntries(Object.entries((trigger && TRIGGERS[trigger][3]) || {}).map(([key, [label, min, max]]) => {
    if (min === 'text' || min === 'repo') {
      const text = typeof config[key] === 'string' ? config[key].trim().slice(0, 300) : '';
      if (min === 'repo' ? !isRepository(text) : !text) say(`"${label}" is missing${min === 'repo' ? '. Write it as owner/name' : ''}.`);
      return [key, text];
    }
    const value = wholeNumber(config[key], min, max);
    if (value === null) say(`${label}: a whole number from ${min} to ${max}.`);
    return [key, value];
  }));
}
function checkWays(input, known, say) {
  const wanted = (Array.isArray(input) ? input : []).filter(Boolean);
  if (!wanted.length) say('add a condition.');
  if (wanted.length > MAX.ways) say(`at most ${MAX.ways} ways.`);
  const ids = new Set(['else']);
  return wanted.slice(0, MAX.ways).map((way) => {
    const id = typeof way.id === 'string' && STEP_ID.test(way.id) && !ids.has(way.id) ? way.id : null;
    if (id) ids.add(id); else say('a way is not valid.');
    const conditions = checkConditions(way.conditions, known, say);
    if (!conditions.groups.length) say(`"${way.name || 'Yes'}" has no condition.`);
    return { id: id || 'yes', name: typeof way.name === 'string' && way.name.trim() ? way.name.trim().slice(0, 40) : 'Yes', conditions };
  });
}
function checkConditions(input, known, say) {
  const match = (value) => (value === 'ANY' ? 'ANY' : 'ALL');
  const groups = (Array.isArray(input?.groups) ? input.groups : []).slice(0, MAX.groups + 1).map((group) => ({ match: match(group?.match), rules: (Array.isArray(group?.rules) ? group.rules : []).slice(0, MAX.rules + 1).map((rule) => checkRule(rule || {}, known, say)) })).filter(({ rules }) => rules.length);
  if (groups.length > MAX.groups || groups.some(({ rules }) => rules.length > MAX.rules)) say(`at most ${MAX.groups} groups with ${MAX.rules} conditions each.`);
  return { match: match(input?.match), groups };
}
function checkDelay({ amount, unit }, say) {
  const [label, min, max] = entry(DELAY_UNITS, unit) || DELAY_UNITS.HOURS;
  const value = wholeNumber(amount, min, max);
  if (value === null) say(`wait ${min} to ${max.toLocaleString('en-US')} ${label}.`);
  return { amount: value, unit: Object.hasOwn(DELAY_UNITS, unit ?? '') ? unit : 'HOURS' };
}

/** What a condition can look at: fields of the record, the time, the result of an earlier step, and what another service sent. */
export function fieldOf(entity, key) {
  if (typeof key !== 'string') return undefined;
  const fixed = entry(FIELDS[entity], key) || entry(COMMON_FIELDS, key);
  if (fixed) return fixed;
  const result = key.match(/^([a-z][a-z0-9]{0,15})\.text$/);
  if (result) return [`Result of ${result[1]}`, 'value'];
  return entity === 'HOOK' && isDataPath(key) ? [key.slice(5), 'value'] : undefined;
}
/** `data.customer.name`: a place in what another service sent. */
export const isDataPath = (word) => /^data(\.[A-Za-z0-9_-]{1,60}){1,6}$/.test(word);
/** Only what the sender wrote itself is found, never something every object has. */
export const readPath = (value, path) => path.split('.').reduce((at, key) => (at !== null && typeof at === 'object' && Object.hasOwn(at, key) ? at[key] : undefined), value);
export const asText = (value) => (value === null || value === undefined ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value));

function checkRule({ field, operator, value }, { entity, outputs }, say) {
  const [label, type, choices] = fieldOf(entity, field) || [];
  if (!label || (String(field).endsWith('.text') && !field.startsWith('data.') && !outputs.includes(field.slice(0, -5)))) { say('A condition uses something this start does not have.'); return { field: String(field ?? ''), operator: '', value: null }; }
  const rule = { field, operator, value: null };
  if (!entry(OPERATORS[type], operator)) { say(`"${label}": choose how to compare.`); return rule; }
  if (operator === 'empty') return rule;
  const fits = (one) => ({ person: () => one === 'me' || isId(one), value: () => ['string', 'number'].includes(typeof one) && String(one).trim() && String(one).length <= MAX.line, text: () => typeof one === 'string' && one.trim() && one.length <= MAX.line, number: () => one !== '' && one !== null && typeof one !== 'boolean' && Number.isFinite(Number(one)), flag: () => typeof one === 'boolean', choice: () => choices.some(([key]) => key === one) }[type] || (() => isId(one)))();
  const values = operator === 'in' ? value : [value];
  if (!Array.isArray(values) || !values.length || values.length > 30 || !values.every(fits)) { say(`"${label}": choose a value.`); return rule; }
  rule.value = operator === 'in' ? values : type === 'number' ? Number(value) : type === 'text' ? value.trim() : type === 'value' ? String(value).trim() : value;
  return rule;
}

export const wordsIn = (text) => [...String(text ?? '').matchAll(/\{\{\s*([\w .-]*?)\s*\}\}/g)].map(([, word]) => word);
const isRef = (value, entity) => (typeof value === 'string') && (value === 'me' || isId(value) || (value.startsWith('ref:') && Boolean(entry(PEOPLE_OF[entity], value.slice(4)))));

const isWord = (word, { entity, outputs }) => WORDS_OF[entity]?.includes(word) || (word.endsWith('.text') && outputs.includes(word.slice(0, -5))) || (entity === 'HOOK' && isDataPath(word));

function checkAction({ type, config }, known, say) {
  const { entity } = known;
  config ??= {};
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
      const unknown = wordsIn(value).filter((word) => !isWord(word, known));
      if (unknown.length) say(`"${label}" uses {{${unknown[0]}}}, which is not known at this point.`);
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
    else if (kind === 'emails') { const { list, wrong: bad } = readAddresses(value); result[key] = list.join(', '); if (bad) say(`"${bad.slice(0, 80)}" is not an email address.`); else if (!list.length || list.length > 20) say(`"${label}": 1 to 20 addresses.`); }
    else if (kind === 'repo') { if (isRepository(String(value).trim())) result[key] = String(value).trim(); else say(`"${label}": write it as owner/name.`); }
    else if (kind === 'goalResult') { if (typeof value === 'string' && value.split(':').length === 2 && value.split(':').every(isId)) result[key] = value; else wrong(); }
    else if (isId(value)) result[key] = value;
    else wrong();
  }
  if (type === 'mcp_tool' && result.input && !isJsonObject(result.input)) say('"Input as JSON" has to be an object such as {"name": "value"}.');
  return { type, config: result };
}
const isJsonObject = (text) => { try { const value = JSON.parse(text); return typeof value === 'object' && value !== null && !Array.isArray(value); } catch { return false; } };

// ---------------------------------------------------------------------------
// Running
// ---------------------------------------------------------------------------
const COMPARE = {
  is: (actual, value) => actual === value, is_not: (actual, value) => actual !== value, in: (actual, value) => value.includes(actual),
  contains: (actual, value) => actual.includes(value), not_contains: (actual, value) => !actual.includes(value),
  gt: (actual, value) => number(actual) > number(value), gte: (actual, value) => number(actual) >= number(value), lt: (actual, value) => number(actual) < number(value), lte: (actual, value) => number(actual) <= number(value)
};
/** A text that is not a number fits no comparison with a number. */
function number(value) { return typeof value === 'string' && !value.trim() ? NaN : Number(value); }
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
/** `me` is the owner of the automation, for conditions such as "Assigned person is me". */
export function evaluateConditions({ match, groups }, facts, me = null) {
  const factOf = typeof facts === 'function' ? facts : (field) => facts[field];
  const checked = groups.map((group) => ({ match: group.match, rules: group.rules.map((rule) => ({ ...rule, passed: fitsRule(rule.value === 'me' ? { ...rule, value: me } : rule, factOf(rule.field)) })) }));
  return { passed: combine(match, checked.map((group) => combine(group.match, group.rules.map(({ passed }) => passed)))), groups: checked };
}
/** Puts the words of the record into a text. Each word is used once as it is: a title that contains {{...}} stays a title. */
export const fillWords = (text, words) => String(text).replace(/\{\{\s*([\w .-]*?)\s*\}\}/g, (_, word) => asText(typeof words === 'function' ? words(word) : words[word]).trim() || '(not set)');

// ---------------------------------------------------------------------------
// Explaining
// ---------------------------------------------------------------------------
/** `names` turns ids into names: { [id]: name }. */
export function describeRule({ field, operator, value }, entity, names = {}) {
  const [label, type, choices = []] = fieldOf(entity, field) || [field, 'text'];
  const show = (one) => (type === 'flag' ? (one ? 'yes' : 'no') : one === 'me' ? 'me' : choices.find(([key]) => key === one)?.[1] || names[one] || (isId(one) ? 'a record that was deleted' : String(one ?? '')));
  return `${label} ${OPERATORS[type]?.[operator] || operator}${operator === 'empty' ? '' : ` ${(Array.isArray(value) ? value : [value]).map(show).join(' or ')}`}`;
}
export function describeConditions({ match, groups }, entity, names) {
  const join = (list, how) => list.join(how === 'ANY' ? ' or ' : ' and ');
  return join(groups.map((group) => { const text = join(group.rules.map((rule) => describeRule(rule, entity, names)), group.match); return groups.length > 1 && group.rules.length > 1 ? `(${text})` : text; }), match);
}
export function describeTrigger({ trigger, triggerConfig = {} }) {
  if (trigger === 'SCHEDULE') return describeSchedule(triggerConfig);
  if (trigger === 'PROJECT_DUE_SOON') return `A project is due in ${triggerConfig.days ?? 'some'} days`;
  if (trigger === 'GMAIL_RECEIVED' && triggerConfig.query) return `An email arrives in my Gmail that fits "${triggerConfig.query}"`;
  if (trigger === 'GITHUB_RUN_FAILED' && triggerConfig.repo) return `A workflow run of ${triggerConfig.repo} fails on GitHub`;
  return TRIGGERS[trigger]?.[1] || 'Nothing chosen';
}
export const describePerson = (value, entity, names = {}) => (value === 'me' ? 'me' : ROLES[value] || (String(value).startsWith('ref:') ? PEOPLE_OF[entity]?.[value.slice(4)] : names[value]) || 'somebody who is not here any more');
export function describeAction({ type, config }, entity, names = {}) {
  const action = ACTIONS[type];
  if (!action) return 'Nothing chosen';
  const people = [config.people, config.person].flat().filter(Boolean).map((one) => describePerson(one, entity, names));
  const status = ['set_task_status', 'update_project'].includes(type) && ACTIONS[type].fields.status[2].choices.find(([key]) => key === config.status)?.[1];
  return [action.label, status && `to ${status}`, people.length && `${['create_task', 'create_checklist'].includes(type) ? 'for' : type === 'add_project_member' ? '' : 'to'} ${people.join(', ')}`.trim(), config.groupId && `to ${names[config.groupId] || 'a group'}`, config.emails && `${type === 'calendar_event' ? 'with' : 'to'} ${config.emails}`, config.repo && `in ${config.repo}`, config.toolId && `"${names[config.toolId] || 'a tool that is not there any more'}"`, config.title && `"${config.title}"`, type === 'http_request' && config.link && `at ${hostOf(config.link)}`].filter(Boolean).join(' ');
}
const hostOf = (link) => { try { return new URL(link).host; } catch { return 'an address'; } };
export function describeStep(step, entity, names = {}) {
  if (step.kind === 'ACTION') return describeAction(step, entity, names);
  if (step.kind === 'DELAY') return `Wait ${step.config.amount ?? '?'} ${step.config.amount === 1 ? DELAY_UNITS[step.config.unit][0].slice(0, -1) : DELAY_UNITS[step.config.unit][0]}`;
  if (step.kind === 'APPROVAL') return `Ask ${APPROVERS[step.config.approver]} for approval`;
  return step.ways.map(({ name, conditions }) => `${step.ways.length > 1 ? `${name}: ` : ''}${describeConditions(conditions, entity, names) || 'no condition yet'}`).join('; ');
}
/** The whole automation in plain words. Each way is written below the step it belongs to. */
export function describeWorkflow(workflow, names) {
  const entity = entityOf(workflow.trigger);
  const { start, steps } = asSteps(workflow);
  const lines = [`When: ${describeTrigger(workflow)}.`];
  const told = new Set();
  const tell = (ids, depth, first) => ids.forEach((id) => {
    const step = steps.find((one) => one.id === id);
    if (!step || lines.length > 80) return;
    const space = '  '.repeat(depth);
    if (told.has(id)) { lines.push(`${space}${first}continue with step ${step.id}, ${describeStep(step, entity, names)}.`); return; }
    told.add(id);
    const next = Object.entries(step.next || {}).filter(([, list]) => list.length);
    if (step.kind === 'BRANCH' && step.ways.length === 1) {
      lines.push(`${space}${depth || first !== 'Then: ' ? first : ''}Only if: ${describeStep(step, entity, names)}.`);
      if (step.next.yes || step.next[step.ways[0].id]) tell(step.next[step.ways[0].id] || [], depth + (step.next.else ? 1 : 0), 'Then: ');
      if (step.next.else) { lines.push(`${space}Otherwise:`); tell(step.next.else, depth + 1, 'Then: '); }
      return;
    }
    lines.push(`${space}${first}${describeStep(step, entity, names)}.`);
    for (const [way, list] of next) {
      if (way === 'then' || (way === 'approved' && !step.next.rejected)) tell(list, depth, 'Then: ');
      else { lines.push(`${space}${wayName(step, way)}:`); tell(list, depth + 1, 'Then: '); }
    }
  });
  tell(start, 0, 'Then: ');
  return lines.join('\n');
}
/** Everybody and everything the automation names, to look up what these ids are called. */
export const idsIn = (value) => [...new Set(JSON.stringify(value ?? null).match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi) || [])];
