/** Whom an automation is for. */
export const SCOPE_LABELS = { PERSONAL: 'Only for me', DEPARTMENT: 'For a department', WORKSPACE: 'For the workspace' };
export const STATUS_LABELS = { DRAFT: 'Draft', ACTIVE: 'On', PAUSED: 'Paused' };
export const STATUS_TONES = { DRAFT: 'quiet', ACTIVE: 'good', PAUSED: 'warn' };
export const RUN_LABELS = { QUEUED: 'Waits to start', RUNNING: 'Runs', WAITING: 'Waiting', SUCCEEDED: 'Done', SKIPPED: 'Skipped', FAILED: 'Failed', CANCELLED: 'Cancelled' };
export const RUN_TONES = { QUEUED: 'info', RUNNING: 'info', WAITING: 'warn', SUCCEEDED: 'good', SKIPPED: 'quiet', FAILED: 'bad', CANCELLED: 'quiet' };
export const CATEGORY_LABELS = { INPUT: 'Something in the settings is wrong', NOT_ALLOWED: 'Not allowed', RECORD: 'A person or record is missing', SERVICE: 'Another service did not work', OTHER: 'Unexpected' };
export const STEP_LABELS = { DONE: 'Done', FAILED: 'Failed', RETRY: 'Tries again', WAITING: 'Waiting', STOPPED: 'Stopped' };
export const STEP_TONES = { DONE: 'good', FAILED: 'bad', RETRY: 'warn', WAITING: 'warn', STOPPED: 'quiet' };

export const historyWords = ({ action, detail = {} }) => ({
  'workflow.created': 'created it', 'workflow.changed': 'changed the draft', 'workflow.activated': 'switched it on', 'workflow.published': `published version ${detail.version}`, 'workflow.hook_renewed': 'made a new secret address', 'workflow.paused': `paused it${detail.reason ? `: ${detail.reason}` : ''}`,
  'workflow.run_cancelled': 'cancelled a run', 'workflow.run_repeated': 'repeated a failed run'
}[action]);
