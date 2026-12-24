/**
 * Who can do what, and what a team still needs. People describe their own skills, the manager of their department or an
 * Admin confirms them. Everybody sees skill, level and confirmation; evidence and notes stay between those people (053).
 */
import { query, readAs, transaction } from '../db.js';
import { findGaps, levelName, SKILL_KINDS } from '../../src/utils/skills.js';
import { readChoice, readDay, readId, readLink, readNumber, readText } from '../utils/fields.js';
import { httpError } from '../utils/httpError.js';
import { attachFiles, claimQueuedFiles, FILES_OF, isInProject, isLeader, isManager, managesPerson, notify, person, record } from './workspaceService.js';

const KINDS = Object.keys(SKILL_KINDS);
export const skillLink = (profileId) => `/skills${profileId ? `?person=${profileId}` : ''}`;
const readLevel = (value, required = true) => readNumber(value, 'The level', { min: 1, max: 4, whole: true, required });
const requireManager = (user, message) => { if (!isManager(user)) throw httpError(403, message); };

/** Nobody confirms their own skills. */
const mayAssess = async (client, user, profileId) => profileId !== user.id && (isManager(user) || managesPerson(client, user, profileId));

const LEVEL_ROWS = `SELECT l.skill_id AS "skillId", l.profile_id AS "profileId", l.level::int AS level, l.verified_at AS "verifiedAt", ${person('p')} AS person
  FROM public.get_skill_levels() l JOIN public.profiles p ON p.id = l.profile_id`;

/** Every skill with the people who have it. */
export async function getDirectory(user) {
  const { skills, levels } = await readAs(user, async (run) => ({
    skills: await run('SELECT id, name, kind, description FROM public.skills ORDER BY lower(name)'),
    levels: await run(`${LEVEL_ROWS} ORDER BY l.level DESC, p.full_name`)
  }));
  const people = new Map(skills.map(({ id }) => [id, []]));
  for (const { skillId, person: who, level, verifiedAt } of levels) people.get(skillId)?.push({ person: who, level, verifiedAt });
  return { canManage: isManager(user), skills: skills.map((skill) => ({ ...skill, people: people.get(skill.id) })) };
}

/** The skills of one person. Others only get what the directory shows. */
export async function getSkillProfile(user, id) {
  const profileId = readId(id, 'The person') || user.id;
  const { rows: [who] } = await query(`SELECT ${person('p')} AS person FROM public.profiles p WHERE p.id = $1 AND p.is_active`, [profileId]);
  if (!who) throw httpError(404, 'This person does not exist.');
  const isMe = profileId === user.id;
  const canAssess = await mayAssess({ query }, user, profileId);
  if (!isMe && !canAssess) {
    const skills = await readAs(user, (run) => run(`SELECT s.id, s.name, s.kind, l.level::int AS level, l.verified_at AS "verifiedAt" FROM public.get_skill_levels() l JOIN public.skills s ON s.id = l.skill_id WHERE l.profile_id = $1 ORDER BY lower(s.name)`, [profileId]));
    return { ...who, isMe, canAssess, skills, certificates: [], suggestions: [] };
  }
  return readAs(user, async (run) => {
    const skills = await run(
      `SELECT s.id, s.name, s.kind, COALESCE(x.manager_level, x.self_level)::int AS level, x.self_level::int AS "selfLevel", x.self_at AS "selfAt", x.evidence, x.manager_level::int AS "managerLevel", x.manager_note AS "managerNote",
         x.verified_at AS "verifiedAt", ${person('m')} AS manager
       FROM public.person_skills x JOIN public.skills s ON s.id = x.skill_id LEFT JOIN public.profiles m ON m.id = x.manager_id WHERE x.profile_id = $1 ORDER BY lower(s.name)`, [profileId]);
    const certificates = await run(
      `SELECT c.id, c.title, c.issuer, c.issued_on::text AS "issuedOn", c.expires_on::text AS "expiresOn", (c.expires_on < CURRENT_DATE) IS TRUE AS "isExpired", c.url, c.skill_id AS "skillId", s.name AS "skillName", ${FILES_OF('certificate', 'c.id')} AS files
       FROM public.certificates c LEFT JOIN public.skills s ON s.id = c.skill_id WHERE c.profile_id = $1 ORDER BY c.issued_on DESC NULLS LAST, c.title`, [profileId]);
    // What the person wrote in their profile and has not rated yet.
    const [profile] = isMe ? await run('SELECT skills FROM public.profile_details WHERE profile_id = $1', [profileId]) : [];
    const listed = new Set(skills.map(({ name }) => name.toLowerCase()));
    return { ...who, isMe, canAssess, skills, certificates, suggestions: (profile?.skills || []).filter((name) => name.length <= 60 && !listed.has(name.toLowerCase())) };
  });
}

