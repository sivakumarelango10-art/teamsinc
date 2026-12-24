/** Automations from words: what the AI can choose from, and a draft made of it. Nothing is saved or switched on here. */
import { ACTIONS, COMMON_FIELDS, entityOf, EVERY, FIELDS, OPERATORS, PEOPLE_OF, TRIGGER_DATA, TRIGGERS, WORDS_OF } from '../../src/utils/workflowCatalog.js';
import { APPROVERS, DELAY_UNITS, ROLE_REFS } from '../../src/utils/workflowRules.js';
import { readText } from '../utils/fields.js';
import { httpError } from '../utils/httpError.js';
import { writeJson } from './aiText.js';
import { checkInput, getOptions } from './workflowService.js';

export const listTriggers = () => Object.entries(TRIGGERS).map(([key, [group, label]]) => ({ key, group, label }));
const choicesOf = (choices) => choices.map(([value]) => value).join(', ');

/** Everything this person can use in an automation with this start. */
export async function partsFor(user, trigger) {
  const entity = entityOf(trigger);
  if (!entity) throw httpError(400, 'There is no such start.');
  const options = await getOptions(user);
  const settings = TRIGGERS[trigger][3];
  const isUsable = ({ entity: only, integration, roles }) => (!only || only === entity) && (integration !== 'email' || options.canSendMail) && (!roles || roles.includes(user.role));
  return {
    trigger,
    triggerConfig: settings === 'schedule' ? { every: EVERY.map(([key]) => key), weekdays: '[1] (Monday) to [7], for WEEK', day: '1 to 28, for MONTH', date: 'YYYY-MM-DD, for ONCE', hours: '1, 2, 3, 4, 6, 8 or 12, for HOUR', time: 'HH:MM, for all but HOUR' } : settings ? Object.fromEntries(Object.entries(settings).map(([key, [label, min, max, start]]) => [key, typeof min === 'string' ? `${label}, text such as ${max}` : `${label}, ${min} to ${max}, usually ${start}`])) : {},
    fields: Object.entries({ ...FIELDS[entity], ...COMMON_FIELDS }).map(([key, [label, type, choices]]) => ({ field: key, label, type, operators: Object.keys(OPERATORS[type]), ...(choices && { values: choices.map(([value]) => value) }) })),
    people: { me: 'the person this automation belongs to', ...Object.fromEntries(Object.entries(PEOPLE_OF[entity]).map(([key, label]) => [`ref:${key}`, label])), ...ROLE_REFS, '<id>': 'one person', note: 'A role fits only where a list of people is asked for' },
    words: [...WORDS_OF[entity].map((word) => `{{${word}}}`), ...(TRIGGER_DATA[trigger] ? TRIGGER_DATA[trigger].map((word) => `{{data.${word}}}`) : entity === 'HOOK' ? ['{{data.some.field}} for what the other service sent'] : [])],
    actions: Object.entries(ACTIONS).filter(([, action]) => isUsable(action)).map(([type, { label, fields, output }]) => ({ type, label, ...(output && { result: 'later steps can use {{<id of this step>.text}}' }), config: Object.fromEntries(Object.entries(fields).map(([key, [name, kind, more]]) => [key, `${name}: ${kind}${more?.isRequired ? ', required' : ''}${more?.choices ? `, one of ${choicesOf(more.choices)}` : ''}`])) })),
    scopes: options.scopes, departments: options.departments, projects: options.projects.slice(0, 60), groups: options.groups.slice(0, 40), goalResults: options.goalResults.slice(0, 40), mcpTools: options.mcpTools.slice(0, 40),
    simpleShape: '{"name","description","scope","trigger","triggerConfig":{},"conditions":{"match":"ALL|ANY","groups":[{"match":"ALL|ANY","rules":[{"field","operator","value"}]}]},"needsApproval":false,"actions":[{"type","config":{}}],"otherwise":[{"type","config":{}}],"settings":{"hourlyLimit":20,"maxRetries":2,"tells":"FAILURE"}}. The actions get the ids s1, s2 and so on. "otherwise" runs when the conditions do not fit.',
    shapeWithWays: `Only when several ways, waiting or an approval in the middle are needed, replace conditions, actions and otherwise by {"start":["a"],"steps":[{"id":"a","kind":"BRANCH","ways":[{"id":"w1","name":"Urgent","conditions":{...}}],"next":{"w1":["b"],"else":["c"]}},{"id":"b","kind":"ACTION","type":"notify","config":{},"next":{"then":["d"],"failed":[]}},{"id":"c","kind":"DELAY","config":{"amount":2,"unit":"${Object.keys(DELAY_UNITS).join('|')}"},"next":{"then":["d"]}},{"id":"d","kind":"APPROVAL","config":{"approver":"${Object.keys(APPROVERS).join('|')}","text":""},"next":{"approved":[],"rejected":[]}}]}. Ids are short lower case words. Steps never lead back.`
  };
}

const RULES = `You turn a wish into an automation of the workspace app TeamSinc. The material contains the wish and the parts that exist. Use only these parts, exactly as they are written.
If the wish names a person, department, project or group that is not in the lists, leave that field empty: the person chooses it later. Use the scope PERSONAL unless the wish is clearly about others.`;

/** Writes a draft. The person sees it on the canvas, with everything that is still missing, and decides. */
export async function writeWorkflow(user, input) {
  const wish = readText(input.text, 'What should happen', { required: true, max: 2000 });
  const { trigger } = await writeJson(user, {
    maxTokens: 200, material: JSON.stringify({ wish, starts: listTriggers() }), task: `${RULES}\n\nChoose the start that fits the wish best. The form is {"trigger": "KEY"}, or {"trigger": null} when none fits.`,
    read: (value) => ({ trigger: Object.hasOwn(TRIGGERS, value?.trigger ?? '') ? value.trigger : null })
  });
  if (!trigger) throw httpError(422, 'No start fits this wish. Say when it should happen, for example "when a task is overdue" or "every Monday at 9".');
  const parts = await partsFor(user, trigger);
  const { people } = await getOptions(user);
  const write = (material) => writeJson(user, { maxTokens: 4000, material: JSON.stringify(material), task: `${RULES}\n\nWrite the automation in the simple shape, or with ways when it needs them.`, read: (value) => { if (!value || typeof value !== 'object' || Array.isArray(value)) throw httpError(502, 'The AI answered in a form that cannot be used. Please try again.'); return { definition: { ...value, trigger } }; } });
  const material = { wish, parts, peopleIds: people.slice(0, 150) };
  const check = async ({ definition, notice }) => ({ ...await checkInput(user, { ...definition, scope: parts.scopes.includes(definition.scope) && definition.scope !== 'DEPARTMENT' ? definition.scope : 'PERSONAL' }), notice });
  const first = await write(material);
  const result = await check(first);
  if (!result.problems.length) return result;
  // One more look at what does not fit. What is still open then is for the person.
  const second = await check(await write({ ...material, yourLastAnswer: first.definition, problems: result.problems }));
  return second.problems.length <= result.problems.length ? second : result;
}
