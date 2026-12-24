/** How far a goal is. Pure, so the page, the Copilot and the reports always show the same figures. */

const share = (done, total) => (total ? Math.floor((done / total) * 100) : 0);
const plain = (value) => String(Math.round(Number(value) * 100) / 100);

/**
 * Progress of one key result: { percent, method, value }. `method` says in words where the figure comes from.
 * Rounded down, so 99.6 % never reads as done.
 */
export function progressOfResult(result) {
  const { kind, start, target, current, unit, steps = [], work = {} } = result;
  const { completed = 0, total = 0 } = work;
  if (kind === 'NUMERIC' || kind === 'PERCENT') {
    const percent = Math.max(0, Math.min(100, Math.floor(((current - start) / (target - start)) * 100 + 1e-9)));
    const withUnit = (value) => `${plain(value)}${kind === 'PERCENT' ? '%' : unit ? ` ${unit}` : ''}`;
    return { percent, value: `${withUnit(current)} of ${withUnit(target)}`, method: `How far the value moved from ${withUnit(start)} to ${withUnit(target)}` };
  }
  if (kind === 'STEPS') {
    const done = steps.filter(({ isDone }) => isDone).length;
    return { percent: share(done, steps.length), value: `${done} of ${steps.length} steps`, method: 'Finished steps' };
  }
  if (kind === 'DONE') return { percent: current >= 1 ? 100 : 0, value: current >= 1 ? 'Done' : 'Not done', method: 'Done or not done, set by a person' };
  if (kind === 'MANUAL') return { percent: Math.max(0, Math.min(100, Math.floor(current))), value: `${plain(current)}%`, method: 'Estimate of a person' };
  const source = kind === 'TASKS' ? 'the linked tasks' : `the tasks of ${result.projectName || 'the project'}`;
  return total
    ? { percent: share(completed, total), value: `${completed} of ${total} tasks completed`, method: `Completed share of ${source}, without cancelled ones` }
    : { percent: 0, value: 'No tasks', method: `There is no task behind it yet, so it counts as 0%` };
}

/** Weighted mean of the key results, rounded down. Without any there is nothing to measure. */
export function progressOfGoal(results) {
  const weights = results.reduce((sum, { weight }) => sum + weight, 0);
  return weights ? Math.floor(results.reduce((sum, { percent, weight }) => sum + percent * weight, 0) / weights + 1e-9) : 0;
}

const day = (value) => Date.parse(`${value}T00:00:00Z`);

/** Whether an open goal needs attention, and why. */
export function healthOfGoal({ status, progress, startsOn, targetOn, confidence, results }, today) {
  if (status !== 'ACTIVE') return { state: 'CLOSED', reasons: [] };
  const reasons = [];
  const isLate = targetOn < today && progress < 100;
  if (isLate) reasons.push('The target date has passed');
  if (confidence === 'LOW') reasons.push('The last check-in has a low confidence');
  if (!results.length) reasons.push('There is no key result yet');
  const elapsed = Math.max(0, Math.min(100, ((day(today) - day(startsOn)) / Math.max(1, day(targetOn) - day(startsOn))) * 100));
  if (!isLate && elapsed - progress > 25) reasons.push(`${Math.round(elapsed)}% of the time is used, ${progress}% is reached`);
  return { state: isLate ? 'OFF_TRACK' : reasons.length ? 'AT_RISK' : 'ON_TRACK', reasons };
}

const average = (goals) => Math.round(goals.reduce((sum, { progress }) => sum + progress, 0) / goals.length);
const byGroup = (goals, keyOf) => {
  const groups = new Map();
  for (const goal of goals) for (const { id, name } of [keyOf(goal)].flat().filter(Boolean)) groups.set(id, { id, name, goals: [...(groups.get(id)?.goals || []), goal] });
  return [...groups.values()].map(({ id, name, goals: own }) => ({ id, name, count: own.length, progress: average(own), atRisk: own.filter(({ health }) => health.state !== 'ON_TRACK').length })).sort((a, b) => a.name.localeCompare(b.name));
};

/** The figures above the list. Averages count every open goal the same. */
export function summarizeGoals(goals) {
  const active = goals.filter(({ status }) => status === 'ACTIVE');
  const closed = goals.filter(({ status }) => ['COMPLETED', 'CLOSED'].includes(status));
  return {
    active: active.length, completed: goals.filter(({ status }) => status === 'COMPLETED').length, atRisk: active.filter(({ health }) => health.state !== 'ON_TRACK').length,
    closed: closed.length, finalProgress: closed.length ? average(closed) : null, progress: active.length ? average(active) : null,
    departments: byGroup(active, ({ department }) => department), people: byGroup(active, ({ owner }) => owner && { id: owner.id, name: owner.full_name })
  };
}
