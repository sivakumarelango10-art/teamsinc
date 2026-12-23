import React, { useEffect } from 'react';
import { Link } from 'react-router-dom';
import BrandLogo from '../../components/common/BrandLogo';
import { LegalLinks } from '../../components/common/LegalLinks';
import { FounderLink, SincCredit, SincLink } from '../../components/common/SincCredit';
import { CONTACT } from '../legal/legalDetails';
import { PUBLIC_PAGES, SINC } from './pageList';

const LINK = 'text-white underline underline-offset-4';
const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white';
const MENU = [['/features', 'Features'], ['/help', 'Help'], ['/about', 'About']];

const Lead = ({ title, children }) => (
  <div className="max-w-2xl space-y-4">
    <h1 className="text-balance text-4xl font-semibold leading-[1.1] tracking-tight text-white sm:text-5xl">{title}</h1>
    <p className="text-lg leading-relaxed text-neutral-300">{children}</p>
  </div>
);

const Heading = ({ id, children }) => <h2 id={id} className="scroll-mt-24 text-2xl font-semibold tracking-tight text-white">{children}</h2>;

// ─── Start page ─────────────────────────────────────────────────────────────

const Said = ({ by, children }) => (
  <p className="max-w-sm rounded-2xl rounded-bl-sm bg-neutral-800 px-4 py-2.5 text-sm text-neutral-100"><span className="mb-0.5 block text-xs text-neutral-400">{by}</span>{children}</p>
);
const PlanLine = ({ isDone, children }) => (
  <li className="flex items-center gap-3">
    <span aria-hidden="true" className={`h-4 w-4 shrink-0 rounded-full border-2 ${isDone ? 'border-emerald-400 bg-emerald-400' : 'border-neutral-500'}`} />
    <span className={isDone ? 'text-neutral-400 line-through' : 'text-neutral-100'}>{children}<span className="sr-only">{isDone ? ' (done)' : ' (open)'}</span></span>
  </li>
);

const DAY = [
  {
    time: '9:30', title: 'Attendance', text: 'The Founder opens attendance for the people who are expected. They answer with a photo within five minutes.',
    example: <p className="text-sm text-neutral-100">You are marked present <span className="block text-neutral-400">Answered at 9:31, photo sent for review</span></p>
  },
  {
    time: '9:45', title: 'Daily plan', text: 'Everybody sees what is planned for today, and what was left from yesterday.',
    example: <ul className="space-y-2.5 text-sm"><PlanLine isDone>Test the sign-up form on a phone</PlanLine><PlanLine>Collect the texts for the release</PlanLine><PlanLine>Answer the two open bug reports</PlanLine></ul>
  },
  {
    time: '11:20', title: 'Chat', text: 'Questions go to one person, a private group or a channel, with files, voice messages and polls.',
    example: <Said by="Asha, Design group">The new form is on the test page. Can somebody look at it before lunch?</Said>
  },
  {
    time: '14:05', title: 'Copilot', text: 'Say what you need in your own words. It is done with your rights, and you see what happened.',
    example: (
      <div className="space-y-2.5">
        <Said by="You">Create a task for Ravi: write the release notes, due Friday</Said>
        <p className="flex items-center gap-2 text-sm text-neutral-100"><span aria-hidden="true" className="h-2 w-2 rounded-full bg-emerald-400" /> Task created for Ravi, due Friday</p>
      </div>
    )
  },
  {
    time: '16:30', title: 'Meeting', text: 'Invitations, reminders and video calls are in the same place as the work you talk about.',
    example: <p className="text-sm text-neutral-100">Weekly review <span className="block text-neutral-400">6 people, 30 minutes, call opens in the app</span></p>
  }
];

const ROLES = [
  ['Founder', 'Runs the workspace: people, departments, reports, attendance.'],
  ['Admin', 'Plans the work: creates tasks, projects, daily plans and meetings, and sorts bug reports.'],
  ['Founding Advisor', 'Follows the work of the whole team and advises.'],
  ['Member', 'Works on their own tasks and daily plan, and takes part in projects, chats and meetings.']
];

