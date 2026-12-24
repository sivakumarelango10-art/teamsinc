export const STATUS_LABELS = { DRAFT: 'Draft', ACTIVE: 'On', PAUSED: 'Paused' };
export const STATUS_TONES = { DRAFT: 'quiet', ACTIVE: 'good', PAUSED: 'warn' };
export const RUN_LABELS = { QUEUED: 'Waits to start', RUNNING: 'Runs', WAITING: 'Waits for approval', SUCCEEDED: 'Done', SKIPPED: 'Skipped', FAILED: 'Failed', CANCELLED: 'Cancelled' };
export const RUN_TONES = { QUEUED: 'info', RUNNING: 'info', WAITING: 'warn', SUCCEEDED: 'good', SKIPPED: 'quiet', FAILED: 'bad', CANCELLED: 'quiet' };
export const STEP_LABELS = { DONE: 'Done', FAILED: 'Failed', RETRY: 'Tries again', WAITING: 'Waiting', STOPPED: 'Stopped' };
export const STEP_TONES = { DONE: 'good', FAILED: 'bad', RETRY: 'warn', WAITING: 'warn', STOPPED: 'quiet' };

export const historyWords = ({ action, detail = {} }) => ({
  'workflow.created': 'created it', 'workflow.changed': `changed it (version ${detail.version})`, 'workflow.activated': 'switched it on', 'workflow.paused': `paused it${detail.reason ? `: ${detail.reason}` : ''}`,
  'workflow.run_cancelled': 'cancelled a run', 'workflow.run_repeated': 'repeated a failed run'
}[action]);