/** The skill with this id or name. A new name is added to the directory. */
async function findOrAddSkill(client, user, input) {
  const id = readId(input.skillId, 'The skill');
  if (id) {
    const { rows: [skill] } = await client.query('SELECT id, name FROM public.skills WHERE id = $1', [id]);
    if (!skill) throw httpError(404, 'This skill does not exist.');
    return skill;
  }
  const name = readText(input.name, 'The name of the skill', { required: true, max: 60 }).replace(/\s+/g, ' ');
  const { rows: [skill] } = await client.query(
    `INSERT INTO public.skills (name, kind, created_by) VALUES ($1, $2, $3) ON CONFLICT (lower(name)) DO UPDATE SET name = skills.name RETURNING id, name, (xmax = 0) AS "isNew"`, [name, readChoice(input.kind, KINDS, 'The kind of skill', 'TECHNICAL'), user.id]);
  if (skill.isNew) await record(client, user, 'skill.added', 'skill', skill.id, { name });
  return skill;
}

export async function saveOwnSkill(user, input) {
  const level = readLevel(input.level);
  const evidence = readText(input.evidence, 'What shows it', { max: 1000 });
  return transaction(async (client) => {
    const skill = await findOrAddSkill(client, user, input);
    await client.query(
      `INSERT INTO public.person_skills (profile_id, skill_id, self_level, self_at, evidence) VALUES ($1, $2, $3, now(), $4)
       ON CONFLICT (profile_id, skill_id) DO UPDATE SET self_level = EXCLUDED.self_level, self_at = now(), evidence = EXCLUDED.evidence`, [user.id, skill.id, level, evidence]);
    return skill.id;
  });
}

/** Takes the own rating back. What a manager confirmed stays. */
export async function removeOwnSkill(user, id) {
  const skillId = readId(id, 'The skill', { required: true });
  await transaction(async (client) => {
    const gone = await client.query('DELETE FROM public.person_skills WHERE profile_id = $1 AND skill_id = $2 AND manager_level IS NULL RETURNING 1', [user.id, skillId]);
    if (gone.rows.length) return;
    const { rows } = await client.query("UPDATE public.person_skills SET self_level = NULL, self_at = NULL, evidence = '' WHERE profile_id = $1 AND skill_id = $2 RETURNING 1", [user.id, skillId]);
    if (!rows.length) throw httpError(404, 'You do not have this skill in your list.');
  });
}

/** What a manager saw in the work of the person. `level: null` takes the confirmation back. */
export async function assessSkill(user, id, input) {
  const profileId = readId(id, 'The person', { required: true });
  const level = readLevel(input.level, false);
  const note = readText(input.note, 'The note', { max: 1000 });
  await transaction(async (client) => {
    if (!await mayAssess(client, user, profileId)) throw httpError(403, profileId === user.id ? 'Somebody else has to confirm your skills.' : 'Only the manager of the department, the Founder and Admins can confirm skills.');
    if (!(await client.query('SELECT 1 FROM public.profiles WHERE id = $1 AND is_active', [profileId])).rows.length) throw httpError(404, 'This person does not exist.');
    const skill = await findOrAddSkill(client, user, input);
    if (level) {
      await client.query(
        `INSERT INTO public.person_skills (profile_id, skill_id, manager_level, manager_id, manager_note, verified_at) VALUES ($1, $2, $3, $4, $5, now())
         ON CONFLICT (profile_id, skill_id) DO UPDATE SET manager_level = EXCLUDED.manager_level, manager_id = EXCLUDED.manager_id, manager_note = EXCLUDED.manager_note, verified_at = now()`, [profileId, skill.id, level, user.id, note]);
    } else {
      await client.query('DELETE FROM public.person_skills WHERE profile_id = $1 AND skill_id = $2 AND self_level IS NULL', [profileId, skill.id]);
      await client.query("UPDATE public.person_skills SET manager_level = NULL, manager_id = NULL, manager_note = '', verified_at = NULL WHERE profile_id = $1 AND skill_id = $2", [profileId, skill.id]);
    }
    await record(client, user, level ? 'skill.confirmed' : 'skill.confirmation_removed', 'profile', profileId, { skill: skill.name, level });
    if (level) await notify(client, { to: profileId, from: user.id, kind: 'learning', type: 'SKILL_CONFIRMED', title: `${skill.name}: ${levelName(level)}`, message: `${user.full_name} confirmed your level.${note ? ` ${note}` : ''}`, link: skillLink(), referenceId: skill.id });
  });
}