const Home = () => (
  <>
    <Lead title="TeamSinc, the team workspace of SINC">
      The working day of a team, in one place. Tasks, daily plans, projects, meetings, attendance and chat sit next to each other, so nobody has to ask where something is.
    </Lead>
    <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-4">
      <Link to="/login" reloadDocument className={`rounded-xl bg-white px-6 py-3 text-sm font-semibold text-black transition hover:bg-neutral-200 ${FOCUS}`}>Sign in with Google</Link>
      <p className="max-w-xs text-sm text-neutral-400">For people SINC has registered. There is no public sign-up.</p>
    </div>

    <section aria-labelledby="day" className="mt-20 sm:mt-28">
      <Heading id="day">What a day looks like</Heading>
      <p className="mt-2 text-sm text-neutral-400">The names and texts are examples.</p>
      <ol className="mt-6">
        {DAY.map(({ time, title, text, example }) => (
          <li key={time} className="grid gap-x-10 gap-y-4 border-t border-neutral-800 py-8 sm:grid-cols-[9rem_1fr] lg:grid-cols-[13rem_1fr_1fr] lg:py-10">
            <p className="font-[Outfit] text-5xl font-medium tabular-nums leading-none tracking-tight text-white lg:text-6xl">{time}</p>
            <div className="max-w-sm space-y-1.5">
              <h3 className="text-lg font-semibold text-white">{title}</h3>
              <p className="text-[15px] leading-relaxed text-neutral-300">{text}</p>
            </div>
            <div className="sm:col-start-2 lg:col-start-3">{example}</div>
          </li>
        ))}
      </ol>
      <p className="border-t border-neutral-800 pt-6 text-[15px] text-neutral-300">Projects, reports, bug reports and profiles are described on the <Link to="/features" className={LINK}>features page</Link>.</p>
    </section>

    <section aria-labelledby="roles" className="mt-20 grid gap-8 sm:mt-28 lg:grid-cols-[13rem_1fr] lg:gap-10">
      <Heading id="roles">Four roles</Heading>
      <dl className="divide-y divide-neutral-800">
        {ROLES.map(([name, text]) => (
          <div key={name} className="grid gap-1 py-4 first:pt-0 sm:grid-cols-[11rem_1fr]">
            <dt className="font-semibold text-white">{name}</dt>
            <dd className="text-[15px] leading-relaxed text-neutral-300">{text}</dd>
          </div>
        ))}
      </dl>
    </section>

    <section aria-labelledby="private" className="mt-20 grid gap-8 sm:mt-28 lg:grid-cols-[13rem_1fr] lg:gap-10">
      <Heading id="private">What stays private</Heading>
      <div className="max-w-2xl space-y-4 text-[15px] leading-relaxed text-neutral-300">
        <p>The server and the database check every request against the role and the groups of the person. A private chat, its files and its calls open only for its members, and the Copilot sees no more than the person who asks.</p>
        <p>Everything behind the sign-in is kept out of search engines. The <Link to="/privacy" className={LINK}>privacy notice</Link> says what is stored and who else handles it.</p>
      </div>
    </section>
  </>
);

// ─── Features ───────────────────────────────────────────────────────────────

const FEATURES = [
  ['tasks', 'Tasks and daily plans', [
    'The Founder and Admins create tasks with a person, a priority and a due date. The assigned person moves them from open to done and can add progress reports.',
    'The daily plan says who works on what today. When somebody is away, a task can be handed over, and the handover is confirmed by the other person.'
  ]],
  ['projects', 'Projects', [
    'A project has a lead, a team, a status and milestones, and shows its linked tasks. The overview shows progress and what is overdue, so problems are visible before the deadline.'
  ]],
  ['meetings', 'Meetings and calls', [
    'Plan a meeting, invite people and see who accepted. The calendar shows everything at a glance.',
    'Voice and video calls run in the browser, with screen sharing, chat and files next to the call.'
  ]],
  ['attendance', 'Photo attendance', [
    'The Founder chooses who is expected: everybody, single people or whole departments. Each of them has five minutes to answer with a photo from the camera.',
    'People look at the photos. No software compares faces. Everybody can see their own history, and the Founder and Admins can export reports.'
  ]],
  ['chat', 'Chat', [
    'One-to-one chats, channels, and private groups that have their own owner, admins and rules. Messages can carry files, voice messages, polls, shared notes and mentions.'
  ]],
  ['bugs', 'Bug reports', [
    'Anybody can report a problem with a description, steps and a screenshot. AI can suggest the department that should look at it, and a report becomes a task with one form.'
  ]],
  ['copilot', 'AI Copilot', [
    'Ask what is late, what is planned or how a project is going, and it answers from live data. Ask it to send a message, create a task, plan a meeting or report a bug, and it does so with exactly your rights.',
    'It asks before it reaches several people, when a name fits more than one person, and when something is unclear. It cannot change roles or accounts, delete data or change attendance. Everything it does is recorded.'
  ]],
  ['ai-keys', 'Your own AI keys', [
    'Add keys for Google Gemini, Groq and OpenRouter, and choose the model and how long it thinks. The model lists come from the providers themselves, with prices and limits where the provider states them.',
    'Keys are stored encrypted, are used only for their owner and are never shown again. The usage page counts requests, tokens, costs and failures for each key.'
  ]],
  ['profiles', 'Profiles and notifications', [
    'A profile can hold a picture, contact details, education, skills, experience and a resume. The owner decides who sees each part.',
    'Notifications arrive in the app and, if you allow it, as push messages. TeamSinc can be used on a phone and a computer, in a light and two dark themes.'
  ]]
];

