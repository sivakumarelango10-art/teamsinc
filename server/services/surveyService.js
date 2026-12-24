/**
 * Surveys. What an anonymous one promises: no name, no time and no connection between the answers of one person is stored;
 * results appear only after the end and only when enough people answered, so nobody can be found by watching them change.
 */
import { readAs, transaction } from '../db.js';
import { readChoice, readDay, readId, readList, readNumber, readText } from '../utils/fields.js';
import { httpError } from '../utils/httpError.js';
import { addDays } from '../utils/workdays.js';
import { workspaceToday } from './leaveService.js';
import { isLeader, isManager, notify, person, record } from './workspaceService.js';

const KINDS = ['PULSE', 'RETROSPECTIVE', 'FEEDBACK'];
const QUESTION_KINDS = ['SCALE', 'CHOICE', 'TEXT'];
export const MIN_ANONYMOUS = 5;
const SCALE = ['1', '2', '3', '4', '5'];
const link = (id) => `/recognition?tab=surveys&survey=${id}`;

/** The active people a survey asks: everybody, a department or a project team. */
const ASKED = `SELECT p.id FROM public.profiles p WHERE p.is_active AND CASE WHEN $1::uuid IS NOT NULL THEN EXISTS (SELECT 1 FROM public.department_members m WHERE m.department_id = $1 AND m.user_id = p.id)
  WHEN $2::uuid IS NOT NULL THEN EXISTS (SELECT 1 FROM public.project_members m WHERE m.project_id = $2 AND m.user_id = p.id) OR EXISTS (SELECT 1 FROM public.projects x WHERE x.id = $2 AND x.owner_id = p.id) ELSE true END`;
const askedPeople = async (client, survey) => (await client.query(ASKED, [survey.departmentId, survey.projectId])).rows.map(({ id }) => id);

const SELECT_SURVEYS = `SELECT s.id, s.title, s.introduction, s.kind, s.is_anonymous AS "isAnonymous", s.min_answers AS "minAnswers", s.shares_results AS "sharesResults", s.closes_on::text AS "closesOn", s.closed_at AS "closedAt", s.created_at AS "createdAt",
    s.department_id AS "departmentId", d.name AS department, s.project_id AS "projectId", x.name AS project, ${person('c')} AS author, private.is_asked(s.department_id, s.project_id) AS "isAsked",
    EXISTS (SELECT 1 FROM public.survey_participation a WHERE a.survey_id = s.id) AS "hasAnswered"
  FROM public.surveys s LEFT JOIN public.departments d ON d.id = s.department_id LEFT JOIN public.projects x ON x.id = s.project_id LEFT JOIN public.profiles c ON c.id = s.created_by`;
const withState = (survey, today) => ({ ...survey, isOpen: !survey.closedAt && survey.closesOn >= today });

export async function listSurveys(user) {
  const today = await workspaceToday();
  const rows = await readAs(user, (run) => run(`${SELECT_SURVEYS} ORDER BY s.created_at DESC LIMIT 100`));
  return rows.map((survey) => withState(survey, today));
}

const mayManage = (user, survey) => survey.author?.id === user.id || isManager(user);

export async function getSurvey(user, id) {
  const surveyId = readId(id, 'The survey', { required: true });
  const found = await readAs(user, async (run) => {
    const [survey] = await run(`${SELECT_SURVEYS} WHERE s.id = $1`, [surveyId]);
    return survey && { ...survey, questions: await run('SELECT id, kind, body, options FROM public.survey_questions WHERE survey_id = $1 ORDER BY position', [surveyId]) };
  });
  if (!found) throw httpError(404, 'This survey does not exist or was not meant for you.');
  return transaction(async (client) => {
    const survey = withState(found, await workspaceToday(client));
    const { rows: [{ answered }] } = await client.query('SELECT count(*)::int AS answered FROM public.survey_participation WHERE survey_id = $1', [surveyId]);
    const asked = (await askedPeople(client, survey)).length;
    const canManage = mayManage(user, survey);
    return { ...survey, answered, asked, canManage, results: await resultsOf(client, survey, { answered, canManage }) };
  });
}