export async function saveSkill(user, id, input) {
  requireManager(user, 'Only the Founder and Admins can change the list of skills.');
  const values = [readText(input.name, 'The name of the skill', { required: true, max: 60 }).replace(/\s+/g, ' '), readChoice(input.kind, KINDS, 'The kind of skill', 'TECHNICAL'), readText(input.description, 'The description', { max: 500 })];
  const skillId = readId(id, 'The skill');
  const { rows: [same] } = await query('SELECT 1 FROM public.skills WHERE lower(name) = lower($1) AND id IS DISTINCT FROM $2::uuid', [values[0], skillId]);
  if (same) throw httpError(409, 'This skill is already in the list.');
  const { rows: [saved] } = skillId
    ? await query('UPDATE public.skills SET name = $1, kind = $2, description = $3 WHERE id = $4 RETURNING id', [...values, skillId])
    : await query('INSERT INTO public.skills (name, kind, description, created_by) VALUES ($1, $2, $3, $4) RETURNING id', [...values, user.id]);
  if (!saved) throw httpError(404, 'This skill does not exist.');
  return saved.id;
}

export async function deleteSkill(user, id) {
  requireManager(user, 'Only the Founder and Admins can delete a skill.');
  await transaction(async (client) => {
    const { rows: [gone] } = await client.query('DELETE FROM public.skills WHERE id = $1 RETURNING name', [readId(id, 'The skill', { required: true })]);
    if (!gone) throw httpError(404, 'This skill does not exist.');
    await record(client, user, 'skill.deleted', 'skill', id, { name: gone.name });
  });
}

// ---------------------------------------------------------------------------
// Certificates
// ---------------------------------------------------------------------------
export async function saveCertificate(user, id, input) {
  const certificateId = readId(id, 'The certificate');
  const values = [
    readText(input.title, 'The title', { required: true, max: 200 }), readText(input.issuer, 'Who issued it', { max: 120 }), readDay(input.issuedOn, 'The day it was issued'), readDay(input.expiresOn, 'The day it ends'),
    readLink(input.url, 'The address'), readId(input.skillId, 'The skill')
  ];
  const [title, , issuedOn, expiresOn, , skillId] = values;
  if (title.length < 2) throw httpError(400, 'The title must have at least 2 characters.');
  if (issuedOn && expiresOn && expiresOn < issuedOn) throw httpError(400, 'The certificate cannot end before it was issued.');
  return transaction(async (client) => {
    if (skillId && !(await client.query('SELECT 1 FROM public.skills WHERE id = $1', [skillId])).rows.length) throw httpError(404, 'This skill does not exist.');
    const { rows: [saved] } = certificateId
      ? await client.query(`UPDATE public.certificates SET title = $1, issuer = $2, issued_on = $3, reminded_at = CASE WHEN expires_on IS DISTINCT FROM $4::date THEN NULL ELSE reminded_at END, expires_on = $4, url = $5, skill_id = $6
          WHERE id = $7 AND profile_id = $8 RETURNING id`, [...values, certificateId, user.id])
      : await client.query('INSERT INTO public.certificates (title, issuer, issued_on, expires_on, url, skill_id, profile_id) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id', [...values, user.id]);
    if (!saved) throw httpError(404, 'This certificate does not exist or it is not yours.');
    await attachFiles(client, user, 'certificate', saved.id, input.files);
    return saved.id;
  });
}

export const deleteCertificate = (user, id) => transaction(async (client) => {
  const { rows } = await client.query('DELETE FROM public.certificates WHERE id = $1 AND profile_id = $2 RETURNING 1', [readId(id, 'The certificate', { required: true }), user.id]);
  if (!rows.length) throw httpError(404, 'This certificate does not exist or it is not yours.');
  await claimQueuedFiles(client, user);
});

