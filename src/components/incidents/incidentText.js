export const TYPE_LABELS = { DEPLOYMENT: 'Deployment', AVAILABILITY: 'App not available', PERFORMANCE: 'Slow', INTEGRATION: 'Connection to another service', SECURITY: 'Security', OTHER: 'Something else' };
export const STATUS_LABELS = { DETECTED: 'Detected', INVESTIGATING: 'Investigating', IDENTIFIED: 'Cause identified', MITIGATING: 'Being fixed', MONITORING: 'Watching', RESOLVED: 'Resolved', CLOSED: 'Closed' };
export const STATUS_TONES = { DETECTED: 'bad', INVESTIGATING: 'warn', IDENTIFIED: 'warn', MITIGATING: 'warn', MONITORING: 'info', RESOLVED: 'good', CLOSED: 'quiet' };
export const SEVERITY_TONES = { P0: 'bad', P1: 'bad', P2: 'warn', P3: 'quiet' };
export const UPDATE_KINDS = { NOTE: { label: 'Update', tone: 'quiet' }, VERIFIED: { label: 'Verified', tone: 'good' }, HYPOTHESIS: { label: 'Guess', tone: 'warn' }, DISPROVED: { label: 'Ruled out', tone: 'quiet' }, STATUS: { label: 'Status', tone: 'info' } };
export const isOpen = ({ status }) => !['RESOLVED', 'CLOSED'].includes(status);
export function showDuration(minutes) {
  if (minutes === null || minutes === undefined) return 'No data yet';
  if (minutes < 60) return `${minutes} min`;
  return minutes < 2880 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${Math.round(minutes / 1440)} days`;
}
