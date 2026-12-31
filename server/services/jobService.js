/** Work that nobody waits for. The database wakes it (private.wake_background_runner), see docs/operations.md. */
import crypto from 'node:crypto';
import { query, sanitizeDbErrorMessage, transaction } from '../db.js';
import { httpError } from '../utils/httpError.js';
import { removeOldPhotos } from './attendanceService.js';
import { remindOfFollowUps } from './clientService.js';
import { removeOldReports } from './contentReportService.js';
import { detectIncidents, remindOfIncidents } from './incidentService.js';
import { recordIssue } from './issueService.js';
import { remindOfGoals } from './goalService.js';
import { remindOfLearning } from './learningService.js';
import { remindOfOldArticles } from './knowledgeService.js';
import { remindOfJourneys } from './lifecycleService.js';
import { notifyOverdueRequests } from './requestService.js';
import { remindOfCertificates } from './skillService.js';
import { runServices } from './serviceJobs.js';
import { runAutomations } from './workflowEngine.js';
import { remindOfLongTimers } from './timeService.js';

/** Each job runs in its own transaction, so one failure does not stop the others. It returns how much it did. */
const JOBS = [
  ['overdue-requests', notifyOverdueRequests],
  ['long-timers', remindOfLongTimers],
  ['old-articles', remindOfOldArticles],
  ['goals-due', remindOfGoals],
  ['new-incidents', detectIncidents],
  ['forgotten-incidents', remindOfIncidents],
  ['joining-and-leaving', remindOfJourneys],
  ['client-follow-ups', remindOfFollowUps],
  ['learning-due', remindOfLearning],
  ['certificates', remindOfCertificates],
  ['old-reports', removeOldReports],
  ['old-photos', removeOldPhotos]
];

export async function requireJobSecret(given) {
  const { rows: [runner] } = await query('SELECT secret FROM private.background_runner');
  const [a, b] = [given, runner?.secret].map((value) => crypto.createHash('sha256').update(String(value ?? '')).digest());
  if (!runner || !given || !crypto.timingSafeEqual(a, b)) throw httpError(401, 'The background work needs its secret.');
}

/** `only: 'automations'` is what the database asks for right after something happened. */
export async function runJobs({ only } = {}) {
  const result = {};
  for (const [name, run] of only === 'automations' ? [] : JOBS) {
    try {
      result[name] = await transaction(async (client) => {
        // Two servers that wake at the same time do not do the same work twice.
        const { rows: [{ isFree }] } = await client.query('SELECT pg_try_advisory_xact_lock(hashtext($1)) AS "isFree"', [`teamsinc:${name}`]);
        return isFree ? run(client) : 'busy';
      });
    } catch (err) {
      result[name] = 'failed';
      console.error(`[Jobs] ${name} failed:`, sanitizeDbErrorMessage(err));
      await recordIssue({ kind: 'api_error', source: `background job ${name}`, message: sanitizeDbErrorMessage(err) });
    }
  }
  // Calls to other services, each with a time limit and never inside a transaction.
  if (only !== 'automations') result.services = await runServices();
  // Last, because it uses the time that is left. It has a transaction for each step.
  try {
    result.automations = await runAutomations();
  } catch (err) {
    result.automations = 'failed';
    console.error('[Jobs] automations failed:', sanitizeDbErrorMessage(err));
    await recordIssue({ kind: 'api_error', source: 'background job automations', message: sanitizeDbErrorMessage(err) });
  }
  await query('UPDATE private.background_runner SET last_run_at = now(), last_result = $1', [JSON.stringify(result)]);
  return result;
}
