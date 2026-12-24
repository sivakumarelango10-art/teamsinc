/**
 * Checks the input of a tool against the JSON schema its server gave. It only reads the schema and never runs or compiles it:
 * the schema comes from somebody else. What it does not know is refused rather than passed on.
 */
const MAX_DEPTH = 8;
const KNOWN = new Set(['type', 'properties', 'required', 'additionalProperties', 'items', 'enum', 'const', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf', 'minLength', 'maxLength', 'minItems', 'maxItems', 'uniqueItems', 'anyOf', 'oneOf', 'allOf', 'nullable']);
/** Words that explain and check nothing, or whose check is left to the server. */
const NOTES = new Set(['title', 'description', 'default', 'examples', 'example', 'format', 'pattern', '$schema', '$id', '$comment', 'deprecated', 'readOnly', 'writeOnly', 'contentMediaType', 'contentEncoding', 'minProperties', 'maxProperties', 'propertyNames', 'patternProperties', '$defs', 'definitions']);
const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const TYPES = {
  object: isObject, array: Array.isArray, string: (value) => typeof value === 'string', number: (value) => typeof value === 'number' && Number.isFinite(value), integer: Number.isInteger, boolean: (value) => typeof value === 'boolean', null: (value) => value === null
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Follows "#/$defs/name" inside the same schema, never an address. */
function resolve(schema, root) {
  if (typeof schema.$ref !== 'string') return schema;
  const parts = schema.$ref.startsWith('#/') ? schema.$ref.slice(2).split('/').map((part) => part.replaceAll('~1', '/').replaceAll('~0', '~')) : null;
  return parts?.reduce((found, part) => (isObject(found) && Object.hasOwn(found, part) ? found[part] : undefined), root);
}

/** Returns what is wrong as sentences. An empty list means that the input fits. */
export function problemsWith(value, schema, { path = 'The input', root = schema, depth = 0 } = {}) {
  if (schema === true) return [];
  if (!isObject(schema) || depth > MAX_DEPTH) return [`${path} cannot be checked.`];
  const rules = resolve(schema, root);
  if (!isObject(rules)) return [`${path} cannot be checked.`];
  if (rules !== schema) return problemsWith(value, rules, { path, root, depth: depth + 1 });
  const unknown = Object.keys(rules).find((key) => !KNOWN.has(key) && !NOTES.has(key) && !key.startsWith('x-'));
  if (unknown) return [`${path} has a rule that TeamSinc does not know (${unknown.slice(0, 40)}).`];
  const next = (one, options) => problemsWith(one, options.schema, { path: options.path || path, root, depth: depth + 1 });

  const types = [rules.type].flat().filter(Boolean);
  if (rules.nullable && value === null) return [];
  if (types.length && !types.some((type) => Object.hasOwn(TYPES, type) && TYPES[type](value))) return [`${path} has to be ${types.join(' or ')}.`];
  if (rules.enum && !(Array.isArray(rules.enum) && rules.enum.some((one) => same(one, value)))) return [`${path} has to be one of: ${[rules.enum].flat().slice(0, 20).map((one) => JSON.stringify(one)).join(', ')}.`];
  if (Object.hasOwn(rules, 'const') && !same(rules.const, value)) return [`${path} has to be ${JSON.stringify(rules.const)}.`];

  const found = [];
  const limit = (key, isWrong, text) => { if (typeof rules[key] === 'number' && isWrong(rules[key])) found.push(`${path} ${text} ${rules[key]}.`); };
  if (typeof value === 'number') {
    limit('minimum', (n) => value < n, 'has to be at least'); limit('maximum', (n) => value > n, 'has to be at most');
    limit('exclusiveMinimum', (n) => value <= n, 'has to be more than'); limit('exclusiveMaximum', (n) => value >= n, 'has to be less than');
    limit('multipleOf', (n) => n > 0 && Math.abs(value / n - Math.round(value / n)) > 1e-9, 'has to be a multiple of');
  }
  if (typeof value === 'string') { limit('minLength', (n) => value.length < n, 'needs this many characters:'); limit('maxLength', (n) => value.length > n, 'may have this many characters:'); }
  if (Array.isArray(value)) {
    limit('minItems', (n) => value.length < n, 'needs this many entries:'); limit('maxItems', (n) => value.length > n, 'may have this many entries:');
    if (rules.uniqueItems && new Set(value.map((one) => JSON.stringify(one))).size < value.length) found.push(`${path} has an entry twice.`);
    if (rules.items !== undefined) value.slice(0, 1000).forEach((one, index) => found.push(...next(one, { schema: rules.items, path: `${path}[${index}]` })));
  }
  if (isObject(value)) {
    const properties = isObject(rules.properties) ? rules.properties : {};
    for (const key of Array.isArray(rules.required) ? rules.required : []) if (!Object.hasOwn(value, key)) found.push(`"${key}" is missing.`);
    for (const [key, one] of Object.entries(value)) {
      if (Object.hasOwn(properties, key)) found.push(...next(one, { schema: properties[key], path: `"${key}"` }));
      // A field the server does not describe is refused, also when the server would take it.
      else if (rules.additionalProperties === true || (rules.additionalProperties === undefined && !Object.keys(properties).length && depth > 0)) continue;
      else if (isObject(rules.additionalProperties)) found.push(...next(one, { schema: rules.additionalProperties, path: `"${key}"` }));
      else found.push(`"${key.slice(0, 60)}" is not a field of this tool.`);
    }
  }
  if (Array.isArray(rules.allOf)) for (const one of rules.allOf) found.push(...next(value, { schema: one }));
  for (const key of ['anyOf', 'oneOf']) {
    if (!Array.isArray(rules[key])) continue;
    const fits = rules[key].filter((one) => !next(value, { schema: one }).length).length;
    if (key === 'anyOf' ? !fits : fits !== 1) found.push(`${path} fits none of the allowed forms.`);
  }
  return found.slice(0, 10);
}