/** { state: 'OPEN' | 'TOO_FEW' | 'PRIVATE' | 'READY', questions } */
async function resultsOf(client, survey, { answered, canManage }) {
  if (!canManage && !survey.sharesResults) return { state: 'PRIVATE' };
  // Results that grow answer by answer would show what the last person wrote.
  if (survey.isOpen) return { state: 'OPEN' };
  if (answered < survey.minAnswers) return { state: 'TOO_FEW' };
  const { rows } = await client.query(
    `SELECT a.question_id AS "questionId", a.value, ${person('p')} AS person FROM public.survey_answers a JOIN public.survey_questions q ON q.id = a.question_id LEFT JOIN public.profiles p ON p.id = a.profile_id WHERE q.survey_id = $1 ORDER BY a.id`, [survey.id]);
  return {
    state: 'READY',
    questions: survey.questions.map(({ id, kind, options }) => {
      const answers = rows.filter(({ questionId }) => questionId === id);
      // Few answers to one question could be guessed even when the survey as a whole has enough.
      if (survey.isAnonymous && answers.length < survey.minAnswers) return { id, count: null };
      if (kind === 'TEXT') return { id, count: answers.length, texts: answers.map(({ value, person: author }) => ({ text: value, author: survey.isAnonymous ? null : author })) };
      const counts = (kind === 'SCALE' ? SCALE : options).map((option) => [option, answers.filter(({ value }) => value === option).length]);
      return { id, count: answers.length, counts, average: kind === 'SCALE' && answers.length ? Math.round((answers.reduce((sum, { value }) => sum + Number(value), 0) / answers.length) * 10) / 10 : null };
    })
  };
}

export async function createSurvey(user, input) {
  const [title, introduction, kind] = [readText(input.title, 'The title', { required: true, max: 200 }), readText(input.introduction, 'The introduction', { max: 2000 }), readChoice(input.kind, KINDS, 'The kind', 'PULSE')];
  const [departmentId, projectId] = [readId(input.departmentId, 'The department'), readId(input.projectId, 'The project')];
  if (departmentId && projectId) throw httpError(400, 'Choose a department or a project, not both.');
  const isAnonymous = input.isAnonymous === true;
  const minAnswers = isAnonymous ? readNumber(input.minAnswers, 'The smallest number of answers', { min: MIN_ANONYMOUS, max: 100, whole: true, fallback: MIN_ANONYMOUS }) : 1;
  const closesOn = readDay(input.closesOn, 'The last day', { required: true });
  const questions = readList(input.questions, 'The questions', { max: 15 }).map((question) => {
    const type = readChoice(question?.kind, QUESTION_KINDS, 'The kind of question');
    const options = type === 'CHOICE' ? [...new Set(readList(question.options, 'The choices', { max: 10 }).map((option) => readText(option, 'A choice', { required: true, max: 120 })))] : [];
    if (type === 'CHOICE' && options.length < 2) throw httpError(400, 'A question with choices needs at least two different ones.');
    const body = readText(question.body, 'The question', { required: true, max: 500 });
    if (body.length < 3) throw httpError(400, 'Every question needs at least 3 characters.');
    return { kind: type, body, options };
  });
  if (title.length < 3) throw httpError(400, 'The title needs at least 3 characters.');
  if (!questions.length) throw httpError(400, 'Add at least one question.');

  const id = await transaction(async (client) => {
    if (!isLeader(user)) {
      const { rows } = await client.query('SELECT 1 FROM public.departments WHERE id = $1 AND manager_id = $2 UNION ALL SELECT 1 FROM public.projects WHERE id = $3 AND owner_id = $2', [departmentId, user.id, projectId]);
      if (!rows.length) throw httpError(403, 'You can ask only the department you manage or the project you own.');
    }
    const today = await workspaceToday(client);
    if (closesOn < today || closesOn > addDays(today, 90)) throw httpError(400, 'A survey ends within the next 90 days.');
    const people = await askedPeople(client, { departmentId, projectId });
    if (isAnonymous && people.length < minAnswers) throw httpError(400, `Only ${people.length} people would be asked. An anonymous survey needs at least ${minAnswers}, otherwise people could be recognised.`);
    const { rows: [survey] } = await client.query(
      'INSERT INTO public.surveys (title, introduction, kind, is_anonymous, min_answers, department_id, project_id, shares_results, closes_on, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id',
      [title, introduction, kind, isAnonymous, minAnswers, departmentId, projectId, input.sharesResults !== false, closesOn, user.id]);
    for (const [position, question] of questions.entries()) await client.query('INSERT INTO public.survey_questions (survey_id, position, kind, body, options) VALUES ($1, $2, $3, $4, $5)', [survey.id, position, question.kind, question.body, question.options]);
    await notify(client, { to: people, from: user.id, kind: 'recognition', type: 'SURVEY', title: 'Your opinion is asked', message: title, link: link(survey.id), referenceId: survey.id });
    await record(client, user, 'survey.created', 'survey', survey.id, { isAnonymous });
    return survey.id;
  });
  return getSurvey(user, id);
}

