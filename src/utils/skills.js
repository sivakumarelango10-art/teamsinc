/** Words and rules about skills that the server and the pages share. */
export const SKILL_KINDS = { TECHNICAL: 'Technical', TOOL: 'Tools', SOFT: 'Soft skills' };
export const LEVELS = [[1, 'Basics', 'Knows the ideas and needs help with the work'], [2, 'Independent', 'Does normal work alone'], [3, 'Advanced', 'Solves hard problems and helps others'], [4, 'Expert', 'Others ask this person first']];
export const levelName = (level) => LEVELS.find(([value]) => value === level)?.[1] || 'No level';
export const STEP_KINDS = { COURSE: 'Course', ARTICLE: 'Article of the knowledge base', TRAINING: 'Training inside the team', LINK: 'Reading or video', PRACTICE: 'Practice' };

/**
 * What a team needs next to what it has. `needs`: [{ skillId, level, people }], `levels`: [{ profileId, skillId, level }].
 * `have` are people who reach the level, `near` people who know the skill but not well enough yet.
 */
export function findGaps(needs, levels, teamIds) {
  const team = new Set(teamIds);
  return needs.map((need) => {
    const known = levels.filter(({ skillId, profileId }) => skillId === need.skillId && team.has(profileId)).sort((a, b) => b.level - a.level);
    const have = known.filter(({ level }) => level >= need.level);
    return { ...need, have, near: known.filter(({ level }) => level < need.level), missing: Math.max(0, need.people - have.length) };
  }).sort((a, b) => b.missing - a.missing);
}

/** How far somebody is with a path. Optional steps do not count. */
export function progressOf(steps, doneIds) {
  const done = new Set(doneIds);
  const needed = steps.filter(({ isOptional }) => !isOptional);
  const count = needed.filter(({ id }) => done.has(id)).length;
  return { done: count, total: needed.length, percent: needed.length ? Math.round((count / needed.length) * 100) : 0, isComplete: needed.length > 0 && count === needed.length };
}
