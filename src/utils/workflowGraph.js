/**
 * An automation as steps that lead to other steps: { start: ['s1'], steps: [{ id, kind, x, y, next: { then: ['s2'] }, ... }] }.
 * The ways out of a step: ACTION `then` and `failed`, DELAY `then`, APPROVAL `approved` and `rejected`, BRANCH the ids of its ways and `else`.
 */
export const KINDS = { ACTION: 'Action', BRANCH: 'Condition', DELAY: 'Wait', APPROVAL: 'Approval' };
export const waysOf = (step) => ({ ACTION: () => ['then', 'failed'], DELAY: () => ['then'], APPROVAL: () => ['approved', 'rejected'], BRANCH: () => [...(step.ways || []).map(({ id }) => id), 'else'] }[step.kind]?.() || []);
export const wayName = (step, way) => ({ then: 'Then', failed: 'If it fails', approved: 'Approved', rejected: 'Rejected', else: step.ways?.length > 1 ? 'Otherwise' : 'No' }[way] || step.ways?.find(({ id }) => id === way)?.name || way);

/** [{ from: id or 'start', way, to }] */
export const edgesOf = ({ start = [], steps = [] }) => [...start.map((to) => ({ from: 'start', way: 'start', to })), ...steps.flatMap(({ id, next = {} }) => Object.entries(next).flatMap(([way, targets]) => targets.map((to) => ({ from: id, way, to }))))];

/** Steps in the order they can run, or null when they lead back to themselves. */
export function inOrder(workflow) {
  const edges = edgesOf(workflow);
  const open = new Map(workflow.steps.map(({ id }) => [id, edges.filter(({ from, to }) => to === id && from !== 'start').length]));
  const order = [];
  for (let next = [...open].filter(([, count]) => !count).map(([id]) => id); next.length;) {
    const id = next.shift();
    order.push(id);
    for (const { to } of edges.filter(({ from }) => from === id)) { open.set(to, open.get(to) - 1); if (open.get(to) === 0) next.push(to); }
  }
  return order.length === workflow.steps.length ? order : null;
}
/** Everything that runs before a step for sure or perhaps: its results can be used there. */
export function stepsBefore(workflow, id) {
  const edges = edgesOf(workflow);
  const found = new Set();
  for (const look = [id]; look.length;) for (const { from } of edges.filter(({ to }) => to === look[0]).concat({ from: null, last: look.shift() })) if (from && from !== 'start' && !found.has(from)) { found.add(from); look.push(from); }
  return found;
}

/**
 * What comes next, given what became of the steps so far: { s1: { state: 'DONE', way: 'then' }, s2: { state: 'SKIPPED' }, s3: { state: 'WAITING' } }.
 * A step runs when everything that leads to it is settled and at least one of these ways was taken. It is left out when none was.
 */
export function whatIsNext(workflow, states) {
  const edges = edgesOf(workflow);
  const known = { ...states };
  const skipped = [];
  for (let changed = true; changed;) {
    changed = false;
    for (const { id } of workflow.steps) {
      if (known[id]) continue;
      const leading = edges.filter(({ to }) => to === id);
      if (!leading.every(({ from }) => from === 'start' || ['DONE', 'SKIPPED'].includes(known[from]?.state))) continue;
      if (leading.some(({ from, way }) => from === 'start' || (known[from].state === 'DONE' && known[from].way === way))) continue;
      known[id] = { state: 'SKIPPED' };
      skipped.push(id);
      changed = true;
    }
  }
  const ready = workflow.steps.filter(({ id }) => !known[id] && edges.filter(({ to }) => to === id).every(({ from }) => from === 'start' || ['DONE', 'SKIPPED'].includes(known[from]?.state))).map(({ id }) => id);
  return { ready, skipped, waiting: workflow.steps.filter(({ id }) => known[id]?.state === 'WAITING').map(({ id }) => id) };
}

