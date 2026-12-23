/** Every page that search engines may show. The build writes each one as a complete HTML file, see build/publicPages.js. */
export const SITE = 'https://team.sincommunity.in';

export const PUBLIC_PAGES = [
  {
    path: '/', file: 'index.html', name: 'TeamSinc', title: 'TeamSinc: tasks, meetings, attendance and chat in one team workspace',
    description: 'The private workspace of the TeamSinc team: tasks, daily plans, projects, meetings, photo attendance and chat, with a Copilot that can look things up and act.'
  },
  {
    path: '/features', file: 'features.html', name: 'Features', title: 'Features of the TeamSinc workspace',
    description: 'What the TeamSinc workspace does: tasks and daily plans, projects, meetings and calls, photo attendance, chat, bug reports, and an AI Copilot with your own keys.'
  },
  {
    path: '/help', file: 'help.html', name: 'Help', title: 'Help for the TeamSinc workspace',
    description: 'Answers for TeamSinc users: signing in with Google, attendance photos, notifications, what the AI Copilot may do, adding your own AI key, and reporting problems.'
  },
  {
    path: '/about', file: 'about.html', name: 'About', title: 'About TeamSinc',
    description: 'What TeamSinc is, who can use it, how access and private data are protected, and which services it is built on.'
  },
  { path: '/terms', file: 'terms.html', name: 'Terms of use', needsApp: true, title: 'Terms of use | TeamSinc', description: 'The rules for using the TeamSinc workspace: accounts, what is not allowed, AI features and ending access.' },
  { path: '/privacy', file: 'privacy.html', name: 'Privacy notice', needsApp: true, title: 'Privacy notice | TeamSinc', description: 'Which data the TeamSinc workspace stores, why, who else handles it, how long it is kept, and what you can change yourself.' },
  { path: '/cookies', file: 'cookies.html', name: 'Cookies and storage', needsApp: true, title: 'Cookies and storage | TeamSinc', description: 'What TeamSinc keeps in the storage of your browser, what each entry is for, and how page statistics are switched on or off.' }
];