const Features = () => (
  <>
    <Lead title="What TeamSinc does">Everything a small organisation needs to plan its work and talk about it, with one sign-in and one set of permissions.</Lead>
    <div className="mt-14 grid gap-12 lg:grid-cols-[13rem_1fr] lg:gap-10">
      <nav aria-label="Features on this page" className="self-start lg:sticky lg:top-8">
        <ul className="flex flex-wrap gap-x-5 gap-y-2 text-sm lg:block lg:space-y-2.5">
          {FEATURES.map(([id, title]) => <li key={id}><a href={`#${id}`} className={`text-neutral-300 underline-offset-4 hover:text-white hover:underline ${FOCUS}`}>{title}</a></li>)}
        </ul>
      </nav>
      <div className="max-w-2xl divide-y divide-neutral-800">
        {FEATURES.map(([id, title, texts]) => (
          <section key={id} aria-labelledby={id} className="space-y-3 py-8 first:pt-0">
            <Heading id={id}>{title}</Heading>
            {texts.map((text) => <p key={text} className="text-[15px] leading-relaxed text-neutral-300">{text}</p>)}
          </section>
        ))}
      </div>
    </div>
  </>
);

// ─── Help ───────────────────────────────────────────────────────────────────

const QUESTIONS = [
  ['TeamSinc and SINC', [
    ['Is TeamSinc the same as SINC?', 'No. SINC is the community. TeamSinc is a product of SINC: the workspace in which its team plans and talks about its work.'],
    ['I want to join SINC. Is this the right place?', 'No. This workspace is only for people SINC has registered. The website of the community, sincommunity.in, says how to join.']
  ]],
  ['Signing in', [
    ['How do I get an account?', 'The Founder or an Admin registers you with the e-mail address of your Google account. You cannot create an account yourself.'],
    ['Why does Google sign-in work, but TeamSinc refuses me?', 'The address you chose at Google is not registered, or your account was deactivated. Sign in with the registered address, or ask the Founder or an Admin.']
  ]],
  ['Attendance', [
    ['The camera does not open. What can I do?', 'Allow the camera for this site in the settings of your browser, close other apps that use it, and try again. The page says what is wrong. If the five minutes are over, the Founder or an Admin can correct your entry with a note.'],
    ['Who sees my photo?', 'You and the Founder. People review it. No software compares faces.']
  ]],
  ['Notifications', [
    ['I get no push messages.', 'Allow notifications for this site in your browser and in the settings of your device. On an iPhone or iPad, first add TeamSinc to the home screen, because Safari sends push messages only to installed web apps.']
  ]],
  ['Copilot and AI keys', [
    ['What may the Copilot do for me?', 'Only what you may do yourself. It sends messages in your name and creates or changes tasks, projects, meetings and bug reports. It asks first when several people are affected or something is not clear, and it shows what was done, what failed and why.'],
    ['Do I need my own AI key?', 'The Founder, Admins and Founding Advisors can use the Copilot with the workspace AI. Members add a key of their own in the settings. Google Gemini and Groq offer keys without payment.'],
    ['Why does the Copilot not work with my model?', 'It needs a model that can use tools. The settings mark models that cannot. Choose another one there, or let another key step in.'],
    ['Who can see my key?', 'Nobody. It is stored encrypted, used only for your own requests, and not even shown to you again.'],
    ['Are my Copilot chats saved?', 'No. They are gone when you close or reload the page. What the Copilot did is recorded, with the kind of action, the target and the result.']
  ]],
  ['When something goes wrong', [
    ['How do I report a problem?', 'Use the bug report in the app, or ask the Copilot to write one. If an error message shows a reference number, add it. It helps to find the cause.'],
    ['How do I get my data corrected or deleted?', 'You can change your profile yourself. For everything else, the privacy notice says whom to contact.']
  ]]
];