/** Tells people once, a month before a certificate ends. */
export async function remindOfCertificates(client) {
  const { rows } = await client.query(
    `UPDATE public.certificates SET reminded_at = now() WHERE id IN (SELECT id FROM public.certificates WHERE reminded_at IS NULL AND expires_on BETWEEN CURRENT_DATE AND CURRENT_DATE + 30 LIMIT 100)
     RETURNING id, title, profile_id, to_char(expires_on, 'FMDD Mon YYYY') AS day`);
  for (const { id, title, profile_id: to, day } of rows) {
    await notify(client, { to, kind: 'learning', type: 'CERTIFICATE_ENDS', title: 'A certificate ends soon', message: `"${title}" is valid until ${day}.`, link: skillLink(), referenceId: id });
  }
  return rows.length;
}

// ---------------------------------------------------------------------------
// What a department or project needs
// ---------------------------------------------------------------------------
/** The departments and projects whose needs this person may see, and whether they may change them. */
export async function listTeams(user) {
  const { rows } = await query(
    `SELECT 'department' AS type, d.id, d.name, $2 OR d.manager_id = $1 AS "canChange" FROM public.departments d
       WHERE $3 OR d.manager_id = $1 OR EXISTS (SELECT 1 FROM public.department_members m WHERE m.department_id = d.id AND m.user_id = $1)
     UNION ALL SELECT 'project', x.id, x.name, $2 OR x.owner_id = $1 FROM public.projects x
       WHERE x.status NOT IN ('COMPLETED', 'CANCELLED') AND ($3 OR x.owner_id = $1 OR EXISTS (SELECT 1 FROM public.project_members m WHERE m.project_id = x.id AND m.user_id = $1))
     ORDER BY 1, 3`, [user.id, isManager(user), isLeader(user)]);
  return rows;
}

const TEAMS = {
  department: { column: 'department_id', table: 'departments', lead: 'manager_id', noun: 'department', members: 'SELECT user_id FROM public.department_members WHERE department_id = $1 UNION SELECT manager_id FROM public.departments WHERE id = $1' },
  project: { column: 'project_id', table: 'projects', lead: 'owner_id', noun: 'project', members: 'SELECT user_id FROM public.project_members WHERE project_id = $1 UNION SELECT owner_id FROM public.projects WHERE id = $1' }
};
async function openTeam(client, user, type, id) {
  const team = TEAMS[readChoice(type, Object.keys(TEAMS), 'The kind of team')];
  const { rows: [found] } = await client.query(`SELECT id, name, ${team.lead} AS "leadId" FROM public.${team.table} WHERE id = $1`, [readId(id, `The ${team.noun}`, { required: true })]);
  if (!found) throw httpError(404, `This ${team.noun} does not exist.`);
  const canChange = isManager(user) || found.leadId === user.id;
  const isMember = canChange || isLeader(user) || (type === 'project' ? await isInProject(client, user, id)
    : (await client.query('SELECT 1 FROM public.department_members WHERE department_id = $1 AND user_id = $2', [id, user.id])).rows.length > 0);
  if (!isMember) throw httpError(403, `Only the team of this ${team.noun} and the leadership can see this.`);
  return { ...team, ...found, type, canChange };
}

/** What every department and running project needs next to what it has, the largest difference first. For the leadership. */
export const listSkillGaps = (user) => readAs(user, async (run) => {
  if (!isLeader(user)) throw httpError(403, 'Only the leadership can see the needs of every team.');
  const teams = await run(
    `SELECT n.id, n.skill_id AS "skillId", s.name, n.level::int AS level, n.people::int AS people, COALESCE(d.name, x.name) AS team, CASE WHEN d.id IS NULL THEN 'project:' || x.id ELSE 'department:' || d.id END AS "teamKey",
       ARRAY(SELECT p.id FROM public.profiles p WHERE p.is_active AND (p.id IN (d.manager_id, x.owner_id) OR EXISTS (SELECT 1 FROM public.department_members m WHERE m.department_id = d.id AND m.user_id = p.id) OR EXISTS (SELECT 1 FROM public.project_members m WHERE m.project_id = x.id AND m.user_id = p.id))) AS "memberIds"
     FROM public.skill_needs n JOIN public.skills s ON s.id = n.skill_id LEFT JOIN public.departments d ON d.id = n.department_id LEFT JOIN public.projects x ON x.id = n.project_id
     WHERE x.id IS NULL OR x.status NOT IN ('COMPLETED', 'CANCELLED') ORDER BY team, lower(s.name)`);
  const levels = await run(LEVEL_ROWS);
  return teams.flatMap(({ memberIds, teamKey, ...need }) => findGaps([need], levels, memberIds).map((gap) => ({ ...gap, link: `/skills?tab=teams&team=${teamKey}` }))).sort((a, b) => b.missing - a.missing);
});

