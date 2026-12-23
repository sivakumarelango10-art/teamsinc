/** Descriptions and checks of what the model passes to a tool. */

export const MANAGERS = ['FOUNDER', 'ADMIN'];
export const TASK_STATUS = ['TODO', 'IN_PROGRESS', 'ON_HOLD', 'BLOCKED', 'UNDER_REVIEW', 'COMPLETED', 'CANCELLED'];
export const PRIORITY = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'];
export const SEVERITY = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
export const PROJECT_STATUS = ['PLANNING', 'ACTIVE', 'ON_HOLD', 'COMPLETED', 'CANCELLED'];
export const BUG_STATUS = ['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const text = (description, values) => ({ type: 'string', description, ...(values && { enum: values }) });
export const flag = (description) => ({ type: 'boolean', description });
export const list = (description) => ({ type: 'array', items: { type: 'string' }, description });
export const input = (properties = {}, required = []) => ({ type: 'object', properties, ...(required.length && { required }) });

/** Something the model has to correct or tell the person. Not a failure of the server. */
export const toolError = (message, more) => Object.assign(new Error(message), { isForModel: true, ...more });

export const isId = (value) => typeof value === 'string' && UUID.test(value);
export const isEmpty = (value) => value === undefined || value === null || value === '';

export const oneOf = (value, values, name) => {
  if (isEmpty(value)) return null;
  if (!values.includes(value)) throw toolError(`${name} has to be one of ${values.join(', ')}.`);
  return value;
};
export const day = (value, name) => {
  if (isEmpty(value)) return null;
  const isDay = /^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(`${value}T00:00:00Z`).toJSON()?.startsWith(value);
  if (!isDay) throw toolError(`${name} has to be a date such as 2026-01-31.`);
  return value;
};
/** A text the model must not leave out. Too long is refused, because cutting it would change what the person meant. */
export const required = (value, name, maxLength) => {
  if (typeof value !== 'string' || !value.trim()) throw toolError(`${name} is missing.`);
  if (value.trim().length > maxLength) throw toolError(`${name} can have at most ${maxLength} characters.`);
  return value.trim();
};
export const optional = (value, name, maxLength) => (isEmpty(value) ? null : required(String(value), name, maxLength));

export async function findRow(read, sql, id, name) {
  const rows = isId(id) ? await read((run) => run(sql, [id])) : [];
  if (!rows[0]) throw toolError(`There is no such ${name}, or this person cannot see it. Look up the id first.`);
  return rows[0];
}
