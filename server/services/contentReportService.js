/** Reports of messages, profiles and Copilot answers. A report shows one thing and gives no access to the chat it is from. */
import { readAs, transaction } from '../db.js';
import { needsNote, REPORT_KINDS, REPORT_REASONS, REPORT_STATUSES } from '../../src/utils/contentReports.js';
import { readChoice, readId, readText } from '../utils/fields.js';
import { httpError } from '../utils/httpError.js';
import { idsWithRole, isManager, notify, person, record } from './workspaceService.js';

const DAILY_LIMIT = 30;
const KEEP_DAYS = 90;
const LINK = '/content-reports';

// Read with the rights of the person, so nobody can report, or test for, what they cannot open.
const FIND = {
  MESSAGE: `SELECT m.sender_id AS "reportedId", m.content, m.file_name AS "fileName", COALESCE(g.name, CASE m.channel WHEN 'leadership' THEN 'Leadership chat' ELSE 'Team chat' END) AS place
    FROM public.messages m LEFT JOIN public.chat_groups g ON g.id = m.group_id WHERE m.id = $1`,
  DIRECT_MESSAGE: `SELECT sender_id AS "reportedId", content, file_name AS "fileName", 'Direct message' AS place FROM public.direct_messages WHERE id = $1`,
  PROFILE: `SELECT id AS "reportedId", '' AS content, NULL AS "fileName", 'Profile' AS place FROM public.profiles WHERE id = $1`
};

async function findSubject(user, kind, input) {
  if (kind === 'AI_ANSWER') {
    return { subjectId: null, reportedId: null, fileName: null, content: readText(input.content, 'The answer', { required: true, max: 50_000 }), place: readText(input.model, 'The model', { max: 200 }) };
  }
  const subjectId = readId(input.subjectId, 'What you report', { required: true });
  const [found] = await readAs(user, (run) => run(FIND[kind], [subjectId]));
  if (!found) throw httpError(404, 'This does not exist any more or you do not have access to it.');
  if (found.reportedId === user.id) throw httpError(400, 'You cannot report yourself.');
  return { subjectId, ...found };
}

export async function addReport(user, input) {
  const [kind, reason] = [readChoice(input.kind, Object.keys(REPORT_KINDS), 'The kind'), readChoice(input.reason, Object.keys(REPORT_REASONS), 'The reason')];
  const note = readText(input.note, 'What happened', { required: needsNote(kind, reason), max: 1000 });
  const { subjectId, reportedId, content, fileName, place } = await findSubject(user, kind, input);
  await transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext('content-report:' || $1))", [user.id]);
    const { rows: [{ sent }] } = await client.query("SELECT count(*)::int AS sent FROM public.content_reports WHERE reporter_id = $1 AND created_at > now() - interval '1 day'", [user.id]);
    if (sent >= DAILY_LIMIT) throw httpError(429, `You can send ${DAILY_LIMIT} reports a day.`);
    const reviewers = (await idsWithRole(client, ['FOUNDER', 'ADMIN'])).filter((id) => id !== reportedId);
    if (!reviewers.length) throw httpError(409, 'Nobody else could review this report, because it is about the only person who decides.');
    const { rows: [report] } = await client.query(
      `INSERT INTO public.content_reports (kind, subject_id, reason, note, content, file_name, place, reporter_id, reported_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (reporter_id, subject_id) WHERE status = 'OPEN' AND subject_id IS NOT NULL DO NOTHING RETURNING id`,
      [kind, subjectId, reason, note, content, fileName, place, user.id, reportedId]);
    if (!report) throw httpError(409, 'You have already reported this. It is waiting for a decision.');
    // Without names or words from the report: this also appears on locked screens.
    await notify(client, { to: reviewers, from: user.id, kind: 'reports', type: 'CONTENT_REPORT', title: 'Something was reported', message: `${REPORT_KINDS[kind]}: ${REPORT_REASONS[reason]}`, link: LINK, referenceId: report.id });
  });
}

/** For the Founder and Admins every report that is not about themselves, for everybody else their own. */
export const listReports = (user) => readAs(user, (run) => run(
  `SELECT r.id, r.kind, r.subject_id AS "subjectId", r.reason, r.note, r.content, r.file_name AS "fileName", r.place, r.status, r.answer, r.created_at AS "createdAt", r.decided_at AS "decidedAt",
     ${person('a')} AS reporter, ${person('b')} AS reported, ${person('c')} AS "decidedBy", (r.status = 'OPEN' AND $1) AS "canDecide"
   FROM public.content_reports r LEFT JOIN public.profiles a ON a.id = r.reporter_id LEFT JOIN public.profiles b ON b.id = r.reported_id LEFT JOIN public.profiles c ON c.id = r.decided_by
   ORDER BY (r.status = 'OPEN') DESC, r.created_at DESC, r.id LIMIT 200`, [isManager(user)]));

export async function decideReport(user, id, input) {
  const reportId = readId(id, 'The report', { required: true });
  const [visible] = await readAs(user, (run) => run('SELECT 1 FROM public.content_reports WHERE id = $1', [reportId]));
  if (!visible) throw httpError(404, 'This report does not exist or you do not have access to it.');
  if (!isManager(user)) throw httpError(403, 'Only the Founder and Admins decide about reports.');
  const [status, answer] = [readChoice(input.status, ['ACTED', 'DISMISSED'], 'The decision'), readText(input.answer, 'The answer', { max: 1000 })];
  await transaction(async (client) => {
    const { rows: [report] } = await client.query(
      "UPDATE public.content_reports SET status = $2, answer = $3, decided_by = $4, decided_at = now() WHERE id = $1 AND status = 'OPEN' RETURNING reporter_id AS \"reporterId\"", [reportId, status, answer, user.id]);
    if (!report) throw httpError(409, 'Somebody has already decided about this report.');
    await notify(client, { to: report.reporterId, from: user.id, kind: 'reports', type: 'CONTENT_REPORT_DECIDED', title: 'Your report was reviewed', message: REPORT_STATUSES[status][0], link: LINK, referenceId: reportId });
    await record(client, user, 'content_report.decided', 'content_report', reportId, { status });
  });
}

/** Background work: the copy is not kept longer than it is needed. */
export const removeOldReports = async (client) => (await client.query(`DELETE FROM public.content_reports WHERE decided_at < now() - interval '${KEEP_DAYS} days'`)).rowCount;