/** answers: { [questionId]: value }. Questions can be left out. */
export async function answerSurvey(user, id, answers) {
  const survey = await getSurvey(user, id);
  if (!survey.isAsked) throw httpError(403, 'This survey was not meant for you.');
  const given = survey.questions.flatMap((question) => {
    const value = readText(String(answers?.[question.id] ?? ''), 'An answer', { max: 3000 });
    if (!value) return [];
    const allowed = { SCALE, CHOICE: question.options }[question.kind];
    if (allowed && !allowed.includes(value)) throw httpError(400, 'One of the answers is not a possible choice.');
    return [{ questionId: question.id, value }];
  });
  if (!given.length) throw httpError(400, 'Answer at least one question.');
  await transaction(async (client) => {
    const { rows: [current] } = await client.query('SELECT closed_at, closes_on::text AS "closesOn" FROM public.surveys WHERE id = $1 FOR UPDATE', [id]);
    if (!current || current.closed_at || current.closesOn < await workspaceToday(client)) throw httpError(409, 'This survey has ended.');
    const { rowCount } = await client.query('INSERT INTO public.survey_participation (survey_id, profile_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [id, user.id]);
    if (!rowCount) throw httpError(409, 'You answered this survey already.');
    const values = [given.map(({ questionId }) => questionId), given.map(({ value }) => value)];
    if (!survey.isAnonymous) {
      await client.query('INSERT INTO public.survey_answers (question_id, value, profile_id) SELECT q, v, $3 FROM unnest($1::uuid[], $2::text[]) AS n(q, v)', [...values, user.id]);
      return;
    }
    // Everything is written again in a random order under new ids. Neither the order nor the transaction points to a person.
    await client.query(
      `WITH old AS (DELETE FROM public.survey_answers a USING public.survey_questions q WHERE q.id = a.question_id AND q.survey_id = $3 RETURNING a.question_id, a.value)
       INSERT INTO public.survey_answers (question_id, value) SELECT question_id, value FROM (SELECT question_id, value FROM old UNION ALL SELECT q, v FROM unnest($1::uuid[], $2::text[]) AS n(q, v)) every_answer ORDER BY random()`, [...values, id]);
    const { rows } = await client.query('DELETE FROM public.survey_participation WHERE survey_id = $1 RETURNING profile_id', [id]);
    await client.query('INSERT INTO public.survey_participation (survey_id, profile_id) SELECT $1, p FROM unnest($2::uuid[]) AS p ORDER BY random()', [id, rows.map(({ profile_id: profile }) => profile)]);
  });
  return getSurvey(user, id);
}

async function requireManaged(user, id) {
  const survey = await getSurvey(user, id);
  if (!survey.canManage) throw httpError(403, 'Only the author of the survey, the Founder and Admins can do this.');
  return survey;
}
export async function closeSurvey(user, id) {
  const survey = await requireManaged(user, id);
  if (!survey.isOpen) throw httpError(409, 'This survey has ended already.');
  await transaction(async (client) => {
    await client.query('UPDATE public.surveys SET closed_at = now() WHERE id = $1', [id]);
    await record(client, user, 'survey.closed', 'survey', id);
  });
  return getSurvey(user, id);
}
export async function deleteSurvey(user, id) {
  await requireManaged(user, id);
  await transaction(async (client) => {
    await client.query('DELETE FROM public.surveys WHERE id = $1', [id]);
    await record(client, user, 'survey.deleted', 'survey', id);
  });
}
