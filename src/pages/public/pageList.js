/** Every page that search engines may show. The build writes each one as a complete HTML file, see build/publicPages.js. */
export const SITE = 'https://team.sincommunity.in';

/** The organisation TeamSinc belongs to. `link` is what people open. `url` is only for search data: the address its website names as its main one. */
export const SINC = {
  name: 'SINC', fullName: 'Society for Innovation, Network & Collaboration', link: 'https://sincommunity.in', url: 'https://www.sincommunity.in/', logo: 'https://www.sincommunity.in/images/brand/sinc-logo.jpeg',
  profiles: ['https://www.instagram.com/sincommunity.in/', 'https://www.linkedin.com/company/sincommunity'],
  founder: { name: 'Elango S', link: 'https://www.sincommunity.in/leadership/elango-s' }
};

export const PUBLIC_PAGES = [
  {
    path: '/', file: 'index.html', name: 'TeamSinc', title: 'TeamSinc: the SINC workspace for tasks, meetings and chat',
    description: 'TeamSinc is the team workspace of SINC (sincommunity.in): tasks, daily plans, projects, meetings, attendance and chat, with an AI Copilot. Sign in with Google.'
  },
  {
    path: '/features', file: 'features.html', name: 'Features', title: 'Features of TeamSinc, the SINC workspace',
    description: 'What the SINC workspace TeamSinc does: tasks, daily plans, projects, meetings, calls, photo attendance, chat, bug reports, and an AI Copilot with your own keys.'
  },
  {
    path: '/help', file: 'help.html', name: 'Help', title: 'Help for TeamSinc, the SINC workspace',
    description: 'Answers for the SINC team on TeamSinc: signing in with Google, attendance photos, notifications, the AI Copilot, your own AI key, and reporting problems.'
  },
  {
    path: '/about', file: 'about.html', name: 'About', title: 'About TeamSinc: how the workspace of SINC works',
    description: 'All of TeamSinc explained with pictures of the real app. It is a product of SINC (sincommunity.in), developed by its founder Elango S and SINC.'
  },
  { path: '/terms', file: 'terms.html', name: 'Terms of use', needsApp: true, title: 'Terms of use | TeamSinc', description: 'The rules for using the TeamSinc workspace: accounts, what is not allowed, AI features and ending access.' },
  { path: '/privacy', file: 'privacy.html', name: 'Privacy notice', needsApp: true, title: 'Privacy notice | TeamSinc', description: 'Which data the TeamSinc workspace stores, why, who else handles it, how long it is kept, and what you can change yourself.' },
  { path: '/cookies', file: 'cookies.html', name: 'Cookies and storage', needsApp: true, title: 'Cookies and storage | TeamSinc', description: 'What TeamSinc keeps in the storage of your browser, what each entry is for, and how page statistics are switched on or off.' }
];
