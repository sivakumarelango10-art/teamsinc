/** Words about reports of messages, profiles and Copilot answers that the pages and the server share. */
export const REPORT_REASONS = {
  HARASSMENT: 'Harassment or threats',
  HATE: 'Hate or discrimination',
  SEXUAL: 'Sexual content',
  UNLAWFUL: 'Dangerous or unlawful',
  PRIVATE: 'Shows private information',
  WRONG: 'Wrong or misleading',
  OTHER: 'Something else'
};

export const REPORT_KINDS = { MESSAGE: 'Message', DIRECT_MESSAGE: 'Direct message', PROFILE: 'Profile', AI_ANSWER: 'Copilot answer' };

export const REPORT_TITLES = { MESSAGE: 'Report this message', DIRECT_MESSAGE: 'Report this message', PROFILE: 'Report this profile', AI_ANSWER: 'Report this answer' };

export const REPORT_STATUSES = { OPEN: ['Open', 'warn'], ACTED: ['Action taken', 'good'], DISMISSED: ['No action needed', 'quiet'] };

/** A profile and "Something else" say nothing without a few words. */
export const needsNote = (kind, reason) => kind === 'PROFILE' || reason === 'OTHER';
