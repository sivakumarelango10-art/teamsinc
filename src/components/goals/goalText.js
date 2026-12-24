export const LEVEL_LABELS = { ORGANIZATION: 'Organisation', DEPARTMENT: 'Department', TEAM: 'Team', INDIVIDUAL: 'Individual' };
export const GOAL_STATUS = { ACTIVE: { label: 'Open', tone: 'info' }, COMPLETED: { label: 'Reached', tone: 'good' }, CLOSED: { label: 'Closed, not fully reached', tone: 'warn' }, CANCELLED: { label: 'Cancelled', tone: 'quiet' } };
export const HEALTH = { ON_TRACK: { label: 'On track', tone: 'good' }, AT_RISK: { label: 'At risk', tone: 'warn' }, OFF_TRACK: { label: 'Overdue', tone: 'bad' } };
export const CONFIDENCE = { HIGH: { label: 'High confidence', tone: 'good' }, MEDIUM: { label: 'Medium confidence', tone: 'warn' }, LOW: { label: 'Low confidence', tone: 'bad' } };
export const KINDS = {
  NUMERIC: 'A number that moves to a target', PERCENT: 'A percentage', STEPS: 'Steps that get finished', DONE: 'Done or not done', TASKS: 'Follows tasks you choose', PROJECT: 'Follows all tasks of a project', MANUAL: 'An estimate of a person'
};
export const stateChip = ({ status, health }) => (status === 'ACTIVE' ? HEALTH[health.state] : GOAL_STATUS[status]);

/** Goals in the order of a tree: [{ goal, depth }]. A goal whose goal above is not in the list starts a tree. */
export function goalTree(goals) {
  const known = new Set(goals.map(({ id }) => id));
  const below = (parentId, depth) => goals.filter((goal) => (parentId ? goal.parentId === parentId : !known.has(goal.parentId))).flatMap((goal) => [{ goal, depth }, ...below(goal.id, depth + 1)]);
  return below(null, 0);
}