const Help = () => (
  <>
    <Lead title="Help">Short answers to the questions people in the workspace ask most.</Lead>
    <div className="mt-14 space-y-14">
      {QUESTIONS.map(([topic, entries]) => (
        <section key={topic} className="grid gap-6 border-t border-neutral-800 pt-8 lg:grid-cols-[13rem_1fr] lg:gap-10">
          <Heading>{topic}</Heading>
          <div className="max-w-2xl space-y-8">
            {entries.map(([question, answer]) => (
              <div key={question} className="space-y-2">
                <h3 className="text-base font-semibold text-white">{question}</h3>
                <p className="text-[15px] leading-relaxed text-neutral-300">{answer}</p>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  </>
);

// ─── About ──────────────────────────────────────────────────────────────────

const ABOUT = [
  ['A product of SINC', <><SincLink key="sinc" />, the {SINC.fullName}, is a technology community in Bengaluru where developers, designers and founders build together. TeamSinc is the workspace of its team. To learn about the community or to join it, visit <SincLink key="site">sincommunity.in</SincLink>.</>],
  ['Founder and development', <><FounderLink key="founder" /> is the founder of SINC. TeamSinc is developed by {SINC.founder.name} and SINC.</>],
  ['Who it is for', <>TeamSinc is used inside SINC. It is not sold, and there is no public sign-up or price list. If you were invited, <Link key="in" to="/login" reloadDocument className={LINK}>sign in</Link> with the Google account you were registered with.</>],
  ['Access and safety', <>Every account has one of four roles, and the database applies the rules of that role to each request. Access ends at once when an account is deactivated. Opening attendance needs a second confirmation from the Founder. Connections are encrypted, and personal AI keys are encrypted again before they are stored.</>],
  ['What it is built on', <>The website and its server run on Vercel. Supabase provides the database, the sign-in and the storage for files, in Tokyo. AI requests go to Google Gemini, Groq or OpenRouter, depending on what the person chose. The <Link key="privacy" to="/privacy" className={LINK}>privacy notice</Link> lists what each of them receives.</>],
  ['Contact', CONTACT.startsWith('[') ? <>People with an account can ask the Founder or an Admin in the chat, or send a bug report from the app.</> : <>Write to {CONTACT}. People with an account can also ask the Founder or an Admin in the chat.</>]
];

const About = () => (
  <>
    <Lead title="About TeamSinc">TeamSinc is the web workspace that the SINC team builds for itself, so that plans, conversations and results do not end up in five different tools.</Lead>
    <div className="mt-14 divide-y divide-neutral-800 border-t border-neutral-800">
      {ABOUT.map(([title, text]) => (
        <section key={title} className="grid gap-4 py-8 lg:grid-cols-[13rem_1fr] lg:gap-10">
          <Heading>{title}</Heading>
          <p className="max-w-2xl text-[15px] leading-relaxed text-neutral-300">{text}</p>
        </section>
      ))}
    </div>
  </>
);

const CONTENT = { '/': Home, '/features': Features, '/help': Help, '/about': About };

/** The pages for visitors without an account. They are also written as plain HTML at build time, so they use no state and no browser features. */
const PublicPage = ({ path }) => {
  const Content = CONTENT[path];
  const { title } = PUBLIC_PAGES.find((page) => page.path === path);
  useEffect(() => {
    const previous = document.title;
    document.title = title;
    return () => { document.title = previous; };
  }, [title]);

  return (
    <div className="min-h-screen bg-black text-neutral-300">
      <a href="#content" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-10 focus:rounded-lg focus:bg-white focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-black">Skip to the content</a>
      <header className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-8 gap-y-3 px-5 py-5 sm:px-8">
        <Link to="/" aria-label="TeamSinc start page" className={FOCUS}><BrandLogo /></Link>
        <nav aria-label="Main" className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
          {MENU.map(([to, label]) => (
            <Link key={to} to={to} aria-current={to === path ? 'page' : undefined} className={`py-1.5 underline-offset-8 transition hover:text-white ${FOCUS} ${to === path ? 'text-white underline' : 'text-neutral-300'}`}>{label}</Link>
          ))}
          <Link to="/login" reloadDocument className={`rounded-lg border border-neutral-600 px-3.5 py-1.5 font-semibold text-white transition hover:border-white ${FOCUS}`}>Sign in</Link>
        </nav>
      </header>
      <main id="content" className="mx-auto max-w-6xl px-5 pb-24 pt-14 sm:px-8 sm:pt-24"><Content /></main>
      <footer className="border-t border-neutral-800">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-5 py-8 sm:px-8">
          <SincCredit className="text-sm" />
          <LegalLinks />
        </div>
      </footer>
    </div>
  );
};

export default PublicPage;