// ---------------------------------------------------------------------------
// Changing the steps. Each returns a new automation.
// ---------------------------------------------------------------------------
const targetsOf = (workflow, from, way) => (from === 'start' ? workflow.start : workflow.steps.find(({ id }) => id === from)?.next?.[way]) || [];
const withTargets = (workflow, from, way, targets) => (from === 'start' ? { ...workflow, start: targets } : { ...workflow, steps: workflow.steps.map((step) => (step.id === from ? { ...step, next: { ...step.next, [way]: targets } } : step)) });
export const disconnect = (workflow, { from, way, to }) => withTargets(workflow, from, way, targetsOf(workflow, from, way).filter((id) => id !== to));
/** A connection may not lead back, and a way leads to a step once. */
export const canConnect = (workflow, { from, way, to }) => from !== to && to !== 'start' && workflow.steps.some(({ id }) => id === to) && !targetsOf(workflow, from, way).includes(to) && Boolean(inOrder(withTargets(workflow, from, way, [...targetsOf(workflow, from, way), to])));
export const connect = (workflow, edge) => (canConnect(workflow, edge) ? withTargets(workflow, edge.from, edge.way, [...targetsOf(workflow, edge.from, edge.way), edge.to]) : workflow);
/** Adds a step, and connects it when `after` says from where: { from, way }. Returns { workflow, id }. */
export function addStep(workflow, step, after = null, place = null) {
  let number = workflow.steps.length + 1;
  while (workflow.steps.some(({ id }) => id === `s${number}`)) number += 1;
  const id = `s${number}`;
  const from = after && workflow.steps.find((one) => one.id === after.from);
  const spot = place || { x: (from?.x ?? 0) + (after ? Math.max(0, waysOf(from || { kind: 'START' }).indexOf(after.way)) * 300 : 0), y: (from?.y ?? 0) + 190 };
  while (!place && workflow.steps.some(({ x, y }) => Math.abs(x - spot.x) < 270 && Math.abs(y - spot.y) < 120)) spot.x += 300;
  const next = { ...workflow, steps: [...workflow.steps, { next: {}, ...step, id, ...spot }] };
  return { workflow: after ? connect(next, { ...after, to: id }) : next, id };
}
/** Takes a step out. What led to it leads to what followed it, when that is clear. */
export function removeStep(workflow, id) {
  const removed = workflow.steps.find((step) => step.id === id);
  const following = removed?.next?.then || [];
  let next = { ...workflow, steps: workflow.steps.filter((step) => step.id !== id) };
  for (const { from, way } of edgesOf(workflow).filter(({ to }) => to === id)) {
    next = withTargets(next, from, way, targetsOf(next, from, way).filter((one) => one !== id));
    for (const to of following) next = connect(next, { from, way, to });
  }
  return next;
}

/** Puts steps without a place below each other, ways next to each other. */
export function withPlaces(workflow) {
  const order = inOrder(workflow);
  if (!order || workflow.steps.every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y))) return workflow;
  const edges = edgesOf(workflow);
  const depth = {};
  for (const id of order) depth[id] = Math.max(0, ...edges.filter(({ to, from }) => to === id && from !== 'start').map(({ from }) => depth[from] + 1));
  const rows = {};
  const steps = order.map((id) => { const step = workflow.steps.find((one) => one.id === id); const column = (rows[depth[id]] = (rows[depth[id]] ?? -1) + 1); return { ...step, x: column * 320, y: (depth[id] + 1) * 190 }; });
  return { ...workflow, steps: workflow.steps.map(({ id }) => steps.find((step) => step.id === id)) };
}

/** A list of actions, as the Copilot and the templates write it, as steps: conditions, then an approval, then one action after the other. */
export function fromList({ conditions, actions = [], otherwise = [], needsApproval, settings = {}, ...rest }) {
  const steps = [];
  let number = 0;
  const add = (step) => { steps.push({ next: {}, ...step }); return step.id; };
  const chain = (list) => { const ids = list.map(({ type, config }) => add({ id: `s${(number += 1)}`, kind: 'ACTION', type, config })); ids.slice(1).forEach((id, index) => { steps.find((step) => step.id === ids[index]).next = { then: [id] }; }); return ids.slice(0, 1); };
  let start = chain(actions);
  const other = chain(otherwise);
  const { needsApproval: asks, ...others } = settings;
  if (needsApproval || asks) start = [add({ id: 'approval', kind: 'APPROVAL', config: { approver: 'ADMIN', text: '' }, next: { approved: start, ...(other.length && !conditions?.groups?.length ? { rejected: other } : {}) } })];
  if (conditions?.groups?.length) start = [add({ id: 'check', kind: 'BRANCH', ways: [{ id: 'yes', name: 'Yes', conditions }], next: { yes: start, ...(other.length ? { else: other } : {}) } })];
  return withPlaces({ ...rest, settings: others, start, steps });
}
/** Reads both forms. */
export const asSteps = (input) => (Array.isArray(input?.steps) ? input : fromList({ ...input, conditions: input?.conditions, actions: Array.isArray(input?.actions) ? input.actions.map((action) => action || {}) : [], otherwise: Array.isArray(input?.otherwise) ? input.otherwise : [], settings: input?.settings || {} }));