/** What the team needs, what it has, and how to close the difference. Only recorded skills count. */
export async function getTeamSkills(user, type, id) {
  const team = await openTeam({ query }, user, type, id);
  const [{ rows: members }, { rows: needs }, { levels, paths }] = await Promise.all([
    query(`SELECT p.id, p.full_name, p.avatar_url FROM public.profiles p WHERE p.is_active AND p.id IN (${team.members}) ORDER BY p.full_name`, [id]),
    query(`SELECT n.id, n.skill_id AS "skillId", s.name, s.kind, n.level::int AS level, n.people::int AS people FROM public.skill_needs n JOIN public.skills s ON s.id = n.skill_id WHERE n.${team.column} = $1 ORDER BY lower(s.name)`, [id]),
    readAs(user, async (run) => ({
      levels: await run(`SELECT l.*, s.name AS "skillName", s.kind FROM (${LEVEL_ROWS}) l JOIN public.skills s ON s.id = l."skillId" ORDER BY lower(s.name)`),
      paths: await run('SELECT id, title, skill_id AS "skillId", level::int AS level FROM public.learning_paths WHERE is_shared AND skill_id IS NOT NULL ORDER BY level NULLS LAST, title')
    }))
  ]);
  const teamIds = members.map((member) => member.id);
  const inTeam = new Set(teamIds);
  const show = ({ person: who, level, verifiedAt }) => ({ person: who, level, verifiedAt });
  const gaps = findGaps(needs, levels, teamIds).map(({ have, near, ...need }) => ({
    ...need, have: have.map(show), near: near.map(show),
    paths: need.missing ? paths.filter((path) => path.skillId === need.skillId && (!path.level || path.level >= need.level)).slice(0, 3).map(({ id: pathId, title }) => ({ id: pathId, title })) : [],
    helpers: need.missing ? levels.filter((row) => row.skillId === need.skillId && row.level >= need.level && !inTeam.has(row.profileId)).sort((a, b) => b.level - a.level).slice(0, 5).map(show) : []
  }));
  const skills = new Map();
  for (const row of levels.filter(({ profileId }) => inTeam.has(profileId))) {
    if (!skills.has(row.skillId)) skills.set(row.skillId, { id: row.skillId, name: row.skillName, kind: row.kind, levels: [0, 0, 0, 0] });
    skills.get(row.skillId).levels[row.level - 1] += 1;
  }
  const rated = new Set(levels.map(({ profileId }) => profileId));
  return {
    type, id: team.id, name: team.name, canChange: team.canChange, people: members.length, withoutSkills: members.filter((member) => !rated.has(member.id)).map(({ id: profileId, ...rest }) => ({ id: profileId, ...rest })),
    gaps, distribution: [...skills.values()].sort((a, b) => b.levels.reduce((x, y) => x + y) - a.levels.reduce((x, y) => x + y) || a.name.localeCompare(b.name))
  };
}

export async function saveNeed(user, type, id, input) {
  const level = readLevel(input.level);
  const people = readNumber(input.people, 'The number of people', { min: 1, max: 100, whole: true, fallback: 1 });
  return transaction(async (client) => {
    const team = await openTeam(client, user, type, id);
    if (!team.canChange) throw httpError(403, `Only the Founder, Admins and whoever leads the ${team.noun} can change this.`);
    const skill = await findOrAddSkill(client, user, input);
    await client.query(
      `INSERT INTO public.skill_needs (${team.column}, skill_id, level, people, created_by) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (${team.column}, skill_id) WHERE ${team.column} IS NOT NULL DO UPDATE SET level = EXCLUDED.level, people = EXCLUDED.people`, [id, skill.id, level, people, user.id]);
    await record(client, user, 'skill_need.saved', type, id, { skill: skill.name, level, people });
  });
}

export const deleteNeed = (user, type, id, skillId) => transaction(async (client) => {
  const team = await openTeam(client, user, type, id);
  if (!team.canChange) throw httpError(403, `Only the Founder, Admins and whoever leads the ${team.noun} can change this.`);
  const { rows } = await client.query(`DELETE FROM public.skill_needs WHERE ${team.column} = $1 AND skill_id = $2 RETURNING 1`, [id, readId(skillId, 'The skill', { required: true })]);
  if (!rows.length) throw httpError(404, 'This skill is not in the list any more.');
  await record(client, user, 'skill_need.removed', type, id, { skillId });
});
