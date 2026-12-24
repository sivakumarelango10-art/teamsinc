/** The services TeamSinc can be connected with. The page, the server, the automations and the Copilot use the same list. */

/** `rights` is what a person can allow: [label, what it means]. `operations` is what TeamSinc does with it. */
export const SERVICES = {
  gmail: {
    name: 'Gmail', category: 'Communication', description: 'Read and write emails of your own Gmail account.',
    rights: { read: ['Read emails', 'Search and open the emails you ask for'], write: ['Write emails', 'Save drafts and send emails in your name'] },
    operations: ['Search emails', 'Open an email with its conversation', 'See attached files by name', 'Save drafts', 'Send and answer emails']
  },
  calendar: {
    name: 'Google Calendar and Meet', category: 'Productivity', description: 'Your calendar, meetings of TeamSinc in it, and Google Meet links.',
    rights: { read: ['See calendars', 'See your calendars and their events'], write: ['Change events', 'Create, change and cancel events of calendars you own, with Google Meet links'] },
    operations: ['See calendars and events', 'Create, change and cancel events', 'Invite people and set reminders', 'Copy TeamSinc meetings into your calendar', 'Create Google Meet links']
  },
  drive: {
    name: 'Google Drive', category: 'Cloud storage', description: 'Find documents and bring them into the knowledge base.',
    rights: { read: ['Read files', 'Search and open files that you can open in Google Drive'] },
    operations: ['Search files', 'See the details of a file', 'Import a document as an article draft']
  },
  github: {
    name: 'GitHub', category: 'Development', description: 'Issues, commits, deployments and workflow runs of your repositories.',
    rights: { read: ['Read repositories', 'See issues, commits, deployments and workflow runs'], write: ['Create issues', 'Create issues in your name'] },
    operations: ['See repositories', 'Search issues', 'Create issues', 'See commits, deployments and workflow runs', 'Tell you when a workflow run fails']
  }
};
export const SCOPES = { PERSONAL: 'Personal', DEPARTMENT: 'Department', WORKSPACE: 'Workspace' };
export const MCP_ACCESS = { LEADERS: 'Founder and Admins', DEPARTMENT: 'One department', EVERYBODY: 'Everybody' };

/** Splits "a@b.com, c@d.com" and says which part is not an address. Letters outside ASCII and control characters are refused. */
export function readAddresses(value) {
  const list = [...new Set(String(value ?? '').split(/[,;\n]/).map((one) => one.trim()).filter(Boolean))];
  const wrong = list.find((one) => one.length > 254 || !/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(one));
  return { list, wrong };
}
export const isRepository = (value) => typeof value === 'string' && /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/.test(value) && !/\/\.{1,2}$/.test(value);
