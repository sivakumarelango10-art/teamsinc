import React, { useEffect } from 'react';
import { Link } from 'react-router-dom';
import BrandLogo from '../../components/common/BrandLogo';
import { DemoBar } from '../../components/common/DemoBar';
import { LegalLinks } from '../../components/common/LegalLinks';
import { GoogleMark, SIGN_IN_BUTTON, SignInScreen } from '../../components/common/SignInScreen';
import { SincCredit } from '../../components/common/SincCredit';
import { IS_DEMO } from '../../utils/demo';
import About from './AboutPage';
import { PUBLIC_PAGES } from './pageList';
import { FOCUS, Heading, Lead } from './parts';

const MENU = [['/features', 'Features'], ['/help', 'Help'], ['/about', 'About']];

// ─── Start page ─────────────────────────────────────────────────────────────

const Start = () => (
  <SignInScreen>
    {IS_DEMO
      ? <Link to="/login" reloadDocument className={`${SIGN_IN_BUTTON} ${FOCUS}`}>Sign in to the demo</Link>
      : <Link to="/login#google" reloadDocument className={`${SIGN_IN_BUTTON} ${FOCUS}`}><GoogleMark /> Continue with Google</Link>}
  </SignInScreen>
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
    'Every meeting has a page for its agenda, shared notes, decisions and action items. AI can propose a summary and tasks from the notes, and the organiser decides what is kept.',
    'Voice and video calls run in the browser, with screen sharing, chat and files next to the call.'
  ]],
  ['attendance', 'Photo attendance', [
    'The Founder chooses who is expected: everybody, single people or whole departments. Each of them has five minutes to answer with a photo from the camera.',
    'Only the Founder can see the photos. No software compares faces. Everybody can see their own history, and the Founder and Admins can export reports.'
  ]],
  ['chat', 'Chat', [
    'One-to-one chats, channels, and private groups that have their own owner, admins and rules. Messages can carry files, voice messages, polls, shared notes and mentions.'
  ]],
  ['goals', 'Goals', [
    'Goals for the organisation, a department or a person, each with key results. Progress comes from tasks, projects or figures that are checked in, and the page says what is at risk and why.'
  ]],
  ['time', 'Time and capacity', [
    'A timer or an entry by hand records what you worked on, and a week goes to your manager as a timesheet. Nothing is watched in the background.',
    'Capacity compares working hours, leave, estimated tasks and reserved project time, shows who has too much, and suggests who could take a task.'
  ]],
  ['leave', 'Leave and availability', [
    'Ask for leave or a day at home and see what is left. The calendar shows everybody who is away, without the reason.'
  ]],
  ['requests', 'Requests and approvals', [
    'One place for everything that needs a decision: equipment, a budget, leave, timesheets or an article. A request can need several steps, nobody decides their own, and every decision stays in its history.'
  ]],
  ['knowledge', 'Knowledge base', [
    'Articles in spaces for the team, a department or a project, with drafts, versions, comments and reminders to check them again. The Copilot answers from the articles you may read and names its source.'
  ]],
  ['automations', 'Automations', [
    'Build rules without code, for your own work or, as the Founder, an Admin or the manager of a department, for others: when something happens and the conditions fit, TeamSinc sends a message, creates a task, asks for an approval or writes a report. Every run shows what was done, and a failed one can be repeated.'
  ]],
  ['incidents', 'Incidents', [
    'Report a problem of a service with its severity, follow it on a timeline, and keep the cause and the lessons afterwards.'
  ]],
  ['recognition', 'Recognition and surveys', [
    'Thank a colleague, suggest an improvement and ask the team how it is doing. Nobody is ranked, and anonymous answers are stored without a name.'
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
    ['Who sees my photo?', 'Only the Founder. Once you have marked your attendance, not even you can open it again. No software compares faces.']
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

const CONTENT = { '/features': Features, '/help': Help, '/about': About };

/** The pages for visitors without an account. They are also written as plain HTML at build time, so they use no state and no browser features. */
const PublicPage = ({ path }) => {
  const Content = CONTENT[path];
  const { title } = PUBLIC_PAGES.find((page) => page.path === path);
  useEffect(() => {
    const previous = document.title;
    document.title = title;
    return () => { document.title = previous; };
  }, [title]);

  if (path === '/') return <Start />;

  return (
    <div className="min-h-screen bg-black text-neutral-300">
      <a href="#content" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-10 focus:rounded-lg focus:bg-white focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-black">Skip to the content</a>
      <DemoBar />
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
