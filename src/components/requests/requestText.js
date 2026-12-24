export const REQUEST_STATUS = {
  PENDING: { label: 'Waiting', tone: 'info' },
  CHANGES_REQUESTED: { label: 'Changes needed', tone: 'warn' },
  APPROVED: { label: 'Approved', tone: 'good' },
  REJECTED: { label: 'Rejected', tone: 'bad' },
  CANCELLED: { label: 'Cancelled', tone: 'quiet' }
};
export const STAGE_STATUS = {
  WAITING: { label: 'Later', tone: 'quiet' }, CURRENT: { label: 'Decides now', tone: 'info' }, APPROVED: { label: 'Approved', tone: 'good' },
  REJECTED: { label: 'Rejected', tone: 'bad' }, CHANGES_REQUESTED: { label: 'Changes needed', tone: 'warn' }, CLOSED: { label: 'Not needed', tone: 'quiet' }
};
export const approverName = ({ approver, approverRole }) => approver?.full_name || (approverRole === 'FOUNDER' ? 'The Founder' : 'The Founder or an Admin');
export const APPROVER_KINDS = [['MANAGER', 'Manager of the department'], ['PROJECT_OWNER', 'Owner of the project'], ['ADMIN', 'The Founder or an Admin'], ['FOUNDER', 'The Founder'], ['PERSON', 'One person']];
