import { addDays, format } from 'date-fns';
import { supabase } from './supabase.js';
import { chatApi, refreshAttachmentUrls } from './chatApi.js';
import { deleteRow } from './deleteRow.js';
import { departmentsApi } from './departmentsApi.js';
import { cleanUpDeletedFiles } from './storageCleanupApi.js';
import { tasksApi } from './tasksApi.js';

const BUG_SELECT = `
  *,
  reporter:profiles!bug_reports_reported_by_fkey(id, full_name, email, role, avatar_url),
  assignee:profiles!bug_reports_assigned_to_fkey(id, full_name, email, role, avatar_url),
  converted_task:tasks(id, title, status, priority, deadline)
`;

/** What the person fixing a bug needs to know; the screenshot stays on the bug report. */
export const describeBugForTask = (bug) => [
  bug.description,
  bug.steps_to_reproduce && `Steps to reproduce:\n${bug.steps_to_reproduce}`,
  bug.screenshot_url && 'A screenshot is attached to the bug report.',
  `Reported by: ${bug.reporter_name || 'Team member'}`
].filter(Boolean).join('\n\n');

/** Critical bugs go straight to someone in the department the AI picks. The others wait in Bug Management. */
async function assignIfCritical(bug, reporter) {
  const [departments, { geminiApi }] = await Promise.all([departmentsApi.getDepartments(), import('./geminiApi.js')]);
  const triage = await geminiApi.classifyAndRouteBug({
    bugTitle: bug.title, bugDescription: bug.description, stepsToReproduce: bug.steps_to_reproduce, departments, severity: bug.severity
  });
  if (bug.severity !== 'CRITICAL' && triage.recommendedSeverity !== 'CRITICAL') return;

  const people = triage.department ? await departmentsApi.getDepartmentMembers(triage.department.id) : [];
  const assignee = people.find((person) => person.is_active);
  if (!assignee) return;
  await bugsApi.convertBugToTask(bug.id, {
    title: `[CRITICAL FIX] ${bug.title}`,
    description: [
      triage.rootCauseSummary && `Likely cause (AI): ${triage.rootCauseSummary}`,
      triage.actionableSteps?.length && `Suggested steps:\n${triage.actionableSteps.map((step) => `- ${step}`).join('\n')}`,
      describeBugForTask(bug)
    ].filter(Boolean).join('\n\n'),
    priority: 'URGENT',
    deadline: format(addDays(new Date(), 1), 'yyyy-MM-dd'),
    assigned_to: assignee.id,
    assigned_by: reporter.id,
    department_id: triage.department.id
  });
}

export const bugsApi = {
  async getBugs({ status, severity, reported_by } = {}) {
    let query = supabase.from('bug_reports').select(BUG_SELECT).order('created_at', { ascending: false });
    if (status && status !== 'ALL') query = query.eq('status', status);
    if (severity && severity !== 'ALL') query = query.eq('severity', severity);
    if (reported_by) query = query.eq('reported_by', reported_by);

    const { data, error } = await query;
    if (error) throw error;
    return refreshAttachmentUrls(data, 'screenshot_url');
  },

  async reportBug({ title, description, stepsToReproduce, severity = 'MEDIUM', screenshotFile, reporter }) {
    const screenshot = screenshotFile && await chatApi.uploadAttachment(screenshotFile, { folder: 'uploads' });
    const { data, error } = await supabase
      .from('bug_reports')
      .insert({
        title: title.trim(),
        description: description.trim(),
        steps_to_reproduce: stepsToReproduce?.trim() || null,
        severity,
        reported_by: reporter.id,
        reporter_name: reporter.full_name,
        reporter_email: reporter.email,
        screenshot_url: screenshot?.url || null
      })
      .select(BUG_SELECT)
      .single();
    if (error) throw error;

    // Only people who may create tasks can assign one; the others' reports wait in Bug Management.
    if (['FOUNDER', 'ADMIN'].includes(reporter.role)) {
      assignIfCritical(data, reporter).catch((err) => console.warn('The bug could not be assigned automatically:', err));
    }
    return data;
  },

  async updateBug(id, updates) {
    const { data, error } = await supabase
      .from('bug_reports')
      .update({ ...updates, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select(BUG_SELECT)
      .single();
    if (error) throw error;
    return data;
  },

  /** Creates a task for the fix and links it to the report. */
  async convertBugToTask(bugId, taskData) {
    const task = await tasksApi.createTask(taskData);
    try {
      await bugsApi.updateBug(bugId, { converted_task_id: task.id, assigned_to: task.assigned_to, status: 'IN_PROGRESS' });
    } catch (err) {
      // A task without its report would be created again on the next try.
      await tasksApi.deleteTask(task.id);
      throw err;
    }
    return task;
  },

  async deleteBug(id) {
    await deleteRow('bug_reports', id);
    cleanUpDeletedFiles();
  }
};
